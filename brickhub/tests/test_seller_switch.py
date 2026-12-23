"""The switch «Чиї товари бачать покупці»: all goods of one seller leave the public site and come back as they were."""
from io import BytesIO

from django.core import mail
from django.core.cache import cache
from django.test import Client, TestCase
from django.urls import reverse
from openpyxl import load_workbook

from accounts.models import User
from cart.models import PromoCode
from catalog.models import Favorite, Inventory, Product, Review, StockNotification, Theme
from orders.models import Order
from orders.services import accept_order

from .factories import base_catalog, minifig_product, part_product, set_product
from .test_telegram_orders import CHECKOUT

FETCH = {"HTTP_X_REQUESTED_WITH": "fetch"}


class SellerSwitchTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.colors = base_catalog()
        cls.boss = User.objects.create_superuser("boss@example.com", "Correct-horse-1", first_name="Максим")
        cls.partner = User.objects.create_user("partner@example.com", "Correct-horse-1", is_staff=True,
                                               first_name="Олег")
        cls.buyer = User.objects.create_user("buyer@example.com", "Correct-horse-1")
        # the same brick in two colours, each of its own seller; a set of the partner in two series
        cls.mine = part_product(color=cls.colors["red"], qty=100, price="10")
        cls.his_brick = part_product(color=cls.colors["black"], qty=50, price="4", element="300126")
        cls.his_set = set_product(qty=3, price="900")
        cls.nobodys = minifig_product(price="150")
        cls.his_draft = set_product("60400-1", "Go-Karts", qty=2, price="300", theme_slug="city")
        city = Theme.objects.get(slug="city")
        Product.objects.filter(pk=cls.mine.pk).update(owner=cls.boss)
        Product.objects.filter(pk__in=[cls.his_brick.pk, cls.his_set.pk, cls.his_draft.pk]).update(owner=cls.partner)
        Product.objects.filter(pk=cls.his_set.pk).update(theme2=city, is_new=True, is_rare=True)
        Product.objects.filter(pk=cls.his_draft.pk).update(is_active=False)  # hidden on its own, long ago

    def setUp(self):
        cache.clear()
        self.panel = Client()
        self.panel.force_login(self.boss)

    def switch(self, show, seller=None, client=None):
        return (client or self.panel).post(reverse("panel:owner_site", args=[(seller or self.partner).pk]),
                                           {"show": "1" if show else "0"}, follow=True)

    def fresh(self, product) -> Product:
        return Product.objects.get(pk=product.pk)

    # ----- the public site ------------------------------------------------------------------------------------
    def test_his_goods_leave_every_public_page_and_come_back(self):
        brick, xwing = self.his_brick.get_absolute_url(), self.his_set.get_absolute_url()
        pages = [
            ("home", reverse("core:home"), xwing),
            ("catalogue", reverse("catalog:index"), xwing),
            ("sets", reverse("catalog:category", args=["nabory"]), xwing),
            ("bricks", reverse("catalog:category", args=["tsehlynky"]), brick),
            ("series", reverse("catalog:theme", args=["star-wars"]), xwing),
            ("second series", reverse("catalog:theme", args=["city"]), xwing),
            ("new", reverse("catalog:collection", args=["novynky"]), xwing),
            ("search by number", reverse("catalog:search") + "?q=75355", xwing),
            ("search by name", reverse("catalog:search") + "?q=X-Wing", xwing),
            ("suggestions", reverse("catalog:suggest") + "?q=75355", xwing),
            ("colour", reverse("catalog:color", args=["black"]), brick),
            ("part finder", reverse("catalog:part_finder") + "?color=black", reverse("catalog:part_design", args=["3001"])),
            ("part", reverse("catalog:part_design", args=["3001"]), brick),
            ("other colours on my product", self.mine.get_absolute_url(), brick),
            ("sitemap", reverse("core:sitemap"), xwing),
        ]
        for shown in (True, False, True):
            self.switch(shown)
            for name, url, link in pages:
                with self.subTest(page=name, shown=shown):
                    self.assertEqual(link in self.client.get(url).content.decode(), shown)

    def test_goods_of_the_others_stay(self):
        self.switch(False)
        catalogue = self.client.get(reverse("catalog:index")).content.decode()
        for product in (self.mine, self.nobodys):
            self.assertIn(product.get_absolute_url(), catalogue)
            self.assertEqual(self.client.get(product.get_absolute_url()).status_code, 200)

    def test_numbers_on_the_site_do_not_count_hidden_goods(self):
        def numbers():
            series = {s.slug: s.n for s in self.client.get(reverse("core:home")).context["series"]}
            colors = {c.slug: c.n for c in self.client.get(reverse("catalog:colors") + "?all=1").context["colors"]}
            finder = self.client.get(reverse("catalog:part_finder")).context
            found = self.client.get(reverse("catalog:search") + "?q=3001").context["design"]
            tip = self.client.get(reverse("catalog:suggest") + "?q=3001").json()["design"]
            return {"star-wars": series["star-wars"], "city": series["city"], "red": colors["red"],
                    "black": colors["black"], "part colours": finder["rows"][0]["part"].n_colors,
                    "from": finder["rows"][0]["part"].pmin, "colour filter": [c.slug for c in finder["colors"]],
                    "search": (found["colors"], found["pmin"], found["stock"]), "suggest": tip["colors"],
                    "total": self.client.get(reverse("catalog:index")).context["listing"].total}

        self.assertEqual(numbers(), {
            "star-wars": 1, "city": 1, "red": 1, "black": 1, "part colours": 2, "from": 4,
            "colour filter": ["black", "red"], "search": (2, 4, 150), "suggest": 2, "total": 4})
        self.switch(False)
        self.assertEqual(numbers(), {
            "star-wars": 0, "city": 0, "red": 1, "black": 0, "part colours": 1, "from": 10,
            "colour filter": ["red"], "search": (1, 10, 100), "suggest": 1, "total": 2})

    def test_a_part_is_found_by_the_colours_on_the_site_with_the_price_of_the_colour(self):
        finder = reverse("catalog:part_finder")
        for color, shown, price in (("black", True, 4), ("red", True, 10), ("red", False, 10)):
            self.switch(shown)
            part = self.client.get(finder, {"color": color}).context["rows"][0]["part"]
            self.assertEqual((part.design_id, part.pmin), ("3001", price), color)
        self.assertEqual(self.client.get(finder, {"color": "black"}).context["rows"], [])

    def test_nothing_is_left_of_a_part_only_he_sells(self):
        plate = part_product("3020", "Plate 2 x 4", "Пластина 2 × 4", color=self.colors["red"])
        Product.objects.filter(pk=plate.pk).update(owner=self.partner)
        neighbours = reverse("catalog:part_design", args=["3001"])
        self.assertContains(self.client.get(neighbours), "/3020/")
        for link in ("/detali/3020/", "/serii/star-wars/"):
            self.assertContains(self.client.get(reverse("core:sitemap")), link)
        self.switch(False)
        self.assertNotContains(self.client.get(neighbours), "/3020/")
        self.assertEqual(self.client.get(reverse("catalog:part_design", args=["3020"])).status_code, 404)
        self.assertNotContains(self.client.get(reverse("catalog:part_finder")), "/3020/")
        self.assertIsNone(self.client.get(reverse("catalog:search") + "?q=3020").context["design"])
        self.assertIsNone(self.client.get(reverse("catalog:suggest") + "?q=3020").json()["design"])
        for link in ("/detali/3020/", "/serii/star-wars/"):
            self.assertNotContains(self.client.get(reverse("core:sitemap")), link)

    def test_hidden_parts_do_not_push_the_others_out_of_the_neighbours(self):
        plates = [part_product(f"30{n}", f"Plate {n}", f"Пластина {n}", color=self.colors["red"]).pk for n in range(20, 33)]
        Product.objects.filter(pk__in=plates[:12]).update(owner=self.partner)
        self.switch(False)
        neighbours = self.client.get(reverse("catalog:part_design", args=["3001"])).context["related"]
        self.assertEqual([row["part"].design_id for row in neighbours], ["3032"])

    def test_only_staff_can_open_his_product_and_they_see_that_buyers_cannot(self):
        url = self.his_set.get_absolute_url()
        buyer = Client()
        buyer.force_login(self.buyer)
        self.assertNotContains(self.panel.get(url), "Покупці не бачать")
        self.switch(False)
        for client in (self.client, buyer):
            self.assertEqual(client.get(url).status_code, 404)
        self.assertContains(self.panel.get(url), "Покупці не бачать цей товар.</b> Товари продавця «Олег» приховано")
        self.assertContains(self.panel.get(self.his_draft.get_absolute_url()), "вимкнено «Показувати на сайті»")

    # ----- buying ---------------------------------------------------------------------------------------------
    def test_a_hidden_product_cannot_be_bought(self):
        self.switch(False)
        r = self.client.post(reverse("cart:add"), {"product": self.his_set.pk}, **FETCH)
        self.assertEqual((r.status_code, r.json()["message"]), (400, "Цей товар недоступний для замовлення."))
        r = self.client.post(reverse("cart:quick_order"), {"lines": "75355\n3001 Red 2\n3001 Black 2"})
        self.assertEqual([row["error"] for row in r.context["rows"]],
                         ["Не знайдено в асортименті", "", "Не знайдено в асортименті"])

    def test_what_was_in_the_cart_before_is_not_ordered(self):
        for product in (self.his_set, self.mine):
            self.client.post(reverse("cart:add"), {"product": product.pk})
        self.assertContains(self.client.get(reverse("core:home")), 'data-cart-count data-count="2"')
        self.switch(False)
        self.assertContains(self.client.get(reverse("core:home")), 'data-cart-count data-count="1"')
        r = self.client.get(reverse("cart:detail"))
        self.assertContains(r, "«X-Wing Starfighter» більше не продається")
        self.assertContains(r, "Недоступно")
        self.assertNotContains(r, self.his_set.get_absolute_url())  # the page behind the link is closed
        self.assertEqual((r.context["summary"].total, r.context["summary"].count), (10, 1))
        mini = self.client.post(reverse("cart:add"), {"product": self.mine.pk}, **FETCH).json()
        self.assertEqual((mini["count"], self.his_set.get_absolute_url() in mini["mini"]), (2, False))
        self.assertNotContains(self.client.get(reverse("orders:checkout")), "X-Wing")
        self.client.post(reverse("orders:checkout"), CHECKOUT)
        self.assertEqual([i.sku for i in Order.objects.get().items.all()], [self.mine.sku])

    def test_a_promo_code_does_not_work_for_hidden_goods(self):
        PromoCode.objects.create(code="SETS", scope="set", value=10)
        for product in (self.his_set, self.mine):
            self.client.post(reverse("cart:add"), {"product": product.pk})
        for shown, answer in ((False, "немає товарів, на які діє цей промокод"), (True, "Промокод SETS застосовано")):
            self.switch(shown)
            r = self.client.post(reverse("cart:promo"), {"code": "SETS"}, follow=True)
            self.assertContains(r, answer)
            self.assertEqual("застосовано" in r.content.decode(), shown)
        self.assertEqual(r.context["summary"].discount, 90)
        self.switch(False)  # a code that is already in the cart gives no discount for them either
        self.assertEqual(self.client.get(reverse("cart:detail")).context["summary"].total, 10)

    def test_an_order_of_hidden_goods_only_is_refused(self):
        self.client.post(reverse("cart:add"), {"product": self.his_set.pk})
        self.switch(False)
        self.client.post(reverse("orders:checkout"), CHECKOUT)
        self.assertFalse(Order.objects.exists())

    def test_an_order_made_before_goes_on_as_usual(self):
        self.client.force_login(self.buyer)
        self.client.post(reverse("cart:add"), {"product": self.his_set.pk})
        self.client.post(reverse("orders:checkout"), CHECKOUT)
        order, link = Order.objects.get(), self.his_set.get_absolute_url()
        done, mine = reverse("orders:success", args=[order.number]), reverse("accounts:order_detail", args=[order.number])
        for url in (done, mine):
            self.assertContains(self.client.get(url), link)
        self.switch(False)
        for url in (done, mine):
            r = self.client.get(url)
            self.assertContains(r, "X-Wing Starfighter")
            self.assertNotContains(r, link)
        accept_order(order)
        self.assertEqual(Inventory.objects.get(product=self.his_set).quantity, 2)
        r = self.client.post(reverse("accounts:order_repeat", args=[order.number]), follow=True)
        self.assertContains(r, "Немає в наявності: X-Wing Starfighter")

    # ----- lists a buyer keeps --------------------------------------------------------------------------------
    def test_favourites_and_comparison_hide_it_and_remember_it(self):
        guest, buyer = Client(), Client()
        buyer.force_login(self.buyer)
        for client in (guest, buyer):
            for product in (self.his_set, self.mine):
                client.post(reverse("catalog:toggle_favorite", args=[product.pk]))
                client.post(reverse("catalog:toggle_compare", args=[product.pk]))
        link = self.his_set.get_absolute_url()
        for shown, count in ((True, 2), (False, 1), (True, 2)):
            self.switch(shown)
            for client in (guest, buyer):
                with self.subTest(shown=shown, guest=client is guest):
                    favourites, compare = (client.get(reverse(f"catalog:{n}")) for n in ("favorites", "compare"))
                    self.assertEqual(link in favourites.content.decode(), shown)
                    self.assertEqual(link in compare.content.decode(), shown)
                    self.assertContains(favourites, f'data-fav-count data-count="{count}"')
                    self.assertContains(favourites, f'data-compare-count data-count="{count}"')
            self.assertEqual(buyer.get(reverse("accounts:dashboard")).context["favorites_count"], count)
        self.assertEqual(Favorite.objects.count(), 2)

    def test_letters_reviews_and_subscriptions_wait(self):
        Inventory.objects.filter(product=self.his_set).update(quantity=0)
        self.client.force_login(self.buyer)
        subscribe = reverse("catalog:stock_notify", args=[self.his_set.pk])
        self.client.post(subscribe)
        self.switch(False)
        with self.captureOnCommitCallbacks(execute=True):
            stock = Inventory.objects.get(product=self.his_set)
            stock.quantity = 4
            stock.save()
        self.assertEqual(mail.outbox, [])
        self.assertTrue(StockNotification.objects.get().notified_at is None)
        page = self.client.get(reverse("accounts:notifications"))
        self.assertContains(page, "X-Wing Starfighter")
        self.assertNotContains(page, self.his_set.get_absolute_url())
        self.assertNotContains(page, "Уже в наявності")
        self.assertEqual(self.client.post(subscribe).status_code, 404)
        r = self.client.post(reverse("catalog:review_create", args=[self.his_set.pk]), {"rating": 5, "text": "Клас"})
        self.assertEqual((r.status_code, Review.objects.count()), (404, 0))
        waiting = self.panel.get(reverse("panel:notifications"))
        self.assertContains(waiting, "Товар приховано з сайту")
        self.assertNotContains(waiting, "Надіслати листи")
        # the goods are back: now the subscriber hears that they are in stock, once
        self.assertContains(self.switch(True), "Надіслано листів про надходження: 1")
        self.assertEqual([m.to for m in mail.outbox], [[self.buyer.email]])
        self.switch(False)
        self.assertNotContains(self.switch(True), "Надіслано листів")
        self.assertEqual(len(mail.outbox), 1)

    def test_no_letter_about_goods_that_are_sold_out_when_the_seller_is_back(self):
        Inventory.objects.filter(product=self.his_set).update(quantity=0)
        StockNotification.objects.create(product=self.his_set, email="fan@example.com")
        self.assertContains(self.panel.get(reverse("panel:notifications")), "Поповнити склад")
        self.switch(False)
        self.switch(True)
        self.assertEqual(mail.outbox, [])
        self.assertIsNone(StockNotification.objects.get().notified_at)

    # ----- the panel ------------------------------------------------------------------------------------------
    def test_the_switch_changes_no_listing(self):
        before = list(Product.objects.order_by("pk").values())
        r = self.switch(False)
        self.assertContains(r, "Олег: з сайту приховано 2 товари. У панелі вони залишилися")
        self.assertContains(r, 'aria-checked="false" aria-label="Олег: приховано"')
        self.assertContains(r, 'aria-checked="true" aria-label="Максим: на сайті"')
        self.assertEqual(list(Product.objects.order_by("pk").values()), before)
        r = self.switch(True)
        self.assertContains(r, "Олег: на сайті знову 2 товари")
        self.assertContains(r, 'aria-checked="true" aria-label="Олег: на сайті"')
        self.assertEqual(list(Product.objects.order_by("pk").values()), before)
        # what was hidden on its own did not turn up together with its seller
        self.assertEqual(self.client.get(self.his_draft.get_absolute_url()).status_code, 404)

    def test_who_may_use_it(self):
        url = reverse("panel:owner_site", args=[self.partner.pk])
        buyer = Client()
        buyer.force_login(self.buyer)
        for client in (self.client, buyer):
            self.assertIn(reverse("accounts:login"), client.post(url, {"show": "0"})["Location"])
        self.assertEqual(self.panel.get(url).status_code, 405)
        self.partner.refresh_from_db()
        self.assertTrue(self.partner.goods_on_site)
        for stranger in (self.buyer.pk, 99999):
            self.assertEqual(self.panel.post(reverse("panel:owner_site", args=[stranger]), {"show": "0"}).status_code, 404)
        self.buyer.refresh_from_db()
        self.assertTrue(self.buyer.goods_on_site)
        colleague = Client()
        colleague.force_login(self.partner)
        self.switch(False, seller=self.boss, client=colleague)
        self.boss.refresh_from_db()
        self.assertFalse(self.boss.goods_on_site)

    def test_the_goods_list_tells_what_buyers_see(self):
        def listed(**params):
            r = self.panel.get(reverse("panel:products"), params)
            return {p.pk for p in r.context["page"].object_list}

        his, draft = {self.his_brick.pk, self.his_set.pk}, self.his_draft.pk
        others = {self.mine.pk, self.nobodys.pk}
        self.assertEqual((listed(status="active"), listed(status="hidden")), (his | others, {draft}))
        self.assertNotContains(self.panel.get(reverse("panel:products")), "не на сайті</span>")
        self.switch(False)
        self.assertEqual((listed(status="active"), listed(status="hidden")), (others, his | {draft}))
        r = self.panel.get(reverse("panel:products"))
        self.assertEqual({p.pk for p in r.context["page"].object_list}, his | others | {draft})
        self.assertContains(r, "не на сайті</span>", count=2)
        self.assertContains(r, "прихований</span>", count=1)
        self.assertContains(r, '<tr class="is-hidden">', count=3)
        self.assertContains(self.panel.get(reverse("panel:product_edit", args=[self.his_set.pk])),
                            "товари продавця «Олег» приховано з сайту")
        self.assertNotContains(self.panel.get(reverse("panel:product_edit", args=[self.mine.pk])), "приховано з сайту")
        sheet = load_workbook(BytesIO(self.panel.get(reverse("panel:export_products_xlsx")).content)).active
        column = [c.value for c in sheet[1]].index("На сайті")
        self.assertEqual({row[0]: row[column] for row in sheet.iter_rows(min_row=2, values_only=True)},
                         {p.sku: "так" if p.pk in others else "ні" for p in Product.objects.all()})

    def test_goods_nobody_is_named_for(self):
        r = self.panel.get(reverse("panel:products"))
        self.assertContains(r, "Не вказано, чий це товар: 1.")
        self.assertContains(self.panel.get(reverse("panel:products") + "?owner=none"), "Позначте їх галочками нижче")
        Product.objects.filter(pk=self.nobodys.pk).update(owner=self.boss)
        self.assertNotContains(self.panel.get(reverse("panel:products")), "Не вказано, чий це товар")

    def test_statistics_count_goods_that_are_off_the_site(self):
        def figures():
            c = self.panel.get(reverse("panel:dashboard")).context
            return (c["stock_value"], c["kinds"], c["owner_rows"]["totals"],
                    [(row["owner_id"], row["products"], row["stock_value"]) for row in c["owner_rows"]["rows"]],
                    [p.pk for p in c["low_stock"]])

        Inventory.objects.filter(product=self.his_set).update(quantity=1)
        before = figures()
        self.assertEqual(before[4], [self.his_set.pk])
        self.assertNotContains(self.panel.get(reverse("panel:dashboard")), "приховано з сайту")
        self.switch(False)
        self.assertEqual(figures(), before)
        self.assertContains(self.panel.get(reverse("panel:dashboard")), "приховано з сайту", count=1)

    def test_show_on_the_site_does_not_pretend_to_work(self):
        def bulk(**data):
            return self.panel.post(reverse("panel:product_bulk"), {"next": reverse("panel:products"), **data}, follow=True)

        Product.objects.filter(pk=self.mine.pk).update(is_active=False)
        self.switch(False)
        r = bulk(action="activate", ids=[self.mine.pk, self.his_draft.pk])
        self.assertContains(r, "Показано на сайті: 1")
        self.assertContains(r, "Ще не на сайті: 1. Товари продавця приховано (Олег)")
        r = bulk(action="activate", scope="all", filters="status=hidden")
        self.assertNotContains(r, "Показано на сайті")
        self.assertContains(r, "Ще не на сайті: 3.")
        self.switch(True)
        r = bulk(action="activate", ids=[self.his_draft.pk])
        self.assertContains(r, "Показано на сайті: 1")
        self.assertNotContains(r, "Ще не на сайті")

    def test_changing_whose_goods_they_are_says_what_buyers_see(self):
        def owner(product, pk):
            return self.panel.post(reverse("panel:product_bulk"), {
                "next": reverse("panel:products"), "action": "set_owner", "ids": [product.pk], "owner": pk}, follow=True)

        self.switch(False)
        r = owner(self.nobodys, self.partner.pk)
        self.assertContains(r, "Позначено як товар «Олег»: 1")
        self.assertContains(r, "Покупці їх не бачать: товари цього продавця приховано з сайту")
        self.assertEqual(self.client.get(self.nobodys.get_absolute_url()).status_code, 404)
        for pk, answer in (("none", "Власника знято: 1"), (self.boss.pk, "Позначено як товар «Максим»: 1")):
            Product.objects.filter(pk=self.nobodys.pk).update(owner=self.partner)
            r = owner(self.nobodys, pk)
            self.assertContains(r, answer)
            self.assertContains(r, "Тепер їх видно на сайті: 1")
            self.assertEqual(self.client.get(self.nobodys.get_absolute_url()).status_code, 200)
        self.assertNotContains(owner(self.mine, "none"), "Тепер їх видно")
        self.assertContains(owner(self.mine, self.buyer.pk), "Оберіть, чий це товар")

    def test_new_goods_of_a_hidden_seller_wait_too(self):
        self.switch(False)
        his = Client()
        his.force_login(self.partner)
        r = his.post(reverse("panel:product_new"), {
            "kind": "keychain", "condition": "new", "title": "Брелок Олега", "price": "300", "quantity": 1,
            "owner": self.partner.pk, "is_active": "on"}, follow=True)
        self.assertContains(r, "товари продавця «Олег» приховано з сайту")
        self.assertNotContains(self.client.get(reverse("catalog:index")), "Брелок Олега")
        self.switch(True)
        self.assertContains(self.client.get(reverse("catalog:index")), "Брелок Олега")

    def test_a_seller_without_goods_can_be_switched_in_advance(self):
        Product.objects.filter(owner=self.partner).delete()
        self.assertContains(self.switch(False), "Товари продавця «Олег» не показуватимуться на сайті")
        self.assertContains(self.switch(True), "Товари продавця «Олег» показуватимуться на сайті")

    def test_a_shop_with_one_seller_has_nothing_to_switch(self):
        title = "Чиї товари бачать покупці"
        self.assertContains(self.panel.get(reverse("panel:products")), title)
        self.partner.delete()
        self.assertNotContains(self.panel.get(reverse("panel:products")), title)
        self.assertContains(self.switch(False, seller=self.boss), title)  # the way back stays in sight

    def test_goods_do_not_turn_up_when_the_hidden_sellers_account_is_deleted(self):
        self.switch(False)
        self.partner.refresh_from_db()
        self.partner.delete()
        for product in (self.his_set, self.his_brick):
            self.assertEqual((self.fresh(product).owner_id, self.fresh(product).is_active), (None, False))
            self.assertEqual(self.client.get(product.get_absolute_url()).status_code, 404)
        self.boss.delete()  # a seller who is shown: nothing changes for buyers
        self.assertEqual(self.client.get(self.mine.get_absolute_url()).status_code, 200)

    def test_one_rule_for_a_listing_and_for_queries(self):
        for on_site in (True, False):
            User.objects.filter(pk=self.partner.pk).update(goods_on_site=on_site)
            shown = set(Product.objects.active().values_list("pk", flat=True))
            self.assertEqual({p.pk for p in Product.objects.all() if p.on_site}, shown)
            self.assertEqual(len(shown), 4 if on_site else 2)
