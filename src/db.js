// Document store on SQLite (node:sqlite). Every business object is a JSON document
// indexed by kind / collection / company. The API is deliberately small so that the
// persistence layer can later be swapped for PostgreSQL without touching the modules.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { newId } from './security.js';

const now = () => new Date().toISOString();

export class Store extends EventEmitter {
  constructor(file) {
    super();
    this.setMaxListeners(0); // one listener per open live-tracking stream
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS docs (
        kind TEXT NOT NULL,            -- company | user | session | record | audit
        collection TEXT NOT NULL,      -- record collection name, '' otherwise
        id TEXT NOT NULL,
        company_id TEXT,
        data TEXT NOT NULL,
        PRIMARY KEY (kind, collection, id)
      );
      CREATE INDEX IF NOT EXISTS docs_company ON docs (kind, collection, company_id);
    `);
    this._stmts = {
      get: this.db.prepare('SELECT data FROM docs WHERE kind = ? AND collection = ? AND id = ?'),
      put: this.db.prepare(`INSERT INTO docs (kind, collection, id, company_id, data) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (kind, collection, id) DO UPDATE SET data = excluded.data, company_id = excluded.company_id`),
      del: this.db.prepare('DELETE FROM docs WHERE kind = ? AND collection = ? AND id = ?'),
      listByCompany: this.db.prepare('SELECT data FROM docs WHERE kind = ? AND collection = ? AND company_id = ?'),
      listAll: this.db.prepare('SELECT data FROM docs WHERE kind = ? AND collection = ?'),
      userByEmail: this.db.prepare("SELECT data FROM docs WHERE kind = 'user' AND collection = '' AND json_extract(data, '$.email') = ?"),
      expireSessions: this.db.prepare("DELETE FROM docs WHERE kind = 'session' AND json_extract(data, '$.expiresAt') < ?"),
    };
  }

  close() { this.db.close(); }

  // ---- generic document helpers -------------------------------------------
  _get(kind, collection, id) {
    const row = this._stmts.get.get(kind, collection, id);
    return row ? JSON.parse(row.data) : null;
  }
  _put(kind, collection, doc, companyId = doc.companyId ?? null) {
    this._stmts.put.run(kind, collection, doc.id, companyId, JSON.stringify(doc));
    // Lets live views (guest order tracking) react the moment a record changes.
    if (kind === 'record') this.emit('change', { collection, companyId, id: doc.id });
    return doc;
  }
  _list(kind, collection, companyId) {
    const rows = companyId === undefined
      ? this._stmts.listAll.all(kind, collection)
      : this._stmts.listByCompany.all(kind, collection, companyId);
    return rows.map((r) => JSON.parse(r.data));
  }

  // ---- companies, users, sessions -----------------------------------------
  getCompany(id) { return this._get('company', '', id); }
  saveCompany(c) { c.updatedAt = now(); return this._put('company', '', c, c.id); }
  insertCompany(c) { c.id ??= newId(); c.createdAt ??= now(); c.updatedAt = now(); return this._put('company', '', c, c.id); }
  listCompanies() { return this._list('company', '', undefined); }

  getUser(id) { return this._get('user', '', id); }
  getUserByEmail(email) {
    const row = this._stmts.userByEmail.get(String(email).toLowerCase());
    return row ? JSON.parse(row.data) : null;
  }
  listUsers(companyId) { return this._list('user', '', companyId); }
  insertUser(u) { u.id ??= newId(); u.createdAt ??= now(); u.updatedAt = now(); return this._put('user', '', u, u.companyId); }
  saveUser(u) { u.updatedAt = now(); return this._put('user', '', u, u.companyId); }

  createSession(session) { return this._put('session', '', session, session.userId); }
  getSession(tokenHash) { return this._get('session', '', tokenHash); }
  deleteSession(tokenHash) { this._stmts.del.run('session', '', tokenHash); }
  /** Signs a user out everywhere (password reset, account blocked). */
  deleteUserSessions(userId) { for (const s of this._list('session', '', userId)) this._stmts.del.run('session', '', s.id); }
  purgeExpiredSessions() { this._stmts.expireSessions.run(now()); }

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
    this._stmts.del.run('record', collection, id);
    return true;
  }

  // ---- audit trail (used by the remote supervision view) -------------------
  audit(entry) {
    const doc = { id: newId(), at: now(), ...entry };
    this._put('audit', '', doc, doc.companyId);
    const all = this._list('audit', '', doc.companyId).sort((a, b) => a.at.localeCompare(b.at));
    if (all.length > 500) {
      all.slice(0, all.length - 500).forEach((old) => this._stmts.del.run('audit', '', old.id));
    }
    return doc;
  }
  recentAudit(companyId, limit = 50) {
    return this._list('audit', '', companyId).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }
}
