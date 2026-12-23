from django.db import migrations


def set_admin_telegram(apps, schema_editor):
    """The account buyers write to after they get the order number, as the shop owner named it. It is a setting like
    before: the panel («Замовлення» → «Telegram і самовивіз») changes it."""
    OrderSettings = apps.get_model("orders", "OrderSettings")
    OrderSettings.objects.update_or_create(pk=1, defaults={"telegram_username": "bananaksksks"})


class Migration(migrations.Migration):

    dependencies = [
        ("orders", "0004_new_orders_hold_no_goods"),
    ]

    operations = [
        migrations.RunPython(set_admin_telegram, migrations.RunPython.noop),
    ]
