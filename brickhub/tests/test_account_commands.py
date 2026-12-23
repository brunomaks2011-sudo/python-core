"""Console commands that ask for the e-mail and password, and removing a hand-made second «Тварини»."""
import importlib
import io
from unittest import mock

from django.apps import apps
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase
from django.urls import reverse

from accounts.models import User
from catalog.models import Category, Part, Product

from .factories import base_catalog, part_product


def run(command, answers, passwords):
    out = io.StringIO()
    with mock.patch("builtins.input", side_effect=answers), \
            mock.patch("getpass.getpass", side_effect=passwords):
        call_command(command, stdout=out)
    return out.getvalue()


class AccountCommandTests(TestCase):
    def test_change_login_asks_for_new_email_name_and_password(self):
        User.objects.create_superuser("old@example.com", "Old-password-1")
        out = run("change_login", ["new@example.com", "Максим"], ["short", "short", "Brick-hub-2026", "Brick-hub-2026"])
        self.assertIn("Готово. Вхід: new@example.com з новим паролем", out)
        user = User.objects.get()
        self.assertEqual((user.email, user.first_name), ("new@example.com", "Максим"))
        self.assertTrue(user.check_password("Brick-hub-2026"))

    def test_change_login_can_keep_the_password(self):
        User.objects.create_superuser("boss@example.com", "Old-password-1")
        run("change_login", ["", ""], [""])  # Enter everywhere: nothing changes
        user = User.objects.get()
        self.assertEqual(user.email, "boss@example.com")
        self.assertTrue(user.check_password("Old-password-1"))

    def test_change_login_shows_every_admin_and_changes_only_the_chosen_one(self):
        boss = User.objects.create_superuser("boss@example.com", "Boss-password-1", first_name="Максим")
        partner = User.objects.create_user("partner@example.com", "Old-partner-1", is_staff=True)
        User.objects.create_user("buyer@example.com", "Buyer-pass-1")
        # a wrong number is asked again, nobody is chosen by just pressing Enter
        out = run("change_login", ["", "3", "2", "me@example.com", "Олег"], ["Lego-partner-7", "Lego-partner-7"])
        self.assertIn("1. boss@example.com, Максим, власник магазину", out)
        self.assertIn("2. partner@example.com, адміністратор", out)
        self.assertNotIn("buyer@example.com", out)
        self.assertIn("Готово. Вхід: me@example.com з новим паролем", out)
        self.assertIn("/panel/", out)
        partner.refresh_from_db()
        self.assertEqual((partner.email, partner.first_name, partner.is_superuser), ("me@example.com", "Олег", False))
        r = self.client.post(reverse("accounts:login"), {"email": "me@example.com", "password": "Lego-partner-7"})
        self.assertRedirects(r, reverse("panel:dashboard"))
        boss.refresh_from_db()
        self.assertTrue(boss.check_password("Boss-password-1"))

    def test_a_password_typed_in_another_layout_is_asked_again(self):
        User.objects.create_superuser("boss@example.com", "Old-password-1")
        with mock.patch("builtins.print") as said:
            run("change_login", ["", ""], ["Пароль-магазину-1", " Brick-hub-2026", "Brick-hub-2026", "Brick-hub-2026"])
        self.assertEqual(sum("розкладка EN" in str(call) for call in said.call_args_list), 2)
        self.assertTrue(User.objects.get().check_password("Brick-hub-2026"))

    def test_add_admin_creates_a_staff_account(self):
        out = run("add_admin", ["partner@example.com", "Олег"], ["Lego-partner-7", "Lego-other-7", "Lego-partner-7",
                                                                 "Lego-partner-7"])
        self.assertIn("Олег входить у панель", out)
        user = User.objects.get(email="partner@example.com")
        self.assertTrue(user.is_staff)
        self.assertFalse(user.is_superuser)
        self.assertTrue(user.check_password("Lego-partner-7"))

    def test_add_admin_gives_access_to_an_existing_buyer(self):
        User.objects.create_user("buyer@example.com", "Buyer-pass-1")
        run("add_admin", ["buyer@example.com", "так", "Олег"], ["Lego-partner-7", "Lego-partner-7"])
        user = User.objects.get(email="buyer@example.com")
        self.assertTrue(user.is_staff)
        with self.assertRaises(CommandError):
            run("add_admin", ["buyer@example.com", "ні"], [])


class DuplicateAnimalsTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.colors = base_catalog()

    def test_second_animals_category_is_merged_into_the_built_in_one(self):
        main = Category.objects.get(slug="tvaryny")
        detali = Category.objects.get(slug="detali")
        dup = Category.objects.create(name="Тварини", slug="tvaryny-moi", kind="part", parent=detali)
        listing = part_product(design="horse-d", name="Horse", name_uk="Кінь", color=self.colors["red"])
        Product.objects.filter(pk=listing.pk).update(category=dup)
        Part.objects.filter(pk=listing.part_id).update(category=dup)
        importlib.import_module("catalog.migrations.0010_remove_duplicate_animals").merge_duplicates(apps, None)
        self.assertFalse(Category.objects.filter(pk=dup.pk).exists())
        self.assertTrue(Category.objects.filter(pk=main.pk).exists())
        listing.refresh_from_db()
        self.assertEqual(listing.category, main)
        self.assertEqual(Part.objects.get(pk=listing.part_id).category, main)
