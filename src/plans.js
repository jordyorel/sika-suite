// Subscription offers. Each offer unlocks a set of features; the server checks them on every
// request (`ctx.feature(key)`), the interface only shows locks and what the next offer adds.
//
// A new feature starts in the test venues: write `testing: true` on its line below and add it to the
// offers it will belong to. The other venues then see nothing of it (no menu entry, no lock, no line in
// the offers, and its routes answer 404). Opening it to everyone = removing `testing: true`.
// Prices are placeholders until subscription payment is built (marked "à venir" in the app).

export const FEATURES = {
  // Essentiel
  qr_ordering: { fr: 'Menu QR à l’image de l’établissement, commande à table, suivi en direct', en: 'Branded QR menu, table ordering, live tracking' },
  mobile_money: { fr: 'Paiement MTN MoMo, Airtel Money ou au comptoir', en: 'MTN MoMo, Airtel Money or counter payment' },
  // Its venues are only made by the Sika team while it is tried (src/app.js, createVenue).
  rental: { fr: 'Location de véhicules : parc, planning, départs et retours, cautions', en: 'Vehicle rental: fleet, planning, departures and returns, deposits', testing: true },
  videos: { fr: 'Courtes vidéos dans l’appli SIKA', en: 'Short videos in the SIKA app', testing: true },
  counter_orders: { fr: 'Commandes au comptoir : notes ouvertes, « Servi tout de suite », papier d’une serveuse', en: 'Counter orders: open tabs, “Served right away”, a waiter’s paper', testing: true },
  floor: { fr: 'Tables et QR codes, prise de commande, cuisine, caisse, factures', en: 'Tables and QR codes, order taking, kitchen, till, invoices' },
  daily_sales: { fr: 'Ventes du jour et clôture de caisse', en: 'Daily sales and cash closing' },
  // Pro
  unlimited_staff: { fr: 'Comptes personnel illimités', en: 'Unlimited staff accounts' },
  stock: { fr: 'Stock lié aux ventes et alertes de rupture', en: 'Stock linked to sales, low-stock alerts' },
  reports: { fr: 'Rapports par période : ventes, produits phares, heures de pointe, moyens de paiement, export', en: 'Period reports: sales, best sellers, peak hours, payment methods, export' },
  supervision: { fr: 'Supervision à distance en direct', en: 'Live remote supervision' },
  reservations: { fr: 'Réservations et événements', en: 'Bookings and events' },
  margins: { fr: 'Marges par plat', en: 'Margins per dish' },
  delivery: { fr: 'Livraisons', en: 'Deliveries' },
  customers: { fr: 'Base clients au scan et promos SMS (envoi à brancher)', en: 'Customer list from scans, SMS promos (sending to be connected)' },
  // Premium
  multi_site: { fr: 'Plusieurs établissements sur un compte', en: 'Several venues on one account' },
  advanced_charts: { fr: 'Graphiques détaillés, comparaison de périodes et de sites', en: 'Detailed charts, period and site comparison' },
  forecasts: { fr: 'Prévisions (affluence, ventes, achats) calculées sur votre historique', en: 'Forecasts (traffic, sales, purchasing) from your history' },
  monthly_review: { fr: 'Bilan mensuel automatique avec conseils', en: 'Automatic monthly review with advice' },
  accounting: { fr: 'Espace comptable : ventes, encaissements, clôtures, dépenses, export Excel', en: 'Accounting space: sales, payments, closings, expenses, Excel export' },
  loyalty: { fr: 'Fidélité et campagnes ciblées', en: 'Loyalty and targeted campaigns', soon: true },
  priority_support: { fr: 'Accompagnement prioritaire', en: 'Priority support' },
};

/** Can this venue know about the feature? Those being tried exist only for the test venues. */
export const isKnown = (c, feature) => !FEATURES[feature]?.testing || !!c?.testVenue;
const known = (c, features) => features.filter((f) => isKnown(c, f));

const ESSENTIEL = ['qr_ordering', 'mobile_money', 'floor', 'daily_sales', 'rental', 'videos', 'counter_orders'];
const PRO = [...ESSENTIEL, 'unlimited_staff', 'stock', 'reports', 'supervision', 'reservations', 'margins', 'delivery', 'customers'];
const PREMIUM = [...PRO, 'multi_site', 'advanced_charts', 'forecasts', 'monthly_review', 'accounting', 'loyalty', 'priority_support'];

export const PLANS = {
  essentiel: { label: 'Essentiel', tagline: { fr: 'Pour commencer : la salle, le QR et la caisse.', en: 'To start: floor, QR and till.' }, price: null, staffLimit: 3, features: ESSENTIEL },
  pro: { label: 'Pro', tagline: { fr: 'Pour piloter : stock, rapports et équipe illimitée.', en: 'To manage: stock, reports, unlimited team.' }, price: null, staffLimit: null, features: PRO },
  premium: { label: 'Premium', tagline: { fr: 'Pour grandir : plusieurs sites, prévisions et fidélité.', en: 'To grow: several sites, forecasts, loyalty.' }, price: null, staffLimit: null, features: PREMIUM },
};
export const PLAN_ORDER = ['essentiel', 'pro', 'premium'];
export const TRIAL_DAYS = 7;
/** Days an offer stays open after it is chosen while the payment is being checked. */
export const GRACE_DAYS = 7;

/** Lowest offer that includes a feature. */
export const planFor = (feature) => PLAN_ORDER.find((p) => PLANS[p].features.includes(feature)) || 'premium';

/**
 * Where a venue stands. During the free trial everything is open (Premium). When the trial is over
 * and no offer was chosen, the account is read-only until the owner picks one.
 */
export function subscriptionOf(c) {
  const plan = PLANS[c.plan] ? c.plan : 'trial';
  if (plan === 'trial') {
    const ends = c.trialEndsAt ? new Date(c.trialEndsAt).getTime() : null;
    const expired = !!ends && Date.now() > ends;
    return {
      plan: 'trial', label: 'Essai gratuit', status: expired ? 'expired' : 'trial', trialEndsAt: c.trialEndsAt || null,
      daysLeft: ends ? Math.max(0, Math.ceil((ends - Date.now()) / 864e5)) : null,
      features: expired ? [] : known(c, PREMIUM), staffLimit: null,
    };
  }
  const p = PLANS[plan];
  const sub = c.subscription || {};
  let status = sub.status || 'active';
  const now = Date.now();
  // Chosen but not paid yet: open until the end of the trial plus a grace period.
  const graceUntil = status === 'payment_pending' && sub.chosenAt
    ? new Date(Math.max(Date.parse(sub.chosenAt), c.trialEndsAt ? Date.parse(c.trialEndsAt) : 0) + GRACE_DAYS * 864e5).toISOString()
    : null;
  if (status === 'active' && sub.paidUntil && now > Date.parse(`${sub.paidUntil}T23:59:59Z`)) status = 'expired';
  if (status === 'payment_pending' && graceUntil && now > Date.parse(graceUntil)) status = 'expired';
  const blocked = status === 'expired' || status === 'suspended';
  const until = sub.paidUntil || graceUntil;
  return {
    plan, label: p.label, status, chosenAt: sub.chosenAt || null, paidUntil: sub.paidUntil || null, graceUntil,
    requestedPlan: sub.requestedPlan && PLANS[sub.requestedPlan] ? sub.requestedPlan : null,
    features: blocked ? [] : known(c, p.features), staffLimit: p.staffLimit, trialEndsAt: c.trialEndsAt || null,
    daysLeft: until && !blocked ? Math.max(0, Math.ceil((Date.parse(until.length === 10 ? `${until}T23:59:59Z` : until) - now) / 864e5)) : null,
  };
}

export const hasFeature = (c, feature) => subscriptionOf(c).features.includes(feature);
