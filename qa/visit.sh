# The visit of visit.py for machines that have no Chrome: the same requests, with a cookie jar.
# Usage: visit.sh [--signed-up] <address>...
set -eu
door=auth/setup; body='{"name":"Sample Owner","email":"owner@example.com","password":"a-long-sample-password"}'
in='{"email":"owner@example.com","password":"a-long-sample-password"}'
[ "$1" = --signed-up ] && { shift; door=auth/password; body=$in; }
for address in "$@"; do
  jar=$(mktemp)
  made=$(curl -sS -c "$jar" -o /dev/null -w '%{http_code}' -H "Origin: $address" -H 'Content-Type: application/json' -d "$body" "$address/api/v1/$door")
  me=$(curl -sS -b "$jar" -o /dev/null -w '%{http_code}' "$address/api/v1/auth/me")
  echo "$address | $door: $made | after it: $me"
  [ "$me" = 200 ] || exit 1
  door=auth/password; body=$in
done
