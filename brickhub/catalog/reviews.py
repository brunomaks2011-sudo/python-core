"""Buyers' reviews: what a page shows, who sees which photos, how a review with its photos is saved."""
from __future__ import annotations

from django.db import transaction
from django.db.models import Avg, Count, Prefetch, Q
from django.urls import reverse

from .forms import ReviewForm
from .models import Product, Review, ReviewPhoto

DECK_SIZE = 20  # reviews in the block on the home page; the rest are one link away


def visible_photos(user):
    """Photos an administrator has let through. The author also sees the ones that still wait: they did arrive."""
    shown = Q(is_approved=True)
    if user.is_authenticated:
        shown |= Q(review__user=user)
    return ReviewPhoto.objects.filter(shown)


def published_reviews(user):
    return Review.objects.filter(is_published=True).select_related("user").prefetch_related(
        Prefetch("photos", queryset=visible_photos(user)))


def shown_reviews(user):
    """Published reviews of the shop itself and of the listings buyers can open, newest first."""
    return published_reviews(user).filter(Q(product__isnull=True) | Product.on_site_q("product__"))


def reviews_to_check():
    """Reviews on the site with photos no administrator has looked at yet."""
    return Review.objects.filter(is_published=True, photos__is_approved=False).distinct()


def with_products(reviews) -> list[Review]:
    """The same reviews with everything a link to their listing needs (its name and picture)."""
    reviews = list(reviews)
    found = {p.pk: p for p in Product.objects.filter(pk__in={r.product_id for r in reviews if r.product_id})
             .with_related()}
    for r in reviews:
        if r.product_id in found:
            r.product = found[r.product_id]
    return reviews


def reviews_block(request, product=None) -> dict:
    """Everything ``catalog/_reviews.html`` shows: reviews of ``product``, or the newest ones of the whole shop."""
    if product is not None:
        items = list(published_reviews(request.user).filter(product=product))
        total, average = product.reviews_count, product.rating_avg
    else:
        items = with_products(shown_reviews(request.user)[:DECK_SIZE])
        total, average = rating_summary(shown_reviews(request.user))
    return {"items": items, "total": total, "average": average, "product": product, **own_review(request, product)}


def rating_summary(reviews) -> tuple[int, float]:
    """How many reviews there are and their average rating."""
    summary = reviews.order_by().aggregate(n=Count("id"), avg=Avg("rating"))
    return summary["n"], summary["avg"] or 0


def own_review(request, product=None) -> dict:
    """The visitor's review of ``product`` (of the shop, when there is none) and where the form sends a new one."""
    mine = None
    if request.user.is_authenticated:
        mine = Review.objects.filter(user=request.user, product=product).prefetch_related("photos").first()
    return {
        "mine": mine,
        "action": reverse("catalog:review_create", args=[product.pk]) if product
        else reverse("catalog:shop_review_create"),
    }


@transaction.atomic
def save_review(form: ReviewForm, user, product=None) -> Review:
    """Save a valid form as ``user``'s review. An administrator's own photos need no check."""
    review = form.save(commit=False)
    review.user, review.product = user, product
    review.save()
    form.cleaned_data["remove_photos"].delete()
    for image, thumbnail in form.new_photos:
        photo = ReviewPhoto(review=review, is_approved=user.is_staff)
        photo.image.save("photo.webp", image, save=False)
        photo.thumbnail.save("photo.webp", thumbnail, save=False)
        photo.save()
    if product is not None:
        product.refresh_rating()
    return review
