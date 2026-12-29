# لوحات من تاريخ قاعدة Dolt

[English](dolt.md)

اعرض تاريخ بياناتك في Dolt على لوحة: كيف تغيّر الرقم من إيداع (commit) إلى آخر، وأين كان أكبر تغيير، ومن أودع. مِجهَر أداة لوحات صغيرة مفتوحة المصدر، تعمل على خادمك وتقرأ قاعدتك دون أن تغيّرها.

![لوحة اسمها Price list history: خط لمتوسط السعر بعد كل إيداع، وعدد تغييرات الأسعار، وجدول بأكبرها، وأعمدة لعدد إيداعات كل كاتب](assets/dolt-light.png)

المثال قائمة أسعار مولّدة: 12 منتجًا و31 إيداعًا وثلاثة كتّاب.

## اربط Dolt

أنشئ في Dolt حسابًا لا يملك إلا قراءة قاعدتك، واسمها هنا `shop`:

```sql
CREATE USER 'reader'@'%' IDENTIFIED BY 'choose-a-password';
GRANT SELECT ON shop.* TO 'reader'@'%';
```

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
3. أبقِ **أدخل الاتصال هنا**. إن كان خادم Dolt على الجهاز نفسه فاكتب `host.docker.internal` في **العنوان**، ثم املأ **المنفذ** (يستعمل Dolt المنفذ 3306 إن لم تغيّره)، و**المستخدم**، و**كلمة المرور**، و**اسم قاعدة البيانات**.
4. اضغط **أضف قاعدة بيانات** وانتظر رسالة **أُضيفت القاعدة، والاتصال ناجح**.

يجب أن يستمع Dolt على عنوان تصل إليه الحاوية، لا على `127.0.0.1` وحده.

## أربعة استعلامات

لكل استعلام: اختر **جديد** ثم **استعلام SQL**، والصقه واضغط **تشغيل**. افتح **الأشكال والخيارات** واختر **نوع العرض**، واكتب **اسم السؤال**، ثم اضغط **حفظ السؤال** و**حفظ**. وضع أسماء جدولك وأعمدتك مكان `products` و`name` و`price`.

### متوسط السعر بعد كل إيداع

في `dolt_history_products` صفوف `products` كما كانت عند كل إيداع. اعرضه بشكل **خطي**.

```sql
SELECT DATE(commit_date) AS `Date`, ROUND(AVG(price), 2) AS `Average price`
FROM dolt_history_products
GROUP BY commit_hash, commit_date
ORDER BY commit_date;
```

### عدد تغييرات الأسعار

في `dolt_diff_products` صف لكل تغيير بين إيداعين. اعرض العدد بشكل **مؤشر (KPI)**.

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

### إيداعات كل كاتب

يسرد `dolt_log` الإيداعات. سطر `WHERE` يقصرها على كتّاب المثال الثلاثة، فاحذفه مع بياناتك. اعرضه بشكل **أعمدة**.

```sql
SELECT committer AS `Author`, COUNT(*) AS `Commits`
FROM dolt_log
WHERE email IN ('nora@example.com', 'sam@example.com', 'lina@example.com')
GROUP BY committer
ORDER BY `Commits` DESC;
```

## ما لا يعمل بعد

محرر SQL يرفض `AS OF`، لكن العرض (view) الذي يستعملها يعمل. فأنشئ العرض في Dolt ثم استعلم منه:

```sql
CREATE VIEW prices_end_of_october AS SELECT * FROM products AS OF TIMESTAMP('2026-10-31');
```

ما زالت الشاشات الإنجليزية تحمل اسم المشروع الأول Mijhar، وفي العربية اسمه «مِجهَر». جُرّبت هذه الصفحة مع Dolt 2.9.1 ومِجهَر 2.20.2.

## أعد المثال بنفسك

تحتاج إلى جهاز Linux فيه Docker وNode.js 22، والمنفذان 3307 و8080 فيه متاحان:

```sh
curl -fsSLO https://raw.githubusercontent.com/XJOC/mijhar/fa40c3cd7ef22433243dff57f27f1968007f8312/qa/dolt-picture.mjs
npm install playwright@1 && npx playwright install --with-deps chromium
KEEP=1 node dolt-picture.mjs
```

يولّد [السكربت](https://github.com/XJOC/mijhar/blob/fa40c3cd7ef22433243dff57f27f1968007f8312/qa/dolt-picture.mjs) البيانات ويبني اللوحة، ثم يتركهما يعملان ويطبع لك طريقة الدخول.
