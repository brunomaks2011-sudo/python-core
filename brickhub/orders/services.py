"""Order placement and status changes."""
from __future__ import annotations

import logging
from decimal import Decimal

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone

from cart.models import PromoCode
from cart.services import summarize
from catalog.models import Inventory, InventoryMovement, Product
from core.utils import client_ip, money

from .models import Order, OrderItem, OrderStatusEvent

logger = logging.getLogger("brickhub")


class CheckoutError(Exception):
    pass


class DuplicateOrder(Exception):
    """The same checkout form was sent twice: the order from the first press already exists."""

    def __init__(self, order):
        super().__init__(order.number)
        self.order = order


def delivery_cost_for(total: Decimal, method: str):
    """0 when the shop pays for delivery (or there is none: pickup), otherwise None = carrier tariff."""
    if method == Order.DELIVERY_PICKUP:
        return Decimal("0")
    threshold = settings.SHOP["FREE_DELIVERY_FROM"]
    if threshold and total >= threshold and method in Order.NOVA_POSHTA_METHODS | {Order.DELIVERY_UKRPOSHTA}:
        return Decimal("0")
    return None


def place_order(request, cart, data: dict, user=None) -> Order:
    """Turn the cart into an order that waits for payment through the administrator.

    Everything is checked again on the server: stock (locked rows), the promo code, the prices, which are
    taken from the products, never from the form. The goods are reserved at once: an order that is never paid
    gives them back when it is cancelled."""
    from .models import OrderSettings

    email = data.get("email", "")
    token = data.get("checkout_token") or None
    if token:
        existing = Order.objects.filter(checkout_token=token).first()
        if existing:
            raise DuplicateOrder(existing)
    summary = summarize(cart, user=user, email=email)
    sellable = [i for i in summary.items if i.product.is_active and i.product.stock > 0]
    if not sellable:
        raise CheckoutError("Кошик порожній або товари закінчилися.")
    with transaction.atomic():
        ids = [i.product_id for i in sellable]
        locked = {inv.product_id: inv for inv in Inventory.objects.select_for_update().filter(product_id__in=ids)}
        for item in sellable:
            inv = locked.get(item.product_id)
            if inv is None or inv.quantity < item.quantity:
                raise CheckoutError(
                    f"«{item.product.title}»: стільки немає в наявності. Оновіть кількість у кошику.")
        promo = summary.promo
        if promo:
            promo = PromoCode.objects.select_for_update().get(pk=promo.pk)
            error = promo.validate_for(sellable, user=user, email=email)
            if error:
                raise CheckoutError(error)
        subtotal = money(sum((i.line_total for i in sellable), Decimal("0")))
        discount = promo.discount_for(sellable) if promo else Decimal("0")
        goods_total = max(Decimal("0"), subtotal - discount)
        method = data["delivery_method"]
        delivery_cost = delivery_cost_for(goods_total, method)
        pickup = method == Order.DELIVERY_PICKUP
        place = OrderSettings.get()
        now = timezone.now()
        order = Order(
            user=user if user and user.is_authenticated else None,
            status=Order.STATUS_AWAITING_PAYMENT, status_changed_at=now,
            first_name=data["first_name"].strip(), last_name=data["last_name"].strip(), phone=data["phone"],
            email=email, delivery_method=method, city="" if pickup else data.get("city", "").strip(),
            city_ref="" if pickup else data.get("city_ref", ""),
            np_warehouse="" if pickup else data.get("np_warehouse", "").strip(),
            np_warehouse_ref="" if pickup else data.get("np_warehouse_ref", ""),
            # the pickup point is written into the order, so a later change of address does not rewrite it
            address=place.pickup_address.strip() if pickup else data.get("address", "").strip(),
            postal_code="" if pickup else data.get("postal_code", "").strip(),
            payment_method=Order.PAYMENT_TELEGRAM, payment_status="pending",
            subtotal=subtotal, discount_total=discount,
            delivery_cost=delivery_cost, total=goods_total + (delivery_cost or 0),
            promo_code=promo.code if promo else "", comment=data.get("comment", "").strip(),
            ip_address=client_ip(request) or None, checkout_token=token, created_at=now,
        )
        try:
            with transaction.atomic():
                order.save()
        except IntegrityError:
            existing = Order.objects.filter(checkout_token=token).first() if token else None
            if existing:
                raise DuplicateOrder(existing)
            raise
        items = []
        for item in sellable:
            p = item.product
            items.append(OrderItem(order=order, product=p, sku=p.sku, title=p.title, kind=p.kind,
                                   number=p.official_number, color_name=p.color.display_name if p.color_id else "",
                                   condition=p.condition, unit_price=p.price, quantity=item.quantity,
                                   owner_id=p.owner_id))
            inv = locked[p.pk]
            inv.quantity -= item.quantity
            inv.save(update_fields=["quantity", "updated_at"])
            InventoryMovement.objects.create(inventory=inv, change=-item.quantity, quantity_after=inv.quantity,
                                             reason="order", order=order, user=order.user)
            Product.objects.filter(pk=p.pk).update(sold_count=F("sold_count") + item.quantity)
        OrderItem.objects.bulk_create(items)
        if promo:
            PromoCode.objects.filter(pk=promo.pk).update(used_count=F("used_count") + 1)
        OrderStatusEvent.objects.create(order=order, status=order.status, created_at=now,
                                        note="Замовлення створено на сайті, чекає на оплату через адміністратора",
                                        created_by=order.user)
        cart.items.all().delete()
        cart.promo = None
        cart.save(update_fields=["promo"])
        from .emails import send_new_order_emails

        transaction.on_commit(lambda: send_new_order_emails(order.pk))
    return order


def change_status(order: Order, status: str, note: str = "", by=None, notify: bool = True,
                  visible: bool = True) -> Order:
    if status not in dict(Order.STATUSES):
        raise ValueError(status)
    with transaction.atomic():
        order = Order.objects.select_for_update().get(pk=order.pk)
        previous = order.status
        if previous == status and not note:
            return order
        restock = status in (Order.STATUS_CANCELLED, Order.STATUS_RETURNED) and previous not in (
            Order.STATUS_CANCELLED, Order.STATUS_RETURNED)
        order.status = status
        now = timezone.now()
        if previous != status:
            order.status_changed_at = now
        if status == Order.STATUS_PAID:
            order.payment_status = "paid"
        if status == Order.STATUS_DELIVERED and order.payment_method == Order.PAYMENT_COD:
            order.payment_status = "paid"
        if order.payment_status == "paid" and not order.paid_at:
            order.paid_at = now
        order.save(update_fields=["status", "payment_status", "status_changed_at", "paid_at", "updated_at"])
        if restock:
            for item in order.items.select_related("product"):
                if not item.product_id:
                    continue
                inv = Inventory.objects.select_for_update().get_or_create(product_id=item.product_id)[0]
                inv.quantity += item.quantity
                inv.save()
                InventoryMovement.objects.create(
                    inventory=inv, change=item.quantity, quantity_after=inv.quantity,
                    reason="cancel" if status == Order.STATUS_CANCELLED else "return", order=order, user=by)
                Product.objects.filter(pk=item.product_id, sold_count__gte=item.quantity).update(
                    sold_count=F("sold_count") - item.quantity)
        event = OrderStatusEvent.objects.create(order=order, status=status, note=note, created_by=by,
                                                is_customer_visible=visible, created_at=now)
        if notify and previous != status:
            from .emails import send_status_email

            transaction.on_commit(lambda: send_status_email(order.pk, event.pk))
    return order


# ---------------------------------------------------------------------------
# The administrator's buttons on an order. Only the panel calls these (staff only, POST with CSRF): a buyer has
# no way to mark an order paid.
# ---------------------------------------------------------------------------
class ActionError(Exception):
    pass


ACTIONS = {
    "pay": "Підтвердити оплату",
    "assemble": "Збирається",
    "ship": "Відправлене",
    "complete": "Завершити",
    "cancel": "Скасувати",
}


def allowed_actions(order: Order) -> list[str]:
    status = order.status
    if status in Order.CLOSED_STATUSES:
        return []
    actions = []
    if not order.is_paid:
        actions.append("pay")
    if status in Order.OPEN_STATUSES and status != Order.STATUS_ASSEMBLING:
        actions.append("assemble")
    if status in Order.OPEN_STATUSES and not order.is_pickup:
        actions.append("ship")
    actions += ["complete", "cancel"]
    return actions


def confirm_payment(order: Order, by=None) -> Order:
    """The administrator has the money: the order becomes paid, with the date of the confirmation."""
    if order.is_paid:
        raise ActionError("Оплату цього замовлення вже підтверджено")
    if order.status in Order.CLOSED_STATUSES:
        raise ActionError("Замовлення закрите — оплату підтвердити не можна")
    note = f"Оплату {order.total} ₴ підтвердив адміністратор"
    if order.status in (Order.STATUS_NEW, Order.STATUS_AWAITING_PAYMENT, Order.STATUS_CONFIRMED):
        return change_status(order, Order.STATUS_PAID, note=note, by=by)
    # already moving (packed or sent before the money came): the payment is recorded, the stage stays
    with transaction.atomic():
        locked = Order.objects.select_for_update().get(pk=order.pk)
        locked.payment_status = "paid"
        locked.paid_at = timezone.now()
        locked.save(update_fields=["payment_status", "paid_at", "updated_at"])
        OrderStatusEvent.objects.create(order=locked, status=locked.status, note=note, created_by=by)
    return locked


def apply_action(order: Order, action: str, by=None) -> Order:
    if action not in allowed_actions(order):
        raise ActionError("Цю дію зараз виконати не можна — оновіть сторінку")
    if action == "pay":
        return confirm_payment(order, by=by)
    target = {"assemble": Order.STATUS_ASSEMBLING, "ship": Order.STATUS_SHIPPED,
              "complete": Order.STATUS_COMPLETED, "cancel": Order.STATUS_CANCELLED}[action]
    note = {"cancel": "Скасовано адміністратором, товари повернуто на склад"}.get(action, "")
    return change_status(order, target, note=note, by=by)
