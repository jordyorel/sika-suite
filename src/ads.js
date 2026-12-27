// Paid banners on the home page: the Sika team puts a venue forward in the photo carousel
// for a period, against payment (an invoice is issued). Views and clicks are counted so the
// venue can be told what it got for its money.
import { HttpError, RawReply, decodeImage } from './http.js';
import { PLATFORM } from './billing.js';
import { createInvoice } from './platform.js';
import { rateLimiter } from './security.js';

export const ADS = 'platform_ads';
/**
 * Where a banner shows: the Sika home page (landing), the customer app's photo carousel
 * (app_home) and its "À la une" row of promoted venues (app_featured, needs the paying venue).
 * Banners made before the app have no list: they are on the landing page.
 */
export const PLACEMENTS = ['landing', 'app_home', 'app_featured'];
export const placementsOf = (ad) => (Array.isArray(ad.placements) && ad.placements.length ? ad.placements : ['landing']);
/** Highest priority first, then the order set by hand, then the oldest. */
export const byPriority = (a, b) => (b.priority || 0) - (a.priority || 0) || (a.sortOrder || 0) - (b.sortOrder || 0) || String(a.createdAt).localeCompare(String(b.createdAt));
const MAX_IMAGE = 700 * 1024;
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const today = () => new Date().toISOString().slice(0, 10);

/** Where a click leads: a web page, WhatsApp, a phone call. Nothing else (no javascript: links). */
export function cleanLink(v) {
  const s = str(v, 500);
  if (!s) return '';
  if (/^https:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      return u.protocol === 'https:' && u.hostname.includes('.') && !/\s/.test(s) ? u.href : null;
    } catch { return null; }
  }
  if (/^tel:\+?[0-9 ]{6,20}$/.test(s)) return s.replace(/ /g, '');
  if (/^\+?[0-9 ]{8,20}$/.test(s)) return `tel:${s.replace(/ /g, '')}`;
  return null;
}

/** Running now: switched on, inside its dates, with a picture. */
export const isLive = (ad, day = today()) => ad.active !== false && !!ad.image && (!ad.from || ad.from <= day) && (!ad.to || ad.to >= day);

const adView = (ad) => ({
  id: ad.id, title: ad.title, eyebrow: ad.eyebrow || '', link: ad.link || '', companyId: ad.venueId || null, companyName: ad.venueName || '',
  from: ad.from || null, to: ad.to || null, active: ad.active !== false, sortOrder: ad.sortOrder || 0,
  placements: placementsOf(ad), priority: ad.priority || 0,
  stats: Object.fromEntries(placementsOf(ad).map((p) => [p, { views: ad.stats?.[p]?.views || 0, clicks: ad.stats?.[p]?.clicks || 0 }])),
  views: ad.views || 0, clicks: ad.clicks || 0, paid: ad.paid || 0, invoices: ad.invoices || [],
  image: ad.image ? `/api/ads/${ad.id}/image?v=${encodeURIComponent(ad.updatedAt || '')}` : null,
  live: isLive(ad), createdAt: ad.createdAt, updatedAt: ad.updatedAt,
});

export function registerAdRoutes(router, { store, needSuper }) {
  const find = (id) => {
    const ad = store.find(ADS, PLATFORM, id);
    if (!ad) throw new HttpError(404, 'not_found', 'Bannière introuvable / Banner not found');
    return ad;
  };

  function apply(ad, b) {
    if (b.title !== undefined) ad.title = str(b.title, 80);
    if (!ad.title) throw new HttpError(400, 'validation', 'Titre obligatoire / Title required', { fields: { title: 'required' } });
    if (b.eyebrow !== undefined) ad.eyebrow = str(b.eyebrow, 40);
    if (b.link !== undefined) {
      const link = cleanLink(b.link);
      if (link === null) throw new HttpError(400, 'validation', 'Lien invalide : une adresse https://… ou un numéro de téléphone / Invalid link: an https://… address or a phone number', { fields: { link: 'option' } });
      ad.link = link;
    }
    if (b.companyId !== undefined) {
      if (b.companyId) {
        const c = store.getCompany(String(b.companyId));
        if (!c || c.internal) throw new HttpError(400, 'validation', 'Établissement inconnu / Unknown venue', { fields: { companyId: 'option' } });
        ad.venueId = c.id;
        ad.venueName = c.name;
      } else { ad.venueId = null; ad.venueName = ''; }
    }
    for (const k of ['from', 'to']) {
      if (b[k] === undefined) continue;
      if (b[k] && !isDay(b[k])) throw new HttpError(400, 'validation', 'Date invalide / Invalid date', { fields: { [k]: 'date' } });
      ad[k] = b[k] || null;
    }
    if (ad.from && ad.to && ad.to < ad.from) throw new HttpError(400, 'validation', 'La fin est avant le début / The end is before the start', { fields: { to: 'date' } });
    if (b.placements !== undefined) {
      const list = Array.isArray(b.placements) ? [...new Set(b.placements.map(String))] : [];
      if (!list.length || list.some((x) => !PLACEMENTS.includes(x))) throw new HttpError(400, 'validation', 'Choisissez où la bannière s’affiche / Choose where the banner shows', { fields: { placements: 'option' } });
      ad.placements = list;
    }
    if (placementsOf(ad).includes('app_featured') && !ad.venueId) throw new HttpError(400, 'validation', '« À la une » met un établissement en avant : choisissez-le / “Featured” promotes a venue: pick it', { fields: { companyId: 'required' } });
    if (b.priority !== undefined) {
      const n = Math.round(Number(b.priority));
      if (!Number.isFinite(n) || n < 0 || n > 100) throw new HttpError(400, 'validation', 'Priorité : de 0 à 100 / Priority: 0 to 100', { fields: { priority: 'number' } });
      ad.priority = n;
    }
    if (b.active !== undefined) ad.active = !!b.active;
    if (b.sortOrder !== undefined) ad.sortOrder = Math.round(Number(b.sortOrder) || 0);
    if (b.image !== undefined) {
      const img = decodeImage(b.image);
      if (!img) throw new HttpError(400, 'validation', 'Image invalide (PNG, JPEG, WebP) / Invalid image', { fields: { image: 'file' } });
      if (img.buffer.length > MAX_IMAGE) throw new HttpError(400, 'validation', 'Image trop lourde / Image too large', { fields: { image: 'file_size' } });
      ad.image = b.image;
    }
    if (!ad.image) throw new HttpError(400, 'validation', 'Ajoutez une photo / Add a picture', { fields: { image: 'required' } });
    return ad;
  }

  // ---- Sika team ---------------------------------------------------------------------
  router.add('GET', '/api/platform/ads', (ctx) => {
    needSuper(ctx);
    flushViews();
    return store.list(ADS, PLATFORM).sort(byPriority).map(adView);
  });
  router.add('POST', '/api/platform/ads', (ctx) => {
    needSuper(ctx);
    // Records live in the platform partition (companyId); the paying venue is venueId.
    const ad = apply({ companyId: PLATFORM, venueId: null, active: true, views: 0, clicks: 0, paid: 0, invoices: [], link: '' }, ctx.body || {});
    ctx.log = { action: 'platform.ad.created', detail: ad.title };
    return adView(store.insert(ADS, ad));
  });
  router.add('PUT', '/api/platform/ads/:id', (ctx) => {
    needSuper(ctx);
    const ad = apply(find(ctx.params.id), ctx.body || {});
    ctx.log = { action: 'platform.ad.updated', detail: ad.title };
    return adView(store.save(ADS, ad));
  });
  router.add('DELETE', '/api/platform/ads/:id', (ctx) => {
    needSuper(ctx);
    const ad = find(ctx.params.id);
    store.remove(ADS, PLATFORM, ad.id);
    ctx.log = { action: 'platform.ad.deleted', detail: ad.title };
    return { ok: true };
  });
  // Money received for the banner: a numbered paid invoice in the venue's name.
  router.add('POST', '/api/platform/ads/:id/payment', (ctx) => {
    needSuper(ctx);
    const ad = find(ctx.params.id);
    const b = ctx.body || {};
    if (!ad.venueId) throw new HttpError(400, 'validation', 'Choisissez d’abord l’établissement qui paie / Pick the paying venue first', { fields: { companyId: 'required' } });
    const company = store.getCompany(ad.venueId);
    if (!company) throw new HttpError(400, 'validation', 'Établissement introuvable / Venue not found');
    const invoice = createInvoice(store, company, {
      amount: b.amount, method: b.method, note: str(b.note, 300), from: ad.from, to: ad.to, ad: { id: ad.id, title: ad.title },
    }, ctx.user.name);
    ad.paid = (ad.paid || 0) + invoice.amount;
    ad.invoices = [...(ad.invoices || []), invoice.id];
    store.save(ADS, ad);
    ctx.log = { action: 'platform.ad.paid', detail: `${ad.title} · ${invoice.number}` };
    return { ad: adView(ad), invoice };
  });

  // ---- home page (public) -------------------------------------------------------------
  // Views are added up in memory and written at most once a minute (one landing visit is
  // not worth a database write).
  const pending = new Map();
  let lastFlush = Date.now();
  function flushViews() {
    lastFlush = Date.now();
    if (!pending.size) return;
    const counts = [...pending];
    pending.clear();
    for (const [key, n] of counts) {
      const [id, place = 'landing'] = key.split('|');
      const ad = store.find(ADS, PLATFORM, id);
      if (!ad) continue;
      ad.views = (ad.views || 0) + n;
      ad.stats = { ...(ad.stats || {}), [place]: { views: (ad.stats?.[place]?.views || 0) + n, clicks: ad.stats?.[place]?.clicks || 0 } };
      store.save(ADS, ad);
    }
  }
  const timer = setInterval(() => { try { flushViews(); } catch { /* next time */ } }, 60e3);
  timer.unref?.();

  const viewOnce = rateLimiter({ max: 1, windowMs: 60 * 60e3 });
  /** The promoted venue, when it sells online (its page in the app), else null. */
  const venueOf = (ad) => {
    const c = ad.venueId ? store.getCompany(ad.venueId) : null;
    return c && c.online?.enabled && c.online?.slug && !c.demo ? { slug: c.online.slug, name: c.name } : null;
  };
  router.add('GET', '/api/ads', (ctx) => {
    const place = PLACEMENTS.includes(ctx.query?.placement) ? ctx.query.placement : 'landing';
    let live = store.list(ADS, PLATFORM, (a) => isLive(a) && placementsOf(a).includes(place)).sort(byPriority);
    // The banner of a venue the Sika team has not approved, or refused, waits with it.
    live = live.filter((ad) => { const c = ad.venueId && store.getCompany(ad.venueId); return !c || ctx.approved(c); });
    // "À la une" shows venues: only those the guest can order from.
    if (place === 'app_featured') live = live.filter((ad) => venueOf(ad));
    // One view per visitor, banner and place per hour: reloading the page does not inflate the figures.
    for (const ad of live) if (viewOnce(`${ctx.ip}:${ad.id}:${place}`)) pending.set(`${ad.id}|${place}`, (pending.get(`${ad.id}|${place}`) || 0) + 1);
    if (Date.now() - lastFlush > 60e3) { try { flushViews(); } catch { /* next time */ } }
    return live.map((ad) => ({ id: ad.id, title: ad.title, eyebrow: ad.eyebrow || '', link: ad.link || '', image: adView(ad).image, venue: venueOf(ad), sponsored: true }));
  }, { public: true });

  router.add('GET', '/api/ads/:id/image', (ctx) => {
    const ad = find(ctx.params.id);
    const image = decodeImage(ad.image);
    if (!image) throw new HttpError(404, 'not_found', 'Image introuvable / Image not found');
    return new RawReply(image.type, image.buffer, { 'Cache-Control': 'public, max-age=86400' });
  }, { public: true });

  // One click per visitor and banner per hour is counted.
  const clickOnce = rateLimiter({ max: 1, windowMs: 60 * 60e3 });
  router.add('POST', '/api/ads/:id/click', (ctx) => {
    const ad = find(ctx.params.id);
    const place = PLACEMENTS.includes(ctx.body?.placement) ? ctx.body.placement : 'landing';
    if (isLive(ad) && placementsOf(ad).includes(place) && clickOnce(`${ctx.ip}:${ad.id}:${place}`)) {
      ad.clicks = (ad.clicks || 0) + 1;
      ad.stats = { ...(ad.stats || {}), [place]: { views: ad.stats?.[place]?.views || 0, clicks: (ad.stats?.[place]?.clicks || 0) + 1 } };
      store.save(ADS, ad);
    }
    return { ok: true };
  }, { public: true });
}
