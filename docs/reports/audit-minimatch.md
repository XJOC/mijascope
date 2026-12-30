# تقرير: تحديث مكتبة minimatch

الفرع `track/audit-minimatch`، 2026-12-30.

فشل فحص المكتبات على `main` ([التشغيل 52682410258](https://github.com/XJOC/mijhar/actions/runs/52682410258)) بسبب تحذير نُشر في اليوم نفسه عن `minimatch` من 11.0.0 إلى 11.0.24 ([GHSA-p9q2-3w37-w9wr](https://github.com/advisories/GHSA-p9q2-3w37-w9wr)، متوسط): نمط مكتوب بقصد يشغل المعالج طويلًا.

المكتبة من أدوات فحص الكود (`eslint` و`typescript-eslint`). لا تصل إلى الخادم ولا إلى صفحات المستخدم، فلا يلزم إصدار جديد بسببها.

## ما تغيّر

* `frontend/package-lock.json`: ناتج `npm audit fix`. ثلاث مكتبات للتطوير وحده: `minimatch` من 11.0.10 إلى 11.0.31، و`brace-expansion` من 5.1.2 إلى 5.1.6، و`@isaacs/nonrecursive-glob-match` من 1.1.0 إلى 1.1.14. لم يتغير `package.json`.
* هذا التقرير.

## الفحوص

* على الجهاز: `npm audit` بلا تحذير، و`eslint` و`tsc` ناجحان.
* على GitHub: الفحص الكامل على الفرع، ولا يُدمج إلا بعد نجاحه.
* لم يُشغَّل على الجهاز: `cargo` كله، لأن الفرع لا يمسّ Rust.
