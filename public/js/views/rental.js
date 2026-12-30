// The screens of a vehicle rental: the day, the planning, the rentals from the booking to the
// invoice, the vehicles to get ready, the till, the figures and the company's own settings
// (server: src/modules/rental.js).
import { get, post, put, del, state, t, lbl, fmtMoney, fmtNum, fmtDate, fmtDateTime, fmtTime, serviceDay, METHOD_LABEL } from '../core.js';
import { h, icon, clear, pageHead, dateRange, cardHead, listRows, tile, badge, empty, loading, toast, toastError, openModal, confirmDialog, download, csvEscape, readImageField } from '../ui.js';
import { hero, facts, areaChart, columns, payMethods, dayMonth, longDay } from './figures.js';
import { canUse } from './nav.js';
import { hasFeature } from './subscription.js';
import { printInvoice, rankList } from './hospitality.js';
import { tillList, salesList, closingTables } from './people.js';
import { invoiceReceipt, partialReceipt, giveReceipt, cashDrawer, receiptLogo } from '../receipt.js';
import { onScreen, signed } from '../sign.js';
import { phoneInput, showPhone } from '../phone.js';
import { cutLabel } from '../discount.js';
import { pushPrompt } from '../push.js';
import { addDays, dm, wd, at, n1, newKey, field, group, showError, alertBox, choices, moneyFields, discountForm, docs, PROVIDERS, providerName } from './hotel.js';
import { CAR_STATE, carBadge, paperBadges, kmText } from './rental-lists.js';

export const RENTAL_PAGES = ['dashboard', 'planning', 'rentals', 'garage', 'cashier', 'reports', 'rental', 'missions'];
export function rentalPage(ctx) {
  return { dashboard, planning, rentals, garage, cashier: till, reports, rental: settings, missions }[ctx.page](ctx);
}

const base = '/api/m/rental';
const can = (ctx, p) => canUse(ctx.meta.user.perms, `rental.${p}`);
const boss = (ctx) => (onScreen() ? can(ctx, 'desk') : can(ctx, 'manage') || can(ctx, 'cash'));
// Moments are those of the place (UTC+1 all year), written "2026-12-25T09:00" as the server does.
const nowAt = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 16);
const today = () => nowAt().slice(0, 10);
const hour = (m) => m.slice(11, 16).replace(':', 'h');
const when = (m) => `${dm(m.slice(0, 10))} ${hour(m)}`;
const dates = (s) => `${when(s.from)} → ${when(s.to)}`;
const daysText = (n) => t(n1(n, 'jour', 'jours'), n1(n, 'day', 'days'));
const fuelText = (n) => (n === 8 ? t('Plein', 'Full') : n === 0 ? t('Vide', 'Empty') : `${n}/8`);
const info = (label, value) => (value ? h('div', { class: 'ht-info' }, h('small', {}, label), typeof value === 'string' ? h('b', {}, value) : value) : null);

const STATUS = {
  pending: { fr: 'Paiement attendu', en: 'Awaiting payment', tone: 'grey' }, confirmed: { fr: 'Réservé', en: 'Booked', tone: '' }, ongoing: { fr: 'En location', en: 'Out', tone: 'ok' },
  returned: { fr: 'Rentré, à clôturer', en: 'Back, to settle', tone: 'warn' }, paid: { fr: 'Terminé', en: 'Done', tone: 'grey' }, cancelled: { fr: 'Annulé', en: 'Cancelled', tone: 'grey' }, no_show: { fr: 'Non venu', en: 'No-show', tone: 'danger' },
};
const statusBadge = (s) => (s.waiting === 'check' ? badge(t('Paiement à vérifier', 'Payment to check'), 'warn') : badge(lbl(STATUS[s.status]), STATUS[s.status].tone));
const SOURCE = { app: { fr: 'Appli Sika', en: 'Sika app' }, desk: { fr: 'Au comptoir', en: 'At the desk' }, phone: { fr: 'Téléphone', en: 'Phone' }, agency: { fr: 'Agence', en: 'Agency' } };
const newButton = (ctx, done) => (can(ctx, 'desk') ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => rentalForm(ctx, { done }) }, icon('plus'), t('Nouvelle location', 'New rental')) : null);
const cancelBtn = (close) => h('button', { class: 'btn', type: 'button', onclick: close }, t('Annuler', 'Cancel'));

/* ============================================================================
   The day
   ============================================================================ */
async function dashboard(ctx) {
  const { content, meta, ctl } = ctx;
  const host = h('div', { class: 'mg-stack' }, loading());
  const add = newButton(ctx, load);
  content.append(pageHead(`${t('Bonjour', 'Hello')}, ${(meta.user.name || '').split(' ')[0]}`, add), pushPrompt() || '', host);
  let drawn = '';
  async function load() {
    try {
      const s = await get(`${base}/summary`);
      if (JSON.stringify(s) === drawn) return;
      drawn = JSON.stringify(s);
      if (add) add.hidden = !s.setup.vehicles;
      const v = Object.fromEntries(s.kpis.map((k) => [k.key, k.value]));
      const [out, total] = String(v.out).split('/').map(Number);
      const to = (page) => `#/app/rental/${page}`;
      const card = (ic, title, list, none) => h('div', { class: 'card' }, cardHead(ic, title, list.length ? badge(String(list.length), 'grey') : null), list.length ? listRows(list.map((x) => rentalRow(ctx, x, load))) : empty(none, ic));
      clear(host).append(...[
        s.setup.vehicles ? null : setupCard(s.setup),
        hero({ label: t('Encaissé aujourd’hui', 'Collected today'), value: fmtMoney(v.revenueToday),
          side: [{ label: t('Véhicules loués', 'Vehicles out'), value: t(`${out} sur ${total}`, `${out} of ${total}`), href: to('planning') }, { label: t('Cautions gardées', 'Deposits held'), value: fmtMoney(v.deposits), href: to('rentals?when=out') }] }),
        facts([
          { icon: 'bell', label: t('Paiements à vérifier', 'Payments to check'), value: v.requests, alert: v.requests > 0, href: to('rentals?when=pending') },
          { icon: 'key', label: t('Départs', 'Departures'), value: v.leaving, href: to('rentals?when=leaving') },
          { icon: 'clock', label: t('Retours en retard', 'Late returns'), value: v.late, alert: v.late > 0, href: to('rentals?when=back') },
          { icon: 'broom', label: t('Véhicules à nettoyer', 'Vehicles to clean'), value: v.toClean, href: to('garage') }]),
        s.papers.length ? h('div', { class: 'card' }, cardHead('alert', t('Papiers à renouveler', 'Papers to renew'), badge(String(s.papers.length), 'grey')),
          listRows(s.papers.map((p) => ({ lead: tile(icon('doc')), title: p.name, sub: p.plate, tags: paperBadges(p, p), href: to('vehicles') })))) : null,
        s.pending.length ? card('bell', t('Réservations de l’appli : paiement à vérifier', 'Bookings from the app: payment to check'), s.pending, '') : null,
        h('div', { class: 'fig-two' },
          card('key', t('Départs du jour', 'Departures today'), s.leaving, t('Aucun départ prévu.', 'No departure planned.')),
          card('car', t('Retours du jour', 'Returns today'), s.back, t('Aucun retour prévu.', 'No return planned.'))),
      ].filter(Boolean));
    } catch (err) { if (!drawn) clear(host).append(empty(err.message)); }
  }
  await load();
  ctl.every(() => { if (!document.hidden) load(); }, 15000);
}

/** A company just created: what to fill in, in order. */
function setupCard(setup) {
  const step = (done, title, sub, page) => ({ lead: tile(icon(done ? 'check' : 'plus'), done ? 'ok' : ''), title, sub, href: `#/app/rental/${page}` });
  return h('div', { class: 'card' }, cardHead('car', t('Préparer votre location', 'Set up your rental')), listRows([
    step(setup.vehicles > 0, t('1. Vos véhicules', '1. Your vehicles'), t('Prix par jour, caution, papiers, photos', 'Price per day, deposit, papers, pictures'), 'vehicles'),
    step(setup.drivers > 0, t('2. Vos chauffeurs', '2. Your drivers'), t('Seulement si vous louez avec chauffeur', 'Only if you rent with a driver'), 'drivers'),
    step(false, t('3. Vos conditions', '3. Your conditions'), t('Horaires, âge minimum, annulation, paiement dans l’appli', 'Hours, minimum age, cancellation, payment in the app'), 'rental')]));
}

/** One rental in a list, with the button of what comes next for it. */
function rentalRow(ctx, s, done) {
  const desk = can(ctx, 'desk');
  const cash = can(ctx, 'cash');
  const next = s.waiting === 'check' && cash ? { label: t('Vérifier', 'Check'), run: () => checkPayment(ctx, s, done) }
    : s.status === 'confirmed' && s.from.slice(0, 10) <= today() && s.to > nowAt() && desk ? { label: t('Départ', 'Hand over'), run: () => startForm(ctx, s, done) }
      : s.status === 'ongoing' && s.to.slice(0, 10) <= today() && desk ? { label: t('Retour', 'Return'), run: () => returnForm(ctx, s, done) }
        : s.status === 'returned' && cash ? { label: t('Clôturer', 'Settle'), run: () => openRental(ctx, s.id, done) } : null;
  return {
    lead: tile(icon('car')), title: s.customerName, sub: [`${s.vehicleName} ${s.plate}`, dates(s), s.withDriver ? s.driverName || t('avec chauffeur', 'with a driver') : null].filter(Boolean).join(' · '),
    tags: h('span', { class: 'ht-tags' }, statusBadge(s), s.byApp ? badge(t('Appli Sika', 'Sika app')) : null, s.overdue ? badge(t('Retour en retard', 'Late return'), 'danger') : null, s.outside ? badge(t('Hors de la ville', 'Out of the city'), 'grey') : null),
    value: fmtMoney(s.total), note: s.waiting || ['cancelled', 'no_show'].includes(s.status) ? null : s.due > 0 ? t(`reste ${fmtMoney(s.due)}`, `${fmtMoney(s.due)} due`) : s.due < 0 ? t(`à rendre ${fmtMoney(-s.due)}`, `${fmtMoney(-s.due)} to give back`) : t('payé', 'paid'),
    onclick: () => openRental(ctx, s.id, done), label: t(`Ouvrir la location de ${s.customerName}`, `Open ${s.customerName}’s rental`),
    actions: next ? [h('button', { class: 'btn btn-soft', type: 'button', onclick: next.run }, next.label)] : null,
  };
}

/* ============================================================================
   Planning: vehicles down the side, days across, one bar per rental, to the hour
   ============================================================================ */
async function planning(ctx) {
  const { content, ctl } = ctx;
  let days = Number(localStorage.getItem('sika_planning_days')) || (innerWidth < 700 ? 7 : 14);
  let from = addDays(today(), -1);
  let drawn = '';
  const host = h('div', {}, loading());
  const title = h('b', { class: 'ht-period', role: 'status' });
  const move = (n) => () => { from = addDays(from, n * Math.max(1, days - 1)); load(); };
  const pick = h('input', { type: 'date', 'aria-label': t('Aller à une date', 'Go to a date'), onchange: () => { if (pick.value) { from = pick.value; load(); } } });
  const span = choices([[7, t('7 jours', '7 days')], [14, t('14 jours', '14 days')], [31, t('1 mois', '1 month')]], days, (v) => { days = v; localStorage.setItem('sika_planning_days', v); load(); });
  const canBook = can(ctx, 'desk');
  content.append(pageHead(t('Planning', 'Planning'), newButton(ctx, load)),
    h('div', { class: 'ht-bar' },
      h('div', { class: 'gap' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('Jours précédents', 'Earlier days'), onclick: move(-1) }, icon('prev')),
        h('button', { class: 'btn', type: 'button', onclick: () => { from = addDays(today(), -1); load(); } }, t('Aujourd’hui', 'Today')),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('Jours suivants', 'Later days'), onclick: move(1) }, icon('next')), title),
      h('div', { class: 'gap' }, pick, span.el)),
    host);
  async function load() {
    try {
      const { now, ...p } = await get(`${base}/planning?from=${from}&days=${days}`);
      if (JSON.stringify(p) === drawn) return;
      drawn = JSON.stringify(p);
      draw(p, now);
    } catch (err) { if (!drawn) clear(host).append(empty(err.message)); else toastError(err); }
  }
  function draw(p, now) {
    pick.value = p.from;
    title.textContent = `${dm(p.from)} – ${dm(addDays(p.from, p.days - 1))}`;
    if (!p.vehicles.length) { clear(host).append(setupCard({ vehicles: 0, drivers: 0 })); return; }
    const list = Array.from({ length: p.days }, (_, i) => addDays(p.from, i));
    const cls = (d) => `${d === p.today ? ' today' : ''}${[0, 6].includes(at(d).getUTCDay()) ? ' we' : ''}${d < p.today ? ' past' : ''}`;
    const start = Date.parse(`${p.from}T00:00Z`);
    /** Where a moment falls across the days shown, from 0 to 1. */
    const x = (m) => Math.min(1, Math.max(0, (Date.parse(`${m}Z`) - start) / (p.days * 864e5)));
    const bar = (a, b) => ({ position: 'absolute', left: `calc(var(--side) + (100% - var(--side)) * ${x(a)})`, width: `calc((100% - var(--side)) * ${Math.max(0, x(b) - x(a))} - 3px)`, minWidth: '10px', margin: '0' });
    const cut = (a, b) => `${a < `${p.from}T00:00` ? ' cut-l' : ''}${b > `${addDays(p.from, p.days)}T00:00` ? ' cut-r' : ''}`;
    const row = (v) => h('div', { class: 'ht-line' },
      h('div', { class: 'ht-side rt-side' }, h('span', {}, h('b', {}, v.name), h('small', {}, v.plate || t('Sans immatriculation', 'No plate'))), h('i', { class: `ht-dot ${v.papers.insurance === 'over' || v.papers.inspection === 'over' ? 'out' : v.state}`, title: lbl(CAR_STATE[v.state]) })),
      ...list.map((d, i) => (canBook && v.plate && d >= p.today
        ? h('button', { class: `ht-cell${cls(d)}`, type: 'button', style: { gridColumn: `${i * 2 + 2} / span 2` }, 'aria-label': t(`Louer ${v.name} ${v.plate} le ${dm(d)}`, `Rent ${v.name} ${v.plate} on ${dm(d)}`), onclick: () => rentalForm(ctx, { preset: { vehicleId: v.id, day: d }, done: load }) })
        : h('span', { class: `ht-cell${cls(d)}`, style: { gridColumn: `${i * 2 + 2} / span 2` } }))),
      v.state === 'out' ? h('span', { class: 'ht-stay out', style: bar(now, v.outUntil ? `${v.outUntil}T00:00` : '9000-01-01T00:00') }, t('En panne', 'Broken down')) : null,
      ...p.upkeep.filter((u) => u.vehicleId === v.id).map((u) => h('span', { class: 'ht-stay out', style: bar(`${u.from}T00:00`, `${addDays(u.to, 1)}T00:00`), title: u.reason }, h('span', {}, u.reason || t('Entretien', 'Maintenance')))),
      ...p.rentals.filter((s) => s.vehicleId === v.id).map((s) => h('button', { class: `ht-stay ${s.status === 'ongoing' ? 'in_house' : s.status === 'returned' ? 'paid' : s.status}${s.overdue ? ' late' : ''}${cut(s.from, s.to)}`, type: 'button', style: bar(s.from, s.to),
        title: `${s.name} · ${dates({ from: s.from, to: s.planned })}${s.driver ? ` · ${s.driver}` : ''} · ${lbl(STATUS[s.status])}`, onclick: () => openRental(ctx, s.id, load) },
      h('span', {}, s.name), s.due > 0 && ['ongoing', 'returned'].includes(s.status) ? h('i', { title: t('Reste à payer', 'Still to pay') }) : null)));
    const old = host.querySelector('.ht-plan');
    const [left, top] = [old?.scrollLeft || 0, old?.scrollTop || 0];
    const plan = h('div', { class: `ht-plan rt-plan d${p.days}`, style: { '--days': p.days }, tabindex: '0', role: 'region', 'aria-label': t('Planning des véhicules', 'Vehicle planning') },
      h('div', { class: 'ht-line ht-top' }, h('div', { class: 'ht-side' }, t('Véhicule', 'Vehicle')),
        ...list.map((d, i) => h('div', { class: `ht-day${cls(d)}`, style: { gridColumn: `${i * 2 + 2} / span 2` } }, h('small', {}, wd(d)), h('b', {}, String(at(d).getUTCDate()))))),
      ...p.vehicles.map(row));
    clear(host).append(plan, h('div', { class: 'ht-legend' }, ...[['pending', t('Pas encore payé', 'Not paid yet')], ['confirmed', t('Réservé', 'Booked')], ['in_house', t('En location', 'Out')], ['in_house late', t('Retour en retard', 'Late')], ['paid', t('Rentré', 'Back')], ['out', t('Panne ou entretien', 'Down or in the garage')]].map(([k, label]) => h('span', {}, h('i', { class: `ht-stay ${k}` }), label))));
    plan.scrollLeft = left; plan.scrollTop = top;
  }
  await load();
  ctl.every(() => { if (!document.hidden && !document.querySelector('.modal-overlay')) load(); }, 15000);
}

/* ============================================================================
   Rentals
   ============================================================================ */
async function rentals(ctx) {
  const { content, ctl, query } = ctx;
  const TABS = [['pending', t('Paiements à vérifier', 'Payments to check')], ['leaving', t('Départs', 'Departures')], ['out', t('En location', 'Out')], ['back', t('Retours', 'Returns')], ['coming', t('À venir', 'Upcoming')], ['past', t('Passées', 'Past')]];
  let tab = TABS.some(([k]) => k === query.when) ? query.when : null;
  let drawn = '';
  const tabs = h('div', { class: 'segmented' });
  const host = h('div', {}, loading());
  const search = h('input', { type: 'search', placeholder: t('Nom, téléphone, immatriculation…', 'Name, phone, plate…'), 'aria-label': t('Rechercher une location', 'Search a rental') });
  let timer;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
  content.append(pageHead(t('Locations', 'Rentals'), newButton(ctx, load)), h('div', { class: 'mg-stack' }, h('div', { class: 'mg-tools' }, h('div', { class: 'search' }, icon('search'), search), tabs), host));
  async function load() {
    try {
      const q = search.value.trim();
      // First visit: what waits for an answer, else who comes today.
      if (!tab) { const c = (await get(`${base}/rentals?when=pending`)).counts; tab = ['pending', 'back', 'leaving', 'out'].find((k) => c[k]) || 'coming'; }
      const res = await get(`${base}/rentals?${q ? `q=${encodeURIComponent(q)}` : `when=${tab}`}`);
      if (JSON.stringify([q, tab, res]) === drawn) return;
      drawn = JSON.stringify([q, tab, res]);
      clear(tabs).append(...TABS.map(([k, label]) => h('button', { class: `seg${!q && k === tab ? ' on' : ''}${k === 'pending' && res.counts.pending ? ' alert' : ''}`, type: 'button', 'aria-pressed': String(!q && k === tab), onclick: () => { tab = k; search.value = ''; load(); } }, label, res.counts[k] == null ? null : h('small', {}, String(res.counts[k])))));
      clear(host).append(res.rows.length ? listRows(res.rows.map((s) => rentalRow(ctx, s, load)))
        : h('div', { class: 'card' }, empty(q ? t('Aucune location trouvée.', 'No rental found.') : t('Rien ici pour l’instant.', 'Nothing here for now.'), q ? 'search' : 'car')));
    } catch (err) { if (!drawn) clear(host).append(empty(err.message)); else toastError(err); }
  }
  await load();
  ctl.every(() => { if (!document.hidden && !document.querySelector('.modal-overlay')) load(); }, 15000);
}

/** A new rental, or the changes of one: when, which vehicle, with or without a driver, at what price. */
async function rentalForm(ctx, { rental = null, preset = {}, done } = {}) {
  const onRoad = rental?.status === 'ongoing';
  const round = () => { const n = nowAt(); return `${n.slice(0, 14)}${n.slice(14) < '30' ? '30' : '00'}`; };
  const start = rental?.from || (preset.day && preset.day > today() ? `${preset.day}T09:00` : round() > nowAt() ? round() : nowAt());
  const from = h('input', { type: 'datetime-local', value: start, disabled: onRoad });
  const to = h('input', { type: 'datetime-local', value: rental?.to || `${addDays(start.slice(0, 10), 1)}${start.slice(10)}` });
  const name = h('input', { maxlength: 120, autocomplete: 'off', value: rental?.customerName || '' });
  const phone = phoneInput(rental?.phone || '');
  const email = h('input', { type: 'email', maxlength: 200, autocomplete: 'off', value: rental?.email || '' });
  const destination = h('input', { maxlength: 120, autocomplete: 'off', value: rental?.destination || '', placeholder: t('Pointe-Noire, Kinkala…', 'Pointe-Noire, Kinkala…') });
  const notes = h('textarea', { rows: 2, maxlength: 1000 });
  notes.value = rental?.notes || '';
  const rate = h('input', { type: 'number', inputmode: 'numeric', min: 0, step: 'any', value: rental?.rate ?? '', placeholder: t('Prix habituel', 'Usual price') });
  const driver = h('select', {});
  const driverField = field(t('Chauffeur', 'Driver'), driver);
  const cars = h('div', { class: 'ht-pick', role: 'radiogroup', 'aria-label': t('Véhicule', 'Vehicle') });
  const sum = h('p', { class: 'ht-sum', role: 'status' });
  const alert = alertBox();
  const source = choices(['desk', 'phone', 'agency'].map((k) => [k, lbl(SOURCE[k])]), 'desk');
  let vehicleId = rental?.vehicleId || preset.vehicleId || '';
  let withDriver = rental?.withDriver || false;
  let outside = rental?.outside || false;
  let offer = null;
  let turn = 0;
  const mode = onRoad ? null : choices([[false, t('Sans chauffeur', 'Without a driver')], [true, t('Avec chauffeur', 'With a driver')]], withDriver, (v) => { withDriver = v; draw(); });
  const where = choices([[false, t('Dans la ville', 'In the city')], [true, t('Hors de la ville', 'Out of the city')]], outside, (v) => { outside = v; find(); });
  const save = h('button', { class: 'btn btn-primary', type: 'submit', form: 'rt-form' }, rental ? t('Enregistrer', 'Save') : t('Réserver', 'Book'));
  const priceOf = (v) => (withDriver ? v.driver : v.self);
  const fits = (v) => v.free && !!priceOf(v) && (!outside || v.outside);
  function draw() {
    if (!offer) return;
    clear(cars).append(...offer.vehicles.map((v) => {
      const p = priceOf(v);
      const mine = v.id === rental?.vehicleId;
      const why = !v.plate ? t('Immatriculation à compléter', 'Plate missing') : !v.free ? t('Pas libre', 'Not free') : !p ? (withDriver ? t('Pas avec chauffeur', 'Not with a driver') : t('Avec chauffeur seulement', 'Only with a driver')) : outside && !v.outside ? t('Ne sort pas de la ville', 'Stays in the city') : v.papers.insurance === 'over' || v.papers.inspection === 'over' ? t('Papiers expirés à ces dates', 'Papers expired by then') : v.state === 'out' ? t('En panne en ce moment', 'Broken down now') : '';
      return h('button', { type: 'button', role: 'radio', 'aria-checked': String(v.id === vehicleId), class: v.id === vehicleId ? 'on' : '', disabled: (onRoad && !mine) || !fits(v), onclick: () => { vehicleId = v.id; draw(); } },
        h('b', {}, v.name), h('span', {}, [v.plate, p ? fmtMoney(p.day) : ''].filter(Boolean).join(' · ')), h('small', { class: why ? 'none' : '' }, why || t('Libre', 'Free')));
    }));
    if (!offer.vehicles.length) cars.append(h('p', { class: 'muted small' }, t('Ajoutez d’abord vos véhicules.', 'Add your vehicles first.')));
    driverField.classList.toggle('hidden', !withDriver);
    const kept = driver.value || rental?.driverId || '';
    clear(driver).append(...(offer.drivers.length ? offer.drivers.map((d) => h('option', { value: d.id }, d.name)) : [h('option', { value: '' }, t('Aucun chauffeur libre', 'No driver free'))]));
    if (offer.drivers.some((d) => d.id === kept)) driver.value = kept;
    const v = offer.vehicles.find((x) => x.id === vehicleId);
    const p = v && fits(v) ? priceOf(v) : null;
    const own = rate.value !== '' ? Number(rate.value) : null;
    clear(sum).append(...[h('span', {}, daysText(offer.days)), p && !rental ? h('b', {}, own != null ? `${fmtMoney(own * offer.days)}${t(' hors suppléments', ' before extras')}` : fmtMoney(p.total)) : null,
      v?.deposit ? h('span', {}, t(`caution ${fmtMoney(v.deposit)}`, `deposit ${fmtMoney(v.deposit)}`)) : null].filter(Boolean));
  }
  async function find() {
    const mine = ++turn;
    alert.classList.add('hidden');
    if (!from.value || !(to.value > from.value)) { offer = null; clear(cars).append(h('p', { class: 'muted small' }, t('Le retour vient après le départ.', 'The return comes after the departure.'))); clear(sum); return; }
    try {
      const res = await get(`${base}/availability?from=${from.value}&to=${to.value}${outside ? '&outside=1' : ''}${rental ? `&except=${rental.id}` : ''}`);
      if (mine !== turn) return;
      offer = res;
      draw();
    } catch (err) { if (mine === turn) showError(alert, err); }
  }
  from.addEventListener('change', () => { if (from.value && !(to.value > from.value)) to.value = `${addDays(from.value.slice(0, 10), 1)}${from.value.slice(10)}`; find(); });
  to.addEventListener('change', find);
  rate.addEventListener('input', draw);
  const key = newKey();
  const form = h('form', { id: 'rt-form', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    alert.classList.add('hidden');
    try {
      const own = rate.value === '' ? null : Number(rate.value);
      const special = rental ? own !== (rental.rate ?? null) : own != null;
      const body = { name: name.value.trim(), phone: phone.value(), email: email.value.trim(), notes: notes.value.trim(), destination: destination.value.trim(), from: from.value, to: to.value, vehicleId, withDriver, outside, ...(withDriver && driver.value ? { driverId: driver.value } : {}) };
      const send = rental ? (sign) => put(`${base}/rentals/${rental.id}`, { ...body, ...(special ? { rate: own } : {}), sign }) : (sign) => post(`${base}/rentals`, { ...body, rate: own, source: source.value(), clientKey: key, sign });
      const res = await signed('rental', special ? 'manager' : 'order', send, special ? {} : { title: t('Qui enregistre ?', 'Who is recording this?') });
      if (!res) return;
      m.close();
      toast(rental ? t('Location modifiée', 'Rental updated') : t(`${res.vehicleName} ${res.plate} réservé`, `${res.vehicleName} ${res.plate} booked`));
      done?.(res);
    } catch (err) { showError(alert, err); alert.scrollIntoView({ block: 'nearest' }); if (['vehicle_taken', 'driver_taken', 'no_driver'].includes(err.code)) find(); } finally { save.disabled = false; }
  } },
  h('div', { class: 'form-grid' }, field(t('Départ', 'Departure'), from), field(t('Retour', 'Return'), to), mode ? group(t('Conduite', 'Driving'), mode.el) : null, group(t('Trajet', 'Trip'), where.el)),
  group(t('Véhicule', 'Vehicle'), cars),
  h('div', { class: 'form-grid' }, driverField, field(t('Destination', 'Destination'), destination), field(t('Prix convenu par jour (facultatif)', 'Agreed price per day (optional)'), rate)), sum,
  h('div', { class: 'form-grid' }, field(t('Nom du client', 'Client’s name'), name), h('div', { class: 'field' }, h('span', { class: 'lbl' }, t('Téléphone', 'Phone')), phone.node), field(t('E-mail (facultatif)', 'Email (optional)'), email),
    rental ? null : group(t('Demande reçue', 'Request received'), source.el), field(t('Notes', 'Notes'), notes, 'wide')), alert);
  const m = openModal({ title: rental ? t(`Modifier la location ${rental.number}`, `Edit rental ${rental.number}`) : t('Nouvelle location', 'New rental'), iconName: 'car', wide: true, body: form, actions: [cancelBtn(() => m.close()), save] });
  await find();
}

/** Everything about one rental: the client, the vehicle, the bill, the deposit, and what can be done now. */
export async function openRental(ctx, id, done) {
  let s;
  try { s = await get(`${base}/rentals/${id}`); } catch (err) { return toastError(err); }
  const body = h('div', { class: 'ht-sheet' });
  const foot = h('div', { class: 'ht-foot' });
  const m = openModal({ title: s.customerName, iconName: 'car', wide: true, body, actions: [foot] });
  const refresh = async () => { done?.(); try { s = await get(`${base}/rentals/${id}`); draw(); } catch (err) { toastError(err); } };
  const desk = can(ctx, 'desk');
  const cash = can(ctx, 'cash');
  function draw() {
    const open = ['confirmed', 'ongoing', 'returned'].includes(s.status);
    const pay = s.prepay;
    const late = s.status === 'cancelled' && s.cancelReason === 'not_paid';
    const items = s.items.filter((i) => i.status !== 'cancelled');
    const doc = s.document ? `${docs().find(([k]) => k === s.document.kind)?.[1] || ''} ${s.document.number}` : '';
    const d = s.deposit;
    const step = (title, x, stage) => (!x ? null : h('section', {}, h('div', { class: 'mg-group-head' }, h('h3', {}, title)),
      h('div', { class: 'ht-infos' }, info(t('Compteur', 'Counter'), kmText(x.km)), info(t('Carburant', 'Fuel'), fuelText(x.fuel)), info(t('État du véhicule', 'State of the vehicle'), x.damages || t('Rien à signaler', 'Nothing to report'))), photoStrip(s, stage)));
    clear(body).append(...[
      h('div', { class: 'ht-tags' }, statusBadge(s), badge(s.number, 'grey'), badge(lbl(SOURCE[s.source]) || '', s.source === 'app' ? '' : 'grey'), s.overdue ? badge(t('Retour en retard', 'Late return'), 'danger') : null),
      s.waiting === 'check' ? h('div', { class: 'notice' }, icon('cash'), h('span', {}, t(`Le client dit avoir envoyé ${fmtMoney(s.total)} par ${providerName(pay.provider)}, référence ${pay.reference}. Regardez le SMS de l’opérateur.`, `The client says they sent ${fmtMoney(s.total)} by ${providerName(pay.provider)}, reference ${pay.reference}. Look at the operator’s SMS.`))) : null,
      s.waiting === 'client' ? h('div', { class: 'notice' }, icon('clock'), h('span', {}, t(`Le client n’a pas encore payé ses ${fmtMoney(s.total)}. Sans paiement avant ${fmtTime(s.holdUntil)}, la réservation tombe et le véhicule se libère.`, `The client has not paid ${fmtMoney(s.total)} yet. Without a payment by ${fmtTime(s.holdUntil)}, the booking drops and the vehicle is freed.`))) : null,
      late && pay?.status === 'late' ? h('div', { class: 'notice' }, icon('alert'), h('span', {}, t(`Le client dit avoir payé ${fmtMoney(s.total)} (référence ${pay.reference}) après la fin du délai, et le véhicule était déjà pris. Si l’argent est arrivé, rendez-le ou proposez un autre véhicule.`, `The client says they paid ${fmtMoney(s.total)} (reference ${pay.reference}) after the time ran out, and the vehicle was gone. If the money arrived, give it back or offer another vehicle.`))) : null,
      s.status === 'returned' ? h('div', { class: 'notice' }, icon('car'), h('span', {}, d?.status === 'held' ? t('Le véhicule est rentré. Ajoutez les dégâts ou le carburant à la note s’il y en a, puis rendez la caution.', 'The vehicle is back. Add damages or fuel to the bill if any, then give the deposit back.') : t('Le véhicule est rentré. Il reste à clôturer la location.', 'The vehicle is back. The rental can now be settled.'))) : null,
      h('div', { class: 'ht-infos' },
        info(t('Véhicule', 'Vehicle'), `${s.vehicleName} · ${s.plate}`), info(t('Dates', 'Dates'), `${dates(s)} · ${daysText(s.days)}`),
        s.phone ? info(t('Téléphone', 'Phone'), h('a', { href: `tel:${s.phone}` }, showPhone(s.phone))) : null,
        s.withDriver ? info(t('Chauffeur', 'Driver'), s.driverPhone ? h('a', { href: `tel:${s.driverPhone}` }, `${s.driverName} · ${showPhone(s.driverPhone)}`) : s.driverName || t('À choisir', 'To pick')) : info(t('Conduite', 'Driving'), t('Sans chauffeur', 'Without a driver')),
        info(t('Trajet', 'Trip'), [s.outside ? t('Hors de la ville', 'Out of the city') : t('Dans la ville', 'In the city'), s.destination].filter(Boolean).join(' · ')),
        info(t('Kilomètres compris', 'Kilometres included'), s.kmPerDay ? t(`${kmText(s.kmPerDay)} par jour, puis ${fmtMoney(s.kmExtra)} le km`, `${kmText(s.kmPerDay)} a day, then ${fmtMoney(s.kmExtra)} per km`) : t('Illimités', 'Unlimited')),
        info(t('Pièce d’identité', 'Identity document'), doc), info(t('Permis', 'Licence'), s.document?.licence), info('E-mail', s.email), info(t('Notes', 'Notes'), s.notes),
        s.status === 'cancelled' ? info(t('Annulé', 'Cancelled'), s.cancelledByClient ? t('Par le client', 'By the client') : late ? t('Pas payé à temps', 'Not paid in time') : s.cancelReason || fmtDateTime(s.closedAt)) : null),
      step(t('Au départ', 'At the departure'), s.start, 'start'), step(t('Au retour', 'At the return'), s.end, 'end'),
      d || (open && s.depositDue > 0) ? h('section', {}, h('div', { class: 'mg-group-head' }, h('h3', {}, t('La caution', 'The deposit'))),
        h('div', { class: 'ht-infos' }, info(d ? t('Reçue', 'Received') : t('À recevoir au départ', 'To receive at the departure'), fmtMoney(d ? d.amount : s.depositDue)),
          d?.status === 'settled' ? info(t('Rendue', 'Given back'), fmtMoney(d.amount - d.kept)) : null, d?.kept ? info(t('Gardée', 'Kept'), `${fmtMoney(d.kept)} · ${d.reason}`) : null)) : null,
      h('section', {}, h('div', { class: 'mg-group-head' }, h('h3', {}, t('La note', 'The bill'))),
        h('div', { class: 'ht-bill' }, ...items.map((i) => h('div', { class: 'ht-item' }, h('span', {}, `${fmtNum(i.qty)} × ${i.name}`, h('small', {}, `${fmtMoney(i.unitPrice)}${['rental', 'outside'].includes(i.kind) ? '' : ` · ${dayMonth((i.createdAt || '').slice(0, 10))}${i.by ? ` · ${i.by}` : ''}`}`)), h('b', {}, fmtMoney(i.qty * i.unitPrice)),
          open && boss(ctx) && desk && !['rental', 'outside'].includes(i.kind) ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': t(`Retirer ${i.name}`, `Remove ${i.name}`), onclick: () => removeExtra(i) }, icon('trash')) : null))),
        h('div', { class: 'totals' },
          s.discount?.amount ? h('div', { class: 'row' }, h('span', {}, cutLabel(s.discount)), h('span', {}, `− ${fmtMoney(s.discount.amount)}`)) : null,
          s.tax ? h('div', { class: 'row' }, h('span', {}, t('TVA', 'Tax')), h('span', {}, fmtMoney(s.tax))) : null,
          h('div', { class: 'row grand' }, h('span', {}, t('Total', 'Total')), h('span', {}, fmtMoney(s.total))),
          ...(s.paid || []).map((p) => h('div', { class: 'row small' }, h('span', {}, `${p.refund ? t('Rendu', 'Given back') : t('Payé', 'Paid')} · ${PROVIDERS.find(([k]) => k === p.provider)?.[1] || lbl(METHOD_LABEL[p.method])} · ${fmtDateTime(p.at)}`), h('span', {}, fmtMoney(p.amount)))),
          open || s.status === 'paid' ? h('div', { class: `row ht-due${s.due > 0 ? ' owes' : ''}` }, h('span', {}, s.due < 0 ? t('À rendre au client', 'To give back') : t('Reste à payer', 'Left to pay')), h('b', {}, fmtMoney(Math.abs(s.due)))) : null),
        open ? h('div', { class: 'gap ht-billacts' }, desk ? h('button', { class: 'btn btn-soft', type: 'button', onclick: () => extraForm(s, refresh) }, icon('plus'), t('Ajouter à la note', 'Add to the bill')) : null,
          boss(ctx) ? h('button', { class: 'btn', type: 'button', onclick: () => discountForm(s, refresh, { mod: 'rental', url: `${base}/rentals/${s.id}/discount`, title: t('Remise sur la location', 'Discount on the rental') }) }, icon('tag'), s.discount ? t('Changer la remise', 'Change the discount') : t('Remise', 'Discount')) : null) : null),
    ].filter(Boolean));
    const act = (label, run, cls = '', ic = null) => h('button', { class: `btn ${cls}`, type: 'button', onclick: run }, ic ? icon(ic) : null, label);
    const due = s.from.slice(0, 10) <= today() && s.to > nowAt();
    const held = d?.status === 'held';
    clear(foot).append(...[
      ['confirmed', 'ongoing', 'returned', 'paid'].includes(s.status) ? act(t('Contrat', 'Contract'), () => contract(ctx, s), '', 'doc') : null,
      desk && ['confirmed', 'ongoing'].includes(s.status) ? act(s.status === 'ongoing' ? t('Prolonger ou modifier', 'Extend or edit') : t('Modifier', 'Edit'), () => rentalForm(ctx, { rental: s, done: refresh }), '', 'edit') : null,
      desk && (s.waiting === 'client' || s.status === 'confirmed') ? act(t('Annuler', 'Cancel'), () => closeRental(s, 'cancel', refresh)) : null,
      desk && s.status === 'confirmed' && s.from <= nowAt() ? act(t('Non venu', 'No-show'), () => closeRental(s, 'no-show', refresh)) : null,
      cash && open && s.due > 0 ? act(t('Encaisser', 'Take a payment'), () => payForm(ctx, s, { done: refresh }), s.status === 'returned' && !held ? 'btn-primary' : 'btn-soft', 'cash') : null,
      cash && (s.status === 'pending' || late) ? act(s.waiting === 'check' ? t('Vérifier le paiement', 'Check the payment') : t('Paiement reçu', 'Payment received'), () => checkPayment(ctx, s, refresh), late ? '' : 'btn-primary', 'cash') : null,
      desk && s.status === 'confirmed' && due ? act(t('Remettre les clés', 'Hand over the keys'), () => startForm(ctx, s, refresh), 'btn-primary', 'key') : null,
      desk && s.status === 'ongoing' ? act(t('Retour du véhicule', 'Vehicle back'), () => returnForm(ctx, s, refresh), 'btn-primary', 'car') : null,
      cash && s.status === 'returned' && held ? act(t('Rendre la caution', 'Give the deposit back'), () => depositForm(ctx, s, refresh), 'btn-primary', 'cash') : null,
      cash && s.status === 'returned' && !held && s.due <= 0 ? act(t('Clôturer et facturer', 'Settle and invoice'), () => settle(ctx, s, () => { m.close(); done?.(); }), 'btn-primary', 'invoice') : null,
      s.invoiceId && !onScreen() ? act(t('Voir la facture', 'See the invoice'), () => printInvoice(ctx, s.invoiceId), 'btn-primary', 'invoice') : null,
    ].filter(Boolean));
    foot.parentNode?.classList.toggle('hidden', !foot.children.length);
  }
  async function removeExtra(i) {
    if (!await confirmDialog(t(`Retirer « ${i.name} » de la note ?`, `Remove “${i.name}” from the bill?`), { okLabel: t('Retirer', 'Remove') })) return;
    try { if (await signed('rental', 'manager', (sign) => post(`${base}/rentals/${s.id}/extras/${i.id}/cancel`, { sign }))) refresh(); } catch (err) { toastError(err); }
  }
  draw();
}

/** The pictures of a step, read one by one: they need the account, so no plain link. */
function photoStrip(s, stage) {
  const list = (s.photos || []).filter((p) => p.stage === stage);
  if (!list.length) return null;
  return h('div', { class: 'rt-photos' }, ...list.map((p) => {
    const box = h('button', { class: `rt-photo${p.kind === 'signature' ? ' sign' : ''}`, type: 'button', 'aria-label': p.kind === 'signature' ? t('Signature du client', 'Client’s signature') : t('Agrandir la photo', 'Enlarge the picture') }, icon('image'));
    get(`${base}/rentals/${s.id}/photos/${p.id}`).then(({ data }) => {
      clear(box).append(h('img', { src: data, alt: '' }));
      box.onclick = () => openModal({ title: p.kind === 'signature' ? t('Signature du client', 'Client’s signature') : `${s.vehicleName} · ${fmtDateTime(p.at)}`, wide: true, body: h('img', { class: 'rt-big', src: data, alt: '' }) });
    }, () => {});
    return box;
  }));
}

/** Takes pictures of the vehicle: each one is sent as soon as it is taken, and can be taken back. */
function photoTaker(s, stage) {
  const list = h('div', { class: 'rt-photos' });
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  const wrong = alertBox();
  const add = (id, data) => {
    const box = h('span', { class: 'rt-photo' }, h('img', { src: data, alt: '' }), h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('Enlever la photo', 'Remove the picture'), onclick: async () => {
      try { await del(`${base}/rentals/${s.id}/photos/${id}`); box.remove(); } catch (err) { showError(wrong, err); }
    } }, icon('close')));
    list.append(box);
  };
  for (const p of (s.photos || []).filter((x) => x.stage === stage && x.kind === 'photo')) get(`${base}/rentals/${s.id}/photos/${p.id}`).then(({ data }) => add(p.id, data), () => {});
  const btn = h('button', { class: 'btn btn-soft', type: 'button', onclick: () => input.click() }, icon('image'), t('Ajouter des photos', 'Add pictures'));
  input.onchange = async () => {
    const files = [...input.files];
    wrong.classList.add('hidden');
    btn.disabled = true;
    try {
      for (const file of files) {
        const image = await readImageField({ files: [file] }, { maxSide: 1200 });
        const res = await post(`${base}/rentals/${s.id}/photos`, { stage, data: image.data });
        add(res.photos.at(-1).id, image.data);
      }
    } catch (err) { showError(wrong, err); } finally { btn.disabled = false; input.value = ''; }
  };
  return h('div', { class: 'field' }, h('span', { class: 'lbl' }, t('Photos du véhicule (chaque côté, compteur, dégâts)', 'Pictures of the vehicle (each side, counter, damages)')), list, input, h('div', {}, btn), wrong);
}

/** Where the client signs with a finger. `data()` is null while nothing is drawn. */
function signaturePad() {
  const canvas = h('canvas', { class: 'rt-sign', width: 900, height: 280, 'aria-label': t('Signature du client', 'Client’s signature') });
  const g = canvas.getContext('2d');
  let drawn = false;
  let last = null;
  const wipe = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); drawn = false; };
  wipe();
  const spot = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * (canvas.width / r.width), (e.clientY - r.top) * (canvas.height / r.height)]; };
  canvas.onpointerdown = (e) => { canvas.setPointerCapture(e.pointerId); last = spot(e); };
  canvas.onpointermove = (e) => {
    if (!last) return;
    const p = spot(e);
    g.strokeStyle = '#17141f'; g.lineWidth = 5; g.lineCap = 'round';
    g.beginPath(); g.moveTo(...last); g.lineTo(...p); g.stroke();
    last = p; drawn = true;
  };
  canvas.onpointerup = canvas.onpointercancel = () => { last = null; };
  return { data: () => (drawn ? canvas.toDataURL('image/png') : null),
    el: h('div', { class: 'field' }, h('span', { class: 'lbl' }, t('Signature du client', 'Client’s signature')), canvas, h('div', { class: 'gap rt-signacts' }, h('small', { class: 'muted' }, t('Au doigt ou à la souris. Sinon, faites signer le contrat imprimé.', 'With a finger or the mouse. Otherwise, have the printed contract signed.')), h('button', { class: 'btn btn-sm', type: 'button', onclick: wipe }, t('Effacer', 'Clear')))) };
}
function fuelInput(value) {
  const el = h('input', { type: 'range', min: 0, max: 8, step: 1, value });
  const says = h('output', {}, fuelText(value));
  el.addEventListener('input', () => { says.textContent = fuelText(Number(el.value)); });
  return { el: h('div', { class: 'rt-fuel' }, el, says), value: () => Number(el.value) };
}

/** The keys: what was checked, the state of the vehicle, the deposit, the client's signature. */
async function startForm(ctx, row, done) {
  let s;
  try { s = await get(`${base}/rentals/${row.id}`); } catch (err) { return toastError(err); }
  const rules = s.conditions;
  const kind = choices(docs().filter(([k]) => k !== 'permit'), 'id');
  const number = h('input', { maxlength: 60, autocomplete: 'off' });
  const licence = h('input', { maxlength: 60, autocomplete: 'off' });
  const km = h('input', { type: 'number', inputmode: 'numeric', min: 0, value: s.vehicle?.mileage ?? '' });
  const fuel = fuelInput(8);
  const damages = h('textarea', { rows: 2, maxlength: 1000, placeholder: t('Rayures, chocs, pièces manquantes…', 'Scratches, dents, missing parts…') });
  const deposit = h('input', { type: 'number', inputmode: 'numeric', min: 0, step: 'any', value: s.depositDue });
  const how = moneyFields({ refund: true, label: t('Caution reçue par', 'Deposit received by') });
  const pad = signaturePad();
  const alert = alertBox();
  const go = h('button', { class: 'btn btn-primary btn-lg', type: 'submit', form: 'rt-start' }, icon('key'), t('Remettre les clés', 'Hand over the keys'));
  const m = openModal({ title: t(`Départ de ${s.customerName}`, `${s.customerName} leaves`), iconName: 'key', wide: true, body: h('form', { id: 'rt-start', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    alert.classList.add('hidden');
    go.disabled = true;
    try {
      const amount = s.depositDue > 0 ? Number(deposit.value) : 0;
      const less = amount < s.depositDue;
      const res = await signed('rental', less ? 'manager' : 'order', (sign) => post(`${base}/rentals/${s.id}/start`, { documentKind: kind.value(), documentNumber: number.value.trim(), licenceNumber: licence.value.trim(), km: km.value, fuel: fuel.value(), damages: damages.value.trim(),
        ...(s.depositDue > 0 ? { deposit: deposit.value, depositMethod: how.method(), depositReference: how.reference() } : {}), sign }), less ? {} : { title: t('Qui remet les clés ?', 'Who hands over the keys?') });
      if (!res) return;
      const ink = pad.data();
      if (ink) await post(`${base}/rentals/${s.id}/photos`, { stage: 'start', kind: 'signature', data: ink }).catch(toastError);
      m.close();
      toast(t(`${s.vehicleName} ${s.plate} est en location`, `${s.vehicleName} ${s.plate} is out`));
      if (amount > 0) cashDrawer(ctx.meta.company, [{ method: how.method(), amount }]);
      done?.();
    } catch (err) { showError(alert, err); alert.scrollIntoView({ block: 'nearest' }); } finally { go.disabled = false; }
  } },
  h('div', { class: 'ht-infos' }, info(t('Véhicule', 'Vehicle'), `${s.vehicleName} · ${s.plate}`), info(t('Retour prévu', 'Return planned'), `${when(s.to)} · ${daysText(s.days)}`), info(t('Reste à payer', 'Left to pay'), fmtMoney(Math.max(0, s.due)))),
  s.vehicle?.state === 'dirty' ? h('div', { class: 'notice' }, icon('broom'), h('span', {}, t('Ce véhicule est marqué « à nettoyer ». Passez-le à « Prêt » dans l’état du parc.', 'This vehicle is marked “to clean”. Set it to “Ready” in the fleet page.'))) : null,
  s.withDriver ? null : h('p', { class: 'muted' }, t(`Vérifiez les originaux : ${rules.minAge} ans au moins, permis depuis ${daysYears(rules.licenceYears)}.`, `Check the originals: at least ${rules.minAge}, licence held for ${rules.licenceYears} year(s).`)),
  group(t('Pièce d’identité', 'Identity document'), kind.el),
  h('div', { class: 'form-grid' }, field(t('Numéro de la pièce', 'Document number'), number), s.withDriver ? null : field(t('Numéro du permis', 'Licence number'), licence), field(t('Kilométrage au compteur', 'Mileage on the counter'), km), group(t('Carburant', 'Fuel'), fuel.el)),
  field(t('Dégâts déjà présents (facultatif)', 'Damages already there (optional)'), damages), photoTaker(s, 'start'),
  s.depositDue > 0 ? h('div', {}, field(t(`Caution reçue (${fmtMoney(s.depositDue)} prévus)`, `Deposit received (${fmtMoney(s.depositDue)} planned)`), deposit), how.el) : null,
  pad.el, alert), actions: [cancelBtn(() => m.close()), go] });
}
const daysYears = (n) => (n > 1 ? `${n} ans` : n === 1 ? '1 an' : 'peu importe quand');

/** The vehicle is back: counter, fuel, damages. Late days and extra kilometres go on the bill by themselves. */
async function returnForm(ctx, row, done) {
  let s;
  try { s = await get(`${base}/rentals/${row.id}`); } catch (err) { return toastError(err); }
  const km = h('input', { type: 'number', inputmode: 'numeric', min: s.start.km, value: '' });
  const fuel = fuelInput(s.start.fuel);
  const damages = h('textarea', { rows: 2, maxlength: 1000 });
  const pad = signaturePad();
  // Same count as the server: whole days of 24 hours, an hour of grace.
  const real = Math.max(1, Math.ceil((Date.parse(`${nowAt()}Z`) - Date.parse(`${s.from}Z`) - 3600e3) / 864e5));
  const bill = real < s.days ? choices([['planned', t(`Les ${s.days} jours prévus`, `The ${s.days} days planned`)], ['real', t(`${daysText(real)} seulement`, `Only ${daysText(real)}`)]], 'planned') : null;
  const late = real > s.days ? choices([[true, t('Facturer le retard', 'Bill the delay')], [false, t('En faire cadeau', 'Waive it')]], true) : null;
  const over = h('p', { class: 'ht-sum', role: 'status' });
  const alert = alertBox();
  km.addEventListener('input', () => {
    const run = Number(km.value) - s.start.km;
    const extra = s.kmPerDay ? Math.max(0, run - s.kmPerDay * Math.max(s.days, real)) : 0;
    clear(over).append(...(run > 0 ? [h('span', {}, t(`${kmText(run)} parcourus`, `${kmText(run)} driven`)), extra ? h('em', {}, t(`${kmText(extra)} en plus : ${fmtMoney(extra * s.kmExtra)}`, `${kmText(extra)} in excess: ${fmtMoney(extra * s.kmExtra)}`)) : null].filter(Boolean) : []));
  });
  const go = h('button', { class: 'btn btn-primary btn-lg', type: 'submit', form: 'rt-return' }, icon('check'), t('Véhicule rendu', 'Vehicle returned'));
  const m = openModal({ title: t(`Retour de ${s.customerName}`, `${s.customerName} returns`), iconName: 'car', wide: true, body: h('form', { id: 'rt-return', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    alert.classList.add('hidden');
    go.disabled = true;
    try {
      const gift = bill?.value() === 'real' || late?.value() === false;
      const res = await signed('rental', gift ? 'manager' : 'order', (sign) => post(`${base}/rentals/${s.id}/return`, { km: km.value, fuel: fuel.value(), damages: damages.value.trim(), ...(bill ? { bill: bill.value() } : {}), ...(late ? { late: late.value() } : {}), sign }), gift ? {} : { title: t('Qui reçoit le véhicule ?', 'Who takes the vehicle back?') });
      if (!res) return;
      const ink = pad.data();
      if (ink) await post(`${base}/rentals/${s.id}/photos`, { stage: 'end', kind: 'signature', data: ink }).catch(toastError);
      m.close();
      toast(t(`${s.vehicleName} ${s.plate} est rentré`, `${s.vehicleName} ${s.plate} is back`));
      done?.();
      if (!document.querySelector('.modal-overlay')) openRental(ctx, s.id, done);
    } catch (err) { showError(alert, err); alert.scrollIntoView({ block: 'nearest' }); } finally { go.disabled = false; }
  } },
  h('div', { class: 'ht-infos' }, info(t('Véhicule', 'Vehicle'), `${s.vehicleName} · ${s.plate}`), info(t('Retour prévu', 'Return planned'), when(s.to)), info(t('Au départ', 'At the departure'), `${kmText(s.start.km)} · ${fuelText(s.start.fuel)}`), info(t('Dégâts notés au départ', 'Damages noted at the departure'), s.start.damages)),
  s.overdue ? h('div', { class: 'notice' }, icon('clock'), h('span', {}, real > s.days ? t(`Retour en retard de ${daysText(real - s.days)}.`, `Back ${daysText(real - s.days)} late.`) : t('Retour en retard, sans jour de plus à facturer.', 'Late, with no extra day to bill.'))) : null,
  h('div', { class: 'form-grid' }, field(t('Kilométrage au compteur', 'Mileage on the counter'), km), group(t('Carburant', 'Fuel'), fuel.el)), over,
  bill ? group(t('Retour en avance. À facturer :', 'Back early. To bill:'), bill.el) : null, late ? group(t('Retard', 'Delay'), late.el) : null,
  field(t('Dégâts constatés (facultatif)', 'Damages found (optional)'), damages), photoTaker(s, 'end'), pad.el, alert), actions: [cancelBtn(() => m.close()), go] });
}

/** The deposit goes back, whole or less what is still due. */
function depositForm(ctx, s, done) {
  const most = Math.min(s.deposit.amount, Math.max(0, s.due));
  const keep = h('input', { type: 'number', inputmode: 'numeric', min: 0, max: most, step: 'any', value: most });
  const reason = h('input', { maxlength: 200, autocomplete: 'off', placeholder: t('Rayure portière, carburant…', 'Scratched door, fuel…') });
  const reasonField = field(t('Motif, montré au client', 'Reason, shown to the client'), reason);
  const how = moneyFields({ refund: true });
  const back = h('b', {});
  const alert = alertBox();
  const draw = () => { const k = Number(keep.value) || 0; back.textContent = fmtMoney(Math.max(0, s.deposit.amount - k)); reasonField.classList.toggle('hidden', !(k > 0)); how.el.classList.toggle('hidden', !(s.deposit.amount - k > 0)); };
  keep.addEventListener('input', draw);
  draw();
  const go = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    alert.classList.add('hidden');
    go.disabled = true;
    try {
      const k = Number(keep.value) || 0;
      const res = await signed('rental', k > 0 ? 'manager' : 'cash', (sign) => post(`${base}/rentals/${s.id}/deposit`, { keep: k, reason: reason.value.trim(), method: how.method(), reference: how.reference(), sign }));
      if (!res) return;
      m.close();
      toast(t('Caution réglée', 'Deposit settled'));
      if (how.method() === 'cash' && s.deposit.amount > k) cashDrawer(ctx.meta.company, [{ method: 'cash', amount: s.deposit.amount - k }]);
      done?.();
    } catch (err) { showError(alert, err); } finally { go.disabled = false; }
  } }, t('C’est rendu', 'Given back'));
  const m = openModal({ title: t('Rendre la caution', 'Give the deposit back'), iconName: 'cash', body: h('div', {},
    h('div', { class: 'ht-infos' }, info(t('Caution reçue', 'Deposit received'), fmtMoney(s.deposit.amount)), info(t('Reste à payer sur la note', 'Left to pay on the bill'), fmtMoney(Math.max(0, s.due)))),
    most > 0 ? field(t('À garder pour payer la note', 'To keep to pay the bill'), keep) : h('p', { class: 'muted' }, t('La note est réglée : la caution se rend en entier. Pour garder une somme, ajoutez d’abord les dégâts ou le carburant à la note.', 'The bill is settled: the whole deposit goes back. To keep some, add the damages or the fuel to the bill first.')),
    reasonField, h('div', { class: 'pp-expected' }, h('span', {}, t('À rendre au client', 'To give back')), back), how.el, alert), actions: [cancelBtn(() => m.close()), go] });
}

/** Settled: the invoice. Money paid in excess (back early) is given back first. */
async function settle(ctx, s, done) {
  const finish = (res) => {
    toast(res.invoice ? t(`Location terminée, facture ${res.invoice.number}`, `Rental done, invoice ${res.invoice.number}`) : t('Location terminée', 'Rental done'));
    done?.();
    if (res.invoice) giveReceipt(invoiceReceipt(res.invoice), ctx.meta.company, { title: t('Facture', 'Invoice'), phone: s.phone, logoUrl: receiptLogo(ctx.meta.company, 'rental') });
  };
  const send = (more, purpose) => signed('rental', purpose, (sign) => post(`${base}/rentals/${s.id}/close`, { ...more, sign }));
  if (s.due >= 0) { try { const res = await send({}, 'cash'); if (res) finish(res); } catch (err) { toastError(err); } return; }
  const how = moneyFields({ refund: true });
  const wrong = alertBox();
  const w = openModal({ title: t('Rendre l’argent au client', 'Give the money back'), iconName: 'cash', body: h('div', {}, h('div', { class: 'pp-expected' }, h('span', {}, t('À rendre', 'To give back')), h('b', {}, fmtMoney(-s.due))), how.el, wrong),
    actions: [cancelBtn(() => w.close()), h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
      try { const res = await send({ refundMethod: how.method(), refundReference: how.reference() }, 'manager'); if (res) { w.close(); finish(res); } } catch (err) { showError(wrong, err); }
    } }, t('C’est rendu', 'Given back'))] });
}

/** The money of a booking made in the app: is it on the company's account? Only then is it booked. */
function checkPayment(ctx, s, done) {
  const p = s.prepay;
  const said = s.waiting === 'check';
  const how = choices(['mobile', 'cash', 'card', 'transfer'].map((k) => [k, lbl(METHOD_LABEL[k])]), 'mobile');
  const alert = alertBox();
  const send = async (action, btn) => {
    alert.classList.add('hidden');
    btn.disabled = true;
    try {
      const res = await signed('rental', 'cash', (sign) => post(`${base}/rentals/${s.id}/payment`, { action, ...(action === 'confirm' ? { method: how.value() } : {}), sign }), { title: t('Qui a vérifié le paiement ?', 'Who checked the payment?') });
      if (!res) return;
      m.close();
      toast(action === 'confirm' ? t('Location confirmée. Le client le voit dans son appli.', 'Rental confirmed. The client sees it in their app.') : t('Le client est prévenu : il peut vérifier ou recommencer.', 'The client is told: they can check or try again.'));
      if (action === 'confirm') cashDrawer(ctx.meta.company, [{ method: how.value(), amount: s.total }]);
      done?.();
    } catch (err) { showError(alert, err); } finally { btn.disabled = false; }
  };
  const yes = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => send('confirm', yes) }, icon('check'), t('Paiement reçu', 'Payment received'));
  const no = said ? h('button', { class: 'btn', type: 'button', onclick: () => send('reject', no) }, t('Pas reçu', 'Not received')) : null;
  const m = openModal({ title: t('Paiement de la location', 'Payment of the rental'), iconName: 'cash', body: h('div', {},
    h('div', { class: 'pp-expected' }, h('span', {}, `${s.customerName} · ${s.vehicleName}`), h('b', {}, fmtMoney(s.total))),
    p ? h('div', { class: 'ht-infos' }, info(t('Opérateur', 'Operator'), providerName(p.provider)), info(t('Référence', 'Reference'), p.reference), info(t('Téléphone', 'Phone'), showPhone(s.phone))) : null,
    h('p', { class: 'muted' }, said ? t('Regardez le SMS de l’opérateur : même montant, même référence.', 'Look at the operator’s SMS: same amount, same reference.') : t('Le client ne l’a pas encore dit dans son appli. Confirmez seulement si vous avez bien l’argent.', 'The client has not said so in their app yet. Confirm only if you do have the money.')),
    said ? null : group(t('Mode de paiement', 'Payment method'), how.el), alert), actions: [no || cancelBtn(() => m.close()), yes] });
}

/** Something to add to the bill: a damage, the missing fuel, an extra of the company. */
async function extraForm(s, done) {
  let products = [];
  try { products = (await get(`${base}/products`)).filter((p) => p.available).sort((a, b) => a.name.localeCompare(b.name)); } catch (err) { return toastError(err); }
  const words = s.status === 'returned' ? [t('Dégâts', 'Damages'), t('Carburant manquant', 'Missing fuel')] : [];
  let chosen = words[0] ? `w:${words[0]}` : products[0]?.id || '';
  const qty = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 500, value: 1 });
  const name = h('input', { maxlength: 80, autocomplete: 'off', value: words[0] || '' });
  const price = h('input', { type: 'number', inputmode: 'numeric', min: 0, step: 'any' });
  const own = h('div', { class: 'form-grid' }, field(t('Ce que c’est', 'What it is'), name), field(t('Prix', 'Price'), price));
  const list = h('div', { class: 'ht-pick', role: 'radiogroup' });
  const isOwn = () => !chosen || chosen.startsWith('w:');
  const draw = () => {
    clear(list).append(...[...words.map((w) => [`w:${w}`, w, t('prix à écrire', 'price to write')]), ...products.map((p) => [p.id, p.name, fmtMoney(p.price)]), ['', t('Autre chose', 'Something else'), t('à écrire', 'to write')]].map(([id, a, b]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(id === chosen), class: id === chosen ? 'on' : '', onclick: () => { chosen = id; name.value = id.startsWith('w:') ? id.slice(2) : ''; draw(); } }, h('b', {}, a), h('span', {}, b))));
    own.classList.toggle('hidden', !isOwn());
  };
  draw();
  const alert = alertBox();
  const go = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    alert.classList.add('hidden');
    go.disabled = true;
    try {
      const what = isOwn() ? { name: name.value.trim(), price: Number(price.value) } : { productId: chosen };
      if (!await signed('rental', 'order', (sign) => post(`${base}/rentals/${s.id}/extras`, { ...what, qty: Number(qty.value), sign }), { title: t('Qui ajoute ?', 'Who is adding this?') })) return;
      m.close();
      toast(t('Ajouté à la note', 'Added to the bill'));
      done?.();
    } catch (err) { showError(alert, err); } finally { go.disabled = false; }
  } }, t('Ajouter à la note', 'Add to the bill'));
  const m = openModal({ title: t('Ajouter à la note', 'Add to the bill'), iconName: 'plus', body: h('div', {}, list, own, field(t('Quantité', 'Quantity'), qty), alert), actions: [cancelBtn(() => m.close()), go] });
}

function payForm(ctx, s, { done } = {}) {
  const { due } = s;
  const amount = h('input', { type: 'number', inputmode: 'numeric', min: 0, step: 'any', value: due });
  const how = moneyFields();
  const says = h('p', { class: 'ht-sum', role: 'status' });
  const alert = alertBox();
  const key = newKey();
  const draw = () => {
    const n = Number(amount.value) || 0;
    clear(says).append(n > due ? (how.method() === 'cash' ? h('span', {}, t(`À rendre : ${fmtMoney(n - due)}`, `Change: ${fmtMoney(n - due)}`)) : h('em', {}, t('C’est plus que le reste à payer.', 'This is more than what is left to pay.'))) : n < due ? h('span', {}, t(`Il restera ${fmtMoney(due - n)}`, `${fmtMoney(due - n)} will be left`)) : h('span', {}, t('La note sera réglée', 'The bill will be settled')));
  };
  amount.addEventListener('input', draw);
  how.el.addEventListener('change', draw);
  draw();
  const go = h('button', { class: 'btn btn-primary btn-lg', type: 'submit', form: 'rt-pay' }, t('Encaisser', 'Take the payment'));
  const m = openModal({ title: t(`Encaisser, ${s.vehicleName}`, `Payment, ${s.vehicleName}`), iconName: 'cash', body: h('form', { id: 'rt-pay', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    alert.classList.add('hidden');
    try {
      const given = Number(amount.value);
      const payments = [{ ...how.value(), amount: given }];
      const res = await signed('rental', 'cash', (sign) => post(`${base}/rentals/${s.id}/pay`, { payments, clientKey: key, sign }));
      if (!res) return;
      m.close();
      toast(res.change > 0 ? t(`Encaissé. Rendez ${fmtMoney(res.change)}`, `Received. Give back ${fmtMoney(res.change)}`) : t('Paiement enregistré', 'Payment recorded'));
      cashDrawer(ctx.meta.company, payments);
      giveReceipt(partialReceipt(res.rental, [{ ...payments[0], amount: given - (res.change || 0) }], Math.max(0, res.rental.due)), ctx.meta.company, { phone: s.phone, logoUrl: receiptLogo(ctx.meta.company, 'rental') });
      done?.();
    } catch (err) { showError(alert, err); } finally { go.disabled = false; }
  } }, h('div', { class: 'pp-expected' }, h('span', {}, t('Reste à payer', 'Left to pay')), h('b', {}, fmtMoney(due))), field(t('Montant reçu', 'Amount received'), amount), how.el, says, alert), actions: [cancelBtn(() => m.close()), go] });
}

/** Cancelled, or never came: the reason, and what is given back by the company's own rule. */
function closeRental(s, what, done) {
  const no = what === 'no-show';
  const paid = s.paidAmount || 0;
  const reason = h('input', { maxlength: 200, autocomplete: 'off' });
  const refund = h('input', { type: 'number', inputmode: 'numeric', min: 0, max: paid, step: 'any', value: no ? 0 : paid });
  const how = moneyFields({ refund: true });
  const alert = alertBox();
  const show = () => how.el.classList.toggle('hidden', !(Number(refund.value) > 0));
  refund.addEventListener('input', show);
  show();
  const go = h('button', { class: 'btn btn-danger', type: 'button', onclick: async () => {
    alert.classList.add('hidden');
    go.disabled = true;
    try {
      const back = paid > 0 ? Number(refund.value || 0) : null;
      const res = await signed('rental', back > 0 ? 'manager' : 'order', (sign) => post(`${base}/rentals/${s.id}/${what}`, { reason: reason.value.trim(), ...(back == null ? {} : { refund: back, refundMethod: how.method(), refundReference: how.reference() }), sign }), back > 0 ? {} : { title: t('Qui annule ?', 'Who is cancelling?') });
      if (!res) return;
      m.close();
      toast(t('Le véhicule est de nouveau libre', 'The vehicle is free again'));
      done?.();
    } catch (err) { showError(alert, err); } finally { go.disabled = false; }
  } }, no ? t('Marquer non venu', 'Mark as no-show') : t('Annuler la location', 'Cancel the rental'));
  const m = openModal({ title: no ? t(`${s.customerName} n’est pas venu`, `${s.customerName} did not come`) : t('Annuler la location', 'Cancel the rental'), iconName: 'close',
    body: h('div', {}, h('p', {}, `${s.customerName} · ${s.vehicleName} ${s.plate} · ${dates(s)}.${s.byApp ? ` ${t('Le client le verra dans son appli.', 'The client will see it in their app.')}` : ''}`), field(t('Motif (facultatif)', 'Reason (optional)'), reason),
      paid > 0 ? h('div', {}, h('p', {}, t(`Le client a payé ${fmtMoney(paid)}.`, `The client paid ${fmtMoney(paid)}.`)), s.conditions?.policy ? h('p', { class: 'muted' }, t(`Votre règle : ${s.conditions.policy}`, `Your rule: ${s.conditions.policy}`)) : null, field(t('Montant à rendre', 'Amount to give back'), refund), how.el) : null, alert),
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Garder', 'Keep')), go] });
}

/** The rental contract, to print or to read before signing. */
async function contract(ctx, s) {
  const c = ctx.meta.company;
  const r = s.conditions || await get(`${base}/settings`);
  const ink = (s.photos || []).find((p) => p.kind === 'signature' && p.stage === 'start');
  let sign = null;
  if (ink) { try { sign = (await get(`${base}/rentals/${s.id}/photos/${ink.id}`)).data; } catch { /* printed without it */ } }
  const line = (label, value) => (value ? h('tr', {}, h('td', {}, label), h('td', { class: 'right' }, value)) : null);
  const part = (title, ...rows) => [h('h4', {}, title), h('table', {}, h('tbody', {}, ...rows.filter(Boolean)))];
  openModal({ title: t(`Contrat de location ${s.number}`, `Rental contract ${s.number}`), wide: true, body: h('div', { class: 'invoice' },
    h('h3', {}, t('Contrat de location de véhicule', 'Vehicle rental contract')), h('p', {}, [`${s.number}`, c.name, c.address, showPhone(c.phone)].filter(Boolean).join(' · ')),
    ...part(t('Le client', 'The client'), line(t('Nom', 'Name'), s.customerName), line(t('Téléphone', 'Phone'), showPhone(s.phone)), line(t('Pièce d’identité', 'Identity document'), s.document?.number), line(t('Permis de conduire', 'Driving licence'), s.document?.licence)),
    ...part(t('Le véhicule', 'The vehicle'), line(t('Véhicule', 'Vehicle'), `${s.vehicleName} · ${s.plate}`), line(t('Chauffeur', 'Driver'), s.withDriver ? s.driverName : t('Sans chauffeur', 'Without a driver')), line(t('Au départ', 'At the departure'), s.start ? `${kmText(s.start.km)} · ${t('carburant', 'fuel')} ${fuelText(s.start.fuel)}` : null), line(t('Dégâts déjà présents', 'Damages already there'), s.start?.damages)),
    ...part(t('La location', 'The rental'), line(t('Du', 'From'), `${fmtDate(s.from.slice(0, 10))} ${hour(s.from)}`), line(t('Au', 'To'), `${fmtDate(s.to.slice(0, 10))} ${hour(s.to)}`), line(t('Trajet', 'Trip'), [s.outside ? t('Hors de la ville', 'Out of the city') : t('Dans la ville', 'In the city'), s.destination].filter(Boolean).join(' · ')),
      line(t('Total', 'Total'), fmtMoney(s.total)), line(t('Caution', 'Deposit'), fmtMoney(s.deposit?.amount ?? s.depositDue)), line(t('Kilomètres compris', 'Kilometres included'), s.kmPerDay ? t(`${kmText(s.kmPerDay)} par jour, puis ${fmtMoney(s.kmExtra)} le km`, `${kmText(s.kmPerDay)} a day, then ${fmtMoney(s.kmExtra)} per km`) : t('Illimités', 'Unlimited'))),
    r.fuelRule || r.policy ? h('p', {}, [r.fuelRule, r.policy].filter(Boolean).join(' ')) : null,
    h('div', { class: 'rt-signs' }, h('div', {}, h('small', {}, t('Le loueur', 'The company'))), h('div', {}, h('small', {}, t('Le client', 'The client')), sign ? h('img', { src: sign, alt: '' }) : null))),
  actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: () => window.print() }, icon('print'), t('Imprimer', 'Print'))] });
}

/* ============================================================================
   The vehicles: ready, to clean, broken down
   ============================================================================ */
async function garage(ctx) {
  const { content, ctl } = ctx;
  let filter = 'todo';
  let rows = [];
  let drawn = '';
  const segs = h('div', { class: 'segmented' });
  const host = h('div', {}, loading());
  const act = can(ctx, 'desk') || can(ctx, 'manage');
  content.append(pageHead(t('État du parc', 'Fleet')), h('div', { class: 'mg-stack' }, h('div', { class: 'mg-tools' }, segs), host));
  const FILTERS = [['todo', t('À nettoyer', 'To clean'), (v) => v.state === 'dirty'], ['all', t('Tous', 'All'), () => true], ['away', t('Loués', 'Rented out'), (v) => !!v.client], ['out', t('En panne', 'Broken down'), (v) => v.state === 'out']];
  async function set(v, to, more = {}, btn) {
    if (btn) btn.disabled = true;
    try { await post(`${base}/vehicles/${v.id}/state`, { state: to, ...more }); await load(); return true; } catch (err) { toastError(err); if (btn) btn.disabled = false; return false; }
  }
  function outForm(v) {
    const note = h('input', { maxlength: 200, autocomplete: 'off', placeholder: t('Panne moteur, accident…', 'Engine trouble, accident…') });
    const until = h('input', { type: 'date', min: addDays(today(), 1) });
    const m = openModal({ title: t(`${v.name} ${v.plate || ''} en panne`, `${v.name} ${v.plate || ''} broken down`), iconName: 'alert', body: h('div', {}, h('p', { class: 'muted' }, t('Il ne pourra plus être loué, ni ici ni dans l’appli.', 'It can no longer be rented, here or in the app.')), field(t('Raison', 'Reason'), note), field(t('Reprise le (vide : on ne sait pas encore)', 'Back on (empty: not known yet)'), until)),
      actions: [cancelBtn(() => m.close()), h('button', { class: 'btn btn-danger', type: 'button', onclick: async () => { if (await set(v, 'out', { note: note.value.trim(), until: until.value || null })) m.close(); } }, t('Mettre en panne', 'Mark as down'))] });
  }
  function card(v) {
    const btn = (label, to, cls = '') => h('button', { class: `btn ${cls}`, type: 'button', onclick: (e) => set(v, to, {}, e.currentTarget) }, label);
    const acts = { dirty: btn(t('Prêt', 'Ready'), 'ready', 'btn-primary'), ready: btn(t('À nettoyer', 'To clean'), 'dirty'), out: btn(t('Réparé', 'Repaired'), 'dirty', 'btn-soft') }[v.state];
    return h('div', { class: `card ht-clean ${v.state}` }, h('div', { class: 'ht-clean-top' }, h('b', { class: 'rt-name' }, v.name), carBadge(v)), h('small', {}, [v.plate, v.mileage != null ? kmText(v.mileage) : null].filter(Boolean).join(' · ')),
      h('div', { class: 'ht-tags' }, ...paperBadges(v.papers, v)),
      v.client ? h('small', {}, t(`${v.client}, retour ${when(v.backAt)}`, `${v.client}, back ${when(v.backAt)}`)) : v.stateNote || v.outUntil ? h('small', {}, [v.stateNote, v.outUntil ? t(`reprise le ${dm(v.outUntil)}`, `back on ${dm(v.outUntil)}`) : null].filter(Boolean).join(' · ')) : null,
      act && !v.client ? h('div', { class: 'gap ht-clean-acts' }, acts, v.state !== 'out' ? h('button', { class: 'icon-btn', type: 'button', title: t('En panne', 'Broken down'), 'aria-label': t(`Mettre ${v.name} ${v.plate} en panne`, `Mark ${v.name} ${v.plate} as down`), onclick: () => outForm(v) }, icon('alert')) : null) : null);
  }
  function draw() {
    clear(segs).append(...FILTERS.map(([k, label, keep]) => { const n = rows.filter(keep).length; return h('button', { class: `seg${k === filter ? ' on' : ''}${k === 'todo' && n ? ' alert' : ''}`, type: 'button', 'aria-pressed': String(k === filter), onclick: () => { filter = k; draw(); } }, label, h('small', {}, String(n))); }));
    const list = rows.filter(FILTERS.find(([k]) => k === filter)[2]).sort((a, b) => a.name.localeCompare(b.name));
    clear(host).append(list.length ? h('div', { class: 'ht-cleans' }, ...list.map(card)) : h('div', { class: 'card' }, empty(!rows.length ? t('Aucun véhicule pour l’instant.', 'No vehicles yet.') : filter === 'todo' ? t('Tous les véhicules sont propres.', 'Every vehicle is clean.') : t('Rien ici.', 'Nothing here.'), rows.length && filter === 'todo' ? 'check' : 'car')));
  }
  async function load() {
    try {
      const next = await get(`${base}/vehicles`);
      if (JSON.stringify(next) === drawn) return;
      if (!drawn && !next.some((v) => v.state === 'dirty')) filter = 'all';
      drawn = JSON.stringify(next);
      rows = next;
      draw();
    } catch (err) { if (!drawn) clear(host).append(empty(err.message)); }
  }
  await load();
  ctl.every(() => { if (!document.hidden && !document.querySelector('.modal-overlay')) load(); }, 15000);
}

/* ============================================================================
   Till: what is left to collect, the day's money, and the deposits apart
   ============================================================================ */
async function till(ctx) {
  const { content, ctl } = ctx;
  const day = h('input', { type: 'date', value: serviceDay(0), 'aria-label': t('Date de clôture', 'Closing date'), onchange: () => closing() });
  const top = h('div', {});
  const list = h('div', {}, loading());
  const cards = h('div', { class: 'acc-two till-day' });
  let closed = null;
  let drawn = '';
  const byMethod = (o) => Object.entries(o || {}).filter(([, v]) => v).map(([k, v]) => `${lbl(METHOD_LABEL[k])} ${fmtMoney(v)}`).join(' · ') || t('Aucune', 'None');
  const print = h('button', { class: 'btn', type: 'button', onclick: () => closed && openModal({ title: t(`Clôture du ${fmtDate(closed.date)}`, `Cash closing ${fmtDate(closed.date)}`),
    body: h('div', { class: 'invoice' }, h('p', {}, `${t('Total encaissé', 'Total collected')} : ${fmtMoney(closed.total)} · ${closed.count} ${t('paiements', 'payments')}`),
      h('table', {}, h('tbody', {}, ...Object.entries(closed.byMethod).map(([k, v]) => h('tr', {}, h('td', {}, lbl(METHOD_LABEL[k])), h('td', { class: 'right' }, fmtMoney(v)))),
        h('tr', {}, h('td', {}, t('Cautions reçues (hors ventes)', 'Deposits received (not sales)')), h('td', { class: 'right' }, byMethod(closed.deposits.received))), h('tr', {}, h('td', {}, t('Cautions rendues', 'Deposits given back')), h('td', { class: 'right' }, byMethod(closed.deposits.returned))))), ...closingTables(closed)),
    actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: () => window.print() }, icon('print'), t('Imprimer', 'Print'))] }) }, icon('print'), t('Imprimer la clôture', 'Print the closing'));
  content.append(pageHead(t('Caisse', 'Cashier'), onScreen() ? null : day, onScreen() ? null : print), top, h('section', { class: 'mg-stack' }, h('h3', { class: 'ht-h' }, t('À encaisser', 'To collect')), list), cards);
  const refresh = () => { load(); closing(); };
  async function load() {
    try {
      const { rows } = await get(`${base}/rentals`);
      const due = rows.filter((s) => s.due > 0 && ['ongoing', 'returned'].includes(s.status)).sort((a, b) => a.to.localeCompare(b.to));
      if (JSON.stringify(due) === drawn) return;
      drawn = JSON.stringify(due);
      clear(list).append(due.length ? listRows(due.map((s) => ({ ...rentalRow(ctx, s, refresh), actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: () => payForm(ctx, s, { done: refresh }) }, t('Encaisser', 'Collect'))] })))
        : h('div', { class: 'card' }, empty(t('Toutes les locations en cours sont payées.', 'Every rental under way is paid.'), 'check')));
    } catch (err) { if (!drawn) clear(list).append(empty(err.message)); }
  }
  async function closing() {
    if (onScreen()) return; // the day's figures stay with the manager
    try {
      const c = await get(`${base}/closing?date=${day.value}`);
      closed = c;
      clear(top).append(hero({ label: c.date === serviceDay(0) ? t('Encaissé aujourd’hui', 'Collected today') : t(`Encaissé, ${longDay(c.date).toLowerCase()}`, `Collected, ${longDay(c.date)}`), value: fmtMoney(c.total),
        side: [...Object.entries(c.byMethod).filter(([, v]) => v).map(([k, v]) => ({ label: lbl(METHOD_LABEL[k]), value: fmtMoney(v) })), { label: t('Encaissements', 'Payments'), value: c.count }] }));
      clear(cards).append(h('div', { class: 'card' }, cardHead('cash', t('Espèces à remettre', 'Cash to hand over')), h('p', { class: 'muted small' }, t('Cautions en espèces comprises.', 'Cash deposits included.')), tillList(base, c.date, c.till, closing)),
        h('div', { class: 'card' }, cardHead('key', t('Cautions, hors ventes', 'Deposits, not sales')), h('div', { class: 'ht-infos' }, info(t('Reçues ce jour', 'Received that day'), byMethod(c.deposits.received)), info(t('Rendues ce jour', 'Given back that day'), byMethod(c.deposits.returned)), info(t('Gardées en ce moment', 'Held now'), fmtMoney(c.deposits.held)))),
        h('div', { class: 'card' }, cardHead('users', t('Ventes par personne', 'Sales per person')), salesList(c.sales)));
    } catch (err) { toastError(err); }
  }
  await Promise.all([load(), closing()]);
  ctl.every(() => { if (!document.hidden && !document.querySelector('.modal-overlay')) load(); }, 15000);
}

/* ============================================================================
   Reports: how much the vehicles were out, and what each one brings in
   ============================================================================ */
async function reports(ctx) {
  const { content } = ctx;
  const from = h('input', { type: 'date', 'aria-label': t('Du', 'From'), value: serviceDay(-29) });
  const to = h('input', { type: 'date', 'aria-label': t('Au', 'To'), value: serviceDay(0) });
  const out = h('div', { class: 'stack' }, loading());
  let shown = null;
  const range = dateRange(from, to, () => { segs.forEach((x) => x.classList.remove('on')); load(); });
  const segs = [[t('7 jours', '7 days'), -6], [t('30 jours', '30 days'), -29], [t('Ce mois', 'This month'), null]].map(([label, a]) => h('button', { class: `seg${a === -29 ? ' on' : ''}`, type: 'button', onclick: (e) => {
    from.value = a === null ? `${serviceDay().slice(0, 7)}-01` : serviceDay(a);
    to.value = serviceDay(0);
    range.update();
    segs.forEach((x) => x.classList.toggle('on', x === e.currentTarget));
    load();
  } }, label));
  content.append(pageHead(t('Rapports', 'Reports'), h('button', { class: 'btn', type: 'button', onclick: exportCsv }, icon('doc'), t('Exporter CSV', 'Export CSV'))), h('div', { class: 'toolbar' }, h('div', { class: 'segmented' }, ...segs), range), out);
  async function load() {
    try {
      const q = `from=${from.value}&to=${to.value}`;
      const [u, r] = await Promise.all([get(`${base}/usage?${q}`), get(`${base}/reports?${q}`)]);
      shown = u;
      const label = (d) => ({ label: dayMonth(d.date), title: longDay(d.date) });
      clear(out).append(...[
        hero({ label: t('Taux d’utilisation du parc', 'Fleet use'), value: `${fmtNum(u.rate)} %`, note: t(`${n1(u.sold, 'jour loué', 'jours loués')} sur ${fmtNum(u.vehicles * u.days.length)}`, `${n1(u.sold, 'day', 'days')} rented of ${fmtNum(u.vehicles * u.days.length)}`),
          side: [{ label: t('Prix moyen d’un jour', 'Average day price'), value: fmtMoney(u.average) }, { label: t('Factures', 'Invoices'), value: r.orders }] }),
        facts([{ icon: 'cash', label: t('Facturé TTC', 'Invoiced incl. tax'), value: fmtMoney(r.revenue) }, { icon: 'car', label: t('Jours de location', 'Rental days'), value: fmtMoney(u.revenue) }, { icon: 'tag', label: t('Remises', 'Discounts'), value: fmtMoney(r.discounts?.total || 0) }, { icon: 'close', label: t('Annulations', 'Cancellations'), value: r.cancelled }]),
        u.days.length > 1 ? h('div', { class: 'card' }, cardHead('trend', t('Revenu des locations par jour', 'Rental revenue per day')), areaChart(u.days.map((d) => ({ ...label(d), value: d.revenue })))) : null,
        u.days.length <= 62 ? h('div', { class: 'card' }, cardHead('car', t('Véhicules loués par jour', 'Vehicles out per day')), columns(u.days.map((d) => ({ ...label(d), value: d.out })), { format: (n) => fmtNum(n) })) : null,
        h('div', { class: 'fig-two' },
          h('div', { class: 'card' }, cardHead('car', t('Par véhicule', 'Per vehicle')), u.byVehicle.length ? listRows(u.byVehicle.map((v) => ({ lead: tile(icon('car')), title: v.name, sub: `${v.plate} · ${daysText(v.days)}`, value: fmtMoney(v.revenue) }))) : empty(t('Aucun véhicule.', 'No vehicle.'), 'car')),
          h('div', { class: 'card' }, cardHead('wallet', t('Modes de paiement', 'Payment methods')), r.orders ? payMethods(Object.entries(r.byPayment).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ key: k, value: v }))) : empty(t('Aucune facture sur la période.', 'No invoice in this period.'), 'invoice'))),
        r.topProducts.length ? h('div', { class: 'card' }, cardHead('star', t('Ce qui est facturé', 'What is invoiced')), rankList(r.topProducts)) : null,
      ].filter(Boolean));
    } catch (err) { toastError(err); }
  }
  function exportCsv() {
    if (!shown) return;
    const lines = [[t('Véhicule', 'Vehicle'), t('Immatriculation', 'Plate'), t('Jours loués', 'Days rented'), t('Revenu', 'Revenue')], ...shown.byVehicle.map((v) => [v.name, v.plate, v.days, v.revenue])];
    download(`locations-${from.value}_${to.value}.csv`, new Blob([`\ufeff${lines.map((l) => l.map(csvEscape).join(',')).join('\n')}`], { type: 'text/csv;charset=utf-8' }));
  }
  await load();
}

/* ============================================================================
   The company's own settings, and what the Sika app shows of it
   ============================================================================ */
async function settings(ctx) {
  const { content, meta } = ctx;
  let s;
  let cars;
  try { [s, cars] = await Promise.all([get(`${base}/settings`), get(`${base}/vehicles`)]); } catch (err) { content.append(empty(err.message)); return; }
  const disabled = !can(ctx, 'manage');
  const input = (key, attrs) => [key, h('input', { ...attrs, value: s[key], disabled })];
  const area = (key, placeholder) => { const el = h('textarea', { rows: 3, maxlength: 600, disabled, placeholder }); el.value = s[key]; return [key, el]; };
  const f = Object.fromEntries([input('open', { type: 'time' }), input('close', { type: 'time' }), input('notice', { type: 'number', min: 0, max: 168 }), input('gap', { type: 'number', min: 0, max: 1440, step: 15 }), input('minAge', { type: 'number', min: 18, max: 99 }), input('licenceYears', { type: 'number', min: 0, max: 20 }),
    area('fuelRule', t('Le véhicule est rendu avec le même niveau de carburant…', 'The vehicle comes back with the same fuel level…')), area('policy', t('Remboursé en entier jusqu’à 48 h avant le départ, moitié ensuite…', 'Refunded in full up to 48 h before, half after…'))]);
  const save = disabled ? null : h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    save.disabled = true;
    try { await put(`${base}/settings`, Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.type === 'number' ? Number(el.value) : el.value]))); toast(t('Enregistré', 'Saved')); } catch (err) { toastError(err); } finally { save.disabled = false; }
  } }, t('Enregistrer', 'Save'));
  // What is still missing for clients to find and book in the app.
  const c = meta.company;
  const app = cars.filter((v) => v.onApp);
  const legal = app.filter((v) => v.plate && v.insuranceUntil && v.papers.insurance !== 'over' && v.papers.inspection !== 'over');
  const ways = PROVIDERS.filter(([k]) => c.mobileMoney?.[k]?.enabled).map(([, name]) => name);
  const check = (ok, title, sub, href) => ({ lead: tile(icon(ok ? 'check' : 'alert'), ok ? 'ok' : 'danger'), title, sub, href: ok ? null : href });
  const ready = [
    check(s.verified, s.verified ? t('Loueur vérifié par Sika', 'Company checked by Sika') : t('Pas encore vérifié par Sika', 'Not checked by Sika yet'), s.verified ? null : t('L’équipe Sika contrôle votre entreprise avant de vous montrer aux clients', 'The Sika team checks your company before showing you to clients')),
    ...(c.appReview ? [check(false, t('Pas encore validé par l’équipe SIKA', 'Not approved by the SIKA team yet'), c.appReview.reason || null)] : []),
    check(c.appVisible !== false, t('Affiché dans l’appli', 'Shown in the app'), c.appVisible === false ? t('À activer dans « Mon établissement »', 'Turn it on in “My venue”') : null, '#/admin/settings'),
    check(hasFeature('reservations'), t('Réservations comprises dans l’offre', 'Bookings included in the plan'), hasFeature('reservations') ? null : t('Voir les offres', 'See the plans'), '#/admin/subscription'),
    check(ways.length > 0, ways.length ? t(`Paiement à l’avance par ${ways.join(' et ')}`, `Paid in advance by ${ways.join(' and ')}`) : t('Pas de numéro marchand Mobile Money', 'No mobile money merchant number'), ways.length ? null : t('Sans lui, aucune réservation dans l’appli : une location se paie à l’avance', 'Without it, no booking in the app: a rental is paid for in advance'), '#/admin/settings'),
    check(!!c.phone, t('Numéro à appeler', 'Number to call'), c.phone ? null : t('Vos clients vous appellent pour annuler ou en cas de panne', 'Your clients call you to cancel or after a breakdown'), '#/admin/settings'),
    check(legal.length > 0, legal.length ? t(`${n1(legal.length, 'véhicule réservable', 'véhicules réservables')}`, `${n1(legal.length, 'vehicle', 'vehicles')} can be booked`) : t('Aucun véhicule réservable', 'No vehicle can be booked'), legal.length === app.length && app.length ? null : t('Il faut « Réservable dans l’appli Sika », l’immatriculation et une assurance en cours', 'It takes “Can be booked in the Sika app”, the plate and a valid insurance'), '#/app/rental/vehicles'),
    check(app.length > 0 && app.every((v) => v.photo?.hasData), t('Photos des véhicules', 'Vehicle pictures'), app.length && app.every((v) => v.photo?.hasData) ? null : t('Montrez le vrai véhicule, pas une image de catalogue', 'Show the real vehicle, not a catalogue picture'), '#/app/rental/vehicles'),
    check(!!c.online?.origin, t('Position sur la carte', 'Position on the map'), c.online?.origin ? null : t('Pour que le client trouve votre agence', 'So the client finds your office'), '#/admin/settings')];
  content.append(pageHead(t('Conditions et réglages', 'Conditions and settings'), save), h('div', { class: 'mg-stack' },
    h('div', { class: 'card' }, cardHead('mobile', t('Dans l’appli Sika', 'In the Sika app')), listRows(ready)),
    h('div', { class: 'card' }, cardHead('clock', t('Départs et retours', 'Departures and returns')), h('div', { class: 'form-grid' }, field(t('Ouverture de l’agence', 'Office opens'), f.open), field(t('Fermeture de l’agence', 'Office closes'), f.close),
      field(t('Réservation dans l’appli au moins (heures avant)', 'Booked in the app at least (hours ahead)'), f.notice), field(t('Temps pour préparer un véhicule entre deux locations (minutes)', 'Time to get a vehicle ready between two rentals (minutes)'), f.gap))),
    h('div', { class: 'card' }, cardHead('doc', t('Conditions, montrées avant le paiement', 'Conditions, shown before the payment')), h('div', { class: 'form-grid' }, field(t('Âge minimum pour conduire', 'Minimum age to drive'), f.minAge), field(t('Permis depuis au moins (années)', 'Licence held for at least (years)'), f.licenceYears),
      field(t('Carburant', 'Fuel'), f.fuelRule, 'wide'), field(t('Annulation et remboursement', 'Cancellation and refund'), f.policy, 'wide')))));
}

/* ============================================================================
   A driver's own runs, on their phone
   ============================================================================ */
async function missions(ctx) {
  const { content, ctl } = ctx;
  const host = h('div', { class: 'mg-stack' }, loading());
  let drawn = '';
  content.append(pageHead(t('Mes missions', 'My runs')), host);
  async function load() {
    try {
      const { driver, rows } = await get(`${base}/missions`);
      if (JSON.stringify([driver, rows]) === drawn) return;
      drawn = JSON.stringify([driver, rows]);
      clear(host).append(...(rows.length ? rows.map((s) => h('div', { class: 'card' }, cardHead('car', `${s.vehicle} · ${s.plate}`, s.status === 'ongoing' ? badge(t('En cours', 'Under way'), 'ok') : badge(t('À venir', 'Upcoming'))),
        h('div', { class: 'ht-infos' }, info(t('Départ', 'Departure'), when(s.from)), info(t('Retour', 'Return'), when(s.to)), info(t('Client', 'Client'), s.customer), s.phone ? info(t('Téléphone', 'Phone'), h('a', { href: `tel:${s.phone}` }, showPhone(s.phone))) : null,
          info(t('Trajet', 'Trip'), [s.outside ? t('Hors de la ville', 'Out of the city') : t('Dans la ville', 'In the city'), s.destination].filter(Boolean).join(' · ')), info(t('Notes', 'Notes'), s.notes))))
        : [h('div', { class: 'card' }, empty(driver ? t('Aucune mission prévue.', 'No run planned.') : t('Votre numéro n’est pas dans la liste des chauffeurs. Demandez au gérant de l’ajouter.', 'Your number is not in the list of drivers. Ask the manager to add it.'), 'car'))]));
    } catch (err) { if (!drawn) clear(host).append(empty(err.message)); }
  }
  await load();
  ctl.every(() => { if (!document.hidden) load(); }, 30000);
}
