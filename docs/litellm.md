# A ready cost dashboard for LiteLLM

[العربية](litellm.ar.md)

See what your models cost, which team spends it and what fails. Import one file into MijaScope, and it reads LiteLLM's own PostgreSQL database with an account that cannot change anything. Then share the dashboard with people who have no LiteLLM login.

![The LiteLLM costs dashboard in MijaScope, filled with made-up figures](assets/litellm-light.png)

MijaScope is a small open-source dashboard tool. It runs as one more container beside your proxy. Its screens and its image still use the name Mijhar.

## What it answers

- How much did we spend, and is it going up?
- Which teams, models and keys spend the most?
- Which teams are close to their budget?
- Which models fail or answer slowly?
- Which keys are new, and how large is their budget?

You can filter by dates and by team.

## Put it beside your proxy

These steps are for LiteLLM running with Docker Compose, as in its own guide, with a database service called `db`.

### 1. Create a reading account

Save this as `reader.sql` beside your `docker-compose.yml`, and run the commands on this page from that folder. In the first line write your own password, with letters and digits only.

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

Then run it once, with your own database user and name if they differ:

```sh
docker compose exec -T db \
  psql -U llmproxy -d litellm -v ON_ERROR_STOP=1 < reader.sql
```

Of LiteLLM's data it can read these columns only. Prompts, answers, e-mail addresses and provider credentials stay out of its reach. The `token` column holds LiteLLM's hash of each key, not the key itself.

### 2. Add MijaScope to your compose file

Under `services:`, with the same password:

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

Under the `volumes:` at the end of the file:

```yaml
  mijascope_data:
```

Then start it:

```sh
docker compose up -d mijascope
```

### 3. Connect the database

MijaScope opens in your browser's language, and these are its English names. After you create your account, you can change the language from your account menu.

If Docker runs on another machine, first open a tunnel from your own computer, and keep it open while you use MijaScope:

```sh
ssh -L 8080:localhost:8080 you@your-server
```

1. Open `http://localhost:8080`. Enter your name, email and password, and select **Create admin account**.
2. Select **Add database**. Enter a **Name** and choose **PostgreSQL** as the **Database type**.
3. In **Environment variable name for the connection URL**, enter `LITELLM_DB_URL`. In **Schema name**, enter `public`.
4. Select **Add database** and wait for **Database added, and the connection works**.

### 4. Import the dashboard

1. Download [litellm.json](ready/litellm.json).
2. Select **New**, then **Import a dashboard draft**.
3. Choose a project or folder and your LiteLLM database. Select **Open JSON file** and pick the file you downloaded.
4. Select **Preview draft**. Open each question once to see the query it runs. After the last one you can select **Approve and save**.
5. The dashboard opens with all the history LiteLLM has. Choose a period, such as **Last 30 days**, and bookmark the page.

## Share it without a login

1. Choose the period others should see. To give one team only its own figures, write its name in **Team**. Then open **Share**.
2. Tick **I understand that anyone with the link will see this data** and select **Create public link**.
3. Copy the link right away. It is shown only once.

The link shows this dashboard and nothing else, with the period and team you chose. It has no password, so whoever has it sees the names of teams and keys, and the budgets. You can revoke it at any time.

It starts with the address you opened MijaScope at, so a link made on `localhost` opens on that machine only. To share it with people elsewhere, first put MijaScope [behind HTTPS and set PUBLIC_URL](deploy/install.md#7-https). From then on, open it at that address yourself too.

## Good to know

- We tested it on 30 December 2026 with LiteLLM v1.116.0, PostgreSQL 16 and MijaScope v2.20.2, on a real proxy with made-up requests. Spend, requests, failures and tokens [matched LiteLLM's own figures](https://github.com/XJOC/mijascope/actions/runs/52716871023).
- It works on older releases too, and we tried v1.92.0. Before v1.104 the **Slowest models** card shows an error, because LiteLLM did not record those times yet: delete that card. Update LiteLLM first, though: its releases since 18 December [close serious holes](https://github.com/BerriAI/litellm/security/advisories).
- With 502,160 rows in each of LiteLLM's daily tables, the slowest card took 0.21 seconds.
- Days are in UTC, as LiteLLM stores them.
- In the **Team** filter, type a team's full name. Capital letters do not matter.
- The tables of budgets and of the newest keys show how things stand now, so the period does not change them.
- Spend by user and by end customer is not in it yet. If you miss a figure, or a new LiteLLM release breaks a card, [tell us](https://github.com/XJOC/mijascope/issues).
