<div align="center">

<img src="docs/assets/logo.svg" width="84" alt="" />

# MijaScope

**Your company’s numbers, without the wait.**

Connect your database, build a dashboard, and share it with your whole team. MijaScope is a free, open-source dashboard tool, and a server at $5 a month is enough to start.<br />
It reads MySQL, MariaDB, PostgreSQL and SQLite without changing them. [Coming from Metabase?](#moving-from-metabase)

[Try it in your browser](https://mijascope.pages.dev/#demo) · [Run it online for free](#online-for-free) · [Build a SQLite dashboard](docs/try-store.md) · [Download for Linux](https://github.com/XJOC/mijascope/releases/latest)

[![Release](https://img.shields.io/github/v/release/XJOC/mijascope?style=flat-square&color=4cb5d5)](https://github.com/XJOC/mijascope/releases)
[![License](https://img.shields.io/badge/license-MIT-4cb5d5?style=flat-square)](LICENSE)
![Rust](https://img.shields.io/badge/Rust-000000?style=flat-square&logo=rust&logoColor=white)

[Quick start](#quick-start) · [Analytics](docs/analytics.md) · [Migration](#moving-from-metabase) · [Install guide](docs/deploy/install.md) · [Performance and features by release](docs/releases/history.md) · [العربية](README.ar.md)

<picture>
  <source media="(prefers-reduced-motion: no-preference) and (prefers-color-scheme: dark)" type="image/webp" srcset="docs/assets/dashboard-dark.webp" />
  <source media="(prefers-reduced-motion: no-preference)" type="image/webp" srcset="docs/assets/dashboard-light.webp" />
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dashboard-dark.png" />
  <img src="docs/assets/dashboard-light.png" width="900" alt="Sample store dashboard with sales, orders, new customers, returns, daily sales and a breakdown by city" />
</picture>

Sales by channel · Sample data · [Phone&nbsp;view](docs/assets/mobile-light.png)

</div>

## Faster and lighter than Metabase

<picture>
  <source media="(prefers-reduced-motion: no-preference)" type="image/webp" srcset="docs/assets/race.webp" />
  <img src="docs/assets/race-still.webp" width="900" alt="The same dashboard opened in both. All eight cards are ready after 2.18 seconds in MijaScope and 3.99 in Metabase" />
</picture>

One recorded visit to each, at real speed. Each clock stops when all eight cards are ready, including those below the edge. Over 75 first visits on a 10 Mbit/s connection, the median was [2.1 seconds in MijaScope and 3.7 in Metabase](docs/metabase-comparison.md#what-we-measured). On later visits the gap is smaller.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/memory-en-dark.svg" />
  <img src="docs/assets/memory-en-light.svg" width="560" alt="Memory at rest, before connecting any data: MijaScope 17 MB, Grafana 794 MB, Superset 1,023 MB, Metabase 1,932 MB, Redash 3,068 MB" />
</picture>

On a server with 1 GB of memory, the [$5-a-month](docs/metabase-comparison.md#on-a-server-with-1-or-2-gb-of-memory) kind, MijaScope started in under half a second. Metabase and Redash did not start there in any of five runs.

[How we measured the five tools, and what each one does better](docs/dashboard-tools-compared.md) · [More on Metabase](docs/metabase-comparison.md)

**Is this what you were looking for?** [Star the repository](https://github.com/XJOC/mijascope) so that others can find it too.

## New in v2.20

Every screen has a new look. A question’s answer fills its page, text and buttons are larger, and the visual builder starts with a few large steps.

- **Charts:** draw a series for each value of a second column, stack the parts or show their shares, and add a goal line. Click one part to open its rows or filter the dashboard.
- **Dashboards:** copy one, let it refresh itself, or fill a wall screen with it. Anyone can order a card’s table by its column heads.

[Everything new in v2.20](docs/releases/v2.20.0.md#mijhar-v2200)

## Analytics in v2.12.0

[Try six tasks with four sample orders](docs/analytics.md). Link region and city filters, open another dashboard from a bar, compare complete days and count buyers across pivot levels. Then approve a data model and review how a discount changes a shared sales metric.

**Check access first.** Links grant no access. Non-admins need folder access and **all tables and columns** of every protected database a dashboard uses. Browsing chosen columns still exposes **all rows**. [Table and column permissions, and safe schema changes](docs/deploy/fields-en.md)

## Quick start

MijaScope is [open source](LICENSE) with **no per-user fees**. The app and installation guides still say **Mijhar**. The executable and Docker image keep the name `mijhar`.

### Online, for free

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/lTDRkt)

No server and no commands: the hosting company Railway runs MijaScope for free and asks for no card. It suits a MySQL, MariaDB or PostgreSQL database that is reachable from the internet.

1. Press the button and sign in with GitHub. Without it, Railway limits which databases MijaScope can reach.
2. Choose **Deploy**. When the service is online, open its address and create the admin account right away, because the first visitor becomes the admin.
3. Add your database, and go on from step 2 [below](#on-your-computer). For PostgreSQL, first add a variable named `SALES_DB_URL` in the service’s **Variables** tab, with the connection URL as its value, and deploy the change.

After 30 days Railway’s trial ends and MijaScope stops. Choose the free plan there and deploy again within 30 more days, or Railway deletes your dashboards and settings. On the free plan MijaScope sleeps when nobody is using it and wakes in a second or two, so scheduled emails need the paid plan. [Backups and other limits on Railway](docs/deploy/install.md#15-on-railway-online-and-free)

### On your computer

To install [v2.20.2](https://github.com/XJOC/mijascope/releases/tag/v2.20.2) locally, start [Docker Desktop](https://www.docker.com/products/docker-desktop/). For **MySQL or MariaDB**, run the command below. For [SQLite](docs/deploy/install.md#11-sqlite-databases), use the guide’s command to mount your file and pass its location at startup. For [PostgreSQL](docs/deploy/install.md#3-settings-file), set the connection URL in `SALES_DB_URL` and add `-e SALES_DB_URL` before the image name.

```sh
docker run -d --name mijhar --restart unless-stopped -p 127.0.0.1:8080:8080 -v mijhar-data:/var/lib/mijhar ghcr.io/xjoc/mijhar:v2.20.2
```

1. Open <http://localhost:8080>. Create the admin account with your name, email and a password of 10 to 128 characters.
2. **Home** asks for your database first: select **Add database**. Enter a display name, choose the database type and fill in the connection fields, then select **Add database**. For MySQL or MariaDB on this computer, use `host.docker.internal` as the host. For SQLite or PostgreSQL, enter the environment variable’s name.
3. The database’s page opens and tests the connection. Wait for **Database added, and the connection works**. If it fails, correct the fields and save: every save tests again.
4. Choose **New → SQL query**, enter a read-only query and choose **Run**. Then select **Save question**, give it a name and choose **Save**. With MySQL or MariaDB, **New → Question** also offers a visual builder. On mobile, **+** opens the New menu.
5. On the saved question page, select **Add to a dashboard**. Type a name for your first dashboard and confirm with **Add to dashboard**.

Stuck on a step? [Tell us which one and what you saw](https://github.com/XJOC/mijascope/issues/new?title=Quick%20start%2C%20step%20). Issues are public, so leave out passwords and your data.

Only this computer can reach MijaScope with these settings. The `mijhar-data` volume keeps its SQLite database and encryption key across restarts. Next, [open it from other devices on your network](docs/deploy/install.md#from-other-devices-on-your-network), or [deploy it on a server](docs/deploy/install.md#2-on-a-server-docker-with-a-settings-file) for your team.

### Ready dashboards

If you run one of these, there is nothing to build. Import one file and see your own figures:

- **[LiteLLM](https://mijascope.pages.dev/litellm/):** what your models cost, which team spends it and what fails.
- **[Dify](https://mijascope.pages.dev/dify/):** which runs were expensive, which model they used and which steps keep failing.
- **[GLPI](https://mijascope.pages.dev/glpi/):** whether tickets are solved as fast as they come in, what is late and who has it.
- **[Snipe-IT](https://mijascope.pages.dev/snipe-it/):** what is checked out, which warranties end soon and which audits are late.

## What you can do

- **Build one dashboard from several databases.** Write SQL for any supported database, or use the visual builder: with MySQL and MariaDB today, and with PostgreSQL, SQLite, ClickHouse, Starburst, Trino and Presto from the next release. Save questions, choose from 15 visualizations and arrange cards across tabs.
- **Explore a number.** Click a chart to filter the dashboard or inspect its rows. Follow relationships in the table explorer, then send a link with your filters intact.
- **Work in your language.** The interface ships complete in English and Arabic, with machine translations in German, Spanish, French, Portuguese, Italian, Turkish, Russian, Japanese, Korean, Simplified Chinese, Indonesian and Persian. A new language is one translation file. Right-to-left layouts are first class, and dates follow the chosen language. Amounts carry your organization’s currency, chosen from twenty, with the drawn Saudi riyal symbol as the default. SQL stays left to right.
- **Keep the team informed.** Eligible dashboards support email alerts, scheduled reports, public links and exports to Excel, PDF and CSV. [Check sharing limits](docs/analytics.md#sharing-and-revocation)
- **Run a single executable.** MijaScope stores settings in SQLite. Customize your name, logo and colors, then use the query log to investigate slow dashboards.
- **Control access.** Each person has one role with folder and database permissions. Select **Builds** for a folder and **Builder** for a MySQL or MariaDB database to let people save visual questions without writing SQL. Choose **With SQL** to allow handwritten queries. The middle level on PostgreSQL and SQLite allows browsing. MijaScope opens read-only sessions, checks queries and limits rows, bytes, runtime and concurrency.

<details>
<summary>See the dashboard on a phone</summary>

<p align="center">
  <img src="docs/assets/mobile-light.png" width="260" alt="Sample sales dashboard on a phone in light mode" />
  <img src="docs/assets/mobile-dark.png" width="260" alt="The same dashboard in dark mode" />
</p>

</details>

## Linux downloads and memory

The [v2.20.2 release](https://github.com/XJOC/mijascope/releases/tag/v2.20.2) includes compressed Linux archives of **13.82 MB** for arm64 and **14.52 MB** for amd64. On a Linux arm64 GitHub Actions runner, the server used **14.27 MiB** of resident memory before any dashboard queries. This is the median of five fresh starts, measured one second after the first successful health check.

[Measurements by release](docs/releases/history.md) · [Earlier MySQL load test](docs/reports/readme-281.md) · [Comparison with Metabase](docs/metabase-comparison.md)

## Upgrading to v2.20

[2.20.2](docs/releases/v2.20.2.md#mijhar-v2202) takes a new installation from the first account to its first dashboard without a stop. [2.20.1](docs/releases/v2.20.1.md#mijhar-v2201) opens at the server’s address on a private network, without `PUBLIC_URL` or HTTPS. Neither needs a migration.

[2.20](docs/releases/v2.20.0.md#mijhar-v2200) needs no migration from any 2.12 version. No setting brings the old look back. Before rolling back to 2.12.3, remove stacking from every card or restore your backup, because 2.12 cannot read a dashboard that holds a stacked card.

[2.12.3](docs/releases/v2.12.3.md#mijhar-v2123) keeps the hidden columns of a table out of mail and PDF files, and fixes the alert editor and the review of drafts. [2.12.2](docs/releases/v2.12.2.md#mijhar-v2122) opens dashboards sooner and holds about half the memory after a busy period. [2.12.1](docs/releases/v2.12.1.md#mijhar-v2121) closes gaps in how SQL queries are checked, and keeps a very long or complex one from stopping the server. From a version before 2.12, [back up the application database](docs/deploy/install.md#9-what-to-back-up) and save the key and settings separately before starting the server or trying an import. Both can apply migration 030. [2.12.0 upgrade and rollback](docs/releases/v2.12.0.md#mijhar-v2120) · [2.11.0](docs/releases/v2.11.0.md) · [2.10.0](docs/releases/v2.10.0.md) · [Earlier versions](docs/releases/history.md)

## Draft questions and dashboards with your assistant

The [local MCP connector](docs/deploy/mcp.md#english) shares only selected labels and operations under a 30-minute link. Access starts disabled for every role. Review the generated SQL, destination and audience in MijaScope before publishing. Upgrade both ends together and retire any password-based connector settings. Use Node.js 22.13 or later.

Open **Connect an AI assistant** from your account menu. Set up the local client, then separately approve the names to share. Keep the one-time private file out of chat and client configuration. Linking requires a role sharing policy, folder Build permission, SQL access and all tables and columns of a protected database. Losing eligibility revokes the link. Publishing checks every viewer’s access to protected sources again, even when the audience size stays the same.

For separate manual drafting, the [authoring guide](frontend/public/llms.txt) includes a synthetic example. Only disclose information approved for the assistant provider. Keep credentials, private rows, results and connection details out of chat.

> Read the guide and draft a monthly sales dashboard with total sales, the top ten cities and a region filter. Ask about the database engine, the definition of sales and any missing fields. Return one JSON file in the import format from the guide, including the SQL questions, dashboard and card placements. Leave the folder and database selection to me.

Choose **New → Import a dashboard draft**. Open the file or paste its JSON, choose one folder and a database for each source, then review each question. Preview checks the draft without running SQL. Approval saves the questions and dashboard together and opens the dashboard to run the queries. If your version lacks this option, save each question in the SQL editor and add it to a dashboard.

## Moving from Metabase

Preview the import from the running container. Replace the example URL with your Metabase address.

```sh
docker exec -it mijhar mijhar import-metabase --url https://metabase.example.com
```

Review the report before adding `--apply`. MijaScope understands `{{variable}}` and `[[optional block]]` templates. In one migration, the importer converted **70 of 81** visual questions to SQL for MySQL and MariaDB.

- **Automatic setup** works for sources labeled `mysql` with valid connection details. MijaScope reuses a matching host, port and database, or creates a connection without a password. Enter missing passwords after import.
- **Manual mapping** links a source to an existing connection. For example, `--map 2=shop` selects the connection named `shop` for database ID `2`. Mapping is required for PostgreSQL, SQLite and incomplete connection details. It does not translate SQL dialects.
- **After import**, review permissions. Alerts and scheduled reports arrive paused. Keep them paused for protected dashboards and [review pivot totals](docs/deploy/metabase-en.md#pivot-table-totals) on new imports.

[Metabase migration guide](docs/deploy/metabase-en.md) · [العربية](docs/deploy/metabase.md)

## Roadmap

| Area | Status on `main` |
| --- | --- |
| Database support | MySQL and MariaDB share a driver. PostgreSQL and SQLite have dedicated drivers. ClickHouse, Trino (with Starburst) and Presto are read over HTTP. [Connect a database](docs/deploy/install.md) · [Dolt](docs/dolt.md) |
| Dashboards and reports | Dashboard tabs, visual questions, database-backed filters, chart drill-through, alerts, Excel and PDF export, and public links are available. [See what the importer supports](docs/deploy/metabase-en.md#1-preview-a-content-import) |
| Installation and access | Docker and Linux binaries, browser setup, password and Google sign-in, and role-based access for folders and databases. |
| Version 2 workspace | Drag and resize cards, customize your organization’s branding, schedule reports, inspect query history and search with ⌘K. Draft dashboards across databases and tabs. [2.10.0 release notes](docs/releases/v2.10.0.md) |
| Dashboard performance | See [desktop and simulated mobile tests](docs/reports/board-speed.md) for 4 and 32 cards on the v2.8.1 server. |

MijaScope is designed for self-hosted, read-only access to your data. Row-level security and multi-tenancy are outside its scope.

<details>
<summary><b>For developers</b></summary>

<br />

```sh
just check        # full quality gate
just test-db      # engine and builder tests against real MySQL, MariaDB and PostgreSQL (needs Docker)
just dev-server   # the server
just dev-web      # the interface
just mem          # memory check
```

The plan is in [PROJECT_PLAN.md](PROJECT_PLAN.md), the coding rules in [AGENTS.md](AGENTS.md), and build progress in [docs/progress.md](docs/progress.md). These are in Arabic.

</details>

## Translate MijaScope

The interface ships complete in English and Arabic. German, Spanish, French, Portuguese, Italian, Turkish, Russian, Japanese, Korean, Simplified Chinese, Indonesian and Persian are machine translations that await review by native speakers, so corrections are welcome. A browser language MijaScope does not list falls back to English. Adding a language takes one JSON file and one line, with no code change. Partial translations are welcome. See [Translating MijaScope](docs/translating.md).

## Contributing

[Report a bug or suggest a feature](https://github.com/XJOC/mijascope/issues), or [add a translation](docs/translating.md). If MijaScope helped you, share it with another team.

## License

[MIT](LICENSE)
