// Pro screens: margins per dish, deliveries, customer list and SMS promotions.
import { get, post, patch, put, t, lbl, unitLabel, fmtMoney, fmtDate, fmtDateTime, fmtTime, elapsed, serviceDay } from '../core.js';
import { h, icon, pageHead, kpi, kpiValue, dateRange, badge, empty, loading, openModal, toast, toastError, clear, table, download, csvEscape } from '../ui.js';
import { canUse } from './nav.js';
import { openPayment, openRefund, canRefund } from './hospitality.js';
import { segmented } from './appearance.js';
import { saveBar, phoneFrame, phoneEmpty } from './manage-parts.js';
import { venuePicker, routeButton, fmtKm } from '../map.js';

const apiBase = (mod) => `/api/m/${mod.id}`;
const can = (ctx, p) => canUse(ctx.meta.user.perms, p);
const pct = (n) => (n == null ? '—' : `${Math.round(n)} %`);

export const GROWTH_PAGES = ['margins', 'deliveries', 'promos', 'forecast', 'review', 'online'];
export function growthPage(ctx) {
  return { margins, deliveries, promos, forecast, review, online: onlinePage }[ctx.page](ctx);
}

/** Date range picker with quick presets, shared by the analysis screens. */
export function periodPicker(onChange, { fromDays = -29 } = {}) {
  const from = h('input', { type: 'date', 'aria-label': t('Du', 'From'), value: serviceDay(fromDays) });
  const to = h('input', { type: 'date', 'aria-label': t('Au', 'To'), value: serviceDay(0) });
  const presets = [[t('7 jours', '7 days'), -6], [t('30 jours', '30 days'), -29], [t('90 jours', '90 days'), -89], [t('Ce mois', 'This month'), null]];
  const segs = presets.map(([label, a]) => {
    const el = h('button', { class: `seg${a === fromDays ? ' on' : ''}`, type: 'button', onclick: () => {
      from.value = a === null ? `${serviceDay().slice(0, 7)}-01` : serviceDay(a);
      to.value = serviceDay(0);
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
  content.append(pageHead(mod.id === 'bar' ? t('Marges par produit', 'Margins per product') : t('Marges par plat', 'Margins per dish'),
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

/** Ready ideas: the message to complete, and who it is for. The server puts the venue's name in front. */
const promoIdeas = (company) => {
  const drinks = company.establishmentType !== 'restaurant';
  return [
    { icon: 'tag', name: t('Réduction', 'Discount'), hint: t('-20 % ce jeudi soir', '20% off this Thursday'), target: 'all',
      text: t(`-20 % sur les grillades ce jeudi soir. Montrez ce SMS au serveur.`, `20% off grills this Thursday night. Show this SMS to your waiter.`) },
    drinks ? { icon: 'cocktail', name: 'Happy hour', hint: t('2 cocktails pour 1', '2 cocktails for 1'), target: 'all',
      text: t(`Happy hour : 2 cocktails pour le prix d’un, ce vendredi de 18h à 20h.`, `Happy hour: 2 cocktails for the price of one, this Friday from 6 to 8 pm.`) }
      : { icon: 'kitchen', name: t('Plat du jour', 'Dish of the day'), hint: t('Le midi, prêt en 20 min', 'At lunch, ready in 20 min'), target: 'all',
        text: t(`Ce midi : plat du jour et boisson à 3 000 FCFA, servis en 20 minutes.`, `This lunch: dish of the day and a drink for 3,000 FCFA, served in 20 minutes.`) },
    { icon: 'calendar', name: t('Soirée', 'Party'), hint: drinks ? t('Samedi, DJ live', 'Saturday, live DJ') : t('Samedi, musique live', 'Saturday, live music'), target: 'all',
      text: drinks ? t(`Samedi soir, DJ live dès 21h. Réservez votre table au plus vite.`, `Saturday night, live DJ from 9 pm. Book your table soon.`)
        : t(`Samedi soir, musique live dès 19h. Réservez votre table au plus vite.`, `Saturday night, live music from 7 pm. Book your table soon.`) },
    { icon: 'heart', name: t('On vous attend', 'We miss you'), hint: t('Pour ceux qui ne reviennent plus', 'For those who stopped coming'), target: 'lapsed',
      text: t(`Cela fait longtemps ! Repassez nous voir cette semaine : une boisson vous est offerte sur présentation de ce SMS.`, `It has been a while! Come back this week: a free drink when you show this SMS.`) },
  ];
};

async function promos(ctx) {
  const { content, mod, meta } = ctx;
  const base = apiBase(mod);
  const company = meta.company;
  const out = h('div', { class: 'mg-stack' }, loading());
  let history = [];
  const showHistory = () => openModal({ title: t('Historique', 'History'), wide: true, body: history.length ? table([
    { label: t('Date', 'Date'), render: (c) => fmtDateTime(c.createdAt) },
    { label: t('Message', 'Message'), render: (c) => c.message },
    { label: t('Groupe', 'Group'), render: (c) => lbl(TARGETS[c.target]) },
    { label: t('Destinataires', 'Recipients'), className: 'right', render: (c) => c.recipients },
    { label: t('Statut', 'Status'), render: (c) => badge(c.status === 'sent' ? t('Envoyée', 'Sent') : t('En attente du fournisseur SMS', 'Waiting for SMS provider'), c.status === 'sent' ? 'ok' : 'warn') },
  ], history) : empty(t('Aucune campagne pour l’instant.', 'No campaign yet.'), 'mobile') });
  content.append(pageHead(t('Promos SMS', 'SMS promotions'),
    h('a', { class: 'btn', href: `#/app/${mod.id}/customers` }, icon('users'), t('Voir les clients', 'See customers')),
    h('button', { class: 'btn', type: 'button', onclick: showHistory }, icon('clock'), t('Historique', 'History'))), out);

  let d;
  try { d = await get(`${base}/campaigns`); } catch (err) { clear(out).append(empty(err.message)); return; }
  history = d.history;
  const ideas = promoIdeas(company);
  let idea = ideas[0];
  let target = idea.target;
  const canSend = can(ctx, `${mod.id}.manage`);
  const step = (n, title, ...body) => h('section', { class: 'card' }, h('div', { class: 'sms-step' }, h('span', {}, String(n)), h('h3', {}, title)), ...body);

  const ideaRow = h('div', { class: 'sms-ideas' });
  const drawIdeas = () => clear(ideaRow).append(...ideas.map((x) => h('button', { type: 'button', class: x === idea ? 'on' : '', 'aria-pressed': String(x === idea), onclick: () => {
    idea = x; msg.value = x.text; target = x.target; drawIdeas(); drawTargets(); update();
  } }, h('span', { class: 'mg-tile' }, icon(x.icon)), h('b', {}, x.name), h('small', {}, x.hint))));

  const count = h('span', { class: 'muted small' });
  const msg = h('textarea', { rows: 5, maxlength: 320, 'aria-label': t('Votre message', 'Your message'), oninput: () => { if (idea && msg.value !== idea.text) { idea = null; drawIdeas(); } update(); } });
  msg.value = idea.text;

  const people = h('div', { class: 'sms-targets', role: 'radiogroup', 'aria-label': t('Choisir les clients', 'Choose the customers') });
  const drawTargets = () => clear(people).append(...Object.entries(TARGETS).map(([k, l]) => h('label', { class: k === target ? 'on' : '' },
    h('input', { type: 'radio', name: 'sms-target', checked: k === target, onchange: () => { target = k; drawTargets(); update(); } }), h('span', {}, lbl(l)), h('b', {}, String(d.targets[k] || 0)))));

  const sumTitle = h('b');
  const sumText = h('p');
  const send = h('button', { class: 'btn', type: 'button', onclick: async () => {
    send.disabled = true;
    try {
      const rec = await post(`${base}/campaigns`, { message: msg.value, target });
      history = [rec, ...history];
      toast(t('Promo enregistrée dans l’historique. Elle partira quand le fournisseur SMS sera branché.', 'Promotion saved in the history. It will go out once the SMS provider is connected.'));
    } catch (err) { toastError(err); } finally { update(); }
  } }, icon('chat'), t('Préparer l’envoi', 'Prepare sending'));
  function update() {
    const n = d.targets[target] || 0;
    count.textContent = `${msg.value.length} / 320 ${t('caractères', 'characters')}`;
    sumTitle.textContent = n ? t(`${n} client${n > 1 ? 's recevront' : ' recevra'} ce message`, `${n} customer${n > 1 ? 's' : ''} will get this message`) : t('Aucun client dans ce groupe pour l’instant', 'No customer in this group yet');
    // As it will be sent (server: POST campaigns): the venue's name first, the way out last.
    sumText.textContent = `${company.name}: ${msg.value.trim()} STOP au ${company.phone || 'personnel'}`;
    send.disabled = !canSend || !n || msg.value.trim().length < 5;
  }
  drawIdeas(); drawTargets(); update();
  clear(out).append(step(1, t('Choisir une idée', 'Pick an idea'), ideaRow),
    h('div', { class: 'sms-two' },
      step(2, t('Écrire le message', 'Write the message'), h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Votre message', 'Your message')), msg), count),
      step(3, t('Choisir les clients', 'Choose the customers'), people)),
    h('section', { class: 'sms-send' }, h('div', {}, sumTitle, sumText,
      d.provider?.configured ? null : h('small', {}, t('L’envoi sera actif quand le fournisseur SMS sera branché.', 'Sending starts once the SMS provider is connected.'))), send));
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
  content.append(pageHead(t('Prévisions', 'Forecasts')), out);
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
  const o = {};
  /** The settings being edited, from what the server keeps. */
  const adopt = (online) => {
    Object.assign(o, structuredClone(online || {}));
    o.zones = o.zones || [];
    o.tiers = o.tiers || [];
    o.schedule = o.schedule || Array.from({ length: 7 }, () => ({ closed: false, open: '11:00', close: '23:00' }));
    // Venues that already priced by areas keep it; the others start with the distance, simpler for them.
    if (o.pricing !== 'zones' && o.pricing !== 'distance') o.pricing = o.zones.length ? 'zones' : 'distance';
  };
  adopt(company.online);
  let saved = JSON.stringify(o);
  const momoOn = Object.values(company.mobileMoney || {}).some((m) => m.enabled);
  const deliveryPlan = (company.subscription?.features || []).includes('delivery');
  const link = () => `${location.origin}/r/${JSON.parse(saved).slug || ''}`;
  const live = () => { const c = JSON.parse(saved); return c.enabled && c.slug; };

  // ---------- header ----------
  const share = async () => {
    if (!live()) return toast(t('Ouvrez d’abord la commande en ligne, puis enregistrez.', 'Turn online ordering on first, then save.'), 'err');
    const text = t(`Commandez chez ${company.name} : ${link()}`, `Order from ${company.name}: ${link()}`);
    if (navigator.share) { try { await navigator.share({ title: company.name, text }); } catch { /* closed */ } return; }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  };
  const saveBtn = h('button', { class: 'btn btn-primary mg-save', type: 'button', onclick: save }, t('Enregistrer', 'Save'));
  content.append(pageHead(t('Commande en ligne', 'Online ordering'), h('button', { class: 'btn', type: 'button', onclick: share }, icon('chat'), t('Partager', 'Share')), canEdit ? saveBtn : null));

  // ---------- small controls: they write into `o`, then `edited()` ----------
  const edited = () => { bar.set(JSON.stringify(o) !== saved); drawHeads(); };
  const toggle = (key, label, hint) => {
    const input = h('input', { type: 'checkbox', checked: !!o[key], disabled: !canEdit, onchange: () => { o[key] = input.checked; draw(); } });
    return h('label', { class: 'check switch' }, input, h('span', {}, h('b', {}, label), hint ? h('small', { class: 'muted' }, hint) : null));
  };
  const field = (label, control) => h('label', { class: 'field' }, h('span', { class: 'lbl' }, label), control);
  const num = (key, label, attrs = {}) => {
    const input = h('input', { type: 'number', min: 0, inputmode: 'numeric', value: o[key] ?? '', disabled: !canEdit, ...attrs, oninput: () => { o[key] = Number(input.value || 0); edited(); } });
    return field(label, input);
  };

  // ---------- delivery: a fee per area, or per distance step ("up to 3 km: 1 000 F") ----------
  const DEFAULT_TIERS = [{ km: 3, fee: 1000, minutes: 15 }, { km: 6, fee: 1500, minutes: 25 }, { km: 10, fee: 2500, minutes: 40 }];
  const sortedTiers = () => o.tiers.filter((x) => Number(x.km) > 0).map((x) => ({ ...x, km: Number(x.km) })).sort((a, b) => a.km - b.km);
  // Where the venue is: one map for the page, kept across redraws. Needed for directions
  // (takeaway, dine-in, riders) whatever the delivery settings, and for the price by distance.
  const ringsNow = () => (o.delivery && o.pricing === 'distance' ? sortedTiers() : []);
  const picker = venuePicker({ point: o.origin || null, editable: canEdit, rings: ringsNow(), onPick: (p) => { o.origin = p; draw(); } });

  /** One area or one distance step, in its own window. `item` null: a new one. */
  function editPrice(item) {
    const zones = o.pricing === 'zones';
    const list = zones ? o.zones : o.tiers;
    const last = sortedTiers().at(-1) || { km: 0, fee: 500, minutes: 5 };
    const v = item || (zones ? { name: '', fee: 1000, minutes: 20 } : { km: Math.min(50, last.km + 3), fee: last.fee + 500, minutes: last.minutes + 10 });
    const where = zones ? h('input', { type: 'text', maxlength: 60, value: v.name, placeholder: t('Ex. : Moungali', 'E.g. Moungali') }) : h('input', { type: 'number', min: 0.5, max: 50, step: 0.5, inputmode: 'decimal', value: v.km });
    const fee = h('input', { type: 'number', min: 0, step: 100, inputmode: 'numeric', value: v.fee });
    const minutes = h('input', { type: 'number', min: 0, max: 300, inputmode: 'numeric', value: v.minutes });
    const ok = () => {
      const next = zones ? { name: where.value.trim() } : { km: Number(where.value || 0) };
      if (zones ? !next.name : !(next.km >= 0.5 && next.km <= 50)) { toast(zones ? t('Donnez un nom au quartier', 'Give the area a name') : t('Distance entre 0,5 et 50 km', 'Distance from 0.5 to 50 km'), 'err'); where.focus(); return; }
      Object.assign(next, { fee: Number(fee.value || 0), minutes: Number(minutes.value || 0) });
      if (item) Object.assign(item, next); else list.push(next);
      modal.close(); draw();
    };
    const modal = openModal({ title: zones ? (item ? t('Modifier le quartier', 'Edit area') : t('Ajouter un quartier', 'Add an area')) : (item ? t('Modifier la distance', 'Edit distance') : t('Ajouter une distance', 'Add a distance')),
      body: h('form', { onsubmit: (e) => { e.preventDefault(); ok(); } }, field(zones ? t('Quartier', 'Area') : t('Jusqu’à (km)', 'Up to (km)'), where),
        h('div', { class: 'mg-pair' }, field(`${t('Frais', 'Fee')} (${company.currency === 'XAF' || company.currency === 'XOF' ? 'FCFA' : company.currency})`, fee), field(t('Trajet (minutes)', 'Travel (minutes)'), minutes)), h('button', { type: 'submit', hidden: true })),
      actions: [item ? h('button', { class: 'btn btn-danger', type: 'button', onclick: () => { list.splice(list.indexOf(item), 1); modal.close(); draw(); } }, t('Supprimer', 'Delete')) : h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, t('Annuler', 'Cancel')),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: ok }, item ? t('Valider', 'Done') : t('Ajouter', 'Add'))] });
  }
  function prices() {
    const zones = o.pricing === 'zones';
    const list = zones ? o.zones : [...o.tiers].sort((a, b) => a.km - b.km);
    return h('div', { class: 'ol-prices' }, ...list.map((x) => h('button', { type: 'button', disabled: !canEdit, onclick: () => editPrice(x) },
      h('b', {}, zones ? x.name : `${t('Jusqu’à', 'Up to')} ${fmtKm(x.km)}`), h('small', {}, `${fmtMoney(x.fee)} · ${x.minutes} min`))),
    canEdit && list.length < (zones ? 40 : 8) ? h('button', { class: 'add', type: 'button', onclick: () => editPrice(null) }, icon('plus'), t('Ajouter', 'Add')) : null);
  }

  /** What still keeps delivery off the public page, in words. */
  function missing() {
    if (o.pricing === 'distance') {
      if (!o.origin) return t('Placez votre établissement sur la carte (« Position »), puis enregistrez : sans cela, votre page affiche que vous ne livrez pas.', 'Place your venue on the map (“Location”), then save: until then your page says you do not deliver.');
      return sortedTiers().length ? '' : t('Ajoutez au moins une distance, puis enregistrez.', 'Add at least one distance, then save.');
    }
    return o.zones.length ? '' : t('Ajoutez au moins un quartier, puis enregistrez : sans quartier, votre page affiche que vous ne livrez pas.', 'Add at least one area, then save: without an area your page says you do not deliver.');
  }

  // ---------- one line per subject, the way an owner would say it ----------
  const feeRange = () => {
    const list = o.pricing === 'zones' ? o.zones : sortedTiers();
    if (!list.length) return t('Tarifs à renseigner', 'Prices missing');
    const fees = list.map((x) => x.fee);
    const [lo, hi] = [Math.min(...fees), Math.max(...fees)];
    const what = o.pricing === 'zones' ? t(`${list.length} quartier${list.length > 1 ? 's' : ''}`, `${list.length} area${list.length > 1 ? 's' : ''}`) : t(`Jusqu’à ${fmtKm(list.at(-1).km)}`, `Up to ${fmtKm(list.at(-1).km)}`);
    return `${what}, ${lo === hi ? fmtMoney(lo) : t(`de ${fmtMoney(lo)} à ${fmtMoney(hi)}`, `from ${fmtMoney(lo)} to ${fmtMoney(hi)}`)}`;
  };
  const hoursText = () => {
    const open = o.schedule.map((d, i) => ({ ...d, i })).filter((d) => !d.closed);
    if (!open.length) return t('Fermé tous les jours', 'Closed every day');
    const day = (i) => t(...WEEK[i]);
    const days = open.length === 7 ? t('Tous les jours', 'Every day') : open.at(-1).i - open[0].i === open.length - 1 && open.length > 1 ? `${day(open[0].i)} – ${t(...WEEK[open.at(-1).i]).toLowerCase()}` : open.map((d) => day(d.i).slice(0, 3)).join(', ');
    const same = open.every((d) => d.open === open[0].open && d.close === open[0].close);
    return `${days}, ${same ? `${open[0].open} – ${open[0].close}` : t(`à partir de ${open.map((d) => d.open).sort()[0]}`, `from ${open.map((d) => d.open).sort()[0]}`)}`;
  };
  const SECTIONS = {
    link: { icon: 'globe', title: t('Lien de la page', 'Page link'), sum: () => (o.enabled ? `${location.host}/r/${o.slug || '…'}` : t('Commande en ligne fermée', 'Online ordering is off')) },
    takeaway: { icon: 'bag', title: t('À emporter', 'Takeaway'), sum: () => (o.takeaway ? `${t(`Prêt en ${o.prepMinutes} min`, `Ready in ${o.prepMinutes} min`)}${o.minOrder ? `, minimum ${fmtMoney(o.minOrder)}` : ''}` : t('Non proposé', 'Not offered')) },
    delivery: { icon: 'scooter', title: t('Livraison', 'Delivery'), sum: () => (!deliveryPlan ? t('Comprise dans l’offre Pro', 'Part of the Pro plan') : o.delivery ? feeRange() : t('Non proposée', 'Not offered')) },
    hours: { icon: 'clock', title: t('Horaires', 'Hours'), sum: hoursText },
    place: { icon: 'pin', title: t('Position', 'Location'), sum: () => (o.origin ? company.address || t('Placé sur la carte', 'On the map') : t('À placer sur la carte', 'To place on the map')) },
  };
  const BODY = {
    link: () => {
      const slug = h('input', { value: o.slug || '', placeholder: 'le-mbongui', autocapitalize: 'none', spellcheck: 'false', disabled: !canEdit, oninput: () => { o.slug = slug.value.trim(); edited(); } });
      return [toggle('enabled', t('Ouvrir la commande en ligne', 'Turn online ordering on')),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Adresse de la page', 'Page address')), h('span', { class: 'ol-slug' }, h('span', {}, `${location.host}/r/`), slug)),
        live() ? h('div', { class: 'gap' },
          h('button', { class: 'btn', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(link()); toast(t('Lien copié', 'Link copied')); } catch { toast(link()); } } }, t('Copier le lien', 'Copy link')),
          h('a', { class: 'btn', href: link(), target: '_blank', rel: 'noopener' }, icon('eye'), t('Voir ma page', 'See my page'))) : null];
    },
    takeaway: () => [toggle('takeaway', t('Proposer la vente à emporter', 'Offer takeaway')),
      o.takeaway ? h('div', { class: 'mg-pair' }, num('prepMinutes', t('Préparation (minutes)', 'Preparation (minutes)'), { min: 5, max: 240 }), num('minOrder', t('Commande minimum (0 = aucune)', 'Minimum order (0 = none)'))) : null,
      o.takeaway ? toggle('payOnPickup', t('Accepter le paiement au retrait', 'Accept payment on pickup'), t('Sinon, le client paie d’avance par Mobile Money.', 'Otherwise the customer pays in advance by mobile money.')) : null],
    delivery: () => [toggle('delivery', t('Proposer la livraison à domicile', 'Offer home delivery'), t('Payée d’avance par Mobile Money.', 'Paid in advance by mobile money.')),
      !deliveryPlan ? h('a', { class: 'btn', href: '#/admin/subscription' }, t('Voir les offres', 'See plans')) : null,
      o.delivery && !momoOn ? h('a', { class: 'notice', href: '#/admin/settings' }, icon('wallet'), h('span', {}, t('Activez MTN ou Airtel Money dans « Mon établissement » : la livraison se paie d’avance.', 'Turn on MTN or Airtel Money in “My venue”: delivery is paid in advance.'))) : null,
      ...(o.delivery ? [h('div', { class: 'mg-part' }, h('span', { class: 'ap-color-label' }, t('Calcul des frais', 'Delivery fee')),
        segmented([['zones', t('Par quartier', 'By area')], ['distance', t('Selon la distance', 'By distance')]], o.pricing, (v) => {
          if (!canEdit) return;
          o.pricing = v;
          if (v === 'distance' && !o.tiers.length) o.tiers = structuredClone(DEFAULT_TIERS);
          draw();
        }, t('Calcul des frais', 'Delivery fee'))),
      prices(), missing() ? h('div', { class: 'notice' }, icon('bell'), h('span', {}, missing())) : null] : [])],
    hours: () => [h('div', { class: 'ol-hours' }, ...o.schedule.map((d, i) => h('div', {},
      h('label', { class: 'check switch' }, h('input', { type: 'checkbox', checked: !d.closed, disabled: !canEdit, onchange: (e) => { d.closed = !e.target.checked; draw(); } }), h('span', {}, t(...WEEK[i]))),
      d.closed ? h('span', { class: 'muted' }, t('Fermé', 'Closed')) : h('span', { class: 'ol-times' },
        h('input', { type: 'time', value: d.open, 'aria-label': `${t(...WEEK[i])} · ${t('ouverture', 'opening')}`, disabled: !canEdit, oninput: (e) => { d.open = e.target.value; edited(); } }), '–',
        h('input', { type: 'time', value: d.close, 'aria-label': `${t(...WEEK[i])} · ${t('fermeture', 'closing')}`, disabled: !canEdit, oninput: (e) => { d.close = e.target.value; edited(); } })))))],
    place: () => [picker.el],
  };

  // ---------- folding sections: one open at a time ----------
  let open = live() ? 'delivery' : 'link';
  const sections = Object.entries(SECTIONS).map(([key, x]) => {
    const sum = h('small');
    const body = h('div', { class: 'ol-body', id: `ol-${key}` });
    const head = h('button', { class: 'ol-head', type: 'button', 'aria-controls': `ol-${key}`, onclick: () => { open = open === key ? '' : key; draw(); } },
      h('span', { class: 'mg-tile' }, icon(x.icon)), h('span', {}, h('b', {}, x.title), sum), icon('next'));
    return { key, sum, body, head, el: h('section', { class: 'card ol-section' }, head, body) };
  });
  const drawHeads = () => sections.forEach((s) => { s.sum.textContent = SECTIONS[s.key].sum(); });
  function draw() {
    picker.map.setRings(o.origin || null, ringsNow());
    for (const s of sections) {
      const on = s.key === open;
      s.el.classList.toggle('open', on);
      s.head.setAttribute('aria-expanded', String(on));
      s.body.hidden = !on;
      if (s.key !== 'place') clear(s.body).append(...(on ? BODY[s.key]().filter(Boolean) : []));
      else if (!s.body.firstChild) s.body.append(picker.el); // the map stays: it would load again
    }
    edited();
  }

  // ---------- what the customer sees ----------
  const preview = h('aside', { class: 'card mg-preview' });
  const drawPreview = () => clear(preview).append(h('div', {}, h('b', {}, t('Ce que voit le client', 'What the customer sees')), live() ? badge(t('Ouverte', 'Live'), 'ok') : badge(t('Fermée', 'Off'), 'grey')),
    live() ? phoneFrame(`/r/${encodeURIComponent(JSON.parse(saved).slug)}`, t('Aperçu de la page en ligne', 'Online page preview')).el
      : phoneEmpty('globe', h('p', {}, t('Votre page s’affichera ici une fois la commande en ligne ouverte et enregistrée.', 'Your page shows here once online ordering is on and saved.'))));

  const bar = saveBar({ button: saveBtn, onSave: save, onUndo: () => { adopt(JSON.parse(saved)); picker.map.setPoint(o.origin); draw(); } });
  async function save() {
    bar.busy(true);
    try {
      const c = await put('/api/company', { online: o });
      adopt(c.online);
      company.online = c.online;
      saved = JSON.stringify(o);
      await refreshMeta?.();
      toast(t('Commande en ligne enregistrée', 'Online ordering saved'));
      draw(); drawPreview();
    } catch (err) { toastError(err); } finally { bar.busy(false); edited(); }
  }
  content.append(h('div', { class: 'ol-layout' }, h('div', { class: 'mg-stack' }, ...sections.map((s) => s.el)), preview), bar.el);
  draw(); drawPreview();
}
