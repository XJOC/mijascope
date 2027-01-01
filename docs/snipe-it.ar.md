# لوحة أصول جاهزة لنظام Snipe-IT

[English](snipe-it.md)

اعرف ما سُلّم من أجهزتك، وأي ضمان ينتهي قريبًا، وأي جرد تأخر. استورد ملفًا واحدًا إلى مِجهَر فيقرأ قاعدة Snipe-IT نفسها بحساب لا يستطيع تغيير شيء. ثم شارك اللوحة مع من ليس مديرًا في Snipe-IT.

![لوحة أصول Snipe-IT في مِجهَر بأجهزة وهمية](assets/snipe-it-light.png)

مِجهَر أداة لوحات صغيرة مفتوحة المصدر. يستهلك عند الخمول نحو [16 ميجابايت من الذاكرة](metabase-comparison.ar.md)، فيتسع له الخادم الذي يعمل عليه Snipe-IT.

## الأسئلة التي تجيب عنها

- كم جهازًا عندنا؟ وكم منها جاهز للتسليم؟
- أي ضمان ينتهي خلال 90 يومًا؟
- أي الأجهزة تأخر جردها؟
- أي رخص البرامج أوشكت مقاعدها على النفاد؟
- كم كلّفتنا الأصول؟ وكم جهازًا نسلّم كل شهر؟

تستطيع تصفية اللوحة بالشركة، واختيار فترة لعمليات التسليم.

## شغّل مِجهَر بجانب Snipe-IT

كُتبت هذه الخطوات لمن يشغّل Snipe-IT بأداة Docker Compose كما في دليله، واسم خدمة القاعدة فيه `db`.

### 1. أنشئ حسابًا للقراءة فقط

احفظ هذا النص في ملف باسم `reader.sql` بجانب ملف `docker-compose.yml`، ونفّذ أوامر هذه الصفحة من المجلد نفسه. واكتب كلمة مرورك في السطر الأول. وإن كان لقاعدتك اسم غير `snipeit` فغيّره أيضًا.

```sql
CREATE USER 'mijascope'@'%' IDENTIFIED BY 'change-this-password';
GRANT SELECT (id, asset_tag, name, model_id, status_id, assigned_to,
    purchase_date, purchase_cost, warranty_months, next_audit_date,
    location_id, company_id, archived, deleted_at)
  ON snipeit.assets TO 'mijascope'@'%';
GRANT SELECT (id, name, deployable, pending, archived, deleted_at)
  ON snipeit.status_labels TO 'mijascope'@'%';
GRANT SELECT (id, name, category_id)
  ON snipeit.models TO 'mijascope'@'%';
GRANT SELECT (id, name)
  ON snipeit.categories TO 'mijascope'@'%';
GRANT SELECT (id, name, currency)
  ON snipeit.locations TO 'mijascope'@'%';
GRANT SELECT (id, name)
  ON snipeit.companies TO 'mijascope'@'%';
GRANT SELECT (id, default_currency)
  ON snipeit.settings TO 'mijascope'@'%';
GRANT SELECT (id, name, seats, company_id, expiration_date,
    termination_date, deleted_at)
  ON snipeit.licenses TO 'mijascope'@'%';
GRANT SELECT (license_id, assigned_to, asset_id,
    unreassignable_seat, deleted_at)
  ON snipeit.license_seats TO 'mijascope'@'%';
GRANT SELECT (item_id, item_type, action_type, action_date,
    deleted_at)
  ON snipeit.action_logs TO 'mijascope'@'%';
```

ثم نفّذ هذا الأمر مرة واحدة. حاوية القاعدة تعرف كلمة مرور root، فلا تحتاج إلى كتابتها:

```sh
docker compose exec -T db \
  sh -c 'exec mariadb -uroot -p"$MYSQL_ROOT_PASSWORD"' < reader.sql
```

يقرأ هذا الحساب الأعمدة المكتوبة فقط، فلا يصل إلى المستخدمين وكلمات المرور والبريد الإلكتروني، ولا إلى الأرقام التسلسلية ومفاتيح الرخص والملاحظات.

### 2. شغّل مِجهَر

يسمّي Docker الشبكة باسم المجلد، مثل `snipe-it_default`. وإن كان الاسم عندك مختلفًا فسيظهر في نتيجة `docker network ls`.

```sh
docker run -d --name mijascope --restart unless-stopped \
  --network snipe-it_default \
  -p 127.0.0.1:8080:8080 -v mijascope-data:/var/lib/mijhar \
  ghcr.io/xjoc/mijhar:v2.20.2
```

### 3. اربط القاعدة

يظهر مِجهَر بلغة متصفحك. إن ظهر لك بالإنجليزية فأنشئ الحساب بزر **Create admin account**، ثم اختر العربية من قائمة حسابك.

إن كان Docker على خادم بعيد فافتح إليه اتصال SSH من جهازك أولًا، وأبقِه مفتوحًا ما دمت تستعمل مِجهَر:

```sh
ssh -L 8080:localhost:8080 you@your-server
```

1. افتح `http://localhost:8080`. أدخل اسمك وبريدك وكلمة مرورك، واضغط **إنشاء حساب المدير**.
2. اضغط **أضف قاعدة بيانات**. اكتب **الاسم**، واختر **MySQL أو MariaDB** في **نوع القاعدة**.
3. أبقِ خيار **أدخل الاتصال هنا**. اكتب `db` في **العنوان** و3306 في **المنفذ**، ثم `mijascope` في **المستخدم** و**كلمة المرور** التي اخترتها، ثم `snipeit` في **اسم قاعدة البيانات**.
4. اضغط **أضف قاعدة بيانات** وانتظر رسالة **أُضيفت القاعدة، والاتصال ناجح**.

### 4. استورد اللوحة

1. نزّل الملف [snipe-it.json](ready/snipe-it.json).
2. اضغط **جديد** ثم **استيراد مسودة لوحة**.
3. اختر المشروع أو المجلد، ثم قاعدة Snipe-IT. اضغط **فتح ملف JSON** واختر الملف الذي نزّلته.
4. اضغط **معاينة المسودة**. افتح كل سؤال مرة لترى الاستعلام الذي يشغّله. وبعد فتح آخر سؤال تستطيع الضغط على **موافقة وحفظ**.
5. تُفتح اللوحة وتعرض أصولك كما هي الآن. احفظ الصفحة في المفضلة.

## شاركها مع من ليس مديرًا

1. لتعطي شركة أرقامها وحدها، اكتب اسمها في **Company**. ثم افتح **مشاركة**.
2. فعّل خيار **أفهم أن أي شخص يملك الرابط سيرى هذه البيانات**، واضغط **إنشاء الرابط العام**.
3. انسخ الرابط فورًا، فهو يظهر مرة واحدة.

يعرض الرابط هذه اللوحة وحدها، للشركة التي اخترتها. وليست عليه كلمة مرور، فكل من يملكه يرى أرقام الأصول ومواقعها وتكلفتها. وتستطيع إلغاءه متى شئت.

يبدأ الرابط بالعنوان الذي فتحت به مِجهَر، فالرابط الذي تنشئه من `localhost` لا يفتح إلا على الجهاز نفسه. لتشاركه مع غيرك، شغّل مِجهَر أولًا [خلف HTTPS واضبط PUBLIC_URL](deploy/install.md#7-https)، ثم افتحه أنت أيضًا من ذلك العنوان.

## قبل أن تعتمد عليها

- جرّبناها يوم 31 ديسمبر 2026 مع Snipe-IT v8.8.7 وMariaDB 13.0.2 ومِجهَر v2.20.2، بأجهزة وهمية. وجاءت الأرقام [مطابقة لأرقام Snipe-IT نفسه](https://github.com/XJOC/mijascope/actions/runs/52904369514).
- مع 502,964 أصلًا، ظهرت أبطأ بطاقة في 1.5 ثانية.
- تقرأ اللوحة القاعدة نفسها، فتعرض كل الشركات حتى تكتب اسمًا في **Company**، مهما كانت صلاحيات المستخدم في Snipe-IT.
- لا تُحسب الأصول المؤرشفة إلا في بطاقة **Assets by status**.
- الفترة تخص بطاقة التسليم الشهري وحدها، أما بقية البطاقات فتعرض الوضع الآن.
- لا تُجمع تكاليف بعملات مختلفة في رقم واحد.
- يعرض جدول الضمان وجدول الجرد 100 أصل على الأكثر في كل منهما.
- إن احتجت رقمًا غير موجود، أو تعطّلت بطاقة مع إصدار جديد من Snipe-IT، [فأخبرنا](https://github.com/XJOC/mijascope/issues).
