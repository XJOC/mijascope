# Starburst وTrino وPresto

الفرع `track/trino`. طلب المالك في 2026-12-30: «نبي ننافس ميتا بيس، فمهم ندعم قواعد البيانات الأخرى»، بعد «نجهّز لـ18 قاعدة بيانات». وهما ثاني الدفعة الأولى بعد ClickHouse، لأنهما بلا مكتبة جديدة ولا حساب مدفوع. القرار كاملًا في `PROJECT_PLAN.md` (القسم 0، الإصدار 2.40).

## الهدف

قاعدة Starburst أو Trino أو Presto تُضاف من الشاشة كأي قاعدة، ثم يعمل عليها المستعرض ومنشئ الأسئلة وبطاقات SQL والفلاتر والضغط على الرسم والتنبيهات والتصدير، بالحارس والصلاحيات والحدود نفسها.

## المبادئ

* **DRY:** قارئ واحد للنوعين. والعنوان والعميل وكتابة الخلايا من JSON، وهي مبنية لـClickHouse، تنتقل إلى مكان مشترك يستعمله الاثنان.
* **KISS:** لا طلب يسأل الخادم عن اسمه، ولا جلسة، ولا بروتوكول التخزين الجانبي (spooling). وصف واحد في جدول الفروق للنوعين.
* **YAGNI:** لا trait لـ«قاعدة عبر HTTP»: المشترك دوال. ولا Kerberos ولا OAuth ولا شهادات خاصة. ولا نقل بطاقات Starburst من Metabase في هذا المسار.
* **SSOT:** ما يخص Trino كله في `bi-engine/src/trino/`، ونصوص المنشئ في `bi-store/src/builder/dialect.rs` وحده.
* **الأداء:** صف في الذاكرة لا مستند. قياس الذاكرة أثناء استعلام كبير، و`DELETE` لاستعلام من غادر.

## الشرائح

1. **المشترك:** العنوان والعميل وخلايا JSON تنتقل من `clickhouse/` إلى مكان يستعمله الاثنان، واختبارات ClickHouse كما هي.
2. **الاتصال والقراءة:** `trino/` (العميل، والمستندات المتتابعة، والقارئ صفًا صفًا، والأنواع، والإلغاء)، و`SourceKind::Trino` و`SourceKind::Presto`.
3. **القالب والحارس:** القيمة في النص، وتقطيع النص كما يقطّعه الخادم، ولهجة `sqlparser` خاصة، والقواعد الخاصة بهما.
4. **المستعرض والضغط على الرسم والفلاتر المتصلة.**
5. **الحفظ:** مسارات القواعد، وكلمة المرور الاختيارية.
6. **المنشئ:** صف الفروق، و`cases.trino.json` و`cases.presto.json`، والكاتبان.
7. **الشاشات:** النوعان في نموذج القاعدة، والنصوص بأربع عشرة لغة.
8. **الاختبار الحي** على خوادم حقيقية في `just test-db`، والذاكرة، والمراجعات، والتقرير.

## الملفات

**المحرك:** `crates/bi-engine/src/trino/` (جديد)، و`crates/bi-engine/src/http.rs` و`crates/bi-engine/src/http/` (جديدان، للمشترك)، و`crates/bi-engine/src/clickhouse/` (ما ينتقل منه)، و`crates/bi-engine/src/` (`lib.rs` و`source.rs` و`source/` و`dialect.rs` و`error.rs` و`explorer.rs` و`explorer/` و`drill.rs` و`drill/` و`template.rs` و`template/` و`guard.rs` و`guard/` و`limits.rs` و`moment.rs` و`executor.rs` و`log_probe.rs`)، و`crates/bi-engine/Cargo.toml` (خاصية `live-trino`)، و`crates/bi-engine/tests/` (اختبارات Trino الحية و`trino_support/`، و`pressing.rs`، وما يعدّ الأنواع من الاختبارات).

**الحفظ والمنشئ في الخادم:** `crates/bi-store/src/builder/`، و`crates/bi-store/src/repos/projects.rs` (مسح كلمة المرور)، و`crates/bi-store/tests/`، و`crates/bi-store/examples/dialects.rs`.

**المسارات:** `crates/bi-server/src/error.rs`، و`crates/bi-server/src/query/`، و`crates/bi-server/src/routes/` (`admin/projects.rs` وما تحته و`admin/project_address_tests.rs`، و`build.rs` و`build/` و`build_tests/`، و`admin/assistant/proposal.rs`، و`admin/fields/`، و`catalog/`، و`explorer/`، و`export/words.rs`، واختبارات ما يعدّ الأنواع)، و`crates/bi-server/src/reports/email/html.rs`، و`crates/bi-server/tests/builder_live/`، و`tools/metabase-import/src/` (`store.rs` و`classify.rs`: فرع النوعين يُرفض).

**الواجهة:** `frontend/src/api/types.ts`، و`frontend/src/features/admin/projects/` و`frontend/src/features/admin/validate.ts`، و`frontend/src/features/builder/`، و`frontend/src/features/editor/` (`linkedFilters.ts` واختبارات المجلد)، و`frontend/src/features/questions/draftSources.ts`، و`frontend/src/features/workspace/data/`، و`frontend/src/i18n/*.json`، و`site/demo/`.

**الفحوص:** `justfile`، و`scripts/test-db.sh`، و`scripts/test-db.compose.yml`، و`scripts/test-db.trino.sql`، و`scripts/mem-linux.sh` و`mem-load.sh` و`mem-check.sh` و`mem-seed.trino.sql` لقياس الذاكرة، و`.github/workflows/check.yml`.

**الوثائق:** `PROJECT_PLAN.md`، و`SECURITY.md` (القيم في النص)، و`README.md` و`README.ar.md`، و`DESIGN.md`، و`docs/deploy/install.md`، و`docs/progress.md`، وهذا الملف، و`docs/reports/trino.md`.

المنافذ المحجوزة للاختبار الحي: 33067 إلى 33069، منفذ لكل خادم.

## القبول

1. النصوص الموجودة في `cases.json` و`cases.more.json` و`cases.postgres.json` و`cases.sqlite.json` و`cases.clickhouse.json` لا تتغير حرفًا.
2. حالات المنشئ كلها تعمل على خوادم Trino وPresto حقيقية عبر الحارس وتعطي صفوف MySQL نفسها. وكل فرق مقصود مكتوب بسببه في الاختبار والتقرير.
3. نص خبيث في فلتر يصل إلى الخادم ويعود كما هو، على كل خادم. ولكل ما يرفضه الحارس اختبار.
4. لكل نوع عمود شائع اختبار: `boolean` و`tinyint` إلى `bigint` و`real` و`double` و`decimal` و`varchar` و`char` و`varbinary` و`json` و`date` و`time` و`timestamp` بمنطقة وبلا منطقة و`interval` و`uuid` و`ipaddress` و`array` و`map` و`row`.
5. جواب ينقطع أو خطأ يصل بعد أول الصفوف يُظهر خطأ لا نتيجة ناقصة، ومن غادر الصفحة يتوقف استعلامه على الخادم.
6. لا كلمة مرور تُرسل على منفذ بلا تشفير ولا تُحفظ له، ولا يصل الحساب إلى عنوان غير المحفوظ.
7. لا نص استعلام فيه قيمة يُكتب في السجل.
8. `just check` و`just test-db` وفحص الذاكرة وفحص الترقية ناجحة على GitHub.
9. مراجعة كود مستقلة، ومراجعة تصميم مستقلة للشاشات المتغيرة.
10. تقرير بالعربية يذكر كل فحص لم يُشغَّل.

لا مكتبة جديدة ولا إصدار جديد.
