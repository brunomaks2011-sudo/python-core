from __future__ import annotations

import re
import secrets
from decimal import Decimal

from django.conf import settings
from django.core.cache import cache
from django.db import IntegrityError, models, transaction
from django.db.models.functions import Coalesce
from django.urls import reverse
from django.utils import timezone

from catalog.models import Product


class OrderQuerySet(models.QuerySet):
    def sales(self, since=None):
        """The orders every revenue figure counts: accepted and paid for, each on the day its money came
        (``sold_at``). An order that only waits for payment is not revenue yet."""
        paid = self.filter(status__in=Order.ACCEPTED_STATUSES, payment_status="paid").annotate(
            sold_at=Coalesce("paid_at", "created_at"))
        return paid.filter(sold_at__gte=since) if since is not None else paid


class Order(models.Model):
    STATUS_NEW = "new"  # placed on the site, but the buyer has not written to the administrator yet
    STATUS_AWAITING_PAYMENT = "awaiting_payment"
    STATUS_CONFIRMED = "confirmed"
    STATUS_PAID = "paid"
    STATUS_ASSEMBLING = "assembling"
    STATUS_SHIPPED = "shipped"
    STATUS_DELIVERED = "delivered"
    STATUS_COMPLETED = "completed"
    STATUS_CANCELLED = "cancelled"
    STATUS_RETURNED = "returned"
    STATUSES = [
        (STATUS_NEW, "Нове"),
        (STATUS_AWAITING_PAYMENT, "Очікує оплату"),
        (STATUS_CONFIRMED, "Підтверджене"),
        (STATUS_PAID, "Оплачене"),
        (STATUS_ASSEMBLING, "Збирається"),
        (STATUS_SHIPPED, "Відправлене"),
        (STATUS_DELIVERED, "Доставлене"),
        (STATUS_COMPLETED, "Завершене"),
        (STATUS_CANCELLED, "Скасоване"),
        (STATUS_RETURNED, "Повернення"),
    ]
    # Customer facing progress bar: orders paid through the administrator, and older cash-on-delivery ones.
    TIMELINE = [STATUS_AWAITING_PAYMENT, STATUS_PAID, STATUS_ASSEMBLING, STATUS_SHIPPED, STATUS_COMPLETED]
    TIMELINE_COD = [STATUS_NEW, STATUS_CONFIRMED, STATUS_ASSEMBLING, STATUS_SHIPPED, STATUS_DELIVERED]
    OPEN_STATUSES = {STATUS_NEW, STATUS_AWAITING_PAYMENT, STATUS_CONFIRMED, STATUS_PAID, STATUS_ASSEMBLING}
    CLOSED_STATUSES = {STATUS_COMPLETED, STATUS_CANCELLED, STATUS_RETURNED}
    # The administrator has taken the order on: its goods are out of stock. A «Нове» order holds nothing: the buyer
    # may have got the number and changed their mind. Revenue counts accepted orders once they are paid (``sales``).
    ACCEPTED_STATUSES = {STATUS_AWAITING_PAYMENT, STATUS_CONFIRMED, STATUS_PAID, STATUS_ASSEMBLING, STATUS_SHIPPED,
                         STATUS_DELIVERED, STATUS_COMPLETED}

    DELIVERY_NP_WAREHOUSE = "np_warehouse"
    DELIVERY_NP_POSTOMAT = "np_postomat"
    DELIVERY_NP_COURIER = "np_courier"
    DELIVERY_UKRPOSHTA = "ukrposhta"
    DELIVERY_PICKUP = "pickup"
    DELIVERY_METHODS = [
        (DELIVERY_NP_WAREHOUSE, "Нова пошта — відділення"),
        (DELIVERY_NP_POSTOMAT, "Нова пошта — поштомат"),
        (DELIVERY_NP_COURIER, "Нова пошта — кур'єр"),
        (DELIVERY_UKRPOSHTA, "Укрпошта"),
        (DELIVERY_PICKUP, "Самовивіз"),
    ]
    NOVA_POSHTA_METHODS = {DELIVERY_NP_WAREHOUSE, DELIVERY_NP_POSTOMAT, DELIVERY_NP_COURIER}

    PAYMENT_COD = "cod"
    PAYMENT_CARD = "card"
    PAYMENT_TELEGRAM = "telegram"
    PAYMENT_METHODS = [
        (PAYMENT_TELEGRAM, "Через адміністратора в Telegram"),
        (PAYMENT_COD, "Накладений платіж"),
        (PAYMENT_CARD, "Оплата карткою онлайн"),
    ]
    PAYMENT_STATUSES = [
        ("on_delivery", "Оплата при отриманні"),
        ("pending", "Очікує оплату"),
        ("paid", "Оплачено"),
        ("failed", "Помилка оплати"),
        ("refunded", "Повернено"),
    ]

    number = models.CharField("Номер замовлення", max_length=20, unique=True, editable=False)
    access_token = models.CharField(max_length=32, editable=False, db_index=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                             related_name="orders", verbose_name="Покупець")
    status = models.CharField("Статус", max_length=20, choices=STATUSES, default=STATUS_NEW, db_index=True)

    first_name = models.CharField("Ім'я", max_length=80)
    last_name = models.CharField("Прізвище", max_length=80)
    phone = models.CharField("Телефон", max_length=20)
    email = models.EmailField("E-mail", blank=True)

    delivery_method = models.CharField("Спосіб доставки", max_length=20, choices=DELIVERY_METHODS)
    city = models.CharField("Місто / населений пункт", max_length=160, blank=True)
    city_ref = models.CharField(max_length=64, blank=True)
    np_warehouse = models.CharField("Відділення / поштомат", max_length=255, blank=True)
    np_warehouse_ref = models.CharField(max_length=64, blank=True)
    address = models.CharField("Адреса", max_length=255, blank=True)
    postal_code = models.CharField("Індекс", max_length=10, blank=True)

    payment_method = models.CharField("Спосіб оплати", max_length=10, choices=PAYMENT_METHODS)
    payment_status = models.CharField("Статус оплати", max_length=12, choices=PAYMENT_STATUSES,
                                      default="on_delivery")

    subtotal = models.DecimalField("Сума товарів", max_digits=12, decimal_places=2, default=0)
    discount_total = models.DecimalField("Знижка", max_digits=12, decimal_places=2, default=0)
    delivery_cost = models.DecimalField("Вартість доставки", max_digits=10, decimal_places=2, null=True, blank=True,
                                        help_text="Порожньо — за тарифами перевізника")
    total = models.DecimalField("До сплати", max_digits=12, decimal_places=2, default=0)
    promo_code = models.CharField("Промокод", max_length=40, blank=True)

    comment = models.TextField("Коментар покупця", blank=True, max_length=2000)
    admin_note = models.TextField("Нотатка менеджера", blank=True)
    tracking_number = models.CharField("ТТН / трек-номер", max_length=40, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)

    created_at = models.DateTimeField("Створено", default=timezone.now, db_index=True)
    updated_at = models.DateTimeField("Оновлено", auto_now=True)
    status_changed_at = models.DateTimeField("Статус змінено", null=True, blank=True)
    paid_at = models.DateTimeField("Оплату підтверджено", null=True, blank=True)
    # one checkout form sends one order: a second press of the button finds the order the first one made
    checkout_token = models.CharField(max_length=40, null=True, blank=True, unique=True, editable=False)

    objects = OrderQuerySet.as_manager()

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "замовлення"
        verbose_name_plural = "замовлення"

    def __str__(self):
        return f"Замовлення {self.number}"

    def save(self, *args, **kwargs):
        if not self.access_token:
            self.access_token = secrets.token_hex(16)
        if not self.number:
            self.number = self._next_number()
        super().save(*args, **kwargs)

    @staticmethod
    def _next_number() -> str:
        """A random six-digit number the shop has never given out: easy to say in a chat, impossible to guess.

        Every number is written to ``OrderNumber`` first, whose unique index settles a race between two
        orders, and which is never cleared, so a number does not come back even after an order is deleted.
        Older orders keep their ``BH…`` numbers."""
        for _ in range(100):
            candidate = str(secrets.randbelow(900_000) + 100_000)
            try:
                with transaction.atomic():
                    OrderNumber.objects.create(number=candidate)
            except IntegrityError:
                continue
            return candidate
        raise RuntimeError("No free order number")

    @staticmethod
    def clean_number(text: str) -> str:
        """The order number in what a person types or pastes: «#482910», «№ 482 910», «bh26110001», or the whole
        message from the chat («Вітаю! Хочу оплатити замовлення №482910 на суму 1 500 грн»)."""
        text = (text or "").strip().upper()
        found = (re.search(r"[№#]\s*(\d{3}\s?\d{3}(?!\d)|[A-Z0-9]+)", text) or
                 re.search(r"(?<!\d)(\d{6})(?!\d)", text))
        return "".join(ch for ch in (found.group(1) if found else text) if ch.isalnum())

    # ----- helpers ------------------------------------------------------
    @property
    def full_name(self) -> str:
        return f"{self.first_name} {self.last_name}".strip()

    @property
    def is_nova_poshta(self) -> bool:
        return self.delivery_method in self.NOVA_POSHTA_METHODS

    @property
    def is_pickup(self) -> bool:
        return self.delivery_method == self.DELIVERY_PICKUP

    @property
    def is_paid(self) -> bool:
        return self.payment_status == "paid"

    @property
    def is_telegram_payment(self) -> bool:
        return self.payment_method == self.PAYMENT_TELEGRAM

    @property
    def delivery_summary(self) -> str:
        if self.delivery_method in (self.DELIVERY_NP_WAREHOUSE, self.DELIVERY_NP_POSTOMAT):
            return f"{self.city}, {self.np_warehouse}"
        if self.is_pickup:
            return self.address
        parts = [self.postal_code, self.city, self.address]
        return ", ".join(p for p in parts if p)

    @property
    def payment_message(self) -> str:
        """What the buyer sends the administrator in Telegram."""
        from core.utils import format_uah

        amount = format_uah(self.total, show_currency=False).replace("\u202f", " ")
        return f"Вітаю! Хочу оплатити замовлення №{self.number} на суму {amount} грн"

    @property
    def is_open(self) -> bool:
        return self.status in self.OPEN_STATUSES

    @property
    def is_accepted(self) -> bool:
        return self.status in self.ACCEPTED_STATUSES

    @property
    def buyer_status(self) -> str:
        """The status as the buyer sees it: their order waits for payment from the start, «Нове» is the shop's word
        for «nobody has written about it yet»."""
        return self.STATUS_AWAITING_PAYMENT if self.status == self.STATUS_NEW else self.status

    @property
    def buyer_status_label(self) -> str:
        return dict(self.STATUSES)[self.buyer_status]

    @property
    def can_cancel(self) -> bool:
        return self.status in {self.STATUS_NEW, self.STATUS_AWAITING_PAYMENT, self.STATUS_CONFIRMED}

    @property
    def can_delete(self) -> bool:
        """The administrator may remove an order no money has come for: a test one, or one the buyer gave up on."""
        return self.payment_status not in ("paid", "refunded")

    @property
    def items_count(self) -> int:
        return sum(i.quantity for i in self.items.all())

    @property
    def timeline(self) -> list[dict]:
        """Steps for the customer progress bar."""
        current = self.status
        if self.payment_method in (self.PAYMENT_COD, self.PAYMENT_CARD):
            order = self.TIMELINE_COD
            if current in (self.STATUS_AWAITING_PAYMENT,):
                current = self.STATUS_NEW
            if current == self.STATUS_PAID:
                current = self.STATUS_CONFIRMED
            if current == self.STATUS_COMPLETED:
                current = self.STATUS_DELIVERED
        else:
            order = self.TIMELINE
            current = {self.STATUS_NEW: self.STATUS_AWAITING_PAYMENT, self.STATUS_CONFIRMED: self.STATUS_PAID,
                       self.STATUS_DELIVERED: self.STATUS_COMPLETED}.get(current, current)
        idx = order.index(current) if current in order else -1
        labels = dict(self.STATUSES)
        return [{"code": code, "label": labels[code], "done": i <= idx, "current": i == idx}
                for i, code in enumerate(order)]

    @property
    def tracking_url(self) -> str:
        if not self.tracking_number:
            return ""
        from .shipping import tracking_url

        return tracking_url(self.delivery_method, self.tracking_number)

    def get_absolute_url(self):
        return reverse("accounts:order_detail", args=[self.number])

    def recalc(self):
        self.subtotal = sum((i.line_total for i in self.items.all()), Decimal("0"))
        self.total = max(Decimal("0"), self.subtotal - self.discount_total) + (self.delivery_cost or 0)


class OrderItem(models.Model):
    order = models.ForeignKey(Order, related_name="items", on_delete=models.CASCADE)
    product = models.ForeignKey(Product, null=True, blank=True, on_delete=models.SET_NULL, related_name="order_items")
    # Snapshot: an order must not change when the product is edited later.
    sku = models.CharField("Артикул", max_length=60)
    title = models.CharField("Назва", max_length=255)
    kind = models.CharField(max_length=12)
    number = models.CharField("Номер LEGO", max_length=40, blank=True)
    color_name = models.CharField("Колір", max_length=64, blank=True)
    condition = models.CharField("Стан", max_length=8, default="new")
    unit_price = models.DecimalField("Ціна", max_digits=10, decimal_places=2)
    quantity = models.PositiveIntegerField("Кількість")
    # whose goods were sold (the product's owner at the time of the order)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                              related_name="+", verbose_name="Чий товар")

    class Meta:
        verbose_name = "позиція замовлення"
        verbose_name_plural = "позиції замовлення"

    def __str__(self):
        return f"{self.sku} × {self.quantity}"

    @property
    def line_total(self) -> Decimal:
        return self.unit_price * self.quantity

    @property
    def condition_label(self) -> str:
        return dict(Product.CONDITIONS).get(self.condition, self.condition)


class OrderStatusEvent(models.Model):
    order = models.ForeignKey(Order, related_name="events", on_delete=models.CASCADE)
    status = models.CharField(max_length=20, choices=Order.STATUSES)
    note = models.CharField("Коментар", max_length=500, blank=True)
    is_customer_visible = models.BooleanField(default=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["created_at", "id"]
        verbose_name = "подія замовлення"
        verbose_name_plural = "історія замовлення"


class Payment(models.Model):
    STATUSES = [
        ("created", "Створено"),
        ("pending", "Очікує"),
        ("success", "Успішно"),
        ("failure", "Помилка"),
        ("reversed", "Повернено"),
    ]
    order = models.ForeignKey(Order, related_name="payments", on_delete=models.CASCADE)
    provider = models.CharField(max_length=20)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    currency = models.CharField(max_length=3, default="UAH")
    status = models.CharField(max_length=10, choices=STATUSES, default="created")
    external_id = models.CharField(max_length=120, blank=True)
    payload = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "платіж"
        verbose_name_plural = "платежі"


class OrderNumber(models.Model):
    """Every order number ever given out, so that a number is never handed out twice."""

    number = models.CharField(max_length=20, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "виданий номер замовлення"
        verbose_name_plural = "видані номери замовлень"

    def __str__(self):
        return self.number


class OrderSettings(models.Model):
    """How a buyer pays and picks up: the administrator's Telegram and the pickup point, edited in the panel."""

    telegram_username = models.CharField(
        "Telegram адміністратора", max_length=64, blank=True,
        help_text="Username без @, напр. brickhub_admin. Покупець після оформлення пише сюди, щоб оплатити")
    pickup_address = models.CharField(
        "Адреса самовивозу", max_length=255, blank=True,
        help_text="Порожньо — самовивозу немає, і покупці його не бачать")
    pickup_note = models.CharField("Коли можна забрати", max_length=255, blank=True,
                                   help_text="Напр. «Пн–Пт 10:00–19:00, попередньо напишіть у Telegram»")
    updated_at = models.DateTimeField(auto_now=True)

    CACHE_KEY = "orders:settings"

    class Meta:
        verbose_name = "налаштування замовлень"
        verbose_name_plural = "налаштування замовлень"

    def __str__(self):
        return "Налаштування замовлень"

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)
        cache.delete(self.CACHE_KEY)

    @classmethod
    def get(cls) -> "OrderSettings":
        obj = cache.get(cls.CACHE_KEY)
        if obj is None:
            obj = cls.objects.filter(pk=1).first() or cls(pk=1)
            cache.set(cls.CACHE_KEY, obj, 300)
        return obj

    @property
    def telegram(self) -> str:
        """The username to send buyers to; the SHOP_TELEGRAM_ADMIN setting until one is saved in the panel."""
        return self.telegram_username or settings.SHOP.get("TELEGRAM_ADMIN", "")

    @property
    def telegram_url(self) -> str:
        return f"https://t.me/{self.telegram}" if self.telegram else ""

    @property
    def pickup_enabled(self) -> bool:
        return bool(self.pickup_address.strip())
