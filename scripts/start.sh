#!/usr/bin/env bash
# One container with the whole of a small Druid in it.
set -euo pipefail
version="$1" accounts="$2" buffers="$3"
python3 scripts/data.py data "$version"
chmod -R a+rX data
docker pull --quiet "apache/druid:$version"
docker run --detach --name druid -p 8888:8888 -p 8081:8081 -p 8082:8082 \
  -v "$PWD/data:/data:ro" -v "$PWD/scripts/inside.sh:/inside.sh:ro" \
  --entrypoint /bin/sh "apache/druid:$version" /inside.sh "$accounts" "$buffers"
