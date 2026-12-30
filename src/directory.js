// The directory of the Sika app for guests (the Expo app): the venues that sell online, and the
// nightclubs, which only serve on site. A venue can stay out of it (« Afficher l'établissement dans
// l'appli Sika », Mon établissement). As the app's home lists them ("Près de vous", "Ouverts maintenant", "Les mieux notés", search).
// Public data only: what each venue's own public page already shows, nothing more.
import { onlineOf, openState, pointOf, roadKm, deliveryPriced } from './online.js';
import { mobileMoneyOf } from './payments.js';
import { hasFeature } from './plans.js';
import { storageKey } from './collections.js';
import { nightOf, pricesKept, shownInApp, venueProfile, venueType } from './venue.js';
import { hotel, AMENITIES } from './modules/hotel.js';
import { rental } from './modules/rental.js';

/**
 * Kinds of food the app filters on, found in a venue's type, its menu's categories and dishes.
 * Order = order of the chips.
 */
export const TAGS = [
  { id: 'grill', fr: 'Grillades', en: 'Grills', words: /grill|braise|brais[ée]|brochette|barbecue|bbq|soya|poisson brais/i },
  { id: 'african', fr: 'Africain', en: 'African', words: /congol|africa|saka|ndol[ée]|moamb|pondu|fumbwa|liboke|libok[ée]|chikwangue|foufou|fufu|manioc|attieke|thieb|yassa|mafe|alloco/i },
  { id: 'fastfood', fr: 'Fast-food', en: 'Fast food', words: /burger|pizza|shawarma|chawarma|tacos|frites|sandwich|hot.?dog|nugget|kebab/i },
  { id: 'pastry', fr: 'Pâtisserie', en: 'Pastry', words: /p[âa]tisser|g[âa]teau|viennois|cr[êe]pe|dessert|beignet sucr|glace|cake|croissant/i },
  { id: 'drinks', fr: 'Boissons', en: 'Drinks', words: /boisson|bi[èe]re|cocktail|jus|soda|vin\b|vins\b|whisky|champagne|drink/i },
  { id: 'bar', fr: 'Bar & lounge', en: 'Bar & lounge', words: null },
];

/** The tags of one venue, from its type and what its menu is made of. */
export function tagsOf(type, texts) {
  const all = texts.join(' \n ');
  const tags = TAGS.filter((x) => x.words && x.words.test(all)).map((x) => x.id);
  if (['bar', 'lounge', 'nightclub'].includes(type)) tags.push('bar');
  return [...new Set(tags)];
}

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Venues listed in the app: online ordering on and a fixed address, or a nightclub (nothing to order
 * from afar, but a menu, nights and tables to book). Not the demo, not internal, not hidden by the
 * venue, approved by the Sika team, subscription neither suspended nor expired.
 */
export function listedVenues(store, { enabledModules, blocked, inApp = shownInApp }) {
  return store.listCompanies().filter((c) => {
    const o = c.online || {};
    if (c.demo || c.internal || !inApp(c) || blocked(c) || !enabledModules(c).length) return false;
    if (['hotel', 'rental'].includes(venueType(c))) return false; // booked by date: /api/public/hotels, /api/public/rentals
    return venueProfile(c).online ? !!(o.enabled && o.slug) : true;
  });
}

/** What a delivery to `point` costs and takes from this venue (or the cheapest when no point). */
function deliveryOf(o, point) {
  if (o.pricing === 'distance') {
    if (!o.origin || !o.tiers.length) return null;
    if (point) {
      const km = roadKm(o.origin, point);
      const tier = o.tiers.find((x) => km <= x.km);
      return tier ? { km, fee: tier.fee, minutes: o.prepMinutes + tier.minutes } : { km, out: true, maxKm: o.tiers[o.tiers.length - 1].km };
    }
    const t = o.tiers[0];
    return { fee: t.fee, minutes: o.prepMinutes + t.minutes, from: true };
  }
  if (!o.zones.length) return null;
  const cheap = o.zones.reduce((a, z) => (z.fee < a.fee ? z : a), o.zones[0]);
  return { fee: cheap.fee, minutes: o.prepMinutes + (cheap.minutes || 0), from: true };
}

export function registerDirectoryRoutes(router, { store, enabledModules, blocked, themeOf, establishmentType }) {
  const ratingOf = (mod, cid) => {
    const list = store.list(storageKey(mod, 'reviews'), cid, (r) => !r.hidden);
    return { average: list.length ? Math.round((list.reduce((t, r) => t + r.rating, 0) / list.length) * 10) / 10 : 0, count: list.length };
  };

  // Orders of the last 30 days per venue (cached a few minutes): how many, and how much of each dish.
  const salesCache = new Map();
  function salesOf(mod, cid) {
    const hit = salesCache.get(cid);
    if (hit && Date.now() - hit.at < 5 * 60e3) return hit;
    const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    const qty = new Map();
    let orders = 0;
    for (const o of store.list(storageKey(mod, 'orders'), cid, (x) => x.status !== 'cancelled' && (x.openedAt || x.createdAt || '').slice(0, 10) >= since)) {
      orders += 1;
      for (const i of o.items || []) if (i.status !== 'cancelled' && i.productId) qty.set(i.productId, (qty.get(i.productId) || 0) + i.qty);
    }
    const out = { at: Date.now(), orders, qty };
    salesCache.set(cid, out);
    return out;
  }

  /** One venue as the app shows it (cards, map, sections). */
  function card(c, point) {
    const mod = enabledModules(c)[0].id;
    const o = onlineOf(c);
    const st = openState(o);
    const momo = Object.values(mobileMoneyOf(c)).some((m) => m.enabled);
    const sells = venueProfile(c).online && o.enabled;
    const canDeliver = !!(sells && o.delivery && hasFeature(c, 'delivery') && momo && deliveryPriced(o));
    const pub = `/api/public/${mod}/${c.id}`;
    const v = encodeURIComponent(c.updatedAt || '');
    const cats = store.list(storageKey(mod, 'categories'), c.id).map((x) => x.name);
    const dishes = store.list(storageKey(mod, 'products'), c.id, (p) => p.available).map((p) => `${p.name} ${p.description || ''}`);
    const delivery = canDeliver ? deliveryOf(o, point) : null;
    // What sells here (last 30 days, real orders only): the number of orders and the best seller.
    const { orders, qty } = salesOf(mod, c.id);
    const products = store.list(storageKey(mod, 'products'), c.id, (p) => p.available);
    const photoOf = (p) => (p.photo?.data ? `${pub}/image/product/${p.id}?v=${encodeURIComponent(p.updatedAt || '')}` : null);
    const priceOf = (p) => (pricesKept(c) ? null : p.price);
    const ranked = [...products].sort((a, b) => (qty.get(b.id) || 0) - (qty.get(a.id) || 0) || (b.photo?.data ? 1 : 0) - (a.photo?.data ? 1 : 0));
    const best = ranked.find((p) => p.photo?.data) || ranked[0] || null;
    const picks = ranked.filter((p) => p.photo?.data && qty.get(p.id)).slice(0, 4)
      .map((p) => ({ id: p.id, name: p.name, price: priceOf(p), photo: photoOf(p), sold: qty.get(p.id) || 0 }));
    const origin = o.origin || null;
    return {
      slug: o.slug, name: c.name, module: mod, companyId: c.id, type: establishmentType(c),
      address: c.address || '', phone: c.phone || '', hours: c.hours || '', description: c.description || '',
      location: origin, bookings: hasFeature(c, 'reservations'),
      area: (c.address || '').split(',').slice(-2).join(',').trim(),
      logo: c.logo ? `${pub}/image/brand/logo?v=${v}` : null,
      cover: c.cover ? `${pub}/image/brand/cover?v=${v}` : null,
      accent: themeOf(c).primary || c.accentColor || '',
      rating: ratingOf(mod, c.id),
      // The opening hours are those of online orders: a nightclub has none, only its own words (hours).
      ...(sells ? { open: st.open, closesAt: st.closesAt || null, opensAt: st.opensAt || null } : { open: null, closesAt: null, opensAt: null }),
      takeaway: !!(sells && o.takeaway && (momo || o.payOnPickup)),
      delivery: canDeliver ? (delivery && !delivery.out ? delivery : { out: true, ...(delivery || {}) }) : null,
      km: point && origin ? roadKm(origin, point) : null,
      placed: !!origin,
      tags: tagsOf(establishmentType(c), [...cats, ...dishes, c.description || '']),
      orders30: orders,
      top: best ? { id: best.id, name: best.name, price: priceOf(best), photo: photoOf(best), sold: qty.get(best.id) || 0 } : null,
      picks,
    };
  }

  router.add('GET', '/api/public/directory', (ctx) => {
    const q = ctx.query || {};
    const point = q.lat !== undefined && q.lng !== undefined ? pointOf({ lat: q.lat, lng: q.lng }) : null;
    const text = fold(String(q.q || '').trim().slice(0, 60));
    const cat = TAGS.some((x) => x.id === q.cat) ? q.cat : '';
    const venues = listedVenues(store, { enabledModules, blocked, inApp: (c) => ctx.inApp(c) });
    let cards = venues.map((c) => card(c, point));
    const tagCount = Object.fromEntries(TAGS.map((x) => [x.id, cards.filter((v) => v.tags.includes(x.id)).length]));
    if (cat) cards = cards.filter((v) => v.tags.includes(cat));
    let dishes = [];
    if (text.length >= 2) {
      const byId = new Map(cards.map((v) => [v.companyId, v]));
      dishes = venues.filter((c) => byId.has(c.id)).flatMap((c) => {
        const mod = enabledModules(c)[0].id;
        const pub = `/api/public/${mod}/${c.id}`;
        return store.list(storageKey(mod, 'products'), c.id, (p) => p.available && fold(`${p.name} ${p.description || ''}`).includes(text))
          .map((p) => ({ id: p.id, name: p.name, price: pricesKept(c) ? null : p.price, currency: c.currency, description: p.description || '',
            photo: p.photo?.data ? `${pub}/image/product/${p.id}?v=${encodeURIComponent(p.updatedAt || '')}` : null,
            venue: { companyId: c.id, slug: c.online?.slug || '', name: c.name, open: byId.get(c.id).open } }));
      }).slice(0, 40);
      cards = cards.filter((v) => fold(`${v.name} ${v.area}`).includes(text) || dishes.some((d) => d.venue.companyId === v.companyId));
    }
    // Open first, then nearest (when the guest gave a point), then best rated.
    cards.sort((a, b) => ((b.open === true) - (a.open === true)) || ((a.km ?? 1e9) - (b.km ?? 1e9)) || (b.rating.average - a.rating.average) || a.name.localeCompare(b.name));
    // Nights out ("Soirées"): the coming events of the listed venues, soonest first.
    // The same ones as on each venue's page: a night stays until 6 a.m. the next day.
    const tonight = nightOf();
    const listed = new Set(cards.map((v) => v.companyId));
    const nights = text.length >= 2 || cat ? [] : venues.filter((c) => listed.has(c.id) && venueProfile(c).events && hasFeature(c, 'reservations')).flatMap((c) => {
      const mod = enabledModules(c)[0].id;
      return store.list(storageKey(mod, 'events'), c.id, (e) => e.date && e.date >= tonight && !['cancelled', 'finished'].includes(e.status))
        .map((e) => ({ id: e.id, name: e.name, date: e.date, time: e.time || '', tonight: e.date === tonight, price: e.ticketPrice ?? null, vipOnly: !!e.vipOnly, description: e.description || '',
          photo: e.photo?.data ? `/api/public/${mod}/${c.id}/image/event/${e.id}?v=${encodeURIComponent(e.updatedAt || '')}` : null,
          venue: { companyId: c.id, slug: c.online?.slug || '', name: c.name, type: establishmentType(c) } }));
    }).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)).slice(0, 30);
    return {
      venues: cards,
      nights,
      dishes,
      tags: TAGS.filter((x) => tagCount[x.id]).map((x) => ({ id: x.id, fr: x.fr, en: x.en, count: tagCount[x.id] })),
      currency: venues[0]?.currency || 'XAF',
    };
  }, { public: true });

  // « Dormir »: the hotels whose rooms can be booked in the app. With dates, what is still free for
  // these nights and guests, and what the whole stay costs. Dates and guests are those of each
  // hotel's own page, so the price here is the price there.
  router.add('GET', '/api/public/hotels', (ctx) => {
    const q = ctx.query || {};
    const point = q.lat !== undefined && q.lng !== undefined ? pointOf({ lat: q.lat, lng: q.lng }) : null;
    const text = fold(String(q.q || '').trim().slice(0, 60));
    const guests = Math.min(20, Math.max(1, Math.round(Number(q.guests)) || 1));
    const dates = q.checkin || q.checkout ? hotel.readDates(q, { guest: true }) : null;
    const hotels = store.listCompanies()
      .filter((c) => venueType(c) === 'hotel' && !c.demo && !c.internal && ctx.inApp(c) && !blocked(c) && enabledModules(c).length && hasFeature(c, 'reservations'))
      .map((c) => ({ c, info: hotel.cardOf(store, c) })).filter((x) => x.info)
      .filter(({ c }) => !text || fold(`${c.name} ${c.address || ''}`).includes(text))
      .map(({ c, info }) => {
        const pub = `/api/public/hotel/${c.id}`;
        const v = encodeURIComponent(c.updatedAt || '');
        const origin = onlineOf(c).origin || null;
        return {
          companyId: c.id, module: 'hotel', type: 'hotel', name: c.name, address: c.address || '', phone: c.phone || '', description: c.description || '', currency: c.currency,
          area: (c.address || '').split(',').slice(-2).join(',').trim(), location: origin, placed: !!origin, km: point && origin ? roadKm(origin, point) : null,
          logo: c.logo ? `${pub}/image/brand/logo?v=${v}` : null, cover: c.cover ? `${pub}/image/brand/cover?v=${v}` : info.photo,
          accent: themeOf(c).primary || '', rating: ratingOf('hotel', c.id), from: info.from, stars: info.stars,
          amenities: AMENITIES.filter((a) => info.amenities.includes(a.v)).map(({ v: id, fr, en }) => ({ id, fr, en })),
          ...(dates ? { offer: hotel.offer(store, c, { checkin: dates.from, checkout: dates.to, guests }) } : {}),
        };
      })
      .sort((a, b) => (dates ? !!b.offer - !!a.offer : 0) || ((a.km ?? 1e9) - (b.km ?? 1e9)) || (b.rating.average - a.rating.average) || a.name.localeCompare(b.name));
    return { hotels, ...(dates ? { checkin: dates.from, checkout: dates.to } : {}), guests };
  }, { public: true });

  // « Location de véhicules »: every vehicle that can be booked in the app, with its company. With
  // dates, only those that are free, and what the whole rental costs: the price of its own page.
  router.add('GET', '/api/public/rentals', (ctx) => {
    const q = ctx.query || {};
    const point = q.lat !== undefined && q.lng !== undefined ? pointOf({ lat: q.lat, lng: q.lng }) : null;
    const text = fold(String(q.q || '').trim().slice(0, 60));
    const dates = q.from || q.to ? rental.readDates(q, { company: {} }) : null;
    const ask = rental.askOf(q);
    const vehicles = store.listCompanies()
      .filter((c) => venueType(c) === 'rental' && !c.demo && !c.internal && !blocked(c) && enabledModules(c).length)
      .flatMap((c) => {
        const list = rental.search(store, c, dates, ask, ctx.inApp(c));
        if (!list.length) return [];
        const origin = onlineOf(c).origin || null;
        const company = {
          companyId: c.id, name: c.name, address: c.address || '', area: (c.address || '').split(',').slice(-2).join(',').trim(), currency: c.currency, location: origin, placed: !!origin,
          km: point && origin ? roadKm(origin, point) : null, logo: c.logo ? `/api/public/rental/${c.id}/image/brand/logo?v=${encodeURIComponent(c.updatedAt || '')}` : null, rating: ratingOf('rental', c.id),
        };
        return list.filter((v) => !text || fold(`${v.name} ${c.name} ${c.address || ''}`).includes(text)).map((v) => ({ ...v, company }));
      })
      .sort((a, b) => ((a.offer?.total ?? (a.priceSelf ?? a.priceDriver)) - (b.offer?.total ?? (b.priceSelf ?? b.priceDriver))) || a.name.localeCompare(b.name));
    return { vehicles, ...(dates || {}), ...ask };
  }, { public: true });
}
