// Interactive demo: every visitor gets a private copy ("sandbox") of the demo venue, La Terrasse
// du Fleuve, and can use every feature as if it were their own restaurant: take orders, cash in,
// edit the menu, order as a guest from their phone, switch to the waiter, kitchen or rider screen…
//
// The copy is made from the shared demo venue (src/demo.js), with only its recent history
// (HISTORY_DAYS) so that it starts in well under a second and stays small. Each copy has its own
// company id, so visitors never see each other's changes. A copy is deleted after 2 hours without
// use, or 24 hours after it was made, by sweep() (run on demo start and every few minutes).
//
// Nothing in a copy reaches the outside world: it is hidden from the platform lists, sends no
// notification to real phones, and the routes that would (subscription payments, new venues,
// password changes) answer with a friendly notice: see blockedInSandbox() in src/app.js.
import { newId, newToken, hashPassword } from './security.js';
import { venueProfile } from './venue.js';

// The three demos of the home page: a restaurant, a lounge bar, a nightclub.
export const DEMO_KINDS = ['restaurant', 'lounge', 'nightclub'];

export const HISTORY_DAYS = 60;
export const IDLE_MS = 2 * 3600e3;
export const MAX_MS = 24 * 3600e3;
export const MAX_SANDBOXES = 100; // about 9 MB each

// Team accounts made in every copy, one per screen the visitor can switch to with one tap.
export const DEMO_ROLES = [
  ['owner', 'Vous (propriétaire)'],
  ['manager', 'Grâce Malonga'],
  ['cashier', 'Christ Nganga'],
  ['waiter', 'Merveille Okemba'],
  ['kitchen', 'Maman Pauline Bouesso'],
  ['barman', 'Junior Bakala'],
  ['driver', 'Kevin Mavoungou'],
];
// Which of them a venue has: no cook without a kitchen, no rider without delivery.
const roleFits = (role, p) => (role === 'kitchen' ? p.kitchen : role === 'driver' ? p.delivery : true);

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const PUT = 'INSERT INTO docs (kind, collection, id, company_id, data) VALUES (?, ?, ?, ?, ?)';
const short = () => newToken().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8).padEnd(8, '0');

export const isSandbox = (c) => !!c?.demo && !!c?.sandbox;

/** When the copy will be deleted: 2 hours after the last use, 24 hours after it was made at most. */
export function sandboxEndsAt(store, c) {
  const created = Date.parse(c.sandbox.createdAt);
  let last = created;
  for (const u of store.listUsers(c.id)) {
    const t = Date.parse(u.lastSeenAt || '');
    if (t > last) last = t;
  }
  const touched = Date.parse(c.sandbox.touchedAt || '');
  if (touched > last) last = touched;
  return new Date(Math.min(created + MAX_MS, last + IDLE_MS));
}

export function createSandboxes({ store, ensureTemplate }) {
  /** Copies the demo venue for one visitor. Returns { company, owner }. */
  function create(kind = 'restaurant') {
    if (!DEMO_KINDS.includes(kind)) kind = 'restaurant';
    const tid = ensureTemplate(kind);
    const tpl = store.getCompany(tid);
    const cid = newId();
    const tag = short();
    const cutoff = new Date(Date.now() - HISTORY_DAYS * 864e5).toISOString();
    const mod = (tpl.modules || [])[0] || 'restaurant';
    const heavy = [`${mod}_orders`, `${mod}_invoices`];
    const rows = store.backend.all(
      `SELECT collection, id, data FROM docs WHERE kind = 'record' AND company_id = ?
        AND (collection NOT IN (?, ?) OR json_extract(data, '$.status') = 'open' OR json_extract(data, '$.createdAt') >= ?)`,
      [tid, ...heavy, cutoff],
    );
    // Every document gets a new id; references between them (order → table, product → category…)
    // follow, since ids are UUIDs that only ever appear as references.
    const ids = new Map([[tid, cid]]);
    for (const r of rows) ids.set(r.id, newId());
    const remap = (text) => text.replace(UUID, (m) => ids.get(m) || m);

    const now = new Date().toISOString();
    const company = {
      ...tpl,
      id: cid, createdAt: tpl.createdAt, updatedAt: now,
      demo: true, internal: true,
      sandbox: { createdAt: now, tag, kind },
      // Online ordering ready to try: takeaway and delivery by distance from the terrace,
      // open around the clock, paid by Mobile Money to the venue's (fictional) numbers.
      online: venueProfile(tpl).online ? {
        enabled: true, slug: `demo-${tag}`, takeaway: true, delivery: true, payOnPickup: true, minOrder: 0, prepMinutes: 20,
        pricing: 'distance', origin: { lat: -4.2796, lng: 15.2863 },
        tiers: [{ km: 3, fee: 1000 }, { km: 6, fee: 1500 }, { km: 12, fee: 2500 }],
        schedule: Array.from({ length: 7 }, () => ({ closed: false, open: '00:00', close: '23:59' })),
        zones: [],
      } : { enabled: false },
      mobileMoney: {
        mtn: { enabled: true, merchant: '+242 06 500 00 00', name: tpl.name },
        airtel: { enabled: true, merchant: '+242 05 500 00 00', name: tpl.name },
      },
    };
    delete company.demoBuiltFor;

    let owner = null;
    store.transaction(() => {
      store.insertCompany(company);
      for (const r of rows) {
        let text = remap(r.data);
        // The tables' QR codes are secrets of their own: new ones for every copy.
        if (r.collection === `${mod}_tables`) {
          const t = JSON.parse(text);
          if (t.qrToken) t.qrToken = newToken();
          text = JSON.stringify(t);
        }
        store.run(PUT, ['record', r.collection, ids.get(r.id), cid, text]);
      }
      const profile = venueProfile(tpl);
      for (const [role, name] of DEMO_ROLES.filter(([r]) => roleFits(r, profile))) {
        const u = store.insertUser({
          companyId: cid, name, role, active: true, demoRole: true,
          email: `${role}.${tag}@demo.sika`, passwordHash: hashPassword(newToken()),
        });
        if (role === 'owner') owner = u;
      }
    });
    return { company: store.getCompany(cid), owner };
  }

  /** Deletes a copy: its venue, team, sessions and every record. */
  function remove(cid) {
    const c = store.getCompany(cid);
    if (!isSandbox(c)) return false;
    store.transaction(() => {
      for (const u of [...store.listUsers(cid), ...store.list('screens', cid)]) store.deleteUserSessions(u.id);
      store.run('DELETE FROM docs WHERE company_id = ?', [cid]);
      // A note that this copy existed: its QR codes then say "this demo is over", not "not found".
      store._put('record', 'demo_ended', { id: cid, kind: c.sandbox.kind || 'restaurant', endedAt: new Date().toISOString() }, cid);
    });
    return true;
  }

  const live = () => store.listCompanies().filter(isSandbox);

  /** Deletes the copies that are over (idle 2 h, or 24 h old). Returns how many are left. */
  let lastSweep = 0;
  function sweep({ force = false } = {}) {
    if (!force && Date.now() - lastSweep < 5 * 60e3) return null;
    lastSweep = Date.now();
    let left = 0;
    for (const c of live()) {
      if (sandboxEndsAt(store, c) <= new Date()) remove(c.id);
      else left += 1;
    }
    // Notes of copies ended over a week ago are no longer needed.
    store.run("DELETE FROM docs WHERE collection = 'demo_ended' AND json_extract(data, '$.endedAt') < ?", [new Date(Date.now() - 7 * 864e5).toISOString()]);
    return left;
  }

  return { create, remove, sweep, live };
}
