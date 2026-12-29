#!/usr/bin/env bash
# The Compose file of docs/deploy/install.md, read from the guide itself, with the published image.
set -euo pipefail
api=http://localhost:8080/api/v1
guide=$PWD/docs/deploy/install.md
mkdir -p try && cd try
python3 - "$guide" > compose.yaml <<'PY'
import pathlib, re, sys
section = pathlib.Path(sys.argv[1]).read_text().split("### The same with Docker Compose\n", 1)[1]
print(re.search(r"```yaml\n(.*?)```", section, re.S).group(1), end="")
PY
cat compose.yaml
up() { for _ in $(seq 100); do curl -fsS "$api/health" 2> /dev/null && { echo " after $1"; return; }; sleep 0.2; done; echo "NO ANSWER after $1"; return 1; }
send() { curl -sS -o answer.json -w '%{http_code}' -b jar -c jar -H 'origin: http://localhost:8080' -H 'content-type: application/json' -X "$1" "$api$2" ${3:+-d "$3"}; }
expect() { [ "$1" = "$2" ] && echo "ok    $3 ($1)" || { echo "WRONG $3: $1 instead of $2: $(cat answer.json)"; exit 1; }; }
person='{"email":"owner@example.invalid","password":"generated-owner-word"}'

docker compose config -q && echo "ok    the file is valid"
docker run -d --name mijhar --restart unless-stopped -p 127.0.0.1:8080:8080 -v mijhar-data:/var/lib/mijhar ghcr.io/xjoc/mijhar:latest > /dev/null
up "the command"
expect "$(send POST /auth/setup '{"email":"owner@example.invalid","name":"Owner","password":"generated-owner-word"}')" 201 "the first account"
docker rm -f mijhar > /dev/null

docker compose up -d
up "moving to Compose"
expect "$(send POST /auth/password "$person")" 200 "the same account signs in"

docker network create shop > /dev/null
docker run -d --name shop-db --network shop -e POSTGRES_PASSWORD=sample-root -e POSTGRES_DB=shop postgres:17 > /dev/null
for _ in $(seq 60); do docker exec shop-db pg_isready -h 127.0.0.1 > /dev/null 2>&1 && break; sleep 0.5; done
docker exec -i shop-db psql -q -v ON_ERROR_STOP=1 -U postgres shop < ../qa/shop-postgres.sql
python3 - <<'PY'
import pathlib
file = pathlib.Path("compose.yaml")
text = file.read_text()
text = text.replace("      - mijhar-data:/var/lib/mijhar\n", "      - mijhar-data:/var/lib/mijhar\n    environment:\n      SALES_DB_URL: postgres://reader:sample-reader@shop-db:5432/shop\n    networks: [shop]\n", 1)
file.write_text(text + "\nnetworks:\n  shop:\n    external: true\n")
PY
docker compose up -d
up "adding a database of another project"
expect "$(send POST /auth/password "$person")" 200 "still the same account"
expect "$(send POST /admin/projects '{"name":"Shop","slug":"shop","kind":"postgres","env_url_key":"SALES_DB_URL","connection":null,"db_name":"public","max_connections":2,"max_rows":5000,"max_bytes":1048576,"query_timeout_ms":8000,"is_active":true}')" 201 "the database is added"
id=$(python3 -c 'import json; print(json.load(open("answer.json"))["id"])')
expect "$(send POST "/admin/projects/$id/test")" 200 "the connection is tried"; cat answer.json; echo
expect "$(send GET "/projects/$id/tables/orders/rows?page=1&per_page=20")" 200 "its rows are read"

docker compose pull -q
docker compose up -d
up "an update"
expect "$(send GET "/projects/$id/tables/orders/rows?page=1&per_page=20")" 200 "still signed in, rows still read"
docker compose ps
echo "ALL AS EXPECTED"
