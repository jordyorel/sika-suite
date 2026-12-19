// Pro screens: margins per dish, deliveries, customer list and SMS promotions.
import { get, post, patch, put, t, lbl, unitLabel, fmtMoney, fmtDate, fmtDateTime, fmtTime, elapsed, isoDay } from '../core.js';
import { h, icon, pageHead, kpi, kpiValue, dateRange, badge, empty, loading, toast, toastError, clear, table, download, csvEscape } from '../ui.js';
import { canUse } from './nav.js';
import { openPayment, openRefund, canRefund } from './hospitality.js';
import { venuePicker, routeButton, fmtKm, ROAD_FACTOR } from '../map.js';

const apiBase = (mod) => `/api/m/${mod.id}`;
const can = (ctx, p) => canUse(ctx.meta.user.perms, p);
const pct = (n) => (n == null ? '—' : `${Math.round(n)} %`);

export const GROWTH_PAGES = ['margins', 'deliveries', 'promos', 'forecast', 'review', 'online'];
export function growthPage(ctx) {
  return { margins, deliveries, promos, forecast, review, online: onlinePage }[ctx.page](ctx);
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
      h('span', {}, `${p.qty} ${t(p.qty > 1 ? 'vendus' : 'vendu', 'sold')}`),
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
          h('b', {}, t(`${r.missingCost} produit${r.missingCost > 1 ? 's' : ''} sans coût. `, `${r.missingCost} product${r.missingCost > 1 ? 's' : ''} without cost. `)),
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
  cancelled: { fr: 'Annulée et remboursée', en: 'Cancelled and refunded', tone: 'danger' },
};

async function deliveries(ctx) {
  const { content, mod, ctl } = ctx;
  const base = apiBase(mod);
  const canPay = can(ctx, `${mod.id}.cash`);
  // A rider (role "Livreur") only gets their runs, with big buttons for the road.
  const rider = can(ctx, `${mod.id}.deliver`) && !can(ctx, [`${mod.id}.pos`, `${mod.id}.serve`, `${mod.id}.cash`]);
  const list = h('div', { class: 'stack' }, loading());
  content.append(pageHead(rider ? t('Mes courses', 'My runs') : t('Livraisons', 'Deliveries'),
    rider ? t('Prenez une course libre, partez quand la commande est prête, puis confirmez la remise au client.', 'Take a free run, leave when the order is ready, then confirm the handover.')
      : t('Commandes à livrer : préparation, départ du livreur, remise au client et encaissement.', 'Orders to deliver: preparation, rider leaving, handover and payment.'),
    !rider && can(ctx, `${mod.id}.pos`) ? h('a', { class: 'btn btn-primary', href: `#/app/${mod.id}/pos?table=delivery` }, icon('plus'), t('Nouvelle livraison', 'New delivery')) : null),
  list);
  let riders = [];
  if (!rider) { try { riders = await get(`${base}/riders`); } catch { riders = []; } }
  const me = ctx.meta?.user?.id;
  const duty = rider ? dutyPanel(base, ctx.ctl) : null;
  if (duty) list.before(duty.el);

  // While a rider is being picked or a name typed, the list is not drawn again under the finger.
  let picking = 0;
  const busy = () => list.contains(document.activeElement) && document.activeElement.matches('select, input') && Date.now() - picking < 60e3;
  async function refresh() {
    try {
      const rows = await get(`${base}/deliveries`);
      if (busy()) return;
      const open = rows.filter((o) => o.status !== 'cancelled' && !['delivered', 'cancelled'].includes(o.delivery?.status));
      const done = rows.filter((o) => !open.includes(o));
      clear(list).append(
        open.length ? h('div', { class: 'delivery-grid' }, ...open.map(card)) : empty(rider ? t('Aucune course pour le moment.', 'No run for now.') : t('Aucune livraison en cours.', 'No delivery in progress.'), 'scooter'),
        done.length ? h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Livrées récemment', 'Recently delivered'))),
          table([
            { label: t('Commande', 'Order'), render: (o) => o.number },
            { label: t('Client', 'Customer'), render: (o) => o.delivery.name || '—' },
            { label: t('Livreur', 'Rider'), render: (o) => o.delivery.driver || '—' },
            { label: t('Livrée à', 'Delivered at'), render: (o) => (o.delivery.deliveredAt ? fmtDateTime(o.delivery.deliveredAt) : '—') },
            { label: t('Total', 'Total'), className: 'right', render: (o) => fmtMoney(o.total) },
            { label: t('Paiement', 'Payment'), render: (o) => (o.status === 'cancelled' ? badge(t('Annulée', 'Cancelled'), '') : o.status === 'paid' ? badge(t('Encaissée', 'Paid'), 'ok') : badge(t('À encaisser', 'To collect'), 'warn')) },
          ], done)) : null);
    } catch (err) { toastError(err); }
  }

  function card(o) {
    const d = o.delivery;
    const live = o.items.filter((i) => i.status !== 'cancelled');
    const ready = live.length && live.every((i) => i.status === 'ready' || i.status === 'served');
    const set = async (body) => {
      picking = 0;
      try { await patch(`${base}/orders/${o.id}/delivery`, body); } catch (err) { toastError(err); }
      await refresh();
    };
    const due = Math.round((o.total - (o.paidAmount || 0)) * 100) / 100;
    // Directions on the customer's pin when they placed one, else on the address typed.
    const place = d.label || d.address;
    // Orders made before the landmark was kept apart: what was typed beside the pin.
    const landmark = d.landmark ?? (d.label && d.address !== d.label ? d.address : '');
    // Directions only on the customer's pin: a typed address is rarely known to map apps.
    const route = routeButton(d.location);
    // Ordered on site: the guest pays at the till, then it is cooked.
    const tillFirst = o.awaitingPayment && (o.batches || []).some((b) => b.payment === 'counter');
    const state = o.awaitingPayment ? badge(tillFirst ? t('À payer à la caisse', 'To pay at the till') : t('Paiement à vérifier', 'Payment to check'), 'warn')
      : d.status === 'pending' ? badge(ready ? t('Prête à partir', 'Ready to go') : t('En cuisine', 'In the kitchen'), ready ? 'ok' : 'warn')
        : badge(lbl(DELIVERY[d.status]), DELIVERY[d.status]?.tone || '');

    // Who delivers: the venue's riders, or a name typed in.
    let assign = null;
    if (!rider) {
      if (riders.length) {
        const sel = h('select', { 'aria-label': t('Livreur', 'Rider'), onfocus: () => { picking = Date.now(); }, onchange: () => set({ driverId: sel.value }) },
          h('option', { value: '' }, t('— Choisir un livreur —', '— Pick a rider —')),
          ...riders.map((r) => h('option', { value: r.id, selected: r.id === d.driverId }, r.name)));
        assign = h('label', { class: `rider-pick${d.driverId ? ' on' : ''}` }, icon('scooter'), sel);
      } else {
        const driver = h('input', { value: d.driver || '', placeholder: t('Nom du livreur', 'Rider name'), 'aria-label': t('Livreur', 'Rider'), onfocus: () => { picking = Date.now(); } });
        assign = h('div', { class: 'gap mt' }, driver, h('button', { class: 'btn btn-sm', type: 'button', onclick: () => set({ driver: driver.value }) }, t('Enregistrer', 'Save')));
      }
    }
    const actions = [];
    // Offered to the nearest rider for a minute: that rider sees it first (with a countdown).
    const offerLeft = d.offer && !d.driverId ? Math.max(0, Math.round((Date.parse(d.offer.until) - Date.now()) / 1000)) : 0;
    const offeredToMe = rider && offerLeft > 0 && d.offer.riderId === me;
    if (!o.awaitingPayment) {
      if (rider && !d.driverId) {
        actions.push(h('button', { class: 'btn btn-primary btn-lg', type: 'button', onclick: () => set({ take: true }) }, icon('scooter'), t('Prendre la course', 'Take this run')));
        if (offeredToMe) actions.push(h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => set({ decline: true }) }, t('Pas dispo', 'Not available')));
      }
      else if (d.status === 'pending') actions.push(h('button', { class: 'btn btn-primary', type: 'button', disabled: rider ? !ready : !(d.driverId || d.driver), onclick: () => set({ status: 'on_the_way' }) }, icon('scooter'), rider ? t('Je pars', 'I’m leaving') : d.driverId || d.driver ? t('Le livreur part', 'Rider leaves') : t('Choisissez d’abord un livreur', 'Pick a rider first')));
      else if (d.status === 'on_the_way') actions.push(h('button', { class: 'btn btn-primary', type: 'button', onclick: () => set({ status: 'delivered' }) }, icon('check'), t('Livrée', 'Delivered')));
    }
    if (canPay && canRefund(o)) actions.push(h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => openRefund(ctx, o, { onDone: refresh }) }, t('Annuler et rembourser', 'Cancel and refund')));
    if (canPay && o.status === 'open' && due > 0 && (!o.awaitingPayment || tillFirst)) actions.push(h('button', { class: 'btn btn-soft', type: 'button', onclick: () => openPayment(ctx, o.id, { onDone: refresh }) }, icon('cash'), t('Encaisser', 'Take payment')));
    const offerNote = offeredToMe
      ? h('div', { class: 'run-offer' }, icon('bell'), h('span', {}, h('b', {}, t('Course proposée à vous', 'Run offered to you')), ` · ${d.offer.km != null ? `~${fmtKm(d.offer.km)} · ` : ''}${t(`encore ${offerLeft} s`, `${offerLeft} s left`)}`))
      : !rider && offerLeft > 0 ? h('div', { class: 'run-offer soft' }, icon('scooter'), h('span', {}, t(`Proposée à ${d.offer.name} (le plus proche) · encore ${offerLeft} s`, `Offered to ${d.offer.name} (nearest) · ${offerLeft} s left`)))
        : null;
    return h('div', { class: `card delivery-card${offeredToMe ? ' offered' : ''}` },
      offerNote,
      h('div', { class: 'card-head' },
        h('div', {}, h('h3', {}, `${o.number} · ${d.name || t('Client', 'Customer')}`), h('span', { class: 'muted small' }, `${fmtTime(o.openedAt)} · ${elapsed(o.openedAt)}${o.source === 'online' ? ` · ${t('en ligne', 'online')}` : ''}`)),
        state),
      h('div', { class: 'stack small' },
        h('div', { class: 'gap' }, icon('home'), h('span', {}, h('b', {}, place), d.distanceKm ? ` · ~${fmtKm(d.distanceKm)}` : '', landmark ? h('small', { class: 'muted', style: { display: 'block' } }, `${t('Repère', 'Landmark')} : ${landmark}`) : null,
          d.zone && d.zone !== place ? h('small', { class: 'muted', style: { display: 'block' } }, `${t('Zone de livraison (prix)', 'Delivery area (price)')} : ${d.zone}`) : null)),
        d.location ? h('div', { class: 'gap muted' }, icon('pin'), t('Point placé par le client sur la carte', 'Pin placed by the customer on the map')) : null,
        h('div', { class: 'delivery-route' },
          d.phone ? h('a', { class: 'btn btn-sm', href: `tel:${d.phone.replace(/\s+/g, '')}` }, icon('phone'), t(`Appeler ${d.phone}`, `Call ${d.phone}`)) : null,
          route),
        route ? null : h('div', { class: 'gap muted', style: { flexWrap: 'nowrap', alignItems: 'flex-start' } }, icon('pin'), t('Pas de point sur la carte : appelez le client pour qu’il vous guide.', 'No pin on the map: call the customer to guide you.')),
        h('div', {}, live.map((i) => `${i.qty} × ${i.name}`).join(', ')),
        h('div', { class: 'gap', style: { justifyContent: 'space-between' } },
          h('span', { class: 'muted' }, d.fee ? t(`dont livraison ${fmtMoney(d.fee)}`, `incl. delivery ${fmtMoney(d.fee)}`) : t('Livraison offerte', 'Free delivery')),
          h('b', {}, fmtMoney(o.total))),
        o.awaitingPayment ? h('span', { class: 'muted' }, tillFirst ? t('Le client est sur place : il paie à la caisse, puis la cuisine commence.', 'The guest is at the venue: they pay at the till, then the kitchen starts.') : t('Mobile Money envoyé par le client : à confirmer dans Caisse avant de lancer la cuisine.', 'Mobile money sent by the customer: confirm it in Cashier before cooking.'))
          : due <= 0 ? badge(t('Déjà payée', 'Already paid'), 'ok') : badge(t(`À encaisser à la livraison : ${fmtMoney(due)}`, `To collect on delivery: ${fmtMoney(due)}`), 'warn'),
        d.driver && !rider ? h('span', { class: 'muted' }, `${t('Livreur', 'Rider')} : ${d.driver}`, d.riderAt && d.status === 'on_the_way' ? ` · ${t('position partagée', 'sharing position')}` : '') : null),
      assign,
      actions.length ? h('div', { class: 'gap mt' }, ...actions) : null);
  }

  await refresh();
  ctl.every(refresh, rider ? 5000 : 10000);
}

/**
 * "On duty" switch of the rider screen. With the rider's consent, the phone sends where it is
 * every 10 s while the screen is open: the venue offers ready runs to the nearest rider first, and
 * the guest of a run on the way sees the rider coming. Off duty (or screen left), nothing is sent.
 */
const DUTY_KEY = 'sika-rider-duty';
function dutyPanel(base, ctl) {
  let on = localStorage.getItem(DUTY_KEY) === '1';
  let watch = null;
  let last = null;
  let timer = null;
  const status = h('small', { class: 'muted' });
  const toggle = h('input', { type: 'checkbox', role: 'switch', 'aria-label': t('En service', 'On duty') });
  const el = h('div', { class: 'card duty-card' },
    h('label', { class: 'duty-row' }, h('span', {}, h('b', {}, t('En service', 'On duty')), status), toggle),
    h('p', { class: 'muted small' }, t('En service, votre position est envoyée au restaurant toutes les 10 secondes tant que cet écran est ouvert : il vous propose d’abord les courses proches, et le client voit votre arrivée pendant sa course. Hors service, rien n’est envoyé.',
      'On duty, your position goes to the venue every 10 seconds while this screen is open: nearby runs are offered to you first, and the guest sees you coming during their run. Off duty, nothing is sent.')));
  const show = (text, tone = '') => { status.textContent = text; status.className = `muted${tone ? ` ${tone}` : ''}`; };
  async function send() {
    if (!on || !last) return;
    try { await post(`${base}/rider/position`, { lat: last.lat, lng: last.lng }); show(t('Position partagée', 'Position shared'), 'ok-text'); } catch { show(t('Envoi impossible, nouvel essai…', 'Could not send, retrying…'), 'warn-text'); }
  }
  function start() {
    if (!window.isSecureContext || !navigator.geolocation) {
      show(t('La position demande le lien sécurisé (https).', 'Location needs the secure link (https).'), 'warn-text');
      return;
    }
    show(t('Recherche de votre position…', 'Finding your position…'));
    watch = navigator.geolocation.watchPosition((p) => {
      const first = !last;
      last = { lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6 };
      if (first) send();
    }, (err) => show(err.code === 1 ? t('Position refusée : autorisez la localisation pour ce site.', 'Location refused: allow location for this site.') : t('Position introuvable (GPS ?)', 'Position not found (GPS?)'), 'warn-text'),
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    timer = setInterval(send, 10000);
  }
  function stop(tell) {
    if (watch != null) navigator.geolocation.clearWatch(watch);
    clearInterval(timer);
    watch = null; timer = null; last = null;
    if (tell) post(`${base}/rider/position`, { onDuty: false }).catch(() => {});
    show(t('Hors service', 'Off duty'));
  }
  toggle.checked = on;
  toggle.addEventListener('change', () => {
    on = toggle.checked;
    localStorage.setItem(DUTY_KEY, on ? '1' : '0');
    if (on) start(); else stop(true);
  });
  if (on) start(); else show(t('Hors service', 'Off duty'));
  // Leaving the screen stops the sharing (it starts again when the rider comes back, if on duty).
  ctl.onLeave(() => { if (on) stop(false); });
  return { el };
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

/* ============================== Online ordering (public page, takeaway, delivery) ============================== */
const WEEK = [['Lundi', 'Monday'], ['Mardi', 'Tuesday'], ['Mercredi', 'Wednesday'], ['Jeudi', 'Thursday'], ['Vendredi', 'Friday'], ['Samedi', 'Saturday'], ['Dimanche', 'Sunday']];

async function onlinePage(ctx) {
  const { content, meta, refreshMeta } = ctx;
  const perms = meta.user.perms;
  const canEdit = perms.includes('*') || perms.includes('core.settings');
  const company = meta.company;
  const o = structuredClone(company.online || {});
  o.zones = o.zones || [];
  o.tiers = o.tiers || [];
  // Venues that already priced by areas keep it; the others start with the distance, simpler for them.
  if (o.pricing !== 'zones' && o.pricing !== 'distance') o.pricing = o.zones.length ? 'zones' : 'distance';
  const momoOn = Object.values(company.mobileMoney || {}).some((m) => m.enabled);
  const deliveryPlan = (company.subscription?.features || []).includes('delivery');
  const origin = location.origin;
  const out = h('div', { class: 'stack' });
  content.append(pageHead(t('Commande en ligne', 'Online ordering'),
    t('Votre page à une adresse fixe, à partager sur WhatsApp, Facebook ou Instagram : vos clients commandent à emporter ou en livraison, et paient directement sur votre compte Mobile Money.',
      'Your page at a fixed address, to share on WhatsApp, Facebook or Instagram: customers order takeaway or delivery and pay straight into your mobile money account.')), out);

  const toggle = (key, label, hint) => {
    const input = h('input', { type: 'checkbox', checked: !!o[key], disabled: !canEdit, onchange: () => { o[key] = input.checked; draw(); } });
    return h('label', { class: 'switch-row' }, input, h('span', {}, h('b', {}, label), hint ? h('small', { class: 'muted' }, hint) : null));
  };
  const num = (key, label, attrs = {}) => {
    const input = h('input', { type: 'number', min: 0, value: o[key] ?? '', disabled: !canEdit, ...attrs, oninput: () => { o[key] = Number(input.value || 0); } });
    return h('label', { class: 'field' }, h('span', { class: 'lbl' }, label), input);
  };

  // Delivery by distance: where the venue is, then a fee per distance step ("up to 3 km: 1 000 F").
  const DEFAULT_TIERS = [{ km: 3, fee: 1000, minutes: 15 }, { km: 6, fee: 1500, minutes: 25 }, { km: 10, fee: 2500, minutes: 40 }];
  const sortedTiers = () => o.tiers.filter((x) => Number(x.km) > 0).map((x) => ({ ...x, km: Number(x.km) })).sort((a, b) => a.km - b.km);
  // Where the venue is: one map for the page, kept across redraws. Needed for directions
  // (takeaway, dine-in, riders) whatever the delivery settings, and for the price by distance.
  const ringsNow = () => (o.delivery && o.pricing === 'distance' ? sortedTiers() : []);
  const picker = venuePicker({ point: o.origin || null, editable: canEdit, rings: ringsNow(), onPick: (p) => { o.origin = p; draw(); } });
  const venueMap = picker.map;

  function pricingChoice() {
    const choice = (key, label, hint) => h('label', { class: o.pricing === key ? 'on' : '' },
      h('input', { type: 'radio', name: 'pricing', value: key, checked: o.pricing === key, disabled: !canEdit, onchange: () => {
        o.pricing = key;
        if (key === 'distance' && !o.tiers.length) o.tiers = structuredClone(DEFAULT_TIERS);
        draw();
      } }),
      h('span', {}, h('b', {}, label), h('small', { class: 'muted' }, hint)));
    return h('div', { class: 'pricing-choice', role: 'radiogroup', 'aria-label': t('Calcul des frais de livraison', 'Delivery fee') },
      choice('distance', t('Selon la distance (recommandé)', 'By distance (recommended)'), t('Le client place son adresse sur la carte : les frais se calculent tout seuls.', 'The customer pins their address on the map: the fee is worked out by itself.')),
      choice('zones', t('Par quartiers', 'By areas'), t('Vous nommez vos quartiers avec leur prix ; le client choisit le sien.', 'You name your areas and their price; the customer picks theirs.')));
  }

  function distanceBlock() {
    const tiers = h('div', { class: 'stack' }, ...o.tiers.map((x, i) => h('div', { class: 'tier-row' },
      h('span', { class: 'muted small' }, t('Jusqu’à', 'Up to')),
      h('input', { type: 'number', min: 0.5, max: 50, step: 0.5, value: x.km, 'aria-label': t('Distance maximale (km)', 'Maximum distance (km)'), disabled: !canEdit,
        oninput: (e) => { x.km = Number(e.target.value || 0); venueMap.setRings(o.origin || null, sortedTiers()); } }),
      h('span', { class: 'muted small tier-unit' }, 'km'),
      h('input', { type: 'number', min: 0, step: 100, value: x.fee, 'aria-label': t('Frais', 'Fee'), disabled: !canEdit, oninput: (e) => { x.fee = Number(e.target.value || 0); } }),
      h('input', { type: 'number', min: 0, max: 300, value: x.minutes, 'aria-label': t('Minutes de trajet', 'Travel minutes'), disabled: !canEdit, oninput: (e) => { x.minutes = Number(e.target.value || 0); } }),
      canEdit ? h('button', { class: 'btn btn-sm btn-ghost', type: 'button', 'aria-label': t('Supprimer', 'Delete'), onclick: () => { o.tiers.splice(i, 1); venueMap.setRings(o.origin || null, sortedTiers()); draw(); } }, icon('trash')) : null)));
    const last = sortedTiers().at(-1);
    return [
      o.origin ? null : h('div', { class: 'notice mt' }, icon('pin'), h('span', {}, t('Placez d’abord votre établissement sur la carte (plus haut) : les distances partent de ce point.', 'First place your venue on the map (above): distances start from that point.'))),
      h('h4', { class: 'mt' }, t('Prix selon la distance', 'Price by distance')),
      h('div', { class: 'tier-row muted small' }, h('span', { style: { visibility: 'hidden' } }, t('Jusqu’à', 'Up to')), h('span', {}, t('Distance (km)', 'Distance (km)')), h('span', { class: 'tier-unit' }), h('span', {}, t('Frais', 'Fee')), h('span', {}, t('Trajet (min)', 'Travel (min)')), h('span')),
      tiers,
      canEdit && o.tiers.length < 8 ? h('button', { class: 'btn btn-sm mt', type: 'button', onclick: () => {
        const prev = sortedTiers().at(-1) || { km: 0, fee: 500, minutes: 5 };
        o.tiers.push({ km: Math.min(50, prev.km + 3), fee: prev.fee + 500, minutes: prev.minutes + 10 });
        venueMap.setRings(o.origin || null, sortedTiers());
        draw();
      } }, icon('plus'), t('Ajouter un palier', 'Add a step')) : null,
      h('p', { class: 'muted small' }, last
        ? t(`Au-delà de ${fmtKm(last.km)}, la livraison n’est pas proposée. Distance estimée par la route (environ ${String(ROAD_FACTOR).replace('.', ',')} fois la ligne droite).`,
          `Beyond ${fmtKm(last.km)}, delivery is not offered. Distance estimated by road (about ${ROAD_FACTOR} times the straight line).`)
        : t('Ajoutez au moins un palier.', 'Add at least one step.')),
    ];
  }

  /** Where the venue is (also in "Mon établissement"): saved with the button at the bottom. */
  function venueCard() {
    return h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', {}, t('Position de votre établissement', 'Where your venue is')),
        o.origin ? badge(t('Placé sur la carte', 'On the map'), 'ok') : badge(t('À placer', 'To place'), 'warn')),
      o.origin ? h('p', { class: 'muted small' }, t('Le bouton « Itinéraire » de vos clients et de vos livreurs mène à ce point exact.', 'The “Directions” button of your customers and riders leads to this exact point.'))
        : h('div', { class: 'notice' }, icon('pin'), h('span', {}, t('Placez votre établissement sur la carte pour que les clients et livreurs vous trouvent.', 'Place your venue on the map so customers and riders can find you.'))),
      picker.el);
  }

  /** What still keeps delivery off the public page, in words. */
  function missing() {
    if (o.pricing === 'distance') {
      if (!o.origin) return t('Placez votre établissement sur la carte puis enregistrez : sans cela, votre page affiche encore que vous ne livrez pas.', 'Place your venue on the map, then save: until then your page still says you do not deliver.');
      if (!sortedTiers().length) return t('Ajoutez au moins un palier de prix puis enregistrez.', 'Add at least one price step, then save.');
      return '';
    }
    return o.zones.length ? '' : t('Ajoutez au moins une zone puis enregistrez : sans zone, votre page affiche encore que vous ne livrez pas.', 'Add at least one area, then save: without an area your page still says you do not deliver.');
  }

  function draw() {
    const link = o.slug ? `${origin}/r/${o.slug}` : '';
    const slug = h('input', { value: o.slug || '', placeholder: 'le-mbongui', disabled: !canEdit, oninput: () => { o.slug = slug.value; } });
    const zones = h('div', { class: 'stack' }, ...o.zones.map((z, i) => h('div', { class: 'gap zone-row' },
      h('input', { value: z.name, placeholder: t('Quartier ou zone', 'Area'), disabled: !canEdit, oninput: (e) => { z.name = e.target.value; } }),
      h('input', { type: 'number', min: 0, value: z.fee, style: { maxWidth: '120px' }, 'aria-label': t('Frais', 'Fee'), disabled: !canEdit, oninput: (e) => { z.fee = Number(e.target.value || 0); } }),
      h('input', { type: 'number', min: 0, value: z.minutes, style: { maxWidth: '100px' }, 'aria-label': t('Minutes de trajet', 'Travel minutes'), disabled: !canEdit, oninput: (e) => { z.minutes = Number(e.target.value || 0); } }),
      canEdit ? h('button', { class: 'btn btn-sm btn-ghost', type: 'button', 'aria-label': t('Supprimer', 'Delete'), onclick: () => { o.zones.splice(i, 1); draw(); } }, icon('trash')) : null)));
    const sched = (o.schedule || Array.from({ length: 7 }, () => ({ closed: false, open: '11:00', close: '23:00' })));
    o.schedule = sched;
    const hours = h('div', { class: 'stack' }, ...sched.map((d, i) => h('div', { class: 'hours-row' },
      h('b', {}, t(...WEEK[i])),
      h('label', { class: 'gap small' }, h('input', { type: 'checkbox', checked: d.closed, disabled: !canEdit, onchange: (e) => { d.closed = e.target.checked; draw(); } }), t('Fermé', 'Closed')),
      d.closed ? null : [
        h('input', { type: 'time', value: d.open, 'aria-label': `${t(...WEEK[i])} · ${t('ouverture', 'opening')}`, disabled: !canEdit, oninput: (e) => { d.open = e.target.value; } }),
        h('span', { class: 'muted' }, '→'),
        h('input', { type: 'time', value: d.close, 'aria-label': `${t(...WEEK[i])} · ${t('fermeture', 'closing')}`, disabled: !canEdit, oninput: (e) => { d.close = e.target.value; } })])));
    const save = h('button', { class: 'btn btn-primary', type: 'button', disabled: !canEdit, onclick: async () => {
      save.disabled = true;
      try {
        const c = await put('/api/company', { online: { ...o, slug: (o.slug || '').trim() } });
        Object.assign(o, c.online);
        await refreshMeta?.();
        toast(t('Commande en ligne enregistrée', 'Online ordering saved'));
        draw();
      } catch (err) { toastError(err); } finally { save.disabled = false; }
    } }, t('Enregistrer', 'Save'));

    venueMap.setRings(o.origin || null, ringsNow());
    clear(out).append(
      h('div', { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', {}, t('Votre page en ligne', 'Your online page')), o.enabled ? badge(t('Ouverte', 'Live'), 'ok') : badge(t('Fermée', 'Off'), '')),
        toggle('enabled', t('Ouvrir la commande en ligne', 'Turn online ordering on'), t('Sans cela, la page n’est pas accessible.', 'Without it, the page cannot be reached.')),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Adresse de la page', 'Page address')), h('div', { class: 'slug-row' }, h('span', { class: 'muted' }, `${origin}/r/`), slug)),
        link && o.enabled ? h('div', { class: 'gap mt' },
          h('a', { class: 'btn btn-soft', href: link, target: '_blank', rel: 'noopener' }, icon('eye'), t('Voir ma page', 'See my page')),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(link); toast(t('Lien copié', 'Link copied')); } catch { toast(link); } } }, t('Copier le lien', 'Copy link')),
          h('a', { class: 'btn btn-ghost', href: `https://wa.me/?text=${encodeURIComponent(t(`Commandez chez ${company.name} : ${link}`, `Order from ${company.name}: ${link}`))}`, target: '_blank', rel: 'noopener' }, t('Partager sur WhatsApp', 'Share on WhatsApp'))) : null),
      venueCard(),
      h('div', { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', {}, t('À emporter', 'Takeaway'))),
        toggle('takeaway', t('Proposer la vente à emporter', 'Offer takeaway')),
        toggle('payOnPickup', t('Accepter le paiement au retrait', 'Accept payment on pickup'), t('Sinon, le client paie d’avance par Mobile Money.', 'Otherwise the customer pays in advance by mobile money.')),
        h('div', { class: 'grid-2' }, num('prepMinutes', t('Temps de préparation (minutes)', 'Preparation time (minutes)'), { min: 5, max: 240 }), num('minOrder', t('Minimum de commande (0 = aucun)', 'Minimum order (0 = none)')))),
      h('div', { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', {}, t('Livraison par vos livreurs', 'Delivery by your riders'))),
        !deliveryPlan ? h('p', { class: 'muted' }, t('La livraison fait partie de l’offre Pro.', 'Delivery is part of the Pro plan.')) : null,
        !momoOn ? h('p', { class: 'muted' }, t('La livraison se paie d’avance : activez MTN ou Airtel Money dans « Mon établissement ».', 'Delivery is paid in advance: turn on MTN or Airtel Money in “My venue”.')) : null,
        toggle('delivery', t('Proposer la livraison à domicile', 'Offer home delivery'), t('Payée d’avance par Mobile Money. Ajoutez vos livreurs dans l’équipe avec le rôle « Livreur ».', 'Paid in advance by mobile money. Add your riders to the team with the “Rider” role.')),
        o.delivery ? [
          pricingChoice(),
          o.pricing === 'distance' ? distanceBlock() : [
            h('div', { class: 'gap muted small' }, h('span', { style: { flex: 1 } }, t('Zone', 'Area')), h('span', { style: { width: '120px' } }, t('Frais', 'Fee')), h('span', { style: { width: '140px' } }, t('Trajet (min)', 'Travel (min)'))),
            zones,
            canEdit ? h('button', { class: 'btn btn-sm mt', type: 'button', onclick: () => { o.zones.push({ name: '', fee: 1000, minutes: 20 }); draw(); } }, icon('plus'), t('Ajouter une zone', 'Add an area')) : null,
          ],
          missing() ? h('div', { class: 'notice mt' }, icon('bell'), h('span', {}, missing())) : null,
        ] : null),
      h('div', { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', {}, t('Horaires de commande', 'Ordering hours')),
          h('span', { class: 'muted small' }, t('Une fermeture avant l’ouverture passe minuit (ex. 18:00 → 02:00).', 'A closing time before opening runs past midnight (e.g. 18:00 → 02:00).'))),
        hours),
      h('div', { class: 'gap' }, save));
  }
  draw();
}
