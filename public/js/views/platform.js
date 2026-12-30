// "Espace plateforme": the Sika team's administration. Dashboard (revenue, offers, trials,
// conversion), client files (contacts, accounts, passwords, activity), subscription invoices,
// renewals to follow up with prepared reminders (WhatsApp / SMS / e-mail / call), reported
// payments and the platform's payment details and prices.
import { phoneInput, showPhone } from '../phone.js';
import { get, put, post, del, t, fmtDate, fmtDateTime, isoDay, state } from '../core.js';
import { h, icon, pageHead, kpi, badge, empty, loading, toast, toastError, clear, table, openModal, confirmDialog, filePick, readImageField } from '../ui.js';
import { barChart } from './hospitality.js';
import { platformVideos } from './videos.js';
import { platformApprovals, decideReview, missingText } from './approvals.js';

const PLAN_LABEL = { trial: 'Essai', essentiel: 'Essentiel', pro: 'Pro', premium: 'Premium' };
const METHOD = { mtn: 'MTN MoMo', airtel: 'Airtel Money', bank: 'Virement', cash: 'Espèces', online: 'En ligne' };
const TYPE_LABEL = { restaurant: 'Restaurant', bar: 'Bar', lounge: 'Lounge bar', nightclub: 'Boîte de nuit', hotel: 'Hôtel', rental: 'Location de véhicules' };
const ROLE = { owner: 'Propriétaire', admin: 'Administrateur', manager: 'Gérant', cashier: 'Caissier', waiter: 'Serveur', kitchen: 'Cuisine', bartender: 'Barman', barman: 'Barman', driver: 'Livreur' };
const STATUS = {
  trial: [() => t('Essai', 'Trial'), 'ok'], active: [() => t('Payé', 'Paid'), 'ok'], payment_pending: [() => t('En attente de paiement', 'Awaiting payment'), 'warn'],
  expired: [() => t('Échu / bloqué', 'Ended / locked'), 'danger'], suspended: [() => t('Suspendu', 'Suspended'), 'danger'],
};
const DUE = {
  expired: [() => t('Échu', 'Ended'), 'danger'], pending: [() => t('Paiement attendu', 'Payment due'), 'warn'],
  trial_ending: [() => t('Fin d’essai', 'Trial ending'), 'warn'], renewal: [() => t('Renouvellement', 'Renewal'), ''], suspended: [() => t('Suspendu', 'Suspended'), 'danger'],
};
const CHANNEL = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'E-mail', call: t('Appel', 'Call') };
/** null: in the app, or free to be. */
const reviewBadge = (status) => (status ? badge(status === 'refused' ? t('Masqué dans l’app', 'Hidden from the app') : t('À valider', 'To approve'), status === 'refused' ? 'danger' : 'warn') : null);
const statusBadge = (s) => badge((STATUS[s.status]?.[0] || (() => s.status))(), STATUS[s.status]?.[1] || '');
let CURRENCY = 'XAF';
const money = (n) => `${new Intl.NumberFormat('fr-FR').format(Math.round(Number(n) || 0))} ${CURRENCY === 'XAF' || CURRENCY === 'XOF' ? 'FCFA' : CURRENCY}`;
const daysText = (d) => (d == null ? '' : d < 0 ? t(`il y a ${-d} j`, `${-d} d ago`) : d === 0 ? t('aujourd’hui', 'today') : t(`dans ${d} j`, `in ${d} d`));
const go = (q) => { location.hash = `#/admin/platform?${new URLSearchParams(q)}`; };
const copyText = async (text) => { try { await navigator.clipboard.writeText(text); toast(t('Copié', 'Copied')); } catch { toast(text); } };
const digits = (p) => String(p || '').replace(/[^\d]/g, '');

/* ------------------------------------------------------------------ invoices */
export function invoiceHtml(inv) {
  const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cur = inv.currency === 'XAF' || inv.currency === 'XOF' ? 'FCFA' : inv.currency;
  const amt = `${new Intl.NumberFormat('fr-FR').format(inv.amount)} ${cur}`;
  const period = inv.periodTo ? `du ${fmtDate(inv.periodFrom)} au ${fmtDate(inv.periodTo)}` : `${inv.months} mois à partir du ${fmtDate(inv.periodFrom)}`;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${esc(inv.number)}</title><style>
  @page { size: A4; margin: 18mm; } * { box-sizing: border-box; }
  body { font: 13px/1.5 Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #1e1b2e; margin: 0; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #6d28d9; padding-bottom: 14px; }
  .brand { font-size: 22px; font-weight: 800; color: #6d28d9; } .muted { color: #6b6785; }
  h1 { font-size: 20px; margin: 0 0 4px; text-align: right; } .paid { display: inline-block; margin-top: 6px; padding: 3px 10px; border-radius: 99px; background: #d1fae5; color: #047857; font-weight: 700; font-size: 12px; }
  .cols { display: flex; gap: 40px; margin: 22px 0; } .cols div { flex: 1; } .lbl { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #6b6785; margin-bottom: 4px; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; } th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #6b6785; border-bottom: 1px solid #e8e4f5; padding: 8px 6px; }
  td { padding: 12px 6px; border-bottom: 1px solid #f0edf8; vertical-align: top; } .r { text-align: right; }
  .total { display: flex; justify-content: flex-end; margin-top: 14px; } .total div { min-width: 240px; background: #f7f5ff; border-radius: 10px; padding: 12px 16px; display: flex; justify-content: space-between; font-size: 16px; font-weight: 800; }
  .foot { margin-top: 40px; font-size: 11px; color: #6b6785; border-top: 1px solid #e8e4f5; padding-top: 10px; }
  </style></head><body>
  <div class="top"><div><div class="brand">Sika Suite</div><div class="muted">${esc([inv.issuer?.phone, inv.issuer?.email].filter(Boolean).join(' · '))}</div></div>
  <div><h1>Facture ${esc(inv.number)}</h1><div class="muted" style="text-align:right">Émise le ${esc(fmtDate(inv.createdAt))}</div><div style="text-align:right"><span class="paid">PAYÉE</span></div></div></div>
  <div class="cols"><div><div class="lbl">Client</div><b>${esc(inv.client?.name)}</b><br>${esc(inv.client?.contact)}<br>${esc(inv.client?.address)}<br>${esc([inv.client?.phone, inv.client?.email].filter(Boolean).join(' · '))}</div>
  <div><div class="lbl">Référence client</div>${esc(inv.client?.reference)}<br><br><div class="lbl">Règlement</div>${esc(METHOD[inv.method] || inv.method)}</div></div>
  <table><thead><tr><th>Désignation</th><th>Période</th><th class="r">Montant</th></tr></thead>
  <tbody><tr><td><b>${inv.kind === 'ad' ? `Bannière publicitaire sur la page d’accueil Sika Suite · ${esc(inv.planLabel)}` : `Abonnement Sika Suite · offre ${esc(inv.planLabel)}`}</b><br><span class="muted">${inv.kind === 'ad' ? '' : `${esc(inv.months)} mois`}${inv.note ? `${inv.kind === 'ad' ? '' : ' · '}${esc(inv.note)}` : ''}</span></td><td>${esc(period)}</td><td class="r">${esc(amt)}</td></tr></tbody></table>
  <div class="total"><div><span>Total payé</span><span>${esc(amt)}</span></div></div>
  <div class="foot">Facture acquittée, établie par ${esc(inv.issuedBy || 'l’équipe Sika')}. Merci de votre confiance.</div>
  </body></html>`;
}
export function printPlatformInvoice(inv) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  frame.srcdoc = invoiceHtml(inv);
  frame.onload = () => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } finally { setTimeout(() => frame.remove(), 60000); } };
  document.body.append(frame);
}
export function invoicesTable(list, { showClient = true } = {}) {
  return table([
    { label: t('Numéro', 'Number'), render: (i) => h('b', {}, i.number) },
    { label: t('Date', 'Date'), render: (i) => fmtDate(i.createdAt) },
    showClient ? { label: t('Client', 'Client'), render: (i) => h('a', { href: `#/admin/platform?tab=client&id=${i.companyId}` }, i.client?.name) } : null,
    { label: t('Offre', 'Plan'), render: (i) => (i.kind === 'ad' ? `${t('Publicité', 'Ad')} · ${i.planLabel}` : `${i.planLabel} · ${i.months} ${t('mois', 'mo')}`) },
    { label: t('Période', 'Period'), render: (i) => (i.periodTo ? `${fmtDate(i.periodFrom)} → ${fmtDate(i.periodTo)}` : fmtDate(i.periodFrom)) },
    { label: t('Règlement', 'Paid by'), render: (i) => METHOD[i.method] || i.method },
    { label: t('Montant', 'Amount'), className: 'right', render: (i) => h('b', {}, money(i.amount)) },
    { label: '', className: 'right', render: (i) => h('button', { class: 'btn btn-sm', type: 'button', onclick: () => printPlatformInvoice(i) }, icon('print'), t('Imprimer', 'Print')) },
  ].filter(Boolean), list);
}

/* ------------------------------------------------------------------ reminders */
function reminderText(kind, c, settings) {
  const s = settings || {};
  const pay = s.payment || {};
  const ways = [pay.mtn?.enabled && pay.mtn.number ? `MTN MoMo ${pay.mtn.number}` : null, pay.airtel?.enabled && pay.airtel.number ? `Airtel Money ${pay.airtel.number}` : null,
    pay.bank?.enabled && pay.bank.account ? t('virement bancaire', 'bank transfer') : null, pay.cash?.enabled ? t('espèces', 'cash') : null].filter(Boolean);
  const price = c.plan && s.prices?.[c.plan] ? ` (${money(s.prices[c.plan])} / ${t('mois', 'month')})` : '';
  const hello = t(`Bonjour${c.contact ? ` ${c.contact.split(' ')[0]}` : ''},`, `Hello${c.contact ? ` ${c.contact.split(' ')[0]}` : ''},`);
  const how = t(`Pour régler : ${ways.join(', ') || 'contactez-nous'}, avec la référence ${c.reference}. Vous pouvez aussi choisir votre offre dans « Mon abonnement ».`,
    `To pay: ${ways.join(', ') || 'contact us'}, with reference ${c.reference}. You can also pick your plan in “My subscription”.`);
  const sign = t(`Merci, l’équipe Sika${s.contact?.phone ? ` (${s.contact.phone})` : ''}`, `Thank you, the Sika team${s.contact?.phone ? ` (${s.contact.phone})` : ''}`);
  const when = c.daysLeft == null ? '' : c.daysLeft <= 0 ? t('aujourd’hui', 'today') : t(`dans ${c.daysLeft} jour${c.daysLeft > 1 ? 's' : ''}`, `in ${c.daysLeft} day${c.daysLeft > 1 ? 's' : ''}`);
  const body = {
    trial_ending: t(`votre essai gratuit de Sika Suite pour ${c.name} se termine ${when}. Pour continuer sans interruption (commandes QR, caisse, cuisine…), choisissez votre offre.`,
      `your Sika Suite free trial for ${c.name} ends ${when}. To keep everything running, pick your plan.`),
    renewal: t(`votre abonnement Sika Suite ${PLAN_LABEL[c.plan] || ''}${price} pour ${c.name} arrive à échéance le ${fmtDate(c.endsAt)} (${when}). Pensez à le renouveler pour éviter le passage en lecture seule.`,
      `your Sika Suite ${PLAN_LABEL[c.plan] || ''} subscription${price} for ${c.name} ends on ${fmtDate(c.endsAt)} (${when}). Please renew it to avoid read-only mode.`),
    pending: t(`nous n’avons pas encore reçu le paiement de votre offre ${PLAN_LABEL[c.plan] || ''}${price} pour ${c.name}. L’accès reste ouvert jusqu’au ${fmtDate(c.endsAt)}.`,
      `we have not received the payment for your ${PLAN_LABEL[c.plan] || ''} plan${price} for ${c.name} yet. Access stays open until ${fmtDate(c.endsAt)}.`),
    expired: t(`l’accès Sika Suite de ${c.name} est en lecture seule depuis le ${fmtDate(c.endsAt)} : vos données sont conservées. Réglez votre abonnement pour tout retrouver immédiatement.`,
      `${c.name}’s Sika Suite access has been read-only since ${fmtDate(c.endsAt)}: your data is kept. Pay your subscription to get everything back at once.`),
    suspended: t(`l’accès Sika Suite de ${c.name} est suspendu. Contactez-nous pour le réactiver.`, `${c.name}’s Sika Suite access is suspended. Contact us to reactivate it.`),
  }[kind] || t(`un petit mot au sujet de votre abonnement Sika Suite pour ${c.name}.`, `a quick word about your Sika Suite subscription for ${c.name}.`);
  return `${hello}\n\n${body}\n\n${how}\n\n${sign}`;
}

/** Prepared reminder: opens WhatsApp / SMS / mail with the message, or logs a call, and records it. */
async function remindDialog(c, onDone) {
  const settings = await get('/api/platform/settings').catch(() => null);
  let channel = c.phone ? 'whatsapp' : 'email';
  const to = h('input', { value: channel === 'email' ? c.email : c.phone, placeholder: t('Numéro au format international, ex. 242 06 123 45 67', 'International number, e.g. 242 06 123 45 67') });
  const msg = h('textarea', { rows: 10 }, reminderText(c.kind, c, settings));
  const outcome = h('input', { placeholder: t('Résultat de l’appel (ex. paiera vendredi)', 'Call outcome (e.g. will pay on Friday)') });
  const outcomeRow = h('label', { class: 'field', style: { display: 'none' } }, t('Résultat de l’appel', 'Call outcome'), outcome);
  const seg = h('div', { class: 'segmented' });
  const drawSeg = () => clear(seg).append(...Object.entries(CHANNEL).map(([k, l]) => h('button', { class: `seg${channel === k ? ' on' : ''}`, type: 'button', onclick: () => {
    channel = k; to.value = k === 'email' ? c.email || '' : c.phone || ''; outcomeRow.style.display = k === 'call' ? '' : 'none'; drawSeg();
  } }, l)));
  drawSeg();
  const open = () => {
    const text = msg.value;
    if (channel === 'whatsapp') window.open(`https://wa.me/${digits(to.value)}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    else if (channel === 'sms') location.href = `sms:${digits(to.value)}?body=${encodeURIComponent(text)}`;
    else if (channel === 'email') location.href = `mailto:${to.value}?subject=${encodeURIComponent(t('Votre abonnement Sika Suite', 'Your Sika Suite subscription'))}&body=${encodeURIComponent(text)}`;
    else location.href = `tel:${digits(to.value)}`;
  };
  const m = openModal({
    title: t(`Relancer ${c.name}`, `Remind ${c.name}`),
    body: h('div', { class: 'stack' },
      h('p', { class: 'small muted', style: { margin: 0 } }, t('Le message est prêt : il s’ouvre dans WhatsApp, vos SMS ou votre messagerie, vous n’avez plus qu’à l’envoyer. La relance est notée dans l’historique du client.',
        'The message is ready: it opens in WhatsApp, your SMS or mail app, you just send it. The reminder is logged in the client’s history.')),
      seg, h('label', { class: 'field' }, channel === 'email' ? 'E-mail' : t('Destinataire', 'Recipient'), to),
      h('label', { class: 'field' }, t('Message', 'Message'), msg), outcomeRow),
    actions: [
      h('button', { class: 'btn', type: 'button', onclick: () => copyText(msg.value) }, t('Copier le message', 'Copy message')),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
        try {
          if (channel !== 'call' && !to.value.trim()) throw new Error(t('Indiquez le destinataire.', 'Enter the recipient.'));
          open();
          await post(`/api/platform/companies/${c.companyId}/reminders`, { channel, to: to.value, message: msg.value, kind: c.kind, outcome: outcome.value });
          toast(t('Relance notée dans l’historique', 'Reminder logged'));
          m.close(); onDone?.();
        } catch (err) { toastError(err); }
      } }, icon('bell'), t('Ouvrir et noter la relance', 'Open and log the reminder')),
    ],
  });
}

/** Shows a temporary password once, with ready-to-send instructions. */
function showPassword({ name, login, email, password, phone }) {
  const text = t(`Bonjour ${name || ''},\n\nVoici votre accès Sika Suite :\nAdresse : ${state.meta?.publicUrl || location.origin}\nIdentifiant : ${login}\nMot de passe provisoire : ${password}\n\nVous choisirez votre propre mot de passe à la première connexion.\n\nL’équipe Sika`,
    `Hello ${name || ''},\n\nHere is your Sika Suite access:\nAddress: ${state.meta?.publicUrl || location.origin}\nLogin: ${login}\nTemporary password: ${password}\n\nYou will choose your own password at first sign-in.\n\nThe Sika team`);
  openModal({
    title: t('Mot de passe provisoire', 'Temporary password'),
    body: h('div', { class: 'stack' },
      h('div', { class: 'pf-password' }, h('code', {}, password), h('button', { class: 'btn btn-sm', type: 'button', onclick: () => copyText(password) }, t('Copier', 'Copy'))),
      h('p', { class: 'small muted', style: { margin: 0 } }, t('Il ne sera plus affiché ensuite. La personne devra choisir son propre mot de passe à la connexion ; ses anciennes sessions sont fermées.',
        'It will not be shown again. The person must choose their own password at sign-in; old sessions are closed.')),
      h('textarea', { rows: 9, readonly: true }, text)),
    actions: [
      h('button', { class: 'btn', type: 'button', onclick: () => copyText(text) }, t('Copier le message', 'Copy message')),
      phone ? h('a', { class: 'btn btn-primary', href: `https://wa.me/${digits(phone)}?text=${encodeURIComponent(text)}`, target: '_blank', rel: 'noopener' }, t('Envoyer par WhatsApp', 'Send via WhatsApp')) : null,
      email ? h('a', { class: 'btn', href: `mailto:${email}?subject=${encodeURIComponent('Accès Sika Suite')}&body=${encodeURIComponent(text)}` }, t('Envoyer par e-mail', 'Send by email')) : null,
    ].filter(Boolean),
  });
}

export async function platformPage({ content, query }) {
  if (!state.meta?.user?.superAdmin) {
    content.append(empty(t('Réservé à l’équipe Sika.', 'Sika team only.'), 'lock'));
    return;
  }
  const tab = query.tab || 'overview';
  const TABS = {
    overview: t('Tableau de bord', 'Dashboard'), approvals: t('À valider', 'To approve'), venues: t('Clients', 'Clients'), renewals: t('Échéances & relances', 'Renewals & reminders'),
    invoices: t('Factures', 'Invoices'), ads: t('Publicités', 'Ads'), videos: t('Vidéos', 'Videos'), payments: t('Paiements signalés', 'Reported payments'), settings: t('Réglages', 'Settings'),
  };
  const out = h('div', { class: 'stack' }, loading());
  const counts = Object.fromEntries(['approvals', 'videos'].map((k) => [k, h('span', { class: 'count-badge', hidden: true })]));
  const count = async () => {
    const waiting = await get('/api/platform/waiting').catch(() => null);
    if (waiting) for (const [k, el] of Object.entries(counts)) { el.textContent = waiting[k]; el.hidden = !waiting[k]; }
  };
  content.append(pageHead(t('Espace plateforme', 'Platform space'),
    h('button', { class: 'btn btn-primary', type: 'button', onclick: () => newClient() }, icon('plus'), t('Nouveau client', 'New client'))),
  h('div', { class: 'pf-tabs' }, h('div', { class: 'segmented' }, ...Object.entries(TABS).map(([k, l]) =>
    h('button', { class: `seg${(tab === k || (tab === 'client' && k === 'venues')) ? ' on' : ''}`, type: 'button', onclick: () => go({ tab: k }) }, l, counts[k])))), out);
  const load = async () => {
    clear(out).append(loading());
    count();
    try {
      const s = await get('/api/platform/settings'); CURRENCY = s.currency || 'XAF';
      await ({ overview, approvals: () => platformApprovals(out, load, TYPE_LABEL), venues, renewals, invoices, ads, videos: () => platformVideos(out, load), payments, settings, client }[tab] || overview)();
    } catch (err) { clear(out).append(empty(err.message)); }
  };

  /** Activate / extend / suspend / back to trial. Money received → a numbered invoice is issued. */
  function editSubscription(c, payment) {
    const s = c.subscription;
    const status = h('select', {}, ...[['active', t('Activer / prolonger (payé)', 'Activate / extend (paid)')], ['trial', t('Essai gratuit', 'Free trial')], ['suspended', t('Suspendre', 'Suspend')]]
      .map(([v, l]) => h('option', { value: v }, l)));
    const plan = h('select', {}, ...['essentiel', 'pro', 'premium'].map((p) => h('option', { value: p, selected: (payment?.plan || s.plan) === p }, PLAN_LABEL[p])));
    const base = s.paidUntil && s.paidUntil > isoDay(0) ? s.paidUntil : isoDay(0);
    const addTo = (n) => { const d = new Date(`${base}T12:00:00`); d.setMonth(d.getMonth() + n); return d.toISOString().slice(0, 10); };
    const until = h('input', { type: 'date', value: addTo(payment?.months || 1) });
    const amount = h('input', { type: 'number', min: 0, placeholder: t('ex. 30000', 'e.g. 30000'), value: payment ? payment.amount : '' , disabled: !!payment });
    const method = h('select', { disabled: !!payment }, ...Object.entries(METHOD).filter(([k]) => k !== 'online').map(([k, l]) => h('option', { value: k, selected: (payment?.method || 'cash') === k }, l)));
    const note = h('input', { maxlength: 300, placeholder: t('Note (facultatif)', 'Note (optional)'), value: payment ? `${payment.transaction || ''}`.trim() : '' });
    const moneyRow = h('div', { class: 'form-row pf-money' }, h('label', {}, t('Montant encaissé (facture)', 'Amount received (invoice)'), amount), h('label', {}, t('Règlement', 'Paid by'), method));
    const sync = () => { plan.disabled = status.value !== 'active'; until.disabled = status.value === 'suspended'; moneyRow.style.display = status.value === 'active' ? '' : 'none'; };
    status.onchange = sync; sync();
    const m = openModal({
      title: `${c.name} · ${t('abonnement', 'subscription')}`,
      body: h('div', { class: 'stack' },
        h('p', { class: 'muted small' }, t(`Actuellement : ${PLAN_LABEL[s.plan] || s.plan}, `, `Now: ${PLAN_LABEL[s.plan] || s.plan}, `), statusBadge(s),
          s.paidUntil ? t(` payé jusqu’au ${fmtDate(s.paidUntil)}`, ` paid until ${fmtDate(s.paidUntil)}`) : '', s.trialEndsAt && s.plan === 'trial' ? t(` · essai jusqu’au ${fmtDate(s.trialEndsAt)}`, ` · trial until ${fmtDate(s.trialEndsAt)}`) : ''),
        payment ? h('div', { class: 'notice' }, icon('wallet'), h('span', {}, t(`Paiement signalé : ${money(payment.amount)} par ${METHOD[payment.method]} pour ${payment.months} mois. Il sera marqué « validé » et une facture sera émise.`,
          `Reported payment: ${money(payment.amount)} by ${METHOD[payment.method]} for ${payment.months} month(s). It will be confirmed and an invoice issued.`))) : null,
        h('div', { class: 'form-row' }, h('label', {}, t('Action', 'Action'), status), h('label', {}, t('Offre', 'Plan'), plan), h('label', {}, t('Jusqu’au', 'Until'), until)),
        h('div', { class: 'chips wrap' }, ...[1, 3, 6, 12].map((n) => h('button', { class: 'chip', type: 'button', onclick: () => { until.value = addTo(n); } }, t(`+${n} mois`, `+${n} mo`)))),
        moneyRow,
        h('p', { class: 'small muted', style: { margin: 0 } }, t('Avec un montant, une facture numérotée et acquittée est créée automatiquement. Laissez vide pour un geste commercial.',
          'With an amount, a numbered paid invoice is created automatically. Leave empty for a free extension.')),
        note),
      actions: [
        h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
          try {
            const res = await put(`/api/platform/companies/${c.id}/subscription`, { status: status.value, plan: plan.value, until: until.value, note: note.value,
              paymentId: status.value === 'active' ? payment?.id : undefined, amount: !payment && amount.value ? Number(amount.value) : undefined, method: method.value });
            toast(res.invoice ? t(`Abonnement mis à jour · facture ${res.invoice.number}`, `Subscription updated · invoice ${res.invoice.number}`) : t('Abonnement mis à jour', 'Subscription updated'));
            m.close();
            load();
            if (res.invoice) printPlatformInvoice(res.invoice);
          } catch (err) { toastError(err); }
        } }, t('Enregistrer', 'Save')),
      ],
    });
  }

  /* ---------------------------------------------------------------- dashboard */
  async function overview() {
    const o = await get('/api/platform/overview');
    const k = o.kpis;
    const mLabel = (m) => new Date(`${m}-15T12:00:00`).toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '');
    const pct = k.revenueLastMonth ? Math.round(((k.revenueThisMonth - k.revenueLastMonth) / k.revenueLastMonth) * 100) : null;
    const planTotal = Math.max(1, Object.values(o.byPlan).reduce((a, b) => a + b, 0));
    const planColors = { trial: '#a78bfa', essentiel: '#0ea5e9', pro: '#7c3aed', premium: '#f59e0b' };
    clear(out).append(
      o.pricesSet ? null : h('div', { class: 'notice' }, icon('bell'), h('span', {}, t('Les tarifs ne sont pas encore fixés : le revenu mensuel récurrent restera à 0 tant qu’ils ne sont pas renseignés dans « Réglages ».',
        'Prices are not set yet: monthly recurring revenue stays at 0 until they are filled in under “Settings”.'))),
      h('div', { class: 'kpis kpis-4' },
        kpi({ label: t('Revenu mensuel récurrent', 'Monthly recurring revenue'), value: money(k.mrr), iconName: 'wallet' }),
        kpi({ label: t('Encaissé ce mois', 'Collected this month'), value: money(k.revenueThisMonth), iconName: 'cash' }),
        kpi({ label: t('Clients payants', 'Paying clients'), value: k.active, iconName: 'check' }),
        kpi({ label: t('Essais en cours', 'Ongoing trials'), value: k.trials, iconName: 'sparkle' })),
      h('div', { class: 'kpis kpis-4' },
        kpi({ label: t('Taux de conversion essai → payant', 'Trial → paid conversion'), value: k.conversionRate == null ? '—' : `${k.conversionRate} %`, iconName: 'chart' }),
        kpi({ label: t('Échéances dans 15 jours', 'Due within 15 days'), value: k.dueSoon, iconName: 'calendar', alert: k.dueSoon > 0 }),
        kpi({ label: t('Échus, en attente ou suspendus', 'Ended, pending or suspended'), value: k.expired + k.pending + k.suspended, iconName: 'bell', alert: k.expired > 0 }),
        kpi({ label: t('Paiements à vérifier', 'Payments to check'), value: k.pendingPayments, iconName: 'wallet', alert: k.pendingPayments > 0 })),
      h('div', { class: 'grid-2' },
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Encaissements par mois', 'Collected per month')),
          h('span', { class: 'small muted' }, pct == null ? '' : t(`${pct >= 0 ? '+' : ''}${pct} % vs mois dernier`, `${pct >= 0 ? '+' : ''}${pct} % vs last month`))),
        barChart(o.revenueByMonth.map((r) => ({ label: mLabel(r.month), value: r.amount }))),
        h('p', { class: 'small muted', style: { margin: '.6rem 0 0' } }, t(`Total encaissé depuis le début : ${money(k.revenueTotal)}`, `Total collected so far: ${money(k.revenueTotal)}`))),
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Clients par offre', 'Clients by plan')), h('span', { class: 'small muted' }, t(`${k.venues} établissements`, `${k.venues} venues`))),
          h('div', { class: 'pf-plans' }, ...Object.entries(o.byPlan).map(([p, n]) => h('div', { class: 'pf-plan-row' },
            h('span', { class: 'pf-plan-name' }, h('i', { style: { background: planColors[p] } }), PLAN_LABEL[p]),
            h('span', { class: 'pf-plan-bar' }, h('i', { style: { width: `${(n / planTotal) * 100}%`, background: planColors[p] } })),
            h('b', {}, n)))),
          h('div', { class: 'pf-mini' },
            h('div', {}, h('small', {}, t('Nouveaux ce mois', 'New this month')), h('b', {}, k.newThisMonth)),
            h('div', {}, h('small', {}, t('Ont déjà payé', 'Paid at least once')), h('b', {}, k.converted)),
            h('div', {}, h('small', {}, t('Inscriptions (12 mois)', 'Sign-ups (12 months)')), h('b', {}, o.signupsByMonth.reduce((a, b) => a + b.count, 0)))))),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('À relancer en priorité', 'To remind first')),
        h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => go({ tab: 'renewals' }) }, t('Tout voir', 'See all'))),
      o.due.length ? dueTable(o.due.slice(0, 6)) : empty(t('Rien à relancer pour l’instant.', 'Nothing to remind for now.'), 'check')));
  }

  function dueTable(list) {
    return table([
      { label: t('Client', 'Client'), render: (d) => h('div', {}, h('a', { href: `#/admin/platform?tab=client&id=${d.companyId}` }, h('b', {}, d.name)), h('div', { class: 'small muted' }, [d.contact, d.phone].filter(Boolean).join(' · '))) },
      { label: t('Situation', 'Situation'), render: (d) => badge(DUE[d.kind][0](), DUE[d.kind][1]) },
      { label: t('Offre', 'Plan'), render: (d) => PLAN_LABEL[d.plan] || d.plan },
      { label: t('Échéance', 'Due'), render: (d) => (d.endsAt ? h('div', {}, fmtDate(d.endsAt), h('div', { class: `small ${d.daysLeft != null && d.daysLeft <= 3 ? 'pf-urgent' : 'muted'}` }, daysText(d.daysLeft))) : '—') },
      { label: t('Dernière relance', 'Last reminder'), render: (d) => (d.lastReminderAt ? fmtDateTime(d.lastReminderAt) : h('span', { class: 'muted' }, t('jamais', 'never'))) },
      { label: '', className: 'right', render: (d) => h('div', { class: 'gap', style: { justifyContent: 'flex-end', flexWrap: 'nowrap' } },
        h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => remindDialog(d, load) }, icon('bell'), t('Relancer', 'Remind')),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => { const c = (await get('/api/platform/companies')).find((x) => x.id === d.companyId); if (c) editSubscription(c); } }, t('Abonnement', 'Subscription'))) },
    ], list);
  }

  /* ---------------------------------------------------------------- clients */
  async function venues() {
    const list = await get('/api/platform/companies');
    const search = h('input', { type: 'search', placeholder: t('Rechercher un établissement, un numéro, une référence…', 'Search a venue, a number, a reference…'), oninput: () => draw() });
    let filter = 'all';
    const filters = { all: t('Tous', 'All'), trial: t('Essai', 'Trial'), active: t('Payés', 'Paid'), late: t('À relancer', 'To remind'), test: t('Test', 'Test'), hidden: t('Hors de l’app', 'Not in the app') };
    const seg = h('div', { class: 'segmented' });
    const drawSeg = () => clear(seg).append(...Object.entries(filters).map(([k, l]) => h('button', { class: `seg${filter === k ? ' on' : ''}`, type: 'button', onclick: () => { filter = k; drawSeg(); draw(); } },
      l, ' ', h('small', { class: 'muted' }, String(list.filter((c) => match(c, k)).length)))));
    const match = (c, f) => f === 'all' || (f === 'test' ? c.testVenue : f === 'hidden' ? !!c.appReview : f === 'late' ? ['payment_pending', 'expired', 'suspended'].includes(c.subscription.status) : c.subscription.status === f);
    const host = h('div');
    function draw() {
      const q = search.value.trim().toLowerCase();
      const rows = list.filter((c) => match(c, filter) && (!q || `${c.name} ${c.owner?.phone || ''} ${c.owner?.email || ''} ${c.owner?.name || ''} ${c.reference}`.toLowerCase().includes(q)));
      clear(host).append(rows.length ? table([
        { label: t('Établissement', 'Venue'), render: (c) => h('a', { href: `#/admin/platform?tab=client&id=${c.id}`, class: 'pf-link' }, h('b', {}, c.name), h('div', { class: 'small muted' }, `${TYPE_LABEL[c.establishmentType] || c.establishmentType} · ${c.reference}`)) },
        { label: t('Propriétaire', 'Owner'), render: (c) => (c.owner ? h('div', {}, c.owner.name, h('div', { class: 'small muted' }, showPhone(c.owner.phone) || c.owner.email)) : '—') },
        { label: t('Offre', 'Plan'), render: (c) => PLAN_LABEL[c.subscription.plan] || c.subscription.plan },
        { label: t('État', 'Status'), render: (c) => h('div', { class: 'gap' }, statusBadge(c.subscription), c.testVenue ? badge(t('Test', 'Test')) : null, reviewBadge(c.appReview),
          c.subscription.requestedPlan ? badge(t(`Demande : ${PLAN_LABEL[c.subscription.requestedPlan]}`, `Asks: ${PLAN_LABEL[c.subscription.requestedPlan]}`), 'warn') : null) },
        { label: t('Fin', 'Ends'), render: (c) => fmtDate(c.subscription.paidUntil || c.subscription.graceUntil || c.subscription.trialEndsAt) },
        { label: t('Dernière activité', 'Last activity'), render: (c) => (c.lastSeenAt ? fmtDateTime(c.lastSeenAt) : '—') },
        { label: '', className: 'right', render: (c) => h('div', { class: 'gap', style: { justifyContent: 'flex-end', flexWrap: 'nowrap' } },
          c.pendingPayments ? badge(t(`${c.pendingPayments} paiement à vérifier`, `${c.pendingPayments} to check`), 'warn') : null,
          h('a', { class: 'btn btn-sm', href: `#/admin/platform?tab=client&id=${c.id}` }, t('Fiche', 'File'))) },
      ], rows) : empty(t('Aucun établissement.', 'No venue.'), 'building'));
    }
    drawSeg();
    clear(out).append(h('div', { class: 'card stack' }, h('div', { class: 'toolbar' }, seg, search), host));
    draw();
  }

  function newClient() {
    const f = {
      companyName: h('input', { required: true, placeholder: t('ex. Chez Mami', 'e.g. Chez Mami') }),
      establishmentType: h('select', {}, ...Object.entries(TYPE_LABEL).map(([v, l]) => h('option', { value: v }, l))),
      ownerName: h('input', { placeholder: t('Nom et prénom', 'Full name') }),
      city: h('input', { placeholder: t('Ville', 'City') }),
      currency: h('select', {}, ...['XAF', 'XOF', 'CDF', 'EUR', 'USD'].map((c) => h('option', { value: c }, c))),
      trialDays: h('input', { type: 'number', min: 1, max: 90, value: 7 }),
    };
    const phone = phoneInput();
    const lab = (l, el) => h('label', {}, l, el);
    const m = openModal({
      title: t('Nouveau client', 'New client'),
      body: h('div', { class: 'stack' },
        h('p', { class: 'small muted', style: { margin: 0 } }, t('Crée l’établissement et le compte du propriétaire avec un mot de passe provisoire, que vous lui envoyez ensuite.',
          'Creates the venue and the owner account with a temporary password that you then send them.')),
        h('div', { class: 'form-row' }, lab(t('Établissement', 'Venue'), f.companyName), lab(t('Type', 'Type'), f.establishmentType)),
        h('div', { class: 'form-row' }, lab(t('Propriétaire', 'Owner'), f.ownerName), lab(t('Ville', 'City'), f.city)),
        h('div', { class: 'field' }, h('span', { class: 'lbl' }, t('Téléphone / WhatsApp (son identifiant)', 'Phone / WhatsApp (their login)')), phone.node),
        h('div', { class: 'form-row' }, lab(t('Devise', 'Currency'), f.currency), lab(t('Jours d’essai', 'Trial days'), f.trialDays))),
      actions: [
        h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
          try {
            const body = { ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])), phone: phone.value() };
            const res = await post('/api/platform/companies', body);
            m.close();
            go({ tab: 'client', id: res.id });
            // After the page change (which closes open windows), show the password once.
            setTimeout(() => showPassword({ name: res.owner.name, login: showPhone(res.owner.phone), password: res.password, phone: body.phone }), 600);
          } catch (err) { toastError(err); }
        } }, t('Créer le client', 'Create client')),
      ],
    });
  }

  /* ---------------------------------------------------------------- client file */
  async function client() {
    const [c, list] = await Promise.all([get(`/api/platform/companies/${encodeURIComponent(query.id)}`), get('/api/platform/companies')]);
    const row = list.find((x) => x.id === c.id) || { ...c };
    const s = c.subscription;
    const p = c.profile || {};
    const owner = c.users.find((u) => u.role === 'owner');
    const end = s.paidUntil || s.graceUntil || s.trialEndsAt;
    const dueInfo = { companyId: c.id, name: c.name, plan: s.plan, endsAt: end, daysLeft: s.daysLeft, reference: c.reference,
      contact: p.contactName || owner?.name || '', phone: p.whatsapp || p.phone || c.phone || '', email: p.email || owner?.email || '',
      kind: s.status === 'trial' ? 'trial_ending' : s.status === 'active' ? 'renewal' : s.status === 'payment_pending' ? 'pending' : s.status };

    const fields = {
      contactName: h('input', { value: p.contactName || owner?.name || '' }), phone: h('input', { value: p.phone || c.phone || '' }),
      whatsapp: h('input', { value: p.whatsapp || '' }), email: h('input', { type: 'email', value: p.email || owner?.email || '' }),
      city: h('input', { value: p.city || c.address || '' }), notes: h('textarea', { rows: 4, placeholder: t('Notes internes : besoins, rendez-vous, promesses de paiement…', 'Internal notes') }, p.notes || ''),
    };
    const saveProfile = h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: async () => {
      try { await put(`/api/platform/companies/${c.id}/profile`, Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, el.value]))); toast(t('Fiche enregistrée', 'File saved')); } catch (err) { toastError(err); }
    } }, t('Enregistrer', 'Save'));
    const lab = (l, el) => h('label', { class: 'pf-f' }, l, el);

    const userActions = (u) => h('div', { class: 'gap', style: { justifyContent: 'flex-end', flexWrap: 'nowrap' } },
      h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
        const ok = await confirmDialog(t(`Créer un mot de passe provisoire pour ${u.name} ? L’ancien ne fonctionnera plus et ses sessions seront fermées.`, `Create a temporary password for ${u.name}? The old one stops working and sessions are closed.`), { okLabel: t('Réinitialiser', 'Reset'), danger: false });
        if (!ok) return;
        try { const r = await post(`/api/platform/users/${u.id}/reset-password`); showPassword({ name: u.name, login: showPhone(u.phone) || u.email, email: u.email, password: r.password, phone: u.phone || (u.role === 'owner' ? dueInfo.phone : '') }); load(); } catch (err) { toastError(err); }
      } }, icon('lock'), t('Mot de passe', 'Password')),
      h('button', { class: `btn btn-sm${u.active ? ' btn-danger' : ''}`, type: 'button', onclick: async () => {
        if (u.active && !(await confirmDialog(t(`Bloquer l’accès de ${u.name} ? Il sera déconnecté tout de suite.`, `Block ${u.name}’s access? They are signed out at once.`), { okLabel: t('Bloquer', 'Block') }))) return;
        try { await put(`/api/platform/users/${u.id}`, { active: !u.active }); toast(u.active ? t('Accès bloqué', 'Access blocked') : t('Accès rétabli', 'Access restored')); load(); } catch (err) { toastError(err); }
      } }, u.active ? t('Bloquer', 'Block') : t('Débloquer', 'Unblock')));

    const manualInvoice = () => {
      const amount = h('input', { type: 'number', min: 1 });
      const months = h('input', { type: 'number', min: 1, value: 1 });
      const plan = h('select', {}, ...['essentiel', 'pro', 'premium'].map((x) => h('option', { value: x, selected: s.plan === x }, PLAN_LABEL[x])));
      const method = h('select', {}, ...Object.entries(METHOD).filter(([k]) => k !== 'online').map(([k, l]) => h('option', { value: k }, l)));
      const note = h('input', { maxlength: 300, placeholder: t('Note (facultatif)', 'Note (optional)') });
      const m = openModal({
        title: t('Facture manuelle', 'Manual invoice'),
        body: h('div', { class: 'stack' }, h('p', { class: 'small muted', style: { margin: 0 } }, t('Pour un encaissement qui ne prolonge pas l’abonnement (frais d’installation, matériel…). Pour un abonnement, passez par « Abonnement » : la facture est créée toute seule.',
          'For money that does not extend the subscription (setup fee, hardware…). For a subscription use “Subscription”: the invoice is created automatically.')),
        h('div', { class: 'form-row' }, h('label', {}, t('Offre', 'Plan'), plan), h('label', {}, t('Mois', 'Months'), months)),
        h('div', { class: 'form-row' }, h('label', {}, t('Montant', 'Amount'), amount), h('label', {}, t('Règlement', 'Paid by'), method)), note),
        actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
          try { const inv = await post(`/api/platform/companies/${c.id}/invoices`, { amount: Number(amount.value), months: Number(months.value), plan: plan.value, method: method.value, note: note.value }); m.close(); toast(inv.number); printPlatformInvoice(inv); load(); } catch (err) { toastError(err); }
        } }, t('Créer et imprimer', 'Create and print'))],
      });
    };

    // The new features start in the test venues (src/plans.js).
    const switchTest = async () => {
      const ok = await confirmDialog(c.testVenue
        ? t(`${c.name} ne verra plus les nouveautés à l’essai. Continuer ?`, `${c.name} will no longer see the features being tried. Continue?`)
        : t(`${c.name} recevra les nouveautés avant les autres, parfois avec des défauts. Continuer ?`, `${c.name} will get new features before the others, sometimes with flaws. Continue?`), { okLabel: t('Continuer', 'Continue'), danger: false });
      if (!ok) return;
      try { await put(`/api/platform/companies/${c.id}/test`, { test: !c.testVenue }); toast(c.testVenue ? t('Établissement sorti des essais', 'Venue taken out of the tests') : t('Établissement test', 'Test venue')); load(); } catch (err) { toastError(err); }
    };

    // A rental company shows in the Sika app once its papers were checked (src/platform.js).
    const switchVerified = async () => {
      const ok = await confirmDialog(c.rentalVerified
        ? t(`${c.name} ne sera plus visible dans l’appli Sika. Continuer ?`, `${c.name} will no longer show in the Sika app. Continue?`)
        : t(`Avez-vous contrôlé l’entreprise de ${c.name} (registre de commerce, identité du responsable) et l’assurance de ses véhicules pour la location ?`, `Have you checked ${c.name}’s company (trade register, identity of the person in charge) and the rental insurance of its vehicles?`), { okLabel: c.rentalVerified ? t('Retirer', 'Remove') : t('Oui, c’est vérifié', 'Yes, checked'), danger: !!c.rentalVerified });
      if (!ok) return;
      try { await put(`/api/platform/companies/${c.id}/rental-verified`, { verified: !c.rentalVerified }); toast(t('Enregistré', 'Saved')); load(); } catch (err) { toastError(err); }
    };

    const review = c.appReview ? h('div', { class: 'notice' }, icon('eye'), h('span', {}, c.appReview.status === 'refused' ? t('Masqué dans l’app SIKA. ', 'Hidden from the SIKA app. ') : t('Pas encore visible dans l’app SIKA. ', 'Not in the SIKA app yet. '),
      c.appReview.reason ? `${t('Motif : ', 'Reason: ')}${c.appReview.reason.replace(/[.\s]+$/, '')}. ` : '', missingText(c.missing))) : null;
    clear(out).append(
      h('a', { class: 'pf-back', href: '#/admin/platform?tab=venues' }, '← ', t('Tous les clients', 'All clients')),
      h('section', { class: 'card pf-head' },
        h('div', { class: 'pf-head-main' },
          h('div', { class: 'pf-avatar' }, (c.name || '?').slice(0, 1).toUpperCase()),
          h('div', {}, h('h2', {}, c.name), h('div', { class: 'small muted' }, [TYPE_LABEL[c.establishmentType] || c.establishmentType, c.reference, t(`client depuis le ${fmtDate(c.createdAt)}`, `client since ${fmtDate(c.createdAt)}`)].join(' · ')),
            h('div', { class: 'gap', style: { marginTop: '.45rem' } }, statusBadge(s), s.plan !== 'trial' ? badge(PLAN_LABEL[s.plan] || s.plan, '') : null, c.testVenue ? badge(t('Établissement test', 'Test venue')) : null, reviewBadge(c.appReview?.status), c.establishmentType === 'rental' ? badge(c.rentalVerified ? t('Loueur vérifié', 'Checked') : t('Loueur à vérifier', 'To check'), c.rentalVerified ? 'ok' : 'warn') : null, end ? h('span', { class: 'small muted' }, t(`fin le ${fmtDate(end)}`, `ends ${fmtDate(end)}`), s.daysLeft != null ? ` (${daysText(s.daysLeft)})` : '') : null))),
        h('div', { class: 'gap' },
          h('button', { class: 'btn', type: 'button', onclick: () => remindDialog(dueInfo, load) }, icon('bell'), t('Relancer', 'Remind')),
          h('button', { class: 'btn', type: 'button', onclick: manualInvoice }, icon('invoice'), t('Facture', 'Invoice')),
          c.establishmentType === 'rental' ? h('button', { class: 'btn', type: 'button', onclick: switchVerified }, icon('shield'), c.rentalVerified ? t('Retirer la vérification', 'Remove the check') : t('Marquer vérifié', 'Mark as checked')) : null,
          c.appReview ? h('button', { class: 'btn', type: 'button', onclick: () => decideReview(c, true, load) }, icon('check'), t('Valider pour l’app', 'Approve for the app')) : null,
          c.appReview?.status === 'refused' ? null : h('button', { class: 'btn', type: 'button', onclick: () => decideReview(c, false, load) }, icon('close'), c.appReview ? t('Refuser', 'Refuse') : t('Masquer de l’app', 'Hide from the app')),
          h('button', { class: 'btn', type: 'button', onclick: switchTest }, icon('eye'), c.testVenue ? t('Retirer des tests', 'Take out of tests') : t('Mettre en test', 'Make a test venue')),
          h('button', { class: 'btn btn-primary', type: 'button', onclick: () => editSubscription(row) }, icon('sparkle'), t('Abonnement', 'Subscription')))),
      review,
      h('div', { class: 'kpis kpis-4' },
        kpi({ label: t('Ventes sur 30 jours', 'Sales, last 30 days'), value: `${new Intl.NumberFormat('fr-FR').format(c.activity.sales30)} ${c.activity.currency === 'XAF' || c.activity.currency === 'XOF' ? 'FCFA' : c.activity.currency}`, iconName: 'chart' }),
        kpi({ label: t('Tickets sur 30 jours', 'Receipts, last 30 days'), value: c.activity.invoices30, iconName: 'receipt' }),
        kpi({ label: t('Comptes actifs', 'Active accounts'), value: c.users.filter((u) => u.active).length, iconName: 'users' }),
        kpi({ label: t('Total payé à Sika', 'Total paid to Sika'), value: money(c.invoices.reduce((a, i) => a + i.amount, 0)), iconName: 'wallet' })),
      h('div', { class: 'grid-2 pf-grid' },
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Contact', 'Contact')), saveProfile),
          h('div', { class: 'form-row' }, lab(t('Personne à contacter', 'Contact person'), fields.contactName), lab(t('Téléphone', 'Phone'), fields.phone)),
          h('div', { class: 'form-row' }, lab('WhatsApp', fields.whatsapp), lab('E-mail', fields.email)),
          h('div', { class: 'pf-full' }, lab(t('Ville / adresse', 'City / address'), fields.city), lab(t('Notes', 'Notes'), fields.notes)),
          c.sites.length ? h('p', { class: 'small muted' }, t('Autres sites du même propriétaire : ', 'Other sites of the same owner: '), ...c.sites.map((x, i) => [i ? ', ' : '', h('a', { href: `#/admin/platform?tab=client&id=${x.id}` }, x.name)]).flat()) : null),
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Historique', 'History'))),
          (c.reminders.length || c.history.length) ? h('ul', { class: 'pf-timeline' }, ...[
            ...c.reminders.map((r) => ({ at: r.createdAt, ico: 'bell', text: `${t('Relance', 'Reminder')} ${CHANNEL[r.channel] || r.channel}${r.to ? ` → ${r.to}` : ''}${r.outcome ? ` · ${r.outcome}` : ''}`, by: r.by })),
            ...c.history.filter((a) => a.action !== 'platform.reminder').map((a) => ({ at: a.at, ico: a.action.includes('password') ? 'lock' : a.action.includes('invoice') || a.action.includes('subscription') ? 'invoice' : 'check', text: historyText(a), by: a.userName })),
          ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 15).map((e) => h('li', {}, icon(e.ico), h('div', {}, h('div', {}, e.text), h('small', { class: 'muted' }, `${fmtDateTime(e.at)}${e.by ? ` · ${e.by}` : ''}`))))) : empty(t('Rien pour l’instant.', 'Nothing yet.'), 'clock'))),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Comptes et accès', 'Accounts and access'))),
        table([
          { label: t('Nom', 'Name'), render: (u) => h('div', {}, h('b', {}, u.name), u.mustChangePassword ? h('div', { class: 'small pf-urgent' }, t('mot de passe provisoire', 'temporary password')) : null) },
          { label: t('Identifiant', 'Login'), render: (u) => showPhone(u.phone) || u.email },
          { label: t('Rôle', 'Role'), render: (u) => ROLE[u.role] || u.role },
          { label: t('Dernière connexion', 'Last seen'), render: (u) => (u.lastSeenAt ? fmtDateTime(u.lastSeenAt) : '—') },
          { label: t('Accès', 'Access'), render: (u) => (u.active ? badge(t('Actif', 'Active'), 'ok') : badge(t('Bloqué', 'Blocked'), 'danger')) },
          { label: '', className: 'right', render: userActions },
        ], c.users)),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Factures', 'Invoices'))),
        c.invoices.length ? invoicesTable(c.invoices, { showClient: false }) : empty(t('Aucune facture : elles sont créées quand vous enregistrez un paiement.', 'No invoice yet: they are created when you record a payment.'), 'invoice')),
      c.payments.length ? h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Paiements signalés par le client', 'Payments reported by the client'))),
        table([
          { label: t('Date', 'Date'), render: (x) => fmtDateTime(x.createdAt) },
          { label: t('Moyen', 'Method'), render: (x) => METHOD[x.method] || x.method },
          { label: t('Montant', 'Amount'), className: 'right', render: (x) => money(x.amount) },
          { label: t('Transaction', 'Transaction'), render: (x) => x.transaction || '—' },
          { label: t('État', 'Status'), render: (x) => badge(...({ reported: [t('À vérifier', 'To check'), 'warn'], confirmed: [t('Validé', 'Confirmed'), 'ok'], rejected: [t('Refusé', 'Rejected'), 'danger'] }[x.status] || [x.status, ''])) },
          { label: '', className: 'right', render: (x) => (x.status === 'reported' ? h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => editSubscription(row, x) }, t('Valider et activer', 'Confirm and activate')) : null) },
        ], c.payments)) : null);
  }
  function historyText(a) {
    const map = { 'company.created': t('Compte créé', 'Account created'), 'platform.company_created': t('Client créé par l’équipe', 'Client created by the team'),
      'platform.subscription': t('Abonnement', 'Subscription'), 'platform.invoice': t('Facture', 'Invoice'), 'platform.password_reset': t('Mot de passe réinitialisé', 'Password reset'),
      'platform.user': t('Accès modifié', 'Access changed'), 'platform.profile': t('Fiche modifiée', 'File updated'), 'platform.test_venue': t('Établissement test', 'Test venue'), 'platform.app_approved': t('Validé pour l’app SIKA', 'Approved for the SIKA app'), 'platform.app_refused': t('Masqué dans l’app SIKA', 'Hidden from the SIKA app'), 'auth.password': t('Mot de passe changé par le client', 'Password changed by the client') };
    return `${map[a.action] || a.action}${a.detail && a.action !== 'platform.profile' ? ` · ${a.detail}` : ''}`;
  }

  /* ---------------------------------------------------------------- renewals */
  async function renewals() {
    const [o, rem] = await Promise.all([get('/api/platform/overview'), get('/api/platform/reminders')]);
    const groups = [
      ['expired', t('Échus : accès en lecture seule', 'Ended: read-only access')],
      ['pending', t('Offre choisie, paiement attendu', 'Plan chosen, payment due')],
      ['trial_ending', t('Essais qui se terminent dans 7 jours', 'Trials ending within 7 days')],
      ['renewal', t('Abonnements qui arrivent à échéance dans 15 jours', 'Subscriptions due within 15 days')],
      ['suspended', t('Suspendus', 'Suspended')],
    ];
    clear(out).append(
      h('p', { class: 'small muted', style: { margin: 0 } }, t('Chaque relance ouvre un message déjà rédigé (WhatsApp, SMS ou e-mail) avec la référence de paiement et vos moyens de paiement. L’envoi automatique pourra être branché plus tard.',
        'Each reminder opens a ready-made message (WhatsApp, SMS or e-mail) with the payment reference and your payment details. Automatic sending can be added later.')),
      ...groups.map(([k, title]) => {
        const rows = o.due.filter((d) => d.kind === k);
        return rows.length ? h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, title), badge(String(rows.length), DUE[k][1])), dueTable(rows)) : null;
      }).filter(Boolean),
      o.due.length ? null : h('div', { class: 'card' }, empty(t('Aucune échéance proche : tout le monde est à jour.', 'Nothing due soon: everyone is up to date.'), 'check')),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Historique des relances', 'Reminder history'))),
        rem.length ? table([
          { label: t('Date', 'Date'), render: (r) => fmtDateTime(r.createdAt) },
          { label: t('Client', 'Client'), render: (r) => h('a', { href: `#/admin/platform?tab=client&id=${r.companyId}` }, r.companyName) },
          { label: t('Canal', 'Channel'), render: (r) => CHANNEL[r.channel] || r.channel },
          { label: t('Motif', 'Reason'), render: (r) => (DUE[r.kind] ? DUE[r.kind][0]() : r.kind || '—') },
          { label: t('Destinataire', 'Recipient'), render: (r) => r.to || '—' },
          { label: t('Par', 'By'), render: (r) => r.by },
        ], rem) : empty(t('Aucune relance pour l’instant.', 'No reminder yet.'), 'bell')));
  }

  /* ---------------------------------------------------------------- invoices */
  /* ------------------------------------------------- paid banners (home page) */
  async function ads() {
    const [list, venuesList] = await Promise.all([get('/api/platform/ads'), get('/api/platform/companies')]);
    const live = list.filter((a) => a.live);
    const PLACE = { landing: t('Accueil du site', 'Website home'), app_home: t('Appli : carrousel', 'App: carousel'), app_featured: t('Appli : À la une', 'App: Featured') };
    // MISE DE CÔTÉ : les emplacements « Appli » (app_home, app_featured) attendent l'appli Sika pour les clients.
    const OPEN_PLACES = ['landing'];
    const rate = (a) => (a.views ? `${((a.clicks / a.views) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %` : '—');
    const state_ = (a) => (a.live ? badge(t('En ligne', 'Live'), 'ok')
      : !a.active ? badge(t('Arrêtée', 'Stopped'), '')
        : a.from && a.from > isoDay(0) ? badge(t(`Prévue le ${fmtDate(a.from)}`, `From ${fmtDate(a.from)}`), 'warn')
          : badge(t('Terminée', 'Ended'), ''));
    clear(out).append(
      h('div', { class: 'notice' }, icon('image'), h('span', {},
        t('Les bannières en ligne remplacent les photos du carrousel de la page d’accueil, avec la mention « Sponsorisé ». Sans bannière en cours, nos propres photos s’affichent.',
          'Live banners replace the photos of the home page carousel, marked “Sponsored”. With none running, our own photos are shown.'))),
      h('div', { class: 'kpis kpis-4' },
        kpi({ label: t('Bannières en ligne', 'Live banners'), value: live.length, iconName: 'image' }),
        kpi({ label: t('Vues (en ligne)', 'Views (live)'), value: live.reduce((n, a) => n + a.views, 0).toLocaleString('fr-FR'), iconName: 'eye' }),
        kpi({ label: t('Clics (en ligne)', 'Clicks (live)'), value: live.reduce((n, a) => n + a.clicks, 0).toLocaleString('fr-FR'), iconName: 'check' }),
        kpi({ label: t('Encaissé (publicités)', 'Collected (ads)'), value: money(list.reduce((n, a) => n + a.paid, 0)), iconName: 'wallet' })),
      h('div', { class: 'card stack pf-ads' },
        h('div', { class: 'toolbar' }, h('h3', { style: { margin: 0 } }, t('Bannières', 'Banners')),
          h('button', { class: 'btn btn-primary', type: 'button', onclick: () => editAd(null) }, icon('plus'), t('Nouvelle bannière', 'New banner'))),
        list.length ? table([
          { label: '', render: (a) => (a.image ? h('img', { src: a.image, alt: '', class: 'ad-thumb' }) : '') },
          { label: t('Bannière', 'Banner'), render: (a) => h('div', {}, h('b', {}, a.title), h('div', { class: 'small muted' }, a.companyName || t('Sans établissement', 'No venue')),
            h('div', { class: 'small muted' }, a.placements.map((p) => PLACE[p]).join(' · '), a.priority ? ` · ${t('priorité', 'priority')} ${a.priority}` : '')) },
          { label: t('Période', 'Period'), render: (a) => `${a.from ? fmtDate(a.from) : '…'} → ${a.to ? fmtDate(a.to) : '…'}` },
          { label: t('État', 'State'), render: state_ },
          { label: t('Vues', 'Views'), className: 'right', render: (a) => h('div', {}, a.views.toLocaleString('fr-FR'),
            a.placements.length > 1 ? h('div', { class: 'small muted' }, a.placements.map((p) => `${PLACE[p]} ${a.stats[p].views}/${a.stats[p].clicks}`).join(' · ')) : null) },
          { label: t('Clics', 'Clicks'), className: 'right', render: (a) => `${a.clicks.toLocaleString('fr-FR')} (${rate(a)})` },
          { label: t('Payé', 'Paid'), className: 'right', render: (a) => money(a.paid) },
          { label: '', className: 'right', render: (a) => h('div', { class: 'gap', style: { justifyContent: 'flex-end' } },
            h('button', { class: 'btn btn-sm', type: 'button', onclick: () => payAd(a) }, icon('wallet'), t('Paiement', 'Payment')),
            h('button', { class: 'btn btn-sm', type: 'button', onclick: () => editAd(a) }, icon('edit'), t('Modifier', 'Edit'))) },
        ], list) : empty(t('Aucune bannière. Créez-en une pour mettre un établissement en avant sur la page d’accueil.', 'No banner yet. Create one to feature a venue on the home page.'), 'image')));

    function editAd(a) {
      const title = h('input', { maxlength: 80, value: a?.title || '', placeholder: t('ex. Le Mbongui · grillades au feu de bois', 'e.g. Le Mbongui · wood-fired grill') });
      const eyebrow = h('input', { maxlength: 40, value: a?.eyebrow || '', placeholder: t('ex. Brazzaville · Poto-Poto', 'e.g. Brazzaville · Poto-Poto') });
      const link = h('input', { maxlength: 500, value: a?.link || '', placeholder: 'https://wa.me/242… · https://… · +242 06…' });
      const venue = h('select', {}, h('option', { value: '' }, t('— Aucun (pas de facture) —', '— None (no invoice) —')),
        ...venuesList.filter((c) => !c.internal && !c.demo).map((c) => h('option', { value: c.id, selected: a?.companyId === c.id }, c.name)));
      const from = h('input', { type: 'date', value: a?.from || isoDay(0) });
      const to = h('input', { type: 'date', value: a?.to || isoDay(30) });
      const active = h('input', { type: 'checkbox', checked: a ? a.active : true });
      // Where it shows: the website home, the customer app's carousel, its "À la une" row (a venue is needed).
      const places = Object.entries(PLACE).filter(([k]) => OPEN_PLACES.includes(k) || a?.placements?.includes(k)).map(([k, label]) => [k, h('input', { type: 'checkbox', value: k, checked: (a?.placements || ['landing']).includes(k) }), label]);
      const priority = h('input', { type: 'number', min: 0, max: 100, value: a?.priority || 0 });
      const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp' });
      const m = openModal({
        title: a ? t('Modifier la bannière', 'Edit banner') : t('Nouvelle bannière', 'New banner'),
        wide: true,
        body: h('div', { class: 'stack' },
          h('label', {}, t('Photo (format paysage, belle et lumineuse)', 'Picture (landscape, bright)'), filePick(file, { image: true, wide: true, current: a?.image || '' })),
          h('label', {}, t('Titre affiché', 'Title shown'), title),
          h('label', {}, t('Petit texte au-dessus (quartier, spécialité…)', 'Small text above (area, speciality…)'), eyebrow),
          h('label', {}, t('Lien du bouton « Découvrir » : site, WhatsApp, Google Maps, Facebook, ou un numéro à appeler', 'Link of the “Discover” button: website, WhatsApp, Google Maps, Facebook, or a phone number'), link),
          h('label', {}, t('Établissement qui paie (pour la facture)', 'Paying venue (for the invoice)'), venue),
          h('div', { class: 'form-row' }, h('label', {}, t('Du', 'From'), from), h('label', {}, t('Au', 'To'), to)),
          h('div', {}, h('div', { class: 'small', style: { fontWeight: 600, marginBottom: '.3rem' } }, t('Où l’afficher', 'Where to show it')),
            ...places.map(([, box, label]) => h('label', { class: 'check' }, box, label)),
            // MISE DE CÔTÉ avec l'appli Sika pour les clients.
            // h('p', { class: 'small muted', style: { margin: '.2rem 0 0' } }, t('« À la une » met l’établissement qui paie en avant dans l’appli client, avec la mention « Sponsorisé ».', '“Featured” promotes the paying venue in the customer app, marked “Sponsored”.')),
          ),
          h('label', {}, t('Priorité (0 à 100 : la plus haute passe en premier)', 'Priority (0 to 100: highest first)'), priority),
          h('label', { class: 'check' }, active, t('Bannière active', 'Banner active'))),
        actions: [
          a ? h('button', { class: 'btn btn-danger', type: 'button', onclick: async () => {
            if (!(await confirmDialog(t(`Supprimer la bannière « ${a.title} » ? Ses statistiques seront perdues (les factures restent).`, `Delete the banner “${a.title}”? Its figures are lost (invoices stay).`), { okLabel: t('Supprimer', 'Delete') }))) return;
            try { await del(`/api/platform/ads/${a.id}`); toast(t('Bannière supprimée', 'Banner deleted')); m.close(); load(); } catch (err) { toastError(err); }
          } }, t('Supprimer', 'Delete')) : null,
          h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')),
          h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
            try {
              const img = await readImageField(file, { maxSide: 1600 });
              const body = { title: title.value, eyebrow: eyebrow.value, link: link.value, companyId: venue.value || null, from: from.value || null, to: to.value || null, active: active.checked,
                placements: places.filter(([, box]) => box.checked).map(([k]) => k), priority: Number(priority.value || 0) };
              if (img) body.image = img.data;
              if (a) await put(`/api/platform/ads/${a.id}`, body); else await post('/api/platform/ads', body);
              toast(t('Bannière enregistrée', 'Banner saved'));
              m.close();
              load();
            } catch (err) { toastError(err); }
          } }, t('Enregistrer', 'Save')),
        ],
      });
    }

    function payAd(a) {
      if (!a.companyId) { toast(t('Choisissez d’abord l’établissement qui paie (bouton Modifier).', 'Pick the paying venue first (Edit button).'), 'err'); return; }
      const amount = h('input', { type: 'number', min: 1, placeholder: t('ex. 25000', 'e.g. 25000') });
      const method = h('select', {}, ...Object.entries(METHOD).filter(([k]) => k !== 'online').map(([k, l]) => h('option', { value: k }, l)));
      const note = h('input', { maxlength: 300, placeholder: t('Note (facultatif)', 'Note (optional)') });
      const m = openModal({
        title: `${a.title} · ${t('paiement reçu', 'payment received')}`,
        body: h('div', { class: 'stack' },
          h('p', { class: 'muted small', style: { margin: 0 } }, t(`Une facture payée au nom de ${a.companyName} est créée pour la période ${a.from ? fmtDate(a.from) : '…'} → ${a.to ? fmtDate(a.to) : '…'}.`,
            `A paid invoice for ${a.companyName} is issued for ${a.from ? fmtDate(a.from) : '…'} → ${a.to ? fmtDate(a.to) : '…'}.`)),
          h('div', { class: 'form-row' }, h('label', {}, t('Montant', 'Amount'), amount), h('label', {}, t('Règlement', 'Paid by'), method)),
          note),
        actions: [
          h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')),
          h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
            try {
              const res = await post(`/api/platform/ads/${a.id}/payment`, { amount: Number(amount.value), method: method.value, note: note.value });
              toast(t(`Paiement enregistré · facture ${res.invoice.number}`, `Payment saved · invoice ${res.invoice.number}`));
              m.close();
              load();
              printPlatformInvoice(res.invoice);
            } catch (err) { toastError(err); }
          } }, t('Enregistrer et imprimer la facture', 'Save and print the invoice')),
        ],
      });
    }
  }

  async function invoices() {
    const list = await get('/api/platform/invoices');
    const search = h('input', { type: 'search', placeholder: t('Numéro, client…', 'Number, client…'), oninput: () => draw() });
    const month = h('input', { type: 'month', oninput: () => draw() });
    const host = h('div');
    const totalBox = h('b');
    function draw() {
      const q = search.value.trim().toLowerCase();
      const rows = list.filter((i) => (!q || `${i.number} ${i.client?.name}`.toLowerCase().includes(q)) && (!month.value || i.createdAt.startsWith(month.value)));
      totalBox.textContent = money(rows.reduce((a, i) => a + i.amount, 0));
      clear(host).append(rows.length ? invoicesTable(rows) : empty(t('Aucune facture. Elles sont créées quand vous validez un paiement ou activez un abonnement avec un montant.',
        'No invoice. They are created when you confirm a payment or activate a subscription with an amount.'), 'invoice'));
    }
    clear(out).append(h('div', { class: 'card stack' },
      h('div', { class: 'toolbar' }, h('div', { class: 'gap' }, search, month), h('span', {}, t('Total : ', 'Total: '), totalBox)), host));
    draw();
  }

  async function payments() {
    const [list, venuesList] = await Promise.all([get('/api/platform/payments'), get('/api/platform/companies')]);
    const byId = new Map(venuesList.map((c) => [c.id, c]));
    const decide = async (p, decision) => {
      try { await post(`/api/platform/payments/${p.id}`, { decision }); toast(t('Enregistré', 'Saved')); load(); } catch (err) { toastError(err); }
    };
    const st = { reported: [t('À vérifier', 'To check'), 'warn'], confirmed: [t('Validé', 'Confirmed'), 'ok'], rejected: [t('Refusé', 'Rejected'), 'danger'] };
    clear(out).append(
      h('p', { class: 'muted small' }, t('Vérifiez que l’argent est bien arrivé (SMS MoMo, relevé bancaire, reçu) avant de valider. « Valider et activer » prolonge l’offre en une fois.',
        'Check the money arrived (MoMo SMS, bank statement, receipt) before confirming. “Confirm and activate” extends the plan in one go.')),
      list.length ? h('div', { class: 'card' }, table([
        { label: t('Date', 'Date'), render: (p) => fmtDateTime(p.createdAt) },
        { label: t('Établissement', 'Venue'), render: (p) => h('div', {}, h('b', {}, p.companyName), h('div', { class: 'small muted' }, p.reference)) },
        { label: t('Moyen', 'Method'), render: (p) => METHOD[p.method] || p.method },
        { label: t('Montant', 'Amount'), className: 'right', render: (p) => money(p.amount) },
        { label: t('Durée', 'Duration'), render: (p) => t(`${p.months} mois`, `${p.months} mo`) },
        { label: t('Transaction', 'Transaction'), render: (p) => p.transaction || '—' },
        { label: t('État', 'Status'), render: (p) => badge(...(st[p.status] || [p.status, ''])) },
        { label: '', className: 'right', render: (p) => (p.status === 'reported' ? h('div', { class: 'gap', style: { justifyContent: 'flex-end' } },
          byId.get(p.companyId) ? h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => editSubscription(byId.get(p.companyId), p) }, t('Valider et activer', 'Confirm and activate')) : null,
          h('button', { class: 'btn btn-sm', type: 'button', onclick: () => decide(p, 'rejected') }, t('Refuser', 'Reject'))) : (p.decidedBy ? h('span', { class: 'small muted' }, p.decidedBy) : null)) },
      ], list)) : empty(t('Aucun paiement signalé.', 'No reported payment.'), 'wallet'));
  }

  async function settings() {
    const s = await get('/api/platform/settings');
    const inp = (value, ph, extra = {}) => h('input', { value: value ?? '', placeholder: ph, ...extra });
    const chk = (v) => h('input', { type: 'checkbox', checked: !!v });
    const f = {
      currency: inp(s.currency, 'XAF', { maxlength: 3 }),
      essentiel: inp(s.prices.essentiel, t('Essentiel / mois', 'Essentiel / month'), { type: 'number', min: 0 }),
      pro: inp(s.prices.pro, t('Pro / mois', 'Pro / month'), { type: 'number', min: 0 }),
      premium: inp(s.prices.premium, t('Premium / mois', 'Premium / month'), { type: 'number', min: 0 }),
      mtnOn: chk(s.payment.mtn.enabled), mtnNum: inp(s.payment.mtn.number, t('Numéro MTN', 'MTN number')), mtnName: inp(s.payment.mtn.name, t('Nom du compte', 'Account name')),
      airOn: chk(s.payment.airtel.enabled), airNum: inp(s.payment.airtel.number, t('Numéro Airtel', 'Airtel number')), airName: inp(s.payment.airtel.name, t('Nom du compte', 'Account name')),
      bankOn: chk(s.payment.bank.enabled), bank: inp(s.payment.bank.bank, t('Banque', 'Bank')), holder: inp(s.payment.bank.holder, t('Titulaire', 'Holder')),
      account: inp(s.payment.bank.account, t('RIB / IBAN', 'Account / IBAN')), swift: inp(s.payment.bank.swift, 'SWIFT'),
      cashOn: chk(s.payment.cash.enabled), cash: h('textarea', { rows: 2 }, s.payment.cash.instructions || ''),
      phone: inp(s.contact.phone, t('Téléphone', 'Phone')), email: inp(s.contact.email, 'E-mail'),
      signup: h('select', {}, h('option', { value: 'request', selected: s.signup !== 'open' }, t('Sur demande', 'On request')), h('option', { value: 'open', selected: s.signup === 'open' }, t('Ouvertes', 'Open'))),
    };
    const [whatsapp, whatsapp2] = [s.contact.whatsapp, s.contact.whatsapp2].map((number) => {
      const field = phoneInput(number);
      if (!field.input.value) field.input.value = number; // written before country codes were asked
      return field;
    });
    const signupNote = h('p', { class: 'small muted', style: { margin: 0 } });
    const explain = () => {
      const lost = f.signup.value === 'request' && !whatsapp.value() && !whatsapp2.value();
      signupNote.className = lost ? 'alert' : 'small muted';
      signupNote.style.margin = 0;
      signupNote.textContent = lost ? t('Aucun numéro WhatsApp : les visiteurs ne peuvent pas vous écrire depuis le site. Ajoutez-le ci-dessous.', 'No WhatsApp number: visitors cannot write to you from the site. Add it below.')
        : f.signup.value === 'open' ? t('Tout le monde peut créer un compte sur le site.', 'Anyone can create an account on the site.')
          : t('Le site propose de vous écrire sur WhatsApp. Vous créez le compte avec « Nouveau client ».', 'The site offers to write to you on WhatsApp. You create the account with “New client”.');
    };
    f.signup.addEventListener('change', explain);
    for (const field of [whatsapp, whatsapp2]) field.input.addEventListener('input', explain);
    explain();
    const row = (title, on, ...fields) => h('div', { class: 'card stack' }, h('label', { class: 'check' }, on, h('b', {}, title)), h('div', { class: 'form-row' }, ...fields));
    const save = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
      try {
        await put('/api/platform/settings', {
          currency: f.currency.value,
          prices: { essentiel: f.essentiel.value, pro: f.pro.value, premium: f.premium.value },
          payment: {
            mtn: { enabled: f.mtnOn.checked, number: f.mtnNum.value, name: f.mtnName.value },
            airtel: { enabled: f.airOn.checked, number: f.airNum.value, name: f.airName.value },
            bank: { enabled: f.bankOn.checked, bank: f.bank.value, holder: f.holder.value, account: f.account.value, swift: f.swift.value },
            cash: { enabled: f.cashOn.checked, instructions: f.cash.value },
          },
          contact: { phone: f.phone.value, whatsapp: whatsapp.value(), whatsapp2: whatsapp2.value(), email: f.email.value },
          signup: f.signup.value,
        });
        toast(t('Réglages enregistrés', 'Settings saved'));
      } catch (err) { toastError(err); }
    } }, t('Enregistrer', 'Save'));
    clear(out).append(
      h('div', { class: 'card stack' }, h('b', {}, t('Inscriptions', 'Sign-ups')), f.signup, signupNote),
      h('div', { class: 'card stack' }, h('b', {}, t('Tarifs mensuels (vide = « tarif à venir »)', 'Monthly prices (empty = “price to come”)')), h('div', { class: 'form-row' }, h('label', {}, t('Devise', 'Currency'), f.currency), h('label', {}, 'Essentiel', f.essentiel), h('label', {}, 'Pro', f.pro), h('label', {}, 'Premium', f.premium))),
      row('MTN Mobile Money', f.mtnOn, f.mtnNum, f.mtnName),
      row('Airtel Money', f.airOn, f.airNum, f.airName),
      row(t('Virement bancaire', 'Bank transfer'), f.bankOn, f.bank, f.holder, f.account, f.swift),
      row(t('Espèces', 'Cash'), f.cashOn, f.cash),
      h('div', { class: 'card stack' }, h('b', {}, t('Contact affiché aux établissements', 'Contact shown to venues')), h('div', { class: 'form-row' }, f.phone, f.email),
        h('div', { class: 'field' }, h('span', { class: 'lbl' }, t('WhatsApp (affiché aussi sur le site)', 'WhatsApp (also shown on the site)')), whatsapp.node),
        h('div', { class: 'field' }, h('span', { class: 'lbl' }, t('Second WhatsApp (facultatif)', 'Second WhatsApp (optional)')), whatsapp2.node)),
      h('div', { class: 'card stack' }, h('b', {}, t('Paiement en ligne', 'Online payment')),
        h('p', { class: 'muted small' }, t('Pas encore branché. Emplacement prévu pour un agrégateur (SasPay ou autre) : il validera les paiements automatiquement, comme vous le faites ici à la main.',
          'Not connected yet. Slot ready for an aggregator (SasPay or another): it will confirm payments automatically, as you do here by hand.')),
        ...Object.entries(s.providers).map(([k, p]) => h('div', { class: 'gap' }, badge(p.active ? t('Actif', 'Active') : t('À brancher', 'To connect'), p.active ? 'ok' : 'grey'), h('span', {}, p.label)))),
      save);
  }

  await load();
}
