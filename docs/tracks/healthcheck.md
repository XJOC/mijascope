# أمر `mijhar healthcheck`

الفرع `track/healthcheck`. طلبه مراجع TrueNAS في [طلب إضافة مِجهَر](https://github.com/truenas/apps/pull/7181#issuecomment-8185826406) يوم 29 ديسمبر 2026: صورتنا بلا `curl`، فلا تستطيع المنصة أن تفحص سلامة التطبيق من داخل الحاوية.

## المطلوب

`mijhar healthcheck` يسأل `/api/v1/health` على العنوان في `BIND_ADDR`، ويخرج برمز 0 إن أجاب الخادم بـ200، وبغيره إن لم يجب.

## المبادئ

- **DRY:** يقرأ العنوان من إعدادات الخادم نفسها.
- **KISS:** اتصال TCP واحد من المكتبة القياسية، بلا مكتبة HTTP.
- **YAGNI:** بلا خيارات، ولا `HEALTHCHECK` في صورة Docker حتى يُطلب.
- **SSOT:** حال الخادم من مسار `/api/v1/health` الموجود وحده.
- **الأداء:** لا يفتح قاعدة، وحد الانتظار 3 ثوانٍ لكل خطوة.

## الملفات

`crates/bi-server/src/health.rs` الجديد و`cli.rs` و`main.rs`، و`crates/bi-server/tests/healthcheck.rs`، وسطر الأوامر في `PROJECT_PLAN.md`، و`docs/deploy/install.md` و`docs/progress.md`، وهذا الملف و`docs/reports/healthcheck.md`.
