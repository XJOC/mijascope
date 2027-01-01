# لوحة تكاليف جاهزة لمنصة Dify

[English](dify.md)

اعرف كم تكلّفك تطبيقات Dify كلها معًا: أي تشغيل كان غاليًا، وأي نموذج استعمل، وأي خطوة يتكرر فشلها. استورد ملفًا واحدًا إلى مِجهَر فيقرأ قاعدة PostgreSQL التي يستعملها Dify نفسه، بحساب لا يستطيع تغيير شيء.

![لوحة تكاليف Dify في مِجهَر بتشغيلات وهمية](assets/dify-light.png)

مِجهَر أداة لوحات صغيرة مفتوحة المصدر، وتعمل في حاوية واحدة بجانب Dify.

## الأسئلة التي تجيب عنها

- كم كلّفتنا النماذج؟ وهل تزيد التكلفة؟
- أي التشغيلات أغلى؟ وكم خطوة نفّذ كل منها؟
- على أي التطبيقات والنماذج يذهب المال؟
- أي الخطوات تفشل أو تُعاد محاولتها؟
- أي التشغيلات أطول؟

تستطيع تصفية اللوحة بالتاريخ وبالتطبيق.

## شغّل مِجهَر بجانب Dify

كُتبت هذه الخطوات لمن يشغّل Dify بأداة Docker Compose وقاعدة PostgreSQL كما في دليله. نفّذ كل أوامر هذه الصفحة من مجلد `docker` في Dify.

### 1. أنشئ حسابًا للقراءة فقط

احفظ هذا النص في ملف باسم `reader.sql` في ذلك المجلد. واكتب كلمة مرورك في السطر الأول بحروف إنجليزية وأرقام فقط.

```sql
CREATE ROLE mijascope_reader LOGIN PASSWORD 'change-this-password';
ALTER ROLE mijascope_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE dify TO mijascope_reader;
GRANT USAGE ON SCHEMA public TO mijascope_reader;
GRANT SELECT (id, name) ON apps TO mijascope_reader;
GRANT SELECT (id, app_id, created_at, status, total_steps,
    elapsed_time, total_tokens, triggered_from)
  ON workflow_runs TO mijascope_reader;
GRANT SELECT (id, app_id, workflow_run_id, workflow_id, node_id,
    node_type, title, status, created_at, execution_metadata)
  ON workflow_node_executions TO mijascope_reader;
GRANT SELECT (id, app_id, workflow_run_id, created_at, status,
    invoke_from, provider_response_latency, message_tokens,
    answer_tokens, total_price, currency, model_provider, model_id)
  ON messages TO mijascope_reader;
-- How many times a step was retried, and nothing else about it.
CREATE FUNCTION mijascope_step_retries()
  RETURNS TABLE (app_id uuid, title text, created_at timestamp,
    retries integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT app_id, CAST(title AS text), created_at,
    COALESCE(json_array_length(
      CAST(process_data AS json) -> '__dify_retry_history'), 0)
  FROM public.workflow_node_executions
  WHERE process_data LIKE '%"__dify_retry_history"%'
$$;
REVOKE ALL ON FUNCTION mijascope_step_retries() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mijascope_step_retries()
  TO mijascope_reader;
-- The name of the model a step used, and nothing else about it.
CREATE FUNCTION mijascope_step_model(step uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT concat_ws('/', NULLIF(
    regexp_replace(j.model_provider, '^.*/', ''), ''), j.model_name)
  FROM public.workflow_node_executions s,
    json_to_record(CAST(NULLIF(s.process_data, '') AS json))
      AS j(model_provider text, model_name text)
  WHERE s.id = step
$$;
REVOKE ALL ON FUNCTION mijascope_step_model(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mijascope_step_model(uuid)
  TO mijascope_reader;
```

ثم نفّذ هذا الأمر مرة واحدة، وغيّر مستخدم القاعدة واسمها إن كانا مختلفين عندك:

```sh
docker compose exec -T db_postgres \
  psql -U postgres -d dify -v ON_ERROR_STOP=1 < reader.sql
```

يقرأ هذا الحساب الأعمدة المكتوبة فقط، فلا يصل إلى نصوص الأسئلة والإجابات ولا المدخلات والمخرجات ولا المستخدمين وبريدهم ولا مفاتيح مزودي النماذج.

يحفظ Dify اسم نموذج الخطوة وعدد محاولاتها في الحقل الذي فيه نص السؤال. لذلك يضيف الملف إلى القاعدة دالتين صغيرتين، تعطيان اسم النموذج وعدد المحاولات ولا شيء غيرهما.

### 2. أضف مِجهَر

احفظ هذا النص في ملف باسم `docker-compose.override.yaml` في المجلد نفسه، بكلمة المرور نفسها. يقرؤه Docker Compose مع ملف Dify الأصلي. وإن كان عندك ملف بهذا الاسم فأضف جزء `mijascope:` تحت `services:` فيه، و`mijascope_data:` تحت `volumes:`.

```yaml
services:
  mijascope:
    image: ghcr.io/xjoc/mijhar:v2.20.2
    restart: unless-stopped
    ports:
      - "127.0.0.1:8080:8080"
    environment:
      DIFY_DB_URL: postgresql://mijascope_reader:change-this-password@db_postgres:5432/dify
    volumes:
      - mijascope_data:/var/lib/mijhar
    depends_on:
      db_postgres:
        condition: service_healthy
volumes:
  mijascope_data:
```

ثم شغّله:

```sh
docker compose up -d mijascope
```

### 3. اربط القاعدة

إن كان Docker على خادم بعيد فافتح إليه اتصال SSH من جهازك أولًا، وأبقِه مفتوحًا ما دمت تستعمل مِجهَر:

```sh
ssh -L 8080:localhost:8080 you@your-server
```

يظهر مِجهَر بلغة متصفحك. إن ظهر لك بالإنجليزية فأنشئ الحساب بزر **Create admin account**، ثم اختر العربية من قائمة حسابك.

1. افتح `http://localhost:8080`. أدخل اسمك وبريدك وكلمة مرورك، واضغط **إنشاء حساب المدير**.
2. اضغط **أضف قاعدة بيانات**. اكتب **الاسم**، واختر **PostgreSQL** في **نوع القاعدة**.
3. اكتب `DIFY_DB_URL` في **اسم متغير البيئة لرابط الاتصال**، واكتب `public` في **اسم المخطط (schema)**.
4. اضغط **أضف قاعدة بيانات** وانتظر رسالة **أُضيفت القاعدة، والاتصال ناجح**.

### 4. استورد اللوحة

1. نزّل الملف [dify.json](ready/dify.json).
2. اضغط **جديد** ثم **استيراد مسودة لوحة**.
3. اختر المشروع أو المجلد، ثم قاعدة Dify. اضغط **فتح ملف JSON** واختر الملف الذي نزّلته.
4. اضغط **معاينة المسودة**. افتح كل سؤال مرة لترى الاستعلام الذي يشغّله. وبعد فتح آخر سؤال تستطيع الضغط على **موافقة وحفظ**.
5. تُفتح اللوحة بكل التشغيلات التي ما زال Dify يحفظها. اختر فترة، مثل **آخر 30 يوماً**، واحفظ الصفحة في المفضلة.

## شاركها بلا تسجيل دخول

1. اختر الفترة التي تريد أن يراها غيرك. ولتعرض تطبيقًا واحدًا، اكتب اسمه في **App**. ثم افتح **مشاركة**.
2. فعّل خيار **أفهم أن أي شخص يملك الرابط سيرى هذه البيانات**، واضغط **إنشاء الرابط العام**.
3. انسخ الرابط فورًا، فهو يظهر مرة واحدة.

يعرض الرابط هذه اللوحة وحدها، بالفترة والتطبيق اللذين اخترتهما. وليست عليه كلمة مرور، فكل من يملكه يرى أسماء التطبيقات والخطوات والنماذج وتكاليفها. وتستطيع إلغاءه متى شئت.

يبدأ الرابط بالعنوان الذي فتحت به مِجهَر، فالرابط الذي تنشئه من `localhost` لا يفتح إلا على الجهاز نفسه. لتشاركه مع غيرك، شغّل مِجهَر أولًا [خلف HTTPS واضبط PUBLIC_URL](deploy/install.md#7-https)، ثم افتحه أنت أيضًا من ذلك العنوان.

## قبل أن تعتمد عليها

- جرّبناها يوم 31 ديسمبر 2026 مع Dify 1.21.1 وPostgreSQL 15 ومِجهَر v2.20.2، على تطبيقات حقيقية في Dify تتصل بخادم نماذج وهمي. و[طابقت كل بطاقة](https://github.com/XJOC/mijascope/actions/runs/52906790551) حسابًا مستقلًا، وطابقت أعداد الرموز (tokens) في كل تطبيق مخططات Dify نفسها.
- **لا يسجّل Dify تكلفة المحاولة التي فشلت أو أُعيدت.** تعدّ اللوحة هذه المحاولات، لكن تكلفتها ليست فيها، فقد تكون فاتورة مزود النماذج أعلى.
- لا يُجمع الدولار واليوان (RMB) في رقم واحد. أما مخطط Dify لتطبيق المحادثة فيجمعهما، فقد يختلف رقمه عن رقم اللوحة. ولا يعرض مخطط التكلفة اليومية إلا هاتين العملتين.
- مع 509,866 خطوة مسجّلة، ظهرت أبطأ بطاقة في 1.7 ثانية. وكانت أسئلتنا قصيرة، فمع الأسئلة الطويلة يتأخر جدول الخطوات المُعادة أكثر.
- تُحسب الأيام بالتوقيت العالمي (UTC). وتدخل في الأرقام التشغيلات التجريبية من محرّر Dify، أما مخططات Dify نفسها فلا تحسبها.
- اكتب اسم التطبيق كاملًا في مرشّح **App**، ولا فرق بين الحروف الكبيرة والصغيرة.
- لم نجرّب بعد قواعد المعرفة ولا عقد Agent ولا التطبيقات المستعملة أدواتٍ داخل غيرها. إن كنت تستعملها ورأيت رقمًا غريبًا، أو احتجت رقمًا غير موجود، [فأخبرنا](https://github.com/XJOC/mijascope/issues).

## إزالتها

نفّذ هذا الأمر أولًا، ثم احذف الأسطر التي أضفتها إلى ملف `docker-compose.override.yaml`:

```sh
docker compose rm -sf mijascope
```

ثم احفظ هذه الأسطر في ملف باسم `remove.sql`، وهي تزيل حساب القراءة ودالتيه:

```sql
DROP FUNCTION mijascope_step_retries();
DROP FUNCTION mijascope_step_model(uuid);
DROP OWNED BY mijascope_reader;
DROP ROLE mijascope_reader;
```

ونفّذها بأمر الخطوة الأولى، واكتب فيه `remove.sql` مكان `reader.sql`.
