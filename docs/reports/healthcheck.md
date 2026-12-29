# أمر `mijhar healthcheck`

صار في الملف التنفيذي أمر يفحص به من يشغّل الحاوية سلامة التطبيق من داخلها. طلبه مراجع TrueNAS في [طلب إضافة مِجهَر](https://github.com/truenas/apps/pull/7181#issuecomment-8185826406)، لأن صورتنا بلا `curl`. يخرج في الإصدار الذي يلي 2.20.2.

## ما يفعله

يسأل `/api/v1/health` على العنوان في `BIND_ADDR`، وينتهي برمز 0 إن أجاب الخادم بـ200. فإن لم يجب، أو أجاب بغير ذلك، انتهى بغير الصفر وكتب السبب. إن كان الخادم يستمع على كل الواجهات (`0.0.0.0` أو `[::]`) سأله على عنوان الجهاز نفسه. وحد الانتظار 3 ثوانٍ لكل خطوة.

## الملفات

- `crates/bi-server/src/health.rs` السؤال نفسه واختبارا الوحدة: العنوان الذي يُسأل، وأن 200 وحده سليم.
- `crates/bi-server/src/cli.rs` و`main.rs` الأمر وخطؤه.
- `crates/bi-server/tests/healthcheck.rs` خادم حقيقي: يفشل الفحص قبل تشغيله، وينجح وهو يعمل، ويفشل بعد إيقافه.
- `PROJECT_PLAN.md` و`docs/deploy/install.md` ذكر الأمر، والثانية تعطي صيغة `--health-cmd` لـDocker.
- `docs/tracks/healthcheck.md` المطلوب والمبادئ، و`docs/progress.md` سطره.

## الفحوص

كلها على أجهزة GitHub، ولم يُبنَ Rust على جهاز المالك (https://github.com/XJOC/mijhar/actions/runs/52527291430)، على `2fb1992f`:

- `just check` كاملًا: التنسيق وclippy واختبارات Rust، ثم أنواع الواجهة وقواعدها واختباراتها وبناؤها. نجح.
- `just test-db` على القواعد الحقيقية، و`just test-stack` على amd64 وarm64. نجحا.
- `just mem-linux` و`just upgrade-linux`. نجحا.

بعده وثائق فقط، وأُعيد عليها `scripts/check-rules.sh` ونجح.

لم يُشغَّل الأمر داخل حاوية TrueNAS نفسها، لأن الصورة التي تحمله لم تُنشر بعد. ولا تغيير مرئي، فلا مراجعة تصميم.

## الافتراضات وما بقي

- لا `HEALTHCHECK` في صورة Docker: لم يطلبه أحد، ومن أراده أضافه في سطر التشغيل.
- بعد نشر الإصدار الذي يحمله: نكتب للمراجع في طلب TrueNAS، ونحذف من `install.md` عبارة «from the next release».
