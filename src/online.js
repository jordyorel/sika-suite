// Online ordering from the venue's public page (no QR code): takeaway and home delivery.
// The page lives at a fixed address, /r/<slug>, that the venue shares on WhatsApp, Facebook…
// Delivery is done by the venue's own riders and the money goes straight to the venue:
// delivery orders are paid in advance by mobile money, checked by the cashier.
import { HttpError } from './http.js';

export const DEFAULT_TZ = 'Africa/Brazzaville'; // UTC+1 all year, same as Libreville and Kinshasa
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAYS = 7; // 0 = Monday … 6 = Sunday
const RESERVED = new Set(['api', 'app', 'r', 'qr', 'admin', 'sika', 'demo', 'login', 'www']);

const defaultDay = () => ({ closed: false, open: '11:00', close: '23:00' });

export function scheduleOf(list) {
  const src = Array.isArray(list) ? list : [];
  return Array.from({ length: DAYS }, (_, i) => {
    const d = src[i] || defaultDay();
    return {
      closed: !!d.closed,
      open: TIME.test(d.open) ? d.open : '11:00',
      close: TIME.test(d.close) ? d.close : '23:00',
    };
  });
}

/** Online ordering settings of a venue, with defaults. Off until the venue turns it on. */
export function onlineOf(c) {
  const o = c.online || {};
  return {
    enabled: !!o.enabled,
    slug: o.slug || '',
    takeaway: o.takeaway !== false,
    delivery: !!o.delivery,
    payOnPickup: o.payOnPickup !== false,
    minOrder: Number(o.minOrder) || 0,
    prepMinutes: Number(o.prepMinutes) || 20,
    zones: Array.isArray(o.zones) ? o.zones : [],
    // Delivery price: by areas the venue names ("zones"), or by distance from the venue ("distance").
    pricing: o.pricing === 'distance' ? 'distance' : 'zones',
    origin: pointOf(o.origin),
    tiers: Array.isArray(o.tiers) ? o.tiers : [],
    schedule: scheduleOf(o.schedule),
    timezone: o.timezone || DEFAULT_TZ,
  };
}

/** "Le Mbongui" → "le-mbongui". */
export function slugify(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'resto';
}

const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

/** Local weekday (0 = Monday) and minutes since midnight in the venue's time zone. */
function localNow(tz, now = new Date()) {
  let parts;
  try {
    parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now).map((p) => [p.type, p.value]));
  } catch { return localNow(DEFAULT_TZ, now); }
  const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday);
  return { day, min: Number(parts.hour) * 60 + Number(parts.minute) };
}

/**
 * Is the venue open now for online orders? A day whose closing time is before its opening
 * time runs past midnight (e.g. 18:00 → 02:00), which matters for bars and night clubs.
 * Returns { open, closesAt } or { open: false, opensAt: { day, time } }.
 */
export function openState(online, now = new Date()) {
  const { day, min } = localNow(online.timezone, now);
  const sch = online.schedule;
  const prev = sch[(day + 6) % 7];
  if (!prev.closed && toMin(prev.close) <= toMin(prev.open) && min < toMin(prev.close)) return { open: true, closesAt: prev.close };
  const d = sch[day];
  if (!d.closed) {
    const o = toMin(d.open);
    const c = toMin(d.close);
    const overnight = c <= o;
    if (min >= o && (overnight || min < c)) return { open: true, closesAt: d.close };
    if (min < o) return { open: false, opensAt: { day, time: d.open, today: true } };
  }
  for (let k = 1; k <= 7; k++) {
    const n = (day + k) % 7;
    if (!sch[n].closed) return { open: false, opensAt: { day: n, time: sch[n].open, today: false } };
  }
  return { open: false, opensAt: null };
}

/**
 * The hours that can be ordered for: the service under way, or the next one when the venue is closed.
 * { opens, closes } in ISO, null for a venue that never opens. `opens` is now while the venue is open.
 */
export function nextService(online, now = new Date()) {
  const { day, min } = localNow(online.timezone, now);
  const st = openState(online, now);
  const at = (minutes) => new Date(Math.floor(now.getTime() / 60e3 + minutes) * 60e3).toISOString();
  if (st.open) {
    const left = (toMin(st.closesAt) - min + 1440) % 1440 || 1440;
    return { opens: now.toISOString(), closes: at(left) };
  }
  if (!st.opensAt) return null;
  const d = online.schedule[st.opensAt.day];
  const days = st.opensAt.today ? 0 : (st.opensAt.day - day + 7) % 7 || 7;
  const opens = days * 1440 + toMin(d.open) - min;
  const lasts = toMin(d.close) - toMin(d.open);
  return { opens: at(opens), closes: at(opens + (lasts > 0 ? lasts : lasts + 1440)) };
}

/* ---- Delivery by distance ---------------------------------------------------------------- */
// Streets in Brazzaville or Pointe-Noire rarely have numbers: the guest puts a pin on the map
// (or lets the phone find them) and adds a landmark. The fee follows the distance from the venue.

/** Roads wind: the distance by road is taken as the straight line times this factor. */
export const ROAD_FACTOR = 1.3;
export const MAX_TIERS = 8;

/** { lat, lng } with sane numbers, or null. */
export function pointOf(p) {
  const lat = Number(p?.lat);
  const lng = Number(p?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 };
}

/** Estimated distance by road, in km with one decimal. */
export function roadKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  const km = 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(x)));
  return Math.round(km * ROAD_FACTOR * 10) / 10;
}

/**
 * What a delivery to this point costs: { km, fee, minutes } from the first step that reaches it,
 * or { km, out: true, maxKm } when the point is beyond the last step. null without a valid point.
 */
export function quoteDelivery(online, point) {
  const o = online;
  const p = pointOf(point);
  if (!p || !o.origin || !o.tiers.length) return null;
  const km = roadKm(o.origin, p);
  const tier = o.tiers.find((t) => km <= t.km);
  if (!tier) return { km, out: true, maxKm: o.tiers[o.tiers.length - 1].km };
  return { km, fee: tier.fee, minutes: tier.minutes };
}

/** The venue said where it is and what each distance costs (distance), or named its areas (zones). */
export const deliveryPriced = (o) => (o.pricing === 'distance' ? !!o.origin && o.tiers.length > 0 : o.zones.length > 0);

/** Validates the settings sent by the venue (PUT /api/company { online }). */
export function parseOnline(body, company, allCompanies) {
  const cur = onlineOf(company);
  const b = body || {};
  const fail = (field, msg) => { throw new HttpError(400, 'validation', msg, { fields: { [field]: 'option' } }); };
  const next = { ...cur };
  if (b.enabled !== undefined) next.enabled = !!b.enabled && b.enabled !== 'false';
  if (b.takeaway !== undefined) next.takeaway = !!b.takeaway && b.takeaway !== 'false';
  if (b.delivery !== undefined) next.delivery = !!b.delivery && b.delivery !== 'false';
  if (b.payOnPickup !== undefined) next.payOnPickup = !!b.payOnPickup && b.payOnPickup !== 'false';
  if (b.minOrder !== undefined) {
    const v = Number(b.minOrder || 0);
    if (!Number.isFinite(v) || v < 0 || v > 1e7) fail('minOrder', 'Minimum de commande invalide / Invalid minimum order');
    next.minOrder = Math.round(v);
  }
  if (b.prepMinutes !== undefined) {
    const v = Number(b.prepMinutes || 0);
    if (!Number.isInteger(v) || v < 5 || v > 240) fail('prepMinutes', 'Temps de préparation : entre 5 et 240 minutes / Preparation time: 5 to 240 minutes');
    next.prepMinutes = v;
  }
  if (b.zones !== undefined) {
    if (!Array.isArray(b.zones) || b.zones.length > 40) fail('zones', 'Zones invalides / Invalid zones');
    next.zones = b.zones.map((z, i) => {
      const name = String(z?.name || '').trim().slice(0, 60);
      const fee = Number(z?.fee || 0);
      const minutes = Number(z?.minutes || 0);
      if (!name) fail('zones', `Zone ${i + 1} : nom requis / Zone ${i + 1}: name required`);
      if (!Number.isFinite(fee) || fee < 0 || fee > 1e6) fail('zones', `Zone « ${name} » : frais invalides / invalid fee`);
      if (!Number.isFinite(minutes) || minutes < 0 || minutes > 300) fail('zones', `Zone « ${name} » : délai invalide / invalid time`);
      const id = /^[a-z0-9-]{4,40}$/i.test(String(z?.id || '')) ? String(z.id) : `z${Math.random().toString(36).slice(2, 10)}`;
      return { id, name, fee: Math.round(fee), minutes: Math.round(minutes) };
    });
  }
  if (b.pricing !== undefined) {
    if (!['zones', 'distance'].includes(b.pricing)) fail('pricing', 'Mode de calcul des frais invalide / Invalid delivery pricing');
    next.pricing = b.pricing;
  }
  if (b.origin !== undefined) {
    if (b.origin !== null && !pointOf(b.origin)) fail('origin', 'Position de l’établissement invalide / Invalid venue location');
    next.origin = b.origin === null ? null : pointOf(b.origin);
  }
  if (b.tiers !== undefined) {
    if (!Array.isArray(b.tiers) || b.tiers.length > MAX_TIERS) fail('tiers', `Paliers invalides (${MAX_TIERS} au plus) / Invalid steps (${MAX_TIERS} at most)`);
    const tiers = b.tiers.map((x, i) => {
      const km = Math.round(Number(x?.km) * 10) / 10;
      const fee = Number(x?.fee || 0);
      const minutes = Number(x?.minutes || 0);
      if (!Number.isFinite(km) || km < 0.5 || km > 50) fail('tiers', `Palier ${i + 1} : distance entre 0,5 et 50 km / Step ${i + 1}: distance from 0.5 to 50 km`);
      if (!Number.isFinite(fee) || fee < 0 || fee > 1e6) fail('tiers', `Palier ${i + 1} : frais invalides / Step ${i + 1}: invalid fee`);
      if (!Number.isFinite(minutes) || minutes < 0 || minutes > 300) fail('tiers', `Palier ${i + 1} : temps de trajet invalide / Step ${i + 1}: invalid travel time`);
      return { km, fee: Math.round(fee), minutes: Math.round(minutes) };
    }).sort((a, z) => a.km - z.km);
    if (tiers.some((x, i) => i && x.km === tiers[i - 1].km)) fail('tiers', 'Deux paliers ont la même distance / Two steps have the same distance');
    next.tiers = tiers;
  }
  if (b.schedule !== undefined) {
    if (!Array.isArray(b.schedule) || b.schedule.length !== DAYS) fail('schedule', 'Horaires invalides / Invalid opening hours');
    b.schedule.forEach((d, i) => {
      if (!d?.closed && (!TIME.test(d?.open || '') || !TIME.test(d?.close || ''))) fail('schedule', `Horaires du jour ${i + 1} invalides (HH:MM) / Invalid hours`);
    });
    next.schedule = scheduleOf(b.schedule);
  }
  if (b.timezone !== undefined) {
    try { new Intl.DateTimeFormat('en', { timeZone: String(b.timezone) }); next.timezone = String(b.timezone); } catch { fail('timezone', 'Fuseau horaire invalide / Invalid time zone'); }
  }
  // The fixed address: chosen by the venue, or made from its name the first time it goes online.
  const taken = (slug) => allCompanies.some((x) => x.id !== company.id && x.online?.slug === slug);
  if (b.slug !== undefined && String(b.slug).trim()) {
    const s = slugify(b.slug);
    if (s.length < 3 || RESERVED.has(s)) fail('slug', 'Adresse trop courte ou réservée / Address too short or reserved');
    if (taken(s)) fail('slug', 'Cette adresse est déjà prise / This address is already taken');
    next.slug = s;
  }
  if (!next.slug && (next.enabled || b.slug !== undefined)) {
    const base = slugify(company.name);
    let s = RESERVED.has(base) ? `${base}-resto` : base;
    for (let n = 2; taken(s); n++) s = `${base}-${n}`;
    next.slug = s;
  }
  return next;
}
