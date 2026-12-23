from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db.models import Q
from django.urls import reverse

from ._prompts import ask, ask_email, ask_password


class Command(BaseCommand):
    help = ("Змінити пошту, ім'я та пароль того, хто входить у панель: показує всіх адміністраторів і питає, чиї дані "
            "змінити. Пароль не видно під час введення.")

    def handle(self, *args, **opts):
        User = get_user_model()
        admins = list(User.objects.filter(Q(is_superuser=True) | Q(is_staff=True)).order_by("-is_superuser", "pk"))
        if not admins:
            raise CommandError("Власника ще немає. Створіть його: python manage.py createsuperuser")
        try:
            user = self._choose(admins)
            self.stdout.write(f"Змінюємо: {user.email}. Enter — залишити як є.")
            user.email = ask_email("Нова пошта", user.email,
                                   taken=lambda e: User.objects.filter(email__iexact=e).exclude(pk=user.pk).exists())
            user.first_name = ask("Ім'я (видно на мітках товарів)", user.first_name)
            password = ask_password(user, allow_keep=True)
        except (KeyboardInterrupt, EOFError):
            raise CommandError("Скасовано, нічого не змінено")
        if password:
            user.set_password(password)
        user.is_active = user.is_staff = True
        user.save()
        self.stdout.write(self.style.SUCCESS(
            f"Готово. Вхід: {user.email}" + (" з новим паролем" if password else " (пароль той самий)")))
        self.stdout.write("Увійти: " + settings.SHOP["SITE_URL"].rstrip("/") + reverse("panel:dashboard"))

    def _choose(self, admins):
        """Everyone who enters the panel, not only the shop owner: a new password must not go to somebody else."""
        self.stdout.write("У панель входять:")
        for i, user in enumerate(admins, start=1):
            role = "власник магазину" if user.is_superuser else "адміністратор"
            self.stdout.write(f"  {i}. " + ", ".join(filter(None, [user.email, user.first_name, role])))
        self.stdout.write("Вас немає в списку? Натисніть Ctrl+C і виконайте: python manage.py add_admin")
        while len(admins) > 1:
            choice = ask("Чиї дані змінити? Номер зі списку")
            if choice.isdigit() and 1 <= int(choice) <= len(admins):
                return admins[int(choice) - 1]
            self.stdout.write(f"  Введіть число від 1 до {len(admins)}.")
        return admins[0]
