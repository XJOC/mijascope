# Dashboards over the history of a Dolt database

[العربية](dolt.ar.md)

Put the history of your Dolt data on a dashboard: how a figure moved from commit to commit, what changed most, and who committed. MijaScope is a small open-source dashboard tool that runs on your own server and only reads your database.

![A dashboard named Price list history: a line of the average price after each commit, the number of price changes, a table of the biggest changes and bars of commits by author](assets/dolt-light.png)

The example is a made-up price list with 12 products, 31 commits and 3 authors.

## Connect Dolt

In Dolt, create an account that can only read your database, here `shop`:

```sql
CREATE USER 'reader'@'%' IDENTIFIED BY 'choose-a-password';
GRANT SELECT ON shop.* TO 'reader'@'%';
```

Dolt must listen on an address that the container can reach, not only on `127.0.0.1`. For example, start it with `dolt sql-server -H 0.0.0.0`, and keep its port closed to the internet.

Start MijaScope with Docker:

```sh
docker run -d --name mijhar -p 127.0.0.1:8080:8080 \
  -v mijhar-data:/var/lib/mijhar \
  --add-host=host.docker.internal:host-gateway \
  ghcr.io/xjoc/mijhar:v2.20.2
```

Open `http://localhost:8080`, then:

1. Enter your email, name and password, and select **Create admin account**.
2. Select **Add database**. Enter a **Name** and choose **MySQL or MariaDB** as the **Database type**.
3. Keep **Enter the connection here**. For a Dolt server on the same machine, the **Host** is `host.docker.internal`. Then fill in **Port** (Dolt uses 3306 by default), **User**, **Password** and **Database name**.
4. Select **Add database** and wait for **Database added, and the connection works**.

## Build the dashboard

Do this for each of the four queries below:

1. Select **New**, then **SQL query**. Paste the query and select **Run**.
2. Open **Charts and options** and pick the **Display type**.
3. Enter a **Question name**. Select **Save question**, then **Save**.
4. Select **Add to a dashboard**. The first time, enter a **New dashboard name**. For the other three, pick that dashboard. Then select **Add to dashboard**.

Replace `products`, `name` and `price` with your own table and columns.

### Average price after each commit

The table `dolt_history_products` holds the rows of `products` as they were at every commit. Display it as **Line**.

```sql
SELECT DATE(commit_date) AS `Date`, ROUND(AVG(price), 2) AS `Average price`
FROM dolt_history_products
GROUP BY commit_hash, commit_date
ORDER BY commit_date;
```

### Price changes on record

The table `dolt_diff_products` has a row for each change between commits. Display this count as **KPI**.

```sql
SELECT COUNT(*) AS `Price changes`
FROM dolt_diff_products
WHERE diff_type = 'modified' AND from_price <> to_price;
```

### Biggest price changes

The same table holds the value before and after each change. Display it as **Table**.

```sql
SELECT to_name AS `Product`, from_price AS `Before`, to_price AS `After`,
  ROUND((to_price - from_price) * 100 / from_price, 1) AS `Change %`
FROM dolt_diff_products
WHERE diff_type = 'modified' AND from_price <> to_price
ORDER BY ABS((to_price - from_price) / from_price) DESC, to_commit_date DESC
LIMIT 8;
```

### Commits by author

The table `dolt_log` lists the commits. The `WHERE` line keeps the three authors of the example, so remove it for your own data. Display it as **Bars**.

```sql
SELECT committer AS `Author`, COUNT(*) AS `Commits`
FROM dolt_log
WHERE email IN ('nora@example.com', 'sam@example.com', 'lina@example.com')
GROUP BY committer
ORDER BY `Commits` DESC;
```

## What does not work yet

The SQL editor refuses `AS OF`. A view that uses it works, so create the view in Dolt and query the view:

```sql
CREATE VIEW prices_end_of_october AS SELECT * FROM products AS OF TIMESTAMP('2026-10-31');
```

The screens still say Mijhar, the project's first name. This page was tested with Dolt 2.9.1 and MijaScope 2.20.2.

## Repeat the example

On a Linux machine with Docker, Node.js 22 and ports 3307 and 8080 free:

```sh
curl -fsSLO https://raw.githubusercontent.com/XJOC/mijhar/fa40c3cd7ef22433243dff57f27f1968007f8312/qa/dolt-picture.mjs
npm install playwright@1 && npx playwright install --with-deps chromium
KEEP=1 node dolt-picture.mjs
```

The [script](https://github.com/XJOC/mijhar/blob/fa40c3cd7ef22433243dff57f27f1968007f8312/qa/dolt-picture.mjs) builds the data and the dashboard, leaves Dolt and MijaScope running, and prints how to sign in.
