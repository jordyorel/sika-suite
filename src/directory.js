// MISE DE CÔTÉ : sert seulement à l'appli Sika pour les clients, pas encore en service. La route
// n'est pas ouverte (src/app.js) ; voir l'en-tête de public/js/views/client-app.js.
//
// The customer app's directory: the venues that chose to sell online, as the app's home
// lists them ("Près de vous", "Ouverts maintenant", "Les mieux notés", search).
// Public data only: what each venue's own public page already shows, nothing more.
import { onlineOf, openState, pointOf, roadKm, deliveryPriced } from './online.js';
import { mobileMoneyOf } from './payments.js';
import { hasFeature } from './plans.js';
import { storageKey } from './collections.js';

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
 * Venues listed in the app: online ordering on, a fixed address, not the demo, not internal,
 * subscription neither suspended nor expired.
 */
export function listedVenues(store, { enabledModules, blocked }) {
  return store.listCompanies().filter((c) => {
    const o = c.online || {};
    return o.enabled && o.slug && !c.demo && !c.internal && !blocked(c) && enabledModules(c).length;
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
    const canDeliver = !!(o.delivery && hasFeature(c, 'delivery') && momo && deliveryPriced(o));
    const pub = `/api/public/${mod}/${c.id}`;
    const v = encodeURIComponent(c.updatedAt || '');
    const cats = store.list(storageKey(mod, 'categories'), c.id).map((x) => x.name);
    const dishes = store.list(storageKey(mod, 'products'), c.id, (p) => p.available).map((p) => `${p.name} ${p.description || ''}`);
    const delivery = canDeliver ? deliveryOf(o, point) : null;
    // What sells here (last 30 days, real orders only): the number of orders and the best seller.
    const { orders, qty } = salesOf(mod, c.id);
    const products = store.list(storageKey(mod, 'products'), c.id, (p) => p.available);
    const photoOf = (p) => (p.photo?.data ? `${pub}/image/product/${p.id}?v=${encodeURIComponent(p.updatedAt || '')}` : null);
    const ranked = [...products].sort((a, b) => (qty.get(b.id) || 0) - (qty.get(a.id) || 0) || (b.photo?.data ? 1 : 0) - (a.photo?.data ? 1 : 0));
    const best = ranked.find((p) => p.photo?.data) || ranked[0] || null;
    const picks = ranked.filter((p) => p.photo?.data && qty.get(p.id)).slice(0, 4)
      .map((p) => ({ id: p.id, name: p.name, price: p.price, photo: photoOf(p), sold: qty.get(p.id) || 0 }));
    const origin = o.origin || null;
    return {
      slug: o.slug, name: c.name, module: mod, companyId: c.id, type: establishmentType(c),
      area: (c.address || '').split(',').slice(-2).join(',').trim(),
      logo: c.logo ? `${pub}/image/brand/logo?v=${v}` : null,
      cover: c.cover ? `${pub}/image/brand/cover?v=${v}` : null,
      accent: themeOf(c).primary || c.accentColor || '',
      rating: ratingOf(mod, c.id),
      open: st.open, closesAt: st.closesAt || null, opensAt: st.opensAt || null,
      takeaway: !!(o.takeaway && (momo || o.payOnPickup)),
      delivery: canDeliver ? (delivery && !delivery.out ? delivery : { out: true, ...(delivery || {}) }) : null,
      km: point && origin ? roadKm(origin, point) : null,
      placed: !!origin,
      tags: tagsOf(establishmentType(c), [...cats, ...dishes, c.description || '']),
      orders30: orders,
      top: best ? { id: best.id, name: best.name, price: best.price, photo: photoOf(best), sold: qty.get(best.id) || 0 } : null,
      picks,
    };
  }

  router.add('GET', '/api/public/directory', (ctx) => {
    const q = ctx.query || {};
    const point = q.lat !== undefined && q.lng !== undefined ? pointOf({ lat: q.lat, lng: q.lng }) : null;
    const text = fold(String(q.q || '').trim().slice(0, 60));
    const cat = TAGS.some((x) => x.id === q.cat) ? q.cat : '';
    const venues = listedVenues(store, { enabledModules, blocked });
    let cards = venues.map((c) => card(c, point));
    const tagCount = Object.fromEntries(TAGS.map((x) => [x.id, cards.filter((v) => v.tags.includes(x.id)).length]));
    if (cat) cards = cards.filter((v) => v.tags.includes(cat));
    let dishes = [];
    if (text.length >= 2) {
      const bySlug = new Map(cards.map((v) => [v.slug, v]));
      dishes = venues.filter((c) => bySlug.has(c.online.slug)).flatMap((c) => {
        const mod = enabledModules(c)[0].id;
        const pub = `/api/public/${mod}/${c.id}`;
        return store.list(storageKey(mod, 'products'), c.id, (p) => p.available && fold(`${p.name} ${p.description || ''}`).includes(text))
          .map((p) => ({ name: p.name, price: p.price, currency: c.currency, description: p.description || '',
            photo: p.photo?.data ? `${pub}/image/product/${p.id}?v=${encodeURIComponent(p.updatedAt || '')}` : null,
            venue: { slug: c.online.slug, name: c.name, open: bySlug.get(c.online.slug).open } }));
      }).slice(0, 40);
      cards = cards.filter((v) => fold(`${v.name} ${v.area}`).includes(text) || dishes.some((d) => d.venue.slug === v.slug));
    }
    // Open first, then nearest (when the guest gave a point), then best rated.
    cards.sort((a, b) => (b.open - a.open) || ((a.km ?? 1e9) - (b.km ?? 1e9)) || (b.rating.average - a.rating.average) || a.name.localeCompare(b.name));
    // Nights out ("Soirées"): the coming events of the listed venues, soonest first.
    const today = new Date().toISOString().slice(0, 10);
    const listed = new Set(cards.map((v) => v.companyId));
    const nights = text.length >= 2 || cat ? [] : venues.filter((c) => listed.has(c.id)).flatMap((c) => {
      const mod = enabledModules(c)[0].id;
      return store.list(storageKey(mod, 'events'), c.id, (e) => e.date && e.date >= today && e.status !== 'cancelled' && e.status !== 'done')
        .map((e) => ({ name: e.name, date: e.date, price: e.ticketPrice || 0, venue: { slug: c.online.slug, name: c.name, type: establishmentType(c) } }));
    }).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 12);
    return {
      venues: cards,
      nights,
      dishes,
      tags: TAGS.filter((x) => tagCount[x.id]).map((x) => ({ id: x.id, fr: x.fr, en: x.en, count: tagCount[x.id] })),
      currency: venues[0]?.currency || 'XAF',
    };
  }, { public: true });
}
