// Public landing page: value proposition, the kinds of venues served, calls to action.
import { t, state, post, setToken } from '../core.js';
import { h, icon, clear, langSwitch, toast } from '../ui.js';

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

// Opens the public demo venue (fictional restaurant, read-only) without signing up.
async function startDemo(e, go) {
  e?.preventDefault();
  const btn = e?.currentTarget;
  if (btn) btn.setAttribute('aria-busy', 'true');
  try {
    const res = await post('/api/demo/start');
    setToken(res.token);
    state.meta = null;
    go('/app');
  } catch (err) {
    toast(err.message || t('La démo est indisponible pour le moment.', 'The demo is unavailable right now.'), 'err');
  } finally {
    if (btn) btn.removeAttribute('aria-busy');
  }
}

export function renderLanding(root, { changeLang, go }) {
  const demoBtn = (cls, label) => h('a', { class: cls, href: '#/', onclick: (e) => startDemo(e, go) }, icon('eye'), label);
  const nav = h('header', { class: 'topnav' },
    h('div', { class: 'wrap' },
      h('a', { class: 'brand', href: '#/' }, h('span', { class: 'brand-mark' }, icon('sparkle')), h('span', {}, 'SIKA SUITE')),
      h('nav', { class: 'nav-links', 'aria-label': t('Principal', 'Main') },
        h('a', { href: '#/', onclick: jump('features') }, t('Fonctionnalités', 'Features')),
        h('a', { href: '#/', onclick: jump('modules') }, t('Établissements', 'Venues')),
        h('a', { href: '#/', onclick: jump('demo') }, t('Démo', 'Demo')),
        h('a', { href: '#/', onclick: jump('cta') }, t('Tarifs', 'Pricing'))),
      h('div', { class: 'nav-actions' },
        langSwitch((code) => changeLang(code)),
        h('a', { class: 'btn btn-ghost', href: '#/login' }, t('Se connecter', 'Sign in')),
        h('a', { class: 'btn btn-primary', href: '#/register' }, t('Créer un compte', 'Create an account')))));

  const hero = h('section', { class: 'hero' },
    h('div', { class: 'wrap hero-grid' },
      h('div', {},
        h('span', { class: 'eyebrow' }, icon('sparkle'), t('Restaurants · Bars · Lounges · Boîtes de nuit', 'Restaurants · Bars · Lounges · Nightclubs')),
        h('h1', {}, t('Pilotez ', 'Run '), h('span', { class: 'grad' }, t('votre restaurant, votre bar ou votre club', 'your restaurant, bar or club')), t(' depuis un seul espace.', ' from one workspace.')),
        h('p', { class: 'lead' }, t(
          'SIKA SUITE est la plateforme pensée pour les lieux de sortie en Afrique : commande par QR code, cuisine, bar, caisse, stocks, équipes et factures, réunis dans une interface simple, rapide et sécurisée.',
          'SIKA SUITE is built for places people go out to in Africa: QR ordering, kitchen, bar, cashier, stock, teams and invoices, in one fast, simple and secure interface.')),
        h('div', { class: 'hero-cta' },
          h('a', { class: 'btn btn-primary btn-lg', href: '#/register' }, t('Créer un compte gratuitement', 'Create a free account')),
          demoBtn('btn btn-lg', t('Essayer la démo', 'Try the demo'))),
        h('div', { class: 'hero-badges' },
          h('span', {}, t('Commande par QR code', 'QR code ordering')),
          h('span', {}, t('Rôles & permissions', 'Roles & permissions')),
          h('span', {}, t('Français & English', 'Français & English')),
          h('span', {}, t('Responsive mobile', 'Mobile responsive')))),
      h('div', { class: 'mock', 'aria-hidden': 'true' },
        h('div', { class: 'mock-top' }, h('i', {}), h('i', {}), h('i', {})),
        h('div', { class: 'mock-kpis' },
          h('div', { class: 'mock-kpi dark' }, h('small', {}, t('Encaissé aujourd’hui', 'Collected today')), h('b', {}, '1 284 500 F')),
          h('div', { class: 'mock-kpi' }, h('small', {}, t('Tables occupées', 'Occupied tables')), h('b', {}, '7 / 12')),
          h('div', { class: 'mock-kpi' }, h('small', {}, t('Commandes cuisine', 'Kitchen tickets')), h('b', {}, '4')),
          h('div', { class: 'mock-kpi' }, h('small', {}, t('Commandes QR', 'QR orders')), h('b', {}, '38'))),
        h('div', { class: 'mock-chart' }, ...[40, 62, 48, 77, 58, 90, 70].map((v) => h('i', { style: { height: `${v}%` } }))))));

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
        h('h2', {}, t('Pensé pour chaque lieu de sortie', 'Made for every place people go out')),
        h('p', {}, t('À l’inscription, choisissez votre type d’établissement : SIKA SUITE s’adapte.',
          'Pick your kind of venue when you sign up: SIKA SUITE adapts.'))),
      h('div', { class: 'modules' },
        moduleCard('a', 'restaurant', t('Gestion de restaurant', 'Restaurant management'),
          t('Menus, produits, prix, tables, commandes, serveurs, caisse, factures et paiements.', 'Menus, products, prices, tables, orders, waiters, cashier, invoices and payments.'),
          [t('Commande par QR code', 'QR code ordering'), t('Suivi de la cuisine en temps réel', 'Live kitchen tracking'), t('Stocks & rapports de ventes', 'Stock & sales reports')]),
        moduleCard('b', 'bar', t('Bar & lounge bar', 'Bar & lounge bar'),
          t('Boissons, bouteilles, verres, tables, barmen, consommations par table et événements.', 'Drinks, bottles, glassware, tables, bartenders, tab tracking and events.'),
          [t('Consommations par table', 'Tab tracking per table'), t('Tables VIP & seuils', 'VIP tables & minimum spend'), t('Événements & soirées', 'Events & nights')]),
        moduleCard('c', 'club', t('Boîte de nuit', 'Nightclub'),
          t('Tables VIP, bouteilles, soirées et commandes depuis la table, même quand la musique est forte.', 'VIP tables, bottles, events and table ordering, even when the music is loud.'),
          [t('Tables VIP & consommation minimale', 'VIP tables & minimum spend'), t('Soirées & prix d’entrée', 'Events & entry price'), t('Commande par QR code', 'QR code ordering')]))));

  const demo = h('section', { class: 'section', id: 'demo' },
    h('div', { class: 'wrap' },
      h('div', { class: 'demo-card' },
        h('div', {},
          h('span', { class: 'eyebrow' }, icon('eye'), t('Démo en accès libre', 'Open demo')),
          h('h2', {}, t('Visitez La Terrasse du Fleuve', 'Visit La Terrasse du Fleuve')),
          h('p', {}, t('Un restaurant fictif ouvert depuis 18 mois : des milliers de tickets, des rapports et graphiques remplis, comparaisons, prévisions, marges, avis clients et tables en service. Sans inscription, en lecture seule.',
            'A fictional restaurant open for 18 months: thousands of tickets, full reports and charts, comparisons, forecasts, margins, guest reviews and tables in service. No sign-up, read-only.')),
          h('div', { class: 'hero-cta' }, demoBtn('btn btn-primary btn-lg', t('Essayer la démo', 'Try the demo')))),
        h('ul', { class: 'demo-points' },
          h('li', {}, h('b', {}, '18'), t(' mois d’historique', ' months of history')),
          h('li', {}, h('b', {}, '17 000+'), t(' commandes', ' orders')),
          h('li', {}, h('b', {}, '300'), t(' avis clients', ' guest reviews')),
          h('li', {}, h('b', {}, '0'), t(' inscription', ' sign-up'))))));

  const cta = h('section', { class: 'section', id: 'cta' },
    h('div', { class: 'wrap' },
      h('div', { class: 'cta' },
        h('h2', {}, t('Prêt à passer à SIKA SUITE ?', 'Ready to switch to SIKA SUITE?')),
        h('p', {}, t('Créez votre espace en deux minutes, invitez votre équipe et commencez à encaisser aujourd’hui.',
          'Create your workspace in two minutes, invite your team and start collecting today.')),
        h('div', { class: 'hero-cta', style: { justifyContent: 'center' } },
          h('a', { class: 'btn btn-primary btn-lg', href: '#/register', style: { background: '#fff', color: '#4c1d95' } }, t('Créer un compte', 'Create an account')),
          h('a', { class: 'btn btn-ghost btn-lg', href: '#/login' }, t('J’ai déjà un compte', 'I already have an account')),
          demoBtn('btn btn-ghost btn-lg', t('Voir la démo', 'See the demo'))))));

  const footer = h('footer', { class: 'footer' },
    h('div', { class: 'wrap' },
      h('span', {}, `© ${new Date().getFullYear()} SIKA SUITE · ${t('Gestion de restaurants, bars et clubs', 'Restaurant, bar and club management')}`),
      h('span', {}, t('Données chiffrées au repos & sessions sécurisées', 'Protected sessions & hashed credentials'))));

  clear(root).append(h('div', { class: 'landing' }, nav, hero, features, modules, demo, cta, footer));
}

function moduleCard(variant, iconName, title, text, bullets) {
  return h('article', { class: `module-card ${variant === 'a' ? '' : variant}`.trim() },
    h('div', { class: 'ico' }, icon(iconName === 'restaurant' ? 'cake' : iconName === 'bar' ? 'cocktail' : 'star')),
    h('h3', {}, title),
    h('p', {}, text),
    h('ul', {}, ...bullets.map((b) => h('li', {}, b))));
}
