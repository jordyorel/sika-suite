// Document store on SQLite. Every business object is a JSON document indexed by
// kind / collection / company. The API is deliberately small so that the persistence layer
// can be swapped without touching the modules.
//
// Two backends, same SQL:
//  - a local file (node:sqlite), used when TURSO_DATABASE_URL is not set (development, Render);
//  - a Turso database over HTTPS (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN), used on Netlify.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { newId } from './security.js';
import { TursoClient } from './turso.js';

const now = () => new Date().toISOString();
const AUDIT_KEEP = 500;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS docs (
    kind TEXT NOT NULL,            -- company | user | session | record | audit
    collection TEXT NOT NULL,      -- record collection name, '' otherwise
    id TEXT NOT NULL,
    company_id TEXT,
    data TEXT NOT NULL,
    PRIMARY KEY (kind, collection, id)
  )`,
  'CREATE INDEX IF NOT EXISTS docs_company ON docs (kind, collection, company_id)',
];

const SQL = {
  get: 'SELECT data FROM docs WHERE kind = ? AND collection = ? AND id = ?',
  put: `INSERT INTO docs (kind, collection, id, company_id, data) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (kind, collection, id) DO UPDATE SET data = excluded.data, company_id = excluded.company_id`,
  del: 'DELETE FROM docs WHERE kind = ? AND collection = ? AND id = ?',
  listByCompany: 'SELECT data FROM docs WHERE kind = ? AND collection = ? AND company_id = ?',
  listAll: 'SELECT data FROM docs WHERE kind = ? AND collection = ?',
  userByEmail: "SELECT data FROM docs WHERE kind = 'user' AND collection = '' AND json_extract(data, '$.email') = ?",
  userByPhone: "SELECT data FROM docs WHERE kind = 'user' AND collection = '' AND json_extract(data, '$.phoneKey') = ?",
  expireSessions: "DELETE FROM docs WHERE kind = 'session' AND json_extract(data, '$.expiresAt') < ?",
  userSessions: "DELETE FROM docs WHERE kind = 'session' AND collection = '' AND company_id = ?",
  otherSessions: "DELETE FROM docs WHERE kind = 'session' AND collection = '' AND company_id = ? AND id <> ?",
  trimAudit: `DELETE FROM docs WHERE kind = 'audit' AND collection = '' AND company_id IS ? AND json_extract(data, '$.keep') IS NULL AND id NOT IN (
    SELECT id FROM docs WHERE kind = 'audit' AND collection = '' AND company_id IS ? AND json_extract(data, '$.keep') IS NULL ORDER BY json_extract(data, '$.at') DESC LIMIT ${AUDIT_KEEP})`,
};

/** Local SQLite file through node:sqlite (loaded only when used). */
class LocalBackend {
  constructor(file) {
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    for (const s of SCHEMA) this.db.exec(s);
    this.stmts = new Map();
  }
  _prep(sql) {
    let s = this.stmts.get(sql);
    if (!s) { s = this.db.prepare(sql); this.stmts.set(sql, s); }
    return s;
  }
  all(sql, args = []) { return this._prep(sql).all(...args); }
  get(sql, args = []) { return this._prep(sql).get(...args); }
  run(sql, args = []) { return this._prep(sql).run(...args); }
  many(statements) { return statements.map(([sql, args]) => this.run(sql, args)); }
  transaction(statements) {
    this.db.exec('BEGIN');
    try { for (const [sql, args] of statements) this.run(sql, args); this.db.exec('COMMIT'); } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  close() { this.db.close(); }
}

/** Turso database over HTTPS. */
class RemoteBackend {
  constructor(url, authToken) {
    this.client = new TursoClient(url, authToken);
    this.client.many(SCHEMA.map((s) => [s]));
  }
  all(sql, args) { return this.client.all(sql, args); }
  get(sql, args) { return this.client.get(sql, args); }
  run(sql, args) { return this.client.run(sql, args); }
  many(statements) { return this.client.many(statements); }
  transaction(statements) { return this.client.transaction(statements); }
  close() { this.client.close(); }
}

export class Store extends EventEmitter {
  /**
   * file: path of a local SQLite file, or ':memory:'.
   * Or { url, authToken } for a Turso database.
   */
  constructor(file) {
    super();
    this.setMaxListeners(0); // one listener per open live-tracking stream
    this.backend = typeof file === 'object' && file?.url ? new RemoteBackend(file.url, file.authToken) : new LocalBackend(file);
    this.remote = this.backend instanceof RemoteBackend;
    this._batch = null; // writes kept aside during transaction()
  }

  close() { this.backend.close(); }

  /**
   * Runs fn with every write grouped into one transaction, sent at the end (bulk work such as
   * building the demo). Reads inside fn see the documents written so far by fn.
   */
  transaction(fn) {
    if (this._batch) return fn();
    this._batch = { statements: [], docs: new Map() };
    try {
      const result = fn();
      this.backend.transaction(this._batch.statements);
      return result;
    } finally {
      this._batch = null;
    }
  }

  /** Raw write statement (goes into the current transaction, if any). */
  run(sql, args = []) {
    if (this._batch) { this._batch.statements.push([sql, args]); return null; }
    return this.backend.run(sql, args);
  }

  // ---- generic document helpers -------------------------------------------
  _get(kind, collection, id) {
    const key = `${kind}\u0000${collection}\u0000${id}`;
    if (this._batch?.docs.has(key)) return structuredClone(this._batch.docs.get(key));
    const row = this.backend.get(SQL.get, [kind, collection, id]);
    return row ? JSON.parse(row.data) : null;
  }
  _put(kind, collection, doc, companyId = doc.companyId ?? null) {
    if (this._batch) this._batch.docs.set(`${kind}\u0000${collection}\u0000${doc.id}`, structuredClone(doc));
    this.run(SQL.put, [kind, collection, doc.id, companyId, JSON.stringify(doc)]);
    // Lets live views (guest order tracking) react the moment a record changes.
    if (kind === 'record') this.emit('change', { collection, companyId, id: doc.id });
    return doc;
  }
  _del(kind, collection, id) {
    if (this._batch) this._batch.docs.set(`${kind}\u0000${collection}\u0000${id}`, null);
    this.run(SQL.del, [kind, collection, id]);
  }
  _list(kind, collection, companyId) {
    const rows = companyId === undefined
      ? this.backend.all(SQL.listAll, [kind, collection])
      : this.backend.all(SQL.listByCompany, [kind, collection, companyId]);
    return rows.map((r) => JSON.parse(r.data));
  }

  // ---- companies, users, sessions -----------------------------------------
  getCompany(id) { return this._get('company', '', id); }
  saveCompany(c) { c.updatedAt = now(); return this._put('company', '', c, c.id); }
  insertCompany(c) { c.id ??= newId(); c.createdAt ??= now(); c.updatedAt = now(); return this._put('company', '', c, c.id); }
  listCompanies() { return this._list('company', '', undefined); }

  getUser(id) { return this._get('user', '', id); }
  getUserByEmail(email) {
    const row = this.backend.get(SQL.userByEmail, [String(email).toLowerCase()]);
    return row ? JSON.parse(row.data) : null;
  }
  getUserByPhone(key) {
    const row = this.backend.get(SQL.userByPhone, [String(key)]);
    return row ? JSON.parse(row.data) : null;
  }
  listUsers(companyId) { return this._list('user', '', companyId); }
  insertUser(u) { u.id ??= newId(); u.createdAt ??= now(); u.updatedAt = now(); return this._put('user', '', u, u.companyId); }
  saveUser(u) { u.updatedAt = now(); return this._put('user', '', u, u.companyId); }

  createSession(session) { return this._put('session', '', session, session.userId); }
  getSession(tokenHash) { return this._get('session', '', tokenHash); }
  deleteSession(tokenHash) { this._del('session', '', tokenHash); }
  /** Signs a user out everywhere (password reset, account blocked). Sessions are filed under the user id. */
  deleteUserSessions(userId) { this.run(SQL.userSessions, [userId]); }
  deleteOtherSessions(userId, keepHash) { this.run(SQL.otherSessions, [userId, keepHash || '']); }
  purgeExpiredSessions() { this.run(SQL.expireSessions, [now()]); }

  // ---- business records (module collections) ------------------------------
  list(collection, companyId, pred = () => true) {
    return this._list('record', collection, companyId).filter(pred);
  }
  find(collection, companyId, id) {
    const r = this._get('record', collection, id);
    return r && r.companyId === companyId ? r : null;
  }
  insert(collection, data) {
    const t = now();
    const doc = { id: newId(), createdAt: t, updatedAt: t, ...data };
    return this._put('record', collection, doc, doc.companyId);
  }
  save(collection, doc) { doc.updatedAt = now(); return this._put('record', collection, doc, doc.companyId); }
  remove(collection, companyId, id) {
    if (!this.find(collection, companyId, id)) return false;
    this._del('record', collection, id);
    return true;
  }

  // ---- audit trail (used by the remote supervision view) -------------------
  /**
   * Records an action and keeps the newest 500 entries of the company (one round trip). Those marked
   * `keep` (signed by a manager: discounts, cancellations, refunds…) are never trimmed.
   */
  audit(entry) {
    const doc = { id: newId(), at: now(), ...entry };
    const cid = doc.companyId ?? null;
    const statements = [[SQL.put, ['audit', '', doc.id, cid, JSON.stringify(doc)]], [SQL.trimAudit, [cid, cid]]];
    if (this._batch) this._batch.statements.push(...statements);
    else this.backend.many(statements);
    return doc;
  }
  keptAudit(companyId) {
    return this._list('audit', '', companyId).filter((a) => a.keep).sort((a, b) => b.at.localeCompare(a.at));
  }
  recentAudit(companyId, limit = 50) {
    return this._list('audit', '', companyId).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }
}

/**
 * Opens the app's database: Turso when TURSO_DATABASE_URL is set, otherwise the local file
 * (SIKA_DB, or the given default path).
 */
export function openStore(defaultFile) {
  if (process.env.TURSO_DATABASE_URL) {
    return new Store({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
  }
  return new Store(process.env.SIKA_DB || defaultFile);
}
