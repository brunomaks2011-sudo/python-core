"""Orders nobody has paid for can be deleted in the panel: a test order, or one its buyer gave up on. Money that has
come is history, so a paid order stays."""
from django.core.cache import cache
from django.test import Client, TestCase
from django.urls import reverse

from accounts.models import User
from cart.models import PromoCode
from catalog.models import Inventory, InventoryMovement, Product
from orders.models import Order, OrderItem, OrderNumber, OrderSettings, OrderStatusEvent, Payment
from orders.services import ActionError, accept_order, apply_action, change_status, delete_order

from .factories import base_catalog, set_product
from .test_telegram_orders import CHECKOUT


class OrderDeleteTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        base_catalog()
        cls.xwing = set_product(qty=5, price="8999")
        cls.staff = User.objects.create_user("admin@example.com", "Correct-horse-1", is_staff=True)
        cls.buyer = User.objects.create_user("buyer@example.com", "Correct-horse-1")

    def setUp(self):
        cache.clear()
        OrderSettings(telegram_username="brickhub_admin").save()
        self.admin = Client()
        self.admin.force_login(self.staff)

    def order(self, qty=1, promo="", user=None, **extra) -> Order:
        shop = Client()
        if user:
            shop.force_login(user)
        shop.post(reverse("cart:add"), {"product": self.xwing.pk, "quantity": qty})
        if promo:
            shop.post(reverse("cart:promo"), {"code": promo})
        r = shop.post(reverse("orders:checkout"), dict(CHECKOUT, **extra))
        self.assertIn("/zamovlennia/", r["Location"])
        return Order.objects.latest("pk")

    def delete(self, order, client=None, **data):
        return (client or self.admin).post(reverse("panel:order_delete", args=[order.pk]), data, follow=True)

    @property
    def stock(self) -> tuple[int, int]:
        """What is on the shelf and how many were sold."""
        return (Inventory.objects.get(product=self.xwing).quantity, Product.objects.get(pk=self.xwing.pk).sold_count)

    # ----- what goes with the order ---------------------------------------------------------------------------
    def test_an_accepted_order_gives_its_goods_back(self):
        order, other = self.order(2), self.order(1)
        accept_order(order)
        accept_order(other)
        self.assertEqual(self.stock, (2, 3))
        r = self.delete(order)
        self.assertRedirects(r, reverse("panel:orders"))
        self.assertContains(r, f"Замовлення №{order.number} видалено, товари повернуто на склад")
        self.assertEqual(self.stock, (4, 1))
        self.assertEqual(list(Order.objects.all()), [other])
        self.assertEqual(set(OrderItem.objects.values_list("order", flat=True)), {other.pk})
        self.assertEqual(set(OrderStatusEvent.objects.values_list("order", flat=True)), {other.pk})
        self.assertNotContains(self.admin.get(reverse("panel:orders")), order.number)

    def test_goods_that_are_on_the_shelf_already_do_not_come_twice(self):
        new, cancelled, returned = self.order(2), self.order(2), self.order(1)
        for order, status in ((cancelled, Order.STATUS_CANCELLED), (returned, Order.STATUS_RETURNED)):
            accept_order(order)
            change_status(order, status)
        for order in (new, cancelled, returned):
            with self.subTest(status=Order.objects.get(pk=order.pk).status):
                self.assertContains(self.admin.get(reverse("panel:order_detail", args=[order.pk])),
                                    reverse("panel:order_delete", args=[order.pk]))
                r = self.delete(order)
                self.assertContains(r, f"Замовлення №{order.number} видалено")
                self.assertNotContains(r, "товари повернуто на склад")
                self.assertEqual(self.stock, (5, 0))
        self.assertFalse(Order.objects.exists())

    def test_the_test_order_that_went_all_the_way_without_payment(self):
        order = self.order(3)
        for action in ("accept", "assemble", "ship", "complete"):
            apply_action(order, action)
        self.assertEqual(self.stock, (2, 3))
        self.delete(order)
        self.assertEqual((self.stock, Order.objects.count()), ((5, 0), 0))

    def test_the_stock_journal_remembers_the_number(self):
        order = self.order(2)
        accept_order(order)
        self.delete(order)
        lines = InventoryMovement.objects.filter(inventory__product=self.xwing).order_by("pk")
        self.assertEqual([(m.change, m.reason, m.user, m.note) for m in lines],
                         [(-2, "order", None, f"№{order.number}, видалене"),
                          (2, "cancel", self.staff, f"№{order.number}, видалене")])
        self.assertContains(self.admin.get(reverse("panel:product_edit", args=[self.xwing.pk])),
                            f"Скасування замовлення №{order.number}, видалене")

    def test_the_promo_code_can_be_used_again(self):
        promo = PromoCode.objects.create(code="ONCE", value=10, max_uses=1)
        order = self.order(promo="ONCE")
        self.assertEqual(order.promo_code, "ONCE")
        self.assertEqual(self.order(promo="ONCE").promo_code, "")  # used up
        self.delete(order)
        promo.refresh_from_db()
        self.assertEqual(promo.used_count, 0)
        self.assertEqual(self.order(promo="ONCE").promo_code, "ONCE")

    # ----- money that has come --------------------------------------------------------------------------------
    def test_a_paid_order_stays(self):
        order = self.order()
        accept_order(order)
        page = self.admin.get(reverse("panel:orders"))
        self.assertContains(page, reverse("panel:order_delete", args=[order.pk]))
        apply_action(order, "pay")  # another administrator, while the list was open
        r = self.delete(order)
        self.assertContains(r, f"За замовлення №{order.number} уже надійшла оплата, тому видалити його не можна")
        self.assertEqual((self.stock, Order.objects.get().is_paid), ((4, 1), True))
        for status in (Order.STATUS_PAID, Order.STATUS_SHIPPED, Order.STATUS_COMPLETED, Order.STATUS_CANCELLED):
            change_status(order, status)
            for url in (reverse("panel:orders"), reverse("panel:order_detail", args=[order.pk])):
                with self.subTest(status=status, url=url):
                    self.assertNotContains(self.admin.get(url), reverse("panel:order_delete", args=[order.pk]))
        with self.assertRaises(ActionError):
            delete_order(order)

    def test_a_refunded_order_stays_with_its_payment(self):
        order = self.order()
        Payment.objects.create(order=order, provider="liqpay", amount=order.total, status="reversed")
        Order.objects.filter(pk=order.pk).update(payment_status="refunded")
        self.delete(order)
        self.assertEqual((Order.objects.count(), Payment.objects.count()), (1, 1))

    def test_a_payment_confirmed_by_mistake_is_taken_back_first(self):
        order = self.order()
        accept_order(order)
        apply_action(order, "pay")
        url = reverse("panel:order_detail", args=[order.pk])
        self.assertContains(self.admin.get(url), "а замовлення можна буде видалити")
        r = self.admin.post(url, {"form": "status", "status": Order.STATUS_AWAITING_PAYMENT}, follow=True)
        self.assertContains(r, reverse("panel:order_delete", args=[order.pk]))
        self.delete(order)
        self.assertEqual((self.stock, Order.objects.count()), ((5, 0), 0))

    # ----- the panel ------------------------------------------------------------------------------------------
    def test_the_list_comes_back_as_it_was(self):
        first, second = self.order(first_name="Марія"), self.order(first_name="Марія")
        page = self.admin.get(reverse("panel:orders"), {"tab": "new", "q": "Марія"})
        form = page.context["request"].GET.urlencode()
        self.assertContains(page, f'<input type="hidden" name="filters" value="{form.replace("&", "&amp;")}">', count=2)
        r = self.delete(first, filters=form)
        self.assertEqual(r.redirect_chain, [(f"{reverse('panel:orders')}?{form}", 302)])
        self.assertEqual((r.context["tab"], r.context["q"]), ("new", "Марія"))
        self.assertEqual(list(r.context["page"].object_list), [second])
        # the message about a number that was not found does not come back with the list
        r = self.delete(second, filters="code=111111&tab=new")
        self.assertEqual(r.redirect_chain, [(f"{reverse('panel:orders')}?tab=new", 302)])

    def test_the_question_before_deleting_tells_what_will_happen(self):
        order = self.order(first_name="Марія", last_name="Петренко")
        ask = f'data-confirm="Видалити замовлення #{order.number} назавжди?&#10;&#10;Марія Петренко, '
        for url in (reverse("panel:orders"), reverse("panel:order_detail", args=[order.pk])):
            page = self.admin.get(url)
            self.assertContains(page, ask)
            self.assertNotContains(page, "₴. Товари повернуться на склад.")
        accept_order(order)
        for url in (reverse("panel:orders"), reverse("panel:order_detail", args=[order.pk])):
            page = self.admin.get(url)
            self.assertContains(page, ask)
            self.assertContains(page, "₴. Товари повернуться на склад.")

    def test_pressed_twice(self):
        order = self.order(2)
        accept_order(order)
        self.delete(order)
        r = self.delete(order)
        self.assertContains(r, "Це замовлення вже видалено")
        self.assertEqual(self.stock, (5, 0))

    def test_the_number_is_not_given_again_and_the_code_field_knows_it(self):
        order = self.order()
        self.delete(order)
        self.assertTrue(OrderNumber.objects.filter(number=order.number).exists())
        r = self.admin.post(reverse("panel:order_code"), {"code": f"#{order.number}"}, follow=True)
        self.assertContains(r, f"Замовлення №{order.number} видалено зі списку. Попросіть покупця оформити нове.")
        unknown = "111111" if order.number != "111111" else "222222"
        r = self.admin.post(reverse("panel:order_code"), {"code": unknown}, follow=True)
        self.assertContains(r, f"Замовлення №{unknown} не знайдено. Перевірте номер")

    # ----- who may --------------------------------------------------------------------------------------------
    def test_only_an_administrator_and_only_by_the_button(self):
        order = self.order(user=self.buyer)
        url = reverse("panel:order_delete", args=[order.pk])
        shop = Client()
        shop.force_login(self.buyer)
        for client in (Client(), shop):
            client.post(url)
            self.assertTrue(Order.objects.filter(pk=order.pk).exists())
        self.assertEqual(self.admin.get(url).status_code, 405)
        strict = Client(enforce_csrf_checks=True)
        strict.force_login(self.staff)
        self.assertEqual(strict.post(url).status_code, 403)
        self.assertTrue(Order.objects.filter(pk=order.pk).exists())

    def test_the_buyer_does_not_see_a_deleted_order(self):
        order = self.order(user=self.buyer)
        shop = Client()
        shop.force_login(self.buyer)
        pages = [reverse("orders:success", args=[order.number]) + f"?t={order.access_token}",
                 reverse("accounts:order_detail", args=[order.number])]
        self.assertEqual([shop.get(url).status_code for url in pages], [200, 200])
        self.delete(order)
        self.assertEqual([shop.get(url).status_code for url in pages], [404, 404])
        self.assertNotContains(shop.get(reverse("accounts:orders")), order.number)
