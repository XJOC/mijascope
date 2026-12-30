# المسار new-line: عبارة يفهمها من لم يجرّب Metabase

ملاحظة المالك في ٣٠ ديسمبر: «18 ميجا» لا تعني شيئًا لمن لم يستعمل أداة مثل Metabase، والعبارة يجب أن تقول ما يكسبه القارئ، وأننا أسرع وأفضل. العبارة الجديدة: «أرقام شركتك بلا انتظار»، وبالإنجليزية "Your company’s numbers, without the wait."

## الملفات

- `site/index.html` و`site/metabase.html` و`site/site.css`: العنوان وما تحته، وبيانات المشاركة، وصورة المنتج قبل المقارنة.
- `site/previews/card{,-ar}.png`: صورتا المشاركة.
- `README.md` و`README.ar.md`: أول سطرين وجملة المقارنة.
- `docs/metabase-comparison{,.ar}.md` و`docs/metabase-comparison.csv` و`docs/dashboard-open.csv`: سعر الخادم الصغير، وزمن فتح اللوحة.
- `docs/dashboard-tools-compared{,.ar}.md`: ذاكرة Grafana بإضافة واحدة، والإحالة إلى زمن فتح اللوحة.
- `scripts/compare-dashboard*.mjs` و`.github/workflows/compare-dashboard.yml`: سكربت القياس من فرع `qa/dashboard-open`.
- `docs/launch-plan.md`، و`docs/reports/new-line.md`، وهذا الملف.

## الفحص

- مراجع تصميم مستقل للصفحة الرئيسية وصورتي المشاركة، بالشروط المكتوبة في القسم ج.
- `check.yml` على `track/new-line`، وتغليف الموقع.
