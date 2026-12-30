# قواعد ClickHouse

الفرع `track/clickhouse`. طلب المالك في 2026-12-29: «نجهّز لـ18 قاعدة بيانات»، ثم «كمل» بعد أن رأى الدفعات الأربع. ClickHouse أول الدفعة الأولى، لأنها بلا مكتبة جديدة ولا حساب مدفوع. القرار كاملًا في `PROJECT_PLAN.md` (القسم 0، الإصدار 2.39).

## الهدف

قاعدة ClickHouse تُضاف من الشاشة كأي قاعدة، ثم يعمل عليها المستعرض ومنشئ الأسئلة وبطاقات SQL والفلاتر والضغط على الرسم والتنبيهات والتصدير، بالحارس والصلاحيات والحدود نفسها.

## المبادئ

* **DRY:** لا كاتب SQL جديد ولا قارئ نتائج مكرر. ClickHouse صف في جدول الفروق، وقارئها يكتب في المخزن الذي يكتب فيه غيرها.
* **KISS:** طلب HTTP واحد لكل استعلام. لا جلسة ولا بروتوكول ثنائي ولا ضغط.
* **YAGNI:** لا trait لـ«قاعدة عبر HTTP» قبل أن توجد الثانية. ولا نقل بطاقات ClickHouse من Metabase في هذا المسار.
* **SSOT:** الدوال الممنوعة والأنواع والاقتباس في `bi-engine/src/clickhouse/`، ونصوص المنشئ في `bi-store/src/builder/dialect.rs` وحده.
* **الأداء:** سطر في الذاكرة لا جدول. قياس الذاكرة أثناء استعلام كبير، والاستعلام الذي غادره صاحبه يوقفه الخادم.

## الشرائح

1. **الاتصال والقراءة:** `clickhouse/` (العميل، والقارئ سطرًا سطرًا، والأنواع)، و`SourceKind::ClickHouse`.
2. **القالب والحارس:** علامة لها نوع، والنص يُقطَّع كما يقطّعه الخادم، والقواعد الخاصة بـClickHouse، والصيغ التي لا يعرفها `sqlparser` (`WITH expr AS name`، و`ANY LEFT JOIN`، و`FINAL`، و`LIMIT 1 BY x LIMIT n` وأخواتها).
3. **المستعرض والضغط على الرسم.**
4. **الحفظ:** الترحيل `031_clickhouse.sql`، ومسارات القواعد.
5. **المنشئ:** صف الفروق، و`cases.clickhouse.json`، والكاتبان.
6. **الشاشات:** نوع جديد في نموذج القاعدة، والنصوص بأربع عشرة لغة.
7. **الاختبار الحي** على خادم حقيقي في `just test-db`، والذاكرة، والمراجعات، والتقرير.

## الملفات

**المحرك:** `crates/bi-engine/src/clickhouse/` (جديد)، و`crates/bi-engine/src/` (`lib.rs` و`source.rs` و`dialect.rs` و`error.rs` و`explorer.rs` و`explorer/` و`drill.rs` و`drill/` و`template.rs` و`template/` و`guard.rs` و`guard/` و`limits.rs` و`postgres/read.rs` و`mysql/read.rs` و`sqlite/read.rs` لقيمة مربوطة جديدة، و`moment.rs` و`sqlite/types.rs` لقراءة اليوم والوقت في مكان واحد، و`executor.rs` و`json.rs` و`csv.rs` و`xlsx/sheet.rs` لخلايا القارئ الجديد، و`*/catalog.rs` و`mysql/projection/` لحقل جديد في الفهرس، و`log_probe.rs` لاختبار السجل)، و`crates/bi-engine/Cargo.toml` (سطر `reqwest` وخاصية `live-clickhouse`)، و`crates/bi-engine/tests/` (اختبارات ClickHouse الحية و`clickhouse_support/`، و`pressing.rs`).

**الحفظ والمنشئ في الخادم:** `crates/bi-store/migrations/031_clickhouse.sql` واختباره، و`crates/bi-store/src/builder/`، و`crates/bi-store/tests/builder_*.rs`.

**المسارات:** `crates/bi-server/src/error.rs`، و`crates/bi-server/src/routes/` (`admin/projects.rs`، و`build.rs` و`build/` و`build_tests/`، و`widgets/analytics.rs`، و`admin/assistant/proposal.rs`، و`admin/fields/`، و`catalog/`، و`explorer/`، و`export/words.rs`، واختبارات `filter_values/` و`periods/` و`pivot/` و`questions/`)، و`crates/bi-server/src/reports/email/html.rs` (كلمات الخطأ الجديد في الملف والبريد)، و`crates/bi-server/tests/builder_live/`، و`tools/metabase-import/src/` (`store.rs` و`classify.rs`: فرع النوع الجديد يُرفض).

**الواجهة:** `frontend/src/api/types.ts`، و`frontend/src/features/admin/projects/`، و`frontend/src/features/builder/`، و`frontend/src/features/editor/` (`linkedFilters.ts` واختبارات المجلد)، و`frontend/src/features/questions/draftSources.ts`، و`frontend/src/features/workspace/data/dataModel.ts`، و`frontend/src/i18n/*.json`، و`site/demo/`.

**الفحوص:** `scripts/test-db.sh`، و`scripts/test-db.compose.yml`، و`scripts/test-db.clickhouse.sql`، و`scripts/mem-linux.sh` و`mem-load.sh` و`mem-check.sh` و`mem-seed.clickhouse.sql` لقياس الذاكرة عليها، و`.github/workflows/check.yml` (خطوة القياس).

**الوثائق:** `PROJECT_PLAN.md`، و`README.md` و`README.ar.md`، و`DESIGN.md`، و`docs/deploy/install.md`، و`docs/progress.md`، وهذا الملف، و`docs/reports/clickhouse.md`.

المنافذ المحجوزة للاختبار الحي: 33064 إلى 33066، منفذ لكل إصدار من ClickHouse.

## القبول

1. النصوص الموجودة في `cases.json` و`cases.postgres.json` و`cases.sqlite.json` لا تتغير حرفًا. تُضاف حالات لما تختلف فيه ClickHouse.
2. حالات المنشئ كلها تعمل على خادم ClickHouse حقيقي عبر الحارس وتعطي صفوف MySQL نفسها. وكل فرق مقصود مكتوب بسببه في الاختبار والتقرير.
3. لكل ما يرفضه الحارس اختبار، ولكل نوع عمود شائع اختبار: `Int*` و`UInt64` و`Decimal` و`Float32/64` و`Bool` و`String` و`FixedString` و`LowCardinality` و`Enum8` و`UUID` و`IPv4` و`Date` و`Date32` و`DateTime` بمنطقة وبلا منطقة و`DateTime64` و`Array` و`Map` و`Tuple` و`Nullable`.
4. خطأ يصل بعد أول الصفوف يُظهر خطأ لا نتيجة ناقصة، ومن غادر الصفحة يتوقف استعلامه على الخادم.
5. `just check` و`just test-db` وفحص الذاكرة وفحص الترقية ناجحة على GitHub.
6. مراجعة كود مستقلة، ومراجعة تصميم مستقلة للشاشات المتغيرة.
7. تقرير بالعربية يذكر كل فحص لم يُشغَّل.

لا مكتبة جديدة ولا إصدار جديد.
