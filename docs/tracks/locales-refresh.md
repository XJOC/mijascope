# تحديث الترجمات وأربع لغات جديدة

اعتمد المالك النطاق في 29 ديسمبر 2026 («نعم نفّذها كلها وأضف اللغات الأربع»). يبدأ المسار من `c35c5f11` على `track/locales-refresh`. لا Rust فيه، والفحوص الثقيلة على GitHub، ولا إصدار بعده.

## الشرائح

1. **التصحيحات:** 715 تصحيحاً راجعتها نماذج لغوية، في `frontend/src/i18n/{ar,de,es,fr,ja,pt,ru,tr,zh}.json`، وسطر في `en.json`، والاختبارات و`DESIGN.md` التي تقتبس النص القديم.
2. **الناقص:** النصوص الغائبة عن اللغات الثماني، وما تغيّر أصله الإنجليزي ولم تتغيّر ترجمته.
3. **لغات جديدة:** `ko.json` و`id.json` و`it.json` و`fa.json`، وسطورها في `languages.ts`، وأرقام الفارسية في `index.ts`، وتجهيز خط الصفحة في `startup.ts`.
4. **الفحص:** `scripts/check-rules.sh` و`scripts/i18n-baseline` و`justfile` وتحذير في `.github/workflows/release.yml`.
5. **الوثائق:** `README.md` و`README.ar.md` و`docs/translating.md` و`docs/metabase-inventory.md` و`docs/progress.md` والتقرير.
6. **بعد مراجعة الشاشات:** فاصل الآلاف بالإسبانية والإيطالية في `features/dashboards/charts/format.ts` واختباره، وأرقام صفحة نقل التخطيطات في `features/admin/layouts/layouts.ts`، والتفاف الكورية بين الكلمات في `styles/tokens.css`.

## القبول

- `just i18n-check` ينجح: لا مفتاح ناقصاً ولا ترجمة قديمة في أي لغة.
- المتغيّرات وصيغ الجمع مطابقة لكل لغة، ولا محارف اتجاه خفية.
- `just check` ينجح على GitHub، ومراجع مستقل يقبل الشاشات بالفارسية والكورية والإندونيسية والإيطالية.
