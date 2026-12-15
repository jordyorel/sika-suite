// Guest ordering journey reached by scanning a table's QR code. No account required.
// URL: #/qr/<module>/<companyId>/<tableId>[/<screen>[/<key>]]
//   (home)            establishment page + menu
//   /panier           cart, payment choice and confirmation
//   /suivi/<key>      confirmation and live follow-up of one submitted order
//   /commandes        orders sent from this phone
// The journey is closed: no link ever leads to the SIKA SUITE home page or sign-in.
import { state, t, fmtMoney, fmtTime, setLang, pickMsg } from '../core.js';
import { h, icon, clear, loading, langSwitch, toast } from '../ui.js';
import { applyTheme } from '../theme.js';

const FALLBACK_POLL_MS = 15_000; // only used when the live stream is unavailable
const MENU_TTL = 30_000;
let menuCache = null; // { key, at, data }
let reviewsCache = null; // latest reviews of the venue being shown

const enc = encodeURIComponent;
const readJson = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const writeJson = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or disabled */ } };

/** Random key that identifies one submission (works on plain http, unlike crypto.randomUUID). */
function randomKey() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const STEPS = [
  { id: 'received', fr: 'Reçue', en: 'Received' },
  { id: 'preparing', fr: 'En cuisine', en: 'Cooking' },
  { id: 'ready', fr: 'Prête', en: 'Ready' },
  { id: 'served', fr: 'Servie', en: 'Served' },
];
const ITEM_STATUS = {
  new: ['Reçu', 'Received'], preparing: ['En préparation', 'Preparing'], ready: ['Prêt', 'Ready'],
  served: ['Servi', 'Served'], cancelled: ['Annulé', 'Cancelled'],
};
const STATUS_TEXT = {
  received: ['Votre commande est arrivée en cuisine.', 'Your order has reached the kitchen.'],
  preparing: ['Votre commande est en préparation.', 'Your order is being prepared.'],
  ready: ['C’est prêt : le personnel arrive à votre table.', 'It’s ready: staff are on their way to your table.'],
  served: ['Bon appétit !', 'Enjoy your meal!'],
  cancelled: ['Cette commande a été annulée. Adressez-vous au personnel.', 'This order was cancelled. Please ask the staff.'],
};

// Live preview from the "Apparence" settings page (same origin only): the page re-themes itself.
let previewTheme = null;
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.data?.type !== 'sika-theme') return;
  previewTheme = e.data.theme || null;
  document.querySelectorAll('.qr-page, .qr-sheet-overlay').forEach((el) => applyTheme(el, previewTheme));
});
const currentTheme = (menu) => previewTheme || menu.company.theme || { primary: menu.company.accentColor };

export async function renderPublicQr(root, parts, query, ctl) {
  const [mod, cid, tableId, screen = '', arg = ''] = parts;
  root.dataset.view = 'public';
  if (!mod || !cid || !tableId) return fatal(root, t('Lien invalide. Scannez à nouveau le QR code de votre table.', 'Invalid link. Please scan your table’s QR code again.'));

  const home = `#/qr/${enc(mod)}/${enc(cid)}/${enc(tableId)}`;
  const go = (sub = '') => { location.hash = sub ? `${home}/${sub}` : home; };
  const rerender = () => renderPublicQr(root, parts, query, ctl);
  const changeLang = (code) => { setLang(code); rerender(); };
  const api = `/api/public/${enc(mod)}/${enc(cid)}`;

  if (!menuCache || menuCache.key !== `${mod}/${cid}/${tableId}` || Date.now() - menuCache.at > MENU_TTL) {
    clear(root).append(h('div', { class: 'qr-page' }, loading()));
    try {
      const res = await fetch(`${api}/menu?table=${enc(tableId)}`);
      const body = await res.json();
      if (!res.ok) throw new Error(pickMsg(body?.error?.message) || t('Erreur', 'Error'));
      menuCache = { key: `${mod}/${cid}/${tableId}`, at: Date.now(), data: body };
    } catch (err) {
      return fatal(root, err.message === 'Failed to fetch' ? t('Connexion impossible. Vérifiez votre réseau puis réessayez.', 'Cannot connect. Check your network and try again.') : err.message);
    }
  }
  const menu = menuCache.data;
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
  const saveCart = () => { writeJson(cartKey, cart); localStorage.removeItem(pendingKey); refreshCartBadges(); };
  const cartCount = () => cart.lines.reduce((s, l) => s + l.qty, 0);
  const cartTotal = () => cart.lines.reduce((s, l) => s + l.qty * (productById.get(l.productId)?.price || 0), 0);
  const myOrders = () => readJson(ordersKey, []);
  const recentOrders = () => myOrders().filter((o) => Date.now() - new Date(o.at).getTime() < 12 * 3600e3);
  const cartBadges = [];

  const page = h('div', { class: 'qr-page' });
  applyTheme(page, currentTheme(menu));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', currentTheme(menu).primary || '#6D28D9');
  clear(root).append(page);
  window.scrollTo(0, 0);

  if (screen === 'panier') return cartScreen();
  if (screen === 'suivi' && arg) return trackScreen(arg);
  if (screen === 'commandes') return ordersScreen();
  if (screen === 'avis') return reviewsScreen();
  return homeScreen();

  /* ============================== Establishment + menu ============================== */
  function homeScreen() {
    const c = menu.company;
    // Cover band with the actions, then the venue's card overlapping it: logo, name, table, details.
    const hero = h('header', { class: `qr-hero${c.cover ? ' has-cover' : ''}` },
      c.cover ? h('img', { class: 'qr-cover', src: c.cover, alt: '' }) : null,
      h('div', { class: 'qr-hero-top' },
        myOrders().length ? h('button', { class: 'qr-pill', type: 'button', onclick: () => go('commandes') }, icon('receipt'), t('Mes commandes', 'My orders')) : h('span'),
        h('div', { class: 'qr-top-actions' }, langSwitch(changeLang), cartButton())));
    const identity = h('section', { class: 'qr-identity' },
      c.logo ? h('img', { class: 'qr-logo', src: c.logo, alt: c.name }) : h('div', { class: 'qr-logo qr-logo-text' }, (c.name || '?').slice(0, 1).toUpperCase()),
      menu.table ? h('span', { class: 'qr-table-badge' }, icon('table'), `${t('Table', 'Table')} ${menu.table.name}`) : null,
      h('h1', {}, c.name),
      menu.rating?.count ? h('button', { class: 'qr-rating', type: 'button', onclick: () => go('avis') },
        stars(menu.rating.average), h('b', {}, fmtRating(menu.rating.average)),
        h('span', {}, t(`${menu.rating.count} avis`, `${menu.rating.count} review${menu.rating.count > 1 ? 's' : ''}`))) : null,
      c.description ? h('p', { class: 'qr-desc' }, c.description) : null,
      (c.hours || c.address || c.phone) ? h('ul', { class: 'qr-facts' },
        c.hours ? h('li', {}, icon('clock'), h('span', {}, c.hours)) : null,
        c.address ? h('li', {}, icon('home'), h('span', {}, c.address)) : null,
        c.phone ? h('li', {}, icon('phone'), h('a', { href: `tel:${c.phone.replace(/\s+/g, '')}` }, c.phone)) : null) : null);
    const info = null;

    const closed = !menu.ordering ? h('div', { class: 'qr-notice' }, icon('bell'),
      t('La commande en ligne est fermée pour le moment. Consultez la carte et appelez un serveur pour commander.', 'Online ordering is closed right now. Browse the menu and call a waiter to order.')) : null;

    let activeCat = 'all';
    let search = '';
    const searchInput = h('input', { type: 'search', placeholder: t('Rechercher un plat, une boisson…', 'Search a dish, a drink…'), 'aria-label': t('Rechercher', 'Search') });
    searchInput.addEventListener('input', () => { search = searchInput.value.trim().toLowerCase(); drawList(); });
    const catsEl = h('div', { class: 'qr-cats', role: 'tablist' });
    const listEl = h('div', { class: 'qr-list' });
    const bar = h('div', { class: 'qr-bar-host' });

    function drawCats() {
      const usable = menu.categories.filter((x) => menu.products.some((p) => p.categoryId === x.id));
      clear(catsEl).append(
        h('button', { class: `chip${activeCat === 'all' ? ' on' : ''}`, type: 'button', onclick: () => { activeCat = 'all'; drawCats(); drawList(); } }, t('Tout', 'All')),
        ...usable.map((x) => h('button', { class: `chip${activeCat === x.id ? ' on' : ''}`, type: 'button', onclick: () => { activeCat = x.id; drawCats(); drawList(); } }, x.name)));
    }

    function drawList() {
      const match = (p) => !search || `${p.name} ${p.description}`.toLowerCase().includes(search);
      const groups = menu.categories.filter((x) => activeCat === 'all' || x.id === activeCat)
        .map((x) => ({ cat: x, items: menu.products.filter((p) => p.categoryId === x.id && match(p)) }))
        .filter((g) => g.items.length);
      clear(listEl).append(...groups.map((g) => h('section', {},
        h('h2', {}, h('span', {}, g.cat.name), h('small', {}, String(g.items.length))),
        h('div', { class: 'qr-products' }, ...g.items.map(productCard)))));
      if (!groups.length) {
        listEl.append(h('div', { class: 'qr-empty' }, icon('search'),
          h('p', {}, search ? t('Aucun résultat.', 'No results.') : t('La carte est vide pour le moment.', 'The menu is empty for now.'))));
      }
    }

    function productCard(p) {
      const inCart = cart.lines.filter((l) => l.productId === p.id).reduce((s, l) => s + l.qty, 0);
      return h('article', { class: 'qr-product', tabindex: '0', role: 'button', 'aria-label': p.name, onclick: () => productSheet(p, drawAll), onkeydown: (e) => { if (e.key === 'Enter') productSheet(p, drawAll); } },
        h('div', { class: 'qr-product-text' },
          h('b', {}, p.name),
          p.description ? h('p', {}, p.description) : null,
          h('span', { class: 'qr-price' }, fmtMoney(p.price))),
        h('div', { class: 'qr-product-side' },
          p.photo ? h('img', { src: p.photo, alt: '', loading: 'lazy' }) : null,
          menu.ordering ? h('button', {
            class: `qr-add${inCart ? ' on' : ''}`, type: 'button', 'aria-label': `${t('Ajouter', 'Add')} ${p.name}`,
            onclick: (e) => { e.stopPropagation(); addToCart(p.id, 1, ''); toast(`${p.name} ${t('ajouté', 'added')}`); drawAll(); },
          }, inCart ? String(inCart) : '+') : null));
    }

    function drawBar() {
      refreshCartBadges();
      clear(bar);
      if (!menu.ordering || !cart.lines.length) return;
      bar.append(h('div', { class: 'qr-bar' },
        h('button', { class: 'qr-bar-btn', type: 'button', onclick: () => go('panier') },
          h('span', { class: 'qr-bar-count' }, String(cartCount())),
          h('span', {}, t('Voir mon panier', 'View my cart')),
          h('b', {}, fmtMoney(cartTotal())))));
    }

    function drawAll() { drawList(); drawBar(); }

    // Latest reviews, right on the venue page: a short strip, with the full list one tap away.
    const reviewsStrip = h('section', { class: 'qr-reviews-strip' },
      h('div', { class: 'qr-strip-head' }, h('h2', {}, t('Avis des clients', 'Guest reviews'))));
    loadReviews().then((rv) => {
      if (rv?.items?.length) {
        reviewsStrip.querySelector('.qr-strip-head').append(h('button', { class: 'qr-link', type: 'button', onclick: () => go('avis') }, t('Tout voir', 'See all')));
        reviewsStrip.append(h('div', { class: 'qr-strip' }, ...rv.items.slice(0, 6).map((r) => reviewCard(r, { compact: true }))));
      } else {
        // No review yet: say how to leave the first one, so the section is never missing.
        reviewsStrip.append(h('div', { class: 'qr-review-empty' }, h('span', { class: 'qr-review-ico' }, icon('star')),
          h('div', {}, h('b', {}, t('Soyez le premier à donner votre avis', 'Be the first to leave a review')),
            h('small', {}, t('Commandez depuis votre table : une fois servi, vous pourrez noter votre repas depuis le suivi de commande.', 'Order from your table: once served, you can rate your meal from the order tracking page.')))));
      }
    });

    page.append(hero, h('main', { class: 'qr-main qr-main-home' }, identity, reviewsStrip, info, closed,
      h('div', { class: 'qr-sticky' }, h('div', { class: 'qr-search' }, icon('search'), searchInput), catsEl), listEl), bar);
    drawCats();
    drawAll();
    const sticky = page.querySelector('.qr-sticky');
    const onScroll = () => sticky?.classList.toggle('stuck', sticky.getBoundingClientRect().top <= 0.5);
    window.addEventListener('scroll', onScroll, { passive: true });
    ctl.onLeave(() => window.removeEventListener('scroll', onScroll));
  }

  function addToCart(productId, qty, note) {
    const line = cart.lines.find((l) => l.productId === productId && (l.note || '') === (note || ''));
    if (line) line.qty = Math.min(99, line.qty + qty);
    else cart.lines.push({ productId, qty, note: note || '' });
    saveCart();
  }

  /* ============================== Product sheet ============================== */
  function productSheet(p, onDone) {
    let qty = 1;
    const note = h('textarea', { rows: 2, maxlength: 200, placeholder: t('Ex. sans piment, bien cuit…', 'E.g. no chili, well done…') });
    const qtyEl = h('b', { class: 'qr-qty-value' }, '1');
    const addBtn = h('button', { class: 'qr-btn qr-btn-primary', type: 'button' });
    const drawBtn = () => { qtyEl.textContent = String(qty); clear(addBtn).append(`${t('Ajouter', 'Add')} · ${fmtMoney(qty * p.price)}`); };
    const overlay = h('div', { class: 'qr-sheet-overlay', onclick: (e) => { if (e.target === overlay) close(); } });
    applyTheme(overlay, currentTheme(menu)); // the sheet lives outside .qr-page
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    function close() { overlay.remove(); document.removeEventListener('keydown', onKey); }
    addBtn.onclick = () => { addToCart(p.id, qty, note.value.trim()); close(); toast(`${p.name} ${t('ajouté', 'added')}`); onDone?.(); };
    overlay.append(h('div', { class: 'qr-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': p.name },
      h('button', { class: 'qr-sheet-close', type: 'button', 'aria-label': t('Fermer', 'Close'), onclick: close }, icon('close')),
      p.photo ? h('img', { class: 'qr-sheet-photo', src: p.photo, alt: p.name }) : null,
      h('div', { class: 'qr-sheet-body' },
        h('h2', {}, p.name),
        h('div', { class: 'qr-price' }, fmtMoney(p.price)),
        p.description ? h('p', { class: 'muted' }, p.description) : null,
        menu.ordering ? [
          h('label', { class: 'qr-label' }, t('Une demande particulière ?', 'Any special request?'), note),
          h('div', { class: 'qr-sheet-foot' },
            h('div', { class: 'qr-qty' },
              h('button', { type: 'button', 'aria-label': t('Diminuer', 'Decrease'), onclick: () => { qty = Math.max(1, qty - 1); drawBtn(); } }, '−'),
              qtyEl,
              h('button', { type: 'button', 'aria-label': t('Augmenter', 'Increase'), onclick: () => { qty = Math.min(20, qty + 1); drawBtn(); } }, '+')),
            addBtn),
        ] : h('p', { class: 'qr-notice' }, t('Appelez un serveur pour commander.', 'Call a waiter to order.')))));
    drawBtn();
    document.body.append(overlay);
    document.addEventListener('keydown', onKey);
  }

  /* ============================== Cart + payment ============================== */
  function cartScreen() {
    const body = h('main', { class: 'qr-main' });
    page.append(topBar(t('Mon panier', 'My cart'), () => go(), { cart: false }), body);
    const sent = recentOrders();
    const sentSection = () => (sent.length ? [
      h('h2', { class: 'qr-h2' }, t('Déjà envoyé en cuisine', 'Already sent to the kitchen')),
      ...sentOrders(sent)] : []);

    function draw() {
      clear(body);
      if (!cart.lines.length) {
        body.append(
          h('div', { class: 'qr-empty qr-empty-compact' }, icon('cart'),
            h('p', {}, sent.length ? t('Votre panier est vide : vos commandes sont parties.', 'Your cart is empty: your orders have been sent.') : t('Votre panier est vide.', 'Your cart is empty.'))),
          ...sentSection(),
          h('div', { class: 'qr-actions' },
            h('button', { class: 'qr-btn qr-btn-primary qr-btn-lg', type: 'button', onclick: () => go() }, icon('plus'),
              sent.length ? t('Commander autre chose', 'Order something else') : t('Voir la carte', 'See the menu'))));
        return;
      }
      const lines = h('div', { class: 'qr-card qr-cart-lines' }, ...cart.lines.map((l, idx) => {
        const p = productById.get(l.productId);
        return h('div', { class: 'qr-cart-line' },
          p.photo ? h('img', { class: 'qr-cart-thumb', src: p.photo, alt: '' }) : h('span', { class: 'qr-cart-thumb' }),
          h('div', { class: 'qr-cart-info' }, h('b', {}, p.name), l.note ? h('div', { class: 'qr-line-note' }, l.note) : null,
            h('span', { class: 'qr-price' }, fmtMoney(l.qty * p.price))),
          h('div', { class: 'qr-qty small' },
            h('button', { type: 'button', 'aria-label': l.qty <= 1 ? t('Retirer', 'Remove') : t('Diminuer', 'Decrease'), onclick: () => { if (l.qty <= 1) cart.lines.splice(idx, 1); else l.qty -= 1; saveCart(); draw(); } }, l.qty <= 1 ? icon('trash') : '−'),
            h('b', {}, String(l.qty)),
            h('button', { type: 'button', 'aria-label': t('Augmenter', 'Increase'), onclick: () => { l.qty = Math.min(99, l.qty + 1); saveCart(); draw(); } }, '+')));
      }), h('button', { class: 'qr-add-more', type: 'button', onclick: () => go() }, icon('plus'), t('Ajouter d’autres plats', 'Add more dishes')));

      const name = h('input', { maxlength: 60, placeholder: t('Votre prénom', 'Your first name'), autocomplete: 'given-name' });
      name.value = cart.name || '';
      name.addEventListener('input', () => { cart.name = name.value; writeJson(cartKey, cart); });
      // Customer list (Pro): number and promo consent are optional and remembered on this phone.
      const phone = h('input', { type: 'tel', maxlength: 20, placeholder: t('Ex. 06 444 22 11', 'E.g. 06 444 22 11'), autocomplete: 'tel', inputmode: 'tel' });
      phone.value = cart.phone || '';
      phone.addEventListener('input', () => { cart.phone = phone.value; writeJson(cartKey, cart); });
      const sms = h('input', { type: 'checkbox', checked: !!cart.sms, onchange: () => { cart.sms = sms.checked; writeJson(cartKey, cart); } });
      const customerFields = menu.collectCustomers ? [
        h('label', { class: 'qr-label' }, t('Téléphone', 'Phone'), phone),
        h('label', { class: 'qr-consent' }, sms, h('span', {}, t(`J’accepte de recevoir les offres de ${menu.company.name} par SMS. Je peux arrêter à tout moment en répondant STOP.`,
          `I agree to receive offers from ${menu.company.name} by SMS. I can stop at any time by replying STOP.`))),
      ] : [];

      const offered = menu.payments || {};
      if (cart.pay && cart.pay !== 'counter' && !offered[cart.pay]) cart.pay = 'counter';
      const payOption = (id, title, hint, enabled) => h('label', { class: `qr-pay${enabled ? '' : ' off'}` },
        h('input', { type: 'radio', name: 'pay', value: id, checked: id === (cart.pay || 'counter'), disabled: !enabled,
          onchange: () => { cart.pay = id; writeJson(cartKey, cart); } }),
        h('span', {}, h('b', {}, title), h('small', {}, hint)));
      const momoHint = (k) => (offered[k]
        ? t(`Payez depuis votre téléphone, directement sur le compte de ${offered[k].name}.`, `Pay from your phone, straight into ${offered[k].name}’s account.`)
        : t('Non proposé ici', 'Not offered here'));

      const confirm = h('button', { class: 'qr-bar-btn qr-confirm', type: 'button', disabled: !menu.ordering },
        h('span', {}, t('Envoyer ma commande', 'Send my order')), h('b', {}, fmtMoney(cartTotal())));
      confirm.onclick = () => submit(confirm);

      const n = cartCount();
      clear(body).append(
        h('div', { class: 'qr-section-head' }, h('h2', {}, t('Votre commande', 'Your order')),
          menu.table ? h('span', { class: 'qr-table-badge' }, icon('table'), `${t('Table', 'Table')} ${menu.table.name}`) : null),
        lines,
        h('div', { class: 'qr-section-head' }, h('h2', {}, t('Paiement', 'Payment'))),
        h('div', { class: 'qr-pays' },
          payOption('counter', t('Au comptoir ou au serveur', 'At the counter or to your waiter'), t('Espèces, carte ou mobile money, après le repas.', 'Cash, card or mobile money, after your meal.'), true),
          payOption('mtn', 'MTN Mobile Money', momoHint('mtn'), !!offered.mtn),
          payOption('airtel', 'Airtel Money', momoHint('airtel'), !!offered.airtel)),
        h('div', { class: 'qr-section-head' }, h('h2', {}, t('Vos coordonnées', 'Your details')), h('small', {}, t('facultatif', 'optional'))),
        h('div', { class: 'qr-card qr-form' },
          h('label', { class: 'qr-label' }, t('Prénom', 'First name'), name),
          ...customerFields),
        h('div', { class: 'qr-card qr-summary' },
          h('div', {}, h('span', {}, t(`${n} article${n > 1 ? 's' : ''}`, `${n} item${n > 1 ? 's' : ''}`)), h('span', {}, fmtMoney(cartTotal()))),
          h('div', { class: 'qr-summary-total' }, h('span', {}, t('Total à payer', 'Total to pay')), h('b', {}, fmtMoney(cartTotal())))),
        !menu.ordering ? h('div', { class: 'qr-notice' }, t('La commande en ligne est fermée pour le moment.', 'Online ordering is closed right now.')) : null,
        ...sentSection(),
        h('div', { class: 'qr-bar' }, confirm));
    }
    draw();
  }

  async function submit(btn) {
    btn.disabled = true;
    // The same key is reused if the first attempt failed on the network: no duplicate order.
    const clientKey = localStorage.getItem(pendingKey) || randomKey();
    localStorage.setItem(pendingKey, clientKey);
    try {
      const res = await fetch(`${api}/order`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tableId, clientKey, customerName: (cart.name || '').trim(), payment: cart.pay || 'counter',
          ...(menu.collectCustomers && (cart.phone || '').trim() ? { customer: { phone: cart.phone.trim(), smsConsent: !!cart.sms } } : {}),
          items: cart.lines.map((l) => ({ productId: l.productId, qty: l.qty, note: l.note })),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        localStorage.removeItem(pendingKey);
        throw new Error(pickMsg(body?.error?.message) || t('Erreur', 'Error'));
      }
      const list = myOrders().filter((o) => o.key !== body.trackingKey);
      list.unshift({ key: body.trackingKey, number: body.number, tableName: body.tableName, at: body.batch.createdAt, total: body.batch.total });
      writeJson(ordersKey, list.slice(0, 20));
      cart.lines = [];
      saveCart();
      // Back from the follow-up lands on the cart page, which then lists what was sent.
      location.hash = `${home}/suivi/${enc(body.trackingKey)}?new=1`;
    } catch (err) {
      toast(err.message === 'Failed to fetch' ? t('Connexion perdue. Réessayez : votre commande ne sera pas envoyée deux fois.', 'Connection lost. Try again: your order will not be sent twice.') : err.message, 'err');
      btn.disabled = false;
    }
  }

  /* ============================== Confirmation + live follow-up ============================== */
  async function trackScreen(key) {
    const body = h('main', { class: 'qr-main' }, loading());
    page.append(topBar(t('Ma commande', 'My order'), () => go()), body);
    let finished = false;
    const momoOpen = (o) => o.payment.provider && o.payment.status !== 'confirmed' && !o.payment.paid;
    const isFinal = (o) => o.status === 'cancelled' || (o.status === 'served' && !momoOpen(o));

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
      if (closeSheet && (o.payment.paid || o.status === 'cancelled' || o.status === 'served')) closeSheet();
      // The kitchen started meanwhile: the guest can no longer cancel.
      if (closeCancel && !o.cancellable && o.status !== 'cancelled') { closeCancel(); toast(t('La cuisine vient de commencer : adressez-vous au serveur.', 'The kitchen just started: please ask your waiter.'), 'err'); }
      draw(o);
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
    function changePayment(current) {
      const offered = menu.payments || {};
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
        overlay.remove();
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
      overlay.append(h('div', { class: 'qr-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Mode de paiement', 'Payment method') },
        h('button', { class: 'qr-sheet-close', type: 'button', 'aria-label': t('Fermer', 'Close'), onclick: () => close() }, icon('close')),
        h('div', { class: 'qr-sheet-body' },
          h('h2', {}, t('Comment voulez-vous payer ?', 'How do you want to pay?')),
          h('div', { class: 'qr-pays' },
            option('counter', t('Payer au comptoir', 'Pay at the counter'), t('Espèces, carte ou mobile money à la caisse ou au serveur.', 'Cash, card or mobile money at the till or to your waiter.'), true),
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
        overlay.remove();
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
      overlay.append(h('div', { class: 'qr-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Annuler ma commande', 'Cancel my order') },
        h('button', { class: 'qr-sheet-close', type: 'button', 'aria-label': t('Fermer', 'Close'), onclick: () => close() }, icon('close')),
        h('div', { class: 'qr-sheet-body' },
          h('h2', {}, t('Annuler cette commande ?', 'Cancel this order?')),
          h('p', { class: 'muted' }, t('La cuisine ne l’a pas encore commencée. Une fois annulée, il faudra la refaire si vous changez d’avis.',
            'The kitchen has not started it yet. Once cancelled, you will need to order again if you change your mind.')),
          h('div', { class: 'qr-confirm-actions' },
            h('button', { class: 'qr-btn', type: 'button', onclick: () => close() }, t('Non, garder', 'No, keep it')), yes))));
      document.body.append(overlay);
    }
    /** Cancel button while the kitchen has not started; afterwards, a short note on who to ask. */
    function cancelArea(o) {
      if (o.status === 'cancelled' || o.status === 'served' || o.status === 'ready') return null;
      if (o.cancellable) return h('button', { class: 'qr-btn qr-btn-cancel', type: 'button', onclick: askCancel }, t('Annuler ma commande', 'Cancel my order'));
      if (o.status === 'preparing') return h('p', { class: 'muted small qr-cancel-note' }, t('Commande en préparation : pour l’annuler, adressez-vous au serveur.', 'Being prepared: to cancel it, please ask your waiter.'));
      return null;
    }
    const changeBtn = (current) => h('button', { class: 'qr-btn qr-btn-ghost', type: 'button', onclick: () => changePayment(current) }, t('Changer de mode de paiement', 'Change payment method'));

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
        h('h3', {}, t(`Payer par ${p.label}`, `Pay with ${p.label}`)),
        p.status === 'rejected' ? h('div', { class: 'qr-notice' }, t('La caisse n’a pas trouvé votre paiement. Vérifiez le numéro, le montant et la référence, ou adressez-vous au personnel.',
          'The till could not find your payment. Check the number, amount and reference, or ask the staff.')) : null,
        row(t('Numéro marchand', 'Merchant number'), p.merchant, p.merchant.replace(/\s+/g, '')),
        p.merchantName ? row(t('Nom du compte', 'Account name'), p.merchantName) : null,
        row(t('Montant', 'Amount'), fmtMoney(p.amount), String(p.amount)),
        row(t('Référence (motif)', 'Reference'), p.reference, p.reference),
        h('a', { class: 'qr-btn qr-btn-primary qr-btn-lg', href: `tel:${p.ussd.replace(/#/g, '%23')}` }, icon('phone'), t(`Ouvrir ${p.label} (${p.ussd})`, `Open ${p.label} (${p.ussd})`)),
        h('ol', { class: 'qr-momo-steps small' },
          h('li', {}, t('Dans le menu, choisissez le paiement à un marchand.', 'In the menu, choose merchant payment.')),
          h('li', {}, t('Entrez le numéro marchand et le montant ci-dessus, puis la référence si on vous la demande.', 'Enter the merchant number and amount above, then the reference if asked.')),
          h('li', {}, t('Validez avec votre code secret. Gardez le SMS de confirmation.', 'Confirm with your PIN. Keep the confirmation SMS.'))),
        h('p', { class: 'qr-live' }, h('span', { class: 'qr-live-dot' }), t('En attente de vérification par la caisse…', 'Waiting for the till to check…')),
        served ? null : changeBtn(p.provider));
    }

    function draw(o) {
      const stepIndex = STEPS.findIndex((s) => s.id === o.status);
      const justSent = query.new === '1';
      clear(body).append(h('div', { class: 'qr-track' },
        justSent ? h('div', { class: 'qr-done' }, h('span', { class: 'qr-done-mark' }, icon('check')),
          h('h2', {}, t('Commande envoyée !', 'Order sent!')),
          h('p', {}, t('Gardez cette page ouverte pour suivre votre commande.', 'Keep this page open to follow your order.'))) : null,
        h('div', { class: 'qr-card' },
          h('div', { class: 'qr-track-head' },
            h('div', {}, h('small', { class: 'muted' }, t('Commande', 'Order')), h('b', {}, o.number)),
            h('div', {}, h('small', { class: 'muted' }, t('Table', 'Table')), h('b', {}, o.tableName || '—')),
            h('div', {}, h('small', { class: 'muted' }, t('Heure', 'Time')), h('b', {}, fmtTime(o.createdAt)))),
          o.status === 'cancelled'
            ? h('div', { class: 'qr-notice' }, o.cancelledByGuest ? t('Vous avez annulé cette commande. Rien ne vous sera facturé.', 'You cancelled this order. You will not be charged.') : t(...STATUS_TEXT.cancelled))
            : [
              h('ol', { class: 'qr-steps' }, ...STEPS.map((s, i) => h('li', { class: i < stepIndex ? 'done' : i === stepIndex ? 'now' : '' },
                h('span', { class: 'dot' }, i < stepIndex || o.status === 'served' ? icon('check') : String(i + 1)), t(s.fr, s.en)))),
              h('p', { class: 'qr-status-text' }, t(...STATUS_TEXT[o.status])),
              o.status !== 'served' ? h('p', { class: 'qr-live' }, h('span', { class: 'qr-live-dot' }), t('Mise à jour en direct', 'Live updates')) : null,
            ]),
        h('div', { class: 'qr-card' },
          ...o.items.map((i) => h('div', { class: 'qr-line' },
            h('div', {}, h('b', {}, `${i.qty} × ${i.name}`), i.note ? h('div', { class: 'qr-line-note' }, i.note) : null),
            h('div', { class: 'qr-line-side' }, h('span', { class: `qr-item-status s-${i.status}` }, t(...ITEM_STATUS[i.status] || ['', ''])), h('b', {}, fmtMoney(i.qty * i.unitPrice))))),
          h('div', { class: 'qr-total' }, h('span', {}, t('Total', 'Total')), h('b', {}, fmtMoney(o.total))),
          o.payment.provider || o.status === 'cancelled' ? null : h('p', { class: 'muted small' }, o.payment.paid ? t('Réglée. Merci !', 'Paid. Thank you!') : t('À régler au comptoir ou auprès de votre serveur.', 'To be paid at the counter or to your waiter.')),
          !o.payment.provider && !o.payment.paid && !['served', 'cancelled'].includes(o.status) && Object.keys(menu.payments || {}).length ? changeBtn('counter') : null),
        o.payment.provider && o.status !== 'cancelled' ? momoCard(o.payment, o.status === 'served') : null,
        reviewArea(o, key, (data) => draw(data)),
        cancelArea(o),
        h('div', { class: 'qr-actions' },
          h('button', { class: 'qr-btn qr-btn-primary', type: 'button', onclick: () => go() }, icon('plus'), t('Commander autre chose', 'Order something else')),
          h('button', { class: 'qr-btn', type: 'button', onclick: () => go('commandes') }, icon('receipt'), t('Mes commandes', 'My orders')))));
    }

    await refresh();
    startLive();
    ctl.onLeave(() => { finished = true; stopLive(); });
    // Refresh at once when the guest comes back to the page (phone unlocked, tab switched).
    const onVisible = () => { if (document.visibilityState === 'visible') { refresh(); startLive(); } };
    document.addEventListener('visibilitychange', onVisible);
    ctl.onLeave(() => document.removeEventListener('visibilitychange', onVisible));
  }

  /* ============================== Orders from this phone ============================== */
  async function ordersScreen() {
    const body = h('main', { class: 'qr-main' });
    page.append(topBar(t('Mes commandes', 'My orders'), () => go()), body);
    const list = myOrders();
    if (!list.length) {
      body.append(h('div', { class: 'qr-empty' }, icon('receipt'), h('p', {}, t('Aucune commande depuis ce téléphone.', 'No orders from this phone yet.'))));
      return;
    }
    const rows = sentOrders(list);
    body.append(...rows);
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
    page.append(topBar(t('Avis des clients', 'Guest reviews'), () => go()), body);
    const rv = await loadReviews(true);
    if (!rv || !rv.count) {
      clear(body).append(h('div', { class: 'qr-empty' }, icon('star'), h('p', {}, t('Aucun avis pour l’instant. Après votre repas, vous pourrez donner le vôtre depuis le suivi de commande.', 'No reviews yet. After your meal, you can leave yours from the order tracking page.'))));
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

  /** Review form on the tracking page, once the order was served or paid. */
  function reviewArea(o, key, onDone) {
    if (o.review) {
      return h('div', { class: 'qr-card qr-review-done' }, stars(o.review.rating),
        h('b', {}, t('Merci pour votre avis !', 'Thank you for your review!')),
        o.review.comment ? h('p', {}, `« ${o.review.comment} »`) : null);
    }
    if (!o.canReview) {
      if (o.status === 'cancelled') return null;
      // Announced from the start, so the guest knows where to come back once served.
      return h('div', { class: 'qr-card qr-review-soon' }, h('span', { class: 'qr-review-ico' }, icon('star')),
        h('div', {}, h('b', {}, t('Votre avis compte', 'Your opinion matters')),
          h('small', {}, t('Vous pourrez noter votre repas ici dès qu’il sera servi (ou payé).', 'You can rate your meal here as soon as it is served (or paid).'))));
    }
    let rating = 0;
    const pick = h('div', { class: 'qr-star-pick', role: 'radiogroup', 'aria-label': t('Votre note', 'Your rating') });
    const hint = h('small', { class: 'qr-star-hint' }, t('Touchez une étoile', 'Tap a star'));
    const words = ['', t('Décevant', 'Disappointing'), t('Moyen', 'Average'), t('Bien', 'Good'), t('Très bien', 'Very good'), t('Excellent !', 'Excellent!')];
    const drawStars = () => clear(pick).append(...[1, 2, 3, 4, 5].map((i) => h('button', {
      type: 'button', class: i <= rating ? 'on' : '', role: 'radio', 'aria-checked': String(i === rating), 'aria-label': `${i}`,
      onclick: () => { rating = i; hint.textContent = words[i]; drawStars(); send.disabled = false; },
    }, '★')));
    drawStars();
    const comment = h('textarea', { rows: 3, maxlength: 600, placeholder: t('Un mot sur les plats, le service, l’ambiance… (facultatif)', 'A word on the food, service, atmosphere… (optional)') });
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
    return h('div', { class: 'qr-card qr-review-form' },
      h('h3', {}, t('Comment s’est passé votre repas ?', 'How was your meal?')),
      h('p', { class: 'muted small' }, t(`Votre avis s’affichera sur la page de ${menu.company.name}.`, `Your review will show on ${menu.company.name}’s page.`)),
      pick, hint,
      h('label', { class: 'qr-label' }, t('Votre avis', 'Your review'), comment),
      h('label', { class: 'qr-label' }, t('Prénom affiché', 'Name shown'), name),
      send);
  }

  function topBar(title, onBack, { cart: withCart = true } = {}) {
    return h('header', { class: 'qr-topbar' },
      h('button', { class: 'qr-back', type: 'button', 'aria-label': t('Retour', 'Back'), onclick: onBack }, '←'),
      h('div', { class: 'qr-topbar-title' }, h('b', {}, title), h('small', {}, menu.company.name)),
      h('div', { class: 'qr-top-actions' }, langSwitch(changeLang), withCart ? cartButton() : null));
  }

  /** Cart icon with the number of items, on every screen of the journey. */
  function cartButton() {
    const badge = h('span', { class: 'qr-cart-count' });
    const btn = h('button', { class: 'qr-cart-btn', type: 'button', 'aria-label': t('Mon panier', 'My cart'), onclick: () => go('panier') }, icon('cart'), badge);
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
      const pay = h('span', { class: 'muted small' });
      const row = h('button', { class: 'qr-card qr-order-row', type: 'button', onclick: () => go(`suivi/${enc(o.key)}`) },
        h('div', {}, h('b', {}, `${t('Commande', 'Order')} ${o.number}`), h('div', { class: 'muted small' }, `${t('Table', 'Table')} ${o.tableName || '—'} · ${fmtTime(o.at)}`), pay),
        h('div', { class: 'qr-line-side' }, status, h('b', {}, fmtMoney(o.total))));
      fetch(`${api}/track/${enc(o.key)}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => {
        if (!d) { status.textContent = '—'; return; }
        const step = STEPS.find((x) => x.id === d.status);
        status.textContent = step ? t(step.fr, step.en) : t('Annulée', 'Cancelled');
        status.className = `qr-item-status s-${d.status}`;
        const n = d.items.filter((i) => i.status !== 'cancelled').reduce((a, i) => a + i.qty, 0);
        const p = d.payment;
        const payText = p.paid ? t('Payée', 'Paid')
          : p.provider ? (p.status === 'rejected' ? t(`${p.label} : paiement non trouvé`, `${p.label}: payment not found`) : t(`${p.label} : en attente de vérification`, `${p.label}: waiting for check`))
            : t('À régler au comptoir', 'To pay at the counter');
        pay.textContent = `${n} ${n > 1 ? t('articles', 'items') : t('article', 'item')} · ${payText}`;
      }).catch(() => { status.textContent = '—'; });
      return row;
    });
  }
}

function fatal(root, message) {
  clear(root).append(h('div', { class: 'qr-page' }, h('div', { class: 'qr-empty', style: { paddingTop: '5rem' } }, icon('lock'),
    h('p', {}, h('b', {}, message)),
    h('p', { class: 'muted' }, t('Scannez à nouveau le QR code posé sur votre table. S’il ne fonctionne toujours pas, un membre du personnel peut prendre votre commande.',
      'Scan the QR code on your table again. If it still does not work, a member of staff can take your order.')),
    h('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, t('Réessayer', 'Try again')))));
}
