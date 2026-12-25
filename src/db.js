// Document store on PostgreSQL. Every business object is a JSON document indexed by
// kind / collection / company. The API is deliberately small: the modules never write SQL.
import { EventEmitter } from 'node:events';
import { newId } from './security.js';
import { PostgresClient } from './postgres.js';

const now = () => new Date().toISOString();
const AUDIT_KEEP = 500;

/** The database of compose.yml, on this computer. Online, DATABASE_URL is always set. */
export const LOCAL_DATABASE = 'postgres://sika:sika@127.0.0.1:5440/sika';

// data is `json`, not `jsonb`: the text is kept exactly as written. seq is the order of creation, which
// the lists follow (PostgreSQL has no order of its own: a changed row moves).
// docs_company starts with the company, so that it is never mistaken for the primary key when one
// document is read (on a table just filled, PostgreSQL cannot tell which of the two is better).
// COLLATE "C": dates are compared byte by byte, whatever the language of the server.
const SCHEMA = `
  SELECT pg_advisory_xact_lock(74521);
  CREATE TABLE IF NOT EXISTS docs (
    kind TEXT NOT NULL,            -- company | user | session | record | audit
    collection TEXT NOT NULL,      -- record collection name, '' otherwise
    id TEXT NOT NULL,
    company_id TEXT,
    data JSON NOT NULL,
    seq BIGINT GENERATED ALWAYS AS IDENTITY,
    PRIMARY KEY (kind, collection, id)
  );
  CREATE INDEX IF NOT EXISTS docs_company ON docs (company_id, kind, collection, seq);
  CREATE INDEX IF NOT EXISTS docs_user_email ON docs ((data->>'email')) WHERE kind = 'user';
  CREATE INDEX IF NOT EXISTS docs_user_phone ON docs ((data->>'phoneKey')) WHERE kind = 'user';
  CREATE INDEX IF NOT EXISTS docs_audit_trim ON docs (company_id, (data->>'at') COLLATE "C" DESC) WHERE kind = 'audit' AND data->>'keep' IS NULL;
`;

// The old entries of one company beyond the newest 500, those marked `keep` aside.
const trimAudit = (who) => `DELETE FROM docs WHERE kind = 'audit' AND collection = '' AND id = ANY (ARRAY(
    SELECT id FROM docs WHERE kind = 'audit' AND data->>'keep' IS NULL AND ${who} ORDER BY company_id, (data->>'at') COLLATE "C" DESC OFFSET ${AUDIT_KEEP}))`;

const SQL = {
  get: 'SELECT data FROM docs WHERE kind = $1 AND collection = $2 AND id = $3',
  // One or many documents at once (arrays), created in the order given.
  put: `INSERT INTO docs (kind, collection, id, company_id, data)
    SELECT k, c, i, o, d::json FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[]) WITH ORDINALITY AS t (k, c, i, o, d, n) ORDER BY n
    ON CONFLICT (kind, collection, id) DO UPDATE SET data = excluded.data, company_id = excluded.company_id`,
  del: 'DELETE FROM docs WHERE kind = $1 AND collection = $2 AND id = $3',
  listByCompany: 'SELECT data FROM docs WHERE kind = $1 AND collection = $2 AND company_id = $3 ORDER BY seq',
  listAll: 'SELECT data FROM docs WHERE kind = $1 AND collection = $2 ORDER BY seq',
  userByEmail: "SELECT data FROM docs WHERE kind = 'user' AND collection = '' AND data->>'email' = $1 ORDER BY seq LIMIT 1",
  userByPhone: "SELECT data FROM docs WHERE kind = 'user' AND collection = '' AND data->>'phoneKey' = $1 ORDER BY seq LIMIT 1",
  expireSessions: `DELETE FROM docs WHERE kind = 'session' AND (data->>'expiresAt') COLLATE "C" < $1`,
  userSessions: "DELETE FROM docs WHERE kind = 'session' AND collection = '' AND company_id = $1",
  otherSessions: "DELETE FROM docs WHERE kind = 'session' AND collection = '' AND company_id = $1 AND id <> $2",
  trimAudit: trimAudit('company_id = $1'),
  trimAuditNone: trimAudit('company_id IS NULL'),
};

const isPut = (s) => s[0] === SQL.put;
/** Documents written one after the other go in one statement; written twice, the last version wins. */
function packPuts(statements, maxBytes = 8_000_000) {
  const out = [];
  let group = new Map();
  let size = 0;
  const flush = () => {
    if (!group.size) return;
    const rows = [...group.values()];
    out.push([SQL.put, [0, 1, 2, 3, 4].map((i) => rows.map((r) => r[i]))]);
    group = new Map();
    size = 0;
  };
  for (const s of statements) {
    if (!isPut(s)) { flush(); out.push(s); continue; }
    group.set(s[1].slice(0, 3).join('\u0000'), s[1]);
    size += s[1][4].length;
    if (size >= maxBytes) flush();
  }
  flush();
  return out;
}

// PostgreSQL cannot read a text that holds the character 0 or half of an emoji (a bad copy and
// paste, or somebody trying): one such name would break every search. They are taken out.
const UNREADABLE = /\\u(?:0000|d[89a-f][0-9a-f]{2})/i;
const cleanText = (t) => t.replaceAll('\u0000', '').toWellFormed();
function cleanValue(v) {
  if (typeof v === 'string') return cleanText(v);
  if (Array.isArray(v)) return v.map(cleanValue);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [cleanText(k), cleanValue(x)]));
  return v;
}
export const cleanJson = (text) => (UNREADABLE.test(text) ? JSON.stringify(cleanValue(JSON.parse(text))) : text);
const cleanArg = (v) => (typeof v === 'string' ? cleanText(v) : v);

export class Store extends EventEmitter {
  /** url: postgres://user:password@host:port/database. options: see PostgresClient. */
  constructor(url, options) {
    super();
    this.setMaxListeners(0); // one listener per open live-tracking stream
    this.backend = new PostgresClient(url, options);
    try { this.backend.run(SCHEMA); } catch (err) { this.backend.close(); throw err; }
    this._batch = null; // writes kept aside during transaction()
  }

  close() { this.backend.close(); }
  /** Throws if the database does not answer. */
  ping() { this.backend.get('SELECT 1 AS ok'); }

  /**
   * Runs fn with every write grouped into one transaction, sent at the end (bulk work such as
   * building the demo). Reads inside fn see the documents written so far by fn.
   */
  transaction(fn) {
    if (this._batch) return fn();
    this._batch = { statements: [], docs: new Map() };
    try {
      const result = fn();
      this.backend.transaction(packPuts(this._batch.statements));
      return result;
    } finally {
      this._batch = null;
    }
  }

  /** Raw write statement, with $1, $2… (goes into the current transaction, if any). */
  run(sql, args = []) {
    if (this._batch) { this._batch.statements.push([sql, args.map(cleanArg)]); return null; }
    return this.backend.run(sql, args.map(cleanArg));
  }
  /** Raw read, with $1, $2… Does not see the writes of a transaction under way. */
  query(sql, args = []) { return this.backend.all(sql, args.map(cleanArg)); }
  /** Writes a document given as JSON text, as is. */
  putText(kind, collection, id, companyId, text) {
    const row = [kind, collection, id, companyId ?? null].map(cleanArg);
    row.push(cleanJson(text));
    if (this._batch) this._batch.statements.push([SQL.put, row]);
    else this.backend.run(...packPuts([[SQL.put, row]])[0]);
  }

  // ---- generic document helpers -------------------------------------------
  _get(kind, collection, id) {
    const key = `${kind}\u0000${collection}\u0000${id}`;
    if (this._batch?.docs.has(key)) return structuredClone(this._batch.docs.get(key));
    const row = this.query(SQL.get, [kind, collection, id])[0];
    return row ? JSON.parse(row.data) : null;
  }
  _put(kind, collection, doc, companyId = doc.companyId ?? null) {
    if (this._batch) this._batch.docs.set(`${kind}\u0000${collection}\u0000${doc.id}`, structuredClone(doc));
    this.putText(kind, collection, doc.id, companyId, JSON.stringify(doc));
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
      ? this.query(SQL.listAll, [kind, collection])
      : this.query(SQL.listByCompany, [kind, collection, companyId]);
    return rows.map((r) => JSON.parse(r.data));
  }

  // ---- companies, users, sessions -----------------------------------------
  getCompany(id) { return this._get('company', '', id); }
  saveCompany(c) { c.updatedAt = now(); return this._put('company', '', c, c.id); }
  insertCompany(c) { c.id ??= newId(); c.createdAt ??= now(); c.updatedAt = now(); return this._put('company', '', c, c.id); }
  listCompanies() { return this._list('company', '', undefined); }

  getUser(id) { return this._get('user', '', id); }
  getUserByEmail(email) {
    const row = this.query(SQL.userByEmail, [String(email).toLowerCase()])[0];
    return row ? JSON.parse(row.data) : null;
  }
  getUserByPhone(key) {
    const row = this.query(SQL.userByPhone, [String(key)])[0];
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
    const statements = [[SQL.put, ['audit', '', doc.id, cid, cleanJson(JSON.stringify(doc))]], cid === null ? [SQL.trimAuditNone, []] : [SQL.trimAudit, [cid]]];
    if (this._batch) this._batch.statements.push(...statements);
    else this.backend.many(packPuts(statements));
    return doc;
  }
  keptAudit(companyId) {
    return this._list('audit', '', companyId).filter((a) => a.keep).sort((a, b) => b.at.localeCompare(a.at));
  }
  recentAudit(companyId, limit = 50) {
    return this._list('audit', '', companyId).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }
}

/** Opens the app's database: DATABASE_URL, or the one of this computer (docker compose up -d). */
export function openStore(options) {
  const url = process.env.DATABASE_URL || (process.env.NODE_ENV === 'production' ? '' : LOCAL_DATABASE);
  try { return new Store(url, options); } catch (err) {
    if (/ECONNREFUSED/.test(err.message) && url === LOCAL_DATABASE) err.message += '\nLa base de données est éteinte. Démarrez-la : npm run db';
    throw err;
  }
}
/** The address of the database without its password, to show it. */
export function databaseName() {
  try { const u = new URL(process.env.DATABASE_URL || LOCAL_DATABASE); return `PostgreSQL ${u.host}${u.pathname}`; } catch { return 'PostgreSQL'; }
}
