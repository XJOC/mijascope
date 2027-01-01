# A ready cost dashboard for Dify

[العربية](dify.ar.md)

See what all your Dify apps cost together: which runs were expensive, which model they used and which steps keep failing. Import one file into MijaScope, and it reads Dify's own PostgreSQL database with an account that cannot change anything.

![The Dify model cost dashboard in MijaScope, filled with made-up runs](assets/dify-light.png)

MijaScope is a small open-source dashboard tool. It runs as one more container beside Dify. Its screens and its image still use the name Mijhar.

## What it answers

- How much did our models cost, and is it going up?
- Which runs cost the most, and how many steps did they take?
- Which apps and models does the money go to?
- Which steps fail or get retried?
- Which runs took the longest?

You can filter by dates and by app.

## Put it beside Dify

These steps are for Dify running with Docker Compose and PostgreSQL, as in its own guide. Run every command on this page from Dify's `docker` folder.

### 1. Create a reading account

Save this as `reader.sql` in that folder. In the first line write your own password, with letters and digits only.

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

Then run it once, with your own database user and name if they differ:

```sh
docker compose exec -T db_postgres \
  psql -U postgres -d dify -v ON_ERROR_STOP=1 < reader.sql
```

Of Dify's data it can read these columns only. Prompts, answers, inputs, outputs, users, e-mail addresses and provider credentials stay out of its reach.

Dify keeps a step's model and its retries in the same field as its prompts. That is why the file adds two small functions to the database. They give the model's name and the number of retries, and nothing else.

### 2. Add MijaScope

Save this as `docker-compose.override.yaml` in the same folder, with the same password. Docker Compose reads it together with Dify's own file. If you already have a file with that name, add the `mijascope:` part under its `services:`, and `mijascope_data:` under its `volumes:`.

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

Then start it:

```sh
docker compose up -d mijascope
```

### 3. Connect the database

If Docker runs on another machine, first open a tunnel from your own computer, and keep it open while you use MijaScope:

```sh
ssh -L 8080:localhost:8080 you@your-server
```

MijaScope opens in your browser's language, and these are its English names. After you create your account, you can change the language from your account menu.

1. Open `http://localhost:8080`. Enter your name, email and password, and select **Create admin account**.
2. Select **Add database**. Enter a **Name** and choose **PostgreSQL** as the **Database type**.
3. In **Environment variable name for the connection URL**, enter `DIFY_DB_URL`. In **Schema name**, enter `public`.
4. Select **Add database** and wait for **Database added, and the connection works**.

### 4. Import the dashboard

1. Download [dify.json](ready/dify.json).
2. Select **New**, then **Import a dashboard draft**.
3. Choose a project or folder and your Dify database. Select **Open JSON file** and pick the file you downloaded.
4. Select **Preview draft**. Open each question once to see the query it runs. After the last one you can select **Approve and save**.
5. The dashboard opens with every run Dify still keeps. Choose a period, such as **Last 30 days**, and bookmark the page.

## Share it without a login

1. Choose the period others should see. To show one app only, write its name in **App**. Then open **Share**.
2. Tick **I understand that anyone with the link will see this data** and select **Create public link**.
3. Copy the link right away. It is shown only once.

The link shows this dashboard and nothing else, with the period and app you chose. It has no password, so whoever has it sees the names of your apps, steps and models, and what they cost. You can revoke it at any time.

It starts with the address you opened MijaScope at, so a link made on `localhost` opens on that machine only. To share it with people elsewhere, first put MijaScope [behind HTTPS and set PUBLIC_URL](deploy/install.md#7-https). From then on, open it at that address yourself too.

## Good to know

- We tested it on 31 December 2026 with Dify 1.21.1, PostgreSQL 15 and MijaScope v2.20.2, on real Dify apps that called a stand-in model server. [Every card matched](https://github.com/XJOC/mijascope/actions/runs/52906790551) a separate calculation, and the tokens of each app matched Dify's own charts.
- **Dify does not record what a failed or retried call cost.** The dashboard counts those calls, but their cost is not in it, so your provider's bill can be higher.
- Dollars and yuan (RMB) are never added together. Dify's own chart of a chat app adds them into one number, so its number can differ from this dashboard's. The chart of cost per day shows these two currencies only.
- With 509,866 recorded steps, the slowest card took 1.7 seconds. Our prompts were short: with long ones the table of retried steps takes longer.
- Days are in UTC. Test runs from Dify's editor are included here, while Dify's own charts leave them out.
- In the **App** filter, type an app's full name. Capital letters do not matter.
- We have not tried knowledge bases, Agent nodes or workflows used as tools yet. If you use them and a figure looks wrong, or you miss one, [tell us](https://github.com/XJOC/mijascope/issues).

## Remove it

Run this command first, and only then delete the lines you added to `docker-compose.override.yaml`:

```sh
docker compose rm -sf mijascope
```

Then save these lines as `remove.sql`. They remove the reading account and its two functions:

```sql
DROP FUNCTION mijascope_step_retries();
DROP FUNCTION mijascope_step_model(uuid);
DROP OWNED BY mijascope_reader;
DROP ROLE mijascope_reader;
```

Run them with the command of step 1, with `remove.sql` in place of `reader.sql`.
