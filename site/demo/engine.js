import binary from './sqlite.wasm?url&inline';

// No WASI file descriptors, network or storage. Only the seed arrives before seal().
const memory = new WebAssembly.Memory({ initial: 64, maximum: 512 });
const closed = () => 8;
const imports = {
  env: { memory },
  wasi_snapshot_preview1: {
    fd_close: closed, fd_fdstat_get: closed, fd_fdstat_set_flags: closed,
    fd_prestat_get: closed, fd_prestat_dir_name: closed, fd_read: closed,
    fd_seek: closed, fd_write: closed, path_filestat_get: closed, path_open: closed, path_unlink_file: closed,
    clock_time_get: (_id, _precision, ptr) => {
      new DataView(memory.buffer).setBigUint64(ptr, BigInt(Date.now()) * 1000000n, true);
      return 0;
    },
    proc_exit: () => { throw Error('query_failed'); },
    random_get: (ptr, n) => { crypto.getRandomValues(new Uint8Array(memory.buffer, ptr, n)); return 0; },
  },
};

const decoder = new TextDecoder();
const encoder = new TextEncoder();
let db;

function check(code) {
  if (code) throw Error(code === 9 ? 'query_timeout' : code === 23 ? 'sql_unsupported' : 'query_failed');
}

function send(sql, action) {
  if (sql.includes('\0') || sql.length > 1048576) throw Error('sql_unsupported');
  const bytes = encoder.encode(sql + '\0');
  const ptr = db.reserve(bytes.length);
  if (!ptr) throw Error('query_failed');
  try {
    new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
    check(action(ptr));
  } finally {
    db.release(ptr);
  }
}

function init(tables) {
  if (db) throw Error('query_failed');
  const wasm = Uint8Array.from(atob(binary.split(',')[1]), c => c.charCodeAt(0));
  db = new WebAssembly.Instance(new WebAssembly.Module(wasm), imports).exports;
  db._initialize();
  check(db.open_db());
  for (const sql of tables) send(sql, db.seed);
  check(db.seal());
}

function cell(i) {
  const type = db.kind(i);
  if (type === 5) return null;
  if (type < 3) return db.number(i);
  if (type === 4) throw Error('sql_unsupported');
  const ptr = db.text(i);
  const size = db.size(i);
  return decoder.decode(new Uint8Array(memory.buffer, ptr, size));
}

function read(sql) {
  send(sql, db.prepare);
  const columns = Array.from({ length: db.columns() }, (_, i) => {
    const ptr = db.name(i);
    const bytes = new Uint8Array(memory.buffer);
    return decoder.decode(bytes.subarray(ptr, bytes.indexOf(0, ptr)));
  });
  const rows = [];
  let size = 0;
  for (;;) {
    const rc = db.step();
    if (rc === 101) return { columns, rows, truncated: false };
    if (rc !== 100) check(rc);
    if (rows.length >= 10000) break;
    const row = [];
    for (let i = 0; i < columns.length; i++) {
      size += 8 + db.size(i);
      if (size > 2097152) return { columns, rows, truncated: true };
      row.push(cell(i));
    }
    rows.push(row);
  }
  return { columns, rows, truncated: true };
}

self.onmessage = ({ data: { id, tables, sql } }) => {
  try {
    if (tables) init(tables);
    self.postMessage({ id, result: read(sql) });
  } catch (error) {
    self.postMessage({ id, error: error.message === 'query_timeout' ? 'query_timeout'
      : error.message === 'sql_unsupported' ? 'sql_unsupported' : 'query_failed' });
  } finally {
    db?.finish();
  }
};
