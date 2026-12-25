// The document store itself, on PostgreSQL.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { testStore } from './pg.js';

const store = testStore();
after(() => store.close());
const V = 'venue-1';

test('lists keep the order of creation, even once a document has changed', () => {
  for (const id of ['c', 'a', 'b']) store.insert('things', { id, companyId: V, n: 0 });
  store.save('things', { ...store.find('things', V, 'c'), n: 1 });
  assert.deepEqual(store.list('things', V).map((x) => [x.id, x.n]), [['c', 1], ['a', 0], ['b', 0]]);
  assert.equal(store.find('things', 'venue-2', 'a'), null, 'another venue sees nothing');
});

test('a transaction writes everything or nothing; written twice, the last version wins', () => {
  store.transaction(() => {
    store.insert('tx', { id: '1', companyId: V, n: 1 });
    store.insert('tx', { id: '2', companyId: V, n: 1 });
    store.save('tx', { ...store.find('tx', V, '1'), n: 2 });
    store.insert('tx', { id: '3', companyId: V, n: 1 });
    store.remove('tx', V, '3');
  });
  assert.deepEqual(store.list('tx', V).map((x) => [x.id, x.n]), [['1', 2], ['2', 1]]);
  assert.throws(() => store.transaction(() => { store.insert('tx', { id: '4', companyId: V }); store.run('DELETE FROM nowhere'); }), /PostgreSQL/);
  assert.equal(store.find('tx', V, '4'), null);
  assert.equal(store.list('tx', V).length, 2, 'the store still works after an error');
});

test('a name PostgreSQL cannot read is cleaned: the search of accounts goes on for everybody', () => {
  const u = store.insertUser({ companyId: V, email: 'a@b.test', name: 'Zoé\u0000 \ud83d 🍹 \\u0000', phoneKey: '242069000001' });
  assert.equal(store.getUser(u.id).name, 'Zoé \ufffd 🍹 \\u0000');
  assert.equal(store.getUserByEmail('A@B.test').id, u.id);
  assert.equal(store.getUserByPhone('242069000001').id, u.id);
  assert.equal(store.getUserByEmail('x\u0000@b.test'), null);
});

test('history: the newest 500 entries of each venue, and all those a manager signed', () => {
  const at = (n) => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString();
  store.transaction(() => { for (let n = 0; n < 505; n++) store._put('audit', '', { id: `h${n}`, companyId: V, at: at(n), ...(n === 0 ? { keep: true } : {}) }); });
  store.audit({ companyId: V, action: 'last' });
  store.audit({ action: 'no venue' });
  const kept = store.recentAudit(V, 1000);
  assert.equal(kept.length, 501);
  assert.equal(kept[0].action, 'last');
  assert.ok(kept.some((x) => x.id === 'h0') && !kept.some((x) => x.id === 'h5') && kept.some((x) => x.id === 'h6'));
});

test('expired sessions go, the others stay', () => {
  store.createSession({ id: 's1', userId: 'u', expiresAt: '2020-01-01T00:00:00.000Z' });
  store.createSession({ id: 's2', userId: 'u', expiresAt: '2099-01-01T00:00:00.000Z' });
  store.purgeExpiredSessions();
  assert.equal(store.getSession('s1'), null);
  assert.equal(store.getSession('s2').userId, 'u');
});
