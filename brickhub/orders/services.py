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


class ActionError(Exception):
    """The administrator's action can not be done now; the text tells why."""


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
    """Turn the cart into a «Нове» order: saved with its number, waiting for the buyer to write to the administrator.

    Everything is checked again on the server: stock, the promo code, the prices, which are taken from the
    products, never from the form. The goods stay on sale until the administrator accepts the order
    (``change_status``): a buyer who got the number and changed their mind does not hold them."""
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
        stock = _stock_rows(sellable)
        for item in sellable:
            if item.product_id not in stock or stock[item.product_id].quantity < item.quantity:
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
            status=Order.STATUS_NEW, status_changed_at=now,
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
        OrderItem.objects.bulk_create(items)
        if promo:
            PromoCode.objects.filter(pk=promo.pk).update(used_count=F("used_count") + 1)
        OrderStatusEvent.objects.create(order=order, status=order.status, created_at=now,
                                        note="Замовлення створено на сайті", created_by=order.user)
        cart.items.all().delete()
        cart.promo = None
        cart.save(update_fields=["promo"])
        from .emails import send_new_order_emails

        transaction.on_commit(lambda: send_new_order_emails(order.pk))
    return order


# ---------------------------------------------------------------------------
# The goods of an order: out of stock while it is accepted, on the shelf otherwise
# ---------------------------------------------------------------------------
def _stock_rows(items, lock: bool = False) -> dict[int, Inventory]:
    rows = Inventory.objects.filter(product_id__in=[i.product_id for i in items if i.product_id])
    return {inv.product_id: inv for inv in (rows.select_for_update() if lock else rows)}


def _missing(items, stock) -> list[str]:
    left = {pk: inv.quantity for pk, inv in stock.items()}
    out = []
    for item in items:
        have = left.get(item.product_id, 0)
        if have < item.quantity:
            out.append(f"«{item.title}»: потрібно {item.quantity}, на складі {have}")
        else:
            left[item.product_id] = have - item.quantity
    return out


def missing_goods(order: Order) -> list[str]:
    """What the stock lacks to accept the order right now, one line per product."""
    items = list(order.items.all())
    return _missing(items, _stock_rows(items))


def _move(inv: Inventory, change: int, reason: str, order: Order, by):
    inv.quantity += change
    inv.save(update_fields=["quantity", "updated_at"])
    InventoryMovement.objects.create(inventory=inv, change=change, quantity_after=inv.quantity, reason=reason,
                                     order=order, user=by)


def _take_goods(order: Order, by):
    items = list(order.items.all())
    stock = _stock_rows(items, lock=True)
    missing = _missing(items, stock)
    if missing:
        raise ActionError("Товарів не вистачає: " + "; ".join(missing))
    for item in items:
        _move(stock[item.product_id], -item.quantity, "order", order, by)
        Product.objects.filter(pk=item.product_id).update(sold_count=F("sold_count") + item.quantity)


def _return_goods(order: Order, by):
    items = [i for i in order.items.all() if i.product_id]
    stock = _stock_rows(items, lock=True)
    for item in items:
        inv = stock.get(item.product_id) or Inventory.objects.create(product_id=item.product_id)
        _move(inv, item.quantity, "return" if order.status == Order.STATUS_RETURNED else "cancel", order, by)
        Product.objects.filter(pk=item.product_id, sold_count__gte=item.quantity).update(
            sold_count=F("sold_count") - item.quantity)


def change_status(order: Order, status: str, note: str = "", by=None, notify: bool = True,
                  visible: bool = True) -> Order:
    """Move an order to another status, and its goods with it.

    They leave the stock when the order becomes accepted (``Order.ACCEPTED_STATUSES``) and come back when it is
    cancelled, returned or put back to «Нове». When the stock is short, ActionError is raised and nothing changes."""
    if status not in dict(Order.STATUSES):
        raise ValueError(status)
    with transaction.atomic():
        order = Order.objects.select_for_update().get(pk=order.pk)
        previous, was_accepted = order.status, order.is_accepted
        if previous == status and not note:
            return order
        order.status = status
        now = timezone.now()
        if previous != status:
            order.status_changed_at = now
        if status == Order.STATUS_PAID:
            order.payment_status = "paid"
        if status == Order.STATUS_DELIVERED and order.payment_method == Order.PAYMENT_COD:
            order.payment_status = "paid"
        waiting = (Order.STATUS_NEW, Order.STATUS_AWAITING_PAYMENT)
        if status in waiting and previous not in waiting and order.is_paid:
            # moved back by hand: the payment was confirmed by mistake or returned, it is not revenue any more
            order.payment_status, order.paid_at = "pending", None
        if order.payment_status == "paid" and not order.paid_at:
            order.paid_at = now
        order.save(update_fields=["status", "payment_status", "status_changed_at", "paid_at", "updated_at"])
        if order.is_accepted and not was_accepted:
            _take_goods(order, by)
        elif was_accepted and not order.is_accepted:
            _return_goods(order, by)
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
ACTIONS = {
    "accept": "Прийняти замовлення",
    "pay": "Підтвердити оплату",
    "assemble": "Збирається",
    "ship": "Відправлене",
    "complete": "Завершити",
    "cancel": "Скасувати",
}


def allowed_actions(order: Order) -> list[str]:
    status = order.status
    if status == Order.STATUS_NEW:  # first the buyer writes and the goods are put aside, then the money
        return ["accept", "cancel"]
    if status == Order.STATUS_COMPLETED and not order.is_paid:
        return ["pay"]  # finished first, the money came later: without this it would never become revenue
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


def accept_order(order: Order, by=None) -> bool:
    """The buyer has written to the administrator: put the goods aside and wait for the money.

    False when there was nothing to do, because the order had left «Нове» before. Goods sold to someone else in the
    meantime raise ActionError and the order stays «Нове»."""
    with transaction.atomic():
        if Order.objects.select_for_update().get(pk=order.pk).status != Order.STATUS_NEW:
            return False
        # no letter: the buyer is in the chat with the administrator right now
        change_status(order, Order.STATUS_AWAITING_PAYMENT, by=by, notify=False,
                      note="Адміністратор прийняв замовлення, товари відкладено")
    return True


def record_payment(order: Order, note: str, by=None, visible: bool = True) -> Order:
    """The money has come but the order stays where it is: packed already, or its goods are not in stock."""
    with transaction.atomic():
        order = Order.objects.select_for_update().get(pk=order.pk)
        order.payment_status = "paid"
        order.paid_at = timezone.now()
        order.save(update_fields=["payment_status", "paid_at", "updated_at"])
        OrderStatusEvent.objects.create(order=order, status=order.status, note=note, created_by=by,
                                        is_customer_visible=visible)
    return order


def confirm_payment(order: Order, by=None) -> Order:
    """The administrator has the money: the order becomes paid, with the date of the confirmation."""
    if order.is_paid:
        raise ActionError("Оплату цього замовлення вже підтверджено")
    if not order.is_accepted:
        raise ActionError("Оплату можна підтвердити лише для прийнятого замовлення")
    note = f"Оплату {order.total} ₴ підтвердив адміністратор"
    if order.status in (Order.STATUS_AWAITING_PAYMENT, Order.STATUS_CONFIRMED):
        return change_status(order, Order.STATUS_PAID, note=note, by=by)
    return record_payment(order, note, by=by)


@transaction.atomic
def apply_action(order: Order, action: str, by=None) -> None:
    # the page may be stale: the button was pressed twice, or the buyer has cancelled the order meanwhile
    order = Order.objects.select_for_update().get(pk=order.pk)
    if action not in allowed_actions(order):
        raise ActionError("Цю дію зараз виконати не можна — оновіть сторінку")
    if action == "accept":
        accept_order(order, by=by)
    elif action == "pay":
        confirm_payment(order, by=by)
    else:
        target = {"assemble": Order.STATUS_ASSEMBLING, "ship": Order.STATUS_SHIPPED,
                  "complete": Order.STATUS_COMPLETED, "cancel": Order.STATUS_CANCELLED}[action]
        note = ""
        if action == "cancel":
            note = "Скасовано адміністратором" + (", товари повернуто на склад" if order.is_accepted else "")
        change_status(order, target, note=note, by=by)


@transaction.atomic
def delete_order(order: Order, by=None) -> bool:
    """Remove an unpaid order as if it had never been placed. True when it had goods to give back to the stock.

    Its number stays in ``OrderNumber``: another buyer never gets it, and the panel can say what became of it."""
    order = Order.objects.select_for_update().get(pk=order.pk)  # the list may be older than the payment
    if not order.can_delete:
        raise ActionError(f"За замовлення №{order.number} уже надійшла оплата, тому видалити його не можна")
    had_goods = order.is_accepted
    if had_goods:
        _return_goods(order, by)
    if order.promo_code:
        PromoCode.objects.filter(code=order.promo_code, used_count__gt=0).update(used_count=F("used_count") - 1)
    # the stock journal outlives the order: without the number its lines would say nothing
    InventoryMovement.objects.filter(order=order).update(note=f"№{order.number}, видалене")
    order.delete()
    return had_goods
