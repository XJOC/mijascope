# Unraid templates for MijaScope

[MijaScope](https://github.com/XJOC/mijhar) builds dashboards from MySQL, MariaDB, PostgreSQL and SQLite, as a light alternative to Metabase.

`templates/mijascope.xml` is the template that Unraid Community Apps reads. The app keeps everything in `/mnt/user/appdata/mijascope`, and runs as Unraid's own `nobody:users` (99:100).

For PostgreSQL, add a variable such as `SALES_DB_URL` with the value `postgres://reader:password@host:5432/sales`, then type `SALES_DB_URL` when you add the database in the app.

Questions and problems: [issues of the main project](https://github.com/XJOC/mijhar/issues).
