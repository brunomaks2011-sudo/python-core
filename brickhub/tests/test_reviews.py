"""Reviews with photos: the block at the bottom of the home and product pages, the form, the check in the panel."""
import io
import shutil
import tempfile
from datetime import timedelta
from pathlib import Path
from unittest import mock

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import IntegrityError, connection, transaction
from django.test import Client, TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from django.utils import timezone
from PIL import Image

from accounts.models import User
from catalog.models import Product, Review, ReviewPhoto
from catalog.reviews import DECK_SIZE

from .factories import base_catalog, set_product

FETCH = {"HTTP_X_REQUESTED_WITH": "fetch"}
UPRIGHT, TURNED = 1, 6  # EXIF orientation: as it is; the phone was held upright and the picture has to be turned


def shot(name="IMG_0001.jpg", size=(640, 480), fmt="JPEG", orientation=UPRIGHT, colour=(40, 90, 200)):
    """A photo from a phone: with the place and the camera written inside."""
    img = Image.new("RGB", size, colour)
    img.paste((230, 30, 30), (0, 0, size[0] // 4, size[1] // 4))  # a red mark in the corner shows which way is up
    exif = Image.Exif()
    exif[0x0112], exif[0x010F] = orientation, "PhoneMaker"
    exif.get_ifd(0x8825).update({1: "N", 2: (50.0, 27.0, 0.0), 3: "E", 4: (30.0, 31.0, 0.0)})
    buf = io.BytesIO()
    img.save(buf, fmt, **({"exif": exif} if fmt == "JPEG" else {}))
    return SimpleUploadedFile(name, buf.getvalue(), content_type=f"image/{fmt.lower()}")


class ReviewsCase(TestCase):
    @classmethod
    def setUpTestData(cls):
        base_catalog()
        cls.xwing = set_product()
        cls.karts = set_product("60400-1", "Go-Karts", price="300", theme_slug="city")
        cls.buyer = User.objects.create_user("olena@example.com", "Correct-horse-1", first_name="Олена",
                                             last_name="Таємна")
        cls.other = User.objects.create_user("taras@example.com", "Correct-horse-1", first_name="Тарас")
        cls.staff = User.objects.create_user("admin@example.com", "Correct-horse-1", first_name="Максим",
                                             is_staff=True)

    def setUp(self):
        cache.clear()
        self.media = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)
        self.client.force_login(self.buyer)
        self.home, self.all = reverse("core:home"), reverse("catalog:reviews")
        self.about_shop = reverse("catalog:shop_review_create")
        self.about_xwing = reverse("catalog:review_create", args=[self.xwing.pk])

    def write(self, url=None, client=None, photos=(), **data):
        data = {"rating": 5, "text": "Усе приїхало цілим", **data}
        if photos:
            data["photos"] = list(photos)
        return (client or self.client).post(url or self.about_shop, data)

    def as_user(self, user) -> Client:
        client = Client()
        if user:
            client.force_login(user)
        return client

    def files(self) -> set[str]:
        return {str(p.relative_to(self.media)) for p in Path(self.media).rglob("*") if p.is_file()}

    def page(self, client, url=None) -> str:
        return client.get(url or self.home).content.decode()


class ReviewPhotoTests(ReviewsCase):
    def test_photos_are_turned_upright_made_smaller_and_lose_the_place(self):
        self.write(photos=[shot(size=(2000, 1500), orientation=TURNED), shot("small.png", (300, 200), "PNG")])
        big, small = ReviewPhoto.objects.all()
        for field, size in ((big.image, (1200, 1600)), (big.thumbnail, (675, 900)), (small.image, (300, 200)),
                            (small.thumbnail, (300, 200))):
            with self.subTest(field.name), Image.open(field.path) as img:
                self.assertEqual((img.format, img.size), ("WEBP", size))
                self.assertFalse(img.getexif())
                self.assertNotIn("exif", img.info)
                self.assertNotIn(b"PhoneMaker", Path(field.path).read_bytes())
        with Image.open(big.image.path) as img:  # the mark went from the top left corner to the top right one
            self.assertGreater(img.convert("RGB").getpixel((1100, 100))[0], 180)
            self.assertLess(img.convert("RGB").getpixel((100, 100))[0], 90)
        # the names do not tell what is inside and cannot be guessed from one another
        self.assertEqual(len(self.files()), 4)
        for name in self.files():
            self.assertRegex(name, r"^reviews/\d{4}/\d\d/[0-9a-f]{32}\.webp$")

    def test_new_photos_wait_for_an_administrator(self):
        r = self.write(photos=[shot(), shot("two.jpg")])
        self.assertRedirects(r, self.home + "#reviews", fetch_redirect_response=False)
        photo = ReviewPhoto.objects.first()
        for user in (None, self.other, self.staff):
            with self.subTest(user):
                for url in (self.home, self.all):
                    page = self.page(self.as_user(user), url)
                    self.assertIn("Усе приїхало цілим", page)  # the words are there at once
                    self.assertNotIn(photo.image.name, page)
                    self.assertNotIn(photo.thumbnail.name, page)
                    self.assertNotIn("на перевірці", page)
        page = self.page(self.client)  # the author sees that the photos have arrived
        self.assertIn("Фото з&#x27;являться на сайті після перевірки", page)
        self.assertIn(photo.image.url, page)
        self.assertIn("Фото на перевірці", page)
        ReviewPhoto.objects.filter(pk=photo.pk).update(is_approved=True)
        page = self.page(self.as_user(None))
        self.assertIn(photo.image.url, page)
        self.assertEqual(page.count("data-review-photo>"), 1)
        self.assertIn("На перевірці: 1", self.page(self.client))

    def test_an_administrators_photos_need_no_check(self):
        admin = self.as_user(self.staff)
        self.write(client=admin, photos=[shot()])
        photo = ReviewPhoto.objects.get()
        self.assertTrue(photo.is_approved)
        self.assertIn(photo.image.url, self.page(self.as_user(None)))
        self.assertNotIn("після перевірки", self.page(admin))

    def test_photos_open_like_any_picture_of_the_site(self):
        self.write(photos=[shot()])
        photo = ReviewPhoto.objects.get()
        r = self.as_user(None).get(photo.image.url)
        self.assertEqual((r.status_code, r["Content-Type"]), (200, "image/webp"))
        self.assertIn("max-age", r["Cache-Control"])
        r.close()

    def test_no_more_than_five(self):
        r = self.write(photos=[shot(f"{i}.jpg", (60, 40)) for i in range(6)])
        self.assertContains(self.client.get(r.url), "не більше 5 фото")
        self.assertEqual((Review.objects.count(), self.files()), (0, set()))
        self.write(photos=[shot(f"{i}.jpg", (60, 40)) for i in range(5)])
        self.assertEqual(ReviewPhoto.objects.count(), 5)
        # the saved ones count too, but not those that are being taken away
        self.write(photos=[shot("sixth.jpg", (60, 40))])
        self.assertEqual(ReviewPhoto.objects.count(), 5)
        old = list(ReviewPhoto.objects.values_list("pk", flat=True))
        with self.captureOnCommitCallbacks(execute=True):
            self.write(photos=[shot("sixth.jpg", (60, 40))], remove_photos=old[:2])
        self.assertEqual(ReviewPhoto.objects.count(), 4)
        self.assertEqual(set(ReviewPhoto.objects.filter(pk__in=old).values_list("pk", flat=True)), set(old[2:]))
        self.assertEqual(len(self.files()), 8)

    def test_what_is_not_a_photo_is_refused_and_nothing_is_saved(self):
        whole = shot(size=(900, 900)).read()
        bad = {
            "text": SimpleUploadedFile("a.jpg", b"<script>alert(1)</script>", content_type="image/jpeg"),
            "empty": SimpleUploadedFile("a.jpg", b"", content_type="image/jpeg"),
            "cut short": SimpleUploadedFile("a.jpg", whole[:len(whole) // 3], content_type="image/jpeg"),
            "drawing": SimpleUploadedFile("a.svg", b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
                                          content_type="image/svg+xml"),
            "tiff": shot("a.tiff", (30, 30), "TIFF"),
        }
        for name, upload in bad.items():
            with self.subTest(name), self.assertNoLogs("django.request", "ERROR"):
                r = self.client.post(self.about_shop, {"rating": 5, "text": "Так", "photos": [shot(), upload]}, **FETCH)
                self.assertEqual(r.status_code, 400)
                self.assertTrue(r.json()["errors"]["photos"])
        self.assertEqual((Review.objects.count(), self.files()), (0, set()))

    def test_a_picture_too_big_to_open_is_refused(self):
        # a small file that takes gigabytes once it is opened
        buf = io.BytesIO()
        Image.new("1", (30000, 30000)).save(buf, "PNG")
        with self.assertNoLogs("django.request", "ERROR"):
            r = self.write(photos=[SimpleUploadedFile("bomb.png", buf.getvalue(), content_type="image/png")])
        self.assertContains(self.client.get(r.url), "завелике")
        with mock.patch("catalog.images.MAX_REVIEW_PIXELS", 640 * 480 - 1):
            r = self.write(photos=[shot()])
        self.assertContains(self.client.get(r.url), "Фото завелике")
        self.assertFalse(Review.objects.exists())

    def test_files_go_with_the_photo_whatever_took_it_away(self):
        for name, take_away in {
            "its author": lambda r: self.write(self.about_xwing, remove_photos=[r.photos.get().pk]),
            "the review": lambda r: r.delete(),
            "the listing": lambda r: Product.objects.get(pk=self.xwing.pk).delete(),
            "the account": lambda r: User.objects.get(pk=self.buyer.pk).delete(),
        }.items():
            with self.subTest(name):
                with transaction.atomic():
                    self.client.force_login(self.buyer)
                    self.write(self.about_xwing, photos=[shot()])
                    self.assertEqual(len(self.files()), 2)
                    with self.captureOnCommitCallbacks(execute=True):
                        take_away(Review.objects.get())
                    self.assertFalse(ReviewPhoto.objects.exists())
                    self.assertEqual(self.files(), set())
                    transaction.set_rollback(True)

    def test_a_deletion_that_did_not_happen_leaves_the_files(self):
        self.write(photos=[shot()])
        with self.captureOnCommitCallbacks(execute=True):
            with self.assertRaises(ZeroDivisionError), transaction.atomic():
                Review.objects.get().delete()
                1 / 0
        self.assertTrue(ReviewPhoto.objects.exists())
        self.assertEqual(len(self.files()), 2)

    def test_a_review_is_saved_with_all_its_photos_or_not_at_all(self):
        self.write(text="Було")
        with mock.patch.object(ReviewPhoto, "save", side_effect=OSError("no space left")):
            with self.assertRaises(OSError):
                self.write(text="Стало", photos=[shot()])
        self.assertEqual(Review.objects.get().text, "Було")

    def test_someone_elses_photos_cannot_be_taken_away(self):
        self.write(photos=[shot()])
        photo = ReviewPhoto.objects.get()
        other = self.as_user(self.other)
        self.write(client=other)  # his own review, to change
        r = other.post(self.about_shop, {"rating": 5, "text": "Так", "remove_photos": [photo.pk]}, **FETCH)
        self.assertEqual(r.status_code, 400)
        self.assertTrue(ReviewPhoto.objects.filter(pk=photo.pk).exists())


class ReviewFormTests(ReviewsCase):
    def test_one_review_of_the_shop_and_one_of_every_listing(self):
        self.write(title="Добре", text="Перший")
        self.write(self.about_xwing, rating=4, text="Про набір")
        self.write(title="", text="Другий", rating=3)
        self.assertEqual(sorted(Review.objects.values_list("product", "text", "title", "rating"), key=str),
                         sorted([(None, "Другий", "", 3), (self.xwing.pk, "Про набір", "", 4)], key=str))
        with self.assertRaises(IntegrityError), transaction.atomic():
            Review.objects.create(user=self.buyer, rating=5, text="Ще один")
        self.write(client=self.as_user(self.other))  # another buyer has a review of their own
        self.assertEqual(Review.objects.filter(product=None).count(), 2)

    def test_the_rating_of_a_listing_counts_its_own_reviews(self):
        self.write(rating=1)
        self.write(self.about_xwing, rating=4)
        self.write(self.about_xwing, client=self.as_user(self.other), rating=5)
        self.xwing.refresh_from_db()
        self.assertEqual((self.xwing.reviews_count, float(self.xwing.rating_avg)), (2, 4.5))
        self.karts.refresh_from_db()
        self.assertEqual(self.karts.reviews_count, 0)

    def test_changing_the_words_leaves_checked_photos_on_the_site(self):
        self.client.get(self.write(photos=[shot()]).url)
        ReviewPhoto.objects.update(is_approved=True)
        r = self.client.post(self.about_shop, {"rating": 4, "text": "Передумав"}, follow=True)
        self.assertContains(r, "Дякуємо за відгук!</span>")  # nothing about waiting
        self.write(text="І ще фото", photos=[shot()])
        self.assertEqual(list(ReviewPhoto.objects.values_list("is_approved", flat=True)), [True, False])

    def test_answers_to_the_script(self):
        def send(url=self.about_shop, client=self.client, **data):
            r = client.post(url, data, **FETCH)
            return r.status_code, r.json()

        status, data = send(title="Без оцінки")
        self.assertEqual((status, data["ok"], data["errors"]),
                         (400, False, {"rating": "Поставте оцінку.", "text": "Напишіть хоча б кілька слів."}))
        self.assertEqual(send(rating=6, text="Так")[0], 400)
        self.assertEqual(send(rating=5, text="   ")[1]["errors"], {"text": "Напишіть хоча б кілька слів."})
        self.assertFalse(Review.objects.exists())
        self.assertEqual(send(rating=5, text="Так"), (200, {"ok": True, "url": self.home + "#reviews"}))
        self.assertEqual(send(rating=5, text="Так", all="1")[1]["url"], self.all + "#reviews")
        page = self.xwing.get_absolute_url()
        self.assertEqual(send(self.about_xwing, rating=5, text="Так")[1]["url"], page + "#reviews")
        # signed out while writing: the way back leads to the form
        status, data = send(self.about_xwing, client=Client(), rating=5, text="Так")
        self.assertEqual((status, data["ok"]), (401, False))
        self.assertEqual(data["login"], f"{reverse('accounts:login')}?next={page.replace('/', '%2F')}%23review-form")

    def test_answers_without_the_script(self):
        r = self.write(text="")
        self.assertRedirects(r, self.home + "#review-form", fetch_redirect_response=False)
        self.assertContains(self.client.get(self.home), "Напишіть хоча б кілька слів.")
        self.assertRedirects(self.write(all="1"), self.all + "#reviews", fetch_redirect_response=False)
        r = self.write(self.about_xwing, client=Client())
        login = f"{reverse('accounts:login')}?next={self.xwing.get_absolute_url().replace('/', '%2F')}%23review-form"
        self.assertRedirects(r, login, fetch_redirect_response=False)
        # signing in, or registering instead, comes back to the form
        guest = Client()
        for url in (login, guest.get(login).content.decode().split('Ще немає акаунта? <a class="link" href="')[1]
                    .split('"')[0].replace("&amp;", "&")):
            self.assertContains(guest.get(url), f'name="next" value="{self.xwing.get_absolute_url()}#review-form"')
        r = guest.post(login, {"email": self.buyer.email, "password": "Correct-horse-1",
                               "next": self.xwing.get_absolute_url() + "#review-form"})
        self.assertRedirects(r, self.xwing.get_absolute_url() + "#review-form", fetch_redirect_response=False)
        self.assertEqual(self.client.get(self.about_shop).status_code, 405)

    def test_registering_keeps_the_way_back_to_signing_in(self):
        r = Client().get(reverse("accounts:register"), {"next": "/#review-form"})
        self.assertContains(r, f'{reverse("accounts:login")}?next=/%23review-form">Увійти')
        self.assertContains(Client().get(reverse("accounts:register")), f'href="{reverse("accounts:login")}">Увійти')

    def test_a_review_sent_twice_at_once_is_saved_once(self):
        self.write(text="Перша копія")
        with mock.patch("catalog.views.save_review", side_effect=IntegrityError):
            r = self.client.post(self.about_shop, {"rating": 5, "text": "Друга копія"}, **FETCH)
        self.assertEqual((r.status_code, r.json()["ok"], Review.objects.count()), (200, True, 1))

    def test_a_hidden_review_stays_hidden_when_changed(self):
        self.write()
        Review.objects.update(is_published=False)
        r = self.client.post(self.about_shop, {"rating": 5, "text": "Інші слова"}, follow=True)
        self.assertContains(r, "адміністратор приховав його")
        self.assertFalse(Review.objects.get().is_published)
        self.assertNotIn("Інші слова", self.page(self.as_user(None)))

    def test_markup_in_a_review_is_plain_text(self):
        self.write(title="<b>жирний</b>", text='<img src=x onerror="alert(1)">\nдругий рядок')
        page = self.page(self.as_user(None))
        self.assertNotIn("<img src=x", page)
        self.assertIn("&lt;img src=x", page)
        self.assertIn("<br>другий рядок", page)


class ReviewsBlockTests(ReviewsCase):
    def reviews(self, n, product=None, **fields):
        """``n`` reviews of different buyers, the last one the newest."""
        made = []
        for i in range(n):
            user = User.objects.create(email=f"b{User.objects.count()}@example.com", first_name=f"Покупець{i}")
            made.append(Review.objects.create(user=user, product=product, **{"rating": 5, "text": f"Відгук {i}!",
                                                                             **fields}))
            Review.objects.filter(pk=made[-1].pk).update(created_at=timezone.now() - timedelta(days=n - i))
        if product:
            product.refresh_rating()
        return made

    def test_the_block_is_the_last_thing_on_the_page(self):
        guest = Client()
        guest.get(self.karts.get_absolute_url())  # so that both pages also have the row of goods looked at lately
        for url in (self.home, self.xwing.get_absolute_url()):
            with self.subTest(url):
                page = self.page(guest, url)
                content = page.split('<main id="main">')[1].split("</main>")[0]
                self.assertEqual(content.count('id="reviews"'), 1)
                before, block = content.split('id="reviews"')
                self.assertIn(self.karts.title, before)
                self.assertNotIn("<section", block)
                self.assertNotIn(self.karts.title, block)

    def test_home_shows_reviews_of_the_shop_and_of_its_goods(self):
        self.reviews(1, text="Про магазин загалом")
        self.reviews(1, self.xwing, text="Про винищувач", rating=2)
        guest = Client()
        page = self.page(guest)
        self.assertIn("Про магазин загалом", page)
        self.assertIn("Про винищувач", page)
        self.assertIn(f'class="rv-product" href="{self.xwing.get_absolute_url()}"', page)
        self.assertIn("<b>3,5</b>", page)
        self.assertIn("<span>2 відгуки</span>", page)
        # the page of a listing has its own reviews only, without a link to itself
        page = self.page(guest, self.xwing.get_absolute_url())
        self.assertIn("Про винищувач", page)
        self.assertNotIn("Про магазин загалом", page)
        self.assertNotIn("rv-product", page)
        self.assertIn("<b>2,0</b>", page)

    def test_hidden_reviews_and_goods_are_not_shown(self):
        self.reviews(1, text="Прихований", is_published=False)
        self.reviews(1, self.xwing, text="Товар вимкнено")
        self.reviews(1, self.karts, text="Продавця вимкнено")
        self.reviews(1, text="Видимий")
        Product.objects.filter(pk=self.xwing.pk).update(is_active=False)
        Product.objects.filter(pk=self.karts.pk).update(owner=self.staff)
        User.objects.filter(pk=self.staff.pk).update(goods_on_site=False)
        for url in (self.home, self.all):
            with self.subTest(url):
                page = self.page(Client(), url)
                self.assertIn("Видимий", page)
                self.assertIn("1 відгук<", page)
                for text in ("Прихований", "Товар вимкнено", "Продавця вимкнено"):
                    self.assertNotIn(text, page)

    def test_no_reviews_yet(self):
        guest = Client()
        page = self.page(guest)
        self.assertIn("Відгуків ще немає", page)
        self.assertNotIn("data-deck-track", page)
        self.assertNotIn("rv-score", page)
        self.assertIn("Про цей товар ще ніхто не писав", self.page(guest, self.xwing.get_absolute_url()))
        self.assertIn("Відгуків ще немає", self.page(guest, self.all))

    def test_leafing_controls_follow_the_number_of_reviews(self):
        self.reviews(1)
        page = self.page(Client())
        self.assertIn("data-deck-track", page)
        self.assertNotIn("data-deck-step", page)  # nothing to leaf through
        self.reviews(9)
        page = self.page(Client())
        self.assertEqual((page.count("data-deck-go="), page.count("data-deck-step=")), (10, 2))
        self.assertNotIn("data-deck-index", page)
        self.reviews(1)
        page = self.page(Client())
        self.assertEqual(page.count("data-deck-go="), 0)
        self.assertInHTML('<span class="rv-count" aria-live="polite"><b data-deck-index>1</b> з 11</span>', page)
        self.assertNotIn("Усі відгуки", page)

    def test_the_home_page_takes_the_newest_and_the_rest_are_on_a_page_of_their_own(self):
        self.reviews(DECK_SIZE + 6)
        guest = Client()
        page = self.page(guest)
        self.assertEqual(page.count("data-review>"), DECK_SIZE)
        self.assertLess(page.index(f"Відгук {DECK_SIZE + 5}!"), page.index(f"Відгук {DECK_SIZE + 4}!"))
        self.assertNotIn("Відгук 5!", page)
        self.assertIn(f'<a class="rv-all" href="{self.all}">Усі відгуки</a>', page)
        self.assertIn(f"{DECK_SIZE + 6} відгуків", page)
        first, second = self.page(guest, self.all), self.page(guest, self.all + "?page=2")
        self.assertEqual((first.count("data-review>"), second.count("data-review>")), (24, 2))
        self.assertIn("Відгук 0!", second)
        self.assertIn(self.all, self.page(guest, reverse("core:sitemap")))

    def test_the_form_is_for_buyers_who_are_signed_in(self):
        for url in (self.home, self.xwing.get_absolute_url(), self.all):
            with self.subTest(url):
                page = self.page(Client(), url)
                self.assertNotIn("data-review-form", page)
                self.assertIn(f'href="{reverse("accounts:login")}?next={url}%23review-form">Написати відгук', page)
                page = self.page(self.client, url)
                self.assertEqual(page.count("data-review-form"), 1)
                self.assertIn('enctype="multipart/form-data"', page)
                self.assertEqual('name="all"' in page, url == self.all)  # so that sending it returns to this page
                self.assertIn("Під відгуком буде ваше ім'я: Олена.", page)
        self.write(self.about_xwing, rating=3, title="Мій заголовок", text="Мій текст")
        page = self.page(self.client, self.xwing.get_absolute_url())
        self.assertIn("Змінити ваш відгук", page)
        self.assertIn('value="Мій заголовок"', page)
        self.assertIn('name="rating" value="3" checked', page)
        self.assertNotIn("Мій заголовок", self.page(self.client, self.karts.get_absolute_url()))

    def test_only_the_first_name_is_public(self):
        self.write()
        page = self.page(Client())
        self.assertIn("<b>Олена</b>", page)
        self.assertNotIn("Таємна", page)
        self.assertNotIn("olena@example.com", page)
        User.objects.filter(pk=self.buyer.pk).update(first_name="")
        self.assertIn("<b>Покупець</b>", self.page(Client()))

    def test_more_reviews_do_not_mean_more_queries(self):
        def with_photo(reviews):
            for r in reviews:
                ReviewPhoto.objects.create(review=r, image="reviews/a.webp", thumbnail="reviews/b.webp",
                                           is_approved=True)

        def queries(url):
            guest = Client()
            guest.get(url)
            with CaptureQueriesContext(connection) as made:
                guest.get(url)
            return len(made)

        with_photo(self.reviews(1) + self.reviews(1, self.xwing))
        before = {url: queries(url) for url in (self.home, self.all, self.xwing.get_absolute_url())}
        with_photo(self.reviews(5) + self.reviews(5, self.xwing) + self.reviews(4, self.karts))
        for url, n in before.items():
            with self.subTest(url):
                self.assertLessEqual(queries(url), n)


class ReviewsPanelTests(ReviewsCase):
    def setUp(self):
        super().setUp()
        self.panel = self.as_user(self.staff)
        self.url = reverse("panel:reviews")

    def do(self, review, action, **data):
        return self.panel.post(self.url, {"id": review.pk, "action": action, **data}, follow=True)

    def counter(self) -> str:
        """The number next to «Відгуки» in the menu."""
        menu = self.panel.get(self.url).content.decode().split("</nav>")[0]
        item = menu.split(f'href="{self.url}"')[1].split("</a>")[0]
        return item.split('чекають на перевірку">')[1].split("<")[0] if "nav-count" in item else ""

    def test_photos_are_let_onto_the_site_with_one_button(self):
        self.write(photos=[shot(), shot("two.jpg")])
        self.write(self.about_xwing, client=self.as_user(self.other), text="Без фото")
        review = Review.objects.get(product=None)
        page = self.panel.get(self.url)
        self.assertEqual([r.pk for r in page.context["page"]][0], review.pk)  # waits, so it goes first though older
        self.assertContains(page, "Показати фото на сайті", count=1)
        self.assertContains(page, '<span class="rv-wait">чекає</span>', count=2)
        self.assertEqual(self.counter(), "1")
        self.assertRegex(self.panel.get(reverse("panel:dashboard")).content.decode(),
                         r"Відгуки з фото на перевірку</dt><dd><a [^>]*>1</a>")
        self.assertContains(self.do(review, "photos"), "Фото тепер видно на сайті")
        self.assertEqual(self.counter(), "")
        self.assertNotContains(self.panel.get(self.url), "Показати фото на сайті")
        self.assertIn(ReviewPhoto.objects.first().image.url, self.page(Client()))

    def test_one_photo_can_be_refused(self):
        self.write(photos=[shot(), shot("two.jpg")])
        self.write(client=self.as_user(self.other), photos=[shot()])
        review, foreign = Review.objects.order_by("pk")
        first, second = review.photos.all()
        with self.captureOnCommitCallbacks(execute=True):
            self.assertContains(self.do(review, "photo_delete", photo=second.pk), "Фото видалено")
        self.assertEqual((list(review.photos.all()), len(self.files())), ([first], 4))
        self.assertEqual(self.do(review, "photo_delete", photo=foreign.photos.get().pk).status_code, 404)
        self.assertEqual(ReviewPhoto.objects.count(), 2)

    def test_reviews_can_be_hidden_returned_and_deleted(self):
        self.write(photos=[shot()])  # of the shop: there is no listing whose rating to count again
        self.write(self.about_xwing, rating=2)
        shop, listing = Review.objects.get(product=None), Review.objects.get(product=self.xwing)

        def reviews_count():
            return Product.objects.get(pk=self.xwing.pk).reviews_count

        for review in (shop, listing):
            with self.subTest(review):
                self.assertContains(self.do(review, "hide"), "Відгук приховано")
                self.assertFalse(Review.objects.get(pk=review.pk).is_published)
        self.assertEqual((self.counter(), reviews_count()), ("", 0))  # photos of a hidden review are not awaited
        self.assertNotContains(self.panel.get(self.url), "Показати фото на сайті")
        for review in (shop, listing):
            with self.subTest(review):
                self.assertContains(self.do(review, "publish"), "Відгук видно на сайті")
        self.assertEqual((self.counter(), reviews_count()), ("1", 1))
        with self.captureOnCommitCallbacks(execute=True):
            for review in (shop, listing):
                self.assertContains(self.do(review, "delete"), "Відгук видалено")
        self.assertEqual((Review.objects.count(), self.files(), reviews_count()), (0, set(), 0))
        self.assertContains(self.panel.get(self.url), "Відгуків ще немає")

    def test_the_answer_returns_to_the_same_page_of_the_list(self):
        self.write()
        r = self.panel.post(self.url + "?page=2", {"id": Review.objects.get().pk, "action": "hide"})
        self.assertRedirects(r, self.url + "?page=2", fetch_redirect_response=False)

    def test_only_staff(self):
        self.write(photos=[shot()])
        review = Review.objects.get()
        for client in (Client(), self.client):
            r = client.post(self.url, {"id": review.pk, "action": "photos"})
            self.assertIn(r.status_code, (302, 403, 404))
        self.assertFalse(ReviewPhoto.objects.get().is_approved)
