# المسار dolt-guide: صفحة عن لوحات من تاريخ قاعدة Dolt

عرض فريق DoltHub أن يكتب تدوينة عنا ([طلب السحب 310](https://github.com/dolthub/docs-2/pull/310))، فيحتاج القارئ إلى صفحة يصل إليها: ماذا يحصل عليه، وكيف يربط Dolt، والاستعلامات الأربعة، وما لا يعمل بعد، وكيف يعيد المثال.

## الملفات

- `docs/dolt.md` و`docs/dolt.ar.md` و`docs/assets/dolt{,-phone}-{light,dark}.png`.
- `site/dolt.html`، و`site/previews/dolt{,-ar}.png`، و`site/site.css`، و`site/sitemap.xml`.
- `scripts/site-article.mjs` (مقال بلا جدول وبصورة واحدة)، و`scripts/package-site.sh`، و`.github/workflows/site.yml`.
- `README.md` و`README.ar.md`: رابط واحد في صف «دعم قواعد البيانات».
- `docs/launch-plan.md`: الصفحة في صف DoltHub، وحال الطلبات عند المشاريع الأخرى.

## الفحص

- فرع `qa/dolt-guide`: أوامر الصفحة واستعلاماتها على الشاشات الحقيقية بالعربية والإنجليزية، مع Dolt 2.9.1 وحساب قراءة فقط، وتغليف الموقع.
- `check.yml` على `track/dolt-guide`.
