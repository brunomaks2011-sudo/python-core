"""Ordering with payment through the administrator in Telegram: from the cart to «Оплачене» in the panel."""
import re
from decimal import Decimal
from importlib import import_module
from unittest import mock

from django.apps import apps
from django.core.cache import cache
from django.test import TestCase
from django.urls import reverse

from accounts.models import User
from catalog.models import Inventory
from orders.models import Order, OrderNumber, OrderSettings
from orders.services import ActionError, accept_order, apply_action

from .factories import base_catalog, part_product, set_product

CHECKOUT = {
    "first_name": "Іван", "last_name": "Петренко", "phone": "067 123 45 67",
    "delivery_method": "np_warehouse", "city": "Київ", "np_warehouse": "Відділення №1", "agree": "on",
}


class TelegramOrderTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.colors = base_catalog()
        cls.part = part_product(color=cls.colors["red"], qty=50, price="6.00")
        cls.xwing = set_product(qty=2, price="8999")
        cls.staff = User.objects.create_user("admin@example.com", "Correct-horse-1", is_staff=True)
        cls.buyer = User.objects.create_user("buyer@example.com", "Correct-horse-1")

    def setUp(self):
        cache.clear()
        OrderSettings(telegram_username="brickhub_admin").save()

    def add(self, product, qty=1, client=None):
        (client or self.client).post(reverse("cart:add"), {"product": product.pk, "quantity": qty})

    def checkout(self, **extra):
        return self.client.post(reverse("orders:checkout"), dict(CHECKOUT, **extra))

    def place(self, **extra):
        self.add(self.part, 10)
        self.add(self.xwing, 1)
        r = self.checkout(**extra)
        self.assertEqual(r.status_code, 302, getattr(r, "context", None) and r.context["form"].errors)
        return Order.objects.latest("pk"), r

    # ----- the buyer --------------------------------------------------------------------------------------
    def test_order_is_saved_with_a_short_number_and_waits_for_the_buyer_to_write(self):
        order, _ = self.place(comment="Подзвоніть перед відправкою")
        self.assertRegex(order.number, r"^\d{6}$")
        self.assertTrue(OrderNumber.objects.filter(number=order.number).exists())
        self.assertEqual((order.status, order.buyer_status), (Order.STATUS_NEW, Order.STATUS_AWAITING_PAYMENT))
        self.assertEqual(order.payment_status, "pending")
        self.assertEqual(order.payment_method, Order.PAYMENT_TELEGRAM)
        self.assertEqual((order.first_name, order.last_name, order.phone), ("Іван", "Петренко", "+380671234567"))
        self.assertEqual((order.city, order.np_warehouse), ("Київ", "Відділення №1"))
        self.assertEqual(order.comment, "Подзвоніть перед відправкою")
        self.assertEqual(order.total, Decimal("9059.00"))
        self.assertEqual(sorted(order.items.values_list("quantity", "unit_price")),
                         [(1, Decimal("8999.00")), (10, Decimal("6.00"))])
        self.assertIsNotNone(order.status_changed_at)
        self.assertEqual(Inventory.objects.get(product=self.xwing).quantity, 2)  # not put aside yet

    def test_success_page_sends_the_buyer_to_telegram(self):
        order, r = self.place()
        page = self.client.get(r["Location"])
        self.assertContains(page, "Ваше замовлення успішно оформлено!")
        self.assertContains(page, f"№{order.number}")
        self.assertContains(page, "НАПИСАТИ АДМІНІСТРАТОРУ В TELEGRAM")
        self.assertContains(page, 'href="https://t.me/brickhub_admin"')
        self.assertContains(page, "@brickhub_admin")
        message = f"Вітаю! Хочу оплатити замовлення №{order.number} на суму 9 059 грн"
        self.assertEqual(order.payment_message, message)
        self.assertContains(page, f'data-copy="{message}"')
        self.assertContains(page, "Скопіювати повідомлення")
        self.assertContains(page, "Іван Петренко")
        self.assertContains(page, "Нова пошта — відділення")
        self.assertContains(page, "X-Wing Starfighter")
        # the page stays after a reload and in the buyer's session, but not for anyone else
        self.assertEqual(self.client.get(reverse("orders:success", args=[order.number])).status_code, 200)
        from django.test import Client

        self.assertEqual(Client().get(reverse("orders:success", args=[order.number])).status_code, 404)

    def test_the_username_the_shop_owner_named_is_the_link_after_the_order_number(self):
        migration = import_module("orders.migrations.0005_admin_telegram")
        OrderSettings(telegram_username="old_name", pickup_address="Київ, вул. Цеглинкова, 1").save()
        migration.set_admin_telegram(apps, None)
        self.assertEqual(OrderSettings.objects.get().pickup_address, "Київ, вул. Цеглинкова, 1")  # the rest stays
        OrderSettings.objects.all().delete()
        migration.set_admin_telegram(apps, None)  # nothing was saved in the panel yet
        cache.clear()
        self.assertEqual(OrderSettings.get().telegram_url, "https://t.me/bananaksksks")
        self.client.force_login(self.buyer)
        order, r = self.place()
        link = r'<a href="https://t\.me/bananaksksks" target="_blank" rel="noopener">(<b>)?@bananaksksks(</b>)?</a>'
        for url in (r["Location"], reverse("accounts:order_detail", args=[order.number])):
            page = self.client.get(url).content.decode()
            self.assertEqual(len(re.findall(link, page)), 2)  # in the first step and under the button
            self.assertRegex(page, r'class="btn-tg" href="https://t\.me/bananaksksks"')

    def test_without_a_telegram_username_the_page_still_tells_what_next(self):
        OrderSettings(telegram_username="").save()
        _, r = self.place()
        page = self.client.get(r["Location"])
        self.assertNotContains(page, "НАПИСАТИ АДМІНІСТРАТОРУ В TELEGRAM")
        self.assertContains(page, "зв'яжеться з вами за номером")
        self.assertContains(page, "Скопіювати повідомлення")

    def test_the_same_form_sent_twice_makes_one_order(self):
        self.add(self.part, 3)
        token = "a" * 32
        first = self.checkout(checkout_token=token)
        second = self.checkout(checkout_token=token)
        self.assertEqual(Order.objects.count(), 1)
        self.assertEqual(first["Location"], second["Location"])
        self.assertEqual(Order.objects.get().items.get().quantity, 3)

    def test_checkout_page_hands_out_a_token_and_no_payment_choice(self):
        self.add(self.part, 1)
        html = self.client.get(reverse("orders:checkout")).content.decode()
        self.assertRegex(html, r'name="checkout_token" value="[0-9a-f]{32}"')
        self.assertNotIn('name="payment_method"', html)
        self.assertIn("Через адміністратора в Telegram", html)

    def test_email_is_optional_but_needed_for_an_account(self):
        order, _ = self.place()
        self.assertEqual(order.email, "")
        self.add(self.part, 1)
        r = self.checkout(create_account="on", password="Correct-horse-2")
        self.assertContains(r, "Для акаунта потрібна електронна пошта")

    def test_required_fields_and_delivery_specific_ones(self):
        self.add(self.part, 1)
        r = self.client.post(reverse("orders:checkout"), {"delivery_method": "np_courier", "agree": "on"})
        for text in ("Це поле обов", "Вкажіть місто", "Вкажіть адресу доставки"):
            self.assertContains(r, text)
        r = self.checkout(phone="123")
        self.assertContains(r, "Вкажіть український номер")
        self.assertFalse(Order.objects.exists())

    def test_pickup_only_when_the_shop_has_a_pickup_point(self):
        self.add(self.part, 2)
        self.assertNotContains(self.client.get(reverse("orders:checkout")), 'value="pickup"')
        OrderSettings(telegram_username="brickhub_admin", pickup_address="Київ, вул. Цеглинкова, 1",
                      pickup_note="Пн–Пт 10–19").save()
        self.assertContains(self.client.get(reverse("orders:checkout")), 'value="pickup"')
        r = self.client.post(reverse("orders:checkout"), {**CHECKOUT, "delivery_method": "pickup", "city": "",
                                                          "np_warehouse": ""})
        self.assertEqual(r.status_code, 302)
        order = Order.objects.get()
        self.assertEqual((order.address, order.city, order.delivery_cost), ("Київ, вул. Цеглинкова, 1", "", 0))
        self.assertEqual(order.total, Decimal("12.00"))

    def test_numbers_are_never_given_twice(self):
        order, _ = self.place()
        taken = int(order.number) - 100_000
        order.delete()
        # the generator draws the deleted order's number first: it must be skipped
        with mock.patch("orders.models.secrets.randbelow", side_effect=[taken, 555_555]):
            self.assertEqual(Order._next_number(), "655555")

    def test_buyer_can_not_mark_an_order_paid(self):
        order, _ = self.place()
        detail = reverse("panel:order_detail", args=[order.pk])
        r = self.client.post(detail, {"form": "action", "action": "pay"})
        self.assertEqual(r.status_code, 302)
        self.assertIn(reverse("accounts:login"), r["Location"])
        self.client.force_login(self.buyer)
        self.client.post(detail, {"form": "action", "action": "pay"})
        order.refresh_from_db()
        self.assertEqual((order.status, order.payment_status), (Order.STATUS_NEW, "pending"))

    # ----- the administrator ----------------------------------------------------------------------------
    def test_admin_finds_an_order_by_the_number_from_telegram(self):
        order, _ = self.place()
        self.client.force_login(self.staff)
        for typed in (f"#{order.number}", f"№ {order.number}", f" {order.number} "):
            r = self.client.get(reverse("panel:orders"), {"q": typed})
            self.assertRedirects(r, reverse("panel:order_detail", args=[order.pk]), fetch_redirect_response=False)
        r = self.client.get(reverse("panel:orders"), {"q": "#000000"})
        self.assertContains(r, "замовлень немає")

    def test_tabs_count_orders_by_stage(self):
        order, _ = self.place()
        self.client.force_login(self.staff)
        html = self.client.get(reverse("panel:orders")).content.decode()
        self.assertRegex(html, r"Нові<span>1</span>")
        self.assertRegex(html, r"Очікують оплату<span>0</span>")
        self.assertIn("ще не написав", html)
        self.client.get(reverse("panel:order_detail", args=[order.pk]))  # looking at an order changes nothing
        self.assertContains(self.client.get(reverse("panel:orders"), {"tab": "new"}), f"#{order.number}</a>")
        accept_order(order, by=self.staff)
        html = self.client.get(reverse("panel:orders"), {"tab": "new"}).content.decode()
        self.assertRegex(html, r"Нові<span>0</span>")
        self.assertRegex(html, r"Очікують оплату<span>1</span>")
        self.assertNotIn(f"#{order.number}</a>", html)

    def test_admin_confirms_payment_then_ships_and_completes(self):
        order, _ = self.place()
        self.client.force_login(self.staff)
        detail = reverse("panel:order_detail", args=[order.pk])
        page = self.client.get(detail)
        self.assertContains(page, "Покупець ще не написав")
        self.assertNotContains(page, 'value="pay"')  # first the goods are put aside, then the money
        self.client.post(detail, {"form": "action", "action": "accept"})
        page = self.client.get(detail)
        self.assertContains(page, "Чекаємо на оплату")
        self.assertContains(page, "Підтвердити оплату")
        self.assertContains(page, "Іван Петренко")
        self.assertContains(page, "Відділення №1")
        self.client.post(detail, {"form": "action", "action": "pay"})
        order.refresh_from_db()
        self.assertEqual((order.status, order.payment_status), (Order.STATUS_PAID, "paid"))
        self.assertIsNotNone(order.paid_at)
        paid_at = order.paid_at
        self.assertNotContains(self.client.get(detail), 'value="pay"')  # no second confirmation
        with self.assertRaises(ActionError):
            apply_action(order, "pay", by=self.staff)
        for action, status in (("assemble", Order.STATUS_ASSEMBLING), ("ship", Order.STATUS_SHIPPED),
                               ("complete", Order.STATUS_COMPLETED)):
            self.client.post(detail, {"form": "action", "action": action})
            order.refresh_from_db()
            self.assertEqual(order.status, status)
        self.assertEqual(order.paid_at, paid_at)
        self.assertEqual(order.events.count(), 6)
        # the buyer sees it paid
        self.assertContains(self.client.get(reverse("orders:success", args=[order.number]) +
                                            f"?t={order.access_token}"), "Оплату підтверджено")
        # the order stays in the list
        self.assertContains(self.client.get(reverse("panel:orders"), {"tab": "completed"}), f"#{order.number}")

    def test_cancel_asks_first_and_gives_the_goods_back(self):
        order, _ = self.place()
        accept_order(order)
        self.assertEqual(Inventory.objects.get(product=self.xwing).quantity, 1)
        self.client.force_login(self.staff)
        detail = reverse("panel:order_detail", args=[order.pk])
        self.assertContains(self.client.get(detail), "Скасувати замовлення #")  # the confirmation text
        self.client.post(detail, {"form": "action", "action": "cancel"})
        order.refresh_from_db()
        self.assertEqual(order.status, Order.STATUS_CANCELLED)
        self.assertEqual(Inventory.objects.get(product=self.xwing).quantity, 2)
        with self.assertRaises(ActionError):
            apply_action(order, "pay", by=self.staff)

    def test_settings_take_a_username_in_any_form(self):
        self.client.force_login(self.staff)
        for typed in ("@shop_admin", "https://t.me/shop_admin", "t.me/shop_admin/"):
            self.client.post(reverse("panel:order_settings"), {"telegram_username": typed, "pickup_address": "",
                                                               "pickup_note": ""})
            self.assertEqual(OrderSettings.get().telegram, "shop_admin")
        r = self.client.post(reverse("panel:order_settings"), {"telegram_username": "a b"})
        self.assertContains(r, "латинські літери")
        self.assertTrue(re.search("shop_admin", OrderSettings.get().telegram_url))
