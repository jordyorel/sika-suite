// Pro screens: margins per dish, deliveries, customer list and SMS promotions.
import { get, post, patch, t, lbl, unitLabel, fmtMoney, fmtDate, fmtDateTime, fmtTime, elapsed, isoDay } from '../core.js';
import { h, icon, pageHead, kpi, kpiValue, dateRange, badge, empty, loading, toast, toastError, clear, table, download, csvEscape } from '../ui.js';
import { canUse } from './nav.js';
import { openPayment } from './hospitality.js';

const apiBase = (mod) => `/api/m/${mod.id}`;
const can = (ctx, p) => canUse(ctx.meta.user.perms, p);
const pct = (n) => (n == null ? '—' : `${Math.round(n)} %`);

export const GROWTH_PAGES = ['margins', 'deliveries', 'promos', 'forecast', 'review'];
export function growthPage(ctx) {
  return { margins, deliveries, promos, forecast, review }[ctx.page](ctx);
}

/** Date range picker with quick presets, shared by the analysis screens. */
export function periodPicker(onChange, { fromDays = -29 } = {}) {
  const from = h('input', { type: 'date', 'aria-label': t('Du', 'From'), value: isoDay(fromDays) });
  const to = h('input', { type: 'date', 'aria-label': t('Au', 'To'), value: isoDay(0) });
  const presets = [[t('7 jours', '7 days'), -6], [t('30 jours', '30 days'), -29], [t('90 jours', '90 days'), -89], [t('Ce mois', 'This month'), null]];
  const segs = presets.map(([label, a]) => {
    const el = h('button', { class: `seg${a === fromDays ? ' on' : ''}`, type: 'button', onclick: () => {
      from.value = a === null ? `${new Date().toISOString().slice(0, 7)}-01` : isoDay(a);
      to.value = isoDay(0);
      segs.forEach((x) => x.classList.toggle('on', x === el));
      onChange();
    } }, label);
    return el;
  });
  const node = h('div', { class: 'toolbar' },
    h('div', { class: 'segmented' }, ...segs),
    dateRange(from, to, () => { segs.forEach((x) => x.classList.remove('on')); onChange(); }));
  return { node, get from() { return from.value; }, get to() { return to.value; } };
}

/* ============================== Margins per dish ============================== */
/** One dish on three short lines: name and margin rate, price and cost, sold and margin earned. */
function marginList(products, tone) {
  return h('ul', { class: 'margin-list' }, ...products.map((p) => h('li', { class: 'margin-item' },
    h('div', { class: 'mi-top' }, h('span', { class: 'mi-name' }, p.name), badge(pct(p.marginPct), tone(p.marginPct))),
    h('div', { class: 'mi-sub' },
      h('span', {}, `${t('Prix', 'Price')} ${fmtMoney(p.price)}`),
      h('span', {}, `${t('Coût', 'Cost')} `, p.unitCost == null ? h('em', {}, t('à renseigner', 'missing')) : fmtMoney(p.unitCost))),
    h('div', { class: 'mi-foot' },
      h('span', {}, `${p.qty} ${t('vendu(s)', 'sold')}`),
      p.margin == null ? h('span', { class: 'muted' }, '—') : h('b', {}, `+ ${fmtMoney(p.margin)}`)))));
}

async function margins(ctx) {
  const { content, mod } = ctx;
  const out = h('div', { class: 'stack' }, loading());
  let current = null;
  const period = periodPicker(load);
  content.append(pageHead(t('Marges par plat', 'Margins per dish'),
    t('Ce que chaque plat vous rapporte une fois le coût des ingrédients retiré.', 'What each dish earns once ingredient cost is taken off.'),
    h('button', { class: 'btn', type: 'button', onclick: exportCsv }, icon('doc'), 'CSV')), period.node, out);

  async function load() {
    try {
      current = await get(`${apiBase(mod)}/margins?from=${period.from}&to=${period.to}`);
      const r = current;
      const tone = (p) => (p == null ? 'grey' : p < 30 ? 'danger' : p < 55 ? 'warn' : 'ok');
      // The gross margin leads, with its rate; sales and ingredient cost side by side under it.
      const hero = kpi({ label: t('Marge brute', 'Gross margin'), value: fmtMoney(r.totals.margin), iconName: 'wallet' });
      if (r.totals.marginPct != null) hero.append(h('div', { class: 'hero-trend' }, h('span', { class: 'chip-trend up' }, pct(r.totals.marginPct)), h('span', {}, t('de marge sur les ventes', 'margin on sales'))));
      clear(out).append(
        h('div', { class: 'kpis report-kpis report-kpis-2' },
          hero,
          kpi({ label: t('Ventes (plats chiffrés)', 'Sales (costed dishes)'), value: fmtMoney(r.totals.revenue), iconName: 'cash' }),
          kpi({ label: t('Coût des ingrédients', 'Ingredient cost'), value: fmtMoney(r.totals.cost), iconName: 'box' })),
        r.missingCost ? h('a', { class: 'notice notice-link', href: `#/app/${mod.id}/products` }, icon('bell'), h('span', {},
          h('b', {}, t(`${r.missingCost} produit(s) sans coût. `, `${r.missingCost} product(s) without cost. `)),
          t('Indiquez leur coût de revient dans Produits & prix pour voir leur marge.', 'Enter their cost in Products & prices to see their margin.')),
          h('span', { class: 'notice-go' }, '›')) : null,
        // Phone: one short block per dish. Computer: the full table.
        h('div', { class: 'card only-narrow' }, h('div', { class: 'card-head' }, h('h3', {}, t('Par plat', 'Per dish'))),
          r.products.length ? marginList(r.products, tone) : empty(t('Aucune vente sur la période.', 'No sales in this period.'), 'chart')),
        h('div', { class: 'card only-wide' }, table([
          { label: t('Produit', 'Product'), render: (p) => p.name },
          { label: t('Prix', 'Price'), className: 'right', render: (p) => fmtMoney(p.price) },
          { label: t('Coût / portion', 'Cost / serving'), className: 'right', render: (p) => (p.unitCost == null ? h('span', { class: 'muted' }, t('à renseigner', 'missing')) : fmtMoney(p.unitCost)) },
          { label: t('Marge / portion', 'Margin / serving'), className: 'right', render: (p) => (p.unitMargin == null ? '—' : fmtMoney(p.unitMargin)) },
          { label: t('Taux', 'Rate'), className: 'right', render: (p) => badge(pct(p.marginPct), tone(p.marginPct)) },
          { label: t('Vendus', 'Sold'), className: 'right', render: (p) => p.qty },
          { label: t('Marge totale', 'Total margin'), className: 'right', render: (p) => (p.margin == null ? '—' : h('b', {}, fmtMoney(p.margin))) },
        ], r.products)),
        h('p', { class: 'muted small' }, t('Coût d’une portion = coût unitaire de l’article de stock lié × quantité utilisée, sinon le coût saisi sur le produit. Les ventes gardent le coût du jour où elles ont eu lieu.',
          'Cost of a serving = unit cost of the linked stock item × quantity used, otherwise the cost typed on the product. Sales keep the cost of the day they happened.')));
    } catch (err) { toastError(err); }
  }

  function exportCsv() {
    if (!current) return;
    const head = [t('Produit', 'Product'), t('Prix', 'Price'), t('Coût', 'Cost'), t('Marge', 'Margin'), '%', t('Vendus', 'Sold'), t('Marge totale', 'Total margin')];
    const lines = [head.map(csvEscape).join(',')];
    current.products.forEach((p) => lines.push([p.name, p.price, p.unitCost ?? '', p.unitMargin ?? '', p.marginPct ?? '', p.qty, p.margin ?? ''].map(csvEscape).join(',')));
    download(`marges-${period.from}_${period.to}.csv`, new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
  }
  await load();
}

/* ============================== Deliveries ============================== */
const DELIVERY = {
  pending: { fr: 'À préparer', en: 'To prepare', tone: 'warn' },
  on_the_way: { fr: 'En route', en: 'On the way', tone: '' },
  delivered: { fr: 'Livrée', en: 'Delivered', tone: 'ok' },
};

async function deliveries(ctx) {
  const { content, mod, ctl } = ctx;
  const base = apiBase(mod);
  const canPay = can(ctx, `${mod.id}.cash`);
  const list = h('div', { class: 'stack' }, loading());
  content.append(pageHead(t('Livraisons', 'Deliveries'),
    t('Commandes à livrer : préparation, départ du livreur, remise au client et encaissement.', 'Orders to deliver: preparation, rider leaving, handover and payment.'),
    can(ctx, `${mod.id}.pos`) ? h('a', { class: 'btn btn-primary', href: `#/app/${mod.id}/pos?table=delivery` }, icon('plus'), t('Nouvelle livraison', 'New delivery')) : null),
  list);

  async function refresh() {
    try {
      const rows = await get(`${base}/deliveries`);
      const open = rows.filter((o) => o.status === 'open' || o.delivery?.status !== 'delivered');
      const done = rows.filter((o) => !open.includes(o));
      clear(list).append(
        open.length ? h('div', { class: 'delivery-grid' }, ...open.map(card)) : empty(t('Aucune livraison en cours.', 'No delivery in progress.'), 'truck'),
        done.length ? h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Livrées récemment', 'Recently delivered'))),
          table([
            { label: t('Commande', 'Order'), render: (o) => o.number },
            { label: t('Client', 'Customer'), render: (o) => o.delivery.name || '—' },
            { label: t('Livreur', 'Rider'), render: (o) => o.delivery.driver || '—' },
            { label: t('Livrée à', 'Delivered at'), render: (o) => fmtDateTime(o.delivery.deliveredAt) },
            { label: t('Total', 'Total'), className: 'right', render: (o) => fmtMoney(o.total) },
            { label: t('Paiement', 'Payment'), render: (o) => (o.status === 'paid' ? badge(t('Encaissée', 'Paid'), 'ok') : badge(t('À encaisser', 'To collect'), 'warn')) },
          ], done)) : null);
    } catch (err) { toastError(err); }
  }

  function card(o) {
    const d = o.delivery;
    const live = o.items.filter((i) => i.status !== 'cancelled');
    const ready = live.length && live.every((i) => i.status === 'ready' || i.status === 'served');
    const driver = h('input', { value: d.driver || '', placeholder: t('Nom du livreur', 'Rider name'), 'aria-label': t('Livreur', 'Rider') });
    const set = async (body) => {
      try { await patch(`${base}/orders/${o.id}/delivery`, body); await refresh(); } catch (err) { toastError(err); }
    };
    const due = Math.round((o.total - (o.paidAmount || 0)) * 100) / 100;
    return h('div', { class: 'card delivery-card' },
      h('div', { class: 'card-head' },
        h('div', {}, h('h3', {}, `${o.number} · ${d.name || t('Client', 'Customer')}`), h('span', { class: 'muted small' }, `${fmtTime(o.openedAt)} · ${elapsed(o.openedAt)}`)),
        badge(lbl(DELIVERY[d.status]), DELIVERY[d.status]?.tone || '')),
      h('div', { class: 'stack small' },
        h('div', { class: 'gap' }, icon('home'), h('span', {}, d.address)),
        h('div', { class: 'gap' }, icon('phone'), h('a', { href: `tel:${d.phone}` }, d.phone)),
        h('div', {}, live.map((i) => `${i.qty} × ${i.name}`).join(', ')),
        h('div', { class: 'gap', style: { justifyContent: 'space-between' } },
          h('span', { class: 'muted' }, d.fee ? t(`dont livraison ${fmtMoney(d.fee)}`, `incl. delivery ${fmtMoney(d.fee)}`) : t('Livraison offerte', 'Free delivery')),
          h('b', {}, fmtMoney(o.total))),
        o.status === 'paid' ? badge(t('Déjà encaissée', 'Already paid'), 'ok') : null,
        !ready && d.status === 'pending' ? h('span', { class: 'muted' }, t('En cuisine…', 'In the kitchen…')) : null),
      h('div', { class: 'gap mt' }, driver,
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => set({ driver: driver.value }) }, t('Enregistrer', 'Save'))),
      h('div', { class: 'gap mt' },
        d.status === 'pending' ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => set({ driver: driver.value, status: 'on_the_way' }) }, icon('truck'), t('Le livreur part', 'Rider leaves')) : null,
        d.status === 'on_the_way' ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => set({ status: 'delivered' }) }, icon('check'), t('Livrée', 'Delivered')) : null,
        canPay && o.status === 'open' && due > 0 ? h('button', { class: 'btn btn-soft', type: 'button', onclick: () => openPayment(ctx, o.id, { onDone: refresh }) }, icon('cash'), t('Encaisser', 'Take payment')) : null));
  }

  await refresh();
  ctl.every(refresh, 10000);
}

/* ============================== SMS promotions ============================== */
const TARGETS = {
  all: { fr: 'Tous les clients qui acceptent les SMS', en: 'Every customer who accepts SMS' },
  recent: { fr: 'Venus ces 30 derniers jours', en: 'Came in the last 30 days' },
  lapsed: { fr: 'Pas revenus depuis 30 jours', en: 'Not back for 30 days' },
  loyal: { fr: 'Habitués (3 visites ou plus)', en: 'Regulars (3 visits or more)' },
};

async function promos(ctx) {
  const { content, mod } = ctx;
  const base = apiBase(mod);
  const out = h('div', { class: 'stack' }, loading());
  content.append(pageHead(t('Promos SMS', 'SMS promotions'),
    t('Envoyez une offre aux clients qui ont accepté de recevoir vos SMS en scannant le QR.', 'Send an offer to customers who agreed to receive your SMS when scanning the QR.'),
    h('a', { class: 'btn', href: `#/app/${mod.id}/customers` }, icon('users'), t('Voir les clients', 'See customers'))), out);

  async function load() {
    try {
      const d = await get(`${base}/campaigns`);
      let target = 'all';
      const msg = h('textarea', { rows: 3, maxlength: 320, placeholder: t('Ex. : -20 % sur les grillades ce jeudi soir, montrez ce SMS au serveur.', 'E.g. 20% off grills this Thursday night, show this SMS to your waiter.') });
      const count = h('span', { class: 'muted small' });
      const recips = h('b');
      const updateCount = () => { count.textContent = `${msg.value.length}/320`; recips.textContent = String(d.targets[target] || 0); };
      msg.addEventListener('input', updateCount);
      const send = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
        send.disabled = true;
        try {
          await post(`${base}/campaigns`, { message: msg.value, target });
          toast(t('Campagne enregistrée. L’envoi partira quand le fournisseur SMS sera branché.', 'Campaign saved. It will go out once the SMS provider is connected.'));
          await load();
        } catch (err) { toastError(err); send.disabled = false; }
      } }, icon('mobile'), t('Préparer l’envoi', 'Prepare sending'));
      clear(out).append(
        h('div', { class: 'notice' }, icon('bell'), h('span', {}, t('L’envoi réel des SMS sera activé quand le fournisseur SMS sera branché. En attendant, vos campagnes sont préparées et gardées dans l’historique.',
          'Real SMS sending will be switched on once the SMS provider is connected. Until then, campaigns are prepared and kept in the history.'))),
        h('div', { class: 'kpis' },
          kpi({ label: t('Clients enregistrés', 'Saved customers'), value: d.customers, iconName: 'users' }),
          kpi({ label: t('Acceptent les SMS', 'Accept SMS'), value: d.targets.all, iconName: 'mobile' }),
          kpi({ label: t('Habitués', 'Regulars'), value: d.targets.loyal, iconName: 'star' })),
        h('div', { class: 'card stack' },
          h('h3', {}, t('Nouvelle promo', 'New promotion')),
          h('div', { class: 'chips wrap' }, ...Object.entries(TARGETS).map(([k, l]) => h('button', {
            class: `chip${k === target ? ' on' : ''}`, type: 'button',
            onclick: (e) => { target = k; e.target.parentNode.querySelectorAll('.chip').forEach((c) => c.classList.remove('on')); e.target.classList.add('on'); updateCount(); },
          }, `${lbl(l)} (${d.targets[k] || 0})`))),
          msg, h('div', { class: 'gap', style: { justifyContent: 'space-between' } }, count,
            h('span', { class: 'small' }, t('Destinataires : ', 'Recipients: '), recips)),
          h('p', { class: 'muted small' }, t('« STOP » et votre numéro sont ajoutés automatiquement pour que le client puisse se désinscrire.', '“STOP” and your number are added automatically so customers can opt out.')),
          send),
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Historique', 'History'))),
          d.history.length ? table([
            { label: t('Date', 'Date'), render: (c) => fmtDateTime(c.createdAt) },
            { label: t('Message', 'Message'), render: (c) => c.message },
            { label: t('Groupe', 'Group'), render: (c) => lbl(TARGETS[c.target]) },
            { label: t('Destinataires', 'Recipients'), className: 'right', render: (c) => c.recipients },
            { label: t('Statut', 'Status'), render: (c) => badge(c.status === 'sent' ? t('Envoyée', 'Sent') : t('En attente du fournisseur SMS', 'Waiting for SMS provider'), c.status === 'sent' ? 'ok' : 'warn') },
          ], d.history) : empty(t('Aucune campagne pour l’instant.', 'No campaign yet.'), 'mobile')));
      updateCount();
    } catch (err) { toastError(err); }
  }
  await load();
}

export { fmtDate };

/* ============================== Charts ============================== */
const SERIES_COLORS = ['var(--p-600, #7c3aed)', '#f59e0b', '#0ea5e9', '#16a34a', '#e11d48', '#64748b'];
/** Simple SVG line chart: series = [{ label, values: [n…] }], labels = x labels. */
export function lineChart(series, labels, { money = true } = {}) {
  // Drawn at the phone's own scale, so the axis text stays readable instead of shrinking.
  const narrow = window.innerWidth < 700;
  const W = narrow ? 340 : 640; const H = narrow ? 190 : 220; const P = { l: narrow ? 36 : 46, r: 8, t: 12, b: 24 };
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const n = Math.max(2, labels.length);
  const x = (i) => P.l + (i * (W - P.l - P.r)) / (n - 1);
  const y = (v) => H - P.b - (v / max) * (H - P.t - P.b);
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'line-chart', role: 'img' });
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4;
    svg.append(el('line', { x1: P.l, x2: W - P.r, y1: y(v), y2: y(v), stroke: '#e5e7eb' }));
    const tx = el('text', { x: P.l - 6, y: y(v) + 4, 'text-anchor': 'end' }); tx.textContent = compactNum(v); svg.append(tx);
  }
  const step = Math.ceil(labels.length / (narrow ? 6 : 10));
  labels.forEach((l, i) => { if (i % step) return; const tx = el('text', { x: x(i), y: H - 8, 'text-anchor': 'middle' }); tx.textContent = l; svg.append(tx); });
  series.forEach((s, si) => {
    const pts = s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ');
    svg.append(el('polyline', { points: pts, fill: 'none', stroke: s.color || SERIES_COLORS[si % SERIES_COLORS.length], 'stroke-width': 2.5, 'stroke-dasharray': s.dashed ? '6 5' : '', 'stroke-linejoin': 'round' }));
    s.values.forEach((v, i) => {
      const c = el('circle', { cx: x(i), cy: y(v), r: narrow && s.values.length > 14 ? 0 : 3, fill: s.color || SERIES_COLORS[si % SERIES_COLORS.length] });
      const title = el('title', {}); title.textContent = `${s.label} · ${labels[i]} : ${money ? fmtMoney(v) : v}`; c.append(title);
      svg.append(c);
    });
  });
  const legend = h('div', { class: 'legend' }, ...series.map((s, si) => h('span', {}, h('i', { style: { background: s.color || SERIES_COLORS[si % SERIES_COLORS.length] } }), s.label)));
  return h('div', {}, svg, legend);
}
const compactNum = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : `${Math.round(v)}`);
export const trend = (pctChange) => (pctChange == null ? h('span', { class: 'muted small' }, t('pas de comparaison', 'no comparison'))
  : h('span', { class: pctChange >= 0 ? 'trend-up' : 'trend-down' }, `${pctChange >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(pctChange))} %`));

/* ============================== Forecasts ============================== */
const WEEKDAY = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(t('fr-FR', 'en-GB'), { weekday: 'long', day: 'numeric', month: 'short' });

async function forecast(ctx) {
  const { content, mod } = ctx;
  const out = h('div', { class: 'stack' }, loading());
  content.append(pageHead(t('Prévisions', 'Forecasts'),
    t('Ce que les 7 prochains jours devraient donner, calculé sur votre propre historique de ventes.', 'What the next 7 days should bring, worked out from your own sales history.')), out);
  try {
    const f = await get(`${apiBase(mod)}/forecast?days=7`);
    const conf = { good: [t('Fiable', 'Reliable'), 'ok'], medium: [t('Moyenne', 'Medium'), 'warn'], low: [t('Faible : encore peu d’historique', 'Low: little history yet'), 'danger'] }[f.confidence];
    const busiest = f.days.reduce((a, b) => (b.revenue > a.revenue ? b : a), f.days[0]);
    clear(out).append(
      h('div', { class: 'kpis' },
        kpi({ label: t('Ventes attendues (7 j)', 'Expected sales (7 d)'), value: fmtMoney(f.totals.revenue), iconName: 'cash' }),
        kpi({ label: t('Commandes attendues', 'Expected orders'), value: f.totals.orders, iconName: 'receipt' }),
        kpi({ label: t('Jour le plus chargé', 'Busiest day'), value: busiest?.revenue ? WEEKDAY(busiest.date).split(' ')[0] : '—', iconName: 'calendar' }),
        kpi({ label: t('Historique utilisé', 'History used'), value: `${f.historyDays} ${t('jours', 'days')}`, iconName: 'clock' })),
      h('div', { class: 'gap' }, h('span', { class: 'muted small' }, t('Fiabilité :', 'Reliability:')), badge(conf[0], conf[1]),
        h('span', { class: 'muted small' }, t('Moyenne pondérée des mêmes jours de la semaine sur les 8 dernières semaines (les semaines récentes comptent plus).', 'Weighted average of the same weekdays over the last 8 weeks (recent weeks count more).'))),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Affluence et ventes jour par jour', 'Traffic and sales day by day'))),
        table([
          { label: t('Jour', 'Day'), render: (d) => WEEKDAY(d.date) },
          { label: t('Commandes', 'Orders'), className: 'right', render: (d) => Math.round(d.orders) },
          { label: t('Ventes', 'Sales'), className: 'right', render: (d) => fmtMoney(d.revenue) },
          { label: t('Heure de pointe', 'Peak hour'), className: 'right', render: (d) => (d.peakHour == null ? '—' : `${d.peakHour} h`) },
        ], f.days)),
      h('div', { class: 'grid-2' },
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Plats à prévoir (7 j)', 'Dishes to plan (7 d)'))),
          f.products.length ? table([
            { label: t('Produit', 'Product'), render: (p) => p.name },
            { label: t('Quantité attendue', 'Expected qty'), className: 'right', render: (p) => Math.ceil(p.qty) },
          ], f.products) : empty(t('Pas encore assez de ventes.', 'Not enough sales yet.'), 'tag')),
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Achats conseillés', 'Suggested purchases'))),
          f.purchases.length ? table([
            { label: t('Article', 'Item'), render: (p) => p.name },
            { label: t('En stock', 'In stock'), className: 'right nowrap', render: (p) => `${p.inStock} ${unitLabel(p.unit, p.inStock)}` },
            { label: t('À acheter', 'To buy'), className: 'right nowrap', render: (p) => (p.toBuy > 0 ? h('b', { title: `${t('Besoin', 'Need')} : ${p.need}` }, `${p.toBuy} ${unitLabel(p.unit, p.toBuy)}`) : badge(t('OK', 'OK'), 'ok')) },
          ], f.purchases) : empty(t('Liez vos produits au stock pour obtenir la liste d’achats.', 'Link products to stock to get the shopping list.'), 'box'))),
      h('p', { class: 'muted small' }, t('Ces prévisions sont statistiques. Un modèle d’IA pourra les affiner plus tard (météo, événements, jours fériés).', 'These forecasts are statistical. An AI model can refine them later (weather, events, holidays).')));
  } catch (err) { toastError(err); }
}

/* ============================== Monthly review ============================== */
const MONTH = (m) => new Date(`${m}-15T12:00:00`).toLocaleDateString(t('fr-FR', 'en-GB'), { month: 'long', year: 'numeric' });
const WD_NAME = (d) => new Date(Date.UTC(2024, 0, 7 + d, 12)).toLocaleDateString(t('fr-FR', 'en-GB'), { weekday: 'long' });

async function review(ctx) {
  const { content, mod } = ctx;
  const now = new Date();
  const months = [...Array(12)].map((_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  const pick = h('select', { 'aria-label': t('Mois', 'Month'), onchange: () => load() }, ...months.map((m, i) => h('option', { value: m, selected: i === 1 }, `${MONTH(m)}${i === 0 ? t(' (en cours)', ' (so far)') : ''}`)));
  const out = h('div', { class: 'stack' }, loading());
  content.append(pageHead(t('Bilan mensuel', 'Monthly review'),
    t('Le résumé du mois et des conseils concrets, prêts dès le 1er du mois suivant.', 'The month at a glance with concrete advice, ready on the 1st of the next month.'),
    pick, h('button', { class: 'btn', type: 'button', onclick: () => window.print() }, icon('print'), t('Imprimer', 'Print'))), out);

  async function load() {
    try {
      const r = await get(`${apiBase(mod)}/monthly-review?month=${pick.value}`);
      const lvl = { good: 'good', bad: 'bad', warn: 'warn', info: '' };
      clear(out).append(
        h('div', { class: 'kpis' },
          h('div', { class: 'kpi' }, h('div', { class: 'label' }, t('Chiffre d’affaires', 'Revenue')), kpiValue(fmtMoney(r.revenue)), trend(r.changes.revenue)),
          h('div', { class: 'kpi' }, h('div', { class: 'label' }, t('Commandes', 'Orders')), h('div', { class: 'value' }, String(r.orders)), trend(r.changes.orders)),
          h('div', { class: 'kpi' }, h('div', { class: 'label' }, t('Panier moyen', 'Average ticket')), kpiValue(fmtMoney(r.avgTicket)), trend(r.changes.avgTicket)),
          h('div', { class: 'kpi' }, h('div', { class: 'label' }, t('Marge brute', 'Gross margin')), h('div', { class: 'value' }, r.marginPct == null ? '—' : `${Math.round(r.marginPct)} %`), h('span', { class: 'muted small' }, t('sur les plats chiffrés', 'on costed dishes')))),
        h('p', { class: 'muted small' }, t(`Comparé à ${MONTH(r.previousMonth)} : ${fmtMoney(r.previous.revenue)}, ${r.previous.orders} commandes.`, `Compared with ${MONTH(r.previousMonth)}: ${fmtMoney(r.previous.revenue)}, ${r.previous.orders} orders.`)),
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Nos conseils pour le mois prochain', 'Our advice for next month'))),
          r.advice.length ? h('div', {}, ...r.advice.map((a) => h('div', { class: `advice ${lvl[a.level] || ''}` }, h('span', { class: 'dot' }), h('span', {}, t(a.fr, a.en)))))
            : empty(t('Rien à signaler.', 'Nothing to report.'), 'check')),
        h('div', { class: 'grid-2' },
          h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Ventes par jour', 'Sales by day'))),
            r.byDay.length ? lineChart([{ label: MONTH(r.month), values: r.byDay.map((d) => d.revenue) }], r.byDay.map((d) => d.date.slice(8))) : empty(t('Aucune vente ce mois-ci.', 'No sales this month.'), 'chart')),
          h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Moyenne par jour de la semaine', 'Average by weekday'))),
            table([
              { label: t('Jour', 'Day'), render: (w) => WD_NAME(w.day) },
              { label: t('Moyenne', 'Average'), className: 'right', render: (w) => fmtMoney(w.avg) },
            ], [1, 2, 3, 4, 5, 6, 0].map((d) => r.weekdays[d])))),
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Meilleures ventes', 'Best sellers'))),
          r.topProducts.length ? table([
            { label: t('Produit', 'Product'), render: (p) => p.name },
            { label: t('Quantité', 'Qty'), className: 'right', render: (p) => p.qty },
            { label: t('Ventes', 'Sales'), className: 'right', render: (p) => fmtMoney(p.revenue) },
          ], r.topProducts) : empty(t('Aucune vente.', 'No sales.'), 'tag')));
    } catch (err) { toastError(err); }
  }
  await load();
}
