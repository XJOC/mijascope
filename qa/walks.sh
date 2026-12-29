# Every way on a server of its own, two at a time per screen size; the job fails when one of them stops.
mkdir -p shots logs
port=8100
declare -A walks
for spec in "en 1280 800 light" "ar 1280 800 dark" "en 390 844 dark" "ar 390 844 light"; do
  for way in table question; do
    port=$((port + 1))
    name=$(echo "$spec $way" | tr ' ' '-')
    home=$(mktemp -d)
    BIND_ADDR=127.0.0.1:$port DATABASE_PATH=$home/mijhar.db ./target/debug/mijhar > "logs/$name.server" 2>&1 &
    python3 -u qa/steps.py "http://127.0.0.1:$port" "shots/$name" $spec $way > "logs/$name.log" 2>&1 &
    walks[$name]=$!
  done
done
failed=0
for name in "${!walks[@]}"; do wait "${walks[$name]}" || { failed=1; echo "FAILED $name"; }; done
for log in logs/*.log; do echo "=== $log"; cat "$log"; done
exit $failed
