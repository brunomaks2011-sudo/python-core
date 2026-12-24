"""How a buyer reaches the shop: the Telegram username from the panel is on every page, and nowhere without one."""
from django.conf import settings
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.urls import reverse

from accounts.models import User
from orders.models import OrderSettings

from .factories import base_catalog, set_product

LINK = 'href="https://t.me/bananaksksks" target="_blank" rel="noopener"'
NO_CONTACTS = {**settings.SHOP, "TELEGRAM_ADMIN": "", "PHONE": "", "EMAIL": ""}


def part(page: str, start: str, end: str) -> str:
    return page.split(start, 1)[1].split(end, 1)[0]


class ShopContactTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        base_catalog()
        cls.product = set_product()

    def setUp(self):
        cache.clear()

    def page(self, name, *args) -> str:
        r = self.client.get(name if name.startswith("/") else reverse(name, args=args))
        self.assertEqual(r.status_code, 200)
        return r.content.decode()

    def test_the_username_is_there_from_the_start(self):
        # a migration has put it in: nobody has to set anything up after an update
        self.assertEqual(OrderSettings.get().telegram, "bananaksksks")

    def test_every_page_leads_to_telegram(self):
        for page in (self.page("core:home"), self.page(self.product.get_absolute_url()), self.page("cart:detail"),
                     self.page("accounts:login")):
            strip, footer = part(page, '<div class="topbar">', "</nav>"), part(page, '<footer class="footer">', "</footer>")
            menu = part(page, '<aside class="drawer drawer-left"', "</aside>")
            for place in (strip, footer, menu):
                self.assertEqual(place.count(LINK), 1)
                self.assertIn("@bananaksksks", place)
            self.assertIn(f'href="{reverse("catalog:reviews")}"', footer)
            self.assertIn(f'href="{reverse("catalog:reviews")}"', menu)

    def test_the_contact_is_next_to_the_reviews(self):
        for url in (reverse("core:home"), self.product.get_absolute_url()):
            block = part(part(self.page(url), '<main id="main">', "</main>"), 'id="reviews"', "</section>")
            self.assertIn(LINK, block)
            self.assertIn("Зв'язатися з магазином", block)

    def test_information_pages_name_it(self):
        with override_settings(SHOP=NO_CONTACTS):
            contacts = part(self.page("core:contacts"), '<main id="main">', "</main>")
            self.assertIn(f'class="tg-chip" {LINK}', contacts)
            self.assertNotIn("SHOP_PHONE", contacts)  # a note for whoever sets the site up, not for buyers
            returns = part(self.page("core:returns"), '<main id="main">', "</main>")
            self.assertIn("Напишіть нам у Telegram", returns)
            self.assertNotIn("зателефонуйте", returns)
        with override_settings(SHOP={**NO_CONTACTS, "PHONE": "+380 00 000 00 00"}):
            self.assertIn("</a> або зателефонуйте, вказавши", self.page("core:returns"))

    def test_without_a_username_there_is_no_link_to_nowhere(self):
        OrderSettings(telegram_username="").save()
        with override_settings(SHOP=NO_CONTACTS):
            for name in ("core:home", "core:contacts", "core:returns", "core:privacy"):
                with self.subTest(name):
                    page = self.page(name)
                    for trace in ("t.me/", "tg-chip", "tb-tg", "footer-tg"):
                        self.assertNotIn(trace, page)
            self.assertIn("SHOP_PHONE", self.page("core:contacts"))
            self.assertIn("Напишіть або зателефонуйте нам, вказавши", self.page("core:returns"))

    def test_a_new_username_from_the_panel_replaces_it_everywhere(self):
        staff = User.objects.create_user("boss@example.com", "Correct-horse-1", is_staff=True)
        self.client.force_login(staff)
        self.client.post(reverse("panel:order_settings"), {"telegram_username": "@brickhub_shop"})
        page = self.page("core:home")
        self.assertNotIn("bananaksksks", page)
        self.assertGreaterEqual(page.count("https://t.me/brickhub_shop"), 4)

    def test_the_privacy_page_tells_what_a_review_shows(self):
        page = self.page("core:privacy")
        self.assertIn("Відгук, оцінку, фото до них і ваше ім'я видно всім на сайті", page)
