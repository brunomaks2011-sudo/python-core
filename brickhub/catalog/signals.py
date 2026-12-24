from functools import partial

from django.conf import settings
from django.core.cache import cache
from django.db import transaction
from django.db.models.signals import post_delete, post_save, pre_delete
from django.dispatch import receiver

from .models import Category, Color, Product, Review, ReviewPhoto, Theme


@receiver([post_save, post_delete], sender=Category)
@receiver([post_save, post_delete], sender=Theme)
def reset_nav(sender, **kwargs):
    cache.delete("nav:v1")


@receiver([post_save, post_delete], sender=Color)
def reset_colors(sender, **kwargs):
    cache.delete("search:colors")


@receiver(pre_delete, sender=settings.AUTH_USER_MODEL)
def hidden_seller_deleted(sender, instance, **kwargs):
    """Listings outlive their seller's account; those of a seller who is switched off must not turn up on the site."""
    if not instance.goods_on_site:
        Product.objects.filter(owner=instance).update(is_active=False)


@receiver(post_delete, sender=Review)
def review_deleted(sender, instance, **kwargs):
    product = Product.objects.filter(pk=instance.product_id).first()
    if product:
        product.refresh_rating()


@receiver(post_delete, sender=ReviewPhoto)
def review_photo_deleted(sender, instance, **kwargs):
    """The files go with the photo, whatever took it away: its author, the panel, a deleted review, listing or account."""
    for field in (instance.image, instance.thumbnail):
        if field:
            transaction.on_commit(partial(field.storage.delete, field.name))
