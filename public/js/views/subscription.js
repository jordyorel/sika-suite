// Subscription: the three offers, the venue's current one, how to pay it (MoMo, transfer, cash,
// checked by the Sika team) and the lock shown on features the offer does not include.
import { state, get, put, post, t, lbl, fmtDate, fmtDateTime, fmtMoney } from '../core.js';
import { canUse } from './nav.js';
import { h, icon, pageHead, badge, loading, clear, toast, toastError, confirmDialog, openModal, table } from '../ui.js';
import { invoicesTable } from './platform.js';

const PLAN_LABEL = { essentiel: 'Essentiel', pro: 'Pro', premium: 'Premium' };
// The features in a few words, for the cards and the comparison (full wording: src/plans.js).
const SHORT = {
  qr_ordering: ['Menu QR et commande à table', 'QR menu and table ordering'], mobile_money: ['MTN MoMo, Airtel ou comptoir', 'MTN MoMo, Airtel or counter'],
  floor: ['Tables, cuisine, caisse et factures', 'Tables, kitchen, till and invoices'], daily_sales: ['Ventes du jour et clôture', 'Daily sales and closing'],
  unlimited_staff: ['Comptes personnel illimités', 'Unlimited staff accounts'], stock: ['Stock et alertes de rupture', 'Stock and low-stock alerts'],
  reports: ['Rapports par période', 'Period reports'], supervision: ['Supervision à distance', 'Remote supervision'],
  reservations: ['Réservations et événements', 'Bookings and events'], margins: ['Marges par produit', 'Margins per product'],
  delivery: ['Livraisons', 'Deliveries'], customers: ['Base clients et promos SMS', 'Customer list and SMS promos'],
  multi_site: ['Plusieurs établissements', 'Several venues'], advanced_charts: ['Graphiques et comparaisons', 'Charts and comparisons'],
  forecasts: ['Prévisions des ventes', 'Sales forecasts'], monthly_review: ['Bilan du mois', 'Monthly review'],
  accounting: ['Espace comptable et export Excel', 'Accounting space and Excel export'], loyalty: ['Fidélité et campagnes ciblées', 'Loyalty and targeted campaigns'],
  priority_support: ['Accompagnement prioritaire', 'Priority support'],
};
let plansCache = null;
const loadPlans = async () => (plansCache ||= await get('/api/plans'));

export const subscription = () => state.meta?.company?.subscription || { features: [], status: 'trial' };
export const hasFeature = (key) => !key || subscription().features.includes(key);
export const planNeeded = (key) => state.meta?.planFor?.[key] || 'pro';
export const planLabel = (id) => PLAN_LABEL[id] || id;
const canChoose = () => ['owner', 'admin'].includes(state.meta?.user?.role);

/** Small banner at the top of every screen during the trial, or when it is over. */
export function subscriptionBanner() {
  const s = subscription();
  // The offer is the managers' business: a cook or a waiter cannot open that screen. They only
  // learn that the venue is locked, since their own buttons stop working.
  const manages = canUse(state.meta?.user?.perms || [], 'core.settings');
  const locked = s.status === 'expired' || s.status === 'suspended';
  if (!manages && !locked) return null;
  if (s.status === 'trial') {
    return h('div', { class: 'plan-banner' },
      icon('sparkle'), h('span', {}, s.daysLeft == null ? t('Essai gratuit : toutes les fonctions sont ouvertes.', 'Free trial: every feature is open.')
        : t(`Essai gratuit : toutes les fonctions sont ouvertes, encore ${s.daysLeft} jour${s.daysLeft > 1 ? 's' : ''}.`,
          `Free trial: every feature is open, ${s.daysLeft} day${s.daysLeft > 1 ? 's' : ''} left.`)),
      h('a', { href: '#/admin/subscription' }, t('Voir les offres', 'See plans')));
  }
  if (s.status === 'payment_pending' && s.daysLeft != null && s.daysLeft <= 7) {
    return h('div', { class: 'plan-banner' },
      icon('wallet'), h('span', {}, t(`Offre ${s.label} en attente de paiement : réglez-la d’ici ${s.daysLeft} jour${s.daysLeft > 1 ? 's' : ''} pour éviter le blocage.`,
        `${s.label} plan awaiting payment: pay within ${s.daysLeft} day${s.daysLeft > 1 ? 's' : ''} to avoid being locked.`)),
      h('a', { href: '#/admin/subscription' }, t('Payer', 'Pay')));
  }
  if (s.status === 'active' && s.daysLeft != null && s.daysLeft <= 5) {
    return h('div', { class: 'plan-banner' },
      icon('wallet'), h('span', {}, t(`Votre abonnement se termine le ${fmtDate(s.paidUntil)}. Pensez à le renouveler.`, `Your subscription ends on ${fmtDate(s.paidUntil)}. Remember to renew it.`)),
      h('a', { href: '#/admin/subscription' }, t('Renouveler', 'Renew')));
  }
  if (locked) {
    return h('div', { class: 'plan-banner expired' },
      icon('lock'), h('span', {}, s.status === 'suspended'
        ? t('Votre abonnement est suspendu : vous pouvez tout consulter, mais plus rien modifier. Réglez-le ou contactez l’équipe Sika.', 'Your subscription is suspended: you can view everything but not change anything. Pay it or contact the Sika team.')
        : s.plan === 'trial'
          ? t('Votre essai gratuit est terminé : vous pouvez tout consulter, mais plus rien modifier. Choisissez une offre pour continuer.', 'Your free trial has ended: you can view everything but not change anything. Choose a plan to continue.')
          : t('Votre abonnement est arrivé à échéance : vous pouvez tout consulter, mais plus rien modifier. Réglez-le pour continuer.', 'Your subscription has ended: you can view everything but not change anything. Pay it to continue.')),
      manages && h('a', { href: '#/admin/subscription' }, canChoose() ? t('Choisir une offre', 'Choose a plan') : t('Voir les offres', 'See plans')));
  }
  return null;
}

/** Shown instead of a screen the current offer does not include. */
export async function lockedPage(content, feature) {
  const plan = planNeeded(feature);
  const host = h('div', {}, loading());
  content.append(host);
  let label = '';
  try { label = lbl((await loadPlans()).features[feature]); } catch { /* keep the generic text */ }
  clear(host).append(h('div', { class: 'card locked-card' },
    h('span', { class: 'locked-icon' }, icon('lock')),
    h('h2', {}, t(`Disponible avec l’offre ${planLabel(plan)}`, `Available with the ${planLabel(plan)} plan`)),
    label ? h('p', {}, label) : null,
    h('p', { class: 'muted' }, t('Votre offre actuelle ne comprend pas cet écran. Passez à l’offre supérieure pour le débloquer.', 'Your current plan does not include this screen. Upgrade to unlock it.')),
    h('a', { class: 'btn btn-primary', href: '#/admin/subscription' }, t('Voir les offres', 'See plans'))));
}

/** How to pay the platform, and "I have paid" (checked by the Sika team). */
function payCard(data, s, onDone) {
  const pay = data.payment;
  const plan = data.plans.find((p) => p.id === s.plan);
  const price = plan?.price ?? null;
  const months = h('select', { 'aria-label': t('Durée', 'Duration') }, ...[1, 3, 6, 12].map((m) => h('option', { value: m }, t(`${m} mois`, `${m} month${m > 1 ? 's' : ''}`))));
  const amount = h('input', { type: 'number', min: 1, placeholder: t('Montant payé', 'Amount paid'), value: price ?? '' });
  months.onchange = () => { if (price != null) amount.value = price * Number(months.value); };
  const method = h('select', { 'aria-label': t('Moyen de paiement', 'Payment method') }, ...pay.methods.map((m) => h('option', { value: m.id }, m.label)));
  const trx = h('input', { maxlength: 80, placeholder: t('N° de transaction / reçu (facultatif)', 'Transaction / receipt no. (optional)') });
  const send = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    send.disabled = true;
    try {
      await post('/api/subscription/payment-report', { method: method.value, amount: Number(amount.value), months: Number(months.value), transaction: trx.value });
      toast(t('Merci ! L’équipe Sika vérifie votre paiement et active votre offre.', 'Thank you! The Sika team checks your payment and activates your plan.'));
      onDone();
    } catch (err) { toastError(err); send.disabled = false; }
  } }, icon('check'), t('J’ai payé', 'I have paid'));
  const methodBlock = (m) => h('div', { class: 'pay-method' }, h('b', {}, m.label),
    m.number ? h('div', {}, t('Numéro : ', 'Number: '), h('b', {}, m.number), m.name ? ` · ${m.name}` : '') : null,
    m.account ? h('div', { class: 'small' }, `${m.bank ? `${m.bank} · ` : ''}${m.holder ? `${m.holder} · ` : ''}`, h('b', {}, m.account), m.swift ? ` · SWIFT ${m.swift}` : '') : null,
    m.instructions ? h('div', { class: 'small muted' }, m.instructions) : null);
  const statusBadge = { reported: [t('En vérification', 'Being checked'), 'warn'], confirmed: [t('Validé', 'Confirmed'), 'ok'], rejected: [t('Refusé', 'Rejected'), 'danger'] };
  return h('div', { class: 'card stack' },
    h('div', { class: 'card-head' }, h('h3', {}, t('Régler mon abonnement', 'Pay my subscription')),
      h('span', { class: 'small' }, t('Référence à indiquer : ', 'Reference to quote: '), h('b', {}, pay.reference))),
    h('p', { class: 'muted small' }, price != null
      ? t(`Offre ${plan.label} : ${fmtMoney(price)} par mois. Indiquez la référence ${pay.reference} dans le motif du paiement.`, `${plan.label} plan: ${fmtMoney(price)} a month. Quote reference ${pay.reference} with your payment.`)
      : t(`Le tarif vous sera communiqué par l’équipe Sika. Indiquez la référence ${pay.reference} dans le motif du paiement.`, `The Sika team will tell you the price. Quote reference ${pay.reference} with your payment.`)),
    h('div', { class: 'pay-methods' }, ...pay.methods.map(methodBlock)),
    pay.contact?.phone || pay.contact?.whatsapp ? h('p', { class: 'small' }, t('Une question ? ', 'A question? '), pay.contact.whatsapp ? `WhatsApp ${pay.contact.whatsapp}` : '', pay.contact.phone ? ` · ${pay.contact.phone}` : '') : null,
    canChoose() ? h('div', { class: 'period-row' }, method, months, amount, trx, send) : null,
    (data.reports || []).length ? table([
      { label: t('Date', 'Date'), render: (r) => fmtDateTime(r.createdAt) },
      { label: t('Moyen', 'Method'), render: (r) => pay.methods.find((m) => m.id === r.method)?.label || r.method },
      { label: t('Montant', 'Amount'), className: 'right', render: (r) => fmtMoney(r.amount) },
      { label: t('Durée', 'Duration'), render: (r) => t(`${r.months} mois`, `${r.months} mo`) },
      { label: t('Statut', 'Status'), render: (r) => badge(...(statusBadge[r.status] || [r.status, ''])) },
    ], data.reports) : null);
}

/** "Mon abonnement": current offer, the three offers side by side, and the choice. */
export async function subscriptionPage({ content, refreshMeta, rerender }) {
  const host = h('div', { class: 'mg-stack' }, loading());
  content.append(pageHead(t('Mon abonnement', 'My subscription')), host);
  let data;
  try { data = await loadPlans(); } catch (err) { clear(host).append(h('p', {}, err.message)); return; }
  const s = subscription();
  const current = s.plan;
  const refreshAfterReport = () => { plansCache = null; rerender(); };

  // Where the venue stands: a title, one line, and the days left when they are counted.
  const [tone, title, text] = (() => {
    if (s.status === 'trial') return ['', t('Essai gratuit', 'Free trial'), t(`Toutes les fonctions sont ouvertes${s.trialEndsAt ? ` jusqu’au ${fmtDate(s.trialEndsAt)}` : ''}.`, `Every feature is open${s.trialEndsAt ? ` until ${fmtDate(s.trialEndsAt)}` : ''}.`)];
    if (s.status === 'expired' && current === 'trial') return ['expired', t('Essai terminé', 'Trial ended'),
      t('Votre compte est en lecture seule. Choisissez une offre ci-dessous puis réglez-la : vos données sont intactes.', 'Your account is read-only. Choose a plan below then pay it: your data is intact.')];
    if (s.status === 'expired') return ['expired', t(`${planLabel(current)} : échu`, `${planLabel(current)}: ended`),
      t('Votre compte est en lecture seule. Réglez votre abonnement ci-dessous et signalez le paiement : l’équipe Sika le réactive dès vérification.', 'Your account is read-only. Pay your subscription below and report it: the Sika team reactivates it once checked.')];
    if (s.status === 'suspended') return ['expired', t('Suspendu', 'Suspended'), t('Votre abonnement est suspendu par l’équipe Sika. Réglez-le ci-dessous ou contactez-la.', 'Your subscription was suspended by the Sika team. Pay it below or contact them.')];
    return ['', `${t('Offre', 'Plan')} ${planLabel(current)}`, s.status === 'payment_pending'
      ? t(`Offre ouverte en attendant votre paiement, jusqu’au ${fmtDate(s.graceUntil)}. Réglez-la ci-dessous puis cliquez sur « J’ai payé ».`, `Plan open while we wait for your payment, until ${fmtDate(s.graceUntil)}. Pay below then click “I have paid”.`)
      : s.paidUntil ? t(`Offre payée jusqu’au ${fmtDate(s.paidUntil)}.`, `Plan paid until ${fmtDate(s.paidUntil)}.`) : t('Offre active.', 'Plan active.')];
  })();
  const counted = !tone && s.daysLeft != null;
  const status = h('section', { class: `card sub-now ${tone}` },
    h('span', { class: 'mg-tile' }, icon(tone ? 'lock' : current === 'trial' ? 'sparkle' : 'badgeCheck')),
    h('div', {}, h('b', {}, title), h('p', {}, text)),
    counted ? h('div', { class: 'sub-days' }, h('b', {}, t(`${s.daysLeft} jour${s.daysLeft > 1 ? 's' : ''}`, `${s.daysLeft} day${s.daysLeft > 1 ? 's' : ''}`)), h('small', {}, t(s.daysLeft > 1 ? 'restants' : 'restant', 'left'))) : null,
    s.status === 'trial' && counted ? h('i', { class: 'sub-bar' }, h('span', { style: { width: `${Math.min(100, (s.daysLeft / 7) * 100)}%` } })) : null);

  const order = data.plans.map((p) => p.id);
  const short = (f) => (SHORT[f] ? t(...SHORT[f]) : lbl(data.features[f]));
  const soon = (f) => (data.features[f]?.soon ? h('span', { class: 'soon-tag' }, t('bientôt', 'soon')) : null);
  const price = (p) => (p.price != null ? `${fmtMoney(p.price)} ${t('/ mois', '/ month')}` : t('Tarif à venir', 'Price to come'));
  const chooseBtn = (p, cls = '') => {
    if (p.id === current) return h('div', { class: `btn btn-block sub-yours ${cls}` }, icon('check'), t('Votre offre', 'Your plan'));
    if (!canChoose()) return null;
    const lower = order.indexOf(current) > order.indexOf(p.id);
    return h('button', { class: `btn btn-block ${cls}`, type: 'button', onclick: () => pick(p) }, lower ? t(`Passer à ${p.label}`, `Switch to ${p.label}`) : t(`Choisir ${p.label}`, `Choose ${p.label}`));
  };
  const cards = data.plans.map((p, idx) => {
    const prev = idx > 0 ? data.plans[idx - 1] : null;
    const added = prev ? p.features.filter((f) => !prev.features.includes(f)) : p.features;
    const feature = (text, extra) => h('li', {}, icon('check'), h('span', {}, text, extra ? ' ' : null, extra));
    return h('section', { class: `card sub-plan${p.id === 'pro' ? ' featured' : ''}` },
      h('div', { class: 'sub-plan-head' }, h('h3', {}, p.label), p.id === 'pro' ? h('span', { class: 'badge' }, t('Recommandé', 'Recommended')) : null),
      h('p', {}, lbl(p.tagline)),
      h('div', { class: 'sub-price' }, price(p)),
      h('ul', {}, prev ? feature(t(`Tout ${prev.label}`, `Everything in ${prev.label}`)) : null, ...added.map((f) => feature(short(f), soon(f))),
        p.staffLimit ? feature(t(`${p.staffLimit} comptes personnel`, `${p.staffLimit} staff accounts`)) : null),
      chooseBtn(p));
  });

  /** Every feature, offer by offer. */
  const compare = () => openModal({ title: t('Comparer les offres', 'Compare plans'), wide: true, body: h('div', { class: 'sub-compare' }, h('table', {},
    h('thead', {}, h('tr', {}, h('td'), ...data.plans.map((p) => h('th', { scope: 'col' }, p.label)))),
    h('tbody', {}, ...data.plans.at(-1).features.map((f) => h('tr', {}, h('th', { scope: 'row' }, short(f), ' ', soon(f)),
      ...data.plans.map((p) => h('td', {}, p.features.includes(f) ? h('span', { role: 'img', 'aria-label': t('Compris', 'Included') }, icon('check')) : '—')))),
    h('tr', {}, h('th', { scope: 'row' }, t('Comptes personnel', 'Staff accounts')), ...data.plans.map((p) => h('td', {}, p.staffLimit ? String(p.staffLimit) : t('Illimités', 'Unlimited'))))))) });

  async function pick(p) {
    const ok = await confirmDialog(t(`Passer à l’offre ${p.label} ? Elle s’ouvre tout de suite ; réglez-la ensuite avec les moyens de paiement indiqués plus bas.`,
      `Switch to the ${p.label} plan? It opens at once; then pay it with the payment methods shown below.`), { okLabel: t(`Choisir ${p.label}`, `Choose ${p.label}`), danger: false });
    if (!ok) return;
    try {
      const res = await put('/api/subscription', { plan: p.id });
      plansCache = null;
      await refreshMeta();
      // Already paid: the change is noted and made by the Sika team once the difference is paid.
      toast(res.requestedPlan
        ? t(`Demande enregistrée : l’équipe Sika passe votre compte à l’offre ${p.label} dès réception de la différence.`, `Request saved: the Sika team switches you to ${p.label} once the difference is paid.`)
        : t(`Offre ${p.label} activée`, `${p.label} plan active`));
      rerender();
    } catch (err) { toastError(err); }
  }

  clear(host).append(...[status, h('div', { class: 'sub-plans' }, ...cards),
    h('div', { class: 'center' }, h('button', { class: 'btn', type: 'button', onclick: compare }, t('Comparer toutes les fonctions', 'Compare every feature'))),
    current !== 'trial' || s.status === 'expired' ? payCard(data, s, refreshAfterReport) : null].filter(Boolean));
  // The venue's own subscription invoices, issued by the Sika team once a payment is received.
  if (canChoose()) {
    get('/api/subscription/invoices').then((list) => {
      if (list.length) host.append(h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Mes factures Sika', 'My Sika invoices'))), invoicesTable(list, { showClient: false })));
    }).catch(() => {});
  }
}
