from django import forms
from django.core.exceptions import ValidationError

from .images import review_photo, validate_image_file
from .models import Review, ReviewPhoto

MAX_REVIEW_PHOTOS = 5


class MultipleFileInput(forms.ClearableFileInput):
    allow_multiple_selected = True


class MultipleImageField(forms.FileField):
    # listing the formats makes iPhones send JPEG instead of HEIC
    widget = MultipleFileInput(attrs={"accept": "image/jpeg,image/png,image/webp,image/gif"})

    def clean(self, data, initial=None):
        files = data if isinstance(data, (list, tuple)) else ([data] if data else [])
        cleaned = []
        for f in files[:12]:
            validate_image_file(f)
            cleaned.append(f)
        return cleaned


class ReviewForm(forms.ModelForm):
    rating = forms.TypedChoiceField(label="Оцінка", coerce=int, choices=[(i, str(i)) for i in range(5, 0, -1)],
                                    widget=forms.RadioSelect, error_messages={"required": "Поставте оцінку."})
    photos = MultipleImageField(label="Фото", required=False)
    remove_photos = forms.ModelMultipleChoiceField(queryset=ReviewPhoto.objects.none(), required=False)

    class Meta:
        model = Review
        fields = ["rating", "title", "text"]
        widgets = {
            "title": forms.TextInput(attrs={"maxlength": 120, "placeholder": "Коротко про головне"}),
            "text": forms.Textarea(attrs={"rows": 4, "maxlength": 3000,
                                          "placeholder": "Що сподобалось, що ні, кому радите"}),
        }
        error_messages = {"text": {"required": "Напишіть хоча б кілька слів."}}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.new_photos = []
        if self.instance.pk:
            self.fields["remove_photos"].queryset = self.instance.photos.all()

    def clean(self):
        data = super().clean()
        files = data.get("photos") or []
        kept = self.fields["remove_photos"].queryset.count() - len(data.get("remove_photos") or [])
        if kept + len(files) > MAX_REVIEW_PHOTOS:
            self.add_error("photos", f"До одного відгуку можна додати не більше {MAX_REVIEW_PHOTOS} фото.")
        elif not self.errors:  # opening photos is the slow part: only once the rest is in order
            try:
                self.new_photos = [review_photo(f) for f in files]
            except ValidationError as e:
                self.add_error("photos", e)
        return data
