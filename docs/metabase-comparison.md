# MijaScope or Metabase? What each needs to run

[العربية](metabase-comparison.ar.md)

MijaScope is a light, open-source alternative to Metabase. Choose **MijaScope** if your data lives in MySQL, MariaDB, PostgreSQL or SQLite and you want a small server that starts at once. Its Arabic interface is laid out from right to left. Choose **Metabase** if you need any of [its other databases](https://www.metabase.com/docs/latest/databases/connecting#connecting-to-supported-databases), row-level security, or a product with years of use behind it. We also [measured Grafana, Superset and Redash](dashboard-tools-compared.md).

## What we measured

MijaScope v2.20.0 and Metabase v0.66.3.5, the newest releases when we measured on December 29, 2026. Each figure is the median of five runs, with the lowest and highest in brackets.

| | CPU | MijaScope | Metabase |
| --- | --- | ---: | ---: |
| Download | amd64 | **17.71 MB** | **866.72 MB** |
| Download | arm64 | **16.88 MB** | **866.65 MB** |
| First start | amd64 | **0.31 s** (0.18–0.72) | **38.3 s** (32.3–47.7) |
| First start | arm64 | **0.26 s** (0.19–0.38) | **38.9 s** (35.6–39.9) |
| Restart | amd64 | **0.15 s** (0.11–0.18) | **25.0 s** (19.2–32.0) |
| Restart | arm64 | **0.13 s** (0.11–0.14) | **28.3 s** (25.9–28.6) |
| Memory at rest | amd64 | **15.6 MiB** (15.4–16.6) | **1,736 MiB** (1,640–1,876) |
| Memory at rest | arm64 | **13.8 MiB** (13.7–14.3) | **1,778 MiB** (1,638–1,873) |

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

Every run used a new GitHub-hosted Ubuntu 24.04 machine with 4 processors and 16 GB of memory, and both published Docker images, one after the other, in alternating order. Both images matched the machine's processor, so neither ran under emulation. Settings were the defaults, and no database was connected. The small servers were containers limited to one processor and the memory shown, without swap.

- **Download** adds up the compressed layers in the registry, in units of 1,000,000 bytes.
- **First start** runs from `docker run`, with the image already on the machine, until the product's health address answers 200. **Restart** does the same with `docker start`.
- **Memory at rest** is read two minutes after the first start, with nobody signed in. One MiB is 1,048,576 bytes, so 15.6 MiB is 16 MB and 1,736 MiB is 1.8 GB. It adds up the resident memory of every process in the container. `docker stats` shows far less for MijaScope, and we publish the higher figure.

[All twenty rounds](metabase-comparison.csv) · [The run on GitHub](https://github.com/XJOC/mijhar/actions/runs/52439994938) · [Measuring script](../scripts/compare-start.mjs) · [Workflow](../.github/workflows/compare.yml)

To repeat it on a Linux machine with Docker and Node.js 22:

```sh
node scripts/compare-start.mjs 1 whole
```

Replace `whole` with `2g` or `1g` for the small servers.

## What this does not show

We did not measure queries, charts, many people working at once, or a server that has been busy for days. These figures say how much it takes to run each product, and nothing about which one answers a question sooner. Test that with your own database.

An earlier page of ours said that Metabase needs 227 seconds to start. That came from one run on a Mac, with no record of whether Metabase ran under emulation. We could not reproduce it, and these figures replace it.

*Measured by the MijaScope project. Metabase is a trademark of Metabase, Inc., which has no part in this project.*
