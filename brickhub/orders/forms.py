from django import forms

from core.utils import normalize_phone

from .models import Order, OrderSettings


class CheckoutForm(forms.Form):
    first_name = forms.CharField(label="Ім'я", max_length=80,
                                 widget=forms.TextInput(attrs={"autocomplete": "given-name"}))
    last_name = forms.CharField(label="Прізвище", max_length=80,
                                widget=forms.TextInput(attrs={"autocomplete": "family-name"}))
    phone = forms.CharField(label="Телефон", max_length=20, widget=forms.TextInput(
        attrs={"autocomplete": "tel", "type": "tel", "inputmode": "tel", "placeholder": "+380 __ ___ __ __"}))
    email = forms.EmailField(label="Електронна пошта", required=False, widget=forms.EmailInput(
        attrs={"autocomplete": "email", "autocapitalize": "none", "placeholder": "Необов'язково"}),
        help_text="Надішлемо підтвердження й номер ТТН, якщо вкажете")
    delivery_method = forms.ChoiceField(label="Спосіб доставки", choices=Order.DELIVERY_METHODS,
                                        initial=Order.DELIVERY_NP_WAREHOUSE, widget=forms.RadioSelect)
    city = forms.CharField(label="Місто / населений пункт", max_length=160, required=False, widget=forms.TextInput(
        attrs={"autocomplete": "address-level2", "placeholder": "Почніть вводити назву"}))
    city_ref = forms.CharField(required=False, widget=forms.HiddenInput)
    np_warehouse = forms.CharField(label="Відділення або поштомат", max_length=255, required=False,
                                   widget=forms.TextInput(attrs={"placeholder": "Напр. Відділення №1 або номер"}))
    np_warehouse_ref = forms.CharField(required=False, widget=forms.HiddenInput)
    address = forms.CharField(label="Адреса (вулиця, будинок, квартира)", max_length=255, required=False,
                              widget=forms.TextInput(attrs={"autocomplete": "street-address"}))
    postal_code = forms.CharField(label="Індекс відділення Укрпошти", max_length=10, required=False,
                                  widget=forms.TextInput(attrs={"inputmode": "numeric", "autocomplete": "postal-code",
                                                                "pattern": "[0-9]{5}", "placeholder": "5 цифр"}))
    comment = forms.CharField(label="Коментар до замовлення", required=False, max_length=2000,
                              widget=forms.Textarea(attrs={"rows": 3, "placeholder": "Побажання щодо доставки тощо"}))
    create_account = forms.BooleanField(label="Створити акаунт для відстеження замовлень", required=False)
    password = forms.CharField(label="Пароль для акаунта", required=False, min_length=8,
                               widget=forms.PasswordInput(attrs={"autocomplete": "new-password"}))
    agree = forms.BooleanField(label="Погоджуюся з умовами використання та політикою конфіденційності",
                               error_messages={"required": "Потрібна ваша згода"})
    # one form, one order: sent again (a double press, «back» and resend) it opens the order already made
    checkout_token = forms.CharField(required=False, max_length=40, widget=forms.HiddenInput)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.place = OrderSettings.get()
        if not self.place.pickup_enabled:
            self.fields["delivery_method"].choices = [
                c for c in Order.DELIVERY_METHODS if c[0] != Order.DELIVERY_PICKUP]

    def clean_phone(self):
        phone = normalize_phone(self.cleaned_data["phone"])
        if not phone:
            raise forms.ValidationError("Вкажіть український номер, напр. +380 67 123 45 67")
        return phone

    def clean_email(self):
        return (self.cleaned_data.get("email") or "").strip().lower()

    def clean_checkout_token(self):
        token = (self.cleaned_data.get("checkout_token") or "").strip()
        return token if token.isalnum() and 16 <= len(token) <= 40 else ""

    def clean(self):
        data = super().clean()
        method = data.get("delivery_method")
        if method and method != Order.DELIVERY_PICKUP and not (data.get("city") or "").strip():
            self.add_error("city", "Вкажіть місто або населений пункт")
        if method in (Order.DELIVERY_NP_WAREHOUSE, Order.DELIVERY_NP_POSTOMAT) and not data.get("np_warehouse"):
            self.add_error("np_warehouse", "Вкажіть відділення або поштомат Нової пошти")
        if method == Order.DELIVERY_NP_COURIER and not data.get("address"):
            self.add_error("address", "Вкажіть адресу доставки")
        if method == Order.DELIVERY_UKRPOSHTA:
            code = (data.get("postal_code") or "").strip()
            if not (code.isdigit() and len(code) == 5):
                self.add_error("postal_code", "Індекс відділення складається з 5 цифр")
        if data.get("create_account"):
            if not data.get("email"):
                self.add_error("email", "Для акаунта потрібна електронна пошта")
            if not data.get("password"):
                self.add_error("password", "Вкажіть пароль (мінімум 8 символів)")
        return data


class TrackForm(forms.Form):
    number = forms.CharField(label="Номер замовлення", max_length=20,
                             widget=forms.TextInput(attrs={"placeholder": "Напр. 482910", "inputmode": "numeric"}))
    contact = forms.CharField(label="Телефон або e-mail із замовлення", max_length=120)
