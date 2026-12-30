// Short videos of the venues (30 seconds at most), shown in « Découvrir » of the Sika app.
//
// A manager sends the film from Sika Suite in pieces (a slow connection goes on where it stopped).
// ffmpeg then makes the copies phones play: a normal one, a light one for mobile data, and a still
// picture; the film as sent, with what it says of the place it was made in, is deleted. The Sika team
// watches it, and only then do guests see it.
//
// The files are on the disk of the server (SIKA_MEDIA_DIR), the rest in the database.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError, Reply, StreamReply } from './http.js';
import { hasFeature } from './plans.js';
import { rateLimiter, sha256, SECURITY_HEADERS } from './security.js';
import { approved, venueType } from './venue.js';
import { onlineOf } from './online.js';
import { onApp } from './modules/rental.js';

export const VIDEOS = 'videos';
const LIKES = 'video_likes';
const REPORTS = 'video_reports';
export const MAX_SECONDS = 30;
const TOLERANCE = 1; // phones round: a "30 s" film often lasts 30.4 s
export const MAX_BYTES = 150 * 1024 * 1024;
export const PART_BYTES = 1024 * 1024;
const MAX_VIDEOS = 20; // per venue, all states together
const TYPES = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v', 'video/3gpp'];
const FILES = { 'video.mp4': 'video/mp4', 'light.mp4': 'video/mp4', 'poster.jpg': 'image/jpeg' };

/** The button on the video, by kind of venue: the first one is the usual one. */
const ACTIONS = {
  order: { fr: 'Commander', en: 'Order' },
  menu: { fr: 'Voir la carte', en: 'See the menu' },
  table: { fr: 'Réserver une table', en: 'Book a table' },
  room: { fr: 'Réserver une chambre', en: 'Book a room' },
  vehicle: { fr: 'Louer ce véhicule', en: 'Rent this vehicle' },
};
const BY_TYPE = {
  restaurant: ['order', 'menu', 'table'], lounge: ['table', 'menu', 'order'], bar: ['table', 'menu', 'order'],
  nightclub: ['table', 'menu'], hotel: ['room'], rental: ['vehicle'],
};
const REASONS = {
  shocking: { fr: 'Contenu choquant', en: 'Shocking content' },
  false: { fr: 'Information fausse', en: 'False information' },
  rights: { fr: 'Utilise mon image ou ma musique', en: 'Uses my image or my music' },
  other: { fr: 'Autre raison', en: 'Other reason' },
};
const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const invalid = (field, fr, en) => new HttpError(400, 'validation', `${fr} / ${en}`, { fields: { [field]: 'option' } });
const notFound = () => new HttpError(404, 'not_found', 'Vidéo introuvable / Video not found');

/** Runs a program and gives what it wrote; it is stopped after `ms`. */
function run(bin, args, ms) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), ms);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(out); else reject(new Error(err.trim() || `${bin}: ${code}`)); });
  });
}

/** The two copies and the picture, out of the film as sent. */
export function converter({ ffmpeg = process.env.FFMPEG || 'ffmpeg', ffprobe = process.env.FFPROBE || 'ffprobe' } = {}) {
  const size = (w, h) => `scale=w='min(${w},iw)':h='min(${h},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,format=yuv420p`;
  const copy = (w, h, rate, audio) => ['-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-t', String(MAX_SECONDS), '-vf', size(w, h), '-fpsmax', '30',
    '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main', '-crf', '25', '-maxrate', `${rate}k`, '-bufsize', `${rate * 2}k`, '-g', '60',
    '-c:a', 'aac', '-b:a', `${audio}k`, '-ac', '2', '-ar', '44100', '-movflags', '+faststart'];
  return {
    async probe(file) {
      const info = JSON.parse(await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', file], 60e3));
      const picture = (info.streams || []).find((s) => s.codec_type === 'video');
      return { seconds: Number(info.format?.duration) || 0, width: picture?.width || 0, height: picture?.height || 0, sound: (info.streams || []).some((s) => s.codec_type === 'audio') };
    },
    async convert(file, dir) {
      const at = (name) => path.join(dir, name);
      await run(ffmpeg, ['-v', 'error', '-y', '-i', file, ...copy(720, 1280, 2000, 96), at('video.mp4')], 10 * 60e3);
      // From the first copy: quicker, and already upright.
      await run(ffmpeg, ['-v', 'error', '-y', '-i', at('video.mp4'), ...copy(480, 854, 700, 64), at('light.mp4')], 5 * 60e3);
      await run(ffmpeg, ['-v', 'error', '-y', '-ss', '0.5', '-i', at('video.mp4'), '-frames:v', '1', '-q:v', '4', at('poster.jpg')], 60e3);
    },
  };
}

/** Sends a file, or the piece of it that was asked for: iPhones only play videos given in pieces. */
function sendFile(req, res, file, type) {
  fs.stat(file, (err, stat) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain', ...SECURITY_HEADERS }); return res.end(); }
    const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400', ...SECURITY_HEADERS };
    let [start, end] = [0, stat.size - 1];
    const asked = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    const part = asked && (asked[1] || asked[2]);
    if (part) {
      if (asked[1]) { start = Number(asked[1]); if (asked[2]) end = Math.min(end, Number(asked[2])); } else start = Math.max(0, stat.size - Number(asked[2]));
      if (start > end) { res.writeHead(416, { ...head, 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
      head['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    }
    res.writeHead(part ? 206 : 200, { ...head, 'Content-Length': end - start + 1 });
    const stream = fs.createReadStream(file, { start, end });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });
}

/**
 * @returns { page(id, req): the public page of a video { status, html }, idle(): waits for the copies being made }
 */
export function registerVideoRoutes(router, { store, needSuper, enabledModules, blocked, dir, origin = () => '', convert = converter() }) {
  const folder = (id) => path.join(dir, id);
  const source = (id) => path.join(dir, id, 'source');
  const drop = (id) => fs.rmSync(folder(id), { recursive: true, force: true });
  const anyVideo = (id) => (/^[0-9a-f-]{36}$/.test(String(id)) ? store._get('record', VIDEOS, id) : null);
  const own = (ctx) => {
    ctx.need('core.settings');
    ctx.feature('videos');
    if (!ctx.params.id) return null;
    const v = store.find(VIDEOS, ctx.company.id, ctx.params.id);
    if (!v) throw notFound();
    return v;
  };
  const actionsOf = (c) => BY_TYPE[venueType(c)] || BY_TYPE.restaurant;
  const vehiclesOf = (c) => (venueType(c) === 'rental' ? onApp(store, c).map((v) => ({ id: v.id, name: v.name })) : []);
  const fileOf = (v, name) => `/api/public/videos/${v.id}/${v.key}/${name}`;
  const ready = (v) => ['pending', 'published', 'refused'].includes(v.status);

  const view = (v) => ({
    id: v.id, status: v.status, caption: v.caption, action: v.action, vehicleId: v.vehicleId || null, reason: v.reason || '',
    seconds: v.seconds || null, createdAt: v.createdAt, publishedAt: v.publishedAt || null,
    views: v.views || 0, likes: v.likes || 0, taps: v.taps || 0,
    ...(ready(v) ? { video: fileOf(v, 'video.mp4'), poster: fileOf(v, 'poster.jpg'), link: `/v/${v.id}` } : {}),
  });

  function apply(c, v, b) {
    if (b.caption !== undefined) v.caption = str(b.caption, 150);
    if (!v.caption) throw new HttpError(400, 'validation', 'Écrivez une phrase / Write a sentence', { fields: { caption: 'required' } });
    if (b.action !== undefined || !v.action) v.action = String(b.action || actionsOf(c)[0]);
    if (!actionsOf(c).includes(v.action)) throw invalid('action', 'Bouton inconnu', 'Unknown button');
    if (v.action === 'vehicle') {
      if (b.vehicleId !== undefined) v.vehicleId = String(b.vehicleId || '');
      if (!vehiclesOf(c).some((x) => x.id === v.vehicleId)) throw invalid('vehicleId', 'Choisissez le véhicule', 'Pick the vehicle');
    } else v.vehicleId = null;
    return v;
  }

  // ---- the copies, one film at a time: the server also takes the orders ------------------
  const queue = [];
  let working = null;
  function enqueue(id) {
    queue.push(id);
    working ||= (async () => {
      while (queue.length) await prepare(queue.shift());
      working = null;
    })();
  }
  async function prepare(id) {
    let change;
    try {
      const info = await convert.probe(source(id));
      if (!info.width || !info.seconds) change = { status: 'failed', reason: 'Ce fichier n’est pas une vidéo lisible. / This file is not a readable video.' };
      else if (info.seconds > MAX_SECONDS + TOLERANCE) change = { status: 'failed', reason: `La vidéo dure ${Math.round(info.seconds)} secondes : 30 au plus. / The video lasts ${Math.round(info.seconds)} seconds: 30 at most.` };
      else {
        await convert.convert(source(id), folder(id));
        change = { status: 'pending', seconds: Math.min(MAX_SECONDS, Math.round(info.seconds)), sound: info.sound };
      }
    } catch (err) {
      console.error('[sika-suite] vidéo non préparée :', err.message);
      change = { status: 'failed', reason: err.code === 'ENOENT'
        ? 'La préparation des vidéos n’est pas installée sur ce serveur (ffmpeg). / Video processing is not installed on this server (ffmpeg).'
        : 'La vidéo n’a pas pu être préparée. Essayez avec un autre fichier. / The video could not be prepared. Try another file.' };
    }
    try {
      const v = anyVideo(id);
      if (!v || change.status === 'failed') drop(id); else fs.rmSync(source(id), { force: true });
      if (v) store.save(VIDEOS, { ...v, ...change });
    } catch (err) { console.error('[sika-suite] vidéo :', err.message); }
  }
  // Films the server was preparing when it stopped, and those never sent to the end (a day later).
  function sweep(start = false) {
    for (const c of store.listCompanies()) {
      if (!hasFeature(c, 'videos')) continue;
      for (const v of store.list(VIDEOS, c.id)) {
        if (v.status === 'processing' && start) enqueue(v.id);
        if (v.status === 'uploading' && Date.now() - Date.parse(v.updatedAt) > 24 * 3600e3) { drop(v.id); store.remove(VIDEOS, c.id, v.id); }
      }
    }
  }
  setTimeout(() => { try { sweep(true); } catch (err) { console.error('[sika-suite] vidéos :', err.message); } }, 1000).unref?.();
  setInterval(() => { try { flush(); sweep(); } catch { /* next time */ } }, 3600e3).unref?.();

  // ---- the venue -------------------------------------------------------------------------
  router.add('GET', '/api/videos', (ctx) => {
    own(ctx);
    flush();
    return {
      videos: store.list(VIDEOS, ctx.company.id, (v) => v.status !== 'uploading').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(view),
      actions: actionsOf(ctx.company).map((id) => ({ id, label: ACTIONS[id] })), vehicles: vehiclesOf(ctx.company),
      maxSeconds: MAX_SECONDS, maxBytes: MAX_BYTES, partBytes: PART_BYTES,
    };
  });
  router.add('POST', '/api/videos', (ctx) => {
    own(ctx);
    const b = ctx.body || {};
    const size = Math.round(Number(b.size));
    if (!TYPES.includes(b.type)) throw invalid('file', 'Choisissez une vidéo MP4, MOV ou WebM', 'Pick an MP4, MOV or WebM video');
    if (!(size > 0) || size > MAX_BYTES) throw invalid('file', `Vidéo trop lourde : ${MAX_BYTES / 1048576} Mo au plus`, `Video too large: ${MAX_BYTES / 1048576} MB at most`);
    // One film at a time on its way: a new one takes the place of one left in the middle.
    for (const old of store.list(VIDEOS, ctx.company.id, (v) => v.status === 'uploading')) { drop(old.id); store.remove(VIDEOS, ctx.company.id, old.id); }
    if (store.list(VIDEOS, ctx.company.id).length >= MAX_VIDEOS) throw new HttpError(409, 'too_many_videos', `${MAX_VIDEOS} vidéos au plus : supprimez-en une / ${MAX_VIDEOS} videos at most: delete one`);
    const v = store.insert(VIDEOS, apply(ctx.company, { companyId: ctx.company.id, status: 'uploading', key: randomBytes(12).toString('hex'), size, by: ctx.user.name, views: 0, likes: 0, taps: 0 }, b));
    fs.mkdirSync(folder(v.id), { recursive: true });
    fs.writeFileSync(source(v.id), '');
    ctx.log = { action: 'video.created', detail: v.caption };
    return new Reply(201, { id: v.id, partBytes: PART_BYTES });
  });
  // One piece, written where it belongs: the same piece sent again changes nothing.
  router.add('PUT', '/api/videos/:id/part', (ctx) => {
    const v = own(ctx);
    const at = Number(ctx.query.at);
    if (v.status !== 'uploading') throw new HttpError(409, 'sent', 'Vidéo déjà envoyée / Video already sent');
    const had = fs.statSync(source(v.id)).size;
    if (!Number.isInteger(at) || at < 0 || at > had || at + ctx.body.length > v.size) throw new HttpError(409, 'wrong_piece', 'Envoi interrompu : reprenez / Upload interrupted: go on', { received: had });
    const fd = fs.openSync(source(v.id), 'r+');
    try { fs.writeSync(fd, ctx.body, 0, ctx.body.length, at); } finally { fs.closeSync(fd); }
    ctx.quiet = true; // not one line per piece in the activity of the venue
    return { received: Math.max(had, at + ctx.body.length) };
  }, { raw: PART_BYTES });
  router.add('POST', '/api/videos/:id/finish', (ctx) => {
    const v = own(ctx);
    if (v.status !== 'uploading') return view(v);
    const had = fs.statSync(source(v.id)).size;
    if (had !== v.size) throw new HttpError(409, 'incomplete', 'La vidéo n’est pas arrivée en entier / The video did not fully arrive', { received: had });
    const saved = store.save(VIDEOS, { ...v, status: 'processing' });
    enqueue(v.id);
    ctx.log = { action: 'video.sent', detail: v.caption };
    return view(saved);
  });
  // New words are read by the Sika team too: the video waits again.
  router.add('PUT', '/api/videos/:id', (ctx) => {
    const v = own(ctx);
    const before = v.caption;
    apply(ctx.company, v, ctx.body || {});
    if (v.caption !== before && v.status === 'published') v.status = 'pending';
    ctx.log = { action: 'video.updated', detail: v.caption };
    return view(store.save(VIDEOS, v));
  });
  router.add('DELETE', '/api/videos/:id', (ctx) => {
    const v = own(ctx);
    for (const coll of [LIKES, REPORTS]) for (const x of store.list(coll, v.companyId, (y) => y.videoId === v.id)) store.remove(coll, v.companyId, x.id);
    store.remove(VIDEOS, v.companyId, v.id);
    drop(v.id);
    ctx.log = { action: 'video.deleted', detail: v.caption };
    return { ok: true };
  });

  // ---- the Sika team ---------------------------------------------------------------------
  router.add('GET', '/api/platform/videos', (ctx) => {
    needSuper(ctx);
    flush();
    return store.listCompanies().filter((c) => hasFeature(c, 'videos')).flatMap((c) => {
      const reports = store.list(REPORTS, c.id, (r) => !r.done);
      return store.list(VIDEOS, c.id, ready).map((v) => ({
        ...view(v), companyId: c.id, companyName: c.name, actionLabel: ACTIONS[v.action], vehicleName: v.vehicleId ? vehiclesOf(c).find((x) => x.id === v.vehicleId)?.name || '' : '',
        reports: reports.filter((r) => r.videoId === v.id).map((r) => ({ reason: REASONS[r.reason], note: r.note, at: r.createdAt })),
      }));
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
  // Yes: guests see it. No, before or after it was online: the venue reads why. The reports are then settled.
  router.add('PUT', '/api/platform/videos/:id/decision', (ctx) => {
    needSuper(ctx);
    const v = anyVideo(ctx.params.id);
    if (!v || !ready(v)) throw notFound();
    const ok = ctx.body?.publish === true;
    const reason = str(ctx.body?.reason, 300);
    if (!ok && !reason) throw new HttpError(400, 'validation', 'Dites pourquoi / Say why', { fields: { reason: 'required' } });
    // Refused: a new key, so that the address guests may have kept no longer answers.
    Object.assign(v, ok ? { status: 'published', reason: '', publishedAt: v.publishedAt || new Date().toISOString() } : { status: 'refused', reason, key: randomBytes(12).toString('hex') });
    for (const r of store.list(REPORTS, v.companyId, (x) => x.videoId === v.id && !x.done)) store.save(REPORTS, { ...r, done: true });
    ctx.log = { action: ok ? 'platform.video.published' : 'platform.video.refused', detail: v.caption };
    return view(store.save(VIDEOS, v));
  });

  // ---- guests ------------------------------------------------------------------------------
  const open = (c) => !!c && !c.demo && !c.internal && !blocked(c) && hasFeature(c, 'videos') && enabledModules(c).length > 0;
  const shown = (ctx) => {
    const v = anyVideo(ctx.params.id);
    if (v?.status !== 'published' || !open(store.getCompany(v.companyId)) || !ctx.approved(store.getCompany(v.companyId))) throw notFound();
    return v;
  };
  const deviceOf = (ctx) => {
    const key = String(ctx.body?.device || '');
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(key)) throw new HttpError(400, 'validation', 'Appareil inconnu / Unknown device');
    return sha256(key).slice(0, 32);
  };
  const limit = rateLimiter({ max: 240, windowMs: 10 * 60e3 });
  const calm = (ctx) => { if (!limit(ctx.ip)) throw new HttpError(429, 'too_many_requests', 'Trop de demandes / Too many requests'); };

  router.add('GET', '/api/public/videos', (ctx) => {
    const venues = store.listCompanies().filter((c) => open(c) && ctx.inApp(c)).map((c) => {
      const mod = enabledModules(c)[0].id;
      const online = onlineOf(c);
      const company = {
        companyId: c.id, name: c.name, type: venueType(c), module: mod, slug: online.enabled ? online.slug || '' : '', area: (c.address || '').split(',').slice(-2).join(',').trim(),
        logo: c.logo ? `/api/public/${mod}/${c.id}/image/brand/logo?v=${encodeURIComponent(c.updatedAt || '')}` : null,
      };
      const cars = new Set(vehiclesOf(c).map((x) => x.id));
      return store.list(VIDEOS, c.id, (v) => v.status === 'published' && (!v.vehicleId || cars.has(v.vehicleId)))
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
        .map((v) => ({
          id: v.id, caption: v.caption, action: v.action, actionLabel: ACTIONS[v.action], vehicleId: v.vehicleId || null, seconds: v.seconds, sound: v.sound !== false, likes: v.likes || 0, publishedAt: v.publishedAt,
          video: fileOf(v, 'video.mp4'), light: fileOf(v, 'light.mp4'), poster: fileOf(v, 'poster.jpg'), link: `/v/${v.id}`, company,
        }));
    }).filter((l) => l.length).sort((a, b) => b[0].publishedAt.localeCompare(a[0].publishedAt));
    // One of each venue in turn, the newest first: nobody fills the page alone.
    const videos = [];
    for (let i = 0; venues.some((l) => l[i]); i += 1) for (const l of venues) if (l[i]) videos.push(l[i]);
    return { videos: videos.slice(0, 100), reasons: Object.entries(REASONS).map(([id, label]) => ({ id, label })) };
  }, { public: true });

  router.add('GET', '/api/public/videos/:id/:key/:file', (ctx) => {
    const v = anyVideo(ctx.params.id);
    const type = Object.hasOwn(FILES, ctx.params.file) ? FILES[ctx.params.file] : null;
    if (!v || !type || v.key !== ctx.params.key) throw notFound();
    return new StreamReply((req, res) => sendFile(req, res, path.join(folder(v.id), ctx.params.file), type));
  }, { public: true });

  // The heart: one per phone, whatever the number of times it is sent.
  router.add('POST', '/api/public/videos/:id/like', (ctx) => {
    calm(ctx);
    const v = shown(ctx);
    const id = `${v.id}:${deviceOf(ctx)}`;
    const had = !!store.find(LIKES, v.companyId, id);
    const on = ctx.body.on !== false;
    if (on !== had) {
      if (on) store.insert(LIKES, { id, companyId: v.companyId, videoId: v.id }); else store.remove(LIKES, v.companyId, id);
      v.likes = Math.max(0, (v.likes || 0) + (on ? 1 : -1));
      store.save(VIDEOS, v);
    }
    return { likes: v.likes || 0, on };
  }, { public: true });

  // Seen, or its button touched: once per phone and hour, written together from time to time.
  const waiting = new Map();
  let flushed = Date.now();
  function flush() {
    flushed = Date.now();
    const all = [...waiting];
    waiting.clear();
    for (const [id, n] of all) {
      const v = anyVideo(id);
      if (v) store.save(VIDEOS, { ...v, views: (v.views || 0) + n.views, taps: (v.taps || 0) + n.taps });
    }
  }
  const once = rateLimiter({ max: 1, windowMs: 3600e3 });
  router.add('POST', '/api/public/videos/:id/seen', (ctx) => {
    calm(ctx);
    const v = shown(ctx);
    const kind = ctx.body?.tap === true ? 'taps' : 'views';
    if (once(`${deviceOf(ctx)}:${v.id}:${kind}`)) {
      const n = waiting.get(v.id) || { views: 0, taps: 0 };
      n[kind] += 1;
      waiting.set(v.id, n);
    }
    if (Date.now() - flushed > 60e3) flush();
    return { ok: true };
  }, { public: true });

  router.add('POST', '/api/public/videos/:id/report', (ctx) => {
    calm(ctx);
    const v = shown(ctx);
    const reason = String(ctx.body?.reason || '');
    if (!Object.hasOwn(REASONS, reason)) throw invalid('reason', 'Choisissez une raison', 'Pick a reason');
    const id = `${v.id}:${deviceOf(ctx)}`;
    if (!store.find(REPORTS, v.companyId, id)) store.insert(REPORTS, { id, companyId: v.companyId, videoId: v.id, reason, note: str(ctx.body.note, 300) });
    return { ok: true };
  }, { public: true });

  /** What a shared link opens, for somebody who may not have the app. */
  function page(id, req) {
    const v = anyVideo(id);
    const c = v?.status === 'published' ? store.getCompany(v.companyId) : null;
    const found = open(c) && approved(c);
    const site = String(origin() || `http://${req.headers.host || 'localhost'}`).replace(/\/+$/, '');
    const online = found ? onlineOf(c) : null;
    const venue = online?.enabled && online.slug ? `/r/${encodeURIComponent(online.slug)}` : '';
    const store_ = /^https:\/\//.test(process.env.SIKA_APP_URL || '') ? process.env.SIKA_APP_URL : '';
    const title = found ? `${c.name} · SIKA` : 'SIKA';
    const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title><meta name="robots" content="noindex"><link rel="icon" href="/icons/sika.svg">${found ? `
<meta name="description" content="${esc(v.caption)}"><meta property="og:type" content="video.other"><meta property="og:site_name" content="SIKA">
<meta property="og:title" content="${esc(c.name)}"><meta property="og:description" content="${esc(v.caption)}"><meta property="og:url" content="${esc(`${site}/v/${v.id}`)}">
<meta property="og:image" content="${esc(site + fileOf(v, 'poster.jpg'))}"><meta property="og:image:type" content="image/jpeg">
<meta property="og:video" content="${esc(site + fileOf(v, 'video.mp4'))}"><meta property="og:video:type" content="video/mp4">` : ''}
<style>
*{box-sizing:border-box}body{margin:0;min-height:100dvh;background:#100b1c;color:#fff;font:400 16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:16px max(16px,env(safe-area-inset-right)) calc(16px + env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}
video{display:block;width:auto;max-width:100%;height:min(66dvh,760px);border-radius:20px;background:#000}
main{width:100%;max-width:430px;display:flex;flex-direction:column;align-items:center;gap:14px}.who{width:100%}h1{font-size:20px;font-weight:600;margin:0 0 4px}p{margin:0;color:#d9d3e8}
.row{display:flex;gap:10px;width:100%}a{flex:1;display:flex;align-items:center;justify-content:center;min-height:50px;padding:0 16px;border-radius:25px;font-weight:600;text-decoration:none;text-align:center;color:#fff;background:#ffffff24}a.main{background:#fff;color:#2a1155}
</style></head><body><main>${found ? `
<video src="${esc(fileOf(v, 'video.mp4'))}" poster="${esc(fileOf(v, 'poster.jpg'))}" controls playsinline preload="metadata"></video>
<div class="who"><h1>${esc(c.name)}</h1><p>${esc(v.caption)}</p></div>
<div class="row"><a class="main" href="${esc(`sika://decouvrir?video=${v.id}`)}">Ouvrir dans l’appli</a>${venue ? `<a href="${esc(venue)}">Voir l’établissement</a>` : ''}</div>`
      : '<h1>Cette vidéo n’est plus en ligne</h1>'}${store_ ? `<div class="row"><a href="${esc(store_)}">Télécharger l’appli SIKA</a></div>` : ''}
</main></body></html>`;
    return { status: found ? 200 : 404, html };
  }

  return { page, idle: async () => { while (working) await working; } };
}
