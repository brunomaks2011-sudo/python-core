"""The buyer writes the order number to the administrator, who types it in the panel. Only then the goods are put
aside and the order counts: whoever got a number and changed their mind holds nothing."""
from importlib import import_module

from django.apps import apps
from django.core import mail
from django.core.cache import cache
from django.test import Client, SimpleTestCase, TestCase
from django.urls import reverse

from accounts.models import User
from catalog.models import Inventory, InventoryMovement, Product
from orders.models import Order, OrderSettings
from orders.services import ActionError, accept_order, apply_action, change_status, missing_goods
from panel.owners import sales_by_owner
from panel.templatetags.panel_tags import orders_in_work

from .factories import base_catalog, set_product
from .test_telegram_orders import CHECKOUT


class CleanNumberTests(SimpleTestCase):
    def test_a_number_is_found_in_whatever_is_typed_or_pasted(self):
        for typed, number in [
            ("482910", "482910"), (" #482910 ", "482910"), ("№ 482910", "482910"), ("№482 910", "482910"),
            ("bh26110001", "BH26110001"), ("№BH26110001", "BH26110001"),
            ("Вітаю! Хочу оплатити замовлення №482910 на суму 9 059 грн", "482910"),
            ("Вітаю! Хочу оплатити замовлення №482910 на суму 150 000 грн", "482910"),
            ("замовлення 482910, телефон +380671234567", "482910"), ("48291", "48291"), ("", ""), (None, ""),
            ("###", ""),
        ]:
            with self.subTest(typed=typed):
                self.assertEqual(Order.clean_number(typed), number)


class OrderCodeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        base_catalog()
        cls.xwing = set_product(qty=2, price="8999")
        cls.staff = User.objects.create_user("admin@example.com", "Correct-horse-1", is_staff=True)
        cls.buyer = User.objects.create_user("buyer@example.com", "Correct-horse-1")

    def setUp(self):
        cache.clear()
        OrderSettings(telegram_username="brickhub_admin").save()
        self.admin = Client()
        self.admin.force_login(self.staff)

    def order(self, qty=1, user=None, **extra) -> Order:
        shop = Client()
        if user:
            shop.force_login(user)
        shop.post(reverse("cart:add"), {"product": self.xwing.pk, "quantity": qty})
        r = shop.post(reverse("orders:checkout"), dict(CHECKOUT, **extra))
        self.assertIn("/zamovlennia/", r["Location"])
        return Order.objects.latest("pk")

    def type(self, code, client=None):
        return (client or self.admin).post(reverse("panel:order_code"), {"code": code}, follow=True)

    @property
    def stock(self) -> int:
        return Inventory.objects.get(product=self.xwing).quantity

    # ----- typing the number ------------------------------------------------------------------------------
    def test_the_number_opens_the_order_and_puts_its_goods_aside(self):
        order = self.order(2)
        self.assertEqual(self.stock, 2)
        r = self.type(f"#{order.number}")
        self.assertRedirects(r, reverse("panel:order_detail", args=[order.pk]))
        self.assertContains(r, f"Замовлення №{order.number} прийнято, товари відкладено")
        self.assertContains(r, "Чекаємо на оплату")
        self.assertContains(r, 'value="pay"')
        order.refresh_from_db()
        self.assertEqual((order.status, order.payment_status), (Order.STATUS_AWAITING_PAYMENT, "pending"))
        self.assertEqual(self.stock, 0)
        event = order.events.last()
        self.assertEqual((event.status, event.created_by), (Order.STATUS_AWAITING_PAYMENT, self.staff))
        self.admin.post(reverse("panel:order_detail", args=[order.pk]), {"form": "action", "action": "pay"})
        order.refresh_from_db()
        self.assertEqual((order.status, order.payment_status), (Order.STATUS_PAID, "paid"))
        self.assertEqual(self.stock, 0)  # taken once, when the order was accepted

    def test_the_whole_message_can_be_pasted(self):
        order = self.order()
        r = self.type(order.payment_message)
        self.assertRedirects(r, reverse("panel:order_detail", args=[order.pk]))
        self.assertEqual(self.stock, 1)

    def test_the_same_number_again_only_opens_the_order(self):
        order = self.order()
        self.type(order.number)
        events = order.events.count()
        r = self.type(order.number)
        self.assertRedirects(r, reverse("panel:order_detail", args=[order.pk]))
        self.assertNotContains(r, "прийнято, товари відкладено</")
        self.assertEqual((self.stock, order.events.count()), (1, events))
        change_status(order, Order.STATUS_PAID)
        self.type(order.number)
        order.refresh_from_db()
        self.assertEqual(order.status, Order.STATUS_PAID)

    def test_an_unknown_number_is_explained_next_to_the_field(self):
        r = self.type("111111")
        self.assertRedirects(r, reverse("panel:orders") + "?code=111111")
        self.assertContains(r, "Замовлення №111111 не знайдено")
        self.assertContains(r, 'value="111111"')
        r = self.type("<script>alert(1)</script>")
        self.assertNotContains(r, "<script>alert(1)")
        self.assertEqual(self.type("  ").status_code, 200)

    def test_a_cancelled_order_opens_but_is_not_accepted(self):
        order = self.order()
        change_status(order, Order.STATUS_CANCELLED)
        r = self.type(order.number)
        self.assertContains(r, f"Замовлення №{order.number} скасоване")
        order.refresh_from_db()
        self.assertEqual((order.status, self.stock), (Order.STATUS_CANCELLED, 2))

    def test_the_last_one_goes_to_whoever_writes_first(self):
        first, second = self.order(2), self.order(2)
        self.type(second.number)
        r = self.type(first.number)
        self.assertRedirects(r, reverse("panel:order_detail", args=[first.pk]))
        self.assertContains(r, "на складі не вистачає товарів")
        self.assertContains(r, "потрібно 2, на складі 0")
        self.assertNotContains(r, 'value="accept"')
        first.refresh_from_db()
        self.assertEqual((first.status, self.stock), (Order.STATUS_NEW, 0))
        self.assertEqual(first.events.count(), 1)
        # the button of a page opened earlier, and the form with every status, do not get past the stock either
        detail = reverse("panel:order_detail", args=[first.pk])
        for data in ({"form": "action", "action": "accept"}, {"form": "status", "status": "paid"},
                     {"form": "meta", "tracking_number": "20450000000000"}):
            self.assertContains(self.admin.post(detail, data, follow=True), "Товарів не вистачає")
            first.refresh_from_db()
            self.assertEqual((first.status, first.payment_status, self.stock), (Order.STATUS_NEW, "pending", 0))
        # the second order is cancelled: now the first one can be accepted
        change_status(second, Order.STATUS_CANCELLED)
        self.assertEqual(missing_goods(first), [])
        self.type(first.number)
        first.refresh_from_db()
        self.assertEqual((first.status, self.stock), (Order.STATUS_AWAITING_PAYMENT, 0))

    def test_only_staff_can_accept_and_only_by_post(self):
        order = self.order(user=self.buyer)
        buyer = Client()
        for client in (Client(), buyer):
            r = client.post(reverse("panel:order_code"), {"code": order.number})
            self.assertIn(reverse("accounts:login"), r["Location"])
            buyer.force_login(self.buyer)
        self.assertEqual(self.admin.get(reverse("panel:order_code")).status_code, 405)
        order.refresh_from_db()
        self.assertEqual((order.status, self.stock), (Order.STATUS_NEW, 2))

    def test_the_field_is_on_the_first_page_and_on_the_orders_page(self):
        for name in ("panel:dashboard", "panel:orders"):
            r = self.admin.get(reverse(name))
            self.assertContains(r, f'action="{reverse("panel:order_code")}"')
            self.assertContains(r, 'name="code"')

    # ----- an order nobody has written about -----------------------------------------------------------------
    def test_a_new_order_holds_nothing_and_is_not_counted(self):
        order = self.order(2, user=self.buyer)
        self.assertEqual((self.stock, orders_in_work(), sales_by_owner()), (2, 0, {}))
        self.assertFalse(InventoryMovement.objects.filter(order=order).exists())
        dashboard = self.admin.get(reverse("panel:dashboard"))
        self.assertEqual(dashboard.context["w30"]["n"], 0)
        self.assertEqual(list(dashboard.context["top"]), [])
        self.assertEqual(list(dashboard.context["recent_orders"]), [])
        self.assertEqual({s["key"]: s["n"] for s in dashboard.context["stages"] if s["n"]}, {"new": 1})
        self.assertContains(dashboard, "?tab=new")
        people = {u.pk: u for u in self.admin.get(reverse("panel:users")).context["page"]}
        self.assertEqual((people[self.buyer.pk].n_orders, people[self.buyer.pk].spent), (0, None))

        accept_order(order)
        self.assertEqual(orders_in_work(), 1)
        self.assertEqual(self.admin.get(reverse("panel:dashboard")).context["w30"]["n"], 1)
        self.assertEqual(sales_by_owner()[None]["qty"], 2)
        people = {u.pk: u for u in self.admin.get(reverse("panel:users")).context["page"]}
        self.assertEqual((people[self.buyer.pk].n_orders, people[self.buyer.pk].spent), (1, order.total))

    def test_the_buyer_sees_it_waiting_for_payment_and_then_put_aside(self):
        order = self.order(user=self.buyer, email="buyer@example.com")
        shop = Client()
        shop.force_login(self.buyer)
        pages = [reverse("orders:success", args=[order.number]), reverse("accounts:order_detail", args=[order.number])]
        for url in pages + [reverse("accounts:orders")]:
            self.assertContains(shop.get(url), '<span class="status s-awaiting_payment">Очікує оплату</span>')
        for url in pages:
            self.assertContains(shop.get(url), "він відкладе товари для вас")
            self.assertNotContains(shop.get(url), "Товари відкладено для вас")
        mail.outbox.clear()
        with self.captureOnCommitCallbacks(execute=True):
            self.type(order.number)
        self.assertEqual(mail.outbox, [])  # the buyer is in the chat right now
        for url in pages:
            self.assertContains(shop.get(url), "Товари відкладено для вас")

    # ----- the goods follow the status ------------------------------------------------------------------------
    def test_goods_come_back_once_and_are_taken_again(self):
        order = self.order(2)
        sold = lambda: Product.objects.get(pk=self.xwing.pk).sold_count  # noqa: E731
        change_status(order, Order.STATUS_CANCELLED)
        self.assertEqual((self.stock, sold()), (2, 0))  # nothing was taken, nothing comes back
        change_status(order, Order.STATUS_NEW)
        accept_order(order)
        self.assertEqual((self.stock, sold()), (0, 2))
        change_status(order, Order.STATUS_NEW)  # accepted by mistake
        self.assertEqual((self.stock, sold()), (2, 0))
        accept_order(order)
        change_status(order, Order.STATUS_SHIPPED)
        self.assertEqual(self.stock, 0)
        change_status(order, Order.STATUS_RETURNED)
        change_status(order, Order.STATUS_CANCELLED)
        self.assertEqual((self.stock, sold()), (2, 0))
        change_status(order, Order.STATUS_AWAITING_PAYMENT)  # the cancelled order is opened again
        self.assertEqual((self.stock, sold()), (0, 2))
        self.assertEqual(sum(InventoryMovement.objects.filter(order=order).values_list("change", flat=True)), -2)

    def test_a_stale_button_does_nothing(self):
        order = self.order()
        stale = Order.objects.get(pk=order.pk)
        accept_order(order)
        self.assertFalse(accept_order(stale))
        with self.assertRaises(ActionError):
            apply_action(stale, "accept")
        self.assertEqual(self.stock, 1)

    def test_orders_from_before_the_update_stay_accepted(self):
        # they took their goods at checkout whatever their status said
        old, new = self.order(), self.order()
        accept_order(old)
        Order.objects.filter(pk=old.pk).update(status=Order.STATUS_NEW)
        migration = import_module("orders.migrations.0004_new_orders_hold_no_goods")
        migration.accept_orders_that_took_goods(apps, None)
        old.refresh_from_db()
        new.refresh_from_db()
        self.assertEqual((old.status, new.status), (Order.STATUS_AWAITING_PAYMENT, Order.STATUS_NEW))
        change_status(old, Order.STATUS_CANCELLED)
        self.assertEqual(self.stock, 2)
