// Runs the SQL of src/postgres.js in its own thread, over one PostgreSQL connection.
// One request at a time, in the order received: transactions never mix.
import { parentPort, workerData } from 'node:worker_threads';
import pg from 'pg';

const { url, schema, startMs } = workerData;
const TEXT_JSON = { getTypeParser: (oid, format) => (oid === pg.types.builtins.JSON ? (v) => v : oid === pg.types.builtins.INT8 ? Number : pg.types.getTypeParser(oid, format)) };
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

let client = null;
let everConnected = false;
const names = new Map(); // SQL text → name of the prepared statement

async function connect() {
  const c = new pg.Client({
    connectionString: url, types: TEXT_JSON, application_name: 'sika-suite', keepAlive: true,
    connectionTimeoutMillis: 5000, query_timeout: 60_000,
  });
  c.on('error', () => { if (client === c) client = null; }); // the server went away: connect again at the next request
  try {
    await c.connect();
    if (schema) {
      await c.query(`CREATE SCHEMA IF NOT EXISTS ${pg.escapeIdentifier(schema)}`);
      await c.query(`SET search_path TO ${pg.escapeIdentifier(schema)}`);
    }
  } catch (err) { c.end().catch(() => {}); throw err; }
  client = c;
  everConnected = true;
}

/** The database may still be starting when the app does: the first connection is tried for a while. */
async function ready() {
  const until = Date.now() + (everConnected ? 0 : startMs);
  while (!client) {
    try { await connect(); } catch (err) {
      // A wrong password or an unknown database will not fix itself (57P03: still starting).
      if (Date.now() >= until || (/^(28|3D)/.test(err.code || ''))) throw err;
      await sleep(500);
    }
  }
}

async function query([sql, args = []]) {
  if (!args.length) { const r = await client.query(sql); return { rows: r.rows || [], changes: r.rowCount || 0 }; }
  if (!names.has(sql)) names.set(sql, `s${names.size}`);
  const r = await client.query({ name: names.get(sql), text: sql, values: args });
  return { rows: r.rows, changes: r.rowCount || 0 };
}

async function execute({ statements, tx }) {
  const out = [];
  if (!tx) { for (const s of statements) out.push(await query(s)); return out; }
  await client.query('BEGIN');
  try {
    for (const s of statements) await query(s);
    await client.query('COMMIT');
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    throw err;
  }
  return out;
}

const lost = (err) => !client || /^(08|57P0)/.test(err.code || '') || /^(ECONN|EPIPE|ETIMEDOUT)/.test(err.code || '') || /Connection terminated|not queryable|read timeout/i.test(err.message || '');

async function handle(job) {
  for (let attempt = 0; ; attempt++) {
    try {
      await ready();
      return { ok: true, results: await execute(job) };
    } catch (err) {
      const gone = lost(err);
      if (gone && client) { client.end().catch(() => {}); client = null; }
      // Every write here can be sent twice without harm (full documents, deletions by id).
      if (gone && attempt === 0 && everConnected) continue;
      return { ok: false, error: err.message || err.code || String(err), code: err.code || null };
    }
  }
}

let queue = Promise.resolve();
parentPort.on('message', ({ signal, port, job }) => {
  queue = queue.then(async () => {
    port.postMessage(await handle(job));
    port.close();
    Atomics.store(signal, 0, 1);
    Atomics.notify(signal, 0);
  });
});
