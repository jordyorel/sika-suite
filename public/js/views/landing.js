// Public landing page: value proposition, the kinds of venues served, calls to action.
import { t, state, get, post, setToken } from '../core.js';
import { secondNumber, signupLink } from '../signup.js';
import { h, icon, clear, toast, carousel, sikaBrand } from '../ui.js';

const FEATURES = [
  { icon: 'shield', fr: ['Un espace sécurisé par établissement', 'Chaque établissement dispose de son propre espace, isolé et protégé. Mots de passe hachés, sessions expirables.'],
    en: ['A secure space for every venue', 'Each venue gets its own isolated, protected workspace. Hashed passwords and expiring sessions.'] },
  { icon: 'lock', fr: ['Rôles & autorisations', 'Propriétaire, manager, caissier, serveur, cuisinier, barman, comptable : chacun voit et fait uniquement ce qui le concerne.'],
    en: ['Roles & permissions', 'Owner, manager, cashier, waiter, cook, bartender, accountant: everyone sees and does only what concerns them.'] },
  { icon: 'eye', fr: ['Supervision à distance', 'Suivez en temps réel vos ventes, tables, stocks et activité d’équipe depuis n’importe quel appareil.'],
    en: ['Remote supervision', 'Follow sales, tables, stock and team activity in real time from any device.'] },
  { icon: 'qr', fr: ['Commande par QR code', 'Vos clients scannent le QR de leur table, consultent le menu et commandent. La commande part directement en cuisine.'],
    en: ['QR code ordering', 'Guests scan their table’s QR code, browse the menu and order. The ticket goes straight to the kitchen.'] },
  { icon: 'receipt', fr: ['Caisse, factures & TVA', 'Paiements multiples (espèces, carte, mobile money), factures numérotées, clôture de caisse, TVA paramétrable.'],
    en: ['Cashier, invoices & tax', 'Split payments (cash, card, mobile money), numbered invoices, cash closing, configurable VAT.'] },
  { icon: 'mobile', fr: ['Une page à votre image', 'Logo, couleurs, photos de vos plats : vos clients commandent sur une page qui vous ressemble, puis suivent leur commande en direct.'],
    en: ['A page that looks like you', 'Logo, colours, dish photos: guests order on a page that looks like your place, then follow their order live.'] },
];

// In-page links: the hash router owns location.hash, so scroll by hand instead of navigating.
const jump = (id) => (e) => {
  e.preventDefault();
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

// Opens the visitor's own copy of the demo venue (fictional restaurant) without signing up:
// everything can be used, and the copy is deleted after a while (src/sandbox.js).
async function startDemo(e, go, kind = 'restaurant') {
  e?.preventDefault();
  const btn = e?.currentTarget;
  if (btn) btn.setAttribute('aria-busy', 'true');
  try {
    const res = await post('/api/demo/start', { kind });
    setToken(res.token);
    state.meta = null;
    go('/app');
  } catch (err) {
    toast(err.message || t('La démo est indisponible pour le moment.', 'The demo is unavailable right now.'), 'err');
  } finally {
    if (btn) btn.removeAttribute('aria-busy');
  }
}

// Short weekday name and day/month for the demo preview chart.
const weekday = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { weekday: 'short' }).replace('.', '');
const dayMonth = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'short' });
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const money = (n, cur = 'XAF') => `${Math.round(n).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')} ${cur === 'XAF' ? 'FCFA' : cur}`;

export function renderLanding(root, { changeLang, go }) {
  const demoBtn = (cls, ...label) => h('a', { class: cls, href: '#/', onclick: (e) => startDemo(e, go) }, ...label);
  // Elsewhere on the page, "Voir la démo" leads to the three choices.
  const toDemo = (cls, ...label) => h('a', { class: cls, href: '#/', onclick: (e) => jump('demo')(e) }, ...label);

  // ---- header: logo, language, menu (links and account buttons fold into it on a phone) ----
  const langPick = h('label', { class: 'lang-pick' }, icon('globe'),
    h('select', { 'aria-label': t('Langue', 'Language'), onchange: (e) => changeLang(e.target.value) },
      h('option', { value: 'fr', selected: state.lang === 'fr' }, 'FR'),
      h('option', { value: 'en', selected: state.lang === 'en' }, 'EN')),
    icon('down'));
  const closeMenu = () => { menu.classList.remove('open'); burger.setAttribute('aria-expanded', 'false'); };
  const link = (id, text) => h('a', { href: '#/', onclick: (e) => { closeMenu(); jump(id)(e); } }, text);
  const menu = h('nav', { class: 'nav-links', id: 'landing-menu', 'aria-label': t('Principal', 'Main') },
    link('modules', t('Établissements', 'Venues')),
    link('features', t('Fonctionnalités', 'Features')),
    link('demo', t('Démo', 'Demo')),
    h('div', { class: 'nav-menu-actions' },
      h('a', { class: 'btn btn-ghost', href: '#/login' }, t('Se connecter', 'Sign in')),
      signupLink({ class: 'btn btn-primary' })));
  const burger = h('button', {
    class: 'icon-btn nav-burger', type: 'button', 'aria-label': t('Menu', 'Menu'), 'aria-expanded': 'false', 'aria-controls': 'landing-menu',
    onclick: () => { const open = !menu.classList.contains('open'); menu.classList.toggle('open', open); burger.setAttribute('aria-expanded', String(open)); },
  }, icon('menu'));
  const nav = h('header', { class: 'topnav' },
    h('div', { class: 'wrap' },
      sikaBrand('#/'),
      menu,
      h('div', { class: 'nav-actions' },
        langPick,
        h('a', { class: 'btn btn-ghost only-wide', href: '#/login' }, t('Se connecter', 'Sign in')),
        signupLink({ class: 'btn btn-primary only-wide' }),
        burger)));

  // ---- hero ----
  const hero = h('section', { class: 'hero hero-v2' },
    h('div', { class: 'wrap hero-grid' },
      h('div', { class: 'hero-copy' },
        h('h1', {}, t('Pilotez votre activité', 'Run your business'), h('br'), h('span', { class: 'grad' }, t('en toute simplicité.', 'with ease.'))),
        h('p', { class: 'lead' }, t(
          'Restaurant, bar, lounge, boîte de nuit, hôtel ou location de véhicules : Sika Suite centralise vos opérations, vos équipes et vos finances dans un seul espace.',
          'Restaurant, bar, lounge, nightclub, hotel or vehicle rental: Sika Suite brings your operations, your teams and your finances together in one place.')),
        h('div', { class: 'hero-cta' },
          h('div', { class: 'signup-ways' }, signupLink({ class: 'btn btn-primary btn-lg' }), secondNumber()),
          toDemo('btn btn-lg btn-outline', icon('play'), t('Voir la démo', 'See the demo'))),
        h('div', { class: 'hero-trust' },
          h('span', {}, icon('badgeCheck'), t('Sans engagement', 'No commitment')),
          h('span', {}, icon('shield'), t('Données sécurisées', 'Secure data')))),
      h('div', { class: 'hero-visual', 'aria-hidden': 'true' },
        h('div', { class: 'hero-orbit' }),
        h('div', { class: 'hero-disc' }, h('img', { src: '/img/hero.jpg', alt: '', loading: 'eager' })),
        h('span', { class: 'hero-sparkle' }, icon('sparkle')),
        h('div', { class: 'hero-dots' }),
        h('div', { class: 'float-card float-revenue' },
          h('small', {}, t('Chiffre d’affaires', 'Revenue')),
          h('b', {}, '1 250 000 ', h('em', {}, 'FCFA')),
          h('span', { class: 'up' }, icon('trend'), '24,5 %'),
          sparkline()),
        h('div', { class: 'float-card float-paid' },
          h('span', { class: 'ok-dot' }, icon('check')),
          h('div', {}, h('small', {}, t('Paiement reçu', 'Payment received')), h('b', {}, '+ 25 000 FCFA'))))));

  // ---- photo carousel ----
  const toModules = (e) => jump('modules')(e);
  const discover = t('Découvrir le module', 'Explore the module');
  // Our own photos, shown while no venue has a paid banner running.
  const houseSlides = [
    { img: '/img/slide-bar.jpg', eyebrow: t('Bar', 'Bar'), title: t('Le comptoir et les consommations', 'The counter and the tabs'), cta: discover, onclick: toModules },
    { img: '/img/slide-plats.jpg', eyebrow: t('Restaurant', 'Restaurant'), title: t('Les plats à la carte', 'The dishes on the menu'), cta: discover, onclick: toModules },
    { img: '/img/slide-cuisine.jpg', eyebrow: t('Cuisine', 'Kitchen'), title: t('La préparation des plats', 'Preparing the dishes'), cta: discover, onclick: toModules },
    { img: '/img/slide-salle.jpg', eyebrow: t('Salle', 'Dining room'), title: t('Le service à table', 'Table service'), cta: discover, onclick: toModules },
  ];
  const slidesWrap = h('div', { class: 'wrap' }, carousel(houseSlides, { label: t('Les modules en images', 'The modules in pictures') }));
  const slides = h('section', { class: 'section slides-section' }, slidesWrap);
  // Paid banners (set in the platform space) take the carousel while they run.
  get('/api/ads').then((ads) => {
    if (!ads?.length) return;
    const adSlides = ads.map((ad) => ({
      img: ad.image, eyebrow: ad.eyebrow || t('À découvrir', 'Discover'), title: ad.title, tag: t('Sponsorisé', 'Sponsored'),
      cta: ad.link ? (ad.link.startsWith('tel:') ? t('Appeler', 'Call') : t('Découvrir', 'Discover')) : null,
      href: ad.link || null, external: !!ad.link && !ad.link.startsWith('tel:'),
      onclick: () => { fetch(`/api/ads/${encodeURIComponent(ad.id)}/click`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {}); },
    }));
    slidesWrap.replaceChildren(carousel(adSlides, { label: t('Établissements à découvrir', 'Places to discover') }));
  }).catch(() => {});

  const features = h('section', { class: 'section', id: 'features' },
    h('div', { class: 'wrap' },
      h('div', { class: 'section-head' },
        h('h2', {}, t('Tout ce qu’il faut, rien de superflu', 'Everything you need, nothing you don’t')),
        h('p', {}, t('Des outils conçus avec les équipes de terrain : rapides aux heures de pointe, clairs pour la direction.',
          'Tools designed with frontline teams: fast at peak hours, clear for management.'))),
      h('div', { class: 'features' }, ...FEATURES.map((f) => h('article', { class: 'feature' },
        h('div', { class: 'ico' }, icon(f.icon)),
        h('h3', {}, t(f.fr[0], f.en[0])),
        h('p', {}, t(f.fr[1], f.en[1])))))));

  const modules = h('section', { class: 'section alt', id: 'modules' },
    h('div', { class: 'wrap' },
      h('div', { class: 'section-head' },
        h('h2', {}, t('Pensé pour chaque établissement', 'Made for every kind of venue')),
        h('p', {}, t('SIKA SUITE s’adapte à votre activité.', 'SIKA SUITE adapts to your business.'))),
      h('div', { class: 'modules' },
        moduleCard('a', 'restaurant', t('Gestion de restaurant', 'Restaurant management'),
          t('Menus, produits, prix, tables, commandes, serveurs, caisse, factures et paiements.', 'Menus, products, prices, tables, orders, waiters, cashier, invoices and payments.'),
          [t('Commande par QR code', 'QR code ordering'), t('Suivi de la cuisine en temps réel', 'Live kitchen tracking'), t('Stocks & rapports de ventes', 'Stock & sales reports')]),
        moduleCard('b', 'bar', t('Bar', 'Bar'),
          t('Boissons, bouteilles, verres, tables, barmen et caisse.', 'Drinks, bottles, glassware, tables, bartenders and cashier.'),
          [t('Consommations par table', 'Tab tracking per table'), t('Écran Bar en temps réel', 'Live Bar screen'), t('Stock des bouteilles', 'Bottle stock')]),
        moduleCard('c', 'lounge', t('Lounge bar', 'Lounge bar'),
          t('Cocktails, bouteilles et tables VIP, avec ou sans cuisine.', 'Cocktails, bottles and VIP tables, with or without a kitchen.'),
          [t('Tables VIP & consommation minimale', 'VIP tables & minimum spend'), t('Événements & soirées', 'Events & nights'), t('Commande par QR code', 'QR code ordering')]),
        moduleCard('d', 'club', t('Boîte de nuit', 'Nightclub'),
          t('Tables VIP, bouteilles, soirées et commandes depuis la table, même quand la musique est forte.', 'VIP tables, bottles, events and table ordering, even when the music is loud.'),
          [t('Tables VIP & consommation minimale', 'VIP tables & minimum spend'), t('Soirées & prix d’entrée', 'Events & entry price'), t('Commande par QR code', 'QR code ordering')]),
        moduleCard('b', 'hotel', t('Hôtel', 'Hotel'),
          t('Chambres, prix, planning, réservations, arrivées et départs, ménage, factures.', 'Rooms, prices, planning, bookings, check-in and check-out, housekeeping, invoices.'),
          [t('Réservation dans l’appli Sika', 'Booking in the Sika app'), t('Jamais deux fois la même chambre', 'Never the same room twice'), t('Suivi du ménage', 'Housekeeping tracking')]),
        moduleCard('a', 'rental', t('Location de véhicules', 'Vehicle rental'),
          t('Véhicules, prix, planning, réservations, départs et retours, cautions, factures.', 'Vehicles, prices, planning, bookings, pick-ups and returns, deposits, invoices.'),
          [t('Réservation dans l’appli Sika', 'Booking in the Sika app'), t('Jamais deux fois le même véhicule', 'Never the same vehicle twice'), t('État du véhicule au départ et au retour', 'Vehicle condition at pick-up and return')]))));

  // ---- demo: live figures of the demo venue, and a preview of its dashboard ----
  const point = (n, text) => h('li', {}, h('b', {}, n), text);
  const points = h('ul', { class: 'demo-points' },
    point('2', t(' mois d’historique', ' months of history')),
    point('1 000+', t(' commandes', ' orders')),
    point('300', t(' avis clients', ' guest reviews')),
    point('0', t(' inscription', ' sign-up')));
  const amount = h('b', { class: 'dp-amount' }, '—');
  const pill = h('span', { class: 'dp-pill' }, '…');
  const bars = h('div', { class: 'dp-bars' }, ...[...Array(7)].map(() => h('div', { class: 'dp-col' }, h('i', { style: { height: '30%' } }), h('span', {}, ''))));
  const preview = h('div', { class: 'demo-preview' },
    h('div', { class: 'dp-banner', style: { backgroundImage: 'url("/img/demo.jpg")' } },
      h('span', { class: 'dp-chip' }, t('Établissement démo', 'Demo venue')),
      h('b', { class: 'dp-name' }, 'La Terrasse du Fleuve'),
      h('span', { class: 'dp-city' }, 'Brazzaville · Congo')),
    h('div', { class: 'dp-body' },
      h('div', { class: 'dp-head' }, h('div', {}, h('small', {}, t('Montant encaissé', 'Amount collected')), amount), pill),
      bars,
      demoBtn('btn btn-block dp-open', icon('play'), t('Ouvrir le tableau de bord', 'Open the dashboard'))));
  get('/api/demo/preview').then((d) => {
    const big = (n) => (n >= 1000 ? `${(Math.floor(n / 1000) * 1000).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')}+` : String(n));
    points.replaceChildren(
      point(String(d.months), t(' mois d’historique', ' months of history')),
      point(big(d.orders), t(' commandes', ' orders')),
      point(String(d.reviews), t(' avis clients', ' guest reviews')),
      point('0', t(' inscription', ' sign-up')));
    const last = d.days[d.days.length - 1];
    amount.textContent = money(last.revenue, d.currency);
    pill.textContent = `${dayMonth(last.date)} · ${last.sales} ${t(last.sales > 1 ? 'ventes' : 'vente', last.sales > 1 ? 'sales' : 'sale')}`;
    const max = Math.max(1, ...d.days.map((x) => x.revenue));
    bars.replaceChildren(...d.days.map((x, i) => h('div', { class: `dp-col${i === d.days.length - 1 ? ' on' : ''}`, title: money(x.revenue, d.currency) },
      h('i', { style: { height: `${Math.max(6, (x.revenue / max) * 100)}%` } }),
      h('span', {}, cap(weekday(x.date))))));
  }).catch(() => { preview.querySelector('.dp-body .dp-head')?.remove(); bars.remove(); });

  const demo = h('section', { class: 'section', id: 'demo' },
    h('div', { class: 'wrap' },
      h('div', { class: 'demo-card' },
        h('div', {},
          h('span', { class: 'eyebrow' }, icon('play'), t('Démo à manipuler', 'Hands-on demo')),
          h('h2', {}, t('Essayez SIKA avec votre type d’établissement', 'Try SIKA with your kind of venue')),
          h('p', {}, t('Restaurant, lounge bar ou boîte de nuit : choisissez ci-dessous. Un établissement fictif rien que pour vous, avec des mois d’activité : rapports et graphiques remplis, prévisions, marges, avis clients et tables en service. Prenez des commandes, encaissez, modifiez la carte, commandez comme un client depuis votre téléphone et regardez la commande arriver en cuisine. Sans inscription.',
            'Restaurant, lounge bar or nightclub: pick one below. A fictional venue just for you, with months of activity: full reports and charts, forecasts, margins, guest reviews and tables in service. Take orders, cash in, edit the menu, order as a guest from your phone and watch it reach the kitchen. No sign-up.')),
          points),
        preview),
      // Three demos, three ways of working.
      h('div', { class: 'demo-kinds' },
        ...[
          ['restaurant', 'kitchen', t('Restaurant', 'Restaurant'), 'La Terrasse du Fleuve',
            t('Salle et terrasse, écran Cuisine pour les plats, écran Bar pour les boissons, livraison et commande en ligne.', 'Dining room and terrace, Kitchen screen for dishes, Bar screen for drinks, delivery and online ordering.')],
          ['lounge', 'cocktail', t('Lounge bar', 'Lounge bar'), 'Le Kintélé Lounge',
            t('Bar avec cuisine : grillades en cuisine, cocktails et bouteilles au bar, carrés VIP, soirées et réservations.', 'Bar with a kitchen: grills in the kitchen, cocktails and bottles at the bar, VIP areas, events and bookings.')],
          ['nightclub', 'ticket', t('Boîte de nuit', 'Nightclub'), 'Club Mosaïque',
            t('Tout se prépare au bar : carrés VIP, service bouteilles, commande depuis la table par QR code, soirées et réservations. Pas de cuisine.', 'Everything is made at the bar: VIP areas, bottle service, ordering from the table by QR code, events and bookings. No kitchen.')],
        ].map(([kind, ic, label, name, text]) => h('a', { class: 'demo-kind', href: '#/', onclick: (e) => startDemo(e, go, kind) },
          h('span', { class: 'dk-icon' }, icon(ic)),
          h('span', { class: 'dk-label' }, label),
          h('b', {}, name),
          h('p', {}, text),
          h('span', { class: 'dk-go' }, icon('play'), t('Essayer cette démo', 'Try this demo')))))));

  const cta = h('section', { class: 'section', id: 'cta' },
    h('div', { class: 'wrap' },
      h('div', { class: 'cta' },
        h('h2', {}, t('Prêt à passer à SIKA SUITE ?', 'Ready to switch to SIKA SUITE?')),
        h('p', {}, t('Votre espace, votre équipe et votre caisse au même endroit.', 'Your workspace, your team and your cashier in one place.')),
        h('div', { class: 'hero-cta', style: { justifyContent: 'center' } },
          h('div', { class: 'signup-ways' }, signupLink({ class: 'btn btn-primary btn-lg', style: { background: '#fff', color: '#4c1d95' } }), secondNumber()),
          h('a', { class: 'btn btn-ghost btn-lg', href: '#/login' }, t('J’ai déjà un compte', 'I already have an account')),
          toDemo('btn btn-ghost btn-lg', icon('eye'), t('Voir la démo', 'See the demo'))))));

  // ---- footer: the help pages are a separate static site (docs-site/, built into public/docs/) ----
  // Links name the files (.html): any server finds them, without a rule of its own.
  const footCol = (title, ...links) => h('nav', { class: 'footer-col', 'aria-label': title },
    h('h3', {}, title),
    h('ul', {}, ...links.map((l) => h('li', {}, l))));
  const to = (href, text) => h('a', { href }, text);
  const footer = h('footer', { class: 'footer' },
    h('div', { class: 'wrap' },
      h('div', { class: 'footer-grid' },
        h('div', { class: 'footer-about' },
          sikaBrand('#/'),
          h('p', {}, t('L’outil de gestion des restaurants, bars, lounge bars, boîtes de nuit, hôtels et locations de véhicules.', 'The management tool for restaurants, bars, lounge bars, nightclubs, hotels and vehicle rentals.'))),
        footCol(t('Produit', 'Product'),
          h('a', { href: '#/', onclick: jump('features') }, t('Fonctionnalités', 'Features')),
          to('/docs/centre-aide/abonnement.html', t('Offres et tarifs', 'Plans and pricing')),
          demoBtn('', t('Essayer la démo', 'Try the demo'))),
        footCol(t('Aide', 'Help'),
          to('/docs/guide-demarrage.html', t('Guide de démarrage', 'Getting started')),
          to('/docs/index.html', t('Centre d’aide', 'Help centre')),
          to('/docs/faq.html', t('Questions fréquentes', 'FAQ')),
          to('/docs/contact.html', t('Nous contacter', 'Contact us'))),
        footCol(t('Légal', 'Legal'),
          to('/docs/legal/conditions.html', t('Conditions d’utilisation', 'Terms of use')),
          to('/docs/legal/confidentialite.html', t('Confidentialité', 'Privacy')),
          to('/docs/legal/mentions-legales.html', t('Mentions légales', 'Legal notice')))),
      h('p', { class: 'footer-copy' }, `© ${new Date().getFullYear()} Sika Suite`)));

  clear(root).append(h('div', { class: 'landing' }, nav, hero, slides, modules, features, demo, cta, footer));
}

// Small revenue curve for the floating card of the hero.
function sparkline() {
  const span = document.createElement('span');
  span.className = 'spark';
  span.innerHTML = `<svg viewBox="0 0 160 36" preserveAspectRatio="none"><defs><linearGradient id="sp-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a78bfa" stop-opacity=".35"/><stop offset="1" stop-color="#a78bfa" stop-opacity="0"/></linearGradient></defs>
    <path d="M0 28 C12 22 18 30 30 24 S48 12 60 20 S78 30 92 18 S112 8 124 16 S144 6 160 4 V36 H0Z" fill="url(#sp-g)"/>
    <path d="M0 28 C12 22 18 30 30 24 S48 12 60 20 S78 30 92 18 S112 8 124 16 S144 6 160 4" fill="none" stroke="#7c3aed" stroke-width="2.5" stroke-linecap="round"/></svg>`;
  return span;
}

function moduleCard(variant, iconName, title, text, bullets) {
  return h('article', { class: `module-card ${variant === 'a' ? '' : variant}`.trim() },
    h('div', { class: 'ico' }, icon(iconName === 'restaurant' ? 'cake' : iconName === 'bar' ? 'bar' : iconName === 'lounge' ? 'cocktail' : iconName === 'hotel' ? 'bed' : iconName === 'rental' ? 'car' : 'star')),
    h('h3', {}, title),
    h('p', {}, text),
    h('ul', {}, ...bullets.map((b) => h('li', {}, b))));
}
