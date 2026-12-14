// Synchronous client for a Turso (libSQL) database over its HTTP API (Hrana v2 "pipeline").
//
// The rest of the app uses the database synchronously (node:sqlite style). Turso is reached over
// the network, which is asynchronous in Node, so each request is made by a small worker thread
// while this thread waits on a shared memory flag (Atomics.wait), then reads the answer with
// receiveMessageOnPort. No dependency is needed: the worker uses the built-in fetch.
import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';

const WORKER_SOURCE = `
const { parentPort } = require('node:worker_threads');
parentPort.on('message', async ({ signal, port, url, token, body, timeoutMs }) => {
  let msg;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    msg = res.ok ? { ok: true, text } : { ok: false, error: 'HTTP ' + res.status + ' : ' + text.slice(0, 500) };
  } catch (err) {
    msg = { ok: false, error: String((err && err.message) || err) };
  }
  port.postMessage(msg);
  port.close();
  Atomics.store(signal, 0, 1);
  Atomics.notify(signal, 0);
});
`;

const toArg = (v) => {
  if (v === null || v === undefined) return { type: 'null' };
  if (typeof v === 'number') return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v };
  return { type: 'text', value: String(v) };
};
const fromValue = (v) => {
  switch (v?.type) {
    case 'null': return null;
    case 'integer': return Number(v.value);
    case 'float': return v.value;
    case 'blob': return Buffer.from(v.base64, 'base64');
    default: return v?.value;
  }
};
const stmt = (sql, args = []) => ({ type: 'execute', stmt: { sql, args: args.map(toArg) } });

export class TursoClient {
  constructor(url, authToken, { timeoutMs = 30_000 } = {}) {
    if (!url) throw new Error('TURSO_DATABASE_URL manquant / missing');
    this.baseUrl = String(url).trim().replace(/^libsql:\/\//, 'https://').replace(/\/+$/, '');
    this.token = authToken || '';
    this.timeoutMs = timeoutMs;
    this.worker = new Worker(WORKER_SOURCE, { eval: true });
    this.worker.unref(); // never keeps the process alive on its own
  }

  /** Sends one pipeline request and waits for the answer. Returns the parsed JSON body. */
  _send(requests, baton = null) {
    const signal = new Int32Array(new SharedArrayBuffer(4));
    const { port1, port2 } = new MessageChannel();
    this.worker.postMessage(
      { signal, port: port2, url: `${this.baseUrl}/v2/pipeline`, token: this.token, body: JSON.stringify({ baton, requests }), timeoutMs: this.timeoutMs },
      [port2],
    );
    const waited = Atomics.wait(signal, 0, 0, this.timeoutMs + 5_000);
    const received = receiveMessageOnPort(port1);
    port1.close();
    if (waited === 'timed-out' || !received) throw new Error('Turso : pas de réponse / no answer');
    const msg = received.message;
    if (!msg.ok) throw new Error(`Turso : ${msg.error}`);
    const out = JSON.parse(msg.text);
    if (out.base_url) this.baseUrl = String(out.base_url).replace(/\/+$/, '');
    return out;
  }

  /** Runs statements [[sql, args], …] in one round trip. Returns one result per statement. */
  _run(statements, { baton = null, close = true } = {}) {
    const requests = statements.map(([sql, args]) => stmt(sql, args));
    if (close) requests.push({ type: 'close' });
    const out = this._send(requests, baton);
    const results = out.results.slice(0, statements.length).map((r, i) => {
      if (r.type !== 'ok') {
        const e = new Error(`Turso : ${r.error?.message || 'erreur'} (${statements[i][0].slice(0, 80)})`);
        e.code = r.error?.code;
        throw e;
      }
      const res = r.response.result;
      const names = res.cols.map((c) => c.name);
      return {
        rows: res.rows.map((row) => Object.fromEntries(row.map((v, k) => [names[k], fromValue(v)]))),
        changes: res.affected_row_count,
      };
    });
    return { results, baton: out.baton };
  }

  all(sql, args) { return this._run([[sql, args]]).results[0].rows; }
  get(sql, args) { return this.all(sql, args)[0]; }
  run(sql, args) { return this._run([[sql, args]]).results[0]; }
  /** Several statements in one round trip (not a transaction). */
  many(statements) { return statements.length ? this._run(statements).results : []; }

  /**
   * Runs many write statements as one transaction, in chunks of about `chunkBytes` per request
   * (large imports). The connection is kept between requests with the "baton".
   */
  transaction(statements, { chunkBytes = 2_000_000 } = {}) {
    let baton = null;
    let chunk = [['BEGIN']];
    let size = 0;
    const flush = (last) => {
      if (last) chunk.push(['COMMIT']);
      baton = this._run(chunk, { baton, close: last }).baton;
      chunk = [];
      size = 0;
    };
    try {
      for (const s of statements) {
        chunk.push(s);
        size += s[0].length + JSON.stringify(s[1] || []).length;
        if (size >= chunkBytes) flush(false);
      }
      flush(true);
    } catch (err) {
      if (baton) { try { this._run([['ROLLBACK']], { baton }); } catch { /* the stream is gone: Turso rolls back */ } }
      throw err;
    }
  }

  close() { this.worker.terminate(); }
}
