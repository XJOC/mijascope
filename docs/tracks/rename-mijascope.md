# توحيد الاسم: المستودع والروابط

قرر المالك في ١ يناير ٢٠٢٧ توحيد الاسم العالمي على MijaScope (القرار في `PROJECT_PLAN.md`). هذا المسار للمستودع والروابط. الأمر والصورة والشاشات في المسار `rename-command`.

الفرع `track/rename-mijascope` في `target/rename-mijascope`. لا يعدّل Rust.

## الملفات

- `.github/workflows/site.yml`: شرط نشر الموقع.
- `README.md` و`README.ar.md` و`SECURITY.md` و`site/index.html` و`scripts/site-article.mjs`: الروابط.
- `docs/*.md` و`docs/deploy/install.md` و`docs/releases/history.md` و`scripts/release-history.mjs` و`scripts/upgrade-linux.sh`: الروابط.
- `PROJECT_PLAN.md` وهذا الملف و`docs/reports/rename-mijascope.md`.

لا تتغير ملاحظات الإصدارات السابقة ولا تقارير المسارات ولا ملفات القياس.

## الترتيب

1. ينجح `check.yml` على الفرع.
2. يُغيَّر اسم المستودع.
3. يُدمج الفرع ويُدفع `main` مباشرة بعده، لأن شرط النشر القديم لا يطابق الاسم الجديد.
4. يُتحقق من الروابط القديمة والجديدة ومن نشر الموقع.
