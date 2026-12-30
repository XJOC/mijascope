# لوحة تذاكر جاهزة لنظام GLPI

[English](glpi.md)

اعرف هل تُحلّ التذاكر بسرعة ورودها، وما المتأخر منها، ومن يحمل العبء الأكبر. استورد ملفًا واحدًا إلى مِجهَر فيقرأ قاعدة GLPI نفسها بحساب لا يستطيع تغيير شيء.

![لوحة تذاكر GLPI في مِجهَر بتذاكر وهمية](assets/glpi-light.png)

مِجهَر أداة لوحات صغيرة مفتوحة المصدر. يستهلك عند الخمول نحو [16 ميجابايت من الذاكرة](metabase-comparison.ar.md)، فيتسع له الخادم الذي يعمل عليه GLPI.

## الأسئلة التي تجيب عنها

- هل نحلّ التذاكر بسرعة ورودها؟
- ما التذاكر المنتظرة؟ وما أولوية كل منها؟
- أي التذاكر تجاوز موعده؟ ومن المسؤول عنه؟
- أي التصنيفات وأي الفنيين عليه الحمل الأكبر؟

تستطيع تصفية اللوحة بالتاريخ وبالكيان (Entity).

## شغّل مِجهَر بجانب GLPI

كُتبت هذه الخطوات لمن يشغّل GLPI بأداة Docker Compose كما في دليله، واسم خدمة القاعدة فيه `db`.

### 1. أنشئ حسابًا للقراءة فقط

احفظ هذا النص في ملف باسم `reader.sql`، واكتب كلمة مرورك في السطر الأول. وإن كان لقاعدتك اسم غير `glpi` فغيّره أيضًا.

```sql
CREATE USER 'mijascope'@'%' IDENTIFIED BY 'change-this-password';
GRANT SELECT (id, entities_id, name, `date`, solvedate, time_to_resolve, status, priority,
    itilcategories_id, is_deleted) ON glpi.glpi_tickets TO 'mijascope'@'%';
GRANT SELECT (tickets_id, users_id, type) ON glpi.glpi_tickets_users TO 'mijascope'@'%';
GRANT SELECT (tickets_id, type) ON glpi.glpi_groups_tickets TO 'mijascope'@'%';
GRANT SELECT (id, name, realname, firstname) ON glpi.glpi_users TO 'mijascope'@'%';
GRANT SELECT (id, completename) ON glpi.glpi_itilcategories TO 'mijascope'@'%';
GRANT SELECT (id, name, completename) ON glpi.glpi_entities TO 'mijascope'@'%';
```

تنفّذ هذا النص بحساب root في القاعدة. يعطيه مثال GLPI كلمة مرور عشوائية، ويكتبها مرة واحدة في سجل القاعدة:

```sh
docker compose logs db | grep "GENERATED ROOT PASSWORD"
```

ضع كلمة المرور تلك مكان `ROOT-PASSWORD`. وإن كانت صورة القاعدة MariaDB فاكتب `mariadb` بدل `mysql`:

```sh
docker compose exec -T -e MYSQL_PWD='ROOT-PASSWORD' db mysql -u root glpi < reader.sql
```

يقرأ هذا الحساب الأعمدة المكتوبة فقط، فلا يصل إلى ما كتبه الناس داخل تذاكرهم ولا إلى البريد الإلكتروني وكلمات المرور.

### 2. شغّل مِجهَر

اسم الشبكة في مثال GLPI هو `glpi_default`. وإن كان الاسم عندك مختلفًا فسيظهر في نتيجة `docker network ls`.

```sh
docker run -d --name mijascope --restart unless-stopped --network glpi_default \
  -p 127.0.0.1:8080:8080 -v mijascope-data:/var/lib/mijhar ghcr.io/xjoc/mijhar:v2.20.2
```

### 3. اربط القاعدة

1. افتح `http://localhost:8080`. أدخل اسمك وبريدك وكلمة مرورك، واضغط **إنشاء حساب المدير**.
2. اضغط **أضف قاعدة بيانات**. اكتب **الاسم**، واختر **MySQL أو MariaDB** في **نوع القاعدة**.
3. أبقِ خيار **أدخل الاتصال هنا**. اكتب `db` في **العنوان** و3306 في **المنفذ**، ثم **المستخدم** و**كلمة المرور** لحساب القراءة، ثم `glpi` في **اسم قاعدة البيانات**.
4. اضغط **أضف قاعدة بيانات** وانتظر رسالة **أُضيفت القاعدة، والاتصال ناجح**.

### 4. استورد اللوحة

1. نزّل الملف [glpi.json](ready/glpi.json).
2. اضغط **جديد** ثم **استيراد مسودة لوحة**.
3. اختر المشروع أو المجلد، ثم قاعدة GLPI. اضغط **فتح ملف JSON** واختر الملف الذي نزّلته.
4. اضغط **معاينة المسودة**. افتح كل سؤال مرة لترى الاستعلام الذي يشغّله. وبعد فتح آخر سؤال تستطيع الضغط على **موافقة وحفظ**.
5. تُفتح اللوحة بكل التذاكر منذ البداية. اختر فترة، مثل **آخر 90 يوماً**، واحفظ الصفحة في المفضلة.

## قبل أن تعتمد عليها

- جرّبناها يوم 30 ديسمبر 2026 مع GLPI 12.0.3 على MySQL 8.4، ومع GLPI 11.0.14 على MariaDB 11.8، ومِجهَر v2.20.2، بتذاكر وهمية. وجاءت الأرقام [مطابقة لأرقام GLPI نفسه](https://github.com/XJOC/mijhar/actions/runs/52713762234).
- مع 502,040 تذكرة لم تتجاوز أي بطاقة ثانيتين، وقد تطول المدة إن اخترت فترة طويلة.
- التذكرة المتأخرة هي التي تجاوزت موعد حلها ولم تكن معلّقة، كما يحسبها GLPI.
- تعرض بطاقات التذاكر المفتوحة الوضع الآن، فلا تتغيّر بتغيير الفترة. ويعرض الرسم الأسبوعي 26 أسبوعًا على الأكثر.
- إن أُسندت التذكرة إلى فنيين اثنين حُسبت لكل منهما.
- اكتب اسم الكيان كما هو في مرشّح **Entity**، وتدخل معه الكيانات التابعة له.
- إن احتجت رقمًا غير موجود، أو تعطّلت بطاقة مع إصدار جديد من GLPI، [فأخبرنا](https://github.com/XJOC/mijhar/issues).
