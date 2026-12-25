// Synchronous PostgreSQL client.
//
// The rest of the app uses the database synchronously: a route reads, checks and writes with nothing
// in between, which is what keeps two tills from closing the same bill. PostgreSQL is reached over
// the network, asynchronous in Node, so a worker thread (src/pg-worker.js) talks to it while this
// thread waits on a shared memory flag (Atomics.wait) and then reads the answer.
import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';

export class PostgresClient {
  /** schema: keeps everything in a schema of its own (tests). startMs: how long to wait for a database that is starting. */
  constructor(url, { schema = null, startMs = 30_000, timeoutMs = 150_000 } = {}) {
    if (!url) throw new Error('DATABASE_URL manquant / missing');
    this.timeoutMs = timeoutMs;
    this.worker = new Worker(new URL('./pg-worker.js', import.meta.url), { workerData: { url, schema, startMs } });
    this.worker.unref(); // never keeps the process alive on its own
  }

  _send(job) {
    const signal = new Int32Array(new SharedArrayBuffer(4));
    const { port1, port2 } = new MessageChannel();
    this.worker.postMessage({ signal, port: port2, job }, [port2]);
    const waited = Atomics.wait(signal, 0, 0, this.timeoutMs);
    const received = receiveMessageOnPort(port1);
    port1.close();
    if (waited === 'timed-out' || !received) throw new Error('PostgreSQL : pas de réponse / no answer');
    const msg = received.message;
    if (!msg.ok) throw Object.assign(new Error(`PostgreSQL : ${msg.error}`), { code: msg.code });
    return msg.results;
  }

  all(sql, args = []) { return this._send({ statements: [[sql, args]] })[0].rows; }
  get(sql, args) { return this.all(sql, args)[0]; }
  run(sql, args = []) { return this._send({ statements: [[sql, args]] })[0]; }
  /** Several statements in one go (not a transaction). */
  many(statements) { return statements.length ? this._send({ statements }) : []; }
  /** All the statements, or none. */
  transaction(statements) { if (statements.length) this._send({ statements, tx: true }); }
  close() { this.worker.terminate(); }
}
