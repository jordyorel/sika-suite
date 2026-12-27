// The short videos: sent in pieces by the venue, read by the Sika team, seen and liked in the app.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { approve, testStore } from './pg.js';
import { createApp } from '../src/app.js';

const CODE = 'ESSAI-1234-ABCD';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sika-videos-'));
let [server, base, store, app, team] = [];
let n = 0;
// ffmpeg is played here: what it gives is not what these tests look at.
const film = { seconds: 12 };
const convert = {
  async probe(file) { film.source = fs.readFileSync(file).toString(); return { seconds: film.seconds, width: 1080, height: 1920, sound: true }; },
  async convert(file, to) { for (const name of ['video.mp4', 'light.mp4', 'poster.jpg']) fs.writeFileSync(path.join(to, name), `0123456789 ${name}`); },
};
const call = async (method, url, { token, body, raw, code } = {}) => {
  const res = await fetch(base + url, { method, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(code ? { 'x-sika-test': code } : {}), 'x-forwarded-for': `10.1.0.${n}` } });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
async function venue(type, { testVenue = true } = {}) {
  n += 1;
  const reg = await call('POST', '/api/auth/register', { body: { companyName: `${type} ${n}`, name: 'Patron', email: `v${n}@test.io`, password: 'Password123', establishmentType: type } });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  approve(store, reg.body.company.id);
  const c = store.getCompany(reg.body.company.id);
  if (testVenue) store.saveCompany({ ...c, testVenue: true });
  return { token: reg.body.token, id: c.id };
}
async function send(v, over = {}, film_ = 'le film du restaurant') {
  const made = await call('POST', '/api/videos', { token: v.token, body: { size: film_.length, type: 'video/mp4', caption: 'Le poulet braisé du soir', ...over } });
  if (made.status !== 201) return made;
  const put = (at, to) => call('PUT', `/api/videos/${made.body.id}/part?at=${at}`, { token: v.token, raw: film_.slice(at, to) });
  await put(0, 7);
  await put(0, 7); // the same piece again: a phone that did not get the answer
  assert.equal((await call('POST', `/api/videos/${made.body.id}/finish`, { token: v.token })).body.error.code, 'incomplete');
  assert.deepEqual((await put(9, 12)).body.error.details, { received: 7 });
  assert.equal((await put(7, film_.length)).body.received, film_.length);
  assert.equal((await call('POST', `/api/videos/${made.body.id}/finish`, { token: v.token })).body.status, 'processing');
  await app.videosReady();
  return { status: 201, body: (await call('GET', '/api/videos', { token: v.token })).body.videos.find((x) => x.id === made.body.id) };
}
const decide = (id, body) => call('PUT', `/api/platform/videos/${id}/decision`, { token: team.token, body });
const feed = async (code) => (await call('GET', '/api/public/videos', { code })).body.videos;

before(async () => {
  store = testStore();
  app = createApp({ store, testCode: CODE, superAdmins: ['v1@test.io'], mediaDir: dir, convert, publicUrl: 'https://sika.test', publicDir: new URL('../public', import.meta.url).pathname });
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  team = await venue('restaurant');
});
after(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Videos: only the test venues have them for now', async () => {
  const other = await venue('restaurant', { testVenue: false });
  assert.equal((await call('GET', '/api/videos', { token: other.token })).status, 404);
  assert.equal((await send(other)).status, 404);
});

test('Videos: sent in pieces, read by the team, then seen by guests', async () => {
  const v = await venue('restaurant');
  const { body: made } = await send(v);
  assert.equal(film.source, 'le film du restaurant');
  assert.deepEqual([made.status, made.seconds, made.action], ['pending', 12, 'order']);
  assert.equal((await call('GET', '/api/platform/waiting', { token: team.token })).body.videos, 1);
  assert.deepEqual(fs.readdirSync(path.join(dir, made.id)).sort(), ['light.mp4', 'poster.jpg', 'video.mp4'], 'the film as sent is deleted');
  assert.equal((await feed()).length, 0);
  assert.equal((await call('PUT', `/api/platform/videos/${made.id}/decision`, { token: v.token, body: { publish: true } })).status, 403);
  assert.equal((await decide(made.id, { publish: true })).body.status, 'published');
  const [seen] = await feed();
  assert.deepEqual([seen.id, seen.caption, seen.company.companyId, seen.link], [made.id, 'Le poulet braisé du soir', v.id, `/v/${made.id}`]);
  // iPhones ask for pieces.
  const piece = await fetch(base + seen.video, { headers: { range: 'bytes=2-5' } });
  assert.deepEqual([piece.status, piece.headers.get('content-range'), await piece.text()], [206, 'bytes 2-5/20', '2345']);
  assert.equal((await fetch(base + seen.video, { headers: { range: 'bytes=99-' } })).status, 416);
  assert.equal((await fetch(base + seen.video.replace(/[^/]+\/video\.mp4$/, 'devine/video.mp4'))).status, 404);
  // New words wait for the team again.
  assert.equal((await call('PUT', `/api/videos/${made.id}`, { token: v.token, body: { caption: 'Autre chose' } })).body.status, 'pending');
  assert.equal((await feed()).length, 0);
  await decide(made.id, { publish: true });
  // Taken offline: the address no longer answers, and the venue reads why.
  assert.equal((await decide(made.id, {})).status, 400);
  assert.equal((await decide(made.id, { reason: 'Musique protégée' })).body.status, 'refused');
  assert.deepEqual([(await feed()).length, (await fetch(base + seen.video)).status, (await fetch(`${base}/v/${made.id}`)).status], [0, 404, 404]);
  assert.equal((await call('GET', '/api/videos', { token: v.token })).body.videos[0].reason, 'Musique protégée');
  assert.equal((await call('DELETE', `/api/videos/${made.id}`, { token: v.token })).status, 200);
  assert.equal(fs.existsSync(path.join(dir, made.id)), false);
});

test('Videos: too long, too heavy, or not a film', async () => {
  const v = await venue('lounge');
  film.seconds = 45;
  const long = (await send(v)).body;
  film.seconds = 12;
  assert.equal(long.status, 'failed');
  assert.match(long.reason, /45 secondes/);
  assert.equal(fs.existsSync(path.join(dir, long.id)), false);
  const ask = async (body) => (await call('POST', '/api/videos', { token: v.token, body: { size: 10, type: 'video/mp4', caption: 'Oui', ...body } })).status;
  assert.deepEqual([await ask({ size: 9e9 }), await ask({ type: 'image/png' }), await ask({ caption: ' ' }), await ask({ action: 'room' })], [400, 400, 400, 400]);
});

test('Videos: one heart per phone; views, taps and reports are counted', async () => {
  const v = await venue('nightclub');
  const id = (await send(v)).body.id;
  await decide(id, { publish: true });
  const [a, b] = ['telephone-de-merveille', 'telephone-de-prince'];
  const like = async (device, on) => (await call('POST', `/api/public/videos/${id}/like`, { body: { device, on } })).body.likes;
  assert.deepEqual([await like(a, true), await like(a, true), await like(b, true), await like(b, false), await like(b, false)], [1, 1, 2, 1, 1]);
  assert.equal((await call('POST', `/api/public/videos/${id}/like`, { body: { on: true } })).status, 400);
  for (const device of [a, a, b]) await call('POST', `/api/public/videos/${id}/seen`, { body: { device } });
  await call('POST', `/api/public/videos/${id}/seen`, { body: { device: a, tap: true } });
  const [mine] = (await call('GET', '/api/videos', { token: v.token })).body.videos;
  assert.deepEqual([mine.views, mine.taps, mine.likes], [2, 1, 1]);
  assert.equal((await call('POST', `/api/public/videos/${id}/report`, { body: { device: a, reason: 'nimporte' } })).status, 400);
  for (const device of [a, a, b]) assert.equal((await call('POST', `/api/public/videos/${id}/report`, { body: { device, reason: 'rights', note: 'C’est moi' } })).status, 200);
  const reports = async () => (await call('GET', '/api/platform/videos', { token: team.token })).body.find((x) => x.id === id).reports.length;
  assert.equal(await reports(), 2);
  await decide(id, { publish: true });
  assert.equal(await reports(), 0, 'kept online: the reports are settled');
});

test('Videos: a hidden test venue shows with the test code only; venues take turns', async () => {
  const [hidden, other] = [await venue('hotel'), await venue('restaurant')];
  store.saveCompany({ ...store.getCompany(hidden.id), appVisible: false });
  for (const v of [hidden, hidden, other, other]) await decide((await send(v)).body.id, { publish: true });
  const names = async (code) => (await feed(code)).filter((x) => [hidden.id, other.id].includes(x.company.companyId)).map((x) => (x.company.companyId === hidden.id ? 'h' : 'o')).join('');
  assert.equal(await names(), 'oo');
  assert.equal(await names(CODE), 'ohoh');
  // The shared link opens for whoever has it, and says no more than the video does.
  const [first] = await feed(CODE);
  store.save('videos', { ...store._get('record', 'videos', first.id), caption: '<script>alert(1)</script>' });
  const page = await (await fetch(`${base}/v/${first.id}`)).text();
  assert.match(page, new RegExp(`og:image" content="https://sika.test${first.poster}`));
  assert.equal(page.includes('<script'), false);
});
