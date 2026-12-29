# Every way on a server of its own, two screens at a time; the job fails when one of them stops.
mkdir -p shots logs store
# The tutorial's own lines make its file, so the walk also reads the tutorial.
(cd store && sed -n "/^  python3 - <<'PY'$/,/^PY$/p" ../docs/try-store.md | sed '1d;$d' | python3 -)
export SALES_DB_URL=postgres://reader:sample-reader@127.0.0.1:5432/shop SALES_DB_FILE=sqlite://$PWD/store/mijascope-trial/orders.db
port=8100
failed=0
together() {
  declare -A walks=()
  for spec in "$@"; do
    for way in $ways; do
      port=$((port + 1))
      name=$(echo "$spec $way" | tr ' ' '-')
      home=$(mktemp -d)
      BIND_ADDR=127.0.0.1:$port DATABASE_PATH=$home/mijhar.db ./target/debug/mijhar > "logs/$name.server" 2>&1 &
      python3 -u qa/steps.py "http://127.0.0.1:$port" "shots/$name" $spec $way > "logs/$name.log" 2>&1 &
      walks[$name]=$!
    done
  done
  for name in "${!walks[@]}"; do wait "${walks[$name]}" || { failed=1; echo "FAILED $name"; }; done
}
for ways in "table question" "postgres sqlite"; do
  together "en 1280 800 light" "ar 1280 800 dark"
  together "en 390 844 dark" "ar 390 844 light"
done
for log in logs/*.log; do echo "=== $log"; cat "$log"; done
exit $failed
