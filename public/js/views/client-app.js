// ============================================================================================
// APPLI SIKA POUR LES CLIENTS : MISE DE CÔTÉ, PAS ENCORE EN SERVICE (décision du 19/12/2026).
// Rien ne charge ce fichier. Aujourd'hui, un client scanne le QR code imprimé dans l'établissement
// et tombe sur son menu (qr-public.js) : pas d'accueil Sika, pas de recherche, pas de compte.
// Pour la remettre en service un jour, décommenter les passages marqués « MISE DE CÔTÉ » :
//   - public/js/app.js          l'import et l'adresse #/sika
//   - src/app.js                la liste des établissements (src/directory.js)
//   - public/js/views/qr-public.js et client/src/screens/Home.tsx   le retour vers Sika
//   - public/js/views/platform.js   les emplacements de bannières « Appli »
// ============================================================================================
// Sika, the customer app (#/sika): every venue that sells online, in one place.
// Tabs: Accueil (address, search, delivery / takeaway / eat in, kinds of place, sponsored banner,
// "À la une", near you, nights out, all places), Recherche (places and dishes), Commandes (orders
// sent from this phone) and Compte (address, details, favourites, language). No account needed:
// everything stays on the phone. A venue opens on its own page (#/r/<slug>), with a way back here.
// Only real venues from the database that turned online ordering on are listed (src/directory.js).
import { state, t, fmtMoney, setLang } from '../core.js';
import { h, icon, clear, langSwitch } from '../ui.js';
import { fmtKm } from '../map.js';
import { openAddressSheet } from '../address-sheet.js';

const ADDR_KEY = 'sika-app-address';
const PROFILE_KEY = 'sika-app-profile';
const MODE_KEY = 'sika-app-mode';
const FAV_KEY = 'sika-app-favs';
const FILT_KEY = 'sika-app-filters';
export const FROM_APP = 'sika-from-app';
export const APP_HASH = '#/sika';
const readJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const TABS = [
  ['', 'home', ['Accueil', 'Home']],
  ['recherche', 'search', ['Recherche', 'Search']],
  ['commandes', 'receipt', ['Commandes', 'Orders']],
  ['compte', 'users', ['Compte', 'Account']],
];
const MODES = [
  ['delivery', 'scooter', ['Livraison', 'Delivery']],
  ['takeaway', 'bag', ['À emporter', 'Takeaway']],
  ['dine_in', 'table', ['Sur place', 'For here']],
];
const KINDS = [
  ['restaurant', 'kitchen', ['Restaurants', 'Restaurants'], ['restaurant']],
  ['lounge', 'cocktail', ['Lounges & bars', 'Lounges & bars'], ['lounge', 'bar']],
  ['nightclub', 'sparkle', ['Boîtes de nuit', 'Nightclubs'], ['nightclub']],
];
const TYPE_LABEL = { restaurant: ['Restaurant', 'Restaurant'], lounge: ['Lounge bar', 'Lounge bar'], bar: ['Bar', 'Bar'], nightclub: ['Boîte de nuit', 'Nightclub'] };
const DAYS = [['lundi', 'Monday'], ['mardi', 'Tuesday'], ['mercredi', 'Wednesday'], ['jeudi', 'Thursday'], ['vendredi', 'Friday'], ['samedi', 'Saturday'], ['dimanche', 'Sunday']];
const hhmm = (s) => (state.lang === 'en' ? s : String(s || '').replace(':', 'h'));

let cache = null; // { key, at, data }

async function directory(params = {}) {
  const addr = readJson(ADDR_KEY, null);
  const q = new URLSearchParams();
  if (addr) { q.set('lat', addr.lat); q.set('lng', addr.lng); }
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const key = q.toString();
  if (cache && cache.key === key && Date.now() - cache.at < 60e3) return cache.data;
  const res = await fetch(`/api/public/directory?${key}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(t('Connexion impossible', 'Cannot connect'));
  const data = await res.json();
  cache = { key, at: Date.now(), data };
  if (data.currency) state.currency = data.currency;
  return data;
}
const ads = (placement) => fetch(`/api/ads?placement=${placement}`).then((r) => (r.ok ? r.json() : [])).catch(() => []);
const adClick = (ad, placement) => { try { navigator.sendBeacon?.(`/api/ads/${ad.id}/click`, new Blob([JSON.stringify({ placement })], { type: 'application/json' })); } catch { /* not counted */ } };
const openVenue = (slug) => { sessionStorage.setItem(FROM_APP, '1'); location.hash = `#/r/${encodeURIComponent(slug)}`; };

/* ---------- Favourites (hearts), kept on this phone until there are accounts ---------- */
const favs = () => new Set(readJson(FAV_KEY, []));
function toggleFav(slug) {
  const set = favs();
  if (set.has(slug)) set.delete(slug); else set.add(slug);
  writeJson(FAV_KEY, [...set]);
  return set.has(slug);
}
function heart(slug) {
  const btn = h('button', { class: `ca-heart${favs().has(slug) ? ' on' : ''}`, type: 'button', 'aria-label': t('Favori', 'Favourite'), 'aria-pressed': String(favs().has(slug)) }, icon('heart'));
  btn.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    const on = toggleFav(slug);
    btn.classList.toggle('on', on); btn.setAttribute('aria-pressed', String(on));
  });
  return btn;
}

export async function renderClientApp(root, parts, query, ctl) {
  const [tab = ''] = parts;
  root.dataset.view = 'public';
  document.title = 'Sika';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#F4F4F1');
  const page = h('div', { class: 'ca' });
  page.addEventListener('load', (e) => { if (e.target.tagName === 'IMG') e.target.classList.add('ok'); }, true);
  page.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.classList.add('ok'); }, true);
  const main = h('main', { class: 'ca-main' });
  const nav = h('nav', { class: 'ca-tabs', 'aria-label': t('Navigation', 'Navigation') }, ...TABS.map(([id, ic, label]) =>
    h('a', { class: `ca-tab${id === tab ? ' on' : ''}`, href: `${APP_HASH}${id ? `/${id}` : ''}`, 'aria-current': id === tab ? 'page' : null }, icon(ic), h('span', {}, t(...label)))));
  page.append(main, nav);
  clear(root).append(page);
  window.scrollTo(0, 0);
  const rerender = () => renderClientApp(root, parts, query, ctl);

  if (tab === 'recherche') return searchTab(main, query);
  if (tab === 'commandes') return ordersTab(main);
  if (tab === 'compte') return accountTab(main, rerender);
  return homeTab(main, query, rerender);
}

/* ================================ Accueil ================================ */
async function homeTab(main, query, rerender) {
  const addr = readJson(ADDR_KEY, null);
  // Category tabs (stuck at the top) and filter pills; both filter the list below on the phone.
  let tab = query.tab || 'reco';
  const filters = new Set(readJson(FILT_KEY, []));
  if (query.type) tab = query.type;

  const head = h('header', { class: 'cx-head' },
    h('div', { class: 'cx-head-row' },
      h('span', { class: 'cx-logo' }, 'SIKA'),
      h('button', { class: 'cx-where', type: 'button', onclick: () => pickAddress(rerender) }, icon('pin'),
        h('b', {}, addr ? addr.short || addr.label : t('Brazzaville', 'Brazzaville')), h('i', {}, '›')),
      h('a', { class: 'cx-orders', href: `${APP_HASH}/commandes` }, icon('receipt'), h('small', {}, t('Commandes', 'Orders')))),
    h('form', { class: 'cx-search', role: 'search', onsubmit: (e) => { e.preventDefault(); const q = e.target.q.value.trim(); location.hash = `${APP_HASH}/recherche${q ? `?q=${encodeURIComponent(q)}` : ''}`; } },
      icon('search'), h('input', { name: 'q', type: 'search', placeholder: t('Poulet, brochettes, cocktail…', 'Chicken, skewers, cocktail…'), 'aria-label': t('Rechercher', 'Search'), enterkeyhint: 'search' }),
      h('button', { class: 'cx-search-go', type: 'submit' }, t('Rechercher', 'Search'))));
  const body = h('div', { class: 'cx-body' }, skeletonHome());
  main.append(head, body);

  let data;
  let banners = [];
  let featured = [];
  try {
    [data, banners, featured] = await Promise.all([directory(), ads('app_home'), ads('app_featured')]);
  } catch (err) {
    clear(body).append(h('div', { class: 'ca-empty' }, icon('globe'), h('p', {}, err.message), h('button', { class: 'ca-btn', type: 'button', onclick: rerender }, t('Réessayer', 'Try again'))));
    return;
  }
  const all = data.venues;
  const bySlug = new Map(all.map((v) => [v.slug, v]));

  // ---- Banner card: a sponsored banner when there is one, else Sika's own; then real best sellers.
  const picks = all.flatMap((v) => (v.picks || []).map((p) => ({ ...p, venue: v }))).sort((a, b) => b.sold - a.sold).slice(0, 12);
  const promo = banners[0];
  const bannerCard = h('section', { class: 'cx-promo' },
    promo ? h('button', { class: 'cx-promo-banner has-img', type: 'button', onclick: () => { adClick(promo, 'app_home'); if (promo.venue) openVenue(promo.venue.slug); else if (promo.link) window.open(promo.link, '_blank', 'noopener'); } },
      h('img', { src: promo.image, alt: '' }), h('span', { class: 'ca-sponsored' }, t('Sponsorisé', 'Sponsored')),
      h('span', { class: 'cx-promo-text' }, promo.eyebrow ? h('small', {}, promo.eyebrow) : null, h('b', {}, promo.title)))
      : h('div', { class: 'cx-promo-banner' },
        h('span', { class: 'cx-promo-text' }, h('small', {}, t('Bienvenue sur Sika', 'Welcome to Sika')), h('b', {}, t('Commandez près de chez vous', 'Order near you')),
          h('span', {}, t('Restaurants, lounges et boîtes de nuit de Brazzaville', 'Restaurants, lounges and nightclubs in Brazzaville')))),
    picks.length ? h('div', { class: 'cx-promo-inner' },
      h('div', { class: 'cx-promo-tabs' }, h('b', {}, icon('flame'), t('Les plus commandés', 'Most ordered')), h('small', {}, t('ce mois-ci', 'this month'))),
      h('div', { class: 'cx-picks' }, ...picks.map((p) => h('a', { class: 'cx-pick', href: `#/r/${encodeURIComponent(p.venue.slug)}`, onclick: (e) => { e.preventDefault(); openVenue(p.venue.slug); } },
        h('span', { class: 'cx-pick-img' }, h('img', { src: p.photo, alt: '', loading: 'lazy' }), h('small', {}, p.venue.name)),
        h('b', { class: 'cx-pick-name' }, p.name),
        h('span', { class: 'cx-pick-foot' }, h('span', { class: 'cx-price' }, fmtMoney(p.price)), h('span', { class: 'cx-go' }, icon('plus'))))))) : null);

  // ---- Category tabs and filters.
  const TABS2 = [
    ['reco', ['Recommandé', 'For you'], () => true],
    ['restaurant', ['Restaurants', 'Restaurants'], (v) => v.type === 'restaurant'],
    ['lounge', ['Lounges & bars', 'Lounges & bars'], (v) => ['lounge', 'bar'].includes(v.type)],
    ['nightclub', ['Boîtes de nuit', 'Nightclubs'], (v) => v.type === 'nightclub'],
    ...data.tags.map((x) => [x.id, [x.fr, x.en], (v) => v.tags.includes(x.id)]),
  ];
  const FILTERS = [
    ['near', ['À proximité', 'Nearby'], null],
    ['delivery', ['Livraison', 'Delivery'], (v) => !!(v.delivery && !v.delivery.out)],
    ['takeaway', ['À emporter', 'Takeaway'], (v) => v.takeaway],
    ['open', ['Ouvert maintenant', 'Open now'], (v) => v.open],
    ['rated', ['Mieux notés', 'Top rated'], null],
  ];
  const tabsEl = h('nav', { class: 'cx-tabs', 'aria-label': t('Catégories', 'Categories') });
  const filtEl = h('div', { class: 'cx-filters' });
  const listEl = h('div', { class: 'cx-list' });
  const sticky = h('div', { class: 'cx-sticky' }, tabsEl, filtEl);

  const draw = () => {
    clear(tabsEl).append(...TABS2.map(([id, label]) => h('button', { class: `cx-tab${tab === id ? ' on' : ''}`, type: 'button', onclick: () => { tab = id; draw(); } }, t(...label))));
    clear(filtEl).append(...FILTERS.map(([id, label]) => h('button', {
      class: `cx-filter${filters.has(id) ? ' on' : ''}`, type: 'button',
      onclick: () => {
        if (id === 'near' && !addr) { pickAddress(rerender); return; }
        if (filters.has(id)) filters.delete(id); else filters.add(id);
        writeJson(FILT_KEY, [...filters]); draw();
      },
    }, t(...label), id === 'near' ? icon('down') : null)),
    h('button', { class: 'cx-filter cx-filter-ico', type: 'button', 'aria-label': t('Effacer les filtres', 'Clear filters'), onclick: () => { filters.clear(); writeJson(FILT_KEY, []); tab = 'reco'; draw(); } }, icon('filter')));
    const ofTab = (TABS2.find((x) => x[0] === tab) || TABS2[0])[2];
    let list = all.filter(ofTab).filter((v) => FILTERS.every(([id, , fn]) => !fn || !filters.has(id) || fn(v)));
    if (filters.has('near')) list = [...list].sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9));
    if (filters.has('rated')) list = [...list].sort((a, b) => b.rating.average - a.rating.average || b.rating.count - a.rating.count);
    const sponsoredSlugs = new Set(featured.map((ad) => ad.venue?.slug).filter((s) => bySlug.has(s)));
    clear(listEl).append(...(list.length ? list.map((v) => venueRow(v, { sponsored: sponsoredSlugs.has(v.slug), ad: featured.find((ad) => ad.venue?.slug === v.slug) }))
      : [h('div', { class: 'ca-empty-card' }, h('b', {}, t('Aucun lieu pour ces choix', 'No place for these choices')),
        h('small', {}, all.length ? t('Retirez un filtre ou choisissez une autre catégorie.', 'Remove a filter or pick another category.') : t('Les établissements apparaissent ici dès qu’ils ouvrent leur commande en ligne.', 'Venues show here as soon as they open online ordering.')))]));
  };
  draw();

  const nights = data.nights?.length ? h('section', { class: 'cx-sec' }, h('h2', { class: 'cx-sec-title' }, t('Soirées à venir', 'Upcoming nights')),
    h('div', { class: 'ca-group' }, ...data.nights.slice(0, 6).map(nightRow))) : null;
  clear(body).append(bannerCard, sticky, listEl, nights);
}

/** A venue in the dense list: square photo on the left; name, best seller, proof, distance, price and a button on the right. */
function venueRow(v, { sponsored = false, ad = null } = {}) {
  const top = v.top;
  const d = v.delivery;
  const photo = top?.photo || v.cover;
  const proof = [
    v.rating.count ? h('span', { class: 'cx-star' }, '★ ', h('b', {}, String(v.rating.average).replace('.', state.lang === 'en' ? '.' : ',')), ` · ${t(`${v.rating.count} avis`, `${v.rating.count} review${v.rating.count > 1 ? 's' : ''}`)}`) : null,
    v.orders30 >= 5 ? h('span', {}, t(`${v.orders30} commandes ce mois`, `${v.orders30} orders this month`)) : null,
  ].filter(Boolean);
  const where = [v.km != null ? fmtKm(v.km) : null, v.area || null].filter(Boolean);
  const deliv = d && !d.out ? `${t('Livraison', 'Delivery')} ${d.fee ? fmtMoney(d.fee) : t('offerte', 'free')}${d.minutes ? ` · ${d.minutes}–${d.minutes + 10} min` : ''}` : v.takeaway ? t('À emporter', 'Takeaway') : null;
  return h('a', {
    class: `cx-row${v.open ? '' : ' closed'}`, href: `#/r/${encodeURIComponent(v.slug)}`,
    onclick: (e) => { e.preventDefault(); if (ad) adClick(ad, 'app_featured'); openVenue(v.slug); },
    style: v.accent ? { '--row-accent': v.accent } : null,
  },
  h('span', { class: 'cx-row-img' },
    photo ? h('img', { src: photo, alt: '', loading: 'lazy' }) : h('span', { class: 'ca-cover-blank' }, (v.name || '?').replace(/^(le|la|les|l')\s*/i, '').slice(0, 1).toUpperCase()),
    sponsored ? h('span', { class: 'cx-badge' }, t('Sponsorisé', 'Sponsored')) : !v.open ? h('span', { class: 'cx-badge dark' }, openText(v)) : null,
    heart(v.slug)),
  h('span', { class: 'cx-row-text' },
    h('span', { class: 'cx-row-title' }, h('b', { class: 'cx-venue' }, v.name), top ? h('span', { class: 'cx-bar' }, '|') : null, top ? h('b', {}, top.name) : null),
    proof.length ? h('span', { class: 'cx-line' }, ...proof.flatMap((x, i) => (i ? [h('i', {}, '·'), x] : [x]))) : null,
    h('span', { class: 'cx-line' }, ...where.flatMap((x, i) => (i ? [h('i', {}, '·'), x] : [x])), v.open ? h('span', { class: 'cx-open' }, openText(v)) : null),
    deliv ? h('span', { class: 'cx-line' }, deliv) : null,
    h('span', { class: 'cx-row-foot' },
      top ? h('span', { class: 'cx-price' }, fmtMoney(top.price)) : h('span'),
      h('span', { class: 'cx-cta' }, t('Commander', 'Order')))));
}

function section(title, aside, content) {
  return h('section', { class: 'ca-sec' }, h('div', { class: 'ca-sec-head' }, h('h2', {}, title), aside), content);
}

function nightRow(n) {
  const d = new Date(`${n.date}T12:00:00`);
  const day = d.toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { weekday: 'short' }).replace('.', '');
  return h('a', { class: 'ca-row ca-night', href: `#/r/${encodeURIComponent(n.venue.slug)}`, onclick: (e) => { e.preventDefault(); openVenue(n.venue.slug); } },
    h('span', { class: 'ca-date' }, h('small', {}, day), h('b', {}, String(d.getDate()))),
    h('span', { class: 'ca-row-text' }, h('b', {}, n.name), h('small', {}, n.venue.name)),
    h('span', { class: 'ca-pill' }, n.price ? fmtMoney(n.price) : t('Entrée libre', 'Free entry')));
}

function openText(v) {
  if (v.open) return v.closesAt ? t(`Ouvert jusqu’à ${hhmm(v.closesAt)}`, `Open until ${v.closesAt}`) : t('Ouvert', 'Open');
  const o = v.opensAt;
  if (!o) return t('Fermé', 'Closed');
  const todayIdx = (new Date().getDay() + 6) % 7;
  const day = o.today ? '' : o.day === (todayIdx + 1) % 7 ? t(' demain', ' tomorrow') : ` ${t(...DAYS[o.day])}`;
  return t(`Ouvre${day} à ${hhmm(o.time)}`, `Opens${day} at ${o.time}`);
}

/** A venue: cover, logo, name, kind, rating, delivery fee and time, open or closed, a heart. */
export function venueCard(v, { wide = false, sponsored = false, onOpen = null } = {}) {
  const d = v.delivery;
  const facts = [
    v.rating.count ? h('span', { class: 'ca-star' }, '★ ', h('b', {}, String(v.rating.average).replace('.', state.lang === 'en' ? '.' : ',')), ` (${v.rating.count})`) : null,
    v.km != null ? fmtKm(v.km) : null,
    d && !d.out ? `${d.from ? t('dès ', 'from ') : ''}${d.fee ? fmtMoney(d.fee) : t('livraison offerte', 'free delivery')}` : null,
    d && !d.out && d.minutes ? `${d.minutes}–${d.minutes + 10} min` : null,
  ].filter(Boolean);
  return h('a', {
    class: `ca-card${wide ? ' wide' : ''}${v.open ? '' : ' closed'}`, href: `#/r/${encodeURIComponent(v.slug)}`,
    onclick: (e) => { e.preventDefault(); onOpen?.(); openVenue(v.slug); },
    style: v.accent ? { '--card-accent': v.accent } : null,
  },
  h('div', { class: 'ca-cover' },
    v.cover ? h('img', { src: v.cover, alt: '', loading: 'lazy' }) : h('div', { class: 'ca-cover-blank' }, (v.name || '?').replace(/^(le|la|les|l')\s*/i, '').slice(0, 1).toUpperCase()),
    sponsored ? h('span', { class: 'ca-sponsored' }, t('Sponsorisé', 'Sponsored')) : null,
    v.open ? null : h('span', { class: 'ca-closed' }, openText(v)),
    heart(v.slug)),
  h('div', { class: 'ca-card-text' },
    h('div', { class: 'ca-card-title' }, v.logo ? h('img', { class: 'ca-logo', src: v.logo, alt: '', loading: 'lazy' }) : null, h('b', {}, v.name), v.open ? h('i', { class: 'ca-open-dot', title: openText(v) }) : null),
    h('div', { class: 'ca-card-meta' }, [TYPE_LABEL[v.type] ? t(...TYPE_LABEL[v.type]) : null, v.area].filter(Boolean).join(' · ')),
    facts.length ? h('div', { class: 'ca-card-meta' }, ...facts.flatMap((f, i) => (i ? [h('span', { class: 'ca-sep' }, '·'), f] : [f]))) : null));
}

function skeletonHome() {
  const card = () => h('div', { class: 'ca-skel-card' }, h('i', { class: 'sk sk-img' }), h('i', { class: 'sk w70' }), h('i', { class: 'sk w50' }));
  return h('div', { class: 'ca-skel', role: 'status', 'aria-label': t('Chargement…', 'Loading…') },
    h('div', { class: 'ca-skel-chips' }, h('i', { class: 'sk' }), h('i', { class: 'sk' }), h('i', { class: 'sk' })),
    h('i', { class: 'sk sk-title' }),
    h('div', { class: 'ca-skel-rail' }, card(), card()));
}

function pickAddress(done) {
  const cur = readJson(ADDR_KEY, null);
  openAddressSheet({
    start: cur,
    decorate: (el) => el.classList.add('ca-sheet-theme'),
    onConfirm: (a) => {
      const short = (a.label || '').split(',')[0].trim();
      writeJson(ADDR_KEY, { lat: a.lat, lng: a.lng, label: a.label || '', landmark: a.landmark || '', short });
      cache = null;
      done();
    },
  });
}

/* ================================ Recherche ================================ */
function searchTab(main, query) {
  const input = h('input', { type: 'search', placeholder: t('Restaurant, plat, boisson…', 'Restaurant, dish, drink…'), 'aria-label': t('Rechercher', 'Search'), value: query.q || '', enterkeyhint: 'search' });
  const out = h('div', { class: 'ca-body' });
  main.append(h('header', { class: 'ca-head ca-head-search' }, h('h1', {}, t('Recherche', 'Search')), h('label', { class: 'ca-search ca-search-input' }, icon('search'), input)), out);
  let timer = null;
  const run = async () => {
    const q = input.value.trim();
    if (q.length < 2) {
      clear(out).append(section(t('Idées', 'Ideas'), null, h('div', { class: 'ca-chips ca-chips-wrap' }, ...[t('Poulet', 'Chicken'), t('Poisson braisé', 'Grilled fish'), 'Cocktail', t('Brochettes', 'Skewers'), 'Pizza', t('Jus', 'Juice')]
        .map((w) => h('button', { class: 'ca-chip', type: 'button', onclick: () => { input.value = w; run(); } }, w)))));
      return;
    }
    try {
      const data = await directory({ q });
      if (input.value.trim() !== q) return;
      clear(out).append(
        data.venues.length ? section(t('Établissements', 'Places'), h('span', { class: 'ca-count' }, String(data.venues.length)), h('div', { class: 'ca-list' }, ...data.venues.map((v) => venueCard(v, { wide: true })))) : null,
        data.dishes.length ? section(t('Plats', 'Dishes'), h('span', { class: 'ca-count' }, String(data.dishes.length)), h('div', { class: 'ca-group' }, ...data.dishes.map((d) => h('a', {
          class: 'ca-row ca-dish', href: `#/r/${encodeURIComponent(d.venue.slug)}`, onclick: (e) => { e.preventDefault(); openVenue(d.venue.slug); },
        }, d.photo ? h('img', { src: d.photo, alt: '', loading: 'lazy' }) : h('span', { class: 'ca-dish-blank' }, icon('kitchen')),
        h('span', { class: 'ca-row-text' }, h('b', {}, d.name), h('small', {}, d.venue.name)),
        h('b', { class: 'ca-row-price' }, fmtMoney(d.price)))))) : null,
        !data.venues.length && !data.dishes.length ? h('div', { class: 'ca-empty-card' }, h('b', {}, t('Aucun résultat', 'No results')), h('small', {}, t('Essayez un autre mot.', 'Try another word.'))) : null);
    } catch (err) { clear(out).append(h('p', { class: 'ca-muted ca-pad' }, err.message)); }
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 300); });
  run();
  setTimeout(() => input.focus(), 50);
}

/* ================================ Commandes ================================ */
async function ordersTab(main) {
  const out = h('div', { class: 'ca-body' });
  main.append(h('header', { class: 'ca-head' }, h('h1', {}, t('Mes commandes', 'My orders'))), out);
  const list = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    const m = /^sika-orders:([^:]+):(.+)$/.exec(k || '');
    if (!m) continue;
    for (const o of readJson(k, [])) list.push({ ...o, mod: m[1], cid: m[2] });
  }
  list.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  if (!list.length) {
    out.append(h('div', { class: 'ca-empty' }, icon('receipt'), h('p', {}, t('Vos commandes apparaîtront ici.', 'Your orders will show here.')), h('a', { class: 'ca-btn', href: APP_HASH }, t('Trouver un lieu', 'Find a place'))));
    return;
  }
  let data = { venues: [] };
  try { data = await directory(); } catch { /* names only */ }
  const venue = (cid) => data.venues.find((v) => v.companyId === cid);
  const rows = list.slice(0, 30).map((o) => {
    const v = venue(o.cid);
    const status = h('span', { class: 'ca-pill' }, '…');
    fetch(`/api/public/${encodeURIComponent(o.mod)}/${encodeURIComponent(o.cid)}/track/${encodeURIComponent(o.key)}`).then((r) => (r.ok ? r.json() : null)).then((x) => {
      status.textContent = x ? ({ received: t('Reçue', 'Received'), preparing: t('En cuisine', 'Cooking'), ready: t('Prête', 'Ready'), on_the_way: t('En route', 'On the way'), delivered: t('Livrée', 'Delivered'), served: t('Servie', 'Served'), cancelled: t('Annulée', 'Cancelled') }[x.status] || x.status) : t('Terminée', 'Done');
      status.className = `ca-pill s-${x?.status || 'served'}`;
    }).catch(() => { status.textContent = ''; });
    // An order opens its tracking on the venue's page (venues listed in the app).
    const go = () => { if (!v) return; sessionStorage.setItem(FROM_APP, '1'); location.hash = `#/r/${encodeURIComponent(v.slug)}/suivi/${encodeURIComponent(o.key)}`; };
    return h('button', { class: 'ca-row', type: 'button', onclick: go },
      v?.logo ? h('img', { class: 'ca-row-logo', src: v.logo, alt: '' }) : h('span', { class: 'ca-row-logo' }, icon('receipt')),
      h('span', { class: 'ca-row-text' }, h('b', {}, v?.name || `${t('Commande', 'Order')} ${o.number}`), h('small', {}, `${o.number} · ${new Date(o.at).toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'short' })}${o.total ? ` · ${fmtMoney(o.total)}` : ''}`)),
      status);
  });
  out.append(section(t('Envoyées depuis ce téléphone', 'Sent from this phone'), null, h('div', { class: 'ca-group' }, ...rows)));
}

/* ================================ Compte ================================ */
async function accountTab(main, rerender) {
  const addr = readJson(ADDR_KEY, null);
  const profile = readJson(PROFILE_KEY, { name: '', phone: '' });
  const keep = (k) => (e) => { profile[k] = e.target.value; writeJson(PROFILE_KEY, profile); };
  const favBox = h('div', { class: 'ca-group' }, h('div', { class: 'ca-row ca-muted' }, t('Chargement…', 'Loading…')));
  main.append(h('header', { class: 'ca-head' }, h('h1', {}, t('Mon compte', 'My account'))), h('div', { class: 'ca-body' },
    section(t('Mon adresse', 'My address'), null, h('div', { class: 'ca-group' }, h('button', { class: 'ca-row', type: 'button', onclick: () => pickAddress(rerender) }, h('span', { class: 'ca-row-logo' }, icon('pin')),
      h('span', { class: 'ca-row-text' }, h('b', {}, addr ? addr.short || addr.label : t('Choisir mon adresse', 'Choose my address')), addr?.landmark ? h('small', {}, addr.landmark) : null), h('i', { class: 'ca-chev' }, '›')))),
    section(t('Mes coordonnées', 'My details'), null, h('div', { class: 'ca-group' },
      h('label', { class: 'ca-row' }, h('span', { class: 'ca-row-label' }, t('Prénom', 'First name')), h('input', { value: profile.name, maxlength: 60, autocomplete: 'given-name', placeholder: t('Facultatif', 'Optional'), oninput: keep('name') })),
      h('label', { class: 'ca-row' }, h('span', { class: 'ca-row-label' }, t('Téléphone', 'Phone')), h('input', { type: 'tel', value: profile.phone, maxlength: 20, autocomplete: 'tel', placeholder: 'Ex. 06 444 22 11', oninput: keep('phone') })))),
    section(t('Mes favoris', 'My favourites'), null, favBox),
    section(t('Langue', 'Language'), null, h('div', { class: 'ca-group ca-group-pad' }, langSwitch((code) => { setLang(code); rerender(); }))),
    h('p', { class: 'ca-muted ca-pad' }, t('Pas besoin de compte : vos informations et vos favoris restent sur ce téléphone.', 'No account needed: your details and favourites stay on this phone.'))));
  let data = { venues: [] };
  try { data = await directory(); } catch { /* nothing to list */ }
  const mine = data.venues.filter((v) => favs().has(v.slug));
  clear(favBox).append(...(mine.length ? mine.map((v) => h('a', { class: 'ca-row', href: `#/r/${encodeURIComponent(v.slug)}`, onclick: (e) => { e.preventDefault(); openVenue(v.slug); } },
    v.logo ? h('img', { class: 'ca-row-logo', src: v.logo, alt: '' }) : h('span', { class: 'ca-row-logo' }, (v.name || '?').slice(0, 1)),
    h('span', { class: 'ca-row-text' }, h('b', {}, v.name), h('small', {}, v.area || '')), h('i', { class: 'ca-chev' }, '›')))
    : [h('div', { class: 'ca-row ca-muted' }, t('Touchez le cœur d’un lieu pour le retrouver ici.', 'Tap a place’s heart to find it here.'))]));
}
