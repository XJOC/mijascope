# MijaScope or Metabase? Speed and memory, measured

[العربية](metabase-comparison.ar.md)

MijaScope is a light, open-source alternative to Metabase. Choose **MijaScope** if your data lives in MySQL, MariaDB, PostgreSQL or SQLite and you want dashboards that open fast on a small server. Its Arabic interface is laid out from right to left. Choose **Metabase** if you need any of [its other databases](https://www.metabase.com/docs/latest/databases/connecting#connecting-to-supported-databases), row-level security, or a product with years of use behind it. We also [measured Grafana, Superset and Redash](dashboard-tools-compared.md).

## What we measured

How long a dashboard takes to open, and what each tool needs to run. We took the newest release of each on December 29 and 30, 2026. Every figure is a median, with the lowest and highest reading in brackets.

| Until all eight cards are ready | MijaScope v2.20.2 | Metabase v0.66.4.1 |
| --- | ---: | ---: |
| First visit, 10 Mbit/s connection | **2.12 s** (1.98–2.37) | **3.69 s** (3.52–4.32) |
| Later visit, 10 Mbit/s connection | **1.63 s** (1.49–1.88) | **1.80 s** (1.67–2.30) |
| First visit, browser on the server | **1.61 s** (1.49–1.95) | **2.23 s** (1.97–2.93) |
| Later visit, browser on the server | **1.56 s** (1.43–1.81) | **1.78 s** (1.62–2.42) |
| Five people at once, small server | **4.76 s** (3.64–5.92) | **9.66 s** (7.52–12.64) |

For one person, the gap is widest on a first visit, when the browser downloads 0.5 MB for MijaScope and 3.0 MB for Metabase. On later visits the two are close. The five people are all on a first visit, and we count until the last of them has the whole dashboard. Their small server had 1 processor, with 1 GB of memory for MijaScope and 2 GB for Metabase, which did not start with 1 GB.

### What each needs to run

| | MijaScope v2.20.0 | Metabase v0.66.3.5 |
| --- | ---: | ---: |
| Download on amd64 | **17.71 MB** | **866.72 MB** |
| Download on arm64 | **16.88 MB** | **866.65 MB** |
| First start on amd64 | **0.31 s** (0.18–0.72) | **38.3 s** (32.3–47.7) |
| First start on arm64 | **0.26 s** (0.19–0.38) | **38.9 s** (35.6–39.9) |
| Restart on amd64 | **0.15 s** (0.11–0.18) | **25.0 s** (19.2–32.0) |
| Restart on arm64 | **0.13 s** (0.11–0.14) | **28.3 s** (25.9–28.6) |
| Memory at rest on amd64 | **15.6 MiB** (15.4–16.6) | **1,736 MiB** (1,640–1,876) |
| Memory at rest on arm64 | **13.8 MiB** (13.7–14.3) | **1,778 MiB** (1,638–1,873) |

### On a server with 1 or 2 GB of memory

| Server | MijaScope, first start | Metabase, first start |
| --- | ---: | ---: |
| 1 processor, 2 GB of memory | **0.38 s** (0.22–0.80) | **89.0 s** (80.4–91.1) |
| 1 processor, 1 GB of memory | **0.36 s** (0.17–0.38) | **did not start** |

On 1 GB, Metabase stopped before it was ready in all five runs, and its log says that Java ran out of heap space. We then let Java use 750 MB, as an experienced administrator would. The container passed the memory limit and was stopped, again in all five runs. With 2 GB it started every time, so plan for at least that if you stay with Metabase.

A rented server with 1 processor and 1 GB costs [$5 a month at Akamai](https://www.akamai.com/cloud/pricing/cpu) and [$6 at DigitalOcean](https://www.digitalocean.com/pricing/droplets), as read on December 30, 2026, before tax.

## Where Metabase does more

- **Databases.** Metabase maintains drivers for [18 databases](https://www.metabase.com/docs/latest/databases/connecting#connecting-to-supported-databases), among them BigQuery, Snowflake, SQL Server and MongoDB. MijaScope reads four.
- **Questions without SQL.** MijaScope's visual builder works with MySQL and MariaDB only. On PostgreSQL and SQLite you write SQL.
- **Row-level security.** Metabase offers [row and column security](https://www.metabase.com/docs/latest/permissions/row-and-column-security) on its Pro and Enterprise plans. MijaScope limits tables and columns, never rows.
- **Track record.** MijaScope is new. Its first release came out in December 2026.

## Where MijaScope does more

- **Arabic.** Right-to-left screens are part of the design. Metabase offers Arabic translations, and its documentation says that its interface "[is designed around languages that read left to right](https://www.metabase.com/docs/latest/configuring-metabase/localization)".
- **Less to run.** One executable holds the server and the web interface, and keeps its own settings in SQLite.
- **Moving over.** An importer [brings Metabase questions and dashboards across](deploy/metabase-en.md) and shows a report before it imports them.

## How we measured

Every run used a new GitHub-hosted Ubuntu 24.04 machine with 4 processors and 16 GB of memory, and both published Docker images, one after the other, in alternating order. Both images matched the machine's processor, so neither ran under emulation. The small servers were containers limited to one processor and the memory shown, without swap. For start, memory and download, settings were the defaults and no database was connected.

- **Opening a dashboard** runs from entering the address until the last card stops changing, in Chromium 161 on the same machine. The eight cards read 200,000 generated orders in MySQL 8.4 with the same SQL, and both tools showed what MySQL itself answers. Each of five machines made 15 first visits with an empty cache and 15 later ones, after 20 visits to warm up. Every visit asked for a new filter value. The browser held its connection to 10 Mbit/s down and 5 up, with a delay of 40 ms. About 0.8 seconds of MijaScope's time is the entrance motion of its charts. Metabase kept its settings in its default database, which its log advises against for production.
- **Download** adds up the compressed layers in the registry, in units of 1,000,000 bytes.
- **First start** runs from `docker run`, with the image already on the machine, until the product's health address answers 200. **Restart** does the same with `docker start`.
- **Memory at rest** is read two minutes after the first start, with nobody signed in. One MiB is 1,048,576 bytes, so 15.6 MiB is 16 MB and 1,736 MiB is 1.8 GB. It adds up the resident memory of every process in the container. `docker stats` shows far less for MijaScope, and we publish the higher figure.

Opening a dashboard: [all 1,050 visits](dashboard-open.csv) · [the run on GitHub](https://github.com/XJOC/mijascope/actions/runs/52693197287) · [measuring script](../scripts/compare-dashboard.mjs) · [workflow](../.github/workflows/compare-dashboard.yml)

Start, memory and download: [all twenty rounds](metabase-comparison.csv) · [the run on GitHub](https://github.com/XJOC/mijascope/actions/runs/52439994938) · [measuring script](../scripts/compare-start.mjs) · [workflow](../.github/workflows/compare.yml)

To repeat them on a Linux machine with Docker and Node.js 22:

```sh
node scripts/compare-start.mjs 1 whole
npm install --no-save playwright@1.66.1
npx playwright install --with-deps chromium
node scripts/compare-dashboard.mjs run 1 whole results
```

For the small servers, replace `whole` with `2g` or `1g` in the first command and with `small` in the last.

## What this does not show

We opened one dashboard on a small set of data. When a query itself is slow, both tools wait for the same database, and the gap between them narrows. We did not test phones, HTTPS, dozens of people at once, or a server that has been busy for days. Try it with your own database.

An earlier page of ours said that Metabase needs 227 seconds to start. That came from one run on a Mac, with no record of whether Metabase ran under emulation. We could not reproduce it, and these figures replace it.

*Measured by the MijaScope project. Metabase is a trademark of Metabase, Inc., which has no part in this project.*
