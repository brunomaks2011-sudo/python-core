"""Staff-only admin panel (/panel/)."""
from __future__ import annotations

import csv
import json
import time
from datetime import timedelta
from decimal import Decimal
from urllib.parse import urlencode

from django.contrib import messages
from django.contrib.auth import get_user_model
from django.contrib.auth.decorators import user_passes_test
from django.core.paginator import Paginator
from django.db.models import BooleanField, Count, Exists, ExpressionWrapper, F, OuterRef, Q, Sum
from django.db.models.functions import TruncDate
from django.http import Http404, HttpResponse, JsonResponse, QueryDict, StreamingHttpResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.http import require_POST

from cart.models import PromoCode
from catalog.models import (
    Category, category_tree, separate_part_category_ids, Color, Element, Inventory, InventoryMovement, LegoSet, Minifigure, Part, Product, ProductImage,
    Review, StockNotification, Theme,
)
from catalog import bricklink as bl
from catalog.media import catalogue_pictures
from catalog.item_info import element_for, known_part, lego_numbers, new_minifig_info, new_part_info, new_set_info
from catalog.images import photos_to_process, remove_photo_background, restore_photo_background
from catalog.notifications import notify_back_in_stock
from catalog.reviews import reviews_to_check
from core.utils import plural_uk
from orders.models import Order, OrderItem, OrderNumber, OrderSettings
from orders.services import (
    ACTIONS, ActionError, accept_order, allowed_actions, apply_action, change_status, delete_order, missing_goods,
)

from . import forms as pf
from .owners import owner_people, sales_by_owner, seller_switches, split_order
from .importers import ImportFileError, TEMPLATES, export_rows, read_table, run_import, template_xlsx

staff_required = user_passes_test(lambda u: u.is_active and u.is_staff, login_url="accounts:login")
superuser_required = user_passes_test(lambda u: u.is_active and u.is_superuser, login_url="accounts:login")


def _page(request, qs, per=50):
    return Paginator(qs, per).get_page(request.GET.get("page"))


# ---------------------------------------------------------------------------
# Dashboard & statistics
# ---------------------------------------------------------------------------
@staff_required
def dashboard(request):
    now = timezone.now()
    today = timezone.localdate()

    def window(days):
        agg = Order.objects.sales(now - timedelta(days=days)).aggregate(total=Sum("total"), n=Count("id"))
        return {"total": agg["total"] or Decimal("0"), "n": agg["n"],
                "avg": (agg["total"] or 0) / agg["n"] if agg["n"] else Decimal("0")}

    start = today - timedelta(days=29)
    daily_rows = (Order.objects.sales().annotate(day=TruncDate("sold_at")).filter(day__gte=start)
                  .values("day").annotate(total=Sum("total"), n=Count("id")))
    by_day = {r["day"]: r for r in daily_rows}
    days = []
    peak = max([r["total"] for r in by_day.values()] or [Decimal("0")]) or Decimal("1")
    for i in range(30):
        d = start + timedelta(days=i)
        r = by_day.get(d, {"total": Decimal("0"), "n": 0})
        days.append({"date": d, "total": r["total"] or Decimal("0"), "n": r["n"],
                     "pct": float((r["total"] or 0) / peak * 100) if peak else 0})
    stages = _order_tabs(Order.objects.all())[1:]
    max_n = max(s["n"] for s in stages) or 1
    for s in stages:
        s["pct"] = round(s["n"] / max_n * 100)
    top = (OrderItem.objects.filter(order__in=Order.objects.sales(now - timedelta(days=30)))
           .values("sku", "title").annotate(qty=Sum("quantity"), revenue=Sum(F("unit_price") * F("quantity")))
           .order_by("-revenue")[:10])
    goods = Product.objects.filter(is_active=True)  # also of a seller whose goods are off the site for now
    low_stock = (goods.filter(inventory__quantity__lte=F("inventory__low_stock_threshold"))
                 | goods.exclude(kind="part").filter(inventory__quantity__lte=2))
    low_stock = low_stock.select_related("inventory").order_by("inventory__quantity")[:12]
    kinds = dict(goods.values_list("kind").annotate(n=Count("id")))
    stock_value = goods.aggregate(v=Sum(F("price") * F("inventory__quantity")))["v"] or 0
    User = get_user_model()
    ctx = {
        "owner_rows": _owner_rows(now),
        "w1": window(1), "w7": window(7), "w30": window(30), "days": days, "stages": stages, "top": top,
        "low_stock": low_stock, "kinds": kinds, "stock_value": stock_value,
        "recent_orders": Order.objects.exclude(status=Order.STATUS_NEW).order_by("-created_at")[:8],
        "new_users": User.objects.filter(date_joined__gte=now - timedelta(days=30)).count(),
        "users_total": User.objects.count(),
        "pending_notifications": StockNotification.objects.filter(notified_at__isnull=True).count(),
        "reviews_to_check": reviews_to_check().count(),
        "section": "dashboard",
    }
    return render(request, "panel/dashboard.html", ctx)


def _owner_rows(now) -> dict:
    """Sales and stock per owner of the goods for the dashboard."""
    periods = {"d1": sales_by_owner(now - timedelta(days=1)), "d7": sales_by_owner(now - timedelta(days=7)),
               "d30": sales_by_owner(now - timedelta(days=30)), "all": sales_by_owner()}
    stock = {row["owner_id"]: row for row in Product.objects.filter(is_active=True).order_by().values(
        "owner_id").annotate(value=Sum(F("price") * F("inventory__quantity")), n=Count("id"))}
    zero = {"amount": Decimal("0"), "qty": 0, "orders": 0}
    people = owner_people()
    keys = [p["pk"] for p in people]
    if any(None in d for d in periods.values()) or None in stock:
        keys.append(None)
    rows = []
    for key in keys:
        person = next((p for p in people if p["pk"] == key), None)
        row = {"owner_id": key, "person": person,
               **{name: data.get(key, zero) for name, data in periods.items()},
               "stock_value": (stock.get(key) or {}).get("value") or 0, "products": (stock.get(key) or {}).get("n", 0)}
        if person and not person["is_staff"] and not row["all"]["amount"] and not row["products"]:
            continue
        rows.append(row)
    totals = {name: sum((r[name]["amount"] for r in rows), Decimal("0")) for name in periods}
    totals["qty30"] = sum(r["d30"]["qty"] for r in rows)
    totals["stock_value"] = sum((r["stock_value"] for r in rows), 0)
    totals["products"] = sum(r["products"] for r in rows)
    return {"rows": rows, "totals": totals}


# ---------------------------------------------------------------------------
# Products
# ---------------------------------------------------------------------------
def _filter_products(qs, params):
    """The product list's filters. The bulk actions reuse them for «усі знайдені за фільтром»."""
    q = params.get("q", "").strip()
    if q:
        for tok in q.lower().split():
            qs = qs.filter(search_text__icontains=tok)
    kind = params.get("kind", "")
    if kind:
        qs = qs.filter(kind=kind)
    stock = params.get("stock", "")
    if stock == "out":
        qs = qs.filter(inventory__quantity=0)
    elif stock == "low":
        qs = qs.filter(inventory__quantity__gt=0, inventory__quantity__lte=3)
    status = params.get("status", "")
    if status == "hidden":  # hidden on its own or together with all goods of its seller
        qs = qs.filter(Q(is_active=False) | Q(owner__goods_on_site=False))
    elif status == "active":
        qs = qs.filter(Product.on_site_q())
    photo = params.get("photo", "")
    if photo == "none":  # nothing is shown on the site: no own photo and no BrickLink / LEGO picture
        qs = qs.filter(images__isnull=True, catalog_picture="none")
    elif photo == "has":
        qs = qs.filter(Q(images__isnull=False) | Q(catalog_picture__in=["bricklink", "lego"])).distinct()
    elif photo == "unchecked":
        qs = qs.filter(images__isnull=True, catalog_picture="")
    cat = params.get("category", "")
    if cat:
        c = Category.objects.filter(slug=cat).first()
        if c:
            qs = qs.filter(category_id__in=c.descendant_ids())
    owner = params.get("owner", "")
    if owner == "none":
        qs = qs.filter(owner__isnull=True)
    elif owner.isdigit():
        qs = qs.filter(owner_id=int(owner))
    return qs, {"q": q, "kind": kind, "stock": stock, "status": status, "photo": photo, "category": cat,
                "owner": owner}


@staff_required
def product_list(request):
    qs = Product.objects.select_related("inventory", "color", "part", "lego_set", "minifigure", "category",
                                        "theme", "owner").prefetch_related("images")
    qs, f = _filter_products(qs, request.GET)
    q, kind, stock, status, photo, cat, owner = (
        f[k] for k in ("q", "kind", "stock", "status", "photo", "category", "owner"))
    order = request.GET.get("order", "-updated_at")
    if order not in ("-updated_at", "price", "-price", "title", "inventory__quantity", "-inventory__quantity",
                     "-sold_count", "sku"):
        order = "-updated_at"
    qs = qs.order_by(order)
    page = _page(request, qs, 50)
    owners = owner_people()
    return render(request, "panel/products.html", {
        "page": page, "q": q, "kind": kind, "stock": stock, "status": status, "order": order, "category": cat,
        "photo": photo, "no_photo_count": Product.objects.filter(images__isnull=True, catalog_picture="none").count(),
        "unchecked_count": Product.objects.filter(images__isnull=True, catalog_picture="").count(),
        "category_groups": _category_groups(), "kinds": Product.KINDS, "section": "products",
        "owner": owner, "owners": owners, "no_owner_count": Product.objects.filter(owner__isnull=True).count(),
        "sellers": seller_switches(owners),
        "photos_waiting": photos_to_process().count(),
        "total": page.paginator.count,
    })


def _category_groups() -> list[tuple[Category, list[tuple[Category, str]]]]:
    """[(top-level section, [(subcategory at any depth, "Цеглинки › Звичайні цеглинки")])] in menu order."""
    groups = []
    for cat, depth, path in category_tree():
        if depth == 0:
            groups.append((cat, []))
        elif groups:
            groups[-1][1].append((cat, path.split(" › ", 1)[1]))
    return groups


@staff_required
@require_POST
def owner_site(request, pk):
    """The switch «Чиї товари бачать покупці»: all goods of one seller leave the public site or come back.

    Only the seller's flag changes. The listings stay in the panel with everything in them, and one that is hidden
    on its own does not appear when its seller is back."""
    seller = next((p for p in owner_people() if p["pk"] == pk), None)
    if seller is None:
        raise Http404
    show = request.POST.get("show") == "1"
    get_user_model().objects.filter(pk=pk).update(goods_on_site=show)
    n = Product.objects.filter(owner_id=pk, is_active=True).count()
    goods = f"{n} {plural_uk(n, 'товар', 'товари', 'товарів')}"
    if show:
        messages.success(request, f"{seller['name']}: на сайті знову {goods}" if n else
                         f"Товари продавця «{seller['name']}» показуватимуться на сайті")
    else:
        messages.success(request, f"{seller['name']}: з сайту приховано {goods}. У панелі вони залишилися" if n else
                         f"Товари продавця «{seller['name']}» не показуватимуться на сайті")
    if show:  # what came into stock while it was off the site: its subscribers have not been told yet
        waiting = StockNotification.objects.filter(notified_at__isnull=True, product__owner_id=pk,
                                                   product__inventory__quantity__gt=0)
        sent = sum(notify_back_in_stock(product) for product in set(waiting.values_list("product_id", flat=True)))
        if sent:
            messages.info(request, f"Надіслано листів про надходження: {sent}")
    return redirect(request.POST.get("next") or "panel:products")


@staff_required
@require_POST
def product_bulk(request):
    ids = [int(i) for i in request.POST.getlist("ids") if i.isdigit()]
    action = request.POST.get("action")
    qs = Product.objects.filter(pk__in=ids)
    if request.POST.get("scope") == "all":
        # every product the list's filter finds, on all pages (a subquery, not a long list of ids)
        found, _ = _filter_products(Product.objects.all(), QueryDict(request.POST.get("filters", "")))
        qs = Product.objects.filter(pk__in=found.values("pk"))
        ids = [0] if qs.exists() else []
        if action == "delete":
            messages.error(request, "Видаляти можна лише позначені товари")
            return redirect(request.POST.get("next") or "panel:products")
    if not ids:
        messages.error(request, "Оберіть товари")
    elif action == "activate":
        # counted first: the filter behind qs may look at what the update changes
        held = dict(qs.filter(owner__goods_on_site=False).order_by().values_list("owner_id").annotate(n=Count("id")))
        n = qs.update(is_active=True) - sum(held.values())
        if n or not held:
            messages.success(request, f"Показано на сайті: {n}")
        if held:
            names = ", ".join(p["name"] for p in owner_people() if p["pk"] in held)
            messages.warning(request, f"Ще не на сайті: {sum(held.values())}. Товари продавця приховано ({names}), "
                                      f"їх повертає перемикач «Чиї товари бачать покупці»")
    elif action == "deactivate":
        n = qs.update(is_active=False)
        messages.success(request, f"Приховано: {n}")
    elif action == "delete":
        used = set(OrderItem.objects.filter(product_id__in=ids).values_list("product_id", flat=True))
        deletable = qs.exclude(pk__in=used)
        n = deletable.count()
        deletable.delete()
        if used:
            Product.objects.filter(pk__in=used).update(is_active=False)
            messages.warning(request, f"{len(used)} товар(ів) є в замовленнях — їх приховано замість видалення.")
        messages.success(request, f"Видалено: {n}")
    elif action == "set_category":
        raw = request.POST.get("category", "")
        cat = Category.objects.filter(pk=int(raw)).first() if raw.isdigit() else None
        if cat is None:
            messages.error(request, "Оберіть категорію, у яку перенести товари")
        else:
            n = 0
            for product in qs.exclude(category=cat).select_related("lego_set", "part", "color", "minifigure", "theme"):
                product.category = cat
                product.save()  # also refreshes the search index (it includes the category name)
                n += 1
            messages.success(request, f"Перенесено в «{cat}»: {n}")
    elif action == "set_owner":
        raw = request.POST.get("owner", "")
        person = get_user_model().objects.filter(pk=int(raw), is_staff=True).first() if raw.isdigit() else None
        if raw != "none" and person is None:
            messages.error(request, "Оберіть, чий це товар")
        else:
            shown = person is None or person.goods_on_site
            back = qs.filter(is_active=True, owner__goods_on_site=False).count() if shown else 0
            n = qs.update(owner=person)
            messages.success(request, f"Позначено як товар «{person.first_name or person.email}»: {n}" if person else
                             f"Власника знято: {n}")
            if not shown:
                messages.info(request, "Покупці їх не бачать: товари цього продавця приховано з сайту")
            elif back:
                messages.info(request, f"Тепер їх видно на сайті: {back}")
    elif action == "category_from_catalog":
        # each selected part goes to the category of its Design ID in the parts catalogue
        n = skipped = 0
        for product in qs.select_related("part", "lego_set", "color", "minifigure", "theme"):
            target = product.part.category_id if product.kind == "part" and product.part_id else None
            if not target:
                skipped += 1
            elif product.category_id != target:
                product.category_id = target
                product.save()
                n += 1
        messages.success(request, f"Розкладено за категоріями каталогу: {n}")
        if skipped:
            messages.info(request, f"Без змін: {skipped} (не деталі або деталі без категорії в каталозі)")
    elif action in ("available", "running_low"):
        n = qs.update(availability=Product.AVAILABILITY_LOW if action == "running_low" else Product.AVAILABILITY_IN)
        messages.success(request, f"Оновлено наявність: {n}")
    elif action in ("show_stock", "hide_stock"):
        n = qs.update(show_stock=action == "show_stock")
        shown = "показується" if action == "show_stock" else "не показується"
        messages.success(request, f"Кількість на сайті {shown}: {n}")
    elif action in ("set_new", "unset_new", "set_featured", "unset_featured", "set_bestseller", "unset_bestseller"):
        field = {"new": "is_new", "featured": "is_featured", "bestseller": "is_bestseller"}[action.split("_", 1)[1]]
        n = qs.update(**{field: action.startswith("set_")})
        messages.success(request, f"Оновлено: {n}")
    return redirect(request.POST.get("next") or "panel:products")


@staff_required
@require_POST
def product_quick_update(request, pk):
    """Inline price / stock edit from the product table."""
    product = get_object_or_404(Product.objects.select_related("inventory"), pk=pk)
    errors = {}
    try:
        price = Decimal(request.POST.get("price", "").replace(",", "."))
        if price <= 0:
            raise ValueError
    except Exception:
        price = None
        if request.POST.get("price"):
            errors["price"] = "Невірна ціна"
    try:
        qty = int(request.POST.get("quantity", ""))
        if qty < 0:
            raise ValueError
    except (TypeError, ValueError):
        qty = None
        if request.POST.get("quantity"):
            errors["quantity"] = "Невірна кількість"
    if errors:
        return JsonResponse({"ok": False, "errors": errors}, status=400)
    if price is not None and price != product.price:
        product.price = price
        product.save(update_fields=["price", "updated_at"])
    inv = product.inventory
    if qty is not None and qty != inv.quantity:
        change = qty - inv.quantity
        inv.quantity = qty
        inv.save()
        InventoryMovement.objects.create(inventory=inv, change=change, quantity_after=qty, reason="manual",
                                         user=request.user)
    return JsonResponse({"ok": True, "price": f"{product.price:.2f}", "quantity": inv.quantity})


@staff_required
def product_edit(request, pk=None):
    product = get_object_or_404(Product.objects.select_related("inventory", "lego_set", "part", "minifigure",
                                                               "owner"), pk=pk) if pk else None
    initial = {}
    if not product:
        initial = {"kind": request.GET.get("kind", "set"), "condition": "new", "is_active": True,
                   "owner": request.user.pk}
        # "add the same part in another colour" pre-fills the number and category
        for key in ("design_id", "set_number", "fig_number"):
            if request.GET.get(key):
                initial[key] = request.GET[key][:40]
        if (request.GET.get("category") or "").isdigit():
            initial["category"] = int(request.GET["category"])
    form = pf.ProductForm(request.POST or None, instance=product, initial=initial)
    form.user = request.user
    images_form = pf.ImagesForm(request.POST or None, request.FILES or None)
    if request.method == "POST" and form.is_valid() and images_form.is_valid():
        product = form.save()
        for f in images_form.cleaned_data.get("images") or []:
            ProductImage.objects.create(product=product, image=f, alt=product.title,
                                        sort_order=product.images.count())
        url = images_form.cleaned_data.get("external_url")
        if url:
            ProductImage.objects.create(product=product, external_url=url, alt=product.title,
                                        sort_order=product.images.count())
        messages.success(request, f"Збережено: {product.title} ({product.sku})")
        if request.POST.get("then") == "new":
            return redirect(reverse("panel:product_new") + f"?kind={product.kind}")
        if request.POST.get("then") == "other_color" and product.part_id:
            return redirect(reverse("panel:product_new") + f"?kind=part&design_id={product.part.design_id}"
                            + (f"&category={product.category_id}" if product.category_id else ""))
        return redirect("panel:product_edit", pk=product.pk)
    movements = product.inventory.movements.select_related("user", "order")[:15] if product else []
    same_part = []
    if product and product.kind == "part" and product.part_id:
        same_part = list(Product.objects.filter(part_id=product.part_id).select_related("color", "inventory")
                         .prefetch_related("images").order_by("color__sort_order", "condition"))
    return render(request, "panel/product_form.html", {
        "form": form, "images_form": images_form, "product": product, "movements": movements, "same_part": same_part,
        "section": "products", "colors": Color.objects.filter(is_active=True).order_by("sort_order", "name"),
    })


@staff_required
@require_POST
def product_delete(request, pk):
    product = get_object_or_404(Product, pk=pk)
    if OrderItem.objects.filter(product=product).exists():
        product.is_active = False
        product.save(update_fields=["is_active"])
        messages.warning(request, "Товар є в замовленнях, тому його приховано, а не видалено.")
        return redirect("panel:product_edit", pk=product.pk)
    title = product.title
    product.delete()
    messages.success(request, f"Видалено: {title}")
    return redirect("panel:products")


@staff_required
@require_POST
def image_action(request, pk):
    image = get_object_or_404(ProductImage, pk=pk)
    product = image.product
    action = request.POST.get("action")
    if action == "delete":
        image.delete_files()
        image.delete()
        messages.success(request, "Фото видалено")
    elif action == "remove_bg":
        note = remove_photo_background(image)
        level = messages.success if image.background == ProductImage.BG_REMOVED else messages.info
        level(request, note)
    elif action == "restore_bg":
        messages.success(request, restore_photo_background(image))
    elif action == "main":
        others = list(product.images.exclude(pk=image.pk))
        image.sort_order = 0
        image.save(update_fields=["sort_order"])
        for i, other in enumerate(others, start=1):
            if other.sort_order != i:
                other.sort_order = i
                other.save(update_fields=["sort_order"])
        messages.success(request, "Головне фото змінено")
    return redirect("panel:product_edit", pk=product.pk)


@staff_required
@require_POST
def photos_remove_backgrounds(request):
    """Process the photos added before backgrounds were removed automatically, a batch per click."""
    started = time.monotonic()
    done = removed = 0
    for photo in photos_to_process().order_by("pk"):
        if time.monotonic() - started > 20:
            break
        remove_photo_background(photo)
        done += 1
        removed += photo.background == ProductImage.BG_REMOVED
    left = photos_to_process().count()
    messages.success(request, f"Оброблено фото: {done}, фон прибрано на {removed}."
                              + (f" Залишилося {left} — натисніть ще раз." if left else ""))
    return redirect(request.POST.get("next") or "panel:products")


@staff_required
def bricklink_check(request):
    """Every listing next to its BrickLink picture, so wrong numbers stand out; numbers are fixed in place."""
    tab = request.GET.get("tab", "parts")
    if tab not in ("parts", "minifigs", "sets"):
        tab = "parts"
    kind = {"parts": "part", "minifigs": "minifig", "sets": "set"}[tab]
    qs = (Product.objects.filter(kind=kind).select_related("part", "color", "minifigure", "lego_set")
          .order_by("part__design_id", "color__sort_order", "pk") if kind == "part" else
          Product.objects.filter(kind=kind).select_related("minifigure", "lego_set").order_by("-updated_at"))
    page = _page(request, qs, 60)
    rows = list(page.object_list)
    elements = {}
    if kind == "part":
        for part_id, color_id, element_id in Element.objects.filter(
                part_id__in={p.part_id for p in rows}).values_list("part_id", "color_id", "element_id"):
            elements.setdefault((part_id, color_id), element_id)
    for p in rows:
        p.bl_image = bl.item_image(p)
        p.bl_url = bl.catalog_url(p)
        if kind == "part" and p.part_id:
            p.bl_number = bl.part_number(p.part)
            p.el = elements.get((p.part_id, p.color_id), "")
            p.el_image = bl.element_image(p.el)
    counts = {"parts": Product.objects.filter(kind="part").count(),
              "minifigs": Product.objects.filter(kind="minifig").count(),
              "sets": Product.objects.filter(kind="set").count()}
    return render(request, "panel/bricklink.html", {"tab": tab, "page": page, "rows": rows, "counts": counts,
                                                    "section": "bricklink"})


@staff_required
@require_POST
def bricklink_fix(request, pk):
    """Save a corrected BrickLink number / Element ID from the check page."""
    product = get_object_or_404(Product.objects.select_related("part", "color", "minifigure"), pk=pk)
    if product.kind == "part" and product.part_id:
        part = product.part
        number = (request.POST.get("bricklink_no") or "").strip()[:60]
        part.bricklink_no = "" if number == part.design_id else number
        part.save(update_fields=["bricklink_no"])
        if "element_id" in request.POST and product.color_id:
            element = (request.POST.get("element_id") or "").strip()[:20]
            clash = Element.objects.filter(element_id=element).exclude(part=part, color_id=product.color_id).first() \
                if element else None
            if clash:
                return JsonResponse({"ok": False, "error": f"Element ID {element} уже належить "
                                                           f"{clash.part.design_id} ({clash.color.name})"}, status=400)
            Element.objects.filter(part=part, color_id=product.color_id).exclude(element_id=element).delete()
            if element:
                Element.objects.get_or_create(element_id=element, defaults={"part": part, "color_id": product.color_id})
        for listing in Product.objects.filter(part=part):
            listing.save(update_fields=["search_text"])  # numbers are part of the search index
    elif product.kind == "minifig" and product.minifigure_id:
        fig = product.minifigure
        fig.bricklink_id = (request.POST.get("bricklink_id") or "").strip()[:40]
        fig.save(update_fields=["bricklink_id"])
        for listing in Product.objects.filter(minifigure=fig):
            listing.save(update_fields=["search_text"])
    else:
        return JsonResponse({"ok": False, "error": "Для цього товару номер BrickLink береться з каталогу наборів"},
                            status=400)
    product.refresh_from_db()
    Product.objects.filter(pk=product.pk).update(catalog_picture="")  # the number changed: check the picture again
    return JsonResponse({"ok": True, "image": bl.item_image(product), "url": bl.catalog_url(product)})


PICTURE_STATES = {"bricklink", "lego", "none"}


@staff_required
def picture_queue(request):
    """Products without their own photo whose BrickLink / LEGO picture has not been checked yet.

    The panel checks them in the owner's browser (the server may not reach BrickLink) and reports back."""
    qs = Product.objects.with_related().filter(images__isnull=True, catalog_picture="").order_by("pk")[:200]
    items = [{"id": p.pk, "pictures": catalogue_pictures(p)} for p in qs]
    return JsonResponse({"items": items,
                         "left": Product.objects.filter(images__isnull=True, catalog_picture="").count()})


@staff_required
@require_POST
def picture_report(request):
    """Store which catalogue picture loads for each product: {"results": {"<id>": "bricklink" | "lego" | "none"}}."""
    try:
        results = json.loads(request.body or b"{}").get("results") or {}
    except (ValueError, AttributeError):
        return JsonResponse({"ok": False}, status=400)
    by_state = {}
    for pk, state in list(results.items())[:2000]:
        if str(pk).isdigit() and state in PICTURE_STATES:
            by_state.setdefault(state, []).append(int(pk))
    for state, pks in by_state.items():
        Product.objects.filter(pk__in=pks).update(catalog_picture=state)
    return JsonResponse({"ok": True,
                         "none": Product.objects.filter(images__isnull=True, catalog_picture="none").count(),
                         "left": Product.objects.filter(images__isnull=True, catalog_picture="").count()})


@staff_required
@require_POST
def picture_recheck(request):
    """Check again the products marked "без фото" (e.g. BrickLink did not load that time)."""
    n = Product.objects.filter(images__isnull=True, catalog_picture="none").update(catalog_picture="")
    messages.success(request, f"Фото перевіряться ще раз: {n}")
    return redirect(reverse("panel:products"))


@staff_required
def catalog_lookup(request):
    """Auto-fill helper for the product form."""
    kind = request.GET.get("kind")
    q = (request.GET.get("q") or "").strip()
    if not q:
        return JsonResponse({"found": False})
    if kind in ("set", "accessory"):
        full = q if "-" in q else f"{q}-1"
        s = LegoSet.objects.filter(number__iexact=full).select_related("theme").first()
        if not s:
            info = new_set_info(full)
            if info["name"]:
                return JsonResponse({"found": True, "new": True, "name": info["name"], "year": None, "pieces": None,
                                     "minifigs": None, "age": None, "listings": [],
                                     "theme_id": info["theme"].pk if info["theme"] else None,
                                     "theme": info["theme"].display_name if info["theme"] else "",
                                     "note": "новий набір, назва з BrickLink"})
            return JsonResponse({"found": False, "message": "Цього набору ще немає в каталозі сайту — впишіть його "
                                                            "назву в поле «Назва», набір додасться при збереженні"})
        root = s.theme
        while root and root.parent_id and not root.is_primary:
            root = root.parent
        return JsonResponse({"found": True, "name": s.name, "year": s.year, "pieces": s.pieces,
                             "minifigs": s.minifigs_count, "age": s.age_min,
                             "theme_id": root.pk if root else None,
                             "theme": root.display_name if root else "",
                             "listings": list(Product.objects.filter(lego_set=s).values("pk", "sku", "condition"))})
    if kind == "part":
        color_id = request.GET.get("color") or None
        # typed into the Element ID field: an element first; typed as a Design ID: a part first
        el = Element.objects.filter(element_id=q).select_related("part", "color").first() \
            if request.GET.get("by") == "element" else None
        p = None if el else known_part(q)
        if not p:
            el = el or Element.objects.filter(element_id=q).select_related("part", "color").first()
            if el:
                return JsonResponse({"found": True, "design_id": el.part.design_id, "name": el.part.name,
                                     "name_uk": el.part.name_uk, "color_id": el.color_id,
                                     "element_id": el.element_id, "category_id": el.part.category_id,
                                     "lego_design_id": el.lego_design_id or el.part.lego_no,
                                     "bricklink_no": el.part.bricklink_shown,
                                     "separate": el.part.category_id in separate_part_category_ids()})
            if request.GET.get("by") == "element":
                # an unknown Element ID is not a new Design ID: leave the part and colour as they are
                return JsonResponse({"found": False, "message": f"Element ID {q} немає в каталозі сайту — "
                                                                "оберіть колір вручну"})
            info = new_part_info(q)
            note = {"bricklink": "нова деталь, назва й розділ з BrickLink",
                    "base": f"нова деталь, розділ за основною деталлю {info.get('base', '')}",
                    "design": "нова деталь, розділ за номером дизайну LEGO",
                    "none": "нова деталь — впишіть її назву в поле «Назва» й оберіть розділ"}[info["source"]]
            return JsonResponse({"found": True, "new": True, "design_id": q, "name": info["name"], "name_uk": "",
                                 "lego_design_id": q if q.isdigit() else "", "bricklink_no": "" if q.isdigit() else q,
                                 "category_id": info["category"].pk if info["category"] else None, "note": note,
                                 "separate": bool(info["category"] and info["category"].pk in separate_part_category_ids())})
        return JsonResponse({"found": True, "design_id": p.design_id, "name": p.name, "name_uk": p.name_uk,
                             "category_id": p.category_id,
                             "element_id": element_for(p, color_id) if str(color_id or "").isdigit() else "",
                             "lego_design_id": lego_numbers(p, color_id if str(color_id or "").isdigit() else None)[1],
                             "bricklink_no": p.bricklink_shown,
                             "separate": p.category_id in separate_part_category_ids(),
                             "listings": list(Product.objects.filter(part=p).values("pk", "sku", "color__name",
                                                                                    "condition"))})
    if kind == "minifig":
        m = Minifigure.objects.filter(Q(fig_number__iexact=q) | Q(bricklink_id__iexact=q)).first()
        if not m:
            info = new_minifig_info(q)
            if info["source"] == "none":
                return JsonResponse({"found": False, "message": "Цієї мініфігурки ще немає в каталозі — впишіть її "
                                                                "назву в поле «Назва», вона додасться при збереженні"})
            return JsonResponse({"found": True, "new": True, "name": info["name"], "year": None,
                                 "theme_id": info["theme"].pk if info["theme"] else None, "bricklink_id": q,
                                 "note": "нова мініфігурка, назва з BrickLink"})
        return JsonResponse({"found": True, "name": m.name, "year": m.year,
                             "theme_id": m.theme_id, "bricklink_id": m.bricklink_id})
    return JsonResponse({"found": False})


# ---------------------------------------------------------------------------
# Orders
# ---------------------------------------------------------------------------
# what the order tabs show: the shop's stages, not every stored status
_WAITING = Q(status__in=[Order.STATUS_AWAITING_PAYMENT, Order.STATUS_CONFIRMED])
# (key, label, orders, status whose colour the label takes). «Нові» have a number, but nobody has written about them.
ORDER_TABS = [
    ("", "Усі", Q(), ""),
    ("new", "Нові", Q(status=Order.STATUS_NEW), Order.STATUS_NEW),
    ("awaiting", "Очікують оплату", _WAITING & ~Q(payment_status="paid"), Order.STATUS_AWAITING_PAYMENT),
    ("paid", "Оплачені", Q(status__in=[Order.STATUS_PAID, Order.STATUS_ASSEMBLING]) |
     (_WAITING & Q(payment_status="paid")), Order.STATUS_PAID),
    ("shipped", "Відправлені", Q(status__in=[Order.STATUS_SHIPPED, Order.STATUS_DELIVERED]), Order.STATUS_SHIPPED),
    ("completed", "Завершені", Q(status=Order.STATUS_COMPLETED), Order.STATUS_COMPLETED),
    ("cancelled", "Скасовані", Q(status__in=[Order.STATUS_CANCELLED, Order.STATUS_RETURNED]),
     Order.STATUS_CANCELLED),
]


def _order_tabs(orders) -> list[dict]:
    counts = orders.aggregate(**{key or "all": Count("id", filter=cond) for key, _, cond, _ in ORDER_TABS})
    return [{"key": key, "label": label, "status": status, "n": counts[key or "all"]}
            for key, label, _, status in ORDER_TABS]


@staff_required
@require_POST
def order_code(request):
    """The buyer has written and gave the number of the order: accept it, if it is new, and open it."""
    number = Order.clean_number(request.POST.get("code", ""))
    order = Order.objects.filter(number__iexact=number).first() if number else None
    if order is None:
        return redirect(f"{reverse('panel:orders')}?{urlencode({'code': number[:20]})}")
    try:
        if accept_order(order, by=request.user):
            messages.success(request, f"Замовлення №{order.number} прийнято, товари відкладено")
        elif order.status == Order.STATUS_CANCELLED:
            messages.warning(request, f"Замовлення №{order.number} скасоване. Щоб прийняти його знову, поставте "
                                      "внизу сторінки статус «Очікує оплату»")
    except ActionError:
        messages.error(request, f"Замовлення №{order.number} не прийнято: на складі не вистачає товарів")
    return redirect("panel:order_detail", pk=order.pk)


@staff_required
def order_list(request):
    raw = request.GET.get("q", "").strip()
    number = Order.clean_number(raw)
    # «#482910» (or the number as it was sent in Telegram) opens that order straight away
    if number:
        exact = Order.objects.filter(number__iexact=number).first()
        if exact:
            return redirect("panel:order_detail", pk=exact.pk)
    code = Order.clean_number(request.GET.get("code", ""))  # typed into the field for the code, but not found
    tab = request.GET.get("tab", "")
    tabs = {key: cond for key, _, cond, _ in ORDER_TABS}
    if tab not in tabs:
        tab = ""
    base = Order.objects.all()
    date_from, date_to = request.GET.get("from", ""), request.GET.get("to", "")
    if date_from:
        base = base.filter(created_at__date__gte=date_from)
    if date_to:
        base = base.filter(created_at__date__lte=date_to)
    if raw:
        digits = "".join(ch for ch in raw if ch.isdigit())
        found = (Q(number__icontains=number or raw) | Q(email__icontains=raw) | Q(last_name__icontains=raw) |
                 Q(first_name__icontains=raw) | Q(tracking_number__icontains=raw))
        if len(digits) >= 5:
            found |= Q(phone__icontains=digits[-9:])
        base = base.filter(found)
    qs = base.filter(tabs[tab]).annotate(n_items=Sum("items__quantity")).order_by("-created_at")
    page = _page(request, qs, 40)
    return render(request, "panel/orders.html", {
        "page": page, "q": raw, "tab": tab, "date_from": date_from, "date_to": date_to, "section": "orders",
        "tabs": _order_tabs(base), "place": OrderSettings.get(), "code": code,
        "code_deleted": bool(code) and OrderNumber.objects.filter(number__iexact=code).exists(),
    })


@staff_required
@require_POST
def order_delete(request, pk):
    """Remove an unpaid order and come back to the list as it was: its tab, search and page."""
    try:
        order = Order.objects.get(pk=pk)
        had_goods = delete_order(order, by=request.user)
    except Order.DoesNotExist:  # pressed twice, or another administrator was faster
        messages.info(request, "Це замовлення вже видалено")
    except ActionError as exc:
        messages.error(request, str(exc))
    else:
        messages.success(request, f"Замовлення №{order.number} видалено" +
                         (", товари повернуто на склад" if had_goods else ""))
    filters = QueryDict(request.POST.get("filters", ""), mutable=True)
    filters.pop("code", None)  # a number that was not found: the message about it is not needed any more
    return redirect(reverse("panel:orders") + (f"?{filters.urlencode()}" if filters else ""))


@staff_required
def order_detail(request, pk):
    order = get_object_or_404(Order.objects.prefetch_related("items__product__inventory", "items__product__images",
                                                             "events__created_by", "payments"), pk=pk)
    status_form = pf.OrderStatusForm(initial={"status": order.status})
    people = {p["pk"]: p for p in owner_people()}
    owner_totals = [{"person": people.get(key), "owner_id": key, **data} for key, data in split_order(order).items()]
    meta_form = pf.OrderMetaForm(instance=order)
    if request.method == "POST":
        if request.POST.get("form") == "action":
            action = request.POST.get("action", "")
            try:
                apply_action(order, action, by=request.user)
            except ActionError as exc:
                messages.error(request, str(exc))
            else:
                done = {"accept": "Замовлення прийнято, товари відкладено",
                        "pay": "Оплату підтверджено, замовлення оплачене", "assemble": "Замовлення збирається",
                        "ship": "Позначено як відправлене", "complete": "Замовлення завершене",
                        "cancel": "Замовлення скасоване" + (", товари повернуто на склад" if order.is_accepted else "")}
                messages.success(request, done.get(action, "Готово"))
            return redirect("panel:order_detail", pk=order.pk)
        if request.POST.get("form") == "status":
            status_form = pf.OrderStatusForm(request.POST)
            if status_form.is_valid():
                try:
                    change_status(order, status_form.cleaned_data["status"], note=status_form.cleaned_data["note"],
                                  by=request.user, notify=status_form.cleaned_data["notify"])
                except ActionError as exc:
                    messages.error(request, f"Статус не змінено. {exc}")
                else:
                    messages.success(request, "Статус оновлено")
                return redirect("panel:order_detail", pk=order.pk)
        else:
            meta_form = pf.OrderMetaForm(request.POST, instance=order)
            if meta_form.is_valid():
                had_ttn = bool(Order.objects.filter(pk=order.pk).values_list("tracking_number", flat=True)[0])
                order = meta_form.save(commit=False)
                order.recalc()
                order.save()
                messages.success(request, "Збережено")
                if order.tracking_number and not had_ttn and order.status in Order.OPEN_STATUSES:
                    try:
                        change_status(order, Order.STATUS_SHIPPED, note=f"ТТН {order.tracking_number}",
                                      by=request.user)
                    except ActionError as exc:
                        messages.error(request, f"Статус не змінено. {exc}")
                return redirect("panel:order_detail", pk=order.pk)
    missing = missing_goods(order) if order.status == Order.STATUS_NEW else []
    return render(request, "panel/order_detail.html", {
        "order": order, "status_form": status_form, "meta_form": meta_form, "section": "orders",
        "owner_totals": owner_totals, "missing": missing, "place": OrderSettings.get(),
        "actions": [(a, ACTIONS[a]) for a in allowed_actions(order) if not (a == "accept" and missing)],
    })


@staff_required
def order_settings(request):
    obj = OrderSettings.objects.filter(pk=1).first() or OrderSettings(pk=1)
    form = pf.OrderSettingsForm(request.POST or None, instance=obj)
    if request.method == "POST" and form.is_valid():
        form.save()
        messages.success(request, "Налаштування збережено")
        return redirect("panel:order_settings")
    return render(request, "panel/order_settings.html", {"form": form, "section": "orders", "place": obj})


@staff_required
def order_packing(request, pk):
    order = get_object_or_404(Order.objects.prefetch_related("items__product__inventory"), pk=pk)
    items = sorted(order.items.all(), key=lambda i: (
        (i.product.inventory.location if i.product_id and hasattr(i.product, "inventory") else "") or "ZZZ", i.sku))
    return render(request, "panel/order_packing.html", {"order": order, "items": items})


# ---------------------------------------------------------------------------
# Users
# ---------------------------------------------------------------------------
@staff_required
def user_list(request):
    User = get_user_model()
    qs = User.objects.annotate(
        n_orders=Count("orders", filter=Q(orders__status__in=Order.ACCEPTED_STATUSES)),
        spent=Sum("orders__total", filter=Q(orders__in=Order.objects.sales()))).order_by("-date_joined")
    q = request.GET.get("q", "").strip()
    if q:
        qs = qs.filter(Q(email__icontains=q) | Q(first_name__icontains=q) | Q(last_name__icontains=q) |
                       Q(phone__icontains=q))
    role = request.GET.get("role", "")
    if role == "staff":
        qs = qs.filter(is_staff=True)
    elif role == "blocked":
        qs = qs.filter(is_active=False)
    return render(request, "panel/users.html", {"page": _page(request, qs, 50), "q": q, "role": role,
                                                "section": "users",
                                                "owner_colors": {p["pk"]: p["color"] for p in owner_people()}})


@staff_required
def user_detail(request, pk):
    User = get_user_model()
    target = get_object_or_404(User, pk=pk)
    form = pf.UserAdminForm(request.POST or None, instance=target)
    if not request.user.is_superuser:
        form.fields["is_staff"].disabled = True
    if target.is_superuser and not request.user.is_superuser:
        for f in form.fields.values():
            f.disabled = True
    if request.method == "POST" and form.is_valid():
        if target == request.user and not form.cleaned_data["is_active"]:
            messages.error(request, "Не можна заблокувати власний акаунт")
        else:
            form.save()
            messages.success(request, "Користувача оновлено")
            return redirect("panel:user_detail", pk=target.pk)
    return render(request, "panel/user_detail.html", {"target": target, "form": form, "section": "users",
                                                      "orders": target.orders.all()[:20]})


# ---------------------------------------------------------------------------
# Reviews & stock notifications
# ---------------------------------------------------------------------------
@staff_required
def review_list(request):
    if request.method == "POST":
        review = get_object_or_404(Review, pk=request.POST.get("id"))
        messages.success(request, _review_action(review, request.POST))
        return redirect(request.get_full_path())
    # the ones that wait for a look at their photos come first
    qs = (Review.objects.select_related("product", "user").prefetch_related("photos")
          .annotate(to_check=Exists(reviews_to_check().filter(pk=OuterRef("pk")))).order_by("-to_check", "-created_at"))
    return render(request, "panel/reviews.html", {"page": _page(request, qs, 40), "section": "reviews"})


def _review_action(review, data) -> str:
    """Do what the pressed button says and return the message about it."""
    action = data.get("action")
    if action == "delete":
        review.delete()
        return "Відгук видалено"
    if action == "photos":
        review.photos.update(is_approved=True)
        return "Фото тепер видно на сайті"
    if action == "photo_delete":
        get_object_or_404(review.photos, pk=data.get("photo")).delete()
        return "Фото видалено"
    review.is_published = action == "publish"
    review.save(update_fields=["is_published"])
    if review.product_id:
        review.product.refresh_rating()
    return "Відгук видно на сайті" if review.is_published else "Відгук приховано"


@staff_required
def notification_list(request):
    if request.method == "POST":
        pid = request.POST.get("product")
        sent = notify_back_in_stock(int(pid)) if pid and pid.isdigit() else 0
        messages.success(request, f"Надіслано листів: {sent}")
        return redirect("panel:notifications")
    rows = (StockNotification.objects.filter(notified_at__isnull=True)
            .annotate(on_site=ExpressionWrapper(Product.on_site_q("product__"), BooleanField()))
            .values("product_id", "product__title", "product__sku", "product__inventory__quantity", "on_site")
            .annotate(n=Count("id")).order_by("-n"))
    return render(request, "panel/notifications.html", {"rows": rows, "section": "notifications",
                                                        "sent": StockNotification.objects.filter(
                                                            notified_at__isnull=False).count()})


# ---------------------------------------------------------------------------
# Import / export
# ---------------------------------------------------------------------------
@staff_required
def import_view(request):
    form = pf.ImportForm(request.POST or None, request.FILES or None)
    report = None
    if request.method == "POST" and form.is_valid():
        dry_run = request.POST.get("mode") != "apply"
        try:
            rows = read_table(form.cleaned_data["file"])
            if not rows:
                raise ImportFileError("У файлі немає рядків з даними")
            report = run_import(rows, form.cleaned_data["kind"], dry_run=dry_run, user=request.user,
                                allow_new_catalog=form.cleaned_data["allow_new_catalog"])
            if not dry_run:
                messages.success(request, f"Імпорт завершено: створено {report.created}, оновлено {report.updated}, "
                                          f"помилок {report.errors}")
        except ImportFileError as exc:
            messages.error(request, str(exc))
    return render(request, "panel/import.html", {"form": form, "report": report, "templates": TEMPLATES,
                                                 "section": "import"})


@staff_required
def import_template(request, kind):
    if kind not in TEMPLATES:
        raise Http404
    resp = HttpResponse(template_xlsx(kind),
                        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    resp["Content-Disposition"] = f'attachment; filename="brickhub-import-{kind}.xlsx"'
    return resp


class _Echo:
    def write(self, value):
        return value


@staff_required
def export_products(request):
    qs = Product.objects.all().order_by("kind", "sku")
    kind = request.GET.get("kind")
    if kind:
        qs = qs.filter(kind=kind)
    writer = csv.writer(_Echo())
    stream = (writer.writerow(row) for row in export_rows(qs))
    resp = StreamingHttpResponse(_with_bom(stream), content_type="text/csv; charset=utf-8")
    resp["Content-Disposition"] = f'attachment; filename="brickhub-products-{timezone.localdate()}.csv"'
    return resp


@staff_required
def export_products_xlsx(request):
    from .excel_export import products_workbook

    qs = Product.objects.all()
    kind = request.GET.get("kind")
    if kind:
        qs = qs.filter(kind=kind)
    resp = HttpResponse(products_workbook(qs),
                        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    resp["Content-Disposition"] = f'attachment; filename="brickhub-tovary-{timezone.localdate()}.xlsx"'
    return resp


def _with_bom(stream):
    yield "\ufeff"
    yield from stream


# ---------------------------------------------------------------------------
# Generic CRUD for reference data
# ---------------------------------------------------------------------------

CRUD = {
    "colors": {"model": Color, "form": pf.ColorForm, "title": "Кольори", "one": "колір",
               "columns": [("swatch", "Колір"), ("name", "Офіційна назва"), ("name_uk", "Українською"),
                           ("bricklink_id", "BrickLink"), ("rebrickable_id", "Rebrickable"), ("rgb", "HEX"),
                           ("is_active", "У фільтрах")],
               "search": ["name", "name_uk"], "order": ("sort_order", "name")},
    "categories": {"model": Category, "form": pf.CategoryForm, "title": "Категорії", "one": "категорію",
                   "columns": [("name", "Назва"), ("parent", "Батьківська"), ("kind", "Тип"), ("slug", "Адреса"),
                               ("sort_order", "Порядок"), ("is_active", "Активна")],
                   "search": ["name", "slug"], "order": ("parent__sort_order", "sort_order")},
    "themes": {"model": Theme, "form": pf.ThemeForm, "title": "Серії LEGO", "one": "серію",
               "columns": [("display_name", "Назва"), ("logo", "Логотип"), ("parent", "Батьківська"),
                           ("is_primary", "У меню наборів"),
                           ("show_in_minifigs", "У меню фігурок"), ("sort_order", "Порядок")],
               "search": ["name", "title"], "order": ("-is_primary", "-show_in_minifigs", "sort_order", "name")},
    "parts": {"model": Part, "form": pf.PartForm, "title": "Каталог деталей", "one": "деталь",
              "columns": [("design_id", "Design ID"), ("name", "Офіційна назва"), ("name_uk", "Українською"),
                          ("category", "Категорія")],
              "search": ["design_id", "name", "name_uk"], "order": ("design_id",)},
    "elements": {"model": Element, "form": pf.ElementForm, "title": "Element ID", "one": "елемент",
                 "columns": [("element_id", "Element ID"), ("part", "Деталь"), ("color", "Колір")],
                 "search": ["element_id", "part__design_id"], "order": ("element_id",)},
    "sets": {"model": LegoSet, "form": pf.LegoSetForm, "title": "Каталог наборів", "one": "набір",
             "columns": [("number", "Номер"), ("name", "Назва"), ("theme", "Серія"), ("year", "Рік"),
                         ("pieces", "Деталей"), ("age_min", "Вік")],
             "search": ["number", "name"], "order": ("-year", "number")},
    "minifigs": {"model": Minifigure, "form": pf.MinifigureForm, "title": "Каталог мініфігурок", "one": "мініфігурку",
                 "columns": [("fig_number", "Номер"), ("bricklink_id", "BrickLink"), ("name", "Назва"),
                             ("theme", "Серія"), ("year", "Рік")],
                 "search": ["fig_number", "bricklink_id", "name"], "order": ("fig_number",)},
    "promo": {"model": PromoCode, "form": pf.PromoCodeForm, "title": "Промокоди та знижки", "one": "промокод",
              "columns": [("code", "Код"), ("label", "Знижка"), ("scope", "Діє на"), ("used_count", "Використано"),
                          ("max_uses", "Ліміт"), ("valid_to", "Діє до"), ("is_active", "Активний")],
              "search": ["code", "description"], "order": ("-created_at",)},
}


def _cfg(key):
    cfg = CRUD.get(key)
    if not cfg:
        raise Http404
    return cfg


@staff_required
def crud_list(request, key):
    cfg = _cfg(key)
    qs = cfg["model"].objects.all().order_by(*cfg["order"])
    q = request.GET.get("q", "").strip()
    if q:
        cond = Q()
        for f in cfg["search"]:
            cond |= Q(**{f"{f}__icontains": q})
        qs = qs.filter(cond)
    page = _page(request, qs, 60)
    rows = []
    for obj in page.object_list:
        cells = []
        for attr, _label in cfg["columns"]:
            if attr == "swatch":
                cells.append({"swatch": obj.hex, "trans": obj.is_transparent})
                continue
            if attr == "logo":
                cells.append({"logo": obj.logo.url if obj.logo else "", "is_logo": True})
                continue
            value = getattr(obj, attr, "")
            display = getattr(obj, f"get_{attr}_display", None)
            if callable(display):
                value = display()
            cells.append({"value": value})
        rows.append({"obj": obj, "cells": cells})
    return render(request, "panel/crud_list.html", {"cfg": cfg, "key": key, "rows": rows, "page": page, "q": q,
                                                    "section": key})


@staff_required
def crud_edit(request, key, pk=None):
    cfg = _cfg(key)
    obj = get_object_or_404(cfg["model"], pk=pk) if pk else None
    form = cfg["form"](request.POST or None, request.FILES or None, instance=obj)
    if request.method == "POST" and form.is_valid():
        obj = form.save()
        messages.success(request, "Збережено")
        return redirect("panel:crud_list", key=key)
    return render(request, "panel/crud_form.html", {"cfg": cfg, "key": key, "form": form, "obj": obj,
                                                    "section": key})


@staff_required
@require_POST
def crud_delete(request, key, pk):
    cfg = _cfg(key)
    obj = get_object_or_404(cfg["model"], pk=pk)
    try:
        obj.delete()
        messages.success(request, "Видалено")
    except Exception:
        messages.error(request, "Неможливо видалити: запис використовується товарами або замовленнями.")
    return redirect("panel:crud_list", key=key)
