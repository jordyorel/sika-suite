// Guest journey, without an account. Two ways in:
//   #/table/<module>/<companyId>/<tableKey>[/<screen>[/<key>]]  a table's page (eat in, once scanned)
//   #/r/<slug>[/<screen>[/<key>]]                             public page at a fixed address
//                                                             (/r/<slug>): takeaway and delivery
// Screens: (home) venue page + menu · /panier cart and payment · /suivi/<key> live follow-up ·
// /commandes orders sent from this phone · /avis guest reviews.
// The journey is closed: no link ever leads to the SIKA SUITE home page, sign-in or the Sika app.
import { cutLabel } from '../discount.js';
import { state, t, fmtMoney, fmtTime, setLang, pickMsg } from '../core.js';
import { leave, h, icon, clear, keepImages, loading, langSwitch, toast } from '../ui.js';
import { backLayer } from '../back.js';
import { applyTheme } from '../theme.js';
import { quoteDelivery, fmtKm, newMap, PIN_SVG, routeButton } from '../map.js';
import { rideMap, tripLine, tripNow } from './ride.js';
import { canFollow, followOrder, leaveOrder } from '../push.js';
import { openAddressSheet, recentAddresses } from '../address-sheet.js';

const FALLBACK_POLL_MS = 15_000; // only used when the live stream is unavailable
const MENU_TTL = 30_000; // older than this, the menu is checked again while it stays on screen
const HERE_EVERY = 60_000; // a guest at a table: the venue is told that the page is still open
let openedVenue = ''; // the venue whose page was opened last
let hereAt = 0;
let hereFor = '';
const MENU_POLL = 20_000; // while the menu or the cart stays on screen: an item sold out is marked by itself
const MENU_MAX = 15 * 60_000; // older than this, it is loaded again before anything is shown
let menuCache = null; // { key, at, data }
let reviewsCache = null; // latest reviews of the venue being shown
const venueCache = new Map(); // slug → { module, companyId }
const modeTouched = new Set(); // venues where the guest picked a way to order since the page opened

const enc = encodeURIComponent;
const readJson = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const writeJson = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or disabled */ } };

/** Random key that identifies one submission (works on plain http, unlike crypto.randomUUID). */
function randomKey() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Progress shown to the guest, by way of ordering.
const STEPS = {
  table: [['Reçue', 'Received'], ['En cuisine', 'Cooking'], ['Prête', 'Ready'], ['Servie', 'Served']],
  takeaway: [['Reçue', 'Received'], ['En cuisine', 'Cooking'], ['Prête', 'Ready'], ['Retirée', 'Picked up']],
  delivery: [['Reçue', 'Received'], ['En cuisine', 'Cooking'], ['Prête', 'Ready'], ['En route', 'On the way'], ['Livrée', 'Delivered']],
};
const stepIndex = (o) => {
  const mode = o.mode || 'table';
  if (mode === 'delivery') return { received: 0, preparing: 1, ready: 2, on_the_way: 3, delivered: 4, served: 4 }[o.status] ?? 0;
  return { received: 0, preparing: 1, ready: 2, served: 3 }[o.status] ?? 0;
};
const ITEM_STATUS = {
  new: ['Reçu', 'Received'], preparing: ['En préparation', 'Preparing'], ready: ['Prêt', 'Ready'],
  served: ['Servi', 'Served'], cancelled: ['Annulé', 'Cancelled'],
};
const STATUS_TEXT = {
  table: {
    received: [['Commande reçue', 'Order received'], ['Elle vient d’arriver en cuisine.', 'It has just reached the kitchen.']],
    preparing: [['En préparation', 'Being prepared'], ['Le chef s’occupe de votre commande.', 'The chef is on your order.']],
    ready: [['C’est prêt !', 'It’s ready!'], ['Le personnel arrive à votre table.', 'Staff are on their way to your table.']],
    served: [['Bon appétit !', 'Enjoy your meal!'], ['Merci d’avoir commandé depuis votre table.', 'Thank you for ordering from your table.']],
  },
  takeaway: {
    received: [['Commande reçue', 'Order received'], ['Elle vient d’arriver en cuisine.', 'It has just reached the kitchen.']],
    preparing: [['En préparation', 'Being prepared'], ['Nous vous prévenons ici dès que c’est prêt.', 'We will tell you here as soon as it is ready.']],
    ready: [['Prête à retirer', 'Ready for pickup'], ['Présentez-vous au comptoir avec votre numéro de commande.', 'Come to the counter with your order number.']],
    served: [['Commande retirée', 'Picked up'], ['Bon appétit, et à bientôt !', 'Enjoy, and see you soon!']],
  },
  delivery: {
    received: [['Commande reçue', 'Order received'], ['Elle vient d’arriver en cuisine.', 'It has just reached the kitchen.']],
    preparing: [['En préparation', 'Being prepared'], ['Le chef prépare votre commande.', 'The chef is preparing your order.']],
    ready: [['C’est prêt !', 'It’s ready!'], ['Votre commande attend son livreur.', 'Your order is waiting for its rider.']],
    on_the_way: [['En route', 'On the way'], ['Votre livreur arrive. Gardez votre téléphone à portée de main.', 'Your rider is coming. Keep your phone close.']],
    delivered: [['Livrée !', 'Delivered!'], ['Bon appétit, et merci pour votre commande.', 'Enjoy, and thank you for your order.']],
    served: [['Livrée !', 'Delivered!'], ['Bon appétit, et merci pour votre commande.', 'Enjoy, and thank you for your order.']],
  },
};
/**
 * The guest's tracking says where the order is made: drinks at the bar, dishes in the kitchen
 * (the server sends `prep`: 'kitchen', 'bar' or 'both'; a nightclub has only the bar). The texts
 * above are written for the kitchen; for drinks or a mix they are reworded here.
 */
const PREP_WORDS = {
  bar: [
    [/^En cuisine$/, 'Au bar'], [/^Cooking$/, 'At the bar'],
    [/Le chef (s’occupe de|prépare) votre commande\./, 'Le barman prépare vos boissons.'], [/The chef is (on|preparing) your order\./, 'The bartender is making your drinks.'],
    [/Bon appétit !/, 'Santé !'], [/Enjoy your meal!/, 'Cheers!'],
    [/en cuisine/g, 'au bar'], [/La cuisine/g, 'Le bar'], [/la cuisine/g, 'le bar'], [/The kitchen/g, 'The bar'], [/the kitchen/g, 'the bar'],
  ],
  both: [
    [/^En cuisine$/, 'En préparation'], [/^Cooking$/, 'Being prepared'],
    [/Le chef (s’occupe de|prépare) votre commande\./, 'La cuisine et le bar préparent votre commande.'], [/The chef is (on|preparing) your order\./, 'The kitchen and the bar are preparing your order.'],
    [/arriver en cuisine\./, 'arriver en cuisine et au bar.'], [/reached the kitchen\./, 'reached the kitchen and the bar.'],
    [/partie en cuisine|part en cuisine/g, (m) => m.replace('en cuisine', 'en préparation')], [/La cuisine (ne|vient)/g, 'L’équipe $1'], [/la cuisine commence/g, 'la préparation commence'],
    [/The kitchen (has|just)/g, 'The team $1'], [/the kitchen starts/g, 'preparation starts'], [/goes to the kitchen|gone to the kitchen/g, (m) => m.replace('the kitchen', 'preparation')],
  ],
};
const forPrep = (o, text) => (PREP_WORDS[o?.prep] || []).reduce((s, [re, to]) => s.replace(re, to), text);
const DAYS = [['lundi', 'Monday'], ['mardi', 'Tuesday'], ['mercredi', 'Wednesday'], ['jeudi', 'Thursday'], ['vendredi', 'Friday'], ['samedi', 'Saturday'], ['dimanche', 'Sunday']];
const DRINKS = ['drink', 'cocktail', 'beer', 'wine', 'spirit', 'soft', 'bottle'];
const isDrink = (kind) => DRINKS.includes(kind);
/** Stands in for a missing photo: a bottle, a glass, or a chef's hat for a dish. */
const kindIcon = (kind) => (['bottle', 'wine', 'beer', 'spirit'].includes(kind) ? 'bottle' : isDrink(kind) ? 'cocktail' : 'kitchen');
const hhmm = (s) => (state.lang === 'en' ? s : s.replace(':', 'h'));
/** "Table 4", "Carré VIP 2": a name that already says what it is stays as it is; "4" becomes "Table 4". */
/** A few drawn streets: the background of an address before (or without) the real map. */
function streets() {
  const box = h('span', { class: 'gx-streets' });
  box.innerHTML = '<svg viewBox="0 0 360 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path class="park" d="M238 0h72l-14 46-66-9zM0 96l58 13-9 41H0z"/><path class="water" d="M360 92c-34 8-52 26-58 58h58z"/><path class="road" d="M-10 62 370 24M-10 128 250 160M82-10l-30 170M196-10l-34 170M318-10l-40 170"/><path class="lane" d="M20-10 4 70M138-10l-20 110M258-10l-30 160M-10 92l300 34M60 30l130 14"/></svg>';
  return box;
}
function pinMark() {
  const el = h('span', { class: 'gx-place-pin' });
  el.innerHTML = PIN_SVG;
  return el;
}
/** Section title in small grey capitals, placed above a card. */
const sec = (text) => h('h3', { class: 'gx-sec' }, text);
/** Logo of a way to pay: the operators' own (public/img/pay), and a drawing of cash for the till. */
const PAY_LOGO = { mtn: ['/img/pay/mtn.jpg', 'MTN'], airtel: ['/img/pay/airtel.svg', 'Airtel'], counter: ['/img/pay/cash.svg', ''] };
const payLogo = (k) => h('span', { class: `gx-pay-logo ${k}` }, h('img', { src: (PAY_LOGO[k] || PAY_LOGO.counter)[0], alt: (PAY_LOGO[k] || PAY_LOGO.counter)[1] }));
const PLACE_WORD = /^(table|carr[ée]|box|vip|salon|loge|bar|comptoir|terrasse|mange|banquette|piste|mezzanine)/i;
export const tableLabel = (name) => {
  const n = String(name || '').trim();
  if (!n) return `${t('Table', 'Table')} —`;
  return PLACE_WORD.test(n) ? n : `${t('Table', 'Table')} ${n}`;
};

// Live preview from the "Apparence" settings page (same origin only): the page re-themes itself.
let previewTheme = null;
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.data?.type !== 'sika-theme') return;
  previewTheme = e.data.theme || null;
  document.querySelectorAll('.qr-page, .qr-sheet-overlay').forEach((el) => applyTheme(el, previewTheme));
});
// Tells the settings page it can send the theme (one sent before this would be lost on a slow network).
if (window.parent !== window) window.parent.postMessage({ type: 'sika-preview-ready' }, location.origin);
// In the venue's own preview, its team sees the page before the Sika team approves it.
const own = () => (window.parent !== window && state.token ? { Authorization: `Bearer ${state.token}` } : {});
const currentTheme = (menu) => previewTheme || menu.company.theme || { primary: menu.company.accentColor };

// ---- on site or from home ----------------------------------------------------------------
// The printed QR opens /t/… (the older ones /#/qr/…): the phone then asks the server for a pass, kept for a few hours. The
// same table's link without a pass (copied, sent, opened the next day) is an order from elsewhere.
const visitKey = (cid) => `sika-visit:${cid}`;
const SCAN = 'sika-scan';
let scanned = null;
const setScan = (v) => { scanned = v; try { if (v) sessionStorage.setItem(SCAN, v); else sessionStorage.removeItem(SCAN); } catch { /* private mode */ } };
const getScan = () => { try { return scanned || sessionStorage.getItem(SCAN); } catch { return scanned; } };
/** The app was opened from a table's printed QR: "<module>/<companyId>/<tableKey>". */
export function tableScanned(path) { setScan(path.split('/').slice(0, 3).join('/')); }
const memoryVisit = {}; // when the browser keeps nothing
const visitOf = (cid) => memoryVisit[cid] || readJson(visitKey(cid), null) || {};
function keepVisit(cid, v) { memoryVisit[cid] = v; writeJson(visitKey(cid), v); }
// A random number for this phone's browser (nothing personal): one phone counts at one table only.
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');
const PAGE_ID = randomId();
let phone = '';
function phoneId() {
  if (!phone) { phone = readJson('sika-phone', '') || randomId(); writeJson('sika-phone', phone); }
  return phone;
}
/**
 * The address carries a token good for a few minutes: the camera's own viewer hands only the address
 * over to Safari or Chrome, where the guest is then still at the table. Without it, a plain link.
 */
function writeLink(link) {
  const [path, q = ''] = location.hash.split('?');
  const params = new URLSearchParams(q);
  if (link) params.set('s', link); else params.delete('s');
  const next = `${path}${params.size ? `?${params}` : ''}`;
  if (next !== location.hash) history.replaceState(history.state, '', next);
}
function visitPass(cid, tableId) {
  const v = memoryVisit[cid] || readJson(visitKey(cid), null);
  return v?.table === tableId && Date.parse(v.until) > Date.now() ? v.pass : null;
}
function forgetVisit(cid) { delete memoryVisit[cid]; try { localStorage.removeItem(visitKey(cid)); } catch { /* nothing kept */ } }

/** Page of a table: at the table (scanned), or its link opened from elsewhere. */
export async function renderPublicQr(root, parts, query, ctl) {
  const [mod, cid, tableId, screen = '', arg = ''] = parts;
  if (!mod || !cid || !tableId) return fatal(root, t('Lien invalide. Scannez à nouveau le QR code de votre table.', 'Invalid link. Please scan your table’s QR code again.'));
  const scan = getScan() === `${mod}/${cid}/${tableId}`;
  const link = !scan && !visitPass(cid, tableId) ? query.s : '';
  if (scan || link) {
    clear(root).append(h('div', { class: 'qr-page' }, loading()));
    try {
      const res = await fetch(`/api/public/${enc(mod)}/${enc(cid)}/visit?table=${enc(tableId)}${link ? `&link=${enc(link)}` : ''}`, { cache: 'no-store' });
      const body = await res.json();
      if (body?.error?.code === 'demo_ended') return demoEnded(root);
      if (res.ok) {
        keepVisit(cid, { table: tableId, ...body });
        menuCache = null;
        setScan(null);
      } else if (!link || res.status !== 403) throw new Error(pickMsg(body?.error?.message) || t('Erreur', 'Error')); // an old link: from elsewhere
    } catch (err) {
      return fatal(root, err.message === 'Failed to fetch' || err.name === 'TypeError' ? t('Connexion impossible. Vérifiez votre réseau puis réessayez.', 'Cannot connect. Check your network and try again.') : err.message);
    }
  }
  const pass = visitPass(cid, tableId);
  if (!pass) writeLink('');
  return renderGuest(root, { mod, cid, tableId: pass ? tableId : null, pass, tableLink: !pass, home: `#/table/${enc(mod)}/${enc(cid)}/${enc(tableId)}`, screen, arg }, query, ctl);
}

/** Public page at a fixed address: takeaway and delivery. */
export async function renderPublicVenue(root, parts, query, ctl) {
  const [slug = '', screen = '', arg = ''] = parts;
  root.dataset.view = 'public';
  let v = venueCache.get(slug);
  if (!v) {
    clear(root).append(h('div', { class: 'qr-page' }, loading()));
    try {
      const res = await fetch(`/api/public/venue/${enc(slug)}`, { headers: own() });
      const body = await res.json();
      if (!res.ok) throw new Error(pickMsg(body?.error?.message) || t('Erreur', 'Error'));
      v = body;
      venueCache.set(slug, v);
    } catch (err) {
      return fatal(root, err.message === 'Failed to fetch' ? t('Connexion impossible. Vérifiez votre réseau puis réessayez.', 'Cannot connect. Check your network and try again.') : err.message, true);
    }
  }
  return renderGuest(root, { mod: v.module, cid: v.companyId, tableId: null, home: `#/r/${enc(slug)}`, screen, arg }, query, ctl);
}

// Each history entry of the guest's journey knows its rank and the screen before it (back arrow).
let step = -1;
let lastScreen = '';
function markStep(screen) {
  if (history.state?.step == null) history.replaceState({ ...history.state, step: step + 1, from: lastScreen }, '');
  // Safari keeps no state for a page shown in a frame (the preview of the "Apparence" page): it stays null.
  step = history.state?.step ?? step + 1;
  lastScreen = screen;
}

async function renderGuest(root, route, query, ctl) {
  const { mod, cid, tableId, home, screen, arg, pass, tableLink } = route;
  const online = !tableId;
  // MISE DE CÔTÉ : l'appli Sika pour les clients n'est pas en service (client-app.js).
  // const fromApp = online && sessionStorage.getItem('sika-from-app') === '1';
  root.dataset.view = 'public';
  markStep(screen || '');

  const go = (sub = '') => { location.hash = sub ? `${home}/${sub}` : home; };
  // The arrow returns to the screen the guest came from; to the menu when there is none, or once the
  // order has left the cart.
  const goBack = () => (history.state?.step > 0 && history.state.from !== 'panier' ? history.back() : go());
  // Same screen drawn again (order type, language): the guest stays where they were on the page.
  const rerender = () => {
    const y = window.scrollY;
    const done = keepImages(root, () => renderGuest(root, route, query, ctl));
    window.scrollTo(0, y);
    return done;
  };
  const changeLang = (code) => { setLang(code); rerender(); };
  const api = `/api/public/${enc(mod)}/${enc(cid)}`;

  const cacheKey = `${mod}/${cid}/${tableId || 'online'}`;
  const readMenu = async () => {
    const res = await fetch(`${api}/menu${tableId ? `?table=${enc(tableId)}` : ''}`, { headers: { ...own(), ...(pass ? { 'X-Sika-Visit': pass } : {}) } });
    return { ok: res.ok, body: await res.json() };
  };
  const age = menuCache?.key === cacheKey ? Date.now() - menuCache.at : Infinity;
  if (age > MENU_MAX) {
    clear(root).append(h('div', { class: 'qr-page' }, loading()));
    try {
      const { ok, body } = await readMenu();
      if (body?.error?.code === 'demo_ended') return demoEnded(root);
      if (!ok) throw new Error(pickMsg(body?.error?.message) || t('Erreur', 'Error'));
      menuCache = { key: cacheKey, at: Date.now(), data: body };
    } catch (err) {
      return fatal(root, err.message === 'Failed to fetch' ? t('Connexion impossible. Vérifiez votre réseau puis réessayez.', 'Cannot connect. Check your network and try again.') : err.message, online);
    }
  }
  const menu = menuCache.data;
  // The server no longer accepts the pass (too old): same page, as from elsewhere.
  if (tableId && !menu.onSite) { forgetVisit(cid); return renderGuest(root, { ...route, tableId: null, pass: null, tableLink: true }, query, ctl); }
  const info = menu.online || {};
  // Ways to order, always all shown: public page = delivery (first) or "I pick it up";
  // at a table = eat in (first) or takeaway (packed and handed over): the guest is in the venue.
  // (a nightclub only serves on site: nothing to choose).
  const DRINKS = new Set(['drink', 'cocktail', 'beer', 'wine', 'spirit', 'soft', 'bottle']);
  const drinksOnly = ['bar', 'nightclub'].includes(menu.company.profile?.type); // no kitchen: never “your meal”
  const onSiteOnly = menu.company.profile?.type === 'nightclub';
  const modes = onSiteOnly ? ['table'] : online ? ['delivery', 'takeaway'] : ['table', 'takeaway'];
  const tm = menu.tableModes || {};
  const modeOpen = (m) => (online && onSiteOnly ? false : online ? !!info[m] : m === 'table' ? true : !!tm[m]);
  // Can the guest send an order right now (in the chosen way)?
  const venueOpen = online ? !!(info.enabled && info.open) : menu.ordering;
  state.currency = menu.company.currency;
  document.title = menu.company.name;

  // ---- local storage: one cart and one order history per establishment ---------------
  const cartKey = `sika-cart:${mod}:${cid}`;
  const ordersKey = `sika-orders:${mod}:${cid}`;
  const pendingKey = `sika-pending:${mod}:${cid}`;
  const productById = new Map(menu.products.map((p) => [p.id, p]));
  const cart = readJson(cartKey, { lines: [], name: '' });
  cart.tableId = tableId; // the table scanned last wins
  cart.lines = (cart.lines || []).filter((l) => productById.has(l.productId)); // drop items removed from the menu
  // The way chosen last on this phone, else the first one that works (a new visit starts over).
  const modeKey = online ? 'mode' : 'tableMode';
  // At a table, a new scan always starts on "Sur place".
  if (!modes.includes(cart[modeKey]) || ((!online || !cart.lines.length) && !modeTouched.has(cartKey + modeKey))) cart[modeKey] = modes.find(modeOpen) || modes[0];
  let mode = cart[modeKey];
  let canOrder = venueOpen && modeOpen(mode);
  const away = () => mode !== 'table';
  const setMode = (m) => { modeTouched.add(cartKey + modeKey); mode = m; cart[modeKey] = m; canOrder = venueOpen && modeOpen(m); writeJson(cartKey, cart); };
  const saveCart = () => { writeJson(cartKey, cart); localStorage.removeItem(pendingKey); refreshCartBadges(); };
  const cartCount = () => cart.lines.reduce((s, l) => s + l.qty, 0);
  const cartTotal = () => cart.lines.reduce((s, l) => s + (productById.get(l.productId)?.soldOut ? 0 : l.qty * (productById.get(l.productId)?.price || 0)), 0);
  const soldOutText = () => t('Épuisé', 'Sold out');
  const leftText = (n) => t(`Il n’en reste que ${n}.`, `Only ${n} left.`);
  /** Can one (or `n`) more be added? If not, the guest is told why. */
  const canAdd = (p, n = 1) => {
    if (p.soldOut) { toast(t(`${p.name} est épuisé.`, `${p.name} is sold out.`), 'err'); return false; }
    if (p.left != null && qtyOf(p.id) + n > p.left) { toast(leftText(p.left), 'err'); return false; }
    return true;
  };
  /** The cart asks for more than what is left at the venue. */
  const tooMany = (p) => !!p.soldOut || (p.left != null && qtyOf(p.id) > p.left);
  const qtyOf = (pid) => cart.lines.filter((l) => l.productId === pid).reduce((s, l) => s + l.qty, 0);
  const myOrders = () => readJson(ordersKey, []);
  const recentOrders = () => myOrders().filter((o) => Date.now() - new Date(o.at).getTime() < 12 * 3600e3);
  const cartBadges = [];
  // Delivery price: the area picked from the venue's list, or the distance from the venue to the
  // guest's pin (same rule as the server, which has the final word).
  const byDistance = () => info.pricing === 'distance';
  const zoneOf = () => (byDistance() ? null : (info.zones || []).find((z) => z.id === cart.zoneId) || null);
  const quoteNow = () => (byDistance() ? quoteDelivery(info.origin, info.tiers, cart.loc) : null);
  const feeNow = () => (mode !== 'delivery' ? 0 : byDistance() ? (quoteNow()?.out ? 0 : quoteNow()?.fee || 0) : zoneOf()?.fee || 0);

  const page = h('div', { class: 'qr-page gx' });
  applyTheme(page, currentTheme(menu));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', currentTheme(menu).primary || '#6D28D9');
  clear(root).append(page);
  window.scrollTo(0, 0);
  // Changing screen never waits for the network: the menu already known shows at once. While the menu or
  // the cart stays on screen it is checked again regularly: an item sold out is marked by itself, anything
  // else that changed at the venue (price, closing) redraws the page.
  let redraw = null; // set by the menu and the cart: draws again what depends on the stock
  const busy = () => (document.activeElement?.matches('input:not([type=radio]):not([type=checkbox]), textarea') && page.contains(document.activeElement))
    || !!document.querySelector('.qr-sheet-overlay') || !!page.querySelector('.gx-search input')?.value;
  const sansStock = (m) => JSON.stringify({ ...m, products: m.products.map(({ soldOut, left, ...p }) => p) });
  async function refreshMenu({ now = false, entering = false } = {}) {
    try {
      const { ok, body } = await readMenu();
      if (!page.isConnected || menuCache?.key !== cacheKey) return;
      if (body?.error?.code === 'demo_ended') { demoEnded(root); return; }
      if (!ok) return;
      if (tableId && !body.onSite && !entering) { menuCache.at = Date.now() - MENU_TTL - 1; return; } // the scan is too old: seen at the next screen
      if (JSON.stringify(body) !== JSON.stringify(menuCache.data)) {
        if (redraw && sansStock(body) === sansStock(menuCache.data)) {
          if (!now && screen === 'panier' && busy()) return; // never under the guest's fingers: tried again soon
          body.products.forEach((p) => { const known = productById.get(p.id); known.soldOut = p.soldOut; known.left = p.left; });
          menuCache.data = { ...menu, products: body.products.map((p) => productById.get(p.id)) };
          redraw();
        } else {
          if (!now && busy()) return;
          menuCache = { key: cacheKey, at: Date.now(), data: body };
          if (screen !== 'suivi') rerender();
        }
      }
      menuCache.at = Date.now();
    } catch { /* no network: tried again */ }
  }
  if (age > MENU_TTL && age <= MENU_MAX) refreshMenu({ entering: true });
  if (tableId && pass) {
    writeLink(visitOf(cid).link);
    const here = () => {
      if (document.hidden || !page.isConnected || (hereFor === tableId && Date.now() - hereAt < HERE_EVERY - 5000)) return;
      hereAt = Date.now();
      hereFor = tableId;
      fetch(`${api}/here`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tableId, visit: pass, phone: phoneId(), page: PAGE_ID }) })
        .then((res) => (res.ok ? res.json() : null)).then((r) => { if (!r?.link) return; keepVisit(cid, { ...visitOf(cid), link: r.link }); if (page.isConnected) writeLink(r.link); }).catch(() => {});
    };
    // The page is closed: the table is free again at once (a screen that only goes dark says nothing).
    const bye = () => { hereFor = ''; navigator.sendBeacon?.(`${api}/here`, new Blob([JSON.stringify({ tableId, visit: pass, phone: phoneId(), page: PAGE_ID, left: true })], { type: 'application/json' })); };
    here();
    const beat = setInterval(here, HERE_EVERY);
    document.addEventListener('visibilitychange', here);
    window.addEventListener('pagehide', bye);
    window.addEventListener('pageshow', here);
    ctl.onLeave(() => {
      clearInterval(beat); document.removeEventListener('visibilitychange', here);
      window.removeEventListener('pagehide', bye); window.removeEventListener('pageshow', here);
    });
  }
  if (!screen || screen === 'panier') {
    const look = () => { if (!document.hidden && page.isConnected) refreshMenu(); };
    const timer = setInterval(() => { if (page.isConnected) look(); else clearInterval(timer); }, MENU_POLL);
    document.addEventListener('visibilitychange', look);
    ctl.onLeave(() => { clearInterval(timer); document.removeEventListener('visibilitychange', look); });
  }

  if (screen === 'panier') return cartScreen();
  if (screen === 'suivi' && arg) return trackScreen(arg);
  if (screen === 'commandes') return ordersScreen();
  if (screen === 'avis') return reviewsScreen();
  return homeScreen();

  /** "Open · closes at 23:00" / "Closed · opens tomorrow at 11:00". */
  function openLabel() {
    if (!online || !info.enabled) return null;
    if (info.open) return h('span', { class: 'gx-open on' }, h('i'), info.closesAt ? t(`Ouvert · ferme à ${hhmm(info.closesAt)}`, `Open · closes at ${info.closesAt}`) : t('Ouvert', 'Open'));
    const o = info.opensAt;
    let when = t('Fermé pour le moment', 'Closed for now');
    if (o) {
      const todayIdx = (new Date().getDay() + 6) % 7;
      const day = o.today ? t('aujourd’hui', 'today') : o.day === (todayIdx + 1) % 7 ? t('demain', 'tomorrow') : t(DAYS[o.day][0], DAYS[o.day][1]);
      when = t(`Fermé · ouvre ${day} à ${hhmm(o.time)}`, `Closed · opens ${day} at ${o.time}`);
    }
    return h('span', { class: 'gx-open' }, h('i'), when);
  }
  /** Name and phone are required when the order leaves the table: delivery, or anything from the public page. */
  function deliveryRange() {
    if (byDistance()) {
      const tiers = info.tiers || [];
      if (!tiers.length) return '';
      const lo = Math.min(...tiers.map((x) => x.fee));
      return [t(`jusqu’à ${fmtKm(tiers.at(-1).km)}`, `up to ${fmtKm(tiers.at(-1).km)}`), lo ? t(`livraison dès ${fmtMoney(lo)}`, `delivery from ${fmtMoney(lo)}`) : t('livraison offerte', 'free delivery')].join(' · ');
    }
    const z = info.zones || [];
    if (!z.length) return '';
    const fees = z.map((x) => x.fee);
    const mins = z.map((x) => x.minutes).filter(Boolean);
    const lo = Math.min(...fees);
    const time = mins.length ? `${info.prepMinutes + Math.min(...mins)}–${info.prepMinutes + Math.max(...mins)} min` : '';
    return [time, lo ? t(`livraison dès ${fmtMoney(lo)}`, `delivery from ${fmtMoney(lo)}`) : t('livraison offerte', 'free delivery')].filter(Boolean).join(' · ');
  }

  /** A window from the bottom of the screen. `fill(close)` gives what it holds; returns close(). */
  function openSheet(label, cls, fill) {
    const overlay = h('div', { class: 'qr-sheet-overlay', onclick: (e) => { if (e.target === overlay) close(); } });
    applyTheme(overlay, currentTheme(menu)); // the sheet lives outside .qr-page
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    let closed = () => {}; // Android's back closes the sheet, not the page
    function close() { closed(); if (overlay.isConnected) leave(overlay); document.removeEventListener('keydown', onKey); }
    overlay.append(h('div', { class: `qr-sheet gx-sheet ${cls}`.trim(), role: 'dialog', 'aria-modal': 'true', 'aria-label': label },
      h('button', { class: 'qr-sheet-close', type: 'button', 'aria-label': t('Fermer', 'Close'), onclick: close }, icon('close')),
      ...fill(close)));
    document.body.append(overlay);
    document.addEventListener('keydown', onKey);
    closed = backLayer(close);
    ctl.onLeave(close);
    return close;
  }
  function infoRow(ic, label, value) {
    return value ? h('div', { class: 'gx-info-row' }, icon(ic), h('div', {}, h('small', {}, label), h('span', {}, value))) : null;
  }
  function callButton(c) {
    return c.phone ? h('a', { class: 'qr-btn', href: `tel:${c.phone.replace(/\s+/g, '')}` }, icon('call'), t('Appeler', 'Call')) : null;
  }

  /** The venue's details, kept off the page: description, hours, address, directions, call. */
  function infoSheet() {
    const c = menu.company;
    openSheet(c.name, 'gx-info-sheet', () => [h('div', { class: 'qr-sheet-body' },
      h('h2', {}, c.name),
      c.description ? h('p', { class: 'muted' }, c.description) : null,
      h('div', { class: 'gx-info-rows' },
        infoRow('clock', t('Horaires', 'Opening hours'), c.hours),
        infoRow('pin', t('Adresse', 'Address'), c.address)),
      h('div', { class: 'gx-info-actions' }, routeButton(c.location, { cls: 'qr-btn' }), callButton(c)))]);
  }

  /** "Ce soir · 22:00", "Demain · 22:00", "sam. 26 déc. · 22:00". */
  function nightWhen(e, long = false) {
    const d = new Date(`${e.date}T12:00:00`);
    const day = d.toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });
    const text = e.tonight && !long ? t('Ce soir', 'Tonight') : day.charAt(0).toUpperCase() + day.slice(1);
    return [text, e.time ? hhmm(e.time) : ''].filter(Boolean).join(' · ');
  }
  /** Free entry only when the venue wrote 0: no price filled in, nothing is said. */
  function nightPrice(e) {
    if (e.price == null) return '';
    return e.price > 0 ? t(`Entrée ${fmtMoney(e.price)}`, `Entry ${fmtMoney(e.price)}`) : t('Entrée libre', 'Free entry');
  }

  /** A night's details: its picture, large and whole, then the date, the hour, the entry price and the words. */
  function nightSheet(e) {
    const c = menu.company;
    const d = new Date(`${e.date}T12:00:00`);
    const locale = state.lang === 'en' ? 'en-GB' : 'fr-FR';
    const day = d.toLocaleDateString(locale, { weekday: 'long' });
    const price = e.price == null ? '' : e.price > 0 ? fmtMoney(e.price) : t('Libre', 'Free');
    const img = e.photo ? h('img', { src: e.photo, alt: e.name }) : null;
    const poster = h('div', { class: `gx-poster${img ? '' : ' none'}` }, img || [h('b', {}, d.getDate()), h('span', {}, d.toLocaleDateString(locale, { month: 'long' }))]);
    if (img) {
      // An upright poster is shown whole, over its own colours; a wide picture fills the top.
      poster.style.setProperty('--shot', `url("${e.photo}")`);
      const shape = () => poster.classList.toggle('tall', img.naturalHeight >= img.naturalWidth);
      if (img.complete) shape(); else img.addEventListener('load', shape);
    }
    const actions = online ? [routeButton(c.location, { cls: 'qr-btn' }), callButton(c)].filter(Boolean) : [];
    openSheet(e.name, 'gx-night-sheet', () => [poster, h('div', { class: 'qr-sheet-body' },
      e.tonight || e.vipOnly ? h('div', { class: 'gx-night-tags' }, e.tonight ? h('span', {}, t('Ce soir', 'Tonight')) : null, e.vipOnly ? h('span', {}, t('VIP uniquement', 'VIP only')) : null) : null,
      h('h2', {}, e.name),
      h('div', { class: 'gx-night-date' },
        h('span', { class: 'gx-day' }, h('b', {}, d.getDate()), h('small', {}, d.toLocaleDateString(locale, { month: 'short' }))),
        h('span', {}, h('b', {}, day.charAt(0).toUpperCase() + day.slice(1)), e.time ? h('small', {}, t(`À partir de ${hhmm(e.time)}`, `From ${hhmm(e.time)}`)) : null),
        price ? h('span', { class: 'gx-night-price' }, h('small', {}, t('Entrée', 'Entry')), h('b', {}, price)) : null),
      e.description ? h('p', { class: 'gx-night-text' }, e.description) : null,
      c.address ? h('div', { class: 'gx-info-rows' }, infoRow('pin', c.name, c.address)) : null,
      actions.length ? h('div', { class: 'gx-info-actions' }, ...actions) : null)]);
  }

  /* ============================== Establishment + menu ============================== */
  function homeScreen() {
    const c = menu.company;
    const rating = menu.rating?.count ? h('button', { class: 'gx-rating', type: 'button', onclick: () => go('avis') },
      h('b', {}, '★ ', fmtRating(menu.rating.average)), h('span', {}, t(`${menu.rating.count} avis`, `${menu.rating.count} review${menu.rating.count > 1 ? 's' : ''}`))) : null;
    // The venue's photo, with a few discreet buttons on it; the name sits under the photo.
    // Always a banner at the top: the venue's photo, or failing that a backdrop in its own colours.
    const kindKey = c.profile?.type || 'restaurant';
    const hero = h('header', { class: `gx-hero has-cover${c.cover ? '' : ` gx-hero-art k-${kindKey}`}` },
      c.cover ? h('img', { class: 'gx-cover', src: c.cover, alt: '' })
        : h('div', { class: 'gx-cover gx-cover-art', 'aria-hidden': 'true' }),
      h('div', { class: 'gx-hero-bar' },
        h('div', { class: 'gx-hero-actions' },
          // MISE DE CÔTÉ : fromApp ? h('a', { class: 'gx-glass gx-icon-btn', href: '#/sika', 'aria-label': t('Retour à Sika', 'Back to Sika') }, icon('back')) : null,
          myOrders().length ? h('button', { class: 'gx-glass', type: 'button', onclick: () => go('commandes') }, icon('receipt'), h('span', {}, t('Mes commandes', 'My orders'))) : null),
        h('div', { class: 'gx-hero-actions' }, langSwitch(changeLang), cartButton('gx-glass gx-icon-btn'))));
    const kind = { lounge: t('Lounge bar', 'Lounge bar'), nightclub: t('Boîte de nuit', 'Nightclub'), bar: t('Bar', 'Bar'), restaurant: t('Restaurant', 'Restaurant') }[c.profile?.type || ''];
    const where = c.address ? c.address.split(',').slice(-2).join(',').trim() : '';
    // One compact header: name, one short line, and an "Infos" button that holds the rest.
    const hasInfo = !!(c.description || c.hours || c.phone || c.location || c.address);
    const ident = h('div', { class: 'gx-ident' },
      c.logo ? h('img', { class: 'gx-logo', src: c.logo, alt: '' })
        : h('div', { class: 'gx-logo gx-logo-text', 'aria-hidden': 'true' }, (c.name || '?').replace(/^(le|la|les|l')\s*/i, '').slice(0, 1).toUpperCase()),
      h('div', { class: 'gx-hero-text' },
        h('h1', {}, c.name),
        h('div', { class: 'gx-hero-meta' }, h('span', {}, [kind, where].filter(Boolean).join(' · '))),
        rating || online ? h('div', { class: 'gx-hero-meta' }, rating, online ? openLabel() : null) : null),
      hasInfo ? h('button', { class: 'gx-info-btn', type: 'button', onclick: infoSheet }, icon('info'), t('Infos', 'Info')) : null);

    // How you order: the table you scanned (one short line), then eat in / takeaway / delivery.
    const panel = h('section', { class: 'gx-panel gx-block' }, ident);
    const howTo = h('div', { class: 'gx-how' });
    if (!online) {
      howTo.append(h('div', { class: 'gx-here' }, icon('qr'),
        h('span', {}, h('b', {}, tableLabel(menu.table?.name)), ' · ', t('Commandez ici, sans compte', 'Order here, no account'))));
    }
    if (tableLink || (online && onSiteOnly)) howTo.append(scanNote());
    if (venueOpen || (online && !onSiteOnly)) {
      if (modes.length > 1) howTo.append(modeSwitch(() => rerender()));
      // Eating in needs no explanation; the other ways say in one line what they mean.
      if (online || mode !== 'table') howTo.append(modeInfo());
    }
    if (howTo.childElementCount) panel.append(howTo);

    const closed = !venueOpen && !(online && onSiteOnly) ? h('div', { class: 'qr-notice gx-notice' }, icon('bell'), online
      ? (info.enabled && !info.open ? t('Nous sommes fermés : vous pouvez consulter la carte et commander dès l’ouverture.', 'We are closed: browse the menu and order as soon as we open.') : t('La commande en ligne n’est pas disponible pour le moment.', 'Online ordering is not available right now.'))
      : t('La commande depuis la table est fermée pour le moment. Consultez la carte et appelez un serveur pour commander.', 'Ordering from the table is closed right now. Browse the menu and call a waiter to order.')) : null;

    // Best sellers first, as big photo cards on a tinted panel (only dishes with a photo).
    const pop = (menu.popular || []).map((id) => productById.get(id)).filter((p) => p?.photo).slice(0, 8);
    const featured = pop.length >= 3 ? h('section', { class: 'gx-featured gx-showcase' },
      h('div', { class: 'gx-head' }, h('h2', {}, icon('flame'), t('Les plus demandés', 'Most ordered'))),
      h('div', { class: 'gx-rail' }, ...pop.map((p, i) => h('article', { class: `gx-feature${p.soldOut ? ' out' : ''}`, tabindex: '0', role: 'button', 'aria-label': p.name, onclick: () => productSheet(p, drawAll) },
        h('div', { class: 'gx-feature-img' }, h('img', { src: p.photo, alt: '', loading: 'lazy' }),
          h('span', { class: 'gx-rank' }, `N°${i + 1}`), h('span', { class: 'gx-out' }, soldOutText()),
          soldText(p) ? h('span', { class: 'gx-feature-sold' }, soldText(p)) : null),
        h('b', {}, p.name),
        h('div', { class: 'gx-feature-foot' }, bigPrice(p.price), addControl(p)))))) : null;

    // The nights to come, set by the venue in "Événements". Nothing planned: nothing shown.
    const soon = menu.nights || [];
    const nights = soon.length ? h('section', { class: 'gx-nights' },
      h('div', { class: 'gx-head' }, h('h2', {}, t('Soirées à venir', 'Upcoming nights'))),
      h('div', { class: `gx-rail${soon.length === 1 ? ' one' : ''}` }, ...soon.map((e) => h('button', { class: 'gx-night', type: 'button', onclick: () => nightSheet(e) },
        h('span', { class: `gx-night-img${e.photo ? ' photo' : ''}` }, e.photo ? h('img', { src: e.photo, alt: '' })
          : [h('b', {}, String(Number(e.date.slice(8)))), h('small', {}, new Date(`${e.date}T12:00:00`).toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { month: 'short' }))]),
        h('span', { class: 'gx-night-info' },
          h('small', { class: 'gx-night-when' }, nightWhen(e)),
          h('b', {}, e.name),
          h('small', {}, [nightPrice(e), e.vipOnly ? t('VIP uniquement', 'VIP only') : ''].filter(Boolean).join(' · '))))))) : null;

    // Every category on one page; the sticky tabs jump to a category and follow the scroll.
    let search = '';
    const usable = menu.categories.filter((x) => menu.products.some((p) => p.categoryId === x.id));
    const searchInput = h('input', { type: 'search', placeholder: drinksOnly ? t('Rechercher une boisson…', 'Search a drink…') : t('Rechercher un plat, une boisson…', 'Search a dish, a drink…'), 'aria-label': t('Rechercher', 'Search') });
    searchInput.addEventListener('input', () => { search = searchInput.value.trim().toLowerCase(); drawList(); });
    const tabs = h('div', { class: 'gx-tabs', role: 'tablist' }, ...usable.map((x, i) => h('button', {
      class: `gx-tab${i ? '' : ' on'}`, type: 'button', 'data-cat': x.id,
      onclick: () => { const el = page.querySelector(`[data-section="${x.id}"]`); if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - stickyH() + 2, behavior: 'smooth' }); },
    }, x.name)));
    const nav = h('div', { class: 'gx-sticky' }, h('label', { class: 'gx-search' }, icon('search'), searchInput), tabs);
    const listEl = h('div', { class: 'gx-list' });
    const bar = h('div', { class: 'qr-bar-host' });
    const stickyH = () => nav.getBoundingClientRect().height;

    function drawList() {
      const match = (p) => !search || `${p.name} ${p.description}`.toLowerCase().includes(search);
      const groups = usable.map((x) => ({ cat: x, items: menu.products.filter((p) => p.categoryId === x.id && match(p)) })).filter((g) => g.items.length);
      clear(listEl).append(...groups.map((g) => h('section', { class: 'gx-section', 'data-section': g.cat.id },
        h('h2', {}, g.cat.name, h('small', {}, String(g.items.length))),
        h('div', { class: 'gx-items' }, ...g.items.map(productRow)))));
      if (!groups.length) {
        listEl.append(h('div', { class: 'qr-empty' }, icon('search'),
          h('p', {}, search ? t('Aucun résultat.', 'No results.') : t('La carte est vide pour le moment.', 'The menu is empty for now.'))));
      }
      observe();
    }

    function productRow(p) {
      const n = qtyOf(p.id);
      const isPop = (menu.popular || []).slice(0, 5).includes(p.id);
      const sold = soldText(p);
      // The photo leads: big picture on the left, then name, proof it sells, a big price and the button.
      return h('article', { class: `gx-item gx-show${n ? ' in-cart' : ''}${p.soldOut ? ' out' : ''}`, tabindex: '0', role: 'button', 'aria-label': p.name, onclick: () => productSheet(p, drawAll), onkeydown: (e) => { if (e.key === 'Enter') productSheet(p, drawAll); } },
        h('div', { class: `gx-show-img${p.photo ? '' : ' none'}` },
          p.photo ? h('img', { src: p.photo, alt: '', loading: 'lazy' }) : icon(kindIcon(p.kind)),
          h('span', { class: 'gx-out' }, soldOutText())),
        h('div', { class: 'gx-show-text' },
          h('b', {}, p.name),
          p.description ? h('p', {}, p.description) : null,
          (isPop && !p.soldOut) || sold ? h('span', { class: 'gx-show-sold' }, isPop && !p.soldOut ? h('i', {}, t('Populaire', 'Popular')) : null, sold) : null,
          h('div', { class: 'gx-show-foot' }, bigPrice(p.price), addControl(p))));
    }

    /** "120+ commandés" over the last 30 days, only past a real threshold. */
    function soldText(p) {
      const q = menu.sold?.[p.id];
      if (!q) return '';
      const r = q >= 1000 ? `${Math.floor(q / 100) / 10}k` : q >= 100 ? `${Math.floor(q / 50) * 50}` : `${Math.floor(q / 10) * 10}`;
      return t(`${r}+ commandés`, `${r}+ ordered`);
    }
    /** The price, its figure big and its currency small, in the venue's colour. */
    function bigPrice(n) {
      if (n == null) return null; // a nightclub can keep its prices for the guests who are there
      const txt = fmtMoney(n);
      const m = txt.match(/^([^\d]*)([\d\s.,\u00a0\u202f]*\d)(.*)$/);
      return m ? h('span', { class: 'gx-bigprice' }, m[1] ? h('small', {}, m[1]) : null, m[2], m[3] ? h('small', {}, m[3]) : null)
        : h('span', { class: 'gx-bigprice' }, txt);
    }

    /** "+" button, or "− 2 +" once the dish is in the cart. Both sit in a slot of the same size, so nothing on the card moves. */
    function addControl(p) {
      if (!venueOpen || p.soldOut) return null;
      return h('div', { class: 'gx-ctl' }, addButton(p));
    }
    function addButton(p) {
      const n = qtyOf(p.id);
      const stop = (fn) => (e) => { e.stopPropagation(); fn(); drawAll(); };
      if (!n) {
        return h('button', { class: 'gx-add', type: 'button', 'aria-label': `${t('Ajouter', 'Add')} ${p.name}`,
          onclick: stop(() => { if (addToCart(p.id, 1, '')) toast(`${p.name} ${t('ajouté', 'added')}`); }) }, icon('plus'));
      }
      return h('div', { class: 'gx-stepper', onclick: (e) => e.stopPropagation() },
        h('button', { type: 'button', 'aria-label': t('Retirer un', 'Remove one'), onclick: stop(() => removeOne(p.id)) }, n === 1 ? icon('trash') : '−'),
        h('b', {}, String(n)),
        h('button', { type: 'button', 'aria-label': t('Ajouter un', 'Add one'), onclick: stop(() => addToCart(p.id, 1, '')) }, '+'));
    }

    function drawBar() {
      refreshCartBadges();
      clear(bar);
      if (!venueOpen || !cart.lines.length) return;
      const n = cartCount();
      bar.append(h('div', { class: 'qr-bar gx-bar' },
        h('button', { class: 'gx-bar-btn', type: 'button', onclick: () => go('panier') },
          h('span', { class: 'gx-bar-count' }, String(n)),
          h('span', { class: 'gx-bar-label' }, t('Voir le panier', 'View cart')),
          h('b', {}, fmtMoney(cartTotal())))));
    }

    function drawAll() {
      if (featured) featured.querySelectorAll('.gx-feature').forEach((el, i) => {
        const p = pop[i];
        el.classList.toggle('out', !!p.soldOut);
        const old = el.querySelector('.gx-ctl');
        const next = addControl(p);
        if (old && next) old.replaceWith(next); else if (old) old.remove(); else if (next) el.querySelector('.gx-feature-foot').append(next);
      });
      keepImages(listEl, drawList);
      drawBar();
    }

    // Highlight the tab of the category being read.
    let io = null;
    function observe() {
      io?.disconnect();
      if (!('IntersectionObserver' in window)) return;
      io = new IntersectionObserver((entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (!vis) return;
        const id = vis.target.dataset.section;
        tabs.querySelectorAll('.gx-tab').forEach((b) => {
          const on = b.dataset.cat === id;
          b.classList.toggle('on', on);
          if (on) tabs.scrollTo({ left: b.offsetLeft - 16, behavior: 'smooth' });
        });
      }, { rootMargin: '-120px 0px -65% 0px' });
      listEl.querySelectorAll('[data-section]').forEach((el) => io.observe(el));
    }
    ctl.onLeave(() => io?.disconnect());

    const reviewsStrip = h('section', { class: 'qr-reviews-strip gx-reviews' },
      h('div', { class: 'qr-strip-head gx-head' }, h('h2', {}, t('Avis des clients', 'Guest reviews'))));
    loadReviews().then((rv) => {
      if (rv?.items?.length) {
        reviewsStrip.querySelector('.qr-strip-head').append(h('button', { class: 'qr-link', type: 'button', onclick: () => go('avis') }, t('Tout voir', 'See all')));
        reviewsStrip.append(h('div', { class: 'qr-strip' }, ...rv.items.slice(0, 6).map((r) => reviewCard(r, { compact: true }))));
      } else {
        reviewsStrip.remove(); // no reviews yet: nothing to read here (the guest rates from the tracking page)
      }
    });

    // The page settles in softly the first time it opens, never when it is drawn again.
    const first = openedVenue !== cacheKey;
    openedVenue = cacheKey;
    page.append(hero, h('main', { class: `gx-main${first ? ' gx-enter' : ''}` }, panel, closed, nights, featured, reviewsStrip, nav, listEl,
      h('footer', { class: 'gx-foot' }, h('p', {}, t('Commande en ligne propulsée par Sika', 'Online ordering by Sika')))), bar);
    drawAll();
    redraw = drawAll;
    const onScroll = () => nav.classList.toggle('stuck', nav.getBoundingClientRect().top <= 0.5);
    window.addEventListener('scroll', onScroll, { passive: true });
    ctl.onLeave(() => window.removeEventListener('scroll', onScroll));
  }

  /** A table's link opened without scanning: how to order at the table. */
  function scanNote() {
    return h('div', { class: 'gx-here gx-scan-note' }, icon('qr'), h('span', {}, h('b', {}, t('Vous êtes sur place ?', 'Are you at the venue?')), ' ',
      onSiteOnly ? t('Ici, on commande seulement sur place. Scannez le QR code de votre table pour commander.', 'Orders are taken on site only. Scan the QR code on your table to order.')
        : t('Scannez le QR code de votre table pour être servi et payer sur place.', 'Scan the QR code on your table to be served and pay there.')));
  }
  /** Why nothing can be ordered from elsewhere right now. */
  function awayText() {
    if (onSiteOnly) return t('Scannez le QR code de votre table pour commander.', 'Scan the QR code on your table to order.');
    return info.enabled ? t('Établissement fermé : vous pourrez commander dès l’ouverture.', 'Closed now: you can order as soon as it opens.') : t('La commande à distance n’est pas disponible ici. Sur place, scannez le QR code de votre table.', 'Remote ordering is not available here. On site, scan the QR code on your table.');
  }
  function modeLabel(m) {
    return {
      table: [t('Sur place', 'For here'), 'dinein'],
      takeaway: online ? [t('Je passe la chercher', 'I’ll pick it up'), 'bag'] : [t('À emporter', 'Takeaway'), 'bag'],
      delivery: [t('Livraison', 'Delivery'), 'scooter'],
    }[m];
  }
  /** Way to order: every choice is shown and can be tapped. */
  function modeSwitch(onChange) {
    return h('div', { class: `gx-modes n${modes.length}`, role: 'radiogroup', 'aria-label': t('Mode de commande', 'Order type') }, ...modes.map((m) => h('button', {
      class: `gx-mode${m === mode ? ' on' : ''}${modeOpen(m) ? '' : ' unavailable'}`, type: 'button', role: 'radio', 'aria-checked': String(m === mode),
      onclick: () => { if (m === mode) return; setMode(m); onChange(); },
    }, icon(modeLabel(m)[1]), h('span', {}, modeLabel(m)[0]))));
  }
  /** One line under the switch: what the chosen way means. */
  function modeInfo() {
    const name = menu.company.name;
    if (!modeOpen(mode)) {
      return h('p', { class: 'gx-mode-info off' }, icon('bell'), h('span', {}, mode === 'delivery'
        ? t(`${name} ne livre pas encore. Vous pouvez commander et passer la chercher.`, `${name} does not deliver yet. You can order and pick it up.`)
        : t(`${name} ne propose pas encore la commande à emporter en ligne.`, `${name} does not offer online takeaway yet.`)));
    }
    if (mode === 'delivery') return h('p', { class: 'gx-mode-info' }, icon('scooter'), h('span', {}, deliveryRange() || t('Livraison à domicile', 'Home delivery')));
    if (mode === 'table') return h('p', { class: 'gx-mode-info' }, icon('table'), h('span', {}, t('Servi à votre table, vous réglez quand vous voulez.', 'Served at your table, pay whenever you like.')));
    return h('p', { class: 'gx-mode-info' }, icon('bag'), h('span', {}, online
      ? t(`Commandez maintenant, elle est prête en ~${info.prepMinutes} min : vous n’avez plus qu’à passer la chercher.`, `Order now, it’s ready in ~${info.prepMinutes} min: just drop by to collect it.`)
      : t('Emballée et remise au comptoir quand elle est prête.', 'Packed and handed over at the counter when ready.')));
  }

  function addToCart(productId, qty, note) {
    if (!canAdd(productById.get(productId), qty)) return false;
    const line = cart.lines.find((l) => l.productId === productId && (l.note || '') === (note || ''));
    if (line) line.qty = Math.min(99, line.qty + qty);
    else cart.lines.push({ productId, qty, note: note || '' });
    saveCart();
    return true;
  }
  /**
   * A row of small cards: what goes with the given items, worked out by the server from the venue's
   * own past orders (src/suggest.js). `box` is kept by the screen when it redraws.
   */
  function suggestions({ title, onAdd, withCart = false }) {
    const box = h('div', { class: 'gx-ideas' });
    let list = [];
    let left = 0;
    function draw() {
      if (!venueOpen || list.length < 2) return;
      const rail = h('div', { class: 'gx-upsell-rail', onscroll: () => { left = rail.scrollLeft; } }, ...list.map((p) => {
        const n = qtyOf(p.id);
        return h('button', { class: `gx-upsell-card${n ? ' in' : ''}`, type: 'button', 'aria-label': `${t('Ajouter', 'Add')} ${p.name}${n ? ` · ${t(`${n} dans le panier`, `${n} in the cart`)}` : ''}`,
          onclick: () => { if (addToCart(p.id, 1, '')) toast(`${p.name} ${t('ajouté', 'added')}`); draw(); onAdd?.(); restore(); } },
        h('span', { class: 'gx-upsell-pic' }, p.photo ? h('img', { src: p.photo, alt: '' }) : icon(DRINKS.has(p.kind) ? 'cocktail' : 'kitchen'),
          n ? h('span', { class: 'gx-upsell-in' }, icon('check'), String(n)) : null, h('i', { class: 'gx-upsell-plus' }, icon('plus'))),
        h('b', {}, p.name),
        h('span', { class: 'gx-upsell-foot' }, fmtMoney(p.price)));
      }));
      const n = cartCount();
      keepImages(box, () => clear(box).append(h('section', { class: 'gx-upsell' }, h('h3', {}, icon('sparkle'), title), rail,
        withCart && n ? h('button', { class: 'qr-btn qr-btn-primary gx-ideas-cart', type: 'button', onclick: () => go('panier') }, icon('cart'), h('span', {}, t(`Voir mon panier (${n})`, `View my cart (${n})`)), h('b', {}, fmtMoney(cartTotal()))) : '')));
    }
    /** Put back in the page after a redraw, the row returns to where the guest left it. */
    function restore() { const was = left; const rail = box.querySelector('.gx-upsell-rail'); if (rail) rail.scrollLeft = was; }
    async function load(items) {
      const known = [...new Set(items.filter(Boolean))];
      let ids;
      try {
        const res = await fetch(`${api}/suggest?items=${known.map(enc).join(',')}`);
        ids = res.ok ? (await res.json()).ids : null;
      } catch { ids = null; }
      list = (ids || (menu.popular || []).filter((id) => !known.includes(id))).map((id) => productById.get(id)).filter((p) => p && !p.soldOut).slice(0, 8);
      draw();
    }
    draw();
    return { box, load, restore };
  }
  function removeOne(productId) {
    const idx = cart.lines.map((l) => l.productId).lastIndexOf(productId);
    if (idx < 0) return;
    if (cart.lines[idx].qty <= 1) cart.lines.splice(idx, 1); else cart.lines[idx].qty -= 1;
    saveCart();
  }

  /* ============================== Product sheet ============================== */
  function productSheet(p, onDone) {
    let qty = 1;
    const note = h('textarea', { rows: 2, maxlength: 200, placeholder: isDrink(p.kind) ? t('Ex. sans glace, bien frais…', 'E.g. no ice, well chilled…') : t('Ex. sans piment, bien cuit…', 'E.g. no chili, well done…') });
    const qtyEl = h('b', { class: 'qr-qty-value' }, '1');
    const addBtn = h('button', { class: 'qr-btn qr-btn-primary', type: 'button' });
    const drawBtn = () => { qtyEl.textContent = String(qty); clear(addBtn).append(`${t('Ajouter', 'Add')} · ${fmtMoney(qty * p.price)}`); };
    let close = () => {};
    addBtn.onclick = () => { if (!addToCart(p.id, qty, note.value.trim())) return; close(); toast(`${p.name} ${t('ajouté', 'added')}`); onDone?.(); };
    const cat = menu.categories.find((x) => x.id === p.categoryId);
    const step = (name, label, by) => h('button', { type: 'button', 'aria-label': label, onclick: () => { qty = Math.min(20, Math.max(1, qty + by)); drawBtn(); } }, icon(name));
    close = openSheet(p.name, '', () => [
      p.photo ? h('img', { class: 'qr-sheet-photo', src: p.photo, alt: p.name }) : null,
      h('div', { class: 'qr-sheet-body' },
        cat ? h('small', { class: 'gx-kicker' }, cat.name) : null,
        h('h2', {}, p.name),
        p.description ? h('p', { class: 'muted' }, p.description) : null,
        p.price == null ? null : h('div', { class: 'gx-price gx-price-lg' }, fmtMoney(p.price)),
        p.soldOut ? h('p', { class: 'qr-notice' }, t('Épuisé pour le moment.', 'Sold out for now.')) : venueOpen ? [
          h('label', { class: 'qr-label' }, t('Une demande particulière ?', 'Any special request?'), note),
          h('div', { class: 'qr-sheet-foot' },
            h('div', { class: 'qr-qty' }, step('minus', t('Diminuer', 'Decrease'), -1), qtyEl, step('plus', t('Augmenter', 'Increase'), 1)),
            addBtn),
        ] : h('p', { class: 'qr-notice' }, online ? awayText() : t('Appelez un serveur pour commander.', 'Call a waiter to order.')))]);
    drawBtn();
  }

  /* ============================== Cart + payment ============================== */
  /** Collecting an order: when it is ready, and where. On site the counter is a few steps away. */
  function pickupCard({ ready, minutes, isReady = false, at = '' }) {
    const c = menu.company;
    return h('div', { class: 'qr-card gx-pick' },
      h('div', { class: 'gx-pick-when' }, h('span', { class: 'gx-pick-ico' }, icon('bag')),
        h('div', {}, h('small', {}, isReady ? t('À retirer', 'Collect it') : t('Prête vers', 'Ready around')), h('b', {}, isReady ? t('Maintenant', 'Now') : at || fmtTime(ready))),
        minutes ? h('span', { class: 'gx-pick-min' }, icon('clock'), `~${minutes} min`) : null),
      h('div', { class: 'gx-pick-where' }, h('div', {}, h('b', {}, online ? c.name : t('Au comptoir', 'At the counter')), h('small', {}, online ? c.address || '' : c.name)),
        online ? routeButton(c.location, { cls: 'gx-pick-route' }) : null));
  }

  function cartScreen() {
    const body = h('main', { class: 'qr-main gx-checkout' });
    page.append(topBar(t('Mon panier', 'My cart'), goBack, { cart: false }), body);
    const sent = recentOrders();
    const sentSection = () => (sent.length ? [
      sec(t('Commandes déjà envoyées', 'Orders already sent')),
      h('div', { class: 'gx-sent-list' }, ...sentOrders(sent))] : []);

    // ---- Delivery address: chosen on a full-screen map (public/js/address-sheet.js) ----
    const chosenAddress = () => (cart.loc ? { lat: cart.loc.lat, lng: cart.loc.lng, label: cart.locLabel || '', landmark: cart.landmark || '' } : null);
    function pickAddress() {
      openAddressSheet({
        start: chosenAddress(), venue: info.origin || null, tiers: byDistance() ? info.tiers || [] : [],
        prepMinutes: info.prepMinutes || 0, venueName: menu.company.name,
        decorate: (el) => applyTheme(el, currentTheme(menu)),
        onConfirm: (a) => {
          cart.loc = { lat: a.lat, lng: a.lng };
          cart.locLabel = a.label;
          cart.landmark = a.landmark;
          cart.address = ''; // the address chosen on the map replaces any text typed before
          writeJson(cartKey, cart);
          draw();
        },
      });
    }
    /** Real map of the chosen place, kept between redraws; the drawn streets stay when it cannot load. */
    let mini = null;
    function miniMap(a) {
      if (mini && mini.at === `${a.lat},${a.lng}`) return mini.box;
      const canvas = h('div', { class: 'gx-place-canvas' });
      const box = h('span', { class: 'gx-place-map', 'aria-hidden': 'true' }, streets(), canvas, pinMark());
      mini = { at: `${a.lat},${a.lng}`, box };
      newMap(canvas, { center: a, zoom: 15.5, interactive: false }).then(({ map }) => {
        map.on('load', () => { map.resize(); canvas.classList.add('ready'); });
      }).catch(() => { /* no network: the drawing is enough */ });
      return box;
    }
    /** Where to deliver: the place on a map, or the ways to give it. */
    function addressCard() {
      const a = chosenAddress();
      if (a) {
        return h('div', { class: 'qr-card gx-place' },
          h('button', { class: 'gx-place-open', type: 'button', 'aria-label': t('Modifier l’adresse', 'Change the address'), onclick: pickAddress }, miniMap(a),
            h('span', { class: 'gx-place-row' },
              h('span', { class: 'gx-place-text' }, h('b', {}, a.label || t('Point choisi sur la carte', 'Point chosen on the map')), a.landmark ? h('small', {}, a.landmark) : null),
              h('span', { class: 'gx-place-edit' }, icon('edit')))));
      }
      const recents = recentAddresses().slice(0, 2);
      return h('div', { class: 'qr-card gx-place' },
        h('button', { class: 'gx-place-open', type: 'button', onclick: pickAddress },
          h('span', { class: 'gx-place-map' }, streets(), pinMark(), h('span', { class: 'gx-place-cta' }, icon('locate'), t('Choisir sur la carte', 'Choose on the map')))),
        ...recents.map((r) => h('button', { class: 'gx-place-recent', type: 'button', onclick: () => {
          cart.loc = { lat: r.lat, lng: r.lng }; cart.locLabel = r.label || ''; cart.landmark = r.landmark || ''; cart.address = '';
          writeJson(cartKey, cart); draw();
        } }, icon('clock'), h('span', {}, h('b', {}, r.label || t('Point choisi sur la carte', 'Point chosen on the map')), r.landmark ? h('small', {}, r.landmark) : null))));
    }
    /** Distance, fee and time to the chosen address, or why it cannot be delivered. */
    function quoteLine() {
      const q = quoteNow();
      if (!q) return null;
      if (q.out) return h('div', { class: 'gx-quote out', role: 'alert' }, icon('pin'), h('div', {}, h('b', {}, t(`Trop loin : ~${fmtKm(q.km)}`, `Too far: ~${fmtKm(q.km)}`)),
        h('small', {}, t(`${menu.company.name} livre jusqu’à ${fmtKm(q.maxKm)}. Choisissez une autre adresse, ou « Je passe la chercher ».`, `${menu.company.name} delivers up to ${fmtKm(q.maxKm)}. Choose another address, or “I’ll pick it up”.`))));
      return h('div', { class: 'gx-quote ok' }, icon('scooter'), h('div', {},
        h('b', {}, `${t('Livraison', 'Delivery')} · ${q.fee ? fmtMoney(q.fee) : t('offerte', 'free')}`),
        h('small', {}, [`~${fmtKm(q.km)}`, q.minutes || info.prepMinutes ? t(`arrivée en ~${(info.prepMinutes || 0) + (q.minutes || 0)} min`, `arrives in ~${(info.prepMinutes || 0) + (q.minutes || 0)} min`) : ''].filter(Boolean).join(' · '))));
    }

    // "Avec ça ?": what goes with this cart. Chosen once when the cart opens, so a dish added from
    // here stays in its place, marked as in the cart.
    const ideas = suggestions({
      title: t('Avec ça ?', 'Anything else?'),
      // The cart above grows, but the rail stays under the finger.
      onAdd() {
        const top = ideas.box.getBoundingClientRect().top;
        draw();
        ideas.restore();
        window.scrollBy({ top: ideas.box.getBoundingClientRect().top - top, behavior: 'instant' });
      },
    });
    if (cart.lines.length) ideas.load(cart.lines.map((l) => l.productId));

    const draw = () => keepImages(body, drawCart);
    redraw = draw;
    function drawCart() {
      clear(body);
      if (!cart.lines.length) {
        body.append(
          h('div', { class: 'qr-empty qr-empty-compact' }, icon('cart'),
            h('p', {}, sent.length ? t('Votre panier est vide : vos commandes sont parties.', 'Your cart is empty: your orders have been sent.') : t('Votre panier est vide.', 'Your cart is empty.'))),
          ...sentSection(),
          h('div', { class: 'qr-actions gx-cart-actions' },
            h('button', { class: 'qr-btn qr-btn-primary qr-btn-lg', type: 'button', onclick: () => go() }, icon('plus'),
              sent.length ? t('Commander autre chose', 'Order something else') : t('Voir la carte', 'See the menu'))));
        return;
      }
      const field = (label, input, opts = {}) => h('label', { class: 'qr-label' }, h('span', {}, label, opts.optional ? h('small', { class: 'muted' }, ` · ${t('facultatif', 'optional')}`) : null), input);
      const lines = h('div', { class: 'qr-card gx-lines' }, ...cart.lines.map((l, idx) => {
        const p = productById.get(l.productId);
        return h('div', { class: `qr-cart-line${p.soldOut ? ' out' : ''}` },
          p.photo ? h('img', { class: 'qr-cart-thumb', src: p.photo, alt: '' }) : h('span', { class: 'qr-cart-thumb' }, icon(kindIcon(p.kind))),
          h('div', { class: 'qr-cart-info' }, h('b', {}, p.name), l.note ? h('div', { class: 'qr-line-note' }, l.note) : null,
            p.soldOut ? h('span', { class: 'gx-short' }, soldOutText()) : h('span', { class: 'gx-price' }, fmtMoney(l.qty * p.price)),
            !p.soldOut && tooMany(p) ? h('span', { class: 'gx-short' }, leftText(p.left)) : null),
          p.soldOut ? h('button', { class: 'gx-drop', type: 'button', onclick: () => { cart.lines.splice(idx, 1); saveCart(); draw(); } }, t('Retirer', 'Remove')) : h('div', { class: 'qr-qty small' },
            h('button', { type: 'button', 'aria-label': l.qty <= 1 ? t('Retirer', 'Remove') : t('Diminuer', 'Decrease'), onclick: () => { if (l.qty <= 1) cart.lines.splice(idx, 1); else l.qty -= 1; saveCart(); draw(); } }, l.qty <= 1 ? icon('trash') : '−'),
            h('b', {}, String(l.qty)),
            h('button', { type: 'button', 'aria-label': t('Augmenter', 'Increase'), onclick: () => { if (!canAdd(p)) return; l.qty = Math.min(99, l.qty + 1); saveCart(); draw(); } }, '+')));
      }), h('button', { class: 'qr-add-more', type: 'button', onclick: () => go() }, icon('plus'), t('Ajouter autre chose', 'Add something else')));

      // First name and phone: required for every order, at the table too.
      const keep = (key) => (e) => { e.target.closest('label').classList.remove('is-missing'); cart[key] = e.target.value; writeJson(cartKey, cart); };
      const name = h('input', { maxlength: 60, placeholder: t('Votre prénom', 'Your first name'), autocomplete: 'given-name', required: true, value: cart.name || '', oninput: keep('name') });
      const phone = h('input', { type: 'tel', maxlength: 20, placeholder: t('Ex. 06 444 22 11', 'E.g. 06 444 22 11'), autocomplete: 'tel', inputmode: 'tel', required: true, value: cart.phone || '', oninput: keep('phone') });
      const sms = h('input', { type: 'checkbox', checked: !!cart.sms, onchange: () => { cart.sms = sms.checked; writeJson(cartKey, cart); } });
      const consent = menu.collectCustomers ? h('label', { class: 'qr-consent' }, sms, h('span', {}, t(`J’accepte de recevoir les offres de ${menu.company.name} par SMS. Je peux arrêter à tout moment en répondant STOP.`,
        `I agree to receive offers from ${menu.company.name} by SMS. I can stop at any time by replying STOP.`))) : null;

      // ---- Where: table, pickup, or delivery address ----
      const where = [];
      if (venueOpen || (online && !onSiteOnly)) {
        if (modes.length > 1) where.push(h('div', { class: 'gx-step' }, h('h2', {}, t('Comment souhaitez-vous commander ?', 'How would you like to order?'))), modeSwitch(draw));
        if (!modeOpen(mode)) where.push(modeInfo());
        else if (mode === 'delivery') {
          where.push(h('div', { class: 'gx-step' }, h('h2', {}, t('Où livrer ?', 'Where to deliver?'))));
          if (byDistance()) {
            // The address on the map sets the price.
            where.push(h('div', { class: 'gx-where' }, addressCard(), quoteLine()));
          } else {
            // Areas set the price. The address is chosen on the map (recommended) or written by hand.
            if (info.zones.length === 1 && !cart.zoneId) cart.zoneId = info.zones[0].id; // one area: nothing to choose
            const place = addressCard();
            if (!cart.loc) {
              const address = h('textarea', { rows: 1, maxlength: 300, placeholder: t('Rue, point de repère, portail…', 'Street, landmark, gate…'), oninput: keep('address') });
              address.value = cart.address || '';
              place.append(h('label', { class: 'gx-place-write' }, h('span', {}, t('Ou écrivez votre adresse', 'Or write your address')), address));
            }
            where.push(place);
            where.push(h('div', { class: 'gx-step' }, h('h2', {}, t('Votre quartier', 'Your area'))),
              h('div', { class: 'qr-card gx-areas', role: 'radiogroup', 'aria-label': t('Zone de livraison', 'Delivery area') }, ...info.zones.map((z) => h('button', {
                class: `gx-area${cart.zoneId === z.id ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(cart.zoneId === z.id),
                onclick: () => { cart.zoneId = z.id; writeJson(cartKey, cart); draw(); },
              }, h('i', { 'aria-hidden': 'true' }), h('span', {}, h('b', {}, z.name), z.minutes ? h('small', {}, `~${info.prepMinutes + z.minutes}\u00a0min`) : null),
              h('em', {}, z.fee ? fmtMoney(z.fee) : t('Offerte', 'Free'))))));
          }
        } else if (mode === 'takeaway') {
          where.push(pickupCard({ ready: new Date(Date.now() + (info.prepMinutes || 20) * 60e3).toISOString(), minutes: info.prepMinutes || 20 }));
        }
      }

      // ---- Payment ----
      const offered = menu.payments || {};
      const allowCounter = mode === 'table' || (mode === 'takeaway' && info.payOnPickup) || !online;
      // A delivery paid at the till is cooked once paid: nobody leaves without paying.
      const tillFirst = mode === 'delivery' && allowCounter;
      const choices = [...(allowCounter ? ['counter'] : []), ...['mtn', 'airtel'].filter((k) => offered[k])];
      if (!choices.includes(cart.pay)) cart.pay = choices[0] || 'counter';
      const payTitle = { counter: mode !== 'takeaway' ? t('Payer sur place', 'Pay at the venue') : online ? t('Payer au retrait', 'Pay on pickup') : t('Au comptoir', 'At the counter'), mtn: 'MTN MoMo', airtel: 'Airtel Money' };
      const payHint = (k) => (k === 'counter'
        ? tillFirst ? t('À la caisse avant de partir : la préparation commence dès que c’est réglé.', 'At the till before you leave: preparation starts once it is paid.')
          : (mode === 'takeaway' ? t('Espèces ou mobile money au moment de récupérer votre commande.', 'Cash or mobile money when you collect your order.') : drinksOnly ? t('Espèces, carte ou mobile money, auprès du serveur.', 'Cash, card or mobile money, with your waiter.') : t('Espèces, carte ou mobile money, après le repas.', 'Cash, card or mobile money, after your meal.'))
        : t(`Directement sur le compte de ${offered[k].name}.`, `Straight into ${offered[k].name}’s account.`));
      const payHintEl = h('p', { class: 'gx-pay-hint' }, payHint(cart.pay));
      const payOption = (k) => h('label', { class: `qr-pay gx-pay pay-${k}` },
        h('input', { type: 'radio', name: 'pay', value: k, checked: k === cart.pay, onchange: () => { cart.pay = k; writeJson(cartKey, cart); payHintEl.textContent = payHint(k); } }),
        payLogo(k),
        h('span', {}, h('b', {}, payTitle[k]), h('small', {}, payHint(k))));

      const subtotal = cartTotal();
      const fee = feeNow();
      const total = subtotal + fee;
      const minOrder = online || mode === 'delivery' ? info.minOrder || 0 : 0;
      const below = minOrder && subtotal < minOrder;
      const tooFar = mode === 'delivery' && !!quoteNow()?.out;
      const short = cart.lines.some((l) => tooMany(productById.get(l.productId)));
      const confirm = h('button', { class: 'gx-bar-btn gx-confirm', type: 'button', disabled: !canOrder || below || !choices.length || tooFar || short },
        h('span', { class: 'gx-bar-label' }, away() && cart.pay !== 'counter' ? t('Commander et payer', 'Order and pay') : t('Envoyer ma commande', 'Send my order')), h('b', {}, fmtMoney(total)));
      confirm.onclick = () => submit(confirm);

      const n = cartCount();
      body.append(...[
        ...where,
        h('div', { class: 'gx-step' }, h('h2', {}, t('Votre commande', 'Your order')),
          mode === 'table' && menu.table ? h('span', { class: 'qr-table-badge' }, icon('table'), tableLabel(menu.table.name)) : null),
        lines,
        ideas.box,
        h('div', { class: 'gx-step' }, h('h2', {}, t('Vos coordonnées', 'Your details')), h('small', { class: 'muted' }, t('obligatoire', 'required'))),
        h('div', { class: 'qr-card qr-form gx-contact' },
          field(t('Prénom', 'First name'), name),
          field(t('Téléphone (pour vous joindre)', 'Phone (to reach you)'), phone),
          consent),
        h('div', { class: 'gx-step' }, h('h2', {}, t('Paiement', 'Payment'))),
        away() && !allowCounter ? h('p', { class: 'gx-hint' }, icon('lock'), t('Paiement d’avance : votre commande part en préparation dès que l’établissement a reçu votre paiement.', 'Paid in advance: your order is prepared as soon as the venue has received your payment.')) : null,
        choices.length ? h('div', { class: `qr-pays gx-pay-tiles n${choices.length}` }, ...choices.map(payOption)) : h('div', { class: 'qr-notice' }, t('Aucun moyen de paiement n’est disponible pour ce mode.', 'No payment method is available for this order type.')),
        choices.length ? payHintEl : null,
        h('div', { class: 'qr-card qr-summary gx-summary' },
          h('div', {}, h('span', {}, t(`Sous-total · ${n} article${n > 1 ? 's' : ''}`, `Subtotal · ${n} item${n > 1 ? 's' : ''}`)), h('span', {}, fmtMoney(subtotal))),
          mode === 'delivery' ? summaryDelivery(fee) : null,
          h('div', { class: 'qr-summary-total' }, h('span', {}, t('Total', 'Total')), h('b', {}, fmtMoney(total)))),
        short ? h('div', { class: 'qr-notice' }, t('Un article n’est plus disponible en quantité suffisante. Retirez-le ou réduisez la quantité pour commander.', 'One item is no longer available in this quantity. Remove it or lower the quantity to order.')) : null,
        below ? h('div', { class: 'qr-notice' }, t(`Minimum de commande : ${fmtMoney(minOrder)}. Ajoutez encore ${fmtMoney(minOrder - subtotal)}.`, `Minimum order: ${fmtMoney(minOrder)}. Add ${fmtMoney(minOrder - subtotal)} more.`)) : null,
        !venueOpen ? h('div', { class: 'qr-notice' }, online ? awayText() : t('La commande en ligne est fermée pour le moment.', 'Online ordering is closed right now.')) : null,
        ...sentSection(),
        h('div', { class: 'qr-bar gx-bar' }, confirm)].filter(Boolean));
    }
    draw();
  }

  /** "Delivery · ~2,4 km   1 500 F" in the order summary. */
  function summaryDelivery(fee) {
    if (byDistance()) {
      const q = quoteNow();
      return h('div', {}, h('span', {}, `${t('Livraison', 'Delivery')}${q ? ` · ~${fmtKm(q.km)}` : ''}`),
        h('span', {}, !q ? t('placez le point', 'place the pin') : q.out ? t('hors zone', 'out of range') : fee ? fmtMoney(fee) : t('Offerte', 'Free')));
    }
    const z = zoneOf();
    return h('div', {}, h('span', {}, `${t('Livraison', 'Delivery')}${z ? ` · ${z.name}` : ''}`), h('span', {}, z ? (fee ? fmtMoney(fee) : t('Offerte', 'Free')) : t('choisissez une zone', 'pick an area')));
  }

  async function submit(btn) {
    // Checked here so the guest sees what is missing, before the server says it.
    const miss = [];
    const noName = (cart.name || '').trim().length < 2;
    const noPhone = (cart.phone || '').replace(/\D/g, '').length < 6;
    if (noName) miss.push(t('votre prénom', 'your first name'));
    if (noPhone) miss.push(t('votre téléphone', 'your phone'));
    if (away()) {
      if (mode === 'delivery' && byDistance() && !cart.loc) { toast(t('Choisissez l’adresse de livraison sur la carte.', 'Choose the delivery address on the map.'), 'err'); return; }
      if (mode === 'delivery' && !byDistance() && !zoneOf()) miss.push(t('la zone de livraison', 'the delivery area'));
      if (mode === 'delivery' && ((cart.loc ? cart.landmark : cart.address) || '').trim().length < 5 && !(cart.loc && (cart.locLabel || '').length >= 3)) miss.push(byDistance() ? t('un repère pour le livreur', 'a landmark for the rider') : t('l’adresse', 'the address'));
    }
    if (miss.length) {
      // Show where: what is missing turns red, and the first one comes into view.
      const boxes = [...document.querySelectorAll('.gx-contact label')];
      [noName, noPhone].forEach((bad, i) => boxes[i]?.classList.toggle('is-missing', bad));
      const firstBad = boxes.find((x) => x.classList.contains('is-missing'));
      if (firstBad) { firstBad.scrollIntoView({ block: 'center', behavior: 'smooth' }); firstBad.querySelector('input').focus({ preventScroll: true }); }
      toast(t(`Il manque ${miss.join(', ')}.`, `Missing: ${miss.join(', ')}.`), 'err');
      return;
    }
    btn.disabled = true;
    // The same key is reused if the first attempt failed on the network: no duplicate order.
    const clientKey = localStorage.getItem(pendingKey) || randomKey();
    localStorage.setItem(pendingKey, clientKey);
    const items = cart.lines.map((l) => ({ productId: l.productId, qty: l.qty, note: l.note }));
    const customer = { name: (cart.name || '').trim(), phone: (cart.phone || '').trim(), smsConsent: !!cart.sms };
    const payload = away()
      ? { mode, clientKey, ...(online ? {} : { tableId, visit: pass }), payment: cart.pay, items, customer,
        ...(mode === 'delivery' ? { delivery: { ...(byDistance() ? {} : { zoneId: cart.zoneId }), address: ((cart.loc ? cart.landmark : cart.address) || '').trim(), ...(cart.loc ? { location: cart.loc, label: cart.locLabel || '' } : {}) } } : {}) }
      : { tableId, visit: pass, clientKey, customerName: customer.name, payment: cart.pay || 'counter', items, customer };
    try {
      const res = await fetch(`${api}/order`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        localStorage.removeItem(pendingKey);
        if (body?.error?.code === 'not_on_site') { // the scan is too old: the cart is kept, the page starts again
          toast(pickMsg(body.error.message), 'err');
          forgetVisit(cid);
          return renderPublicQr(root, [mod, cid, tableId, 'panier'], query, ctl);
        }
        if (['insufficient_stock', 'product_unavailable'].includes(body?.error?.code)) { // sold out meanwhile: the cart shows which one
          toast(t('Un article vient d’être épuisé. Vérifiez votre panier.', 'An item just sold out. Check your cart.'), 'err');
          btn.disabled = false;
          await refreshMenu({ now: true });
          return null;
        }
        throw new Error(pickMsg(body?.error?.message) || t('Erreur', 'Error'));
      }
      const list = myOrders().filter((o) => o.key !== body.trackingKey);
      list.unshift({ key: body.trackingKey, number: body.number, tableName: body.tableName, mode: body.batch.mode, at: body.batch.createdAt, total: body.batch.total });
      writeJson(ordersKey, list.slice(0, 20));
      cart.lines = [];
      saveCart();
      location.hash = `${home}/suivi/${enc(body.trackingKey)}?new=1`;
    } catch (err) {
      toast(err.message === 'Failed to fetch' ? t('Connexion perdue. Réessayez : votre commande ne sera pas envoyée deux fois.', 'Connection lost. Try again: your order will not be sent twice.') : err.message, 'err');
      btn.disabled = false;
    }
  }

  /* ============================== Confirmation + live follow-up ============================== */
  async function trackScreen(key) {
    const venueAt = info.place || info.origin;
    const ride = { failed: () => { if (lastShown) draw(lastShown); } }; // the rider on a map, kept while the screen redraws
    // What goes with this order, asked once. "Commander encore" starts a new order, so a delivery
    // (one more trip, one more fee) offers nothing here.
    const ideas = suggestions({ title: t('Pour compléter votre commande', 'Goes well with your order'), withCart: true });
    const offers = (o) => venueOpen && !['cancelled', 'served', 'delivered'].includes(o.status) && ['table', 'takeaway'].includes(o.mode || 'table');
    const body = h('main', { class: 'qr-main gx-track' }, loading());
    page.append(topBar(t('Ma commande', 'My order'), goBack), body);
    let finished = false;
    const momoOpen = (o) => o.payment.provider && o.payment.status !== 'confirmed' && !o.payment.paid;
    const isFinal = (o) => o.status === 'cancelled' || (['served', 'delivered'].includes(o.status) && !momoOpen(o));

    async function refresh() {
      if (finished) return;
      try {
        const res = await fetch(`${api}/track/${enc(key)}`, { cache: 'no-store' });
        const data = await res.json();
        if (!res.ok) throw new Error(pickMsg(data?.error?.message) || t('Commande introuvable', 'Order not found'));
        show(data);
      } catch (err) {
        if (!body.querySelector('.qr-track')) clear(body).append(h('div', { class: 'qr-empty' }, icon('receipt'), h('p', {}, err.message)));
      }
    }
    let closeSheet = null;
    let closeCancel = null;
    function show(o) {
      // Paid meanwhile (the till confirmed): the payment can no longer change.
      if (closeSheet && (o.payment.paid || ['cancelled', 'served', 'delivered', 'on_the_way'].includes(o.status))) closeSheet();
      // The kitchen started meanwhile: the guest can no longer cancel.
      if (closeCancel && !o.cancellable && o.status !== 'cancelled') { closeCancel(); toast(forPrep(o, t('La cuisine vient de commencer : adressez-vous au serveur.', 'The kitchen just started: please ask your waiter.')), 'err'); }
      keepImages(body, () => draw(o));
      ideas.restore();
      if (isFinal(o)) { finished = true; stopLive(); }
    }

    // Live updates: the server pushes each change (Server-Sent Events). The browser reconnects
    // on its own after a network drop; a slow poll only runs while the stream is down.
    let source = null;
    let poll = null;
    function startLive() {
      if (finished || source || typeof EventSource === 'undefined') return;
      source = new EventSource(`${api}/track/${enc(key)}/events`);
      source.addEventListener('order', (e) => { try { show(JSON.parse(e.data)); } catch { /* ignore a bad frame */ } });
      source.onopen = () => { if (poll) { clearInterval(poll); poll = null; } };
      source.onerror = () => {
        if (source?.readyState === EventSource.CLOSED) { source = null; setTimeout(startLive, 3000); }
        if (!poll && !finished) poll = setInterval(refresh, FALLBACK_POLL_MS);
      };
    }
    function stopLive() {
      if (source) { source.close(); source = null; }
      if (poll) { clearInterval(poll); poll = null; }
    }

    /** Bottom sheet to switch between counter, MTN and Airtel until the payment is confirmed. */
    function changePayment(current, o) {
      const offered = menu.payments || {};
      const counterOk = (o?.mode || 'table') === 'table' || !!o.fromTable || (o.mode === 'takeaway' && info.payOnPickup);
      const overlay = h('div', { class: 'qr-sheet-overlay', onclick: (e) => { if (e.target === overlay) close(); } });
      applyTheme(overlay, currentTheme(menu));
      // The phone's back button closes the sheet instead of leaving the page.
      history.pushState({ sheet: true }, '', location.href);
      const onPop = () => close(true);
      window.addEventListener('popstate', onPop);
      let closed = false;
      closeSheet = () => close();
      function close(fromBack) {
        if (closed) return;
        closed = true;
        closeSheet = null;
        leave(overlay);
        window.removeEventListener('popstate', onPop);
        if (!fromBack && history.state?.sheet) history.back();
      }
      async function choose(id) {
        if (id === current) return close();
        try {
          const res = await fetch(`${api}/track/${enc(key)}/payment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payment: id }) });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(pickMsg(data?.error?.message) || t('Erreur', 'Error'));
          close();
          show(data);
          toast(t('Mode de paiement modifié', 'Payment method changed'));
        } catch (err) { toast(err.message === 'Failed to fetch' ? t('Connexion perdue. Réessayez.', 'Connection lost. Try again.') : err.message, 'err'); }
      }
      const option = (id, title, hint, enabled) => h('button', { class: `qr-pay qr-pay-btn${id === current ? ' on' : ''}${enabled ? '' : ' off'}`, type: 'button', disabled: !enabled, onclick: () => choose(id) },
        h('span', { class: 'qr-pay-radio' }), h('span', {}, h('b', {}, title), h('small', {}, hint)));
      overlay.append(h('div', { class: 'qr-sheet gx-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Mode de paiement', 'Payment method') },
        h('button', { class: 'qr-sheet-close', type: 'button', 'aria-label': t('Fermer', 'Close'), onclick: () => close() }, icon('close')),
        h('div', { class: 'qr-sheet-body' },
          h('h2', {}, t('Comment voulez-vous payer ?', 'How do you want to pay?')),
          h('div', { class: 'qr-pays' },
            counterOk ? option('counter', o?.mode === 'takeaway' ? t('Payer au retrait', 'Pay on pickup') : t('Payer au comptoir', 'Pay at the counter'), o?.mode === 'delivery' ? t('À la caisse avant de partir : la préparation commence dès que c’est réglé.', 'At the till before you leave: preparation starts once it is paid.') : t('Espèces, carte ou mobile money à la caisse.', 'Cash, card or mobile money at the till.'), true) : null,
            option('mtn', 'MTN Mobile Money', offered.mtn ? t('Directement sur le compte de l’établissement.', 'Straight into the venue’s account.') : t('Non proposé ici', 'Not offered here'), !!offered.mtn),
            option('airtel', 'Airtel Money', offered.airtel ? t('Directement sur le compte de l’établissement.', 'Straight into the venue’s account.') : t('Non proposé ici', 'Not offered here'), !!offered.airtel)))));
      document.body.append(overlay);
    }
    /** Confirmation sheet, then cancel this submission (only while the kitchen has not started it). */
    function askCancel() {
      const overlay = h('div', { class: 'qr-sheet-overlay', onclick: (e) => { if (e.target === overlay) close(); } });
      applyTheme(overlay, currentTheme(menu));
      history.pushState({ sheet: true }, '', location.href);
      const onPop = () => close(true);
      window.addEventListener('popstate', onPop);
      let closed = false;
      closeCancel = () => close();
      function close(fromBack) {
        if (closed) return;
        closed = true;
        closeCancel = null;
        leave(overlay);
        window.removeEventListener('popstate', onPop);
        if (!fromBack && history.state?.sheet) history.back();
      }
      const yes = h('button', { class: 'qr-btn qr-btn-danger', type: 'button', onclick: async () => {
        yes.disabled = true;
        try {
          const res = await fetch(`${api}/track/${enc(key)}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(pickMsg(data?.error?.message) || t('Erreur', 'Error'));
          close();
          show(data);
          toast(t('Commande annulée', 'Order cancelled'));
        } catch (err) {
          yes.disabled = false;
          close();
          refresh();
          toast(err.message === 'Failed to fetch' ? t('Connexion perdue. Réessayez.', 'Connection lost. Try again.') : err.message, 'err');
        }
      } }, t('Oui, annuler', 'Yes, cancel'));
      overlay.append(h('div', { class: 'qr-sheet gx-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Annuler ma commande', 'Cancel my order') },
        h('button', { class: 'qr-sheet-close', type: 'button', 'aria-label': t('Fermer', 'Close'), onclick: () => close() }, icon('close')),
        h('div', { class: 'qr-sheet-body' },
          h('h2', {}, t('Annuler cette commande ?', 'Cancel this order?')),
          lastShown?.awaitingPayment
            ? h('p', { class: 'muted' }, forPrep(lastShown, t('Vous n’avez rien à payer : la commande n’est pas encore partie en cuisine.', 'You have nothing to pay: the order has not gone to the kitchen yet.')))
            : h('p', { class: 'muted' }, forPrep(lastShown, t('La cuisine ne l’a pas encore commencée. Une fois annulée, il faudra la refaire si vous changez d’avis.',
              'The kitchen has not started it yet. Once cancelled, you will need to order again if you change your mind.'))),
          lastShown?.awaitingPayment && lastShown.payment.provider ? h('div', { class: 'qr-notice' }, icon('bell'), h('span', {}, t('Vous avez déjà envoyé l’argent ? N’annulez pas : la caisse va le vérifier. En cas de doute, appelez l’établissement avec votre référence.',
            'Already sent the money? Do not cancel: the till will check it. If in doubt, call the venue with your reference.'))) : null,
          h('div', { class: 'qr-confirm-actions' },
            h('button', { class: 'qr-btn', type: 'button', onclick: () => close() }, t('Non, garder', 'No, keep it')), yes))));
      document.body.append(overlay);
    }
    /** Cancel button while the kitchen has not started; afterwards, a short note on who to ask. */
    function cancelArea(o) {
      if (['cancelled', 'served', 'ready', 'on_the_way', 'delivered'].includes(o.status)) return null;
      if (o.cancellable) return h('button', { class: 'gx-quiet qr-btn-cancel', type: 'button', onclick: askCancel }, t('Annuler la commande', 'Cancel the order'));
      if (o.status === 'preparing') return h('p', { class: 'muted small qr-cancel-note' }, online ? t('Commande en préparation : pour l’annuler, appelez l’établissement.', 'Being prepared: to cancel it, please call the venue.') : t('Commande en préparation : pour l’annuler, adressez-vous au serveur.', 'Being prepared: to cancel it, please ask your waiter.'));
      return null;
    }
    let lastShown = null;
    let asked = false;
    const changeBtn = (current) => h('button', { class: 'gx-btn-change gx-quiet', type: 'button', onclick: () => changePayment(current, lastShown) }, t('Payer autrement', 'Pay another way'));
    /** Last line of the ticket: how it is paid and where that stands. Tapped, it opens the other ways to pay. */
    function payRow(o, m) {
      const p = o.payment;
      const can = !p.provider && !p.paid && !['served', 'delivered'].includes(o.status) && Object.keys(menu.payments || {}).length;
      const inside = [payLogo(p.provider || 'counter'),
        h('span', { class: 'gx-pay-what' }, h('b', {}, p.provider ? p.label : m === 'takeaway' ? t('Au retrait', 'On pickup') : m === 'delivery' ? t('À la caisse', 'At the till') : t('Comptoir ou serveur', 'Counter or waiter')),
          h('small', { class: p.paid ? 'ok' : '' }, p.paid ? t('Payé', 'Paid') : p.provider ? t('En attente', 'Pending') : t('À régler', 'To pay')))];
      return can ? h('button', { class: 'gx-row gx-row-pay gx-btn-change', type: 'button', onclick: () => changePayment('counter', lastShown) }, ...inside, h('span', { class: 'gx-pay-change' }, t('Changer', 'Change'), icon('next')))
        : h('div', { class: 'gx-row gx-row-pay' }, ...inside, p.paid ? h('span', { class: 'gx-pay-ok' }, icon('check')) : null);
    }

    /** How to pay by MTN / Airtel, then the live state of the cashier's check. */
    function momoCard(p, served) {
      if (p.paid || p.status === 'confirmed') {
        return h('div', { class: 'qr-card qr-momo ok' }, h('span', { class: 'qr-done-mark' }, icon('check')),
          h('div', {}, h('b', {}, t('Paiement reçu', 'Payment received')), h('p', { class: 'muted small' }, p.status === 'confirmed'
            ? t(`${p.label} · ${fmtMoney(p.amount)} · réf. ${p.reference}. Merci !`, `${p.label} · ${fmtMoney(p.amount)} · ref. ${p.reference}. Thank you!`)
            : t('Réglée à la caisse. Merci !', 'Paid at the till. Thank you!'))));
      }
      const copyBtn = (text) => h('button', { class: 'qr-copy', type: 'button', onclick: async () => {
        try { await navigator.clipboard.writeText(text); toast(t('Copié', 'Copied')); } catch { /* old browser: the value is on screen */ }
      } }, t('Copier', 'Copy'));
      const row = (label, value, copy) => h('div', { class: 'qr-momo-row' }, h('span', { class: 'muted small' }, label), h('b', {}, value), copy ? copyBtn(copy) : h('span'));
      return h('div', { class: `qr-card qr-momo ${p.provider}` },
        h('h3', { class: 'gx-momo-head' }, payLogo(p.provider), t(`Payer par ${p.label}`, `Pay with ${p.label}`)),
        lastShown?.awaitingPayment ? h('p', { class: 'gx-hint' }, icon('lock'), forPrep(lastShown, t('Votre commande part en cuisine dès que le paiement est vérifié.', 'Your order goes to the kitchen as soon as the payment is checked.'))) : null,
        p.status === 'rejected' ? h('div', { class: 'qr-notice' }, t('La caisse n’a pas trouvé votre paiement. Vérifiez le numéro, le montant et la référence, ou adressez-vous au personnel.',
          'The till could not find your payment. Check the number, amount and reference, or ask the staff.')) : null,
        row(t('Numéro marchand', 'Merchant number'), p.merchant, p.merchant.replace(/\s+/g, '')),
        p.merchantName ? row(t('Nom du compte', 'Account name'), p.merchantName) : null,
        row(t('Montant', 'Amount'), fmtMoney(p.amount), String(p.amount)),
        row(t('Référence (motif)', 'Reference'), p.reference, p.reference),
        h('a', { class: `qr-btn qr-btn-lg pay-open ${p.provider}`, href: `tel:${p.ussd.replace(/#/g, '%23')}` }, icon('phone'), t(`Ouvrir ${p.label} (${p.ussd})`, `Open ${p.label} (${p.ussd})`)),
        h('ol', { class: 'qr-momo-steps small' },
          h('li', {}, t('Dans le menu, choisissez le paiement à un marchand.', 'In the menu, choose merchant payment.')),
          h('li', {}, t('Entrez le numéro marchand et le montant ci-dessus, puis la référence si on vous la demande.', 'Enter the merchant number and amount above, then the reference if asked.')),
          h('li', {}, t('Validez avec votre code secret. Gardez le SMS de confirmation.', 'Confirm with your PIN. Keep the confirmation SMS.'))),
        h('p', { class: 'qr-live' }, h('span', { class: 'qr-live-dot' }), t('En attente de vérification par la caisse…', 'Waiting for the till to check…')),
        served ? null : changeBtn(p.provider));
    }

    /** The order in the phone's notifications: followed even once the page is left. */
    function followRow(o, done) {
      if (o.mode === 'table' || !o.mode || done || o.status === 'cancelled' || o.awaitingPayment || !canFollow()) return null;
      const kept = 'sika-followed';
      if (readJson(kept, []).includes(key)) return h('div', { class: 'gx-follow on' }, icon('bell'), h('b', {}, t('Suivie dans vos notifications', 'Followed in your notifications')), icon('check'));
      const btn = h('button', { class: 'gx-follow', type: 'button', onclick: async () => {
        btn.disabled = true;
        try {
          await followOrder(api, key, `${location.pathname}${location.hash.split('?')[0]}`);
          localStorage.setItem(kept, JSON.stringify([...readJson(kept, []), key].slice(-20)));
          if (lastShown) draw(lastShown);
        } catch (err) { toast(err.message, 'err'); btn.disabled = false; }
      } }, icon('bell'), h('b', {}, t('Suivre dans les notifications', 'Follow in notifications')), h('span', {}, t('Activer', 'Turn on')));
      return btn;
    }

    function draw(o) {
      lastShown = o;
      if (!asked && offers(o)) { asked = true; ideas.load([...o.items, ...cart.lines].map((i) => i.productId)); }
      const m = o.mode || 'table';
      const steps = STEPS[m];
      const idx = stepIndex(o);
      const done = ['served', 'delivered'].includes(o.status);
      const justSent = query.new === '1';
      let [title, sub] = o.awaitingPayment
        ? !o.payment.provider ? [t('Passez à la caisse', 'Please go to the till'), forPrep(o, t(`Donnez le numéro ${o.number} et réglez ${fmtMoney(o.total)} : la cuisine commence dès que c’est payé, puis nous livrons.`, `Give the number ${o.number} and pay ${fmtMoney(o.total)}: the kitchen starts as soon as it is paid, then we deliver.`))]
        : [t('En attente de votre paiement', 'Waiting for your payment'), forPrep(o, t('Payez ci-dessous : la cuisine commence dès que le paiement est vérifié.', 'Pay below: the kitchen starts as soon as the payment is checked.'))]
        : (STATUS_TEXT[m][o.status] || STATUS_TEXT[m].received).map((x) => forPrep(o, t(...x)));
      if (m === 'delivery' && o.status === 'ready' && o.delivery?.rider) sub = t(`${o.delivery.rider}, votre livreur, va partir avec.`, `${o.delivery.rider}, your rider, is about to leave with it.`);
      // Estimated time for orders from the public page.
      let eta = null;
      if (m !== 'table' && !done && o.status !== 'cancelled' && !o.awaitingPayment) {
        const mins = (info.prepMinutes || 20) + (m === 'delivery' ? o.delivery?.minutes || (info.zones || []).find((z) => z.name === o.delivery?.zone)?.minutes || 0 : 0);
        const left = o.status === 'on_the_way' && o.delivery?.onTheWayAt && o.delivery.minutes;
        const live = o.status === 'on_the_way' ? tripNow(o.delivery, venueAt) : null;
        eta = fmtTime(new Date(live?.live && live.mins ? Date.now() + live.mins * 60e3 : left ? new Date(o.delivery.onTheWayAt).getTime() + o.delivery.minutes * 60e3 : new Date(o.createdAt).getTime() + mins * 60e3).toISOString());
      }
      // A delivery with a point on the map: the map comes first, the rest slides over it.
      const onMap = m === 'delivery' && o.delivery && !done && o.status !== 'cancelled' && !o.awaitingPayment && !ride.off && !!(o.delivery.location || o.delivery.riderAt);
      if (m === 'delivery' && o.status === 'on_the_way') {
        const trip = tripNow(o.delivery, venueAt);
        if (onMap) title = trip.title;
        sub = null;
      }
      // On the way, the bubble on the map gives the time left: the card does not say it twice.
      const riding = m === 'delivery' && o.status === 'on_the_way';
      const onBubble = riding && onMap && !!o.delivery.location && !!(o.delivery.riderAt || venueAt);
      const place = m === 'delivery' ? t('Livraison', 'Delivery') : m === 'takeaway' ? t('À emporter', 'Takeaway') : tableLabel(o.tableName);
      const statusIcon = o.status === 'cancelled' ? 'close' : done ? 'check' : o.awaitingPayment ? (o.payment.provider ? 'mobile' : 'cash') : m === 'delivery' && o.status === 'on_the_way' ? 'scooter' : o.status === 'ready' ? (m === 'takeaway' ? 'bag' : 'bell') : o.prep === 'bar' ? 'cocktail' : 'kitchen';

      const thanks = done && o.payment.paid;

      // The coloured tracking card stays on screen from start to finish and turns green once served.
      body.classList.toggle('has-ride', onMap);
      // The map stays where it is: taken out and put back, it would drop the gesture being made on it.
      const map = onMap ? rideMap(ride, o, venueAt) : null;
      if (map?.parentNode === body) { for (const n of [...body.childNodes]) if (n !== map) n.remove(); } else { clear(body); if (map) body.append(map); }
      body.append(h('div', { class: `qr-track${thanks ? ' is-thanks' : ''}` },
        h('section', { class: `gx-status-card${done ? ' is-end' : ''}${riding ? ' is-ride' : ''} s-${o.awaitingPayment ? 'pay' : o.status}` },
          h('div', { class: 'gx-status-head' }, h('span', { class: 'gx-status-place' }, icon(m === 'delivery' ? 'scooter' : m === 'takeaway' ? 'bag' : 'dining'), place),
            !done && o.status !== 'cancelled' ? h('span', { class: 'gx-status-live' }, h('span', { class: 'qr-live-dot' }), t('En direct', 'Live')) : null),
          onBubble ? null : h('div', { class: 'gx-status-top' },
            h('div', {}, justSent && o.status === 'received' && !o.awaitingPayment ? h('small', { class: 'gx-kicker gx-sent-pop' }, h('span', { class: 'gx-sent-check', 'aria-hidden': 'true' }), t('Commande envoyée !', 'Order sent!')) : null,
              h('h2', {}, o.status === 'cancelled' ? (o.refund ? t('Annulée par le restaurant', 'Cancelled by the venue') : t('Commande annulée', 'Order cancelled')) : title),
              riding ? null : h('p', {}, o.status === 'cancelled' ? (o.refund ? refundNote(o.refund) : o.cancelledByGuest ? t('Vous avez annulé cette commande. Rien ne vous sera facturé.', 'You cancelled this order. You will not be charged.') : o.expiredUnpaid ? o.payment.provider ? t('Annulée automatiquement : le paiement Mobile Money n’a pas été reçu à temps. Si vous avez payé, appelez l’établissement avec votre référence.', 'Cancelled automatically: the mobile money payment did not arrive in time. If you paid, call the venue with your reference.') : t('Annulée automatiquement : elle n’a pas été réglée à la caisse à temps.', 'Cancelled automatically: it was not paid at the till in time.') : t('Adressez-vous à l’établissement.', 'Please contact the venue.')) : sub)),
            riding ? null : h('span', { class: `gx-status-ico${!done && o.status !== 'cancelled' ? ' live' : ''}` }, icon(statusIcon))),
          o.status === 'cancelled' || done ? null : m === 'delivery' && o.status === 'on_the_way' ? tripLine(o.delivery, venueAt) : h('ol', { class: 'gx-steps gx-steps-live', style: { gridTemplateColumns: `repeat(${steps.length}, 1fr)` } }, ...steps.map((s, i) => {
            const st = i < idx || done ? 'done' : i === idx && !o.awaitingPayment ? 'now' : '';
            const nowIcon = i === 0 ? 'receipt' : i === 1 ? (o.prep === 'bar' ? 'cocktail' : 'kitchen') : i === steps.length - 1 ? 'check' : m === 'delivery' ? (i === 2 ? 'bag' : 'scooter') : m === 'takeaway' ? 'bag' : 'bell';
            return h('li', { class: st }, h('span', { class: 'gx-dot' }, st === 'done' ? icon('check') : st === 'now' ? icon(nowIcon) : null), h('span', {}, forPrep(o, t(...s))));
          })),
          h('div', { class: 'gx-status-foot' },
            h('div', {}, h('small', {}, t('Commande', 'Order')), h('b', {}, o.number)),
            h('div', {}, h('small', {}, !eta ? t('Envoyée à', 'Sent at') : m === 'delivery' ? t('Arrivée vers', 'Arrives around') : t('Prête vers', 'Ready around')), h('b', {}, eta || fmtTime(o.createdAt)))),
        ),
        followRow(o, done),
        done ? reviewArea(o, key, (data) => draw(data)) : null,
        o.payment.provider && o.status !== 'cancelled' && !o.payment.paid ? momoCard(o.payment, done) : null,
        m === 'delivery' && o.delivery ? sec(t('Livraison', 'Delivery')) : null,
        m === 'delivery' && o.delivery ? h('div', { class: 'qr-card gx-delivery' },
          h('div', { class: 'gx-delivery-row' }, icon('pin'), h('div', {}, h('small', { class: 'muted' }, t('Livraison à', 'Delivering to')), h('b', {}, o.delivery.label || o.delivery.address || o.delivery.zone || (o.delivery.distanceKm ? `~${fmtKm(o.delivery.distanceKm)}` : t('votre position', 'your location'))), o.delivery.landmark ? h('p', {}, o.delivery.landmark) : null)),
          o.delivery.rider && ['on_the_way', 'delivered'].includes(o.status) ? h('div', { class: 'gx-delivery-row' }, icon('scooter'), h('div', {}, h('small', { class: 'muted' }, t('Votre livreur', 'Your rider')), h('b', {}, o.delivery.rider))) : null,
          o.status === 'on_the_way' && !o.delivery.riderAt ? h('p', { class: 'gx-live-note' }, t('Position estimée : votre livreur ne partage pas la sienne pour le moment.', 'Estimated position: your rider is not sharing theirs right now.')) : null,
          menu.company.phone && o.status !== 'delivered' ? h('div', { class: 'gx-delivery-row' }, icon('building'), h('div', {}, h('small', { class: 'muted' }, t('Préparée par', 'Prepared by')), h('b', {}, menu.company.name)),
            h('a', { class: 'gx-round-call', 'aria-label': t(`Appeler ${menu.company.name}`, `Call ${menu.company.name}`), href: `tel:${menu.company.phone.replace(/\s+/g, '')}` }, icon('call'))) : null) : null,
        m === 'takeaway' && !done && o.status !== 'cancelled' ? sec(t('Retrait', 'Pickup')) : null,
        m === 'takeaway' && !done && o.status !== 'cancelled' ? pickupCard({ ready: eta || o.createdAt, minutes: 0, isReady: o.status === 'ready', at: eta }) : null,
        // "Ma commande": one line per item (quantity, name, status pill, price), then the total on its own line.
        sec(thanks ? t('Votre reçu', 'Your receipt') : t('Ma commande', 'My order')),
        h('div', { class: 'qr-card gx-receipt gx-rows' },
          ...o.items.map((i) => {
            const photo = productById.get(i.productId)?.photo;
            return h('div', { class: 'gx-row gx-row-item' },
              h('div', { class: 'gx-row-main' },
                photo ? h('span', { class: 'gx-row-thumb' }, h('img', { src: photo, alt: '', loading: 'lazy' }), h('i', {}, `${i.qty}×`)) : h('span', { class: 'gx-qty' }, `${i.qty}×`),
                h('div', {}, h('b', {}, i.name), i.note ? h('div', { class: 'qr-line-note' }, i.note) : null,
                  o.status !== 'cancelled' && !o.awaitingPayment && !done ? h('span', { class: `qr-item-status s-${i.status}` }, i.status === 'ready' ? '✓ ' : null, forPrep({ prep: DRINKS.has(productById.get(i.productId)?.kind) ? 'bar' : '' }, t(...ITEM_STATUS[i.status] || ['', '']))) : null)),
              h('div', { class: 'gx-row-side' }, h('b', {}, fmtMoney(i.qty * i.unitPrice)),
                i.off ? h('small', { class: 'gx-cut' }, `${cutLabel(i.discount, i.qty)} − ${fmtMoney(i.off)}`) : null));
          }),
          o.discount?.amount ? h('div', { class: 'gx-row' }, h('span', {}, cutLabel(o.discount)), h('b', { class: 'gx-cut' }, `− ${fmtMoney(o.discount.amount)}`)) : null,
          o.delivery ? h('div', { class: 'gx-row' }, h('span', {}, [t('Livraison', 'Delivery'), o.delivery.zone || (o.delivery.distanceKm ? `~${fmtKm(o.delivery.distanceKm)}` : '')].filter(Boolean).join(' · ')), h('b', {}, o.delivery.fee ? fmtMoney(o.delivery.fee) : t('Offerte', 'Free'))) : null,
          h('div', { class: 'gx-row gx-row-total' }, h('span', {}, o.status === 'cancelled' ? t('Total', 'Total') : o.payment.paid ? t('Montant payé', 'Amount paid') : t('À payer', 'To pay')), h('b', {}, fmtMoney(o.total))),
          // How it is paid and where that stands, on the same ticket.
          o.status === 'cancelled' ? null : payRow(o, m)),
        offers(o) ? ideas.box : null,
        h('div', { class: 'gx-after' },
          h('button', { class: 'qr-btn qr-btn-primary', type: 'button', onclick: () => go() }, icon('plus'), t('Commander encore', 'Order more')),
          h('div', { class: 'gx-after-links' }, h('button', { class: 'gx-quiet', type: 'button', onclick: () => go('commandes') }, t('Mes commandes', 'My orders')), cancelArea(o)))));
    }

    await refresh();
    startLive();
    // Put away while an order runs: it shows in the notifications at once, when the guest follows it.
    const away = () => { if (document.hidden && lastShown && !finished && readJson('sika-followed', []).includes(key)) leaveOrder(api, key); };
    document.addEventListener('visibilitychange', away);
    ctl.onLeave(() => { document.removeEventListener('visibilitychange', away); finished = true; stopLive(); ride.stop?.(); });
    // The run moves on with time, even when the rider's phone sends nothing.
    ctl.every(() => { if (lastShown?.status === 'on_the_way' && !body.contains(document.activeElement)) keepImages(body, () => draw(lastShown)); }, 20_000);
    // Refresh at once when the guest comes back to the page (phone unlocked, tab switched).
    const onVisible = () => { if (document.visibilityState === 'visible') { refresh(); startLive(); } };
    document.addEventListener('visibilitychange', onVisible);
    ctl.onLeave(() => document.removeEventListener('visibilitychange', onVisible));
  }

  /* ============================== Orders from this phone ============================== */
  async function ordersScreen() {
    const body = h('main', { class: 'qr-main' });
    page.append(topBar(t('Mes commandes', 'My orders'), goBack), body);
    const list = myOrders();
    if (!list.length) {
      body.append(h('div', { class: 'qr-empty' }, icon('receipt'), h('p', {}, t('Aucune commande depuis ce téléphone.', 'No orders from this phone yet.'))));
      return;
    }
    body.append(h('div', { class: 'gx-sent-list' }, ...sentOrders(list)));
  }

  /* ---------- Reviews ---------- */
  async function loadReviews(force = false) {
    if (reviewsCache && reviewsCache.cid === cid && !force) return reviewsCache;
    try {
      const res = await fetch(`${api}/reviews`, { cache: 'no-store' });
      if (!res.ok) return null;
      reviewsCache = { ...(await res.json()), cid };
      return reviewsCache;
    } catch { return null; }
  }
  function stars(value, size = '') {
    const full = Math.round(Number(value) || 0);
    return h('span', { class: `qr-stars ${size}`.trim(), 'aria-label': t(`${fmtRating(value)} sur 5`, `${fmtRating(value)} out of 5`) },
      ...[1, 2, 3, 4, 5].map((i) => h('span', { class: i <= full ? 'on' : '' }, '★')));
  }
  function fmtRating(v) { return (Number(v) || 0).toLocaleString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); }
  function fmtAgo(iso) {
    const d = Math.floor((Date.now() - new Date(iso)) / 86400000);
    if (d <= 0) return t('Aujourd’hui', 'Today');
    if (d === 1) return t('Hier', 'Yesterday');
    if (d < 30) return t(`Il y a ${d} jours`, `${d} days ago`);
    return new Date(iso).toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function reviewCard(r, { compact = false } = {}) {
    const name = r.name || t('Client', 'Guest');
    return h('article', { class: `qr-review${compact ? ' compact' : ''}` },
      h('div', { class: 'qr-review-head' },
        h('span', { class: 'qr-avatar' }, name.slice(0, 1).toUpperCase()),
        h('div', {}, h('b', {}, name), h('small', {}, fmtAgo(r.createdAt))),
        stars(r.rating, 'sm')),
      r.comment ? h('p', {}, r.comment) : null,
      r.reply && !compact ? h('div', { class: 'qr-reply' }, h('b', {}, t(`Réponse de ${menu.company.name}`, `Reply from ${menu.company.name}`)), h('p', {}, r.reply.text)) : null);
  }
  async function reviewsScreen() {
    const body = h('main', { class: 'qr-main' }, loading());
    page.append(topBar(t('Avis des clients', 'Guest reviews'), goBack), body);
    const rv = await loadReviews(true);
    if (!rv || !rv.count) {
      clear(body).append(h('div', { class: 'qr-empty' }, icon('star'), h('p', {}, drinksOnly ? t('Aucun avis pour l’instant. Après votre commande, vous pourrez donner le vôtre depuis le suivi.', 'No reviews yet. After your order, you can leave yours from the tracking page.') : t('Aucun avis pour l’instant. Après votre repas, vous pourrez donner le vôtre depuis le suivi de commande.', 'No reviews yet. After your meal, you can leave yours from the order tracking page.'))));
      return;
    }
    const max = Math.max(...rv.distribution, 1);
    clear(body).append(
      h('div', { class: 'qr-card qr-rating-summary' },
        h('div', { class: 'qr-rating-big' }, h('b', {}, fmtRating(rv.average)), stars(rv.average), h('small', {}, t(`${rv.count} avis`, `${rv.count} review${rv.count > 1 ? 's' : ''}`))),
        h('div', { class: 'qr-rating-bars' }, ...[5, 4, 3, 2, 1].map((n) => h('div', { class: 'qr-rating-bar' },
          h('span', {}, `${n}★`), h('i', {}, h('span', { style: { width: `${(rv.distribution[n - 1] / max) * 100}%` } })), h('small', {}, String(rv.distribution[n - 1])))))),
      h('div', { class: 'qr-review-list' }, ...rv.items.map((r) => reviewCard(r))));
  }

  /** Review form on the tracking page, only once the order was served (or handed over). */
  function reviewArea(o, key, onDone) {
    if (o.review) {
      return h('div', { class: 'qr-card qr-review-done' }, stars(o.review.rating),
        h('b', {}, t('Merci pour votre avis !', 'Thank you for your review!')),
        o.review.comment ? h('p', {}, `« ${o.review.comment} »`) : null);
    }
    if (!o.canReview) return null;
    let rating = 0;
    const pick = h('div', { class: 'qr-star-pick', role: 'radiogroup', 'aria-label': t('Votre note', 'Your rating') });
    const hint = h('small', { class: 'qr-star-hint', 'aria-live': 'polite' }, menu.company.name);
    const words = ['', t('Décevant', 'Disappointing'), t('Moyen', 'Average'), t('Bien', 'Good'), t('Très bien', 'Very good'), t('Excellent !', 'Excellent!')];
    const drawStars = () => clear(pick).append(...[1, 2, 3, 4, 5].map((i) => h('button', {
      type: 'button', class: i <= rating ? 'on' : '', role: 'radio', 'aria-checked': String(i === rating), 'aria-label': `${i}`,
      onclick: () => { rating = i; hint.textContent = words[i]; drawStars(); pick.children[i - 1].focus({ preventScroll: true }); send.disabled = false; more.hidden = false; },
    }, icon('star'))));
    drawStars();
    const comment = h('textarea', { rows: 3, maxlength: 600, 'aria-label': t('Votre avis', 'Your review'), placeholder: drinksOnly ? t('Un mot sur le service, l’ambiance… (facultatif)', 'A word on the service, the atmosphere… (optional)') : t('Un mot sur les plats, le service, l’ambiance… (facultatif)', 'A word on the food, service, atmosphere… (optional)') });
    const name = h('input', { maxlength: 40, placeholder: t('Votre prénom', 'Your first name'), value: o.customerName || '' });
    const send = h('button', { class: 'qr-btn qr-btn-primary', type: 'button', disabled: true }, t('Publier mon avis', 'Post my review'));
    send.onclick = async () => {
      send.disabled = true;
      try {
        const res = await fetch(`${api}/track/${enc(key)}/review`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rating, comment: comment.value, name: name.value }) });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(pickMsg(data?.error?.message) || t('Erreur', 'Error'));
        reviewsCache = null;
        toast(t('Merci pour votre avis !', 'Thank you for your review!'));
        onDone(data);
      } catch (err) {
        send.disabled = false;
        toast(err.message === 'Failed to fetch' ? t('Connexion perdue. Réessayez.', 'Connection lost. Try again.') : err.message, 'err');
      }
    };
    // The words come once a star is chosen: until then, one question and five stars.
    const more = h('div', { class: 'gx-review-more', hidden: true }, comment,
      h('label', { class: 'gx-review-name' }, h('span', {}, t('Signé', 'Signed')), name), send);
    return h('div', { class: 'qr-card qr-review-form' },
      h('h3', {}, drinksOnly ? t('Comment s’est passée votre soirée ?', 'How was your evening?') : t('Comment s’est passé votre repas ?', 'How was your meal?')),
      pick, hint, more);
  }

  function topBar(title, onBack, { cart: withCart = true } = {}) {
    return h('header', { class: 'qr-topbar gx-topbar' },
      h('button', { class: 'qr-back', type: 'button', 'aria-label': t('Retour', 'Back'), onclick: onBack }, icon('back')),
      h('div', { class: 'qr-topbar-title' }, h('b', {}, title), h('small', {}, menu.company.name)),
      // The language is chosen on the venue's home page only.
      withCart ? h('div', { class: 'qr-top-actions' }, cartButton()) : null);
  }

  /** Cart icon with the number of items, on every screen of the journey. */
  function cartButton(cls = 'qr-cart-btn') {
    const badge = h('span', { class: 'qr-cart-count' });
    const btn = h('button', { class: `${cls} gx-cart`, type: 'button', 'aria-label': t('Mon panier', 'My cart'), onclick: () => go('panier') }, icon('cart'), badge);
    cartBadges.push(badge);
    refreshCartBadges();
    return btn;
  }
  function refreshCartBadges() {
    const n = cartCount();
    for (const b of cartBadges) { b.textContent = n ? String(n) : ''; b.hidden = !n; }
  }

  /** Orders sent from this phone (last 12 hours), with their live status and payment. */
  function sentOrders(list) {
    return list.map((o) => {
      const status = h('span', { class: 'qr-item-status' }, '…');
      const what = h('p', { class: 'gx-ord-what' }, '\u00a0');
      const pics = h('span', { class: 'gx-ord-pics' }, icon(o.mode === 'delivery' ? 'scooter' : o.mode === 'takeaway' ? 'bag' : 'dining'));
      const line = h('div', { class: 'gx-ord-steps', hidden: true });
      const pay = h('span', {});
      const where = o.mode === 'delivery' ? t('Livraison', 'Delivery') : o.mode === 'takeaway' ? t('À emporter', 'Takeaway') : tableLabel(o.tableName);
      const today = new Date(o.at).toDateString() === new Date().toDateString();
      const when = today ? fmtTime(o.at) : new Date(o.at).toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'short' });
      const row = h('button', { class: 'qr-card gx-ord', type: 'button', onclick: () => go(`suivi/${enc(o.key)}`) },
        h('div', { class: 'gx-ord-top' }, pics, h('div', {}, h('b', {}, o.number), h('small', {}, `${where} · ${when}`)), status),
        what, line,
        h('div', { class: 'gx-ord-foot' }, pay, h('b', {}, fmtMoney(o.total))));
      fetch(`${api}/track/${enc(o.key)}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => {
        if (!d) { status.textContent = '—'; what.remove(); return; }
        const m = d.mode || 'table';
        const items = d.items.filter((i) => i.status !== 'cancelled' || d.status === 'cancelled');
        const over = ['served', 'delivered', 'cancelled'].includes(d.status);
        status.textContent = d.status === 'cancelled' ? t('Annulée', 'Cancelled') : d.awaitingPayment ? t('À payer', 'To pay') : forPrep(d, t(...STEPS[m][stepIndex(d)]));
        status.className = `qr-item-status s-${d.status}`;
        const photos = [...new Set(items.map((i) => productById.get(i.productId)?.photo).filter(Boolean))].slice(0, 1);
        if (photos.length) pics.replaceChildren(...photos.map((src) => h('img', { src, alt: '' })));
        what.textContent = items.map((i) => `${i.qty}× ${i.name}`).join(', ');
        if (!over && !d.awaitingPayment) {
          line.hidden = false;
          line.replaceChildren(...STEPS[m].map((_, i) => h('i', { class: i < stepIndex(d) ? 'done' : i === stepIndex(d) ? 'now' : '' })));
        }
        const p = d.payment;
        pay.textContent = d.status === 'cancelled' ? '' : p.paid ? t('Payée', 'Paid')
          : p.provider ? (p.status === 'rejected' ? t(`${p.label} : paiement non trouvé`, `${p.label}: payment not found`) : t(`${p.label} : en attente de vérification`, `${p.label}: waiting for check`))
            : m === 'takeaway' ? t('À régler au retrait', 'To pay on pickup') : t('À régler au comptoir', 'To pay at the counter');
      }).catch(() => { status.textContent = '—'; });
      return row;
    });
  }
}

/** A QR code of a demo copy that was deleted: say so kindly (no link out: the journey stays closed). */
function demoEnded(root) {
  clear(root).append(h('div', { class: 'qr-page' }, h('div', { class: 'qr-empty qr-ended' }, icon('sparkle'),
    h('h2', {}, t('Cette démo est terminée', 'This demo is over')),
    h('p', { class: 'muted' }, t('Chaque démo Sika dure quelques heures. Demandez un nouveau QR code à la personne qui vous la présente.',
      'Each Sika demo lasts a few hours. Ask the person showing it for a new QR code.')))));
}

function fatal(root, message, online = false) {
  clear(root).append(h('div', { class: 'qr-page' }, h('div', { class: 'qr-empty', style: { paddingTop: '5rem' } }, icon('lock'),
    h('p', {}, h('b', {}, message)),
    h('p', { class: 'muted' }, online
      ? t('Vérifiez l’adresse de la page, ou contactez directement l’établissement.', 'Check the page address, or contact the venue directly.')
      : t('Scannez à nouveau le QR code posé sur votre table. S’il ne fonctionne toujours pas, un membre du personnel peut prendre votre commande.',
        'Scan the QR code on your table again. If it still does not work, a member of staff can take your order.')),
    h('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, t('Réessayer', 'Try again')))));
}

const REFUND_WHY = {
  dish_unavailable: ['un plat n’est plus disponible', 'a dish is no longer available'],
  no_rider: ['aucun livreur n’est disponible', 'no rider is available'],
  unreachable: ['nous n’avons pas pu vous joindre', 'we could not reach you'],
};
/** The venue cancelled a paid order and sent the money back. */
function refundNote(r) {
  const why = REFUND_WHY[r.reason] ? t(...REFUND_WHY[r.reason]) : r.note;
  return h('span', {},
    r.method === 'cash' ? t(`Remboursement de ${fmtMoney(r.amount)} remis en espèces`, `Refund of ${fmtMoney(r.amount)} given in cash`)
      : t(`Remboursement de ${fmtMoney(r.amount)} envoyé par Mobile Money`, `Refund of ${fmtMoney(r.amount)} sent by mobile money`),
    r.reference ? ` (${t('réf.', 'ref.')} ${r.reference})` : '', '. ',
    why ? `${t('Motif', 'Reason')} : ${why}.` : '');
}
