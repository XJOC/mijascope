---
title: Use MijaScope with YugabyteDB YSQL
headerTitle: MijaScope
linkTitle: MijaScope
description: Use MijaScope to query YugabyteDB YSQL data and build dashboards.
menu:
  stable_integrations:
    identifier: mijascope
    parent: tools
    weight: 72
tags:
  feature: community
type: docs
---

{{< readfile "/stable/integrations/tools/include-community-note.md" >}}

[MijaScope](https://github.com/XJOC/mijhar) is an open source (MIT licensed), self-hosted tool for SQL questions and dashboards, used in a web browser. It runs only queries that read. It connects to YugabyteDB YSQL as a PostgreSQL database. Its visual question builder does not work with PostgreSQL connections, so you write questions for YugabyteDB in SQL.

## Before you begin

Your YugabyteDB cluster should be up and running. Refer to [YugabyteDB prerequisites](../#yugabytedb-prerequisites).

## Install MijaScope

MijaScope takes the connection address from an environment variable. Set it, and then run the container. Replace the user, password, host and database with your own [connection parameters](../#connection-parameters); use port 5433 for YSQL.

```sh
export SALES_DB_URL='postgres://yugabyte:yugabyte@host.docker.internal:5433/yugabyte'
docker run -d --name mijhar -p 127.0.0.1:8080:8080 -v mijhar-data:/var/lib/mijhar \
  -e SALES_DB_URL ghcr.io/xjoc/mijhar:v2.20.2
```

On Linux without Docker Desktop, also add `--add-host=host.docker.internal:host-gateway`. The application and the image use the name Mijhar.

## Create a connection

1. Open <http://localhost:8080> and create the admin account.
1. Select **Add database**, enter a display name, and choose **PostgreSQL** as the type.
1. In the environment variable field, enter `SALES_DB_URL`, and in the schema name field, enter `public`.
1. Select **Add database**, and wait for **Database added, and the connection works**.

To run a query, choose **New**, then **SQL query**. You can save the result as a question and add it to a dashboard.

## What's next

For details on using MijaScope, refer to the [MijaScope installation guide](https://github.com/XJOC/mijhar/blob/main/docs/deploy/install.md).

YugabyteDB includes sample databases for you to explore. Refer to [Sample datasets](/stable/develop/sample-data/).
