# توحيد الاسم: الأمر والصورة والشاشات

القرار في `PROJECT_PLAN.md` (١ يناير ٢٠٢٧). الفرع `track/rename-command` في `target/rename-command`، مبني على `track/rename-mijascope`. البناء والفحص على أجهزة GitHub وحدها، لأن قرص الجهاز ممتلئ.

## الملفات

- `crates/bi-server/Cargo.toml` و`src/{cli,import_metabase,key_file,main}.rs` واختبارات `tests/` التي تشغّل الأمر.
- `tools/metabase-import/src/{lib,main,store}.rs` و`src/plan/{folder,questions}.rs`: رسائل يقرؤها المستخدم.
- `Dockerfile` و`.github/workflows/release.yml` و`deploy/mijhar.service` و`justfile`.
- `scripts/release-history.mjs` و`scripts/release-xz.mjs` و`scripts/mem-check.sh`.
- `frontend/src/i18n/*.json` ما عدا العربية، و`frontend/src/features/export/pdf/render.ts`.
- `frontend/src/features/workspace/{TopBar,TopBar.test,BrandMark}.tsx` و`frontend/src/features/admin/identity/StepColumn.tsx` و`DESIGN.md`: موضع الاسم الأطول على الجوال، بعد ملاحظة مراجع التصميم.
- هذا الملف و`docs/reports/rename-command.md`.

## ما يبقى بالاسم الأول، ولماذا

- الأمر `mijhar`: رابط إلى `mijascope` في الصورة وفي ملف التنزيل.
- الصورة `ghcr.io/xjoc/mijhar`: تُنشر مع الجديدة، لأن TrueNAS و1Panel وfnOS وArcane تسحب منها.
- `/var/lib/mijhar` و`mijhar.db` والـcookies ومفاتيح الاشتقاق و`MIJHAR_MCP_CONFIG` وأسماء أدوات المساعد ووحدة systemd: تغييرها يقطع التثبيتات القائمة.

## مع الإصدار الذي يحمل هذا

1. تصير الحزمة `ghcr.io/xjoc/mijascope` عامة بعد أول نشر إن أنشأها GitHub خاصة.
2. تُجرّب الصورتان بعدها من حساب غير مسجل.
3. تنتقل أوامر التثبيت في `README.md` و`README.ar.md` و`docs/deploy/` وصفحات البرامج والموقع إلى الاسم الجديد. لا تُنقل قبل ذلك، لأن v2.20.2 لا يعرفه.
