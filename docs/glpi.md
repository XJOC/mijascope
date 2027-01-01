# A ready ticket dashboard for GLPI

[العربية](glpi.ar.md)

See whether you keep up with tickets, what is late and who carries the load. Import one file into MijaScope, and it reads GLPI's own database with an account that cannot change anything.

![The GLPI tickets dashboard in MijaScope, filled with made-up tickets](assets/glpi-light.png)

MijaScope is a small open-source dashboard tool. At rest it uses about [16 MB of memory](metabase-comparison.md), so it fits on the server GLPI already runs on. Its screens and its image still use the name Mijhar.

## What it answers

- Are we solving tickets as fast as they come in?
- What is waiting, and at which priority?
- Which tickets are past their deadline, and who has them?
- Which categories and technicians carry the load?

You can filter by dates and by entity.

## Put it beside GLPI

These steps are for GLPI running with Docker Compose, as in its own guide, with a database service called `db`.

### 1. Create a reading account

Save this as `reader.sql` beside your `docker-compose.yml`, and run the commands on this page from that folder. Write your own password in the first line. If your database is not called `glpi`, change that too.

```sql
CREATE USER 'mijascope'@'%' IDENTIFIED BY 'change-this-password';
GRANT SELECT (id, entities_id, name, `date`, solvedate, time_to_resolve,
    status, priority, itilcategories_id, is_deleted)
  ON glpi.glpi_tickets TO 'mijascope'@'%';
GRANT SELECT (tickets_id, users_id, type)
  ON glpi.glpi_tickets_users TO 'mijascope'@'%';
GRANT SELECT (tickets_id, type)
  ON glpi.glpi_groups_tickets TO 'mijascope'@'%';
GRANT SELECT (id, name, realname, firstname)
  ON glpi.glpi_users TO 'mijascope'@'%';
GRANT SELECT (id, completename)
  ON glpi.glpi_itilcategories TO 'mijascope'@'%';
GRANT SELECT (id, name, completename)
  ON glpi.glpi_entities TO 'mijascope'@'%';
```

You run it as the database's root user. GLPI's own example gives that user a random password and prints it once, in the log of the database:

```sh
docker compose logs db | grep "GENERATED ROOT PASSWORD"
```

Write that password in place of `ROOT-PASSWORD`. With a MariaDB image, write `mariadb` in place of `mysql`:

```sh
docker compose exec -T -e MYSQL_PWD='ROOT-PASSWORD' db \
  mysql -u root glpi < reader.sql
```

Of GLPI's data it can read these columns only. What people wrote in their tickets, e-mail addresses and passwords stay out of its reach.

### 2. Start MijaScope

In GLPI's own example the network is called `glpi_default`. If yours has another name, `docker network ls` shows it.

```sh
docker run -d --name mijascope --restart unless-stopped --network glpi_default \
  -p 127.0.0.1:8080:8080 -v mijascope-data:/var/lib/mijhar \
  ghcr.io/xjoc/mijhar:v2.20.2
```

### 3. Connect the database

MijaScope opens in your browser's language, and these are its English names. After you create your account, you can change the language from your account menu.

If Docker runs on another machine, first open a tunnel from your own computer, and keep it open while you use MijaScope:

```sh
ssh -L 8080:localhost:8080 you@your-server
```

1. Open `http://localhost:8080`. Enter your name, email and password, and select **Create admin account**.
2. Select **Add database**. Enter a **Name** and choose **MySQL or MariaDB** as the **Database type**.
3. Keep **Enter the connection here**. Fill in the **Host** (`db`), the **Port** (3306), the **User** and **Password** of the reading account, and the **Database name** (`glpi`).
4. Select **Add database** and wait for **Database added, and the connection works**.

### 4. Import the dashboard

1. Download [glpi.json](ready/glpi.json).
2. Select **New**, then **Import a dashboard draft**.
3. Choose a project or folder and your GLPI database. Select **Open JSON file** and pick the file you downloaded.
4. Select **Preview draft**. Open each question once to see the query it runs. After the last one you can select **Approve and save**.
5. The dashboard opens with every ticket since the start. Choose a period, such as **Last 90 days**, and bookmark the page.

## Good to know

- We tested it on 30 December 2026 with GLPI 12.0.3 on MySQL 8.4, GLPI 11.0.14 on MariaDB 11.8, and MijaScope v2.20.2, on made-up tickets. The figures [matched GLPI's own](https://github.com/XJOC/mijascope/actions/runs/52713762234).
- It is not ready for GLPI 10: names with `&`, `<` or `>` show as codes there, and the **Entity** filter misses them.
- With 502,040 tickets, no card took more than 2 seconds. A long range of dates can take longer.
- Late means past its time to resolve and not pending, as GLPI counts it.
- The cards about open tickets show how things stand now, so the period does not change them. The weekly chart shows at most 26 weeks.
- A ticket with two technicians counts under each of them.
- In the **Entity** filter, type the exact name. Its child entities are included.
- If you miss a figure, or a new GLPI release breaks a card, [tell us](https://github.com/XJOC/mijascope/issues).
