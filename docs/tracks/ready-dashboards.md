# المسار ready-dashboards: لوحات جاهزة لبرامج يعرفها الناس

من يشغّل برنامجًا معروفًا عنده بيانات وسؤال، وينقصه وقت البناء. نعطيه ملفًا واحدًا يستورده، فيرى أرقامه هو في دقائق. نبدأ ببرنامجين:

- **LiteLLM**، بوابة نماذج الذكاء الاصطناعي، له 66 ألف نجمة. سأل أصحابه عن لوحة تكاليف [يفتحها من لا حساب له](https://github.com/BerriAI/litellm/discussions/18823)، وعن [تقرير إنفاق بلا رخصة المؤسسات](https://github.com/BerriAI/litellm/discussions/39018).
- **GLPI**، نظام تذاكر الدعم الفني. نُزّلت [إضافته الرسمية لـMetabase](https://github.com/pluginsGLPI/metabase/releases) نحو 203 آلاف مرة، ويكفي مِجهَر خادم GLPI نفسه لأنه يحتاج 16 ميجابايت من الذاكرة.

## الملفات

- `docs/ready/litellm.json` و`docs/ready/glpi.json`: اللوحتان.
- `docs/litellm.md` و`docs/glpi.md` ونسختاهما العربيتان، و`site/litellm.html` و`site/glpi.html`: صفحتان في الموقع.
- `docs/assets/litellm*.png` و`docs/assets/glpi*.png` و`site/previews/litellm*.png` و`site/previews/glpi*.png` و`site/previews/ready-*.webp`: صورهما.
- `site/index.html` و`site/site.css`: قسم اللوحات الجاهزة في الصفحة الأولى.
- `site/site.js` و`site/home.js`: زر نسخ بجانب كل أمر في المقالات، والدالة نفسها لزر الصفحة الأولى.
- `scripts/site-article.mjs` و`scripts/package-site.sh` و`site/_headers` و`site/sitemap.xml` و`.github/workflows/site.yml`: نشر الصفحتين والملفين.
- `README.md` و`README.ar.md` و`docs/launch-plan.md` و`docs/reports/ready-dashboards.md` وهذا الملف.

## الفحص

- كل لوحة تُجرّب على البرنامج الحقيقي في أجهزة GitHub، ببيانات مولّدة، بالإصدار المنشور من مِجهَر وبحساب لا يملك إلا القراءة. وتُقارن كل بطاقة باستعلام مستقل، وبما يعرضه البرنامج نفسه حيث يعرضه.
- تُجرّب على تثبيت فارغ أيضًا، وعلى نصف مليون صف.
- مراجع تصميم مستقل للصفحات، بالشروط المكتوبة في القسم ج.
- `check.yml` على الفرع.
