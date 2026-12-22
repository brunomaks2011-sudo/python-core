from django.db import migrations


def accept_orders_that_took_goods(apps, schema_editor):
    """«Нове» now means that nobody has written about the order yet and it holds no goods.

    Earlier orders took their goods at checkout whatever their status, so the ones still «Нове» become
    «Очікує оплату»: cancelling them gives the goods back, as before."""
    Order = apps.get_model("orders", "Order")
    InventoryMovement = apps.get_model("catalog", "InventoryMovement")
    took_goods = InventoryMovement.objects.filter(order__isnull=False, reason="order").values("order_id")
    Order.objects.filter(status="new", pk__in=took_goods).update(status="awaiting_payment")


class Migration(migrations.Migration):

    dependencies = [
        ("catalog", "0002_initial"),
        ("orders", "0003_telegram_orders"),
    ]

    operations = [
        migrations.RunPython(accept_orders_that_took_goods, migrations.RunPython.noop),
        # Nothing reads «viewed_at» any more. The column itself stays (it is nullable), so the site keeps working
        # while it still runs the previous code: between this migration and the restart after an update.
        migrations.SeparateDatabaseAndState(
            state_operations=[migrations.RemoveField(model_name="order", name="viewed_at")],
        ),
    ]
