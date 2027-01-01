# لوحة تكاليف جاهزة لبوابة LiteLLM

[English](litellm.md)

اعرف كم تكلّفك النماذج، وأي فريق ينفق أكثر، وما الذي يفشل. استورد ملفًا واحدًا إلى مِجهَر فيقرأ قاعدة PostgreSQL التي يستعملها LiteLLM نفسه، بحساب لا يستطيع تغيير شيء. ثم شارك اللوحة مع من لا حساب له في LiteLLM.

![لوحة تكاليف LiteLLM في مِجهَر بأرقام وهمية](assets/litellm-light.png)

مِجهَر أداة لوحات صغيرة مفتوحة المصدر، وتعمل في حاوية واحدة بجانب البوابة.

## الأسئلة التي تجيب عنها

- كم أنفقنا؟ وهل يزيد الإنفاق؟
- أي الفرق والنماذج والمفاتيح أكثر إنفاقًا؟
- أي الفرق اقترب من حد ميزانيته؟
- أي النماذج يفشل أو يتأخر في الرد؟
- ما المفاتيح الجديدة؟ وكم ميزانية كل منها؟

تستطيع تصفية اللوحة بالتاريخ وبالفريق.

## شغّل مِجهَر بجانب البوابة

كُتبت هذه الخطوات لمن يشغّل LiteLLM بأداة Docker Compose كما في دليله، واسم خدمة القاعدة فيه `db`.

### 1. أنشئ حسابًا للقراءة فقط

احفظ هذا النص في ملف باسم `reader.sql` بجانب ملف `docker-compose.yml`، ونفّذ أوامر هذه الصفحة من المجلد نفسه. واكتب كلمة مرورك في السطر الأول بحروف إنجليزية وأرقام فقط.

```sql
CREATE ROLE mijascope_reader LOGIN PASSWORD 'change-this-password';
ALTER ROLE mijascope_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE litellm TO mijascope_reader;
GRANT USAGE ON SCHEMA public TO mijascope_reader;
GRANT SELECT (date, api_key, model, model_group, spend,
    prompt_tokens, completion_tokens, api_requests, failed_requests)
  ON "LiteLLM_DailyUserSpend" TO mijascope_reader;
GRANT SELECT (team_id, date, api_key, model, model_group, spend,
    prompt_tokens, completion_tokens, api_requests, failed_requests)
  ON "LiteLLM_DailyTeamSpend" TO mijascope_reader;
GRANT SELECT (team_id, team_alias, spend, max_budget, budget_duration)
  ON "LiteLLM_TeamTable" TO mijascope_reader;
GRANT SELECT (team_id, team_alias, deleted_at)
  ON "LiteLLM_DeletedTeamTable" TO mijascope_reader;
GRANT SELECT (token, key_alias, key_name, team_id, created_at,
    expires, max_budget, budget_id, spend)
  ON "LiteLLM_VerificationToken" TO mijascope_reader;
GRANT SELECT (token, key_alias, key_name, team_id, created_at,
    expires, max_budget, budget_id, spend, deleted_at)
  ON "LiteLLM_DeletedVerificationToken" TO mijascope_reader;
GRANT SELECT (budget_id, max_budget)
  ON "LiteLLM_BudgetTable" TO mijascope_reader;
-- LiteLLM v1.104 or later. On an older release the rest
-- of this file fails, and the dashboard still works.
GRANT SELECT (total_response_time_ms, timed_requests)
  ON "LiteLLM_DailyUserSpend" TO mijascope_reader;
GRANT SELECT (total_response_time_ms, timed_requests)
  ON "LiteLLM_DailyTeamSpend" TO mijascope_reader;
```

ثم نفّذ هذا الأمر مرة واحدة، وغيّر مستخدم القاعدة واسمها إن كانا مختلفين عندك:

```sh
docker compose exec -T db \
  psql -U llmproxy -d litellm -v ON_ERROR_STOP=1 < reader.sql
```

يقرأ هذا الحساب الأعمدة المكتوبة فقط، فلا يصل إلى نصوص الأسئلة والإجابات ولا البريد الإلكتروني ولا مفاتيح مزودي النماذج. وعمود `token` فيه بصمة كل مفتاح كما يحفظها LiteLLM، لا المفتاح نفسه.

### 2. أضف مِجهَر إلى ملف compose

أضف هذا تحت `services:` بكلمة المرور نفسها:

```yaml
  mijascope:
    image: ghcr.io/xjoc/mijhar:v2.20.2
    restart: unless-stopped
    ports:
      - "127.0.0.1:8080:8080"
    environment:
      LITELLM_DB_URL: postgresql://mijascope_reader:change-this-password@db:5432/litellm
    volumes:
      - mijascope_data:/var/lib/mijhar
    depends_on:
      db:
        condition: service_healthy
```

وأضف هذا السطر تحت `volumes:` في آخر الملف:

```yaml
  mijascope_data:
```

ثم شغّله:

```sh
docker compose up -d mijascope
```

### 3. اربط القاعدة

يظهر مِجهَر بلغة متصفحك. إن ظهر لك بالإنجليزية فأنشئ الحساب بزر **Create admin account**، ثم اختر العربية من قائمة حسابك.

إن كان Docker على خادم بعيد فافتح إليه اتصال SSH من جهازك أولًا، وأبقِه مفتوحًا ما دمت تستعمل مِجهَر:

```sh
ssh -L 8080:localhost:8080 you@your-server
```

1. افتح `http://localhost:8080`. أدخل اسمك وبريدك وكلمة مرورك، واضغط **إنشاء حساب المدير**.
2. اضغط **أضف قاعدة بيانات**. اكتب **الاسم**، واختر **PostgreSQL** في **نوع القاعدة**.
3. اكتب `LITELLM_DB_URL` في **اسم متغير البيئة لرابط الاتصال**، واكتب `public` في **اسم المخطط (schema)**.
4. اضغط **أضف قاعدة بيانات** وانتظر رسالة **أُضيفت القاعدة، والاتصال ناجح**.

### 4. استورد اللوحة

1. نزّل الملف [litellm.json](ready/litellm.json).
2. اضغط **جديد** ثم **استيراد مسودة لوحة**.
3. اختر المشروع أو المجلد، ثم قاعدة LiteLLM. اضغط **فتح ملف JSON** واختر الملف الذي نزّلته.
4. اضغط **معاينة المسودة**. افتح كل سؤال مرة لترى الاستعلام الذي يشغّله. وبعد فتح آخر سؤال تستطيع الضغط على **موافقة وحفظ**.
5. تُفتح اللوحة بكل ما سجّله LiteLLM منذ بدايته. اختر فترة، مثل **آخر 30 يوماً**، واحفظ الصفحة في المفضلة.

## شاركها بلا تسجيل دخول

1. اختر الفترة التي تريد أن يراها غيرك. ولتعطي فريقًا أرقامه وحده، اكتب اسمه في **Team**. ثم افتح **مشاركة**.
2. فعّل خيار **أفهم أن أي شخص يملك الرابط سيرى هذه البيانات**، واضغط **إنشاء الرابط العام**.
3. انسخ الرابط فورًا، فهو يظهر مرة واحدة.

يعرض الرابط هذه اللوحة وحدها، بالفترة والفريق اللذين اخترتهما. وليست عليه كلمة مرور، فكل من يملكه يرى أسماء الفرق والمفاتيح والميزانيات. وتستطيع إلغاءه متى شئت.

يبدأ الرابط بالعنوان الذي فتحت به مِجهَر، فالرابط الذي تنشئه من `localhost` لا يفتح إلا على الجهاز نفسه. لتشاركه مع غيرك، شغّل مِجهَر أولًا [خلف HTTPS واضبط PUBLIC_URL](deploy/install.md#7-https)، ثم افتحه أنت أيضًا من ذلك العنوان.

## قبل أن تعتمد عليها

- جرّبناها يوم 30 ديسمبر 2026 مع LiteLLM v1.116.0 وPostgreSQL 16 ومِجهَر v2.20.2، على بوابة حقيقية بطلبات وهمية. وجاءت أرقام الإنفاق والطلبات والفشل [مطابقة لأرقام LiteLLM نفسه](https://github.com/XJOC/mijascope/actions/runs/52716871023).
- تعمل اللوحة مع الإصدارات الأقدم أيضًا، وجرّبنا منها v1.92.0. وقبل v1.104 تُظهر بطاقة **Slowest models** خطأ، لأن LiteLLM لم يكن يسجّل أوقات الرد، فاحذفها. لكن حدّث LiteLLM أولًا، فإصداراته منذ 18 ديسمبر [تسدّ ثغرات خطيرة](https://github.com/BerriAI/litellm/security/advisories).
- مع 502,160 صفًا في كل جدول من جداول LiteLLM اليومية، ظهرت أبطأ بطاقة في 0.21 ثانية.
- تُحسب الأيام بالتوقيت العالمي (UTC) كما يحفظها LiteLLM.
- اكتب اسم الفريق كاملًا في مرشّح **Team**، ولا فرق بين الحروف الكبيرة والصغيرة.
- يعرض جدول الميزانيات وجدول أحدث المفاتيح الوضع الآن، فلا يتغيّران بتغيير الفترة.
- لا تعرض اللوحة بعد إنفاق كل مستخدم أو كل عميل. إن احتجت رقمًا غير موجود، أو تعطّلت بطاقة مع إصدار جديد من LiteLLM، [فأخبرنا](https://github.com/XJOC/mijascope/issues).
