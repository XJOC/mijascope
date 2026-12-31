# المسار ready-dashboards: لوحات جاهزة لبرامج يعرفها الناس

من يشغّل برنامجًا معروفًا عنده بيانات وسؤال، وينقصه وقت البناء. نعطيه ملفًا واحدًا يستورده، فيرى أرقامه هو في دقائق. بدأنا بأول برنامجين، ثم أضفنا اثنين:

- **LiteLLM**، بوابة نماذج الذكاء الاصطناعي، له 66 ألف نجمة. سأل أصحابه عن لوحة تكاليف [يفتحها من لا حساب له](https://github.com/BerriAI/litellm/discussions/18823)، وعن [تقرير إنفاق بلا رخصة المؤسسات](https://github.com/BerriAI/litellm/discussions/39018).
- **GLPI**، نظام تذاكر الدعم الفني. نُزّلت [إضافته الرسمية لـMetabase](https://github.com/pluginsGLPI/metabase/releases) نحو 203 آلاف مرة، ويكفي مِجهَر خادم GLPI نفسه لأنه يحتاج 16 ميجابايت من الذاكرة.
- **Snipe-IT**، نظام جرد الأجهزة، له 15 ألف نجمة. طلب أصحابه [فتح اللوحة لمن ليس مديرًا](https://github.com/grokability/snipe-it/issues/12190) في نقاش فيه 28 تعليقًا.
- **Dify**، منصة بناء تطبيقات الذكاء الاصطناعي، لها 164 ألف نجمة. سأل أصحابها [كيف يتابعون تكلفة الوكلاء](https://github.com/langgenius/dify/discussions/43595) في نقاش فيه 12 تعليقًا.

## الملفات

- `docs/ready/litellm.json` و`docs/ready/glpi.json` و`docs/ready/snipe-it.json` و`docs/ready/dify.json`: اللوحات.
- `docs/litellm.md` و`docs/glpi.md` و`docs/snipe-it.md` و`docs/dify.md` ونسخها العربية، و`site/litellm.html` و`site/glpi.html` و`site/snipe-it.html` و`site/dify.html`: صفحة في الموقع لكل برنامج.
- `docs/assets/{litellm,glpi,snipe-it,dify}*.png` و`site/previews/{litellm,glpi,snipe-it,dify}*.png` و`site/previews/ready-*.webp`: صورها.
- `site/index.html` و`site/site.css`: قسم اللوحات الجاهزة في الصفحة الأولى.
- `site/site.js` و`site/home.js`: زر نسخ بجانب كل أمر في المقالات، والدالة نفسها لزر الصفحة الأولى.
- `scripts/site-article.mjs` و`scripts/package-site.sh` و`site/_headers` و`site/sitemap.xml` و`.github/workflows/site.yml`: نشر الصفحات والملفات.
- `README.md` و`README.ar.md` و`docs/launch-plan.md` و`docs/reports/ready-dashboards.md` وهذا الملف.

## الفحص

- كل لوحة تُجرّب على البرنامج الحقيقي في أجهزة GitHub، ببيانات مولّدة، بالإصدار المنشور من مِجهَر وبحساب لا يملك إلا القراءة. وتُقارن كل بطاقة باستعلام مستقل، وبما يعرضه البرنامج نفسه حيث يعرضه.
- تُجرّب على تثبيت فارغ أيضًا، وعلى نصف مليون صف.
- مراجع تصميم مستقل للصفحات، بالشروط المكتوبة في القسم ج.
- `check.yml` على الفرع.
