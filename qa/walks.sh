# Every way on a server of its own, four at a time; the job fails when one of them stops.
mkdir -p shots logs
port=8100
failed=0
together() {
  declare -A walks=()
  for spec in "$@"; do
    port=$((port + 1))
    name=$(echo "$spec" | tr ' ' '-')
    home=$(mktemp -d)
    BIND_ADDR=127.0.0.1:$port DATABASE_PATH=$home/mijhar.db ./target/debug/mijhar > "logs/$name.server" 2>&1 &
    python3 -u qa/steps.py "http://127.0.0.1:$port" "shots/$name" $spec > "logs/$name.log" 2>&1 &
    walks[$name]=$!
  done
  for name in "${!walks[@]}"; do wait "${walks[$name]}" || { failed=1; echo "FAILED $name"; }; done
}
for kind in postgres sqlite; do
  together "en 1280 800 light new-$kind" "ar 1280 800 dark new-$kind" "en 390 844 dark new-$kind" "ar 390 844 light new-$kind"
  together "en 1280 800 dark table-$kind" "ar 1280 800 light table-$kind" "en 390 844 light table-$kind" "ar 390 844 dark table-$kind"
done
together "en 1280 800 light new-mysql" "ar 390 844 light new-mysql"
for log in logs/*.log; do echo "=== $log"; grep -E 'ARRIVED|STOPPED|WRONG|PAGE ERROR|CONSOLE|REFUSED' "$log"; done
exit $failed
