#!/usr/bin/env bash
# Runs the guide's own shell block against YugabyteDB started the way its quick start says.
set -euo pipefail
YB=yugabytedb/yugabyte:2026.1.3.3-b3
export YB_PASSWORD="Yb-$(openssl rand -hex 16)" ADMIN_PASSWORD="Ad-$(openssl rand -hex 16)"
echo "::add-mask::$YB_PASSWORD"; echo "::add-mask::$ADMIN_PASSWORD"
docker run -d --name yugabyte -p 7000:7000 -p 9000:9000 -p 15433:15433 -p 5433:5433 -p 9042:9042 \
  -e YSQL_PASSWORD="$YB_PASSWORD" "$YB" bin/yugabyted start --background=false >/dev/null
sql() { docker exec -e PGPASSWORD="$YB_PASSWORD" yugabyte bash -c 'bin/ysqlsh -h "$(hostname)" -U yugabyte -d yugabyte -v ON_ERROR_STOP=1 -At "$@"' _ "$@"; }
for i in $(seq 90); do sql -c 'select 1' >/dev/null 2>&1 && break; [ "$i" = 90 ] && { docker logs yugabyte | tail -30; exit 1; }; sleep 3; done
sql -c 'select version()'
for f in schema products users orders reviews; do sql -q -f "share/$f.sql" >/dev/null; echo "loaded $f"; done
sql -c "select 'orders', count(*) from public.orders"

# The block between the fences, with only the password replaced and, for Linux, the noted option added.
awk '/^```sh$/{on=1;next} /^```$/{on=0} on' qa/mijascope.md > block.sh
sed -i "s#yugabyte:yugabyte@#yugabyte:$YB_PASSWORD@#; s#ghcr.io/xjoc/mijhar#--add-host=host.docker.internal:host-gateway ghcr.io/xjoc/mijhar#" block.sh
. ./block.sh
rm block.sh
for i in $(seq 60); do curl -fs http://localhost:8080/api/v1/health >/dev/null && break; [ "$i" = 60 ] && { docker logs mijhar; exit 1; }; sleep 1; done
echo "PASS guide docker commands"

before=$(sql -c 'select sum(quantity) from orders')
status=0; node qa/guide.mjs || status=$?
echo "sum of quantity before and after the browser steps: $before $(sql -c 'select sum(quantity) from orders')"
docker logs mijhar 2>&1 | grep -E 'WARN|ERROR' | sed "s#$YB_PASSWORD#***#g" | head -20 || true
exit $status
