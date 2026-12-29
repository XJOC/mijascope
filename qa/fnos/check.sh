#!/usr/bin/env bash
# Starts the compose file the way fnOS would: as the app's own user, with the
# app's data folder mounted, then proves the admin account outlives a restart,
# a recreate (what an update does) and tightened or loosened file modes.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"

sudo useradd --system --no-create-home mijascope
export DOCKER_MIRROR= TRIM_SERVICE_PORT=8080 TRIM_PKGVAR=/tmp/vol1/@appdata/mijascope
export TRIM_UID TRIM_GID
TRIM_UID="$(id -u mijascope)"
TRIM_GID="$(id -g mijascope)"
sudo install -d -o mijascope -g mijascope -m 0755 "$TRIM_PKGVAR"
# The store's build step replaces the version and nothing else.
sed 's/${VERSION}/2.20.2/g' "$here/docker-compose.yaml" > /tmp/docker-compose.yaml
grep 'image:' /tmp/docker-compose.yaml

compose() { docker compose -f /tmp/docker-compose.yaml "$@"; }
address="http://$(hostname -I | cut -d' ' -f1):8080"
ready() {
    for _ in $(seq 60); do
        curl -fsS "$address/api/v1/health" 2> /dev/null && echo && return
        sleep 0.5
    done
    compose logs
    return 1
}
post() {
    curl -sS -o /tmp/answer -w '%{http_code}' -c /tmp/jar -b /tmp/jar \
        -H "Origin: $1" -H 'Content-Type: application/json' --data "$3" "$1$2"
}
account='{"email":"owner@example.com","password":"a-long-sample-password"}'
signed_in() {
    rm -f /tmp/jar
    test "$(post "$address" /api/v1/auth/password "$account")" -lt 300
    curl -fsS -b /tmp/jar "$address/api/v1/auth/me" | grep -q '"owner@example.com"'
    echo "$1: the account signs in"
}

compose up -d
ready
"$here/main" status && echo "status script: running"
code="$(post "$address" /api/v1/auth/setup "${account%\}},\"name\":\"Sample Owner\"}")"
echo "create the admin account at $address: HTTP $code"
test "$code" -lt 300
signed_in "after setup"

compose stop
if "$here/main" status; then echo "status script reports running after stop"; exit 1; fi
echo "status script: stopped"
compose start
ready
signed_in "after stop and start"

compose down
compose up -d
ready
signed_in "after removing and recreating the container"

compose down
sudo chmod 0644 "$TRIM_PKGVAR"/secret.key "$TRIM_PKGVAR"/mijhar.db
compose up -d
ready
signed_in "after the data files were given mode 0644"

sudo ls -ln "$TRIM_PKGVAR"
test "$(sudo stat -c %u "$TRIM_PKGVAR/mijhar.db")" = "$TRIM_UID"
for name in "http://nas.local:8080" "http://nas.example.com:8080"; do
    code="$(curl -sS -o /dev/null -w '%{http_code}' --resolve "${name#http://}:127.0.0.1" \
        -H "Origin: $name" -H 'Content-Type: application/json' --data "$account" "$name/api/v1/auth/password")"
    echo "sign in at $name without PUBLIC_URL: HTTP $code"
done
docker stats --no-stream --format '{{.Name}} {{.MemUsage}}'
