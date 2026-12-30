# لوحات من تاريخ قاعدة Dolt

[English](dolt.md)

اعرض تاريخ بياناتك في Dolt على لوحة: كيف تغيّر الرقم من إيداع (commit) إلى آخر، وأين كان أكبر تغيير، ومن أجرى كل إيداع. مِجهَر أداة لوحات صغيرة مفتوحة المصدر، تعمل على خادمك وتقرأ قاعدتك دون أن تغيّرها.

![لوحة اسمها Price list history: خط لمتوسط السعر بعد كل إيداع، وعدد تغييرات الأسعار، وجدول بأكبرها، وأعمدة لعدد إيداعات كل شخص](assets/dolt-light.png)

المثال قائمة أسعار وهمية فيها 12 منتجًا، و31 إيداعًا أجراها ثلاثة أشخاص.

## اربط Dolt

أنشئ في Dolt حسابًا لا يملك إلا قراءة قاعدتك، واسمها هنا `shop`:

```sql
CREATE USER 'reader'@'%' IDENTIFIED BY 'choose-a-password';
GRANT SELECT ON shop.* TO 'reader'@'%';
```

يجب أن يستمع Dolt على عنوان تصل إليه الحاوية، لا على `127.0.0.1` وحده. شغّله مثلًا بالأمر `dolt sql-server -H 0.0.0.0`، وأبقِ منفذه مغلقًا أمام الإنترنت.

ثم شغّل مِجهَر في Docker:

```sh
docker run -d --name mijhar -p 127.0.0.1:8080:8080 \
  -v mijhar-data:/var/lib/mijhar \
  --add-host=host.docker.internal:host-gateway \
  ghcr.io/xjoc/mijhar:v2.20.2
```

افتح `http://localhost:8080` ثم:

1. أدخل بريدك واسمك وكلمة مرورك، واضغط **إنشاء حساب المدير**.
2. اضغط **أضف قاعدة بيانات**، واكتب **الاسم**، واختر **MySQL أو MariaDB** في **نوع القاعدة**.
3. أبقِ خيار **أدخل الاتصال هنا**. إن كان خادم Dolt على الجهاز نفسه فاكتب `host.docker.internal` في **العنوان**، ثم املأ **المنفذ** (يستعمل Dolt المنفذ 3306 إن لم تغيّره)، و**المستخدم**، و**كلمة المرور**، و**اسم قاعدة البيانات**.
4. اضغط **أضف قاعدة بيانات** وانتظر رسالة **أُضيفت القاعدة، والاتصال ناجح**.

## ابنِ اللوحة

كرّر هذه الخطوات مع كل استعلام من الأربعة التالية:

1. اضغط **جديد** ثم **استعلام SQL**. الصق الاستعلام واضغط **تشغيل**.
2. افتح **الأشكال والخيارات** واختر **نوع العرض**.
3. اكتب **اسم السؤال**. اضغط **حفظ السؤال**، ثم **حفظ** في النافذة.
4. اضغط **أضف إلى لوحة**. في المرة الأولى اكتب **اسم اللوحة الجديدة**، وفي المرات الثلاث الباقية اختر اللوحة نفسها. ثم اضغط **أضف إلى اللوحة**.

ضع أسماء جدولك وأعمدتك مكان `products` و`name` و`price`.

### متوسط السعر بعد كل إيداع

يضم الجدول `dolt_history_products` صفوف `products` كما كانت عند كل إيداع. اعرضه بشكل **خطي**.

```sql
SELECT DATE(commit_date) AS `Date`, ROUND(AVG(price), 2) AS `Average price`
FROM dolt_history_products
GROUP BY commit_hash, commit_date
ORDER BY commit_date;
```

### عدد تغييرات الأسعار

يضم الجدول `dolt_diff_products` صفًّا لكل تغيير بين إيداعين. اعرض العدد بشكل **مؤشر (KPI)**.

```sql
SELECT COUNT(*) AS `Price changes`
FROM dolt_diff_products
WHERE diff_type = 'modified' AND from_price <> to_price;
```

### أكبر تغييرات الأسعار

الجدول نفسه يحفظ القيمة قبل كل تغيير وبعده. اعرضه بشكل **جدول**.

```sql
SELECT to_name AS `Product`, from_price AS `Before`, to_price AS `After`,
  ROUND((to_price - from_price) * 100 / from_price, 1) AS `Change %`
FROM dolt_diff_products
WHERE diff_type = 'modified' AND from_price <> to_price
ORDER BY ABS((to_price - from_price) / from_price) DESC, to_commit_date DESC
LIMIT 8;
```

### إيداعات كل شخص

يسرد الجدول `dolt_log` الإيداعات. ويقصرها سطر `WHERE` على أشخاص المثال الثلاثة، فاحذف هذا السطر حين تستعلم عن بياناتك. اعرض النتيجة بشكل **أعمدة**.

```sql
SELECT committer AS `Author`, COUNT(*) AS `Commits`
FROM dolt_log
WHERE email IN ('nora@example.com', 'sam@example.com', 'lina@example.com')
GROUP BY committer
ORDER BY `Commits` DESC;
```

## ما لا يعمل بعد

يرفض محرر SQL العبارة `AS OF`، لكن الـ view التي تستعملها تعمل. فأنشئ view في Dolt ثم استعلم منها:

```sql
CREATE VIEW prices_end_of_october AS SELECT * FROM products AS OF TIMESTAMP('2026-10-31');
```

ما زالت الشاشات الإنجليزية تعرض الاسم الأول للمشروع: Mijhar. جُرّبت هذه الصفحة مع Dolt 2.9.1 ومِجهَر 2.20.2.

## أعد المثال بنفسك

تحتاج إلى جهاز Linux فيه Docker وNode.js 22، والمنفذان 3307 و8080 فيه متاحان:

```sh
curl -fsSLO https://raw.githubusercontent.com/XJOC/mijhar/fa40c3cd7ef22433243dff57f27f1968007f8312/qa/dolt-picture.mjs
npm install playwright@1 && npx playwright install --with-deps chromium
KEEP=1 node dolt-picture.mjs
```

يولّد [السكربت](https://github.com/XJOC/mijhar/blob/fa40c3cd7ef22433243dff57f27f1968007f8312/qa/dolt-picture.mjs) البيانات ويبني اللوحة، ويترك Dolt ومِجهَر يعملان، ثم يطبع لك طريقة الدخول.
