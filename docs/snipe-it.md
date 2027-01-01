# A ready asset dashboard for Snipe-IT

[العربية](snipe-it.ar.md)

See what is checked out, which warranties end soon and which audits are late. Import one file into MijaScope, and it reads Snipe-IT's own database with an account that cannot change anything. Then share it with people who are not Snipe-IT admins.

![The Snipe-IT assets dashboard in MijaScope, filled with made-up assets](assets/snipe-it-light.png)

MijaScope is a small open-source dashboard tool. At rest it uses about [16 MB of memory](metabase-comparison.md), so it fits on the server Snipe-IT already runs on. Its screens and its image still use the name Mijhar.

## What it answers

- How many assets do we have, and how many are ready to hand out?
- Which warranties end in the next 90 days?
- Which audits are overdue?
- Which licenses are almost out of seats?
- What did our assets cost, and how many go out each month?

You can filter by company, and choose the period for check-outs.

## Put it beside Snipe-IT

These steps are for Snipe-IT running with Docker Compose, as in its own guide, with a database service called `db`.

### 1. Create a reading account

Save this as `reader.sql` beside your `docker-compose.yml`, and run the commands on this page from that folder. Write your own password in the first line. If your database is not called `snipeit`, change that too.

```sql
CREATE USER 'mijascope'@'%' IDENTIFIED BY 'change-this-password';
GRANT SELECT (id, asset_tag, name, model_id, status_id, assigned_to,
    purchase_date, purchase_cost, warranty_months, next_audit_date,
    location_id, company_id, archived, deleted_at)
  ON snipeit.assets TO 'mijascope'@'%';
GRANT SELECT (id, name, deployable, pending, archived, deleted_at)
  ON snipeit.status_labels TO 'mijascope'@'%';
GRANT SELECT (id, name, category_id)
  ON snipeit.models TO 'mijascope'@'%';
GRANT SELECT (id, name)
  ON snipeit.categories TO 'mijascope'@'%';
GRANT SELECT (id, name, currency)
  ON snipeit.locations TO 'mijascope'@'%';
GRANT SELECT (id, name)
  ON snipeit.companies TO 'mijascope'@'%';
GRANT SELECT (id, default_currency)
  ON snipeit.settings TO 'mijascope'@'%';
GRANT SELECT (id, name, seats, company_id, expiration_date,
    termination_date, deleted_at)
  ON snipeit.licenses TO 'mijascope'@'%';
GRANT SELECT (license_id, assigned_to, asset_id,
    unreassignable_seat, deleted_at)
  ON snipeit.license_seats TO 'mijascope'@'%';
GRANT SELECT (item_id, item_type, action_type, action_date,
    deleted_at)
  ON snipeit.action_logs TO 'mijascope'@'%';
```

Then run it once. The database container already knows its root password, so there is nothing to fill in:

```sh
docker compose exec -T db \
  sh -c 'exec mariadb -uroot -p"$MYSQL_ROOT_PASSWORD"' < reader.sql
```

Of Snipe-IT's data it can read these columns only. Users, passwords, e-mail addresses, serial numbers, license keys and notes stay out of its reach.

### 2. Start MijaScope

Docker names the network after the folder, such as `snipe-it_default`. If yours has another name, `docker network ls` shows it.

```sh
docker run -d --name mijascope --restart unless-stopped \
  --network snipe-it_default \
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
3. Keep **Enter the connection here**. Fill in the **Host** (`db`), the **Port** (3306), the **User** (`mijascope`) and **Password** of the reading account, and the **Database name** (`snipeit`).
4. Select **Add database** and wait for **Database added, and the connection works**.

### 4. Import the dashboard

1. Download [snipe-it.json](ready/snipe-it.json).
2. Select **New**, then **Import a dashboard draft**.
3. Choose a project or folder and your Snipe-IT database. Select **Open JSON file** and pick the file you downloaded.
4. Select **Preview draft**. Open each question once to see the query it runs. After the last one you can select **Approve and save**.
5. The dashboard opens and shows your assets as they stand now. Bookmark the page.

## Share it with people who are not admins

1. To give one company only its own figures, write its name in **Company**. Then open **Share**.
2. Tick **I understand that anyone with the link will see this data** and select **Create public link**.
3. Copy the link right away. It is shown only once.

The link shows this dashboard and nothing else, for the company you chose. It has no password, so whoever has it sees asset tags, locations and costs. You can revoke it at any time.

It starts with the address you opened MijaScope at, so a link made on `localhost` opens on that machine only. To share it with people elsewhere, first put MijaScope [behind HTTPS and set PUBLIC_URL](deploy/install.md#7-https). From then on, open it at that address yourself too.

## Good to know

- We tested it on 31 December 2026 with Snipe-IT v8.8.7, MariaDB 13.0.2 and MijaScope v2.20.2, on made-up assets. The figures [matched Snipe-IT's own](https://github.com/XJOC/mijascope/actions/runs/52904369514).
- With 502,964 assets, the slowest card took 1.5 seconds.
- It reads the database itself, so it shows every company until you fill in **Company**, whatever a user may see in Snipe-IT.
- Archived assets count only under **Assets by status**.
- The period changes the check-outs only. The other cards show how things stand now.
- Costs in different currencies are never added together.
- The warranty and audit tables show at most 100 assets each.
- If you miss a figure, or a new Snipe-IT release breaks a card, [tell us](https://github.com/XJOC/mijascope/issues).
