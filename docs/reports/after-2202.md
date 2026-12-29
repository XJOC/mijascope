# وثائق بعد إصدار 2.20.2

الفرع `track/after-2202`، من `main` عند `a888b89a`. وثائق فقط، بلا كود.

## ما تغيّر

- `docs/releases/history.json` و`docs/releases/history.md`: قياسات 2.20.2 من الملف المرفق بالإصدار، كتبها `release-history.mjs --refresh`.
- `README.md` و`README.ar.md`: حجم الصورة والذاكرة في 2.20.2 (13.82 ميغابايت على arm64، و14.52 على amd64، وذاكرة 14.27 ميبيبايت).
- `docs/launch-plan.md`: حال المتاجر والقوائم كما هو في صفحاتها. دُمج TrueNAS، وأُرسل متجر 1Panel وقائمة awesome-mysql، وأُجّلت awesome-postgres لأنها تطلب أداة مستعملة ومعروفة. ولثلاث قوائم أخرى شرطها وموعدنا معها.
- `docs/tracks/after-2202.md` و`docs/progress.md`: ملف المسار وسطره.

## الفحوص

على أجهزة GitHub، مرتين: على `92a03b25` ([التشغيل](https://github.com/XJOC/mijhar/actions/runs/52579887032))، ثم على `f4155c2b` بعد جلب `main` عند `e952d0b8` ([التشغيل](https://github.com/XJOC/mijhar/actions/runs/52581703849)). نجحت المهام الست في المرتين:

- `just check` كاملًا: التنسيق وclippy واختبارات Rust، ثم أنواع الواجهة وقواعدها واختباراتها وبناؤها. نجح.
- `just test-db`، و`just test-stack` على amd64 وarm64، و`just mem-linux` و`just upgrade-linux`. نجحت.

بعدهما هذا التقرير وثلاثة سطور في خطة التسويق، وأُعيد عليها `scripts/check-rules.sh` ونجح. ولم يُشغَّل شيء من ذلك على جهاز المالك غير فحص القواعد. ولا تغيير مرئي في التطبيق، فلا مراجعة تصميم.

## ما بقي

- نصوص الإصدار القادم في مسار وحده، وتنتظر موافقة المالك على نشر منشئ الأسئلة على PostgreSQL وSQLite.
- وعدنا مراجع TrueNAS أن نكتب له حين يخرج إصدار فيه `mijhar healthcheck`.
