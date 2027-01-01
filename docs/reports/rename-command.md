# تقرير توحيد الاسم: الأمر والصورة والشاشات

- `crates/bi-server/Cargo.toml`: اسم البرنامج `mijascope`.
- `crates/bi-server/src/{cli,import_metabase,key_file,main}.rs`: المساعدة والرسائل.
- `crates/bi-server/tests/*.rs`: تشغّل الأمر الجديد.
- `tools/metabase-import/src/`: الاسم في رسائل الخطأ والمساعدة.
- `Dockerfile`: الأمر الجديد نقطة الدخول، و`mijhar` رابط إليه. تُنسخ الأوامر مجلدًا حتى يبقى الرابط رابطًا ولا يتضاعف الحجم.
- `.github/workflows/release.yml`: التنزيل باسم `mijascope-*` وفيه الأمران، والصورة بالاسمين. تُنشر القديمة أولًا.
- `scripts/release-history.mjs` و`scripts/release-xz.mjs` و`scripts/mem-check.sh` و`justfile`: المسار الجديد.
- `deploy/mijhar.service`: الوصف.
- `frontend/src/i18n/`: الاسم في ١٣ لغة، مع تصحيح اللواحق التركية لتوافق لفظ الاسم.
- `frontend/src/features/export/pdf/render.ts`: اسم البرنامج المنشئ في ملف PDF.

## الفحوص

- على الجهاز: اختبارات سكربتات الإصدار، ونجحت الثمانية.
- على GitHub: `check.yml` على الفرع، وفيه الترقية من آخر إصدار منشور والرجوع إليه. يُدمج الفرع بعد نجاحه.
- لم يُجرَّب نشر الصورة بالاسمين ولا ملف التنزيل الجديد، لأنهما لا يعملان إلا مع وسم إصدار.
