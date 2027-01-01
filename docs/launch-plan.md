# خطة تسويق مِجهَر (MijaScope)

الهدف حتى نهاية يناير ٢٠٢٧: خمسة أشخاص من خارج المشروع يبني كل منهم لوحة على بياناته، ويخبرنا أين تعثّر. النجوم والزيارات وسيلة لا هدف. الميزانية صفر ريال. [قرار التسمية في خطة المشروع](../PROJECT_PLAN.md)

## الرسالة

> **Your company's numbers, without the wait.** Connect your database, build a dashboard, and share it with your whole team. MijaScope is a free, open-source dashboard tool, and a server at $5 a month is enough to start.

> **أرقام شركتك بلا انتظار.** اربط قاعدة بياناتك، وابنِ لوحتك، وشاركها مع من تشاء من فريقك. مِجهَر أداة لوحات مجانية مفتوحة المصدر، ويكفيك للبدء خادم بخمسة دولارات في الشهر.

غيّرناها في ٣٠ ديسمبر بملاحظة المالك: كانت «لوحات بياناتك في 18 ميجا»، ولا يفهمها من لم يجرّب أداة مثل Metabase. نبدأ بما يكسبه القارئ، ثم نقول إنه مجاني وخفيف، ونذكر Metabase بعد ذلك لمن يعرفه.

نثبتها بأربعة أشياء، ولا ننشر رقمًا من خارج صفحتي المقارنة: [مع Metabase](metabase-comparison.ar.md)، و[مع أربع أدوات](dashboard-tools-compared.ar.md):

1. تُفتح اللوحة أسرع: 2.1 ثانية في أول زيارة مقابل 3.7 في Metabase، و4.8 مقابل 9.7 حين يفتحها خمسة أشخاص معًا. وفي الزيارات التالية يتقارب الاثنان، ونقول ذلك.
2. يعمل على خادم بذاكرة 1 GB، حيث نفدت ذاكرة Metabase. ويؤجَّر خادم كهذا بنحو خمسة دولارات في الشهر.
3. أول تشغيل والذاكرة وحجم التنزيل، مقيسة على أجهزة نظيفة وبطريقة يستطيع أي شخص تكرارها.
4. واجهة عربية مصمّمة من اليمين إلى اليسار.

نقول إن لوحاتنا تُفتح أسرع، ولا نقول إن استعلاماتنا أسرع، فالقاعدة نفسها تجيب الأداتين. ونذكر ما يتفوّق فيه Metabase قبل أن يسألنا أحد. وفي قوائم GitHub نكتب وصفًا لا شعارًا، لأن مشرفيها يرفضون ما يشبه الإعلان.

## الترتيب

| | الخطوة | متى |
| --- | --- | --- |
| ١ | رسالة واحدة في الموقع وصفحتي المشروع، وصفحة عربية تقرؤها محركات البحث | ٢٩ ديسمبر، وتغيّرت الرسالة في ٣٠ ديسمبر |
| ٢ | أول دخول ناجح لمن يفتح مِجهَر بعنوان خادمه بلا HTTPS | ٢٩ ديسمبر، في [٢٫٢٠٫١](releases/v2.20.1.md) |
| ٣ | صفحة «مِجهَر أم Metabase؟» في الموقع بلغتين، لمن يبحث عن بديل خفيف أو عن تشغيل Metabase على خادم صغير. لا يجد اليوم إلا شكاوى وصفحات استضافة | ٢٩ ديسمبر |
| ٤ | [قياس خمس أدوات لوحات](dashboard-tools-compared.md) على الخوادم نفسها، بسكربت يستطيع أي شخص تشغيله. بهذا عرّف ripgrep نفسه، ولم نجد مقارنة منشورة تقيس هذه الأدوات. الإنجليزية أولًا | ٣٠ ديسمبر، في [الموقع](https://mijascope.pages.dev/compare/) |
| ٥ | طريق بلا توقف من أول دخول إلى أول لوحة على بيانات الزائر، فهو الهدف نفسه. كان ينقطع في [أربعة مواضع](tracks/first-dashboard.md) | ٢٩ ديسمبر، في [٢٫٢٠٫٢](releases/v2.20.2.md) |
| ٦ | المجتمعات التقنية العربية، فالواجهة العربية أوضح ما نتميز به فيها | بعد الخطوة ٥ |
| ٧ | أدلة التثبيت بضغطة، والتفصيل أدناه | أُرسلت خمسة طلبات في ٢٩ ديسمبر. قُبل اثنان في اليوم نفسه: TrueNAS ومتجر okxlin، وننتظر الثلاثة |
| ٨ | لوحات جاهزة لبرامج يستعملها الناس فعلًا، والتفصيل أدناه. من عنده البرنامج عنده البيانات والسؤال، وينقصه وقت البناء | منذ ٣٠ ديسمبر |
| ٩ | Show HN بكلمات المالك وحسابه، ثم مجتمعات الاستضافة الذاتية بشروطها أدناه | يوم يتفرغ فيه للرد |

## أدلة التثبيت بضغطة

من يستعملها يدير خادمه بنفسه ويجرّب أدوات جديدة، وهو أقرب الناس إلينا. نقدّم لكل منصة طلبًا واحدًا بعد تجربته، ونذكر فيه ما لم نجرّبه.

| المنصة | الحال |
| --- | --- |
| Railway | [قالبنا](https://railway.com/deploy/lTDRkt) يعمل منذ ٣٠ ديسمبر، ويشغّل مِجهَر على الإنترنت بضغطة وبلا مقابل. جرّبناه بتثبيت حقيقي، وجرّبنا الدخول والقاعدتين [على أجهزة GitHub](https://github.com/XJOC/mijascope/actions/runs/52702245533). زره في الموقع وصفحتي المشروع. بقي إدراجه في سوق Railway، وتشترط له توثيق حسابنا بحساب GitHub. وتعهّدنا لها أن نرد على من يستعمله |
| Easypanel | [أُرسل](https://github.com/easypanel-io/templates/pull/1802)، وحُدّث إلى ٢٫٢٠٫٢. تدمج على دفعات بعد نحو أسبوع |
| Dokploy | [أُرسل](https://github.com/Dokploy/templates/pull/1763) بعد تجربته على Dokploy حقيقي، ورُفض في ٣١ ديسمبر: يقبلون المشاريع المعروفة التي لها مستخدمون. نعيد الطلب حين يزيد مستخدمونا |
| TrueNAS | [دُمج](https://github.com/truenas/apps/pull/7181) في ٢٩ ديسمبر، وهو في فهرسها بالإصدار ٢٫٢٠٫٢. روبوتها يرفع الإصدار وحده. ننبّه مراجعها حين يصدر الأمر [`mijhar healthcheck`](tracks/healthcheck.md) الذي طلبه |
| Arcane | [قُبل](https://github.com/getarcaneapp/templates/pull/222) في ٣٠ ديسمبر، وصار في سجل قوالبها الذي فيه ١٤٠ قالبًا. جرّبناه قبل إرساله داخل Arcane 3.5.1. القالب يستعمل وسم `latest`، فكل إصدار يصل مستخدميه وحده |
| متجر conversun لنظام fnOS | [أُرسل](https://github.com/conversun/fnos-apps/issues/411) في ٣٠ ديسمبر بعد تشغيله كما يشغّل fnOS تطبيقاته، على x86 وARM. [أضافه صاحب المتجر](https://github.com/conversun/fnos-apps/releases/tag/mijascope/v2.20.2) في اليوم نفسه بعد تجربته على جهاز fnOS بمعالج x86. متجر صيني غير رسمي فيه ألف نجمة |
| Unraid | الإعداد جاهز، وجُرّب أمره بالصورة المنشورة لا على Unraid نفسه. يقدّم صاحب التطبيق تطبيقه من [موقعهم](https://ca.unraid.net/submit) بحساب عندهم وموافقة على شروطهم، فيحتاج إلى المالك |
| متجر okxlin للوحة 1Panel | [دُمج](https://github.com/okxlin/appstore/pull/10964) في ٢٩ ديسمبر بعد تثبيته من شاشات 1Panel 2.6.2. متجر غير رسمي يستعمله كثير من مستخدمي اللوحة في الصين، وروبوته يرفع الإصدار وحده |
| Runtipi | متجرها الرسمي لا يستقبل تطبيقات جديدة، وتحيل المطورين إلى متاجر المجتمع |
| CasaOS وCosmos وUmbrel | لا تدمج من خارج فريقها إلا نادرًا، أو تطلب انتشارًا سابقًا، فنؤجلها |
| Coolify وCapRover وPortainer | تشترط نجومًا أو عمرًا لم نبلغهما |

## أدلة المشاريع

| الدليل | الحال |
| --- | --- |
| [OSSDrop](https://ossdrop.com/tool/mijascope) | يظهر فيه مِجهَر منذ مساء ٢٩ ديسمبر |
| [awesome-mysql](https://github.com/shlomi-noach/awesome-mysql) | [أُرسل](https://github.com/shlomi-noach/awesome-mysql/pull/241) إلى قسم المشاريع الناشئة، لأننا لا نعرف بعد من يستعمل مِجهَر في عمله. وافق عليه أحد مشرفي القائمة في ٢٩ ديسمبر، وبقي الدمج |
| [data-engineer-handbook](https://github.com/DataExpert-io/data-engineer-handbook) | [أُرسل](https://github.com/DataExpert-io/data-engineer-handbook/pull/448) في ٢٩ ديسمبر بجانب Metabase وSuperset. ٤٥ ألف نجمة، ويدمج من الخارج خلال أسبوع إلى ثلاثة غالبًا |
| [awesome-bigdata](https://github.com/oxnr/awesome-bigdata) | [أُرسل](https://github.com/oxnr/awesome-bigdata/pull/440) في ٢٩ ديسمبر. يدمج خلال تسعة أيام غالبًا |
| [awesome-selfhost-docker](https://github.com/hotheadhacker/awesome-selfhost-docker) و[awesome-data-analysis](https://github.com/PavelGrigoryevDS/awesome-data-analysis) | أُرسل [الأول](https://github.com/hotheadhacker/awesome-selfhost-docker/pull/131) و[الثاني](https://github.com/PavelGrigoryevDS/awesome-data-analysis/pull/185) في ٢٩ ديسمبر. يدمجان على دفعات متباعدة |
| [awesome-mariadb](https://github.com/Vettabase/awesome-mariadb) | [أُرسل](https://github.com/Vettabase/awesome-mariadb/pull/66) في ٣٠ ديسمبر. قائمة صغيرة، لكن قرّاءها يستعملون MariaDB |
| [awesome-nocode-lowcode](https://github.com/kairichard/awesome-nocode-lowcode) | [قُبل](https://github.com/kairichard/awesome-nocode-lowcode/pull/467) في ٣٠ ديسمبر خلال ساعات. قائمة أدوات بلا كود لها ١٢٠٠ نجمة |
| awesome-mlops وawesome-rust-apps | أُرسل [الأول](https://github.com/kelvins/awesome-mlops/pull/407) و[الثاني](https://github.com/jaywcjlove/awesome-rust-apps/pull/130) في ٣٠ ديسمبر، وقُبل الثاني في اليوم نفسه |
| نشرات صينية: OpenGithubs وruanyf وHelloGitHub | أُرسلت [الأولى](https://github.com/OpenGithubs/weekly/pull/564) و[الثانية](https://github.com/ruanyf/weekly/issues/16520) و[الثالثة](https://github.com/521xueweihan/HelloGitHub/issues/5545) في ٣٠ ديسمبر، وقُبلت الأولى في اليوم نفسه. نعطي قرّاءها رابط GitHub، لأن عنوان موقعنا يتعثر كثيرًا في الصين |
| [awesome-postgres](https://github.com/dhamaniasad/awesome-postgres) | يشترط أداة معروفة ومستعملة، فنؤجله |
| [LibHunt](https://www.libhunt.com/r/mijhar) | قُبل في ٣٠ ديسمبر، ويظهر فيه MijaScope بجانب Metabase |
| [DevHunt](https://devhunt.org) | في الطابور المجاني منذ ٣٠ ديسمبر، وأمامه أكثر من ١٣ ألف أداة. الدور السريع بمال، فلا ننتظر منه شيئًا |
| [OpenAlternative](https://openalternative.co/submit) | يشترط ٢٥٠ نجمة لمشروع عمره أقل من ستة أشهر، ونطاقًا يخص المنتج. نؤجله |
| [awesome-selfhosted](https://github.com/awesome-selfhosted/awesome-selfhosted-data) | يقبل مشروعًا مضت أربعة أشهر على أول إصدار له. ويكتب طلبه شخص بنفسه، فلا نجهّز نصه بالذكاء الاصطناعي. موعدنا من ٨ أبريل ٢٠٢٧ بيد المالك |
| [awesome-sqlite](https://github.com/planetopendata/awesome-sqlite) | [أُرسل](https://github.com/planetopendata/awesome-sqlite/pull/119) في ٣٠ ديسمبر. يقبل الجديد بلا شروط، ويدمج على دفعات |
| [awesome-data-engineering](https://github.com/igorbarinov/awesome-data-engineering) | يشترط مشروعًا مضى عليه ٣٠ يومًا، وله إصدارات بسجل تغييرات. موعدنا من ٦ يناير ٢٠٢٧ |
| [awesome-dataviz](https://github.com/hal9ai/awesome-dataviz) | يشترط ٥٠ نجمة، أو ٢٠ نجمة مع عمر ثلاثة أشهر |
| [awesome-rust](https://github.com/rust-unofficial/awesome-rust) | يشترط ٥٠ نجمة أو ٢٠٠٠ تنزيل |
| [awesome-datascience](https://github.com/academic/awesome-datascience) | يطلب مقابلًا ماليًا من كل مشروع يسوّق لنفسه، فلا نرسل إليه |
| Awesome Analytics وAwesome Dashboard وAlternativeTo وOpenSourceAlternative.to وselfh.st | أُرسل إليها، وننتظر الرد دون إعادة الإرسال |

## أصحاب قواعد البيانات

من يقرأ توثيق قاعدته أو مدونتها يبحث عن أداة تعمل معها، وعنده البيانات. لذلك نجرّب مِجهَر على القاعدة نفسها قبل أن نكتب إلى أصحابها، ونذكر ما لم يعمل.

| الجهة | الحال |
| --- | --- |
| DoltHub | [عرضت](https://github.com/dolthub/docs-2/pull/310) في ٣٠ ديسمبر أن تكتب عنا مقالًا في مدونتها ثم تربطه من توثيقها، ودعت المالك إلى Discord ليعرّف بنفسه. أرسلنا لوحة على تاريخ قاعدة Dolt بصورتها واستعلاماتها وسكربتها، ولها [صفحة في موقعنا](https://mijascope.pages.dev/dolt/) |
| Percona | [أُرسل](https://github.com/percona/community/pull/1404) في ٣٠ ديسمبر إلى مدونة مجتمعهم مقال: كم تأخذ أداة اللوحات من ذاكرة خادم MySQL |
| توثيق MariaDB | [قُبلت](https://github.com/mariadb-corporation/mariadb-docs/pull/1935) صفحتنا في ٣٠ ديسمبر، [وهي منشورة](https://mariadb.com/docs/server/clients-and-utilities/graphical-and-enhanced-clients/mijascope) في قسم البرامج الخارجية. نحدّثها حين تُنشر القواعد الجديدة |
| توثيق YugabyteDB | [أُرسلت](https://github.com/yugabyte/yugabyte-db/pull/42117) صفحتنا في ٣٠ ديسمبر بعد تجربة الإصدار المنشور. لا تُراجع قبل توقيع اتفاقية المساهمين |

وجرّبنا الإصدار ٢٫٢٠٫٢ في ٣٠ ديسمبر على ١٧ قاعدة أخرى تتكلم لغة MySQL أو PostgreSQL، [في تشغيل واحد](https://github.com/XJOC/mijascope/actions/runs/52687448851):

- نجحت الخطوات كلها على OceanBase وVitess وTimescaleDB وParadeDB وCitus.
- نجح بعضها على TiDB وMatrixOne وApache Doris وCockroachDB وCedarDB.
- لم يتصل بـStarRocks وDatabend وGreptimeDB وQuestDB وCrateDB وRisingWave وMaterialize.

لا نكتب إلى أصحاب قاعدة قبل أن تنجح الخطوات كلها عليها. وتوثيق CrateDB يمنع الطلبات المكتوبة بالذكاء الاصطناعي، فلا نرسل إليه.

## لوحات جاهزة لبرامج مشهورة

نعطي من يشغّل البرنامج ملفًا واحدًا يستورده فيرى أرقامه، ولكل برنامج صفحة في الموقع بخطواته. ثم ننشر مرة واحدة حيث يسأل أصحابه، ونقول إن المشروع مشروعنا وإن مساعد ذكاء اصطناعي كتب ونفّذ. لا ننشر قبل أن تُجرَّب اللوحة على البرنامج نفسه، ولا أكثر من مجتمعين في اليوم.

| البرنامج | من يطلبه | الحال |
| --- | --- | --- |
| [LiteLLM](https://mijascope.pages.dev/litellm/)، ٦٦ ألف نجمة | سؤال مفتوح عن [لوحة تكاليف لمن لا حساب له](https://github.com/BerriAI/litellm/discussions/18823)، وآخر عن [تقرير إنفاق بلا رخصة المؤسسات](https://github.com/BerriAI/litellm/discussions/39018) | نُشرت في ٣١ ديسمبر: [منشور في قسم Show and tell](https://github.com/BerriAI/litellm/discussions/62777)، ثم [رد على السؤال المفتوح](https://github.com/BerriAI/litellm/discussions/18823#discussioncomment-20934866) |
| [GLPI](https://mijascope.pages.dev/glpi/) | نُزّلت [إضافته الرسمية لـMetabase](https://github.com/pluginsGLPI/metabase/releases) نحو ٢٠٣ آلاف مرة | جاهزة. منتداهم يحتاج حسابًا ويمنع الإعلان، فتصل الصفحة إلى الناس من البحث |
| [Dify](https://mijascope.pages.dev/dify/)، ١٦٤ ألف نجمة | سؤال فيه ١٢ تعليقًا: [كيف تتابعون تكلفة الوكلاء؟](https://github.com/langgenius/dify/discussions/43595) | نُشرت في ١ يناير: [منشور في قسم Show and tell](https://github.com/langgenius/dify/discussions/49985)، ثم [رد على السؤال](https://github.com/langgenius/dify/discussions/43595#discussioncomment-20970022) |
| [Snipe-IT](https://mijascope.pages.dev/snipe-it/)، ١٥ ألف نجمة | طلب فيه ٢٨ تعليقًا: [فتح اللوحة لمن ليس مديرًا](https://github.com/grokability/snipe-it/issues/12190) | نُشرت في ١ يناير: [منشور في قسم Show and tell](https://github.com/grokability/snipe-it/discussions/20390) |
| Firefly III | سأل أصحابه أكثر من مرة عن ربطه بأداة لوحات | لا نكتب لهم: [قواعدهم](https://docs.firefly-iii.org/explanation/contributing/) تمنع ما تكتبه البرامج الآلية |
| n8n | يستعمله كثيرون | مجتمعه يحذف ما يكتبه الذكاء الاصطناعي، فلا ننشر فيه |

## حساب X

قرار المالك في ٣٠ ديسمبر: يكون الحساب حاضرًا بين أصحاب قواعد البيانات. نتابع من يكتب فيها، ونرد حين يكون عندنا ما يفيد السائل، ونقول في كل رد يذكر MijaScope إنه مشروعنا. لا نكرر ردًا، ولا نتابع أو نرد آليًا.

## ما نتوقف عنه

- النشر في مجتمعات لا تختار أدوات لوحات البيانات، مثل نقاشات Chart.js وTailwind.
- مقالات Gist المتكررة، والأدلة الصغيرة التي لا يزورها أحد.
- الإعلان في This Week in Rust. لا يستقبل تحديثات المشاريع ولا المقالات المكتوبة بالذكاء الاصطناعي.

## قواعد النشر

- نقرأ قواعد كل مجتمع قبل المشاركة، ولا نطلب تصويتًا، ونفصح عن صلتنا بالمشروع.
- يمنع [Hacker News](https://news.ycombinator.com/newsguidelines.html) النص المولّد والنشر الآلي. يكتب المالك منشوره بنفسه، ونجهّز له الحقائق وإجابات الأسئلة المتوقعة.
- لا نطلب بيانات أي فريق أو مفاتيحه عند المساعدة في النقل.
- [dev.to](https://dev.to/devteam/guidelines-for-ai-assisted-articles-on-dev-17n6) لا يقبل أن يروّج مقال كُتب بمساعدة الذكاء الاصطناعي لمنتج كاتبه، ولا تعليقات مكتوبة به. ننشر فيه درسًا يفيد القارئ، بلا إعلان. أولها في ٣٠ ديسمبر: [ثلاث طرق أخطأنا بها في قياس ذاكرة الحاويات](https://dev.to/xjoc/three-ways-we-measured-docker-container-memory-wrong-410i)، وكتبنا فيه أن وكيل ذكاء اصطناعي كتبه. والثاني في اليوم نفسه: [تضاعفت ذاكرة Grafana تقريبًا، وإعداد واحد يعيدها](https://dev.to/xjoc/grafanas-memory-at-rest-nearly-doubled-since-131-one-setting-takes-it-back-4j29)، وأبلغنا [أصحاب Grafana](https://github.com/grafana/grafana/issues/141340) بما قسناه قبل نشره.
- نفصح عن استعمال الذكاء الاصطناعي حيث يُطلب ذلك. [r/opensource](https://helpnetsecurity.com/2026/10/26/reddit-r-opensource-ai-ban) مغلق لنا، فهو يمنع منذ أكتوبر أي مشروع استعمله، ويشترط عمر سنة.
- مجتمع selfhosted في Lemmy [يقبل هذه المشاريع](https://lemmy.world/post/49151085) بوسم `[AIP]` وبيان المراحل التي استُعمل فيها الذكاء الاصطناعي، من [حساب عمره ٣٠ يومًا](https://lemmy.world/post/48725669).
- لم نقرأ قواعد r/selfhosted بعد، فلا ننشر فيه قبل قراءتها.

## كيف نعرف أنها تنجح؟

نسجّل كل أسبوع: مصادر زيارات GitHub، والموقع بينها منذ أن صار يرسل اسمه، والنجوم، وتنزيلات الإصدارات، والبلاغات من أشخاص لا نعرفهم. وتسأل خطوات التثبيت كل قارئ أين توقف، ليصل جوابه بلاغًا على GitHub. التنزيل ليس مستخدمًا. إن مر أسبوعان على خطوة بلا بلاغ واحد من خارج المشروع، غيّرنا القناة لا عدد المنشورات.
