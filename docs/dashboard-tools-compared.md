# Which dashboard tool fits your server? Five of them, measured

[العربية](dashboard-tools-compared.ar.md)

We installed five open-source dashboard tools on identical new servers, each by its own instructions, and measured what they need before you connect any data. One of them, MijaScope, is ours, so the script, its runs and every reading are public.

- Choose **Grafana** to follow metrics, logs and traces over time.
- Choose **Superset** if your data sits in many kinds of databases and someone can look after five containers. Give it 2 GB of memory or more.
- Choose **Metabase** if people who do not write SQL ask questions of many kinds of databases. Give it at least 2 GB.
- Choose **Redash** if your team writes its own queries, for databases and for other services. Give it 4 GB.
- Choose **MijaScope** if your data is in MySQL, MariaDB, PostgreSQL or SQLite and your server is small. It is also the newest of the five: its first release came out in December 2026.

## What we measured

These were the newest releases on December 29, 2026. Each figure is the median of five runs, each on a new machine with 4 processors and 16 GB of memory, with the lowest and highest in brackets.

| | Download | First start | Memory at rest | Containers | In `docker stats` |
| --- | ---: | ---: | ---: | ---: | ---: |
| MijaScope v2.20.2 | **17.7 MB** | **0.24 s** (0.19–0.35) | **16.6 MB** (16.4–16.9) | 1 | 8.5 MB (4.6–8.8) |
| Grafana 13.4.1 | **517 MB** | **4.5 s** (3.9–6.4) | **794 MB** (777–808) | 1 | 263 MB (246–281) |
| Superset 6.1.0 | **979 MB** | **48.0 s** (37.6–50.2) | **1,023 MB** (1,022–1,024) | 5 | 1,008 MB (1,003–1,008) |
| Metabase v0.66.3.5 | **867 MB** | **42.8 s** (32.5–48.0) | **1,932 MB** (1,898–2,357) | 1 | 1,936 MB (1,902–2,364) |
| Redash 26.9.0 | **781 MB** | **24.2 s** (16.7–24.8) | **3,068 MB** (3,068–3,069) | 8 | 3,064 MB (3,063–3,065) |

Memory at rest counts everything that the tool's processes hold, program files included. `docker stats` leaves out most files that Linux can drop when it needs the room, so MijaScope and Grafana look much lighter there.

### On a server with 1 or 2 GB of memory

| First start | 2 GB, 1 processor | 1 GB, 1 processor |
| --- | ---: | ---: |
| MijaScope | **0.21 s** (0.18–0.34) | **0.20 s** (0.18–0.26) |
| Grafana | **3.8 s** (3.0–4.5) | **4.8 s** (3.2–7.8) |
| Superset | **57.2 s** (55.4–85.9) | **55.9 s** (54.8–90.5) |
| Metabase | **87.0 s** (73.3–113.1) | **did not start** |
| Redash | **77.2 s** (66.5–108.9) | **did not start** |

On 1 GB, Metabase ran out of Java heap space and stopped in all five runs. Redash did not answer within 15 minutes, because Linux kept stopping its processes for lack of memory. Superset answered, but Linux stopped five or six of its processes in each run. On 2 GB all five started, and Redash still lost 29 to 41 processes in each run.

For daily work, the makers of these tools ask for more room than an empty installation takes. Grafana needs [at least 512 MB, and 2 to 4 GB for a small team](https://grafana.com/docs/grafana/latest/setup-grafana/installation/). Metabase needs [at least 1 GB](https://www.metabase.com/learn/metabase-basics/administration/administration-and-operation/metabase-in-production), and Redash [at least 4 GB](https://redash.io/help/open-source/setup/). Superset administrators report [8 GB for a moderate size](https://superset.apache.org/user-docs/faq/).

## Where each one does more

- **Grafana** is built for [metrics, logs and traces](https://grafana.com/docs/grafana/latest/introduction/), and reads [MySQL and PostgreSQL](https://grafana.com/docs/grafana/latest/datasources/) without a plugin.
- **Superset** supports [85 databases](https://superset.apache.org/user-docs/databases/), though not all of them equally well, and can [limit the rows that each role sees](https://superset.apache.org/admin-docs/security/).
- **Metabase** lets people [ask questions without SQL](https://www.metabase.com/docs/latest/questions/query-builder/editor), and maintains drivers for [18 databases](https://www.metabase.com/docs/latest/databases/connecting#connecting-to-supported-databases).
- **Redash** reads [48 data sources](https://redash.io/help/data-sources/querying/supported-data-sources), most of them [in their own query language](https://redash.io/help/user-guide/querying/writing-queries/).
- **MijaScope** is a single executable with an Arabic interface laid out from right to left, and it can [bring questions and dashboards over from Metabase](deploy/metabase-en.md). It reads four kinds of databases, and its visual builder works with MySQL and MariaDB only.

## How we measured

We took the four open-source tools with the most stars on GitHub that run on your own server and build dashboards from your database without programming, and added ours. Every run had its own GitHub-hosted Ubuntu 24.04 machine. The tools ran one after the other, in an order that changed with each run, and each was removed before the next one started. Settings were the ones each tool ships with.

- **MijaScope**, **Grafana** and **Metabase** ran from their Docker images, as in the quick start of [Grafana](https://grafana.com/docs/grafana/latest/setup-grafana/installation/docker/) and [Metabase](https://www.metabase.com/docs/latest/installation-and-operation/running-metabase-on-docker).
- **Redash** was installed by [its setup script](https://github.com/getredash/setup).
- **Superset** ran from [its Docker Compose file](https://superset.apache.org/admin-docs/installation/docker-compose), which its team does not recommend for production. We left out the sample dashboards, so it started sooner.

What the figures mean:

- **Download** adds up the compressed layers in the registry for amd64. One MB is 1,000,000 bytes.
- **First start** begins with the command that starts the tool, with its images already on the machine, and ends when its health address answers 200. For Superset and Redash it includes preparing their own database.
- **Memory at rest** is read two minutes later, with nobody signed in. A part that several processes share counts once. One MB is 1,000,000 bytes here too. The file with all readings gives memory in MiB, the unit of `docker stats`.
- **The small servers** were limits on the same machines: one processor, and 1 or 2 GB for all containers of a tool together, without swap. A real server of that size also has to hold Linux and Docker, so it has less to give.

[All 75 readings](dashboard-tools-compared.csv) · [The runs on GitHub](https://github.com/XJOC/mijascope/actions/runs/52600862670) · [Measuring script](../scripts/compare-tools.mjs) · [Workflow](../.github/workflows/compare-tools.yml)

To repeat a run, use a Linux machine that you can throw away, with Docker and Node.js 22:

```sh
sudo "$(which node)" scripts/compare-tools.mjs 1 whole
```

Replace `whole` with `2g` or `1g` for the small servers.

## What this does not show

We did not measure queries, charts, many people working at once, or a server that has been busy for days. How long a dashboard takes to open we measured [for MijaScope and Metabase only](metabase-comparison.md). We tuned nothing either: an experienced administrator can run Superset and Redash with fewer processes. Grafana starts all 15 of its data source plugins. With only the Prometheus one it held 392 MB of memory in [three more runs](https://github.com/XJOC/mijascope/actions/runs/52695909254), and with only the MySQL one 379 MB in [another](https://github.com/XJOC/mijascope/actions/runs/52694886746). The tables say what each tool takes to run as its makers hand it over, and nothing about which one answers a question sooner. Test that with your own database.

*Measured by the MijaScope project. Grafana, Apache Superset, Metabase and Redash belong to their owners, who have no part in this project.*
