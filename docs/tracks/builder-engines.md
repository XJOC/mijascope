# منشئ الأسئلة على PostgreSQL وSQLite

الفرع `track/builder-engines`. وافق المالك على الخطة في 2026-12-29، وطلب أن يتسع التصميم لقواعد أكثر، لأن الهدف تغطية ما يدعمه Metabase (نحو أربعين نوعًا).

## الهدف

يعمل منشئ الأسئلة على PostgreSQL وSQLite كما يعمل على MySQL وMariaDB، بالتعريف نفسه (`BuilderDef`) والحارس نفسه والصلاحيات والحدود نفسها. نص SQL على MySQL وMariaDB لا يتغير حرفًا.

## القرار

1. **بنية واحدة وجدول فروق.** يبقى كاتبان متطابقان للبنية (الجمل والربط والمراحل والشروط)، في الخادم والمتصفح. كل نص يختلف بين القواعد سطر في جدول واحد في `crates/bi-store/src/builder/dialect.rs`. نسخة المتصفح `dialects.json` يطبعها أمر من جدول الخادم، ويقارنهما اختبار.
2. **لماذا لا كاتب واحد في الخادم:** المتصفح يكتب SQL لحظة التعديل، ويلوّن أسطره بحسب الاختيار، ويعمل في الموقع التجريبي بلا خادم. الخادم يكتبه لمن لا يُسمح له بإرسال SQL. نقل الأول إلى الخادم يضيف طلبًا لكل تعديل. مع الجدول لا تُكتب قاعدة جديدة مرتين.
3. **قاعدة جديدة = صف في الجدول وحالاتها المتوقعة وتشغيلها الحي.** قاعدة من عائلة موجودة تكتب فروقها وحدها. الاختبارات ترفض صفًا بلا حالات متوقعة أو بلا تشغيل حي.
4. **الجدول نصوص فقط:** لا شروط ولا حلقات ولا مفسّر، والتعويض مرور واحد، فاسم عمود مثل `{n}` يبقى اسمًا.

## المبادئ

* **DRY وSSOT:** الفروق في مكان واحد، ونسخة المتصفح مولّدة منه.
* **KISS:** نصوص بعلامات، بلا مكتبة ولا لغة قوالب.
* **YAGNI:** لا قاعدة جديدة ولا اتصال جديد. العائلات تُستعمل حين تأتي قاعدة منها.
* **الأداء:** لا طلب إضافي للخادم، والجدول ثابت في الذاكرة.

## الفروق المعالجة

اقتباس الأسماء، وبداية اليوم والأسبوع (الأحد) والشهر والربع والسنة، و«آخر كذا»، وترتيب القيم الفارغة، وحالة الأحرف في البحث، والقسمة، والمنطقة الزمنية (UTC في PostgreSQL وSQLite)، والانحراف المعياري، وطول الأسماء في PostgreSQL (63 بايت)، وأسماء أنواع الأعمدة.

## ما يبقى مرفوضًا بالرمز نفسه

النماذج والمقاييس ومقارنة الفترات والجدول المحوري بمستويات على غير MySQL وMariaDB، والانحراف المعياري على SQLite: `source_kind_unsupported`.

## الملفات

**الكاتب في الخادم:** `crates/bi-store/src/builder/` (`dialect.rs` جديد، و`mod.rs`، و`generate.rs`، و`generate/pivot.rs`، و`sql_text.rs`، و`condition_sql.rs`، و`validate.rs`، و`stages.rs`، و`text.rs`)، و`crates/bi-store/examples/dialects.rs`، واختباراته `crates/bi-store/tests/builder_*.rs`، و`justfile` (أمر واحد).

**المسارات:** `crates/bi-server/src/routes/` (`build.rs` و`build/`، و`build_tests/`، و`preview.rs`، و`admin/widgets.rs` و`admin/widgets/`، و`admin/questions.rs`، و`admin/dashboards/copy.rs`)، و`crates/bi-server/tests/builder_live/` (الأسئلة المشتركة على القواعد الأربع الحقيقية)، و`crates/bi-server/Cargo.toml` (خاصية `live-builder` لهذا الاختبار).

**الاختبار الحي:** `scripts/test-db.sh` و`scripts/test-db.compose.yml`.

**المنشئ في المتصفح:** `frontend/src/features/builder/` (`dialect.ts` و`dialects.json` و`cases.*.json` جديدة، والكاتب والتحقق وأنواع الأعمدة والاقتراحات واللوحات واختباراتها).

**المحرر:** `frontend/src/features/editor/` (`useBuilderCard.ts` و`useBuilderPreview.ts` و`usePreview.ts` و`useCardRuns.ts` و`useCardDraft.ts` و`editorStatus.ts` و`cardAccess.ts` و`previewParts.ts` و`AnswerLine.tsx` و`BuilderSide.tsx` و`CardEditor.tsx` و`QuestionEditor.tsx` و`WidgetEditor.tsx` و`WidgetEditorPage.tsx` و`QuestionEditorPage.tsx` و`NewCardFromTablePage.tsx`، ومن ملاحظات مراجع التصميم `SettingsColumn.tsx` و`AnswerArea.tsx` و`RunButton.tsx`، واختبارات المجلد)، و`frontend/src/features/questions/AnswerStage.tsx` واختباره (موضع لوحة المفاتيح بعد «تشغيل»).

**المداخل والصلاحيات والنصوص:** `frontend/src/features/create/`، و`explorer/TableAdminActions.tsx`، و`catalog/CatalogEntry.test.tsx`، و`admin/querylog/DetailParts.tsx`، و`admin/roles/SideColumn.tsx`، و`admin/roles/RoleEditor.tsx`، و`admin/users/PersonAccess.tsx`، و`find/ResultRow.tsx` (كان يقول «view» عن جدول SQLite) واختباراتها، و`frontend/src/api/types.ts`، و`frontend/src/i18n/*.json`، و`site/demo/results.ts` و`site/demo/sql.ts` واختبارهما `site/demo/mirror.test.ts`.

**الوثائق:** `PROJECT_PLAN.md` (الإصدار 2.38 وأسطر المنشئ)، و`README.md` و`README.ar.md`، و`DESIGN.md`، و`docs/deploy/install.md`، و`docs/metabase-inventory.md`، و`docs/progress.md`، وهذا الملف، و`docs/reports/builder-engines.md`.

## القبول

1. `cases.json` بلا تغيير، واختباره ينجح في الكاتبين.
2. حالات `cases.json` كلها تعمل على MySQL وMariaDB وPostgreSQL وSQLite ببيانات مولّدة، عبر محرك مِجهَر وحارسه، وتعطي الصفوف نفسها. كل فرق مقصود مكتوب بسببه في الاختبار والتقرير.
3. كل نص يمر بالحارس بفلاتره ممتلئة وفارغة.
4. الرفض الحالي للنماذج والمقاييس والفترات والمحوري بمستويات يثبته اختبار على PostgreSQL وSQLite.
5. `just check` و`just test-db` وفحص الذاكرة ناجحة على GitHub.
6. مراجعة تصميم مستقلة للشاشات المتغيرة، ومراجعة كود من Codex.
7. تقرير بالعربية يذكر كل فحص لم يُشغَّل.

لا مكتبة جديدة، ولا قاعدة جديدة، ولا إصدار جديد.
