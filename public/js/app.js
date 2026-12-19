// SIKA SUITE — client bootstrap, hash router and application shell.
import { state, get, post, setToken, setLang, t, lbl, ROLE_LABEL } from './core.js';
import { h, icon, toast, clear, langSwitch, openModal, sikaBrand } from './ui.js';
import { renderLanding } from './views/landing.js';
import { renderAuth } from './views/auth.js';
// Appli Sika pour les clients (accueil, recherche, commandes, compte) : MISE DE CÔTÉ, pas encore en
// service. Aujourd'hui un client arrive seulement sur la page d'un établissement, par son QR code.
// Pour la remettre en service : voir l'en-tête de views/client-app.js.
// import { renderClientApp } from './views/client-app.js';
import { renderPublicQr, renderPublicVenue, tableScanned } from './views/qr-public.js';
import { NAV, canUse, firstPage, canOpen, shownFor } from './views/nav.js';
import { crudPage } from './views/crud.js';
import { hospitalityPage } from './views/hospitality.js';
import { growthPage, GROWTH_PAGES } from './views/growth.js';
import { supervisionPage, membersPage, settingsPage } from './views/admin.js';
import { appearancePage } from './views/appearance.js';
import { sitesPage } from './views/sites.js';
import { platformPage } from './views/platform.js';
import { startAlerts, stopAlerts, applyBadges, soundOn, setSound } from './alerts.js';
import { registerWorker, syncPush, forgetSync, currentEndpoint, pushSwitch } from './push.js';
import { installButton, isInstalled } from './install.js';
import { swipeMenu } from './menu-swipe.js';
import { backLayer, onSpareEntry } from './back.js';
import { isAndroid } from './platform.js';
import { startOffline, forgetData } from './offline.js';
import { subscriptionPage, subscriptionBanner, lockedPage, hasFeature, planNeeded, planLabel } from './views/subscription.js';

const root = document.getElementById('app');
let cleanups = [];

export const go = (hash) => {
  // Signed in: the sign-in page is not a screen to come back to.
  if (state.token && /^\/app/.test(hash) && !/^#\/(app|admin)/.test(location.hash)) return redirect(hash);
  location.hash = hash;
};
/** Sent elsewhere by the app itself: the address left is not kept, or "back" would bounce on it. */
const redirect = (hash) => location.replace(`#${hash}`);
export const refreshMeta = async () => { state.meta = await get('/api/meta'); return state.meta; };

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
  return { parts, query: Object.fromEntries(new URLSearchParams(query)) };
}

function runCleanups() {
  for (const fn of cleanups) { try { fn(); } catch { /* ignore */ } }
  cleanups = [];
}

/**
 * Each app screen's place in the history (kept in its history entry, so it survives a reload):
 * the back arrow returns to the previous screen, or to the first one when there is none (app
 * opened straight on this screen, from a notification for example).
 */
let depth = -1;
function markDepth(subScreen) {
  if (history.state?.depth == null) {
    history.replaceState({ ...history.state, depth: depth + 1 }, '');
    // Android app opened straight on an inner screen: "back" leads to the first screen, not out.
    if (history.state?.depth === 0 && subScreen && isAndroid && (isInstalled() || window.SikaPOS)) {
      const here = location.hash;
      history.replaceState({ depth: 0 }, '', '#/app');
      history.pushState({ depth: 1 }, '', here);
    }
  }
  depth = history.state?.depth ?? depth + 1; // Safari keeps no state for a page shown in a frame
}
const goBack = () => {
  if (depth > 0) return history.back();
  depth = -1;
  redirect('/app');
};

/** Android paints its status bar in this colour: the white of the app's top bar, the purple elsewhere. */
const barColor = (color) => { if (isAndroid) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color); };

/** Lifecycle helper passed to views: polling intervals are cleared on navigation. */
function lifecycle() {
  return {
    every(fn, ms) { const id = setInterval(fn, ms); cleanups.push(() => clearInterval(id)); return id; },
    onLeave(fn) { cleanups.push(fn); },
  };
}

function moduleById(id) { return state.meta?.modules.find((m) => m.id === id) || null; }

/* ---------- Application shell ---------- */
function shell(activeMod, activePage) {
  const meta = state.meta;
  const user = meta.user;
  const company = meta.company;
  const sidebar = h('aside', { class: 'sidebar', id: 'sidebar', 'aria-label': t('Navigation', 'Navigation') });
  const navItems = [];

  for (const m of meta.modules) {
    navItems.push(h('div', { class: 'side-section' }, lbl(m.name) || m.name.fr));
    let pendingSection = null; // a section title is shown only if one of its screens is
    for (const item of NAV[m.id] || []) {
      if (item.section) { pendingSection = h('div', { class: 'side-section', style: { paddingTop: '.5rem', textTransform: 'none', letterSpacing: '0', fontSize: '.78rem' } }, lbl(item.section)); continue; }
      if (item.need && !canUse(user.perms, item.need)) continue;
      if (!shownFor(item)) continue;
      const key = item.coll || item.page;
      if (item.coll) {
        const def = m.collections[item.coll];
        if (!def || !def.canRead) continue;
      }
      if (pendingSection) { navItems.push(pendingSection); pendingSection = null; }
      const isActive = activeMod === m.id && activePage === key;
      const lockedFeature = item.coll ? m.collections[item.coll].locked?.feature : (item.feature && !hasFeature(item.feature) ? item.feature : null);
      navItems.push(h('a', {
        class: `side-link${isActive ? ' active' : ''}${lockedFeature ? ' locked' : ''}`,
        href: `#/app/${m.id}/${key}`,
        'aria-current': isActive ? 'page' : null,
        onclick: () => sidebar.classList.remove('open'),
      }, icon(item.icon), item.coll ? lbl(m.collections[item.coll].label) : lbl(item), lockedFeature ? planTag(lockedFeature) : null));
    }
  }

  const adminLinks = [];
  if (user.perms.includes('*') || user.perms.includes('core.supervise')) {
    adminLinks.push(navLink('admin', 'supervision', { fr: 'Supervision à distance', en: 'Remote supervision' }, 'eye', activeMod, activePage, 'supervision'));
  }
  if (user.perms.includes('*') || user.perms.includes('core.users')) {
    adminLinks.push(navLink('admin', 'members', { fr: 'Équipe & rôles', en: 'Team & roles' }, 'users', activeMod, activePage));
  }
  if (user.perms.includes('*') || user.perms.includes('core.settings')) {
    adminLinks.push(navLink('admin', 'settings', { fr: 'Mon établissement', en: 'My venue' }, 'gear', activeMod, activePage));
    adminLinks.push(navLink('admin', 'appearance', { fr: 'Apparence', en: 'Appearance' }, 'palette', activeMod, activePage));
    adminLinks.push(navLink('admin', 'subscription', { fr: 'Mon abonnement', en: 'My subscription' }, 'sparkle', activeMod, activePage));
  }
  if (user.superAdmin) {
    adminLinks.push(navLink('admin', 'platform', { fr: 'Espace plateforme', en: 'Platform space' }, 'shield', activeMod, activePage));
  }
  if (user.role === 'owner') {
    adminLinks.push(navLink('admin', 'sites', { fr: 'Mes établissements', en: 'My venues' }, 'building', activeMod, activePage, 'multi_site'));
  }
  if (adminLinks.length) {
    navItems.push(h('div', { class: 'side-section' }, t('Administration', 'Administration')));
    navItems.push(...adminLinks);
  }

  clear(sidebar).append(
    sikaBrand('#/app'),
    h('div', { class: 'side-company' }, h('b', {}, company.name), h('small', {}, `${lbl(ROLE_LABEL[user.role]) || user.role} · ${company.currency}`),
      (meta.sites || []).length > 1 ? siteSwitch(meta.sites) : null),
    h('nav', { 'aria-label': t('Modules', 'Modules') }, ...navItems),
    h('div', { class: 'side-foot' },
      // On a phone the language choice lives here, to leave the top bar to the page title.
      installButton(),
      h('div', { class: 'side-lang' }, h('span', { class: 'muted small' }, t('Langue', 'Language')), langSwitch((code) => { setLang(code); rerender(); })),
      // Live alerts (new QR order, dish ready, payment to check…): the chime can be muted here.
      h('label', { class: 'check side-sound' },
        h('input', { type: 'checkbox', checked: soundOn(), onchange: (e) => setSound(e.target.checked) }),
        icon('bell'), t('Sons des alertes', 'Alert sounds')),
      // Real notifications on this phone, even locked (see push.js).
      pushSwitch(),
      // The help pages (docs-site/): a separate site, opened beside the app.
      h('a', { class: 'side-help', href: '/docs/index.html', target: '_blank', rel: 'noopener' }, icon('doc'), t('Aide', 'Help')),
      h('button', { class: 'btn btn-block', type: 'button', onclick: logout }, icon('logout'), t('Se déconnecter', 'Sign out'))));

  const overlay = h('div', { class: 'overlay-mobile hidden', onclick: () => toggleSidebar(false) });
  let menuClosed = null; // set while the menu is open
  const toggleSidebar = (open) => {
    if (open) menuClosed ??= backLayer(() => toggleSidebar(false));
    else { menuClosed?.(); menuClosed = null; }
    sidebar.classList.toggle('open', open);
    overlay.classList.toggle('hidden', !open);
    document.body.classList.toggle('menu-open', open); // the page behind does not scroll
  };
  document.body.classList.remove('menu-open');
  cleanups.push(() => { menuClosed?.(); menuClosed = null; });
  sidebar.addEventListener('click', (e) => {
    const link = e.target.closest('a[href^="#"]');
    if (!link || e.metaKey || e.ctrlKey || e.shiftKey) return;
    toggleSidebar(false);
    if (!onSpareEntry()) return;
    e.preventDefault();
    if (link.hash !== location.hash) redirect(link.hash.slice(1));
  });
  const tabbar = bottomTabs(meta, activeMod, activePage, () => toggleSidebar(!sidebar.classList.contains('open')));

  const subScreen = !!tabbar && !tabbar.querySelector('a.active');
  markDepth(subScreen);
  cleanups.push(swipeMenu({ sidebar, overlay, toggle: toggleSidebar }));

  const title = pageTitle(activeMod, activePage);
  const content = h('div', { class: 'content', id: 'content' });
  const main = h('div', { class: 'main' },
    h('header', { class: 'topbar' },
      h('div', { class: 'title' },
        // A screen that is not in the bottom bar was opened from another one: the way back takes the
        // place of the menu button (the menu stays in the bottom bar, and opens with a slide).
        subScreen
          ? h('button', { class: 'icon-btn burger go-back', type: 'button', 'aria-label': t('Retour', 'Back'), onclick: goBack }, icon('arrowLeft'))
          : h('button', { class: 'icon-btn burger', type: 'button', 'aria-label': t('Menu', 'Menu'), onclick: () => toggleSidebar(!sidebar.classList.contains('open')) }, icon('menu')),
        h('h1', {}, title)),
      h('div', { class: 'gap' },
        langSwitch((code) => { setLang(code); rerender(); }),
        h('div', { class: 'user-chip', title: user.email }, h('span', { class: 'avatar' }, initials(user.name)), h('span', { class: 'name' }, user.name)))),
    content);

  root.dataset.view = 'app';
  barColor('#FFFFFF');
  clear(root).append(h('div', { class: `shell${tabbar ? ' has-tabbar' : ''}` }, sidebar, main), overlay, tabbar);
  // The menu is rebuilt on every page: keep where it was scrolled, and keep the active entry in view.
  sidebar.scrollTop = sideScroll;
  sidebar.querySelector('.side-link.active')?.scrollIntoView({ block: 'nearest' });
  sidebar.addEventListener('scroll', () => { sideScroll = sidebar.scrollTop; }, { passive: true });
  const banner = state.meta.company?.demo ? demoBanner() : activePage === 'subscription' ? null : subscriptionBanner();
  if (banner) content.before(banner);
  startAlerts(meta, activePage);
  syncPush(meta);
  startOffline();
  applyBadges();
  return content;
}

/**
 * Interactive demo (the visitor's own copy of a fictional venue, src/sandbox.js): how long it
 * lasts, one tap to see each team member's screen, start again, or create a real account.
 */
function demoBanner() {
  const leave = (to) => (e) => {
    e.preventDefault();
    const token = state.token;
    if (token) fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
    setToken(null);
    state.meta = null;
    go(to);
  };
  const enter = async (res, msg) => {
    setToken(res.token);
    state.meta = null;
    await refreshMeta();
    toast(msg);
    go('/app');
  };
  const left = h('span', { class: 'demo-left' }, '');
  const roles = h('select', { class: 'demo-role', 'aria-label': t('Voir l’appli comme', 'See the app as'), onchange: async () => {
    try {
      const res = await post('/api/demo/role', { role: roles.value });
      await enter(res, t(`Vous voyez maintenant l’écran de ${res.user.name}`, `You now see ${res.user.name}’s screen`));
    } catch (err) { toast(err.message, 'err'); }
  } }, h('option', {}, lbl(ROLE_LABEL[state.meta.user.role]) || state.meta.user.role));
  const restart = h('button', { class: 'demo-restart', type: 'button', onclick: async () => {
    if (!confirm(t('Recommencer la démo ? Vos changements seront effacés.', 'Start the demo again? Your changes will be erased.'))) return;
    restart.setAttribute('aria-busy', 'true');
    try { await enter(await post('/api/demo/reset'), t('Démo remise à zéro', 'Demo reset')); } catch (err) { toast(err.message, 'err'); restart.removeAttribute('aria-busy'); }
  } }, icon('refresh'), h('span', {}, t('Recommencer', 'Start again')));
  // Same copy on another device: a QR the phone scans to join as the waiter, the kitchen…
  let rolesList = [];
  const share = h('button', { class: 'demo-restart', type: 'button', onclick: () => shareDemo(rolesList) }, icon('mobile'), h('span', {}, t('Sur un autre appareil', 'On another device')));
  get('/api/demo/status').then((st) => {
    rolesList = st.roles;
    const hours = Math.max(1, Math.round((Date.parse(st.endsAt) - Date.now()) / 3600e3));
    left.textContent = t(` · effacée dans ${hours} h au plus`, ` · erased within ${hours} h`);
    roles.replaceChildren(...st.roles.map((r) => h('option', { value: r.role, selected: r.role === st.role, title: r.name }, lbl(r.label))));
  }).catch(() => {});
  return h('div', { class: 'plan-banner demo-banner' },
    icon('play'),
    h('span', {}, h('b', {}, t('Mode démo', 'Demo mode')), left),
    h('label', { class: 'demo-as' }, h('small', {}, t('Voir comme', 'See as')), roles),
    share,
    restart,
    h('a', { class: 'demo-signup', href: '#/register', onclick: leave('/register') }, t('Créer mon compte', 'Create my account')),
    h('a', { href: '#/', onclick: leave('/') }, t('Quitter', 'Leave')));
}

/** The QR code that opens this demo copy on another device, as the role chosen. */
function shareDemo(roles) {
  const origin = (state.meta?.publicUrl || location.origin).replace(/\/+$/, '');
  const img = h('img', { class: 'demo-share-qr', alt: '' });
  const link = h('code', { class: 'demo-share-link' }, '…');
  const sel = h('select', { 'aria-label': t('Rôle sur l’autre appareil', 'Role on the other device'), onchange: () => draw() },
    ...(roles.length ? roles : [{ role: state.meta.user.role, label: ROLE_LABEL[state.meta.user.role] }]).map((r) =>
      h('option', { value: r.role, selected: r.role === (roles.some((x) => x.role === 'waiter') ? 'waiter' : state.meta.user.role) }, lbl(r.label) || r.role)));
  async function draw() {
    try {
      const res = await post('/api/demo/share', { role: sel.value });
      const url = `${origin}${res.path}`;
      const q = qrcode(0, 'M');
      q.addData(url);
      q.make();
      img.src = q.createDataURL(16, 32);
      link.textContent = url;
    } catch (err) { toast(err.message, 'err'); }
  }
  openModal({
    title: t('Ouvrir cette démo sur un autre appareil', 'Open this demo on another device'),
    body: h('div', { class: 'stack demo-share' },
      h('p', { class: 'small muted', style: { margin: 0 } }, t('Scannez ce QR code avec le téléphone : il rejoint la même démo, avec les mêmes commandes, dans le rôle choisi. Valable 30 minutes.',
        'Scan this QR code with the phone: it joins this same demo, with the same orders, as the role chosen. Valid 30 minutes.')),
      h('label', { class: 'field' }, t('Rôle sur l’autre appareil', 'Role on the other device'), sel),
      img, link),
  });
  draw();
}

/** Owner with several venues: switch the whole app to another site. */
function siteSwitch(sites) {
  const sel = h('select', { class: 'site-switch', 'aria-label': t('Changer d’établissement', 'Switch venue'), onchange: async () => {
    try {
      await post(`/api/sites/${sel.value}/switch`);
      await refreshMeta();
      toast(t('Établissement changé', 'Venue switched'));
      go('/app');
    } catch (err) { toast(err.message, 'err'); }
  } }, ...sites.map((s) => h('option', { value: s.id, selected: s.current }, s.name)));
  return sel;
}

function navLink(mod, page, label, iconName, activeMod, activePage, feature) {
  const isActive = activeMod === mod && activePage === page;
  const locked = feature && !hasFeature(feature);
  return h('a', { class: `side-link${isActive ? ' active' : ''}${locked ? ' locked' : ''}`, href: `#/admin/${page}`, 'aria-current': isActive ? 'page' : null }, icon(iconName), lbl(label), locked ? planTag(feature) : null);
}

/** Small "Pro" / "Premium" tag next to a menu entry the current offer does not include. */
const planTag = (feature) => h('span', { class: 'plan-tag', title: t('Non inclus dans votre offre', 'Not in your plan') }, icon('lock'), planLabel(planNeeded(feature)));

function pageTitle(mod, page) {
  if (mod === 'admin') return { supervision: t('Supervision à distance', 'Remote supervision'), members: t('Équipe & rôles', 'Team & roles'), settings: t('Mon établissement', 'My venue'), appearance: t('Apparence', 'Appearance'), subscription: t('Mon abonnement', 'My subscription'), sites: t('Mes établissements', 'My venues'), platform: t('Espace plateforme', 'Platform space') }[page] || '';
  const m = moduleById(mod);
  const nav = (NAV[mod] || []).find((i) => (i.coll || i.page) === page);
  if (nav?.coll && m?.collections[nav.coll]) return lbl(m.collections[nav.coll].label);
  if (nav) return lbl(nav);
  return m ? lbl(m.name) : 'SIKA SUITE';
}

/**
 * Phone and tablet: the screens used all day are one tap away in a bar at the bottom of the
 * screen (the thumb's reach); everything else stays in the "Menu" tab. Which screens depends on
 * the role: the owner gets home / tables / order / kitchen or bar, a cook gets the kitchen, and so on.
 * Kitchen or bar first follows the venue: a restaurant has its kitchen, a bar and a nightclub their
 * bar, a lounge with a kitchen has both side by side (one tab more).
 */
const TAB_ORDER = {
  kitchenFirst: ['dashboard', 'plan', 'pos', 'kitchen', 'bar', 'cashier', 'deliveries', 'reservations', 'invoices', 'reports', 'margins'],
  barFirst: ['dashboard', 'plan', 'pos', 'bar', 'kitchen', 'cashier', 'deliveries', 'reservations', 'invoices', 'reports', 'margins'],
};
const TAB_LABELS = {
  dashboard: { fr: 'Accueil', en: 'Home' },
  plan: { fr: 'Tables', en: 'Tables' },
  pos: { fr: 'Commande', en: 'Order' },
  kitchen: { fr: 'Cuisine', en: 'Kitchen' },
  bar: { fr: 'Bar', en: 'Bar' },
  cashier: { fr: 'Caisse', en: 'Till' },
  deliveries: { fr: 'Livraisons', en: 'Deliveries' },
  reservations: { fr: 'Résas', en: 'Bookings' },
  invoices: { fr: 'Factures', en: 'Invoices' },
  reports: { fr: 'Rapports', en: 'Reports' },
  margins: { fr: 'Marges', en: 'Margins' },
};
function bottomTabs(meta, activeMod, activePage, toggleMenu) {
  const m = meta.modules[0];
  if (!m) return null;
  const perms = meta.user.perms;
  const tabs = [];
  const type = meta.company?.profile?.type;
  const both = type === 'lounge' && canOpen(m, 'kitchen', perms) && canOpen(m, 'bar', perms);
  const max = both ? 5 : 4;
  for (const key of TAB_ORDER[type === 'bar' || type === 'nightclub' ? 'barFirst' : 'kitchenFirst']) {
    if (tabs.length === max) break;
    const item = (NAV[m.id] || []).find((x) => (x.coll || x.page) === key);
    if (!item || !canOpen(m, key, perms)) continue;
    if (item.feature && !hasFeature(item.feature)) continue;
    const label = TAB_LABELS[key];
    const active = activeMod === m.id && activePage === key;
    tabs.push(h('a', { class: `tab${active ? ' active' : ''}`, href: `#/app/${m.id}/${key}`, 'aria-current': active ? 'page' : null },
      icon(key === 'pos' ? 'cart' : item.icon), h('span', {}, lbl(label)))); // the glass is the Bar tab's
  }
  if (!tabs.length) return null;
  const elsewhere = !tabs.some((x) => x.classList.contains('active'));
  return h('nav', { class: `tabbar${tabs.length > 4 ? ' tabbar-6' : ''}`, 'aria-label': t('Raccourcis', 'Shortcuts') }, ...tabs,
    h('button', { class: `tab${elsewhere ? ' active' : ''}`, type: 'button', onclick: toggleMenu }, icon('menu'), h('span', {}, t('Menu', 'Menu'))));
}

let sideScroll = 0;
const initials = (name) => (name || '?').replace(/\(.*?\)/g, ' ').split(/\s+/).filter((p) => /^\p{L}/u.test(p)).map((p) => p[0]).slice(0, 2).join('').toUpperCase() || '?';

async function logout() {
  stopAlerts();
  forgetSync();
  const token = state.token;
  // This phone stops receiving the notifications of the account that leaves.
  const pushEndpoint = await currentEndpoint();
  if (token) {
    fetch('/api/auth/logout', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(pushEndpoint ? { pushEndpoint } : {}),
    }).catch(() => {});
  }
  forgetData();
  setToken(null);
  state.meta = null;
  depth = -1;
  go('/');
}

// Re-render the current page (e.g. after a language change), keeping the URL.
function rerender() { route(); }

/* ---------- Router ---------- */
/** A temporary password (set by the Sika team) must be replaced at first sign-in. */
function forcePasswordChange() {
  if (document.querySelector('.pw-change')) return;
  const pw = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8, placeholder: t('Au moins 8 caractères', 'At least 8 characters') });
  const pw2 = h('input', { type: 'password', autocomplete: 'new-password', placeholder: t('Répétez le mot de passe', 'Repeat the password') });
  const err = h('p', { class: 'small', style: { color: 'var(--danger)', margin: 0 } });
  const m = openModal({
    title: t('Choisissez votre mot de passe', 'Choose your password'),
    body: h('div', { class: 'stack pw-change' },
      h('p', { class: 'small muted', style: { margin: 0 } }, t('Vous vous êtes connecté avec un mot de passe provisoire envoyé par l’équipe Sika. Choisissez le vôtre pour continuer.',
        'You signed in with a temporary password from the Sika team. Choose your own to continue.')),
      h('label', { class: 'field' }, t('Nouveau mot de passe', 'New password'), pw), h('label', { class: 'field' }, t('Confirmation', 'Confirm'), pw2), err),
    actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
      err.textContent = '';
      if (pw.value.length < 8) { err.textContent = t('Au moins 8 caractères.', 'At least 8 characters.'); return; }
      if (pw.value !== pw2.value) { err.textContent = t('Les deux mots de passe ne sont pas identiques.', 'Passwords do not match.'); return; }
      try {
        await post('/api/auth/password', { password: pw.value });
        state.meta.user.mustChangePassword = false;
        m.close();
        toast(t('Mot de passe enregistré', 'Password saved'));
      } catch (e) { err.textContent = e.message; }
    } }, t('Enregistrer', 'Save'))],
    onClose: () => { if (state.token && state.meta?.user?.mustChangePassword && location.hash.startsWith('#/a')) setTimeout(forcePasswordChange, 300); },
  });
}

async function route() {
  runCleanups();
  // A table QR code (/t/…) or a venue's short address (/r/…) opened without the server's redirect
  // (offline copy of the app): turn the path into the page's own address.
  const path = /^\/(t|r|d)\/(.+?)\/?$/.exec(location.pathname);
  if (path?.[1] === 't') tableScanned(path[2]);
  if (path) { history.replaceState(null, '', `/#/${{ t: 'table', r: 'r', d: 'demo/rejoindre' }[path[1]]}/${path[2]}`); }
  const { parts, query } = parseHash();
  // QR codes printed before the /t/… addresses open /#/qr/…: a scan too. The address shown from
  // then on is /#/table/…, so the one a guest copies and sends is never taken for a scan.
  if (parts[0] === 'qr') {
    if (parts.length === 4) tableScanned(parts.slice(1).join('/'));
    parts[0] = 'table';
    history.replaceState(null, '', location.hash.replace(/^#\/qr\//, '#/table/'));
  }
  const [first] = parts;
  if (first !== 'app' && first !== 'admin') barColor('#6D28D9');
  const ctl = lifecycle();

  if (first === 'demo' && parts[1] === 'rejoindre' && parts[2]) {
    try {
      const res = await post('/api/demo/join', { code: parts[2] });
      setToken(res.token);
      state.meta = null;
      await refreshMeta();
      toast(t(`Démo ouverte : vous êtes ${res.user.name}`, `Demo opened: you are ${res.user.name}`));
      history.replaceState(null, '', '/#/app');
      return route();
    } catch (err) {
      toast(err.message, 'err');
      return redirect('/');
    }
  }
  if (first === 'table') {
    root.dataset.view = 'public';
    return renderPublicQr(root, parts.slice(1), query, ctl);
  }
  if (first === 'r') {
    root.dataset.view = 'public';
    return renderPublicVenue(root, parts.slice(1), query, ctl);
  }
  // Appli Sika pour les clients : MISE DE CÔTÉ (voir l'import en haut du fichier).
  // if (first === 'sika' || first === 'explore') {
  //   root.dataset.view = 'public';
  //   return renderClientApp(root, parts.slice(1), query, ctl);
  // }

  // '/#features' is the address the help pages use for the features of the home page.
  if (!first || first === 'features') {
    if (state.token) return redirect('/app');
    root.dataset.view = 'landing';
    renderLanding(root, { changeLang: (code) => { setLang(code); rerender(); }, go });
    if (first) document.getElementById(first)?.scrollIntoView({ block: 'start' });
    return;
  }

  if (first === 'login' || first === 'register') {
    if (state.token) return redirect('/app');
    root.dataset.view = 'auth';
    return renderAuth(root, first, { go, rerender });
  }

  if (first !== 'app' && first !== 'admin') return redirect('/');
  if (!state.token) return redirect('/login');

  if (!state.meta) {
    try { await refreshMeta(); } catch (err) {
      if (err.status === 401) return;
      clear(root).append(h('div', { class: 'empty' }, err.message));
      return;
    }
  }
  if (state.meta.user.mustChangePassword) setTimeout(forcePasswordChange, 50);

  // /app → first module; /app/:mod → dashboard
  if (first === 'app') {
    const [, modId, page] = parts;
    if (!modId) {
      const firstMod = state.meta.modules[0];
      if (!firstMod) return redirect('/admin/settings');
      return redirect(`/app/${firstMod.id}/${firstPage(firstMod, state.meta.user.perms) || 'dashboard'}`);
    }
    const mod = moduleById(modId);
    if (!mod) {
      clear(root).append(h('div', { class: 'empty' }, icon('lock'), t('Cette page n’existe pas pour votre type d’établissement.', 'This page does not exist for your kind of venue.')));
      return;
    }
    // Each role lands on its own first screen and cannot open the others by typing the address.
    const allowed = page && canOpen(mod, page, state.meta.user.perms);
    if (!allowed) {
      const home = firstPage(mod, state.meta.user.perms);
      if (home && home !== page) return redirect(`/app/${modId}/${home}`);
      if (!home) {
        clear(shell(modId, '')).append(h('div', { class: 'empty' }, icon('lock'), t('Aucun écran n’est ouvert à votre rôle. Demandez au responsable.', 'No screen is open to your role. Ask your manager.')));
        return;
      }
    }
    const content = shell(modId, page);
    return renderModulePage(content, mod, page, query, ctl);
  }

  // admin pages: same rule as the menu, typing the address does not open a page the role cannot use.
  const page = parts[1] || 'supervision';
  const perms = state.meta.user.perms;
  const has = (p) => perms.includes('*') || perms.includes(p);
  const ADMIN_NEED = { supervision: () => has('core.supervise'), members: () => has('core.users'), settings: () => has('core.settings'),
    appearance: () => has('core.settings'), subscription: () => has('core.settings'), sites: () => state.meta.user.role === 'owner', platform: () => !!state.meta.user.superAdmin };
  if (!ADMIN_NEED[page]?.()) return redirect('/app');
  const content = shell('admin', page);
  const ctxBase = { content, ctl, query, rerender, go, user: state.meta.user, company: state.meta.company };
  if (page === 'supervision') return hasFeature('supervision') ? supervisionPage({ ...ctxBase }) : lockedPage(content, 'supervision');
  if (page === 'subscription') return subscriptionPage({ ...ctxBase, refreshMeta });
  if (page === 'members') return membersPage({ ...ctxBase });
  if (page === 'sites') return sitesPage({ ...ctxBase, refreshMeta });
  if (page === 'platform') return platformPage({ ...ctxBase });
  if (page === 'settings') return settingsPage({ ...ctxBase, refreshMeta });
  if (page === 'appearance') return appearancePage({ ...ctxBase, refreshMeta });
  return content.append(h('div', { class: 'empty' }, t('Page introuvable', 'Page not found')));
}

async function renderModulePage(content, mod, page, query, ctl) {
  const ctx = { content, mod, page, query, ctl, meta: state.meta, rerender, go, refreshMeta };
  // Screens outside the venue's offer show what unlocks them instead.
  const navItem = (NAV[mod.id] || []).find((x) => (x.coll || x.page) === page);
  const locked = mod.collections[page]?.locked?.feature || (navItem?.feature && !hasFeature(navItem.feature) ? navItem.feature : null);
  if (locked) return lockedPage(content, locked);
  const hasCustom = ['dashboard', 'plan', 'pos', 'kitchen', 'bar', 'cashier', 'qr', 'invoices', 'reports', 'reviews'].includes(page);
  if (hasCustom) return hospitalityPage(ctx);
  if (GROWTH_PAGES.includes(page)) return growthPage(ctx);
  if (mod.collections[page]) return crudPage(ctx);
  content.append(h('div', { class: 'empty' }, t('Page introuvable', 'Page not found')));
}

// Global error surface for unexpected promise rejections.
window.addEventListener('unhandledrejection', (e) => {
  if (e.reason?.status === 401) return;
  console.error(e.reason);
});

window.addEventListener('hashchange', () => route());
// A venue's short address (/r/le-mbongui) opens its public page.
{
  const short = /^\/r\/([a-z0-9-]{3,40})\/?$/i.exec(location.pathname);
  if (short && !location.hash) history.replaceState(null, '', `/#/r/${short[1].toLowerCase()}`);
}
route();
registerWorker();
