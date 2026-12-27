#!/usr/bin/env bash
set -euo pipefail

# Run only while packaging the website, inside its disposable build tree.
read -r version digest < <(awk -F'"' '
  /^name = "libsqlite3-sys"$/ { wanted=1 }
  wanted && /^version =/ { version=$2 }
  wanted && /^checksum =/ { print version, $2; exit }
' "$1")
crate=libsqlite3-sys-$version
curl --disable -fsSL --max-time 90 --retry 2 "https://static.crates.io/crates/libsqlite3-sys/$crate.crate" -o sqlite.tar.gz
echo "$digest  sqlite.tar.gz" | shasum -a 256 -c -
tar -xzf sqlite.tar.gz "$crate/sqlite3/sqlite3.c"
zig cc --target=wasm32-wasi -mexec-model=reactor -Oz -Wl,-z,stack-size=2097152 -Wl,--import-memory \
    -DSQLITE_OS_KV=1 -DSQLITE_THREADSAFE=0 -DSQLITE_TEMP_STORE=3 -DSQLITE_DQS=0 \
    -DSQLITE_OMIT_LOAD_EXTENSION -DSQLITE_OMIT_SHARED_CACHE -DSQLITE_OMIT_WAL \
    -DSQLITE_OMIT_DEPRECATED -DSQLITE_OMIT_DESERIALIZE -DSQLITE_MAX_MMAP_SIZE=0 \
    -DSQLITE_MAX_LENGTH=1048576 -DSQLITE_MAX_COLUMN=128 -DSQLITE_MAX_SQL_LENGTH=1048576 \
    -I "$crate/sqlite3" mirror/sqlite.c -o mirror/sqlite.wasm
