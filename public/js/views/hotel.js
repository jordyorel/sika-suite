// The screens of a hotel: the day at the front desk, the planning, the stays from the booking to the
// invoice, housekeeping, the till, the figures and the hotel's own settings (server: src/modules/hotel.js).
import { get, post, put, state, t, lbl, fmtMoney, fmtNum, fmtDate, fmtDateTime, fmtTime, serviceDay, METHOD_LABEL } from '../core.js';
import { h, icon, clear, pageHead, dateRange, cardHead, listRows, tile, badge, empty, loading, toast, toastError, openModal, confirmDialog, download, csvEscape } from '../ui.js';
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
import { ROOM_STATE, stateBadge } from './hotel-lists.js';

export const HOTEL_PAGES = ['dashboard', 'planning', 'stays', 'housekeeping', 'cashier', 'reports', 'hotel'];
export function hotelPage(ctx) {
  return { dashboard, planning, stays, housekeeping, cashier: till, reports, hotel: settings }[ctx.page](ctx);
}

const base = '/api/m/hotel';
const can = (ctx, p) => canUse(ctx.meta.user.perms, `hotel.${p}`);
const loc = () => (state.lang === 'en' ? 'en-GB' : 'fr-FR');
export const at = (d) => new Date(`${d}T12:00:00Z`);
export const addDays = (d, n) => new Date(at(d).getTime() + n * 864e5).toISOString().slice(0, 10);
const nightsBetween = (a, b) => Math.round((at(b) - at(a)) / 864e5);
export const dm = (d) => at(d).toLocaleDateString(loc(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).replace('.', '');
export const wd = (d) => at(d).toLocaleDateString(loc(), { weekday: 'short', timeZone: 'UTC' }).replace('.', '');
const dates = (s) => `${dm(s.checkin)} → ${dm(s.checkout)}`;
export const n1 = (n, one, many) => `${fmtNum(n)} ${n > 1 ? many : one}`;
const nights = (n) => t(n1(n, 'nuit', 'nuits'), n1(n, 'night', 'nights'));
const people = (s) => [t(n1(s.adults, 'adulte', 'adultes'), n1(s.adults, 'adult', 'adults')), s.children ? t(n1(s.children, 'enfant', 'enfants'), n1(s.children, 'child', 'children')) : null].filter(Boolean).join(', ');
export const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
export const field = (label, el, cls = '') => h('label', { class: `field ${cls}` }, h('span', { class: 'lbl' }, label), el);
export const group = (label, el, cls = '') => h('div', { class: `field ${cls}` }, h('span', { class: 'lbl' }, label), el);
export const showError = (box, err) => { box.textContent = err.message; box.classList.remove('hidden'); };
export const alertBox = () => h('div', { class: 'alert hidden', role: 'alert' });
/** Choices side by side. `list`: [[value, label]]. */
export function choices(list, value, onPick) {
  const el = h('div', { class: 'segmented', role: 'radiogroup' });
  const draw = () => clear(el).append(...list.map(([v, label]) => h('button', { type: 'button', role: 'radio', class: `seg${v === value ? ' on' : ''}`, 'aria-checked': String(v === value), onclick: () => { value = v; draw(); onPick?.(v); } }, label)));
  draw();
  return { el, value: () => value };
}

const STATUS = {
  pending: { fr: 'Paiement attendu', en: 'Awaiting payment', tone: 'grey' }, confirmed: { fr: 'Réservé', en: 'Booked', tone: '' }, in_house: { fr: 'Sur place', en: 'In house', tone: 'ok' },
  paid: { fr: 'Parti', en: 'Left', tone: 'grey' }, cancelled: { fr: 'Annulé', en: 'Cancelled', tone: 'grey' }, no_show: { fr: 'Non venu', en: 'No-show', tone: 'danger' },
};
const statusBadge = (s) => (s.waiting === 'check' ? badge(t('Paiement à vérifier', 'Payment to check'), 'warn') : badge(lbl(STATUS[s.status]), STATUS[s.status].tone));
export const providerName = (k) => PROVIDERS.find(([v]) => v === k)?.[1] || 'Mobile Money';
/** What the whole booking is owed: its rooms are paid for together until the guests arrive. */
const bookedTotal = (s) => s.group?.total ?? s.total;
const roomsCount = (n) => t(n1(n, 'chambre', 'chambres'), n1(n, 'room', 'rooms'));
const SOURCE = { app: { fr: 'Appli Sika', en: 'Sika app' }, desk: { fr: 'À la réception', en: 'At the desk' }, phone: { fr: 'Téléphone', en: 'Phone' }, agency: { fr: 'Agence', en: 'Agency' } };
export const PROVIDERS = [['mtn', 'MTN MoMo'], ['airtel', 'Airtel Money']];
export const docs = () => [['id', t('Carte d’identité', 'ID card')], ['passport', t('Passeport', 'Passport')], ['permit', t('Permis', 'Driving licence')], ['other', t('Autre', 'Other')]];

/* ============================================================================
   The day
   ============================================================================ */
async function dashboard(ctx) {
  const { content, meta, ctl } = ctx;
  const host = h('div', { class: 'mg-stack' }, loading());
  const add = can(ctx, 'desk') ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => stayForm(ctx, { done: load }) }, icon('plus'), t('Nouvelle réservation', 'New booking')) : null;
  content.append(pageHead(`${t('Bonjour', 'Hello')}, ${(meta.user.name || '').split(' ')[0]}`, add), pushPrompt() || '', host);
  let drawn = '';
  async function load() {
    try {
      const s = await get(`${base}/summary`);
      if (JSON.stringify(s) === drawn) return;
      drawn = JSON.stringify(s);
      if (add) add.hidden = !s.setup.rooms;
      const v = Object.fromEntries(s.kpis.map((k) => [k.key, k.value]));
      const [taken, total] = String(v.occupied).split('/').map(Number);
      const to = (page) => `#/app/hotel/${page}`;
      const card = (ic, title, list, none, note) => h('div', { class: 'card' }, cardHead(ic, title, list.length ? badge(String(list.length), 'grey') : null),
        list.length ? listRows(list.map((x) => stayRow(ctx, x, load, note))) : empty(none, ic));
      clear(host).append(...[
        s.setup.rooms ? null : setupCard(ctx, s.setup),
        hero({ label: t('Encaissé aujourd’hui', 'Collected today'), value: fmtMoney(v.revenueToday),
          side: [{ label: t('Chambres prises cette nuit', 'Rooms taken tonight'), value: t(`${taken} sur ${total}`, `${taken} of ${total}`), href: to('planning') }, { label: t('Reste à payer sur place', 'Still due in house'), value: fmtMoney(v.openValue), href: to('stays?when=inhouse') }] }),
        facts([
          { icon: 'bell', label: t('Paiements à vérifier', 'Payments to check'), value: v.requests, alert: v.requests > 0, href: to('stays?when=pending') },
          { icon: 'key', label: t('Arrivées', 'Arrivals'), value: v.arrivals, href: to('stays?when=arrivals') },
          { icon: 'logout', label: t('Départs', 'Departures'), value: v.departures, href: to('stays?when=departures') },
          { icon: 'broom', label: t('Chambres à nettoyer', 'Rooms to clean'), value: v.toClean, href: to('housekeeping') }]),
        s.pending.length ? card('bell', t('Réservations de l’appli : paiement à vérifier', 'Bookings from the app: payment to check'), s.pending, '') : null,
        h('div', { class: 'fig-two' },
          card('key', t('Arrivées du jour', 'Arrivals today'), s.arrivals, t('Personne n’est attendu.', 'Nobody is expected.')),
          card('logout', t('Départs du jour', 'Departures today'), s.departures, t('Aucun départ prévu.', 'No departure planned.'))),
      ].filter(Boolean));
    } catch (err) { if (!drawn) clear(host).append(empty(err.message)); }
  }
  await load();
  ctl.every(() => { if (!document.hidden) load(); }, 15000);
}

/** A hotel just created: what to fill in, in order. */
function setupCard(ctx, setup) {
  const step = (done, title, sub, page) => ({ lead: tile(icon(done ? 'check' : 'plus'), done ? 'ok' : ''), title, sub, href: `#/app/hotel/${page}` });
  return h('div', { class: 'card' }, cardHead('bed', t('Préparer votre hôtel', 'Set up your hotel')), listRows([
    step(setup.types > 0, t('1. Vos types de chambre et leurs prix', '1. Your room types and their prices'), t('Standard, Suite… avec les photos', 'Standard, Suite… with pictures'), 'roomtypes'),
    step(setup.rooms > 0, t('2. Vos chambres', '2. Your rooms'), t('Une par une, ou de 101 à 110 d’un coup', 'One by one, or 101 to 110 in one go'), 'rooms'),
    step(false, t('3. Les réglages de l’hôtel', '3. The hotel’s settings'), t('Heures d’arrivée et de départ, équipements, paiement dans l’appli', 'Check-in and check-out times, amenities, payment in the app'), 'hotel')]));
}

/** One stay in a list, with the button of what comes next for it. */
function stayRow(ctx, s, done) {
  const today = serviceDay();
  const whole = s.group && s.status === 'pending'; // one row for all its rooms
  const next = !can(ctx, 'desk') ? null
    : s.waiting === 'check' && can(ctx, 'cash') ? { label: t('Vérifier', 'Check'), run: () => checkPayment(ctx, s, done) }
      : s.status === 'confirmed' && s.checkin <= today && s.checkout > today ? { label: t('Arrivée', 'Check in'), run: () => arrive(ctx, s, done) }
        : s.status === 'in_house' && s.checkout <= today && can(ctx, 'cash') ? { label: t('Départ', 'Check out'), run: () => depart(ctx, s, done) } : null;
  return {
    lead: tile(whole ? icon('users') : s.roomName || '—', 'ht-no'), title: s.customerName,
    sub: [dates(s), whole ? s.group.rooms : s.typeName, nights(s.nights)].join(' · '),
    tags: h('span', { class: 'ht-tags' }, statusBadge(s), s.group ? badge(t(`Groupe, ${roomsCount(s.group.size)}`, `Group, ${roomsCount(s.group.size)}`), 'grey') : null, s.byApp ? badge(t('Appli Sika', 'Sika app')) : null, s.overdue ? badge(t('Départ dépassé', 'Overdue'), 'danger') : null),
    value: fmtMoney(whole ? s.group.total : s.total), note: s.waiting ? null : s.status === 'cancelled' || s.status === 'no_show' ? null : s.due > 0 ? t(`reste ${fmtMoney(s.due)}`, `${fmtMoney(s.due)} due`) : s.due < 0 ? t(`à rendre ${fmtMoney(-s.due)}`, `${fmtMoney(-s.due)} to give back`) : t('payé', 'paid'),
    onclick: () => openStay(ctx, s.id, done), label: t(`Ouvrir le séjour de ${s.customerName}`, `Open ${s.customerName}’s stay`),
    actions: next ? [h('button', { class: 'btn btn-soft', type: 'button', onclick: next.run }, next.label)] : null,
  };
}

/* ============================================================================
   Planning: rooms down the side, days across, one bar per stay
   ============================================================================ */
async function planning(ctx) {
  const { content, ctl, query } = ctx;
  let days = Number(localStorage.getItem('sika_planning_days')) || (innerWidth < 700 ? 7 : 14);
  let from = /^\d{4}-\d\d-\d\d$/.test(query.from || '') ? query.from : addDays(serviceDay(), -1);
  let drawn = '';
  const host = h('div', {}, loading());
  const title = h('b', { class: 'ht-period', role: 'status' });
  const move = (n) => () => { from = addDays(from, n * Math.max(1, days - 1)); load(); };
  const pick = h('input', { type: 'date', 'aria-label': t('Aller à une date', 'Go to a date'), onchange: () => { if (pick.value) { from = pick.value; load(); } } });
  const span = choices([[7, t('7 jours', '7 days')], [14, t('14 jours', '14 days')], [31, t('1 mois', '1 month')]], days, (v) => { days = v; localStorage.setItem('sika_planning_days', v); load(); });
  const canBook = can(ctx, 'desk');
  content.append(pageHead(t('Planning', 'Planning'), canBook ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => stayForm(ctx, { done: load }) }, icon('plus'), t('Nouvelle réservation', 'New booking')) : null),
    h('div', { class: 'ht-bar' },
      h('div', { class: 'gap' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('Jours précédents', 'Earlier days'), onclick: move(-1) }, icon('prev')),
        h('button', { class: 'btn', type: 'button', onclick: () => { from = addDays(serviceDay(), -1); load(); } }, t('Aujourd’hui', 'Today')),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('Jours suivants', 'Later days'), onclick: move(1) }, icon('next')), title),
      h('div', { class: 'gap' }, pick, span.el)),
    host);

  async function load() {
    try {
      const p = await get(`${base}/planning?from=${from}&days=${days}`);
      const now = JSON.stringify(p);
      if (now === drawn) return;
      drawn = now;
      draw(p);
    } catch (err) { if (!drawn) clear(host).append(empty(err.message)); else toastError(err); }
  }
  function draw(p) {
    pick.value = p.from;
    title.textContent = `${dm(p.from)} – ${dm(addDays(p.from, p.days - 1))}`;
    if (!p.rooms.length) { clear(host).append(setupCard(ctx, { types: p.types.length, rooms: 0 })); return; }
    const list = Array.from({ length: p.days }, (_, i) => addDays(p.from, i));
    const end = addDays(p.from, p.days);
    const weekend = (d) => [0, 6].includes(at(d).getUTCDay());
    const cls = (d) => `${d === p.today ? ' today' : ''}${weekend(d) ? ' we' : ''}${d < p.today ? ' past' : ''}`;
    // Free rooms, night by night: what the desk is asked on the phone.
    const free = (type, d) => p.rooms.filter((r) => r.typeId === type.id && !(r.state === 'out' && (!r.outUntil || r.outUntil > d)) && !p.stays.some((s) => s.roomId === r.id && s.status !== 'paid' && s.checkin <= d && s.checkout > d)).length;
    const row = (r) => {
      const outTo = r.state === 'out' ? (r.outUntil && r.outUntil < end ? r.outUntil : end) : null;
      const outFrom = p.today > p.from ? p.today : p.from;
      return h('div', { class: 'ht-line' },
        h('div', { class: 'ht-side' }, h('b', {}, r.name), h('i', { class: `ht-dot ${r.state}`, title: lbl(ROOM_STATE[r.state]) })),
        ...list.map((d, i) => (canBook && d >= p.today
          ? h('button', { class: `ht-cell${cls(d)}`, type: 'button', style: { gridColumn: `${i * 2 + 2} / span 2` }, 'aria-label': t(`Réserver la chambre ${r.name} le ${dm(d)}`, `Book room ${r.name} on ${dm(d)}`), onclick: () => stayForm(ctx, { preset: { roomId: r.id, typeId: r.typeId, checkin: d }, done: load }) })
          : h('span', { class: `ht-cell${cls(d)}`, style: { gridColumn: `${i * 2 + 2} / span 2` } }))),
        outTo && outTo > outFrom ? h('span', { class: 'ht-stay out', style: { gridColumn: `${nightsBetween(p.from, outFrom) * 2 + 2} / ${nightsBetween(p.from, outTo) * 2 + 2}` } }, t('Hors service', 'Out of order')) : null,
        ...p.stays.filter((s) => s.roomId === r.id).map((s) => {
          // From the middle of the day of arrival to the middle of the day of departure.
          const a = s.checkin < p.from ? 2 : nightsBetween(p.from, s.checkin) * 2 + 3;
          const b = s.checkout >= end ? p.days * 2 + 2 : nightsBetween(p.from, s.checkout) * 2 + 3;
          return h('button', { class: `ht-stay ${s.status}${s.checkin < p.from ? ' cut-l' : ''}${s.checkout >= end ? ' cut-r' : ''}`, type: 'button', style: { gridColumn: `${a} / ${Math.max(a + 1, b)}` },
            title: `${s.name}${s.group ? ` · ${t('groupe', 'group')} ${s.group}` : ''} · ${dates(s)} · ${lbl(STATUS[s.status])}`, onclick: () => openStay(ctx, s.id, load) },
          h('span', {}, s.name), s.due > 0 && s.status === 'in_house' ? h('i', { title: t('Reste à payer', 'Still to pay') }) : null);
        }));
    };
    const old = host.querySelector('.ht-plan');
    const [left, top] = [old?.scrollLeft || 0, old?.scrollTop || 0];
    const plan = h('div', { class: `ht-plan d${p.days}`, style: { '--days': p.days }, tabindex: '0', role: 'region', 'aria-label': t('Planning des chambres', 'Room planning') },
      h('div', { class: 'ht-line ht-top' }, h('div', { class: 'ht-side' }, t('Chambre', 'Room')),
        ...list.map((d, i) => h('div', { class: `ht-day${cls(d)}`, style: { gridColumn: `${i * 2 + 2} / span 2` } }, h('small', {}, wd(d)), h('b', {}, String(at(d).getUTCDate()))))),
      ...p.types.filter((x) => p.rooms.some((r) => r.typeId === x.id)).flatMap((x) => [
        h('div', { class: 'ht-line ht-kind' }, h('div', { class: 'ht-side' }, x.name),
          ...list.map((d, i) => { const n = free(x, d); return h('span', { class: `ht-free${n ? '' : ' none'}${d < p.today ? ' past' : ''}`, style: { gridColumn: `${i * 2 + 2} / span 2` }, title: t(`${n} libre${n > 1 ? 's' : ''}`, `${n} free`) }, d < p.today ? '' : String(n)); })),
        ...p.rooms.filter((r) => r.typeId === x.id).map(row)]));
    clear(host).append(plan, h('div', { class: 'ht-legend' }, ...[['pending', t('Pas encore payé', 'Not paid yet')], ['confirmed', t('Réservé', 'Booked')], ['in_house', t('Sur place', 'In house')], ['paid', t('Parti', 'Left')], ['out', t('Hors service', 'Out of order')]].map(([k, label]) => h('span', {}, h('i', { class: `ht-stay ${k}` }), label)),
      h('span', { class: 'muted' }, t('Les chiffres sont les chambres libres chaque nuit.', 'The figures are the rooms free each night.'))));
    plan.scrollLeft = left; plan.scrollTop = top;
  }
  await load();
  ctl.every(() => { if (!document.hidden && !document.querySelector('.modal-overlay')) load(); }, 15000);
}

/* ============================================================================
   Stays
   ============================================================================ */
async function stays(ctx) {
  const { content, ctl, query } = ctx;
  const TABS = [['pending', t('Paiements à vérifier', 'Payments to check')], ['arrivals', t('Arrivées', 'Arrivals')], ['inhouse', t('Sur place', 'In house')], ['departures', t('Départs', 'Departures')], ['coming', t('À venir', 'Upcoming')], ['past', t('Passés', 'Past')]];
  let when = TABS.some(([k]) => k === query.when) ? query.when : null;
  let drawn = '';
  const tabs = h('div', { class: 'segmented' });
  const host = h('div', {}, loading());
  const search = h('input', { type: 'search', placeholder: t('Nom, téléphone, chambre…', 'Name, phone, room…'), 'aria-label': t('Rechercher un séjour', 'Search a stay') });
  let timer;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
  content.append(pageHead(t('Réservations', 'Bookings'), can(ctx, 'desk') ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => stayForm(ctx, { done: load }) }, icon('plus'), t('Nouvelle réservation', 'New booking')) : null),
    h('div', { class: 'mg-stack' }, h('div', { class: 'mg-tools' }, h('div', { class: 'search' }, icon('search'), search), tabs), host));
  async function load() {
    try {
      const q = search.value.trim();
      // First visit: what waits for an answer, else who arrives today.
      if (!when) { const c = (await get(`${base}/stays?when=pending`)).counts; when = c.pending ? 'pending' : c.arrivals ? 'arrivals' : c.inhouse ? 'inhouse' : 'coming'; }
      const res = await get(`${base}/stays?${q ? `q=${encodeURIComponent(q)}` : `when=${when}`}`);
      if (JSON.stringify([q, when, res]) === drawn) return;
      drawn = JSON.stringify([q, when, res]);
      clear(tabs).append(...TABS.map(([k, label]) => h('button', { class: `seg${!q && k === when ? ' on' : ''}${k === 'pending' && res.counts.pending ? ' alert' : ''}`, type: 'button', 'aria-pressed': String(!q && k === when), onclick: () => { when = k; search.value = ''; load(); } }, label, res.counts[k] == null ? null : h('small', {}, String(res.counts[k])))));
      clear(host).append(res.rows.length ? listRows(res.rows.map((s) => stayRow(ctx, s, load)))
        : h('div', { class: 'card' }, empty(q ? t('Aucun séjour trouvé.', 'No stay found.') : t('Rien ici pour l’instant.', 'Nothing here for now.'), q ? 'search' : 'bed')));
    } catch (err) { if (!drawn) clear(host).append(empty(err.message)); else toastError(err); }
  }
  await load();
  ctl.every(() => { if (!document.hidden && !document.querySelector('.modal-overlay')) load(); }, 15000);
}

/** A new booking, or the changes of one: who, when, which room, at what price. */
async function stayForm(ctx, { stay = null, preset = {}, done } = {}) {
  const today = serviceDay();
  const inside = stay?.status === 'in_house';
  const start = stay?.checkin || preset.checkin || today;
  const checkin = h('input', { type: 'date', value: start, min: stay && start < today ? start : today, disabled: inside });
  const checkout = h('input', { type: 'date', value: stay?.checkout || addDays(start, 1), min: addDays(start, 1) });
  const name = h('input', { maxlength: 120, autocomplete: 'off', value: stay?.customerName || '' });
  const phone = phoneInput(stay?.phone || '');
  const email = h('input', { type: 'email', maxlength: 200, autocomplete: 'off', value: stay?.email || '' });
  const adults = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 20, value: stay?.adults ?? 1 });
  const children = h('input', { type: 'number', inputmode: 'numeric', min: 0, max: 20, value: stay?.children ?? 0 });
  const notes = h('textarea', { rows: 2, maxlength: 1000 });
  notes.value = stay?.notes || '';
  const rate = h('input', { type: 'number', inputmode: 'numeric', min: 0, step: 'any', value: stay?.rate ?? '', placeholder: t('Prix habituel', 'Usual price') });
  const room = h('select', {});
  const typeList = h('div', { class: 'ht-pick', role: 'radiogroup', 'aria-label': t('Type de chambre', 'Room type') });
  const sum = h('p', { class: 'ht-sum', role: 'status' });
  const alert = alertBox();
  const source = choices(['desk', 'phone', 'agency'].map((k) => [k, lbl(SOURCE[k])]), 'desk');
  let typeId = stay?.typeId || preset.typeId || null;
  const qty = new Map(); // several rooms: how many of each type
  let several = false;
  let roomId = stay?.roomId || preset.roomId || '';
  let offer = null;
  let turn = 0;
  const save = h('button', { class: 'btn btn-primary', type: 'submit', form: 'ht-form' }, stay ? t('Enregistrer', 'Save') : t('Réserver', 'Book'));

  const chosen = () => (offer?.types || []).filter((x) => qty.get(x.id) > 0);
  function drawSum() {
    if (several) {
      const n = nightsBetween(checkin.value, checkout.value);
      const list = chosen();
      const count = list.reduce((s, x) => s + qty.get(x.id), 0);
      const own = rate.value !== '' ? Number(rate.value) : null;
      const beds = list.reduce((s, x) => s + qty.get(x.id) * x.capacity, 0);
      const many = Number(adults.value || 0) + Number(children.value || 0);
      clear(sum).append(...(count && n > 0 ? [h('span', {}, `${roomsCount(count)}, ${nights(n)}`),
        h('b', {}, own != null ? `${fmtMoney(own * n * count)}${ctx.meta.company.taxRate ? t(' hors taxes', ' before tax') : ''}` : fmtMoney(list.reduce((s, x) => s + qty.get(x.id) * x.total, 0))),
        many > beds ? h('em', {}, t(`Ces chambres sont prévues pour ${beds} personnes.`, `These rooms are meant for ${beds}.`)) : null] : [h('span', {}, t('Choisissez le nombre de chambres', 'Pick how many rooms'))]).filter(Boolean));
      return;
    }
    const type = offer?.types.find((x) => x.id === typeId);
    const n = nightsBetween(checkin.value, checkout.value);
    const many = Number(adults.value || 0) + Number(children.value || 0);
    const own = rate.value !== '' ? Number(rate.value) : null;
    clear(sum).append(...(!(n > 0) ? [] : [h('span', {}, nights(n)),
      type && !stay ? h('b', {}, own != null ? `${fmtMoney(own * n)}${ctx.meta.company.taxRate ? t(' hors taxes', ' before tax') : ''}` : fmtMoney(type.total)) : null,
      type && many > type.capacity ? h('em', {}, t(`Cette chambre est prévue pour ${type.capacity} personne${type.capacity > 1 ? 's' : ''}.`, `This room is meant for ${type.capacity}.`)) : null].filter(Boolean)));
  }
  /** Several rooms: a count for each type, up to what is free. */
  function drawCounts(types) {
    typeList.setAttribute('role', 'group');
    clear(typeList).append(...types.map((x) => {
      const n = Math.min(qty.get(x.id) || 0, x.rooms.length);
      qty.set(x.id, n);
      const step = (by, ic, label) => h('button', { class: 'icon-btn', type: 'button', 'aria-label': `${label} : ${x.name}`, disabled: by < 0 ? n === 0 : n >= x.rooms.length, onclick: () => { qty.set(x.id, n + by); drawRooms(); } }, icon(ic));
      return h('div', { class: `ht-count${n ? ' on' : ''}` }, h('b', {}, x.name), h('span', {}, `${fmtMoney(x.price)} ${t('la nuit', 'a night')}`), h('small', { class: x.rooms.length ? '' : 'none' }, x.rooms.length ? t(`${x.rooms.length} libre${x.rooms.length > 1 ? 's' : ''}`, `${x.rooms.length} free`) : t('Complet', 'Full')),
        h('span', { class: 'ht-step' }, step(-1, 'minus', t('Une de moins', 'One less')), h('output', {}, String(n)), step(1, 'plus', t('Une de plus', 'One more'))));
    }));
    drawSum();
  }
  function drawRooms() {
    const types = offer?.types || [];
    roomField.classList.toggle('hidden', several);
    if (several) return drawCounts(types);
    typeList.setAttribute('role', 'radiogroup');
    if (typeId && !stay && !types.find((x) => x.id === typeId)?.rooms.length) roomId = '';
    clear(typeList).append(...types.map((x) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(x.id === typeId), class: x.id === typeId ? 'on' : '', disabled: !x.rooms.length && x.id !== stay?.typeId, onclick: () => { typeId = x.id; roomId = x.id === stay?.typeId ? stay.roomId : ''; drawRooms(); } },
      h('b', {}, x.name), h('span', {}, `${fmtMoney(x.price)} ${t('la nuit', 'a night')}`), h('small', { class: x.rooms.length ? '' : 'none' }, x.rooms.length ? t(`${x.rooms.length} libre${x.rooms.length > 1 ? 's' : ''}`, `${x.rooms.length} free`) : t('Complet', 'Full')))));
    const list = types.find((x) => x.id === typeId)?.rooms || [];
    if (roomId && !list.some((r) => r.id === roomId)) roomId = '';
    clear(room).append(stay && roomId ? '' : h('option', { value: '' }, t('La plus adaptée', 'The best fit')), ...list.map((r) => h('option', { value: r.id }, `${r.name}${r.state === 'clean' ? '' : ` (${lbl(ROOM_STATE[r.state]).toLowerCase()})`}`)));
    room.value = roomId;
    drawSum();
  }
  room.onchange = () => { roomId = room.value; };
  const roomField = field(t('Chambre', 'Room'), room);
  const count = stay ? null : choices([[false, t('Une chambre', 'One room')], [true, t('Plusieurs chambres', 'Several rooms')]], false, (v) => { several = v; if (v && typeId && !chosen().length) qty.set(typeId, 2); drawRooms(); });
  async function find() {
    const mine = ++turn;
    alert.classList.add('hidden');
    if (checkin.value) { checkout.min = addDays(checkin.value, 1); if (checkout.value <= checkin.value) checkout.value = addDays(checkin.value, 1); }
    drawSum();
    // A guest already here is only looked at from tonight on.
    const a = checkin.value < today ? today : checkin.value;
    if (!a || !(checkout.value > a)) { offer = null; clear(typeList).append(h('p', { class: 'muted small' }, t('Choisissez une date de départ plus tard qu’aujourd’hui pour changer de chambre.', 'Pick a departure later than today to change rooms.'))); clear(room); return; }
    try {
      const res = await get(`${base}/availability?checkin=${a}&checkout=${checkout.value}${stay ? `&except=${stay.id}` : ''}`);
      if (mine !== turn) return;
      offer = res;
      if (!typeId) typeId = res.types.find((x) => x.rooms.length)?.id || null;
      drawRooms();
    } catch (err) { if (mine === turn) showError(alert, err); }
  }
  for (const el of [checkin, checkout]) el.addEventListener('change', find);
  for (const el of [adults, children, rate]) el.addEventListener('input', drawSum);

  const key = newKey();
  const form = h('form', { id: 'ht-form', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    alert.classList.add('hidden');
    try {
      const ownRate = rate.value === '' ? null : Number(rate.value);
      const body = { name: name.value.trim(), phone: phone.value(), email: email.value.trim(), notes: notes.value.trim(), adults: Number(adults.value), children: Number(children.value || 0), checkin: checkin.value, checkout: checkout.value };
      if (several) body.rooms = chosen().map((x) => ({ typeId: x.id, qty: qty.get(x.id) }));
      else if (offer) Object.assign(body, { typeId, roomId: roomId || null });
      if (several && !body.rooms.length) throw new Error(t('Choisissez au moins une chambre', 'Pick at least one room'));
      const special = stay ? ownRate !== (stay.rate ?? null) : ownRate != null;
      const send = stay ? (sign) => put(`${base}/stays/${stay.id}`, { ...body, ...(special ? { rate: ownRate } : {}), sign })
        : (sign) => post(`${base}/stays`, { ...body, rate: ownRate, source: source.value(), clientKey: key, sign });
      const res = await signed('hotel', special ? 'manager' : 'order', send, special ? {} : { title: t('Qui enregistre ?', 'Who is recording this?') });
      if (!res) return;
      m.close();
      toast(stay ? t('Séjour modifié', 'Stay updated') : res.group ? t(`${roomsCount(res.group.size)} réservées : ${res.group.members.map((x) => x.roomName).join(', ')}`, `${roomsCount(res.group.size)} booked: ${res.group.members.map((x) => x.roomName).join(', ')}`) : t(`Chambre ${res.roomName} réservée`, `Room ${res.roomName} booked`));
      done?.(res);
    } catch (err) { showError(alert, err); alert.scrollIntoView({ block: 'nearest' }); if (['no_room', 'room_taken'].includes(err.code)) find(); } finally { save.disabled = false; }
  } },
  h('div', { class: 'form-grid ht-dates' }, field(t('Arrivée', 'Arrival'), checkin), field(t('Départ', 'Departure'), checkout), field(t('Adultes', 'Adults'), adults), field(t('Enfants', 'Children'), children)),
  count ? group(t('Réservation', 'Booking'), count.el) : null,
  group(t('Type de chambre', 'Room type'), typeList),
  h('div', { class: 'form-grid' }, roomField, field(t('Prix convenu par nuit et par chambre (facultatif)', 'Agreed price per night and room (optional)'), rate)), sum,
  h('div', { class: 'form-grid' }, field(t('Nom du client', 'Guest’s name'), name), h('div', { class: 'field' }, h('span', { class: 'lbl' }, t('Téléphone', 'Phone')), phone.node),
    field(t('E-mail (facultatif)', 'Email (optional)'), email), stay ? null : group(t('Demande reçue', 'Request received'), source.el), field(t('Notes', 'Notes'), notes, 'wide')),
  alert);
  const m = openModal({ title: stay ? t(`Modifier le séjour ${stay.number}`, `Edit stay ${stay.number}`) : t('Nouvelle réservation', 'New booking'), iconName: 'bed', wide: true, body: form,
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), save] });
  await find();
}

/** Everything about one stay: the guest, the bill, the payments, and what can be done now. */
export async function openStay(ctx, id, done) {
  let sid = id;
  let s;
  try { s = await get(`${base}/stays/${sid}`); } catch (err) { return toastError(err); }
  const body = h('div', { class: 'ht-sheet' });
  const foot = h('div', { class: 'ht-foot' });
  const m = openModal({ title: s.customerName, iconName: 'bed', wide: true, body, actions: [foot] });
  const refresh = async () => { done?.(); try { s = await get(`${base}/stays/${sid}`); draw(); } catch (err) { toastError(err); } };
  const desk = can(ctx, 'desk');
  const cash = can(ctx, 'cash');
  const line = (label, value) => (value ? h('div', { class: 'ht-info' }, h('small', {}, label), h('b', {}, value)) : null);
  function draw() {
    const today = serviceDay();
    const open = ['confirmed', 'in_house'].includes(s.status);
    const holding = open;
    const pay = s.prepay;
    const late = s.status === 'cancelled' && s.cancelReason === 'not_paid';
    const openMates = (s.group?.members || []).filter((x) => ['confirmed', 'in_house'].includes(x.status)).length > 1;
    const doc = s.document ? `${docs().find(([k]) => k === s.document.kind)?.[1] || ''} ${s.document.number}${s.document.nationality ? `, ${s.document.nationality}` : ''}` : '';
    const items = s.items.filter((i) => i.status !== 'cancelled');
    const boss = onScreen() ? desk : can(ctx, 'manage') || cash;
    clear(body).append(...[
      h('div', { class: 'ht-tags' }, statusBadge(s), badge(s.number, 'grey'), badge(lbl(SOURCE[s.source]) || '', s.source === 'app' ? '' : 'grey'), s.overdue ? badge(t('Départ dépassé', 'Overdue'), 'danger') : null),
      s.waiting === 'check' && pay ? h('div', { class: 'notice' }, icon('cash'), h('span', {}, t(`Le client dit avoir envoyé ${fmtMoney(bookedTotal(s))} par ${providerName(pay.provider)}, référence ${pay.reference}. Regardez le SMS de l’opérateur.`, `The guest says they sent ${fmtMoney(bookedTotal(s))} by ${providerName(pay.provider)}, reference ${pay.reference}. Look at the operator’s SMS.`))) : null,
      s.waiting === 'guest' ? h('div', { class: 'notice' }, icon('clock'), h('span', {}, t(`Le client n’a pas encore payé ses ${fmtMoney(bookedTotal(s))}. Sans paiement avant ${fmtTime(s.holdUntil)}, la réservation tombe et la chambre se libère.`, `The guest has not paid ${fmtMoney(bookedTotal(s))} yet. Without a payment by ${fmtTime(s.holdUntil)}, the booking drops and the room is freed.`))) : null,
      late && pay?.status === 'late' ? h('div', { class: 'notice' }, icon('alert'), h('span', {}, t(`Le client dit avoir payé ${fmtMoney(bookedTotal(s))} (référence ${pay.reference}) après la fin du délai, et il n’y avait plus de chambre. Si l’argent est arrivé, rendez-le ou proposez d’autres dates.`, `The guest says they paid ${fmtMoney(bookedTotal(s))} (reference ${pay.reference}) after the time ran out, with no room left. If the money arrived, give it back or offer other dates.`))) : null,
      s.group ? h('section', { class: 'ht-group' }, h('div', { class: 'mg-group-head' }, h('h3', {}, t(`Groupe de ${roomsCount(s.group.size)}`, `Group of ${roomsCount(s.group.size)}`)), h('span', { class: 'muted' }, s.waiting ? fmtMoney(s.group.total) : s.group.due > 0 ? t(`reste ${fmtMoney(s.group.due)} en tout`, `${fmtMoney(s.group.due)} due in all`) : t('tout est payé', 'all paid'))),
        h('div', { class: 'chips wrap' }, ...s.group.members.map((x) => h('button', { class: `chip${x.id === s.id ? ' on' : ''}`, type: 'button', 'aria-pressed': String(x.id === s.id), onclick: () => { sid = x.id; refresh(); } }, `${x.roomName} · ${x.name}${['cancelled', 'no_show', 'paid', 'in_house'].includes(x.status) ? ` (${lbl(STATUS[x.status]).toLowerCase()})` : ''}`)))) : null,
      h('div', { class: 'ht-infos' },
        line(t('Chambre', 'Room'), `${s.roomName} · ${s.typeName}`), line(t('Dates', 'Dates'), `${dates(s)} · ${nights(s.nights)}`), line(t('Personnes', 'Guests'), people(s)),
        s.phone ? h('div', { class: 'ht-info' }, h('small', {}, t('Téléphone', 'Phone')), h('a', { href: `tel:${s.phone}` }, showPhone(s.phone))) : null,
        line(t('Pièce d’identité', 'Identity document'), doc), line('E-mail', s.email), line(t('Notes', 'Notes'), s.notes),
        s.status === 'cancelled' ? line(t('Annulé', 'Cancelled'), s.cancelledByGuest ? t('Par le client', 'By the guest') : late ? t('Pas payé à temps', 'Not paid in time') : s.cancelReason === 'no_answer' ? t('Demande restée sans réponse', 'Request left unanswered') : s.cancelReason || fmtDateTime(s.closedAt)) : null),
      h('section', {}, h('div', { class: 'mg-group-head' }, h('h3', {}, t('La note', 'The bill'))),
        h('div', { class: 'ht-bill' }, ...items.map((i) => h('div', { class: 'ht-item' }, h('span', {}, `${i.qty} × ${i.name}`, h('small', {}, `${fmtMoney(i.unitPrice)}${i.kind === 'room' ? '' : ` · ${dayMonth((i.createdAt || '').slice(0, 10))}${i.by ? ` · ${i.by}` : ''}`}`)), h('b', {}, fmtMoney(i.qty * i.unitPrice)),
          open && boss && desk && i.kind !== 'room' ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': t(`Retirer ${i.name}`, `Remove ${i.name}`), onclick: () => removeExtra(i) }, icon('trash')) : null)),
          ...(s.charges || []).map((x) => h('div', { class: 'ht-item' }, h('span', {}, x.venue, h('small', {}, [x.invoice || x.number, fmtDateTime(x.at), x.by].filter(Boolean).join(' · '))), h('b', {}, fmtMoney(x.amount)),
            s.status === 'in_house' && boss ? h('button', { class: 'icon-btn', type: 'button', title: t('Mettre sur une autre chambre', 'Put on another room'), 'aria-label': t(`Mettre la note ${x.number} sur une autre chambre`, `Put bill ${x.number} on another room`), onclick: () => moveCharge(s, x, refresh) }, icon('bed')) : null))),
        h('div', { class: 'totals' },
          s.discount?.amount ? h('div', { class: 'row' }, h('span', {}, cutLabel(s.discount)), h('span', {}, `− ${fmtMoney(s.discount.amount)}`)) : null,
          s.tax ? h('div', { class: 'row' }, h('span', {}, t('TVA', 'Tax')), h('span', {}, fmtMoney(s.tax))) : null,
          h('div', { class: 'row grand' }, h('span', {}, t('Total', 'Total')), h('span', {}, fmtMoney(s.total))),
          ...(s.paid || []).map((p) => h('div', { class: 'row small' }, h('span', {}, `${p.refund ? t('Rendu', 'Given back') : t('Payé', 'Paid')} · ${PROVIDERS.find(([k]) => k === p.provider)?.[1] || lbl(METHOD_LABEL[p.method])} · ${fmtDateTime(p.at)}`), h('span', {}, fmtMoney(p.amount)))),
          holding || s.status === 'paid' ? h('div', { class: `row ht-due${s.due > 0 ? ' owes' : ''}` }, h('span', {}, s.due < 0 ? t('À rendre au client', 'To give back') : t('Reste à payer', 'Left to pay')), h('b', {}, fmtMoney(Math.abs(s.due)))) : null),
        open ? h('div', { class: 'gap ht-billacts' }, desk ? h('button', { class: 'btn btn-soft', type: 'button', onclick: () => extraForm(ctx, s, refresh) }, icon('plus'), t('Ajouter un supplément', 'Add an extra')) : null,
          boss ? h('button', { class: 'btn', type: 'button', onclick: () => discountForm(s, refresh) }, icon('tag'), s.discount ? t('Changer la remise', 'Change the discount') : t('Remise', 'Discount')) : null) : null),
    ].filter(Boolean));
    const act = (label, run, cls = '', ic = null) => h('button', { class: `btn ${cls}`, type: 'button', onclick: run }, ic ? icon(ic) : null, label);
    const due = s.checkin <= today && s.checkout > today;
    clear(foot).append(...[
      desk && holding ? act(s.status === 'in_house' ? t('Prolonger ou modifier', 'Extend or edit') : t('Modifier', 'Edit'), () => stayForm(ctx, { stay: s, done: refresh }), '', 'edit') : null,
      desk && (s.waiting === 'guest' || s.status === 'confirmed') ? act(t('Annuler', 'Cancel'), () => closeStay(s, 'cancel', refresh)) : null,
      desk && s.status === 'confirmed' && s.checkin <= today ? act(t('Non venu', 'No-show'), () => closeStay(s, 'no-show', refresh)) : null,
      cash && holding && s.due > 0 ? act(t('Encaisser', 'Take a payment'), () => payForm(ctx, s, { done: refresh }), s.status === 'in_house' || due ? 'btn-soft' : '', 'cash') : null,
      cash && openMates && s.group.due > s.due && s.group.due > 0 ? act(t('Encaisser le groupe', 'Take the group’s payment'), () => payForm(ctx, s, { whole: true, due: s.group.due, done: refresh }), '', 'users') : null,
      cash && (s.status === 'pending' || late) ? act(s.waiting === 'check' ? t('Vérifier le paiement', 'Check the payment') : t('Paiement reçu', 'Payment received'), () => checkPayment(ctx, s, refresh), late ? '' : 'btn-primary', 'cash') : null,
      desk && s.status === 'confirmed' && due ? act(t('Arrivée du client', 'Check in'), () => arrive(ctx, s, refresh), 'btn-primary', 'key') : null,
      cash && s.status === 'in_house' ? act(t('Départ et facture', 'Check out and invoice'), () => depart(ctx, s, () => { m.close(); done?.(); }), 'btn-primary', 'logout') : null,
      s.invoiceId && !onScreen() ? act(t('Voir la facture', 'See the invoice'), () => printInvoice(ctx, s.invoiceId), 'btn-primary', 'invoice') : null,
    ].filter(Boolean));
    foot.parentNode?.classList.toggle('hidden', !foot.children.length);
  }
  async function removeExtra(i) {
    if (!await confirmDialog(t(`Retirer « ${i.name} » de la note ?`, `Remove “${i.name}” from the bill?`), { okLabel: t('Retirer', 'Remove') })) return;
    try { if (await signed('hotel', 'manager', (sign) => post(`${base}/stays/${s.id}/extras/${i.id}/cancel`, { sign }))) refresh(); } catch (err) { toastError(err); }
  }
  draw();
}

/** The money of a booking made in the app: is it on the hotel's account? Only then is the room booked. */
function checkPayment(ctx, s, done) {
  const p = s.prepay;
  const said = s.waiting === 'check' && p;
  const how = choices([['mobile', lbl(METHOD_LABEL.mobile)], ['cash', lbl(METHOD_LABEL.cash)], ['card', lbl(METHOD_LABEL.card)], ['transfer', lbl(METHOD_LABEL.transfer)]], 'mobile');
  const alert = alertBox();
  const line = (label, value) => h('div', { class: 'ht-info' }, h('small', {}, label), h('b', {}, value));
  const send = async (action, btn) => {
    alert.classList.add('hidden');
    btn.disabled = true;
    try {
      const res = await signed('hotel', 'cash', (sign) => post(`${base}/stays/${s.id}/payment`, { action, ...(action === 'confirm' ? { method: how.value() } : {}), sign }), { title: t('Qui a vérifié le paiement ?', 'Who checked the payment?') });
      if (!res) return;
      m.close();
      toast(action === 'confirm' ? t('Réservation confirmée. Le client le voit dans son appli.', 'Booking confirmed. The guest sees it in their app.') : t('Le client est prévenu : il peut vérifier ou recommencer.', 'The guest is told: they can check or try again.'));
      if (action === 'confirm') cashDrawer(ctx.meta.company, [{ method: how.value(), amount: bookedTotal(s) }]);
      done?.();
    } catch (err) { showError(alert, err); } finally { btn.disabled = false; }
  };
  const yes = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => send('confirm', yes) }, icon('check'), t('Paiement reçu', 'Payment received'));
  const no = said ? h('button', { class: 'btn', type: 'button', onclick: () => send('reject', no) }, t('Pas reçu', 'Not received')) : null;
  const m = openModal({ title: t('Paiement de la réservation', 'Payment of the booking'), iconName: 'cash', body: h('div', {},
    h('div', { class: 'pp-expected' }, h('span', {}, s.customerName), h('b', {}, fmtMoney(bookedTotal(s)))),
    p ? h('div', { class: 'ht-infos' }, line(t('Opérateur', 'Operator'), providerName(p.provider)), line(t('Référence', 'Reference'), p.reference), s.phone ? line(t('Téléphone', 'Phone'), showPhone(s.phone)) : null) : null,
    h('p', { class: 'muted' }, said ? t('Regardez le SMS de l’opérateur : même montant, même référence.', 'Look at the operator’s SMS: same amount, same reference.') : t('Le client ne l’a pas encore dit dans son appli. Confirmez seulement si vous avez bien l’argent.', 'The guest has not said so in their app yet. Confirm only if you do have the money.')),
    said ? null : group(t('Mode de paiement', 'Payment method'), how.el), alert),
  actions: [no || h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), yes] });
}

/** A bill of the restaurant put on the wrong room. */
async function moveCharge(s, x, done) {
  let rows;
  try { rows = (await get(`${base}/in-house`)).rows.filter((r) => r.id !== s.id); } catch (err) { return toastError(err); }
  if (!rows.length) return toast(t('Aucun autre client sur place', 'No other guest in the house'));
  const to = h('select', {}, ...rows.map((r) => h('option', { value: r.id }, `${r.room} · ${r.name}`)));
  const alert = alertBox();
  const go = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    go.disabled = true;
    try {
      if (!await signed('hotel', 'manager', (sign) => post(`${base}/stays/${s.id}/charges/${x.id}/move`, { to: to.value, sign }))) return;
      m.close();
      toast(t('Note déplacée', 'Bill moved'));
      done?.();
    } catch (err) { showError(alert, err); } finally { go.disabled = false; }
  } }, t('Déplacer', 'Move'));
  const m = openModal({ title: t('Mettre sur une autre chambre', 'Put on another room'), iconName: 'bed', body: h('div', {}, h('p', {}, `${x.venue} · ${x.number} · ${fmtMoney(x.amount)}`), field(t('Chambre', 'Room'), to), alert),
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), go] });
}

function arrive(ctx, s, done) {
  const kind = choices(docs(), 'id');
  const number = h('input', { maxlength: 60, autocomplete: 'off' });
  const nationality = h('input', { maxlength: 60, autocomplete: 'off', placeholder: t('Congolaise', 'Congolese') });
  const alert = alertBox();
  const go = h('button', { class: 'btn btn-primary', type: 'submit', form: 'ht-arrive' }, icon('key'), t('Donner la chambre', 'Give the room'));
  const m = openModal({ title: t(`Arrivée de ${s.customerName}`, `${s.customerName} checks in`), iconName: 'key', body: h('form', { id: 'ht-arrive', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    alert.classList.add('hidden');
    go.disabled = true;
    try {
      const res = await signed('hotel', 'order', (sign) => post(`${base}/stays/${s.id}/arrive`, { documentKind: kind.value(), documentNumber: number.value.trim(), nationality: nationality.value.trim(), sign }), { title: t('Qui accueille le client ?', 'Who is checking the guest in?') });
      if (!res) return;
      m.close();
      toast(t(`${s.customerName} est en chambre ${res.roomName}`, `${s.customerName} is in room ${res.roomName}`));
      done?.();
    } catch (err) { showError(alert, err); } finally { go.disabled = false; }
  } },
  h('div', { class: 'ht-infos' }, h('div', { class: 'ht-info' }, h('small', {}, t('Chambre', 'Room')), h('b', {}, `${s.roomName} · ${s.typeName}`)), h('div', { class: 'ht-info' }, h('small', {}, t('Jusqu’au', 'Until')), h('b', {}, `${dm(s.checkout)} · ${nights(s.nights)}`)),
    h('div', { class: 'ht-info' }, h('small', {}, t('Reste à payer', 'Left to pay')), h('b', {}, fmtMoney(Math.max(0, s.due))))),
  group(t('Pièce d’identité', 'Identity document'), kind.el),
  h('div', { class: 'form-grid' }, field(t('Numéro', 'Number'), number), field(t('Nationalité (facultatif)', 'Nationality (optional)'), nationality)), alert),
  actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), go] });
  if (!matchMedia('(pointer: coarse)').matches) number.focus();
}

/** Something to add to the bill: a service of the hotel, or anything with its price. */
async function extraForm(ctx, s, done) {
  let products = [];
  try { products = (await get(`${base}/products`)).filter((p) => p.available).sort((a, b) => a.name.localeCompare(b.name)); } catch (err) { return toastError(err); }
  let chosen = products[0]?.id || '';
  const qty = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 500, value: 1 });
  const name = h('input', { maxlength: 80, autocomplete: 'off' });
  const price = h('input', { type: 'number', inputmode: 'numeric', min: 0, step: 'any' });
  const own = h('div', { class: 'form-grid' }, field(t('Ce que c’est', 'What it is'), name), field(t('Prix', 'Price'), price));
  const list = h('div', { class: 'ht-pick', role: 'radiogroup' });
  const draw = () => {
    clear(list).append(...[...products.map((p) => [p.id, p.name, fmtMoney(p.price)]), ['', t('Autre chose', 'Something else'), t('à écrire', 'to write')]].map(([id, a, b]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(id === chosen), class: id === chosen ? 'on' : '', onclick: () => { chosen = id; draw(); } }, h('b', {}, a), h('span', {}, b))));
    own.classList.toggle('hidden', !!chosen);
  };
  draw();
  const alert = alertBox();
  const go = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    alert.classList.add('hidden');
    go.disabled = true;
    try {
      const what = chosen ? { productId: chosen } : { name: name.value.trim(), price: Number(price.value) };
      if (!await signed('hotel', 'order', (sign) => post(`${base}/stays/${s.id}/extras`, { ...what, qty: Number(qty.value), sign }), { title: t('Qui ajoute ?', 'Who is adding this?') })) return;
      m.close();
      toast(t('Ajouté à la note', 'Added to the bill'));
      done?.();
    } catch (err) { showError(alert, err); } finally { go.disabled = false; }
  } }, t('Ajouter à la note', 'Add to the bill'));
  const m = openModal({ title: t('Ajouter un supplément', 'Add an extra'), iconName: 'plus', body: h('div', {}, list, own, field(t('Quantité', 'Quantity'), qty), alert), actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), go] });
}

export function discountForm(s, done, { mod = 'hotel', url = `${base}/stays/${s.id}/discount`, title = t('Remise sur le séjour', 'Discount on the stay') } = {}) {
  const kind = choices([['percent', '%'], ['amount', t('Montant', 'Amount')]], s.discount?.kind || 'percent');
  const value = h('input', { type: 'number', inputmode: 'numeric', min: 0, step: 'any', value: s.discount?.value ?? '' });
  const reason = h('select', {}, ...[['gesture', t('Geste commercial', 'Goodwill')], ['regular', t('Client habitué', 'Regular guest')], ['wait', t('Attente trop longue', 'Long wait')], ['quality', t('Problème de qualité', 'Quality problem')], ['house_guest', t('Invité de la maison', 'Guest of the house')], ['other', t('Autre', 'Other')]].map(([v, l]) => h('option', { value: v }, l)));
  const note = h('input', { maxlength: 200, autocomplete: 'off' });
  const noteField = field(t('Précisez le motif', 'Give the reason'), note, 'hidden');
  reason.onchange = () => noteField.classList.toggle('hidden', reason.value !== 'other');
  const alert = alertBox();
  const send = async (body) => {
    alert.classList.add('hidden');
    try {
      if (!await signed(mod, 'manager', (sign) => post(url, { ...body, sign }))) return;
      m.close();
      toast(body.remove ? t('Remise enlevée', 'Discount removed') : t('Remise faite', 'Discount applied'));
      done?.();
    } catch (err) { showError(alert, err); }
  };
  const m = openModal({ title, iconName: 'tag', body: h('div', {}, group(t('Remise', 'Discount'), kind.el), field(t('Valeur', 'Value'), value), field(t('Motif', 'Reason'), reason), noteField, alert),
    actions: [s.discount ? h('button', { class: 'btn', type: 'button', onclick: () => send({ remove: true }) }, t('Enlever la remise', 'Remove the discount')) : h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => send({ kind: kind.value(), value: Number(value.value), reason: reason.value, note: note.value.trim() }) }, t('Appliquer', 'Apply'))] });
}

/** How money goes in or out: cash, mobile money (with its operator and reference), card, transfer. */
export function moneyFields({ refund = false, label = refund ? t('Comment le rendre', 'How to give it back') : t('Mode de paiement', 'Payment method') } = {}) {
  let method = 'cash';
  const reference = h('input', { maxlength: 40, autocomplete: 'off' });
  const operator = choices(PROVIDERS, 'mtn');
  const opField = group(t('Opérateur', 'Operator'), operator.el, 'hidden');
  const refField = field(t('Référence', 'Reference'), reference, 'hidden');
  const el = h('div', {});
  const pick = choices((refund ? ['cash', 'mobile'] : ['cash', 'mobile', 'card', 'transfer']).map((k) => [k, lbl(METHOD_LABEL[k])]), method, (v) => { method = v; opField.classList.toggle('hidden', v !== 'mobile' || refund); refField.classList.toggle('hidden', v === 'cash'); el.dispatchEvent(new Event('change')); });
  el.append(group(label, pick.el), opField, refField);
  return { el, method: () => method, value: () => ({ method, ...(method === 'mobile' ? { provider: operator.value() } : {}), ...(reference.value.trim() && method !== 'cash' ? { reference: reference.value.trim() } : {}) }), reference: () => reference.value.trim() };
}

/** A payment, whole or in part. `due` when less than the whole bill is asked (leaving early). */
function payForm(ctx, s, { due = s.due, whole = false, then, done } = {}) {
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
  const parts = [[t('Tout', 'All'), due], [t('La moitié', 'Half'), Math.round(due / 2)], [t('Une nuit', 'One night'), !whole && s.nights > 1 ? s.items.find((i) => i.kind === 'room')?.unitPrice || 0 : 0]].filter(([, v], i) => v > 0 && (i === 0 || v < due));
  const go = h('button', { class: 'btn btn-primary btn-lg', type: 'submit', form: 'ht-pay' }, t('Encaisser', 'Take the payment'));
  const m = openModal({ title: whole ? t(`Encaisser le groupe, ${roomsCount(s.group.size)}`, `Group payment, ${roomsCount(s.group.size)}`) : t(`Encaisser, chambre ${s.roomName}`, `Payment, room ${s.roomName}`), iconName: 'cash', body: h('form', { id: 'ht-pay', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    alert.classList.add('hidden');
    try {
      const given = Number(amount.value);
      const payments = [{ ...how.value(), amount: given }];
      const res = await signed('hotel', 'cash', (sign) => post(`${base}/stays/${s.id}/pay`, { payments, clientKey: key, ...(whole ? { group: true } : {}), sign }));
      if (!res) return;
      m.close();
      toast(res.change > 0 ? t(`Encaissé. Rendez ${fmtMoney(res.change)}`, `Received. Give back ${fmtMoney(res.change)}`) : t('Paiement enregistré', 'Payment recorded'));
      cashDrawer(ctx.meta.company, payments);
      // Leaving: the invoice that follows is the receipt.
      if (then) return then();
      giveReceipt(partialReceipt(res.stay, [{ ...payments[0], amount: given - (res.change || 0) }], Math.max(0, whole ? res.stay.group.due : res.stay.due)), ctx.meta.company, { phone: s.phone, logoUrl: receiptLogo(ctx.meta.company, 'hotel') });
      done?.();
    } catch (err) { showError(alert, err); } finally { go.disabled = false; }
  } },
  h('div', { class: 'pp-expected' }, h('span', {}, t('Reste à payer', 'Left to pay')), h('b', {}, fmtMoney(due))),
  then ? null : h('div', { class: 'gap ht-parts' }, ...parts.map(([label, v]) => h('button', { class: 'btn btn-soft', type: 'button', onclick: () => { amount.value = v; draw(); } }, label))),
  field(t('Montant reçu', 'Amount received'), amount), how.el, says, alert),
  actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), go] });
}

/** Check-out: nights really slept or all of them, what is left to pay or to give back, then the invoice. */
function depart(ctx, s, done) {
  const early = s.checkout > serviceDay();
  const bill = choices([['real', t('Les nuits passées', 'The nights spent')], ['planned', t('Toutes les nuits prévues', 'Every night planned')]], 'real');
  const billTo = h('input', { maxlength: 120, autocomplete: 'off', placeholder: s.customerName });
  const alert = alertBox();
  const finish = (res) => {
    m.close();
    toast(res.invoice ? t(`Départ enregistré, facture ${res.invoice.number}`, `Checked out, invoice ${res.invoice.number}`) : t('Départ enregistré', 'Checked out'));
    done?.();
    if (res.invoice) giveReceipt(invoiceReceipt(res.invoice), ctx.meta.company, { title: t('Facture', 'Invoice'), phone: s.phone, logoUrl: receiptLogo(ctx.meta.company, 'hotel') });
  };
  const send = (more = {}, purpose = 'cash') => signed('hotel', purpose, (sign) => post(`${base}/stays/${s.id}/depart`, { ...(early && bill.value() === 'planned' ? { bill: 'planned' } : {}), billTo: billTo.value.trim(), ...more, sign }), purpose === 'cash' ? { title: t('Qui enregistre le départ ?', 'Who is checking the guest out?') } : {});
  async function run() {
    alert.classList.add('hidden');
    go.disabled = true;
    try { const res = await send(); if (res) finish(res); } catch (err) {
      if (err.code === 'due') payForm(ctx, s, { due: err.details.due, then: run });
      else if (err.code === 'refund_needed') giveBack(err.details.refund);
      else showError(alert, err);
    } finally { go.disabled = false; }
  }
  function giveBack(sum) {
    const how = moneyFields({ refund: true });
    const wrong = alertBox();
    const w = openModal({ title: t('Rendre l’argent au client', 'Give the money back'), iconName: 'cash', body: h('div', {}, h('div', { class: 'pp-expected' }, h('span', {}, t('À rendre', 'To give back')), h('b', {}, fmtMoney(sum))), how.el, wrong),
      actions: [h('button', { class: 'btn', type: 'button', onclick: () => w.close() }, t('Annuler', 'Cancel')), h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
        try { const res = await send({ refundMethod: how.method(), refundReference: how.reference() }, 'manager'); if (res) { w.close(); finish(res); } } catch (err) { showError(wrong, err); }
      } }, t('C’est rendu', 'Given back'))] });
  }
  const go = h('button', { class: 'btn btn-primary btn-lg', type: 'button', onclick: run }, icon('logout'), t('Valider le départ', 'Check out'));
  const m = openModal({ title: t(`Départ de ${s.customerName}`, `${s.customerName} checks out`), iconName: 'logout', body: h('div', {},
    h('div', { class: 'ht-infos' }, h('div', { class: 'ht-info' }, h('small', {}, t('Chambre', 'Room')), h('b', {}, s.roomName)), h('div', { class: 'ht-info' }, h('small', {}, t('Séjour', 'Stay')), h('b', {}, `${dates(s)} · ${nights(s.nights)}`)),
      h('div', { class: 'ht-info' }, h('small', {}, early ? t('Déjà payé', 'Already paid') : t('Reste à payer', 'Left to pay')), h('b', {}, fmtMoney(early ? s.paidAmount : Math.max(0, s.due))))),
    early ? group(t(`Départ prévu le ${dm(s.checkout)}. À facturer :`, `Departure planned on ${dm(s.checkout)}. To bill:`), bill.el) : null,
    field(t('Facture au nom de (facultatif)', 'Invoice made out to (optional)'), billTo), alert),
  actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), go] });
}

/** Cancelled by the hotel or the guest, or never came: the reason, and what is given back. */
function closeStay(s, what, done) {
  const no = what === 'no-show';
  const app = s.byApp ? ` ${t('Le client le verra dans son appli.', 'The guest will see it in their app.')}` : '';
  const reason = h('input', { maxlength: 200, autocomplete: 'off' });
  // Booked together: only this room, or all of them.
  const mates = (s.group?.members || []).filter((x) => x.status === s.status).length;
  const pending = s.status === 'pending';
  let all = pending && mates > 1;
  const paid = () => (all ? s.group.paid : s.paidAmount);
  const refund = h('input', { type: 'number', inputmode: 'numeric', min: 0, step: 'any', value: no ? 0 : paid() });
  const scope = !pending && mates > 1 ? choices([[false, t(`Seulement la ${s.roomName}`, `Only ${s.roomName}`)], [true, t(`Les ${mates} chambres du groupe`, `All ${mates} rooms of the group`)]], false, (v) => { all = v; refund.value = no ? 0 : paid(); drawPaid(); show(); }) : null;
  const paidLine = h('p', {});
  const drawPaid = () => { paidLine.textContent = t(`Le client a payé ${fmtMoney(paid())}.`, `The guest paid ${fmtMoney(paid())}.`); money.classList.toggle('hidden', !(paid() > 0)); };
  const how = moneyFields({ refund: true });
  const alert = alertBox();
  const show = () => how.el.classList.toggle('hidden', !(Number(refund.value) > 0));
  const money = h('div', {}, paidLine, field(t('Montant à rendre', 'Amount to give back'), refund), how.el);
  refund.addEventListener('input', show);
  drawPaid();
  show();
  const go = h('button', { class: 'btn btn-danger', type: 'button', onclick: async () => {
    alert.classList.add('hidden');
    go.disabled = true;
    try {
      const back = paid() > 0 ? Number(refund.value || 0) : null;
      const res = await signed('hotel', back > 0 ? 'manager' : 'order', (sign) => post(`${base}/stays/${s.id}/${what}`, { reason: reason.value.trim(), ...(all ? { group: true } : {}), ...(back == null ? {} : { refund: back, refundMethod: how.method(), refundReference: how.reference() }), sign }), back > 0 ? {} : { title: t('Qui annule ?', 'Who is cancelling?') });
      if (!res) return;
      m.close();
      toast(t('La chambre est de nouveau libre', 'The room is free again'));
      done?.();
    } catch (err) { showError(alert, err); } finally { go.disabled = false; }
  } }, no ? t('Marquer non venu', 'Mark as no-show') : t('Annuler la réservation', 'Cancel the booking'));
  const m = openModal({ title: no ? t(`${s.customerName} n’est pas venu`, `${s.customerName} did not come`) : t('Annuler la réservation', 'Cancel the booking'), iconName: 'close',
    body: h('div', {}, h('p', {}, `${s.customerName} · ${pending && s.group ? s.group.rooms : `${t('chambre', 'room')} ${s.roomName}`} · ${dates(s)}.${app}`), field(t('Motif (facultatif)', 'Reason (optional)'), reason),
      scope ? group(t('Pour', 'For'), scope.el) : null, money, alert),
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Garder', 'Keep')), go] });
}

/* ============================================================================
   Housekeeping
   ============================================================================ */
async function housekeeping(ctx) {
  const { content, ctl } = ctx;
  let filter = 'todo';
  let rows = [];
  let drawn = '';
  const segs = h('div', { class: 'segmented' });
  const host = h('div', {}, loading());
  content.append(pageHead(t('Ménage', 'Housekeeping')), h('div', { class: 'mg-stack' }, h('div', { class: 'mg-tools' }, segs), host));
  const FILTERS = [['todo', t('À faire', 'To do'), (r) => ['dirty', 'cleaning'].includes(r.state)], ['all', t('Toutes', 'All'), () => true], ['leaving', t('Départs du jour', 'Leaving today'), (r) => r.leaving], ['out', t('Hors service', 'Out of order'), (r) => r.state === 'out']];
  async function set(r, state_, more = {}, btn) {
    if (btn) btn.disabled = true;
    try { await post(`${base}/rooms/${r.id}/state`, { state: state_, ...more }); await load(); return true; } catch (err) { toastError(err); if (btn) btn.disabled = false; return false; }
  }
  function outForm(r) {
    const note = h('input', { maxlength: 200, autocomplete: 'off', placeholder: t('Climatisation en panne', 'Air conditioning down') });
    const until = h('input', { type: 'date', min: addDays(serviceDay(), 1) });
    const m = openModal({ title: t(`Chambre ${r.name} hors service`, `Room ${r.name} out of order`), iconName: 'alert', body: h('div', {}, h('p', { class: 'muted' }, t('Elle ne pourra plus être réservée, ni ici ni dans l’appli.', 'It can no longer be booked, here or in the app.')), field(t('Raison', 'Reason'), note), field(t('Reprise le (vide : on ne sait pas encore)', 'Back on (empty: not known yet)'), until)),
      actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), h('button', { class: 'btn btn-danger', type: 'button', onclick: async () => { if (await set(r, 'out', { note: note.value.trim(), until: until.value || null })) m.close(); } }, t('Mettre hors service', 'Put out of order'))] });
  }
  function card(r) {
    const btn = (label, to, cls = '') => h('button', { class: `btn ${cls}`, type: 'button', onclick: (e) => set(r, to, {}, e.currentTarget) }, label);
    const acts = { dirty: [btn(t('Commencer', 'Start'), 'cleaning', 'btn-soft'), btn(t('Propre', 'Clean'), 'clean', 'btn-primary')], cleaning: [btn(t('Terminé', 'Done'), 'clean', 'btn-primary')], clean: [btn(t('À nettoyer', 'To clean'), 'dirty')], out: [btn(t('Remettre en service', 'Back in service'), 'dirty', 'btn-soft')] }[r.state];
    return h('div', { class: `card ht-clean ${r.state}` },
      h('div', { class: 'ht-clean-top' }, h('b', {}, r.name), stateBadge(r.state)),
      h('small', {}, [r.type, r.floor].filter(Boolean).join(' · ')),
      h('div', { class: 'ht-tags' }, r.arriving && r.state !== 'clean' ? badge(t('Arrivée aujourd’hui', 'Arrival today'), 'danger') : r.arriving ? badge(t('Arrivée aujourd’hui', 'Arrival today')) : null, r.leaving ? badge(t('Départ aujourd’hui', 'Leaving today'), 'warn') : r.occupied ? badge(t('Occupée', 'Occupied'), 'grey') : null),
      r.stateNote || r.outUntil ? h('small', {}, [r.stateNote, r.outUntil ? t(`reprise le ${dm(r.outUntil)}`, `back on ${dm(r.outUntil)}`) : null].filter(Boolean).join(' · ')) : r.stateAt && r.state !== 'clean' ? h('small', { class: 'muted' }, t(`Depuis ${fmtTime(r.stateAt)}`, `Since ${fmtTime(r.stateAt)}`)) : null,
      h('div', { class: 'gap ht-clean-acts' }, ...acts, r.state !== 'out' && !r.occupied ? h('button', { class: 'icon-btn', type: 'button', title: t('Hors service', 'Out of order'), 'aria-label': t(`Mettre la chambre ${r.name} hors service`, `Put room ${r.name} out of order`), onclick: () => outForm(r) }, icon('alert')) : null));
  }
  function draw() {
    clear(segs).append(...FILTERS.map(([k, label, keep]) => { const n = rows.filter(keep).length; return h('button', { class: `seg${k === filter ? ' on' : ''}${k === 'todo' && n ? ' alert' : ''}`, type: 'button', 'aria-pressed': String(k === filter), onclick: () => { filter = k; draw(); } }, label, h('small', {}, String(n))); }));
    const list = rows.filter(FILTERS.find(([k]) => k === filter)[2]);
    // The room someone waits for comes first.
    if (filter === 'todo') list.sort((a, b) => Number(b.arriving) - Number(a.arriving));
    clear(host).append(list.length ? h('div', { class: 'ht-cleans' }, ...list.map(card)) : h('div', { class: 'card' }, empty(!rows.length ? t('Aucune chambre pour l’instant.', 'No rooms yet.') : filter === 'todo' ? t('Toutes les chambres sont prêtes.', 'Every room is ready.') : t('Rien ici.', 'Nothing here.'), rows.length && filter === 'todo' ? 'check' : 'bed')));
  }
  async function load() {
    try {
      const next = await get(`${base}/housekeeping`);
      if (JSON.stringify(next) === drawn) return;
      drawn = JSON.stringify(next);
      rows = next;
      draw();
    } catch (err) { if (!drawn) clear(host).append(empty(err.message)); }
  }
  await load();
  ctl.every(() => { if (!document.hidden && !document.querySelector('.modal-overlay')) load(); }, 10000);
}

/* ============================================================================
   Till
   ============================================================================ */
async function till(ctx) {
  const { content, ctl } = ctx;
  const day = h('input', { type: 'date', value: serviceDay(0), 'aria-label': t('Date de clôture', 'Closing date'), onchange: () => closing() });
  const top = h('div', {});
  const list = h('div', {}, loading());
  const cards = h('div', { class: 'acc-two till-day' });
  let closed = null;
  let drawn = '';
  const print = h('button', { class: 'btn', type: 'button', onclick: () => closed && openModal({ title: t(`Clôture du ${fmtDate(closed.date)}`, `Cash closing ${fmtDate(closed.date)}`),
    body: h('div', { class: 'invoice' }, h('p', {}, `${t('Total encaissé', 'Total collected')} : ${fmtMoney(closed.total)} · ${closed.count} ${t('paiements', 'payments')}`),
      h('table', {}, h('tbody', {}, ...Object.entries(closed.byMethod).map(([k, v]) => h('tr', {}, h('td', {}, lbl(METHOD_LABEL[k])), h('td', { class: 'right' }, fmtMoney(v)))))), ...closingTables(closed)),
    actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: () => window.print() }, icon('print'), t('Imprimer', 'Print'))] }) }, icon('print'), t('Imprimer la clôture', 'Print the closing'));
  content.append(pageHead(t('Caisse', 'Cashier'), onScreen() ? null : day, onScreen() ? null : print), top, h('section', { class: 'mg-stack' }, h('h3', { class: 'ht-h' }, t('À encaisser sur place', 'To collect in house')), list), cards);
  const refresh = () => { load(); closing(); };
  async function load() {
    try {
      const { rows } = await get(`${base}/stays?when=inhouse`);
      const due = rows.filter((s) => s.due > 0).sort((a, b) => a.checkout.localeCompare(b.checkout));
      if (JSON.stringify(due) === drawn) return;
      drawn = JSON.stringify(due);
      clear(list).append(due.length ? listRows(due.map((s) => ({ ...stayRow(ctx, s, refresh), actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: () => payForm(ctx, s, { done: refresh }) }, t('Encaisser', 'Collect'))] })))
        : h('div', { class: 'card' }, empty(t('Tous les clients sur place ont payé.', 'Every guest in house has paid.'), 'check')));
    } catch (err) { if (!drawn) clear(list).append(empty(err.message)); }
  }
  async function closing() {
    if (onScreen()) return; // the day's figures stay with the manager
    try {
      const c = await get(`${base}/closing?date=${day.value}`);
      closed = c;
      clear(top).append(hero({ label: c.date === serviceDay(0) ? t('Encaissé aujourd’hui', 'Collected today') : t(`Encaissé, ${longDay(c.date).toLowerCase()}`, `Collected, ${longDay(c.date)}`), value: fmtMoney(c.total),
        side: [...Object.entries(c.byMethod).filter(([, v]) => v).map(([k, v]) => ({ label: lbl(METHOD_LABEL[k]), value: fmtMoney(v) })), { label: t('Encaissements', 'Payments'), value: c.count }] }));
      clear(cards).append(h('div', { class: 'card' }, cardHead('cash', t('Espèces à remettre', 'Cash to hand over')), tillList(base, c.date, c.till, closing)),
        h('div', { class: 'card' }, cardHead('users', t('Ventes par personne', 'Sales per person')), salesList(c.sales)));
    } catch (err) { toastError(err); }
  }
  await Promise.all([load(), closing()]);
  ctl.every(() => { if (!document.hidden && !document.querySelector('.modal-overlay')) load(); }, 10000);
}

/* ============================================================================
   Reports: how full the hotel was, what a night brings in, what was invoiced
   ============================================================================ */
async function reports(ctx) {
  const { content } = ctx;
  const from = h('input', { type: 'date', 'aria-label': t('Du', 'From'), value: serviceDay(-29) });
  const to = h('input', { type: 'date', 'aria-label': t('Au', 'To'), value: serviceDay(0) });
  const out = h('div', { class: 'stack' }, loading());
  let shown = null;
  const custom = () => { segs.forEach((x) => x.classList.remove('on')); load(); };
  const range = dateRange(from, to, () => custom());
  const segs = [[t('7 jours', '7 days'), -6], [t('30 jours', '30 days'), -29], [t('Ce mois', 'This month'), null]].map(([label, a]) => h('button', { class: `seg${a === -29 ? ' on' : ''}`, type: 'button', onclick: (e) => {
    from.value = a === null ? `${serviceDay().slice(0, 7)}-01` : serviceDay(a);
    to.value = serviceDay(0);
    range.update();
    segs.forEach((x) => x.classList.toggle('on', x === e.currentTarget));
    load();
  } }, label));
  content.append(pageHead(t('Rapports', 'Reports'), h('button', { class: 'btn', type: 'button', onclick: exportCsv }, icon('doc'), t('Exporter CSV', 'Export CSV'))),
    h('div', { class: 'toolbar' }, h('div', { class: 'segmented' }, ...segs), range), out);
  const pct = (n) => `${fmtNum(n)} %`;
  async function load() {
    try {
      const q = `from=${from.value}&to=${to.value}`;
      const [o, r] = await Promise.all([get(`${base}/occupancy?${q}`), get(`${base}/reports?${q}`)]);
      shown = { o, r };
      const label = (d) => ({ label: dayMonth(d.date), title: longDay(d.date) });
      clear(out).append(...[
        hero({ label: t('Taux d’occupation', 'Occupancy rate'), value: pct(o.rate), note: t(`${n1(o.sold, 'nuit vendue', 'nuits vendues')} sur ${fmtNum(o.rooms * o.days.length)}`, `${n1(o.sold, 'night', 'nights')} sold of ${fmtNum(o.rooms * o.days.length)}`),
          side: [{ label: t('Prix moyen d’une nuit', 'Average night price'), value: fmtMoney(o.average) }, { label: t('Revenu par chambre et par jour', 'Revenue per room per day'), value: fmtMoney(o.perRoom) }, { label: t('Factures', 'Invoices'), value: r.orders }] }),
        facts([{ icon: 'cash', label: t('Facturé TTC', 'Invoiced incl. tax'), value: fmtMoney(r.revenue) }, { icon: 'bed', label: t('Nuitées', 'Nights'), value: fmtMoney(o.revenue) }, { icon: 'tag', label: t('Remises', 'Discounts'), value: fmtMoney(r.discounts?.total || 0) }, { icon: 'close', label: t('Annulations', 'Cancellations'), value: r.cancelled }]),
        o.days.length > 1 ? h('div', { class: 'card' }, cardHead('trend', t('Revenu des chambres par nuit', 'Room revenue per night')), areaChart(o.days.map((d) => ({ ...label(d), value: d.revenue })))) : null,
        o.days.length <= 62 ? h('div', { class: 'card' }, cardHead('bed', t('Chambres vendues par nuit', 'Rooms sold per night')), columns(o.days.map((d) => ({ ...label(d), value: d.sold })), { format: (n) => fmtNum(n) })) : null,
        h('div', { class: 'fig-two' },
          h('div', { class: 'card' }, cardHead('wallet', t('Modes de paiement', 'Payment methods')), r.orders ? payMethods(Object.entries(r.byPayment).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ key: k, value: v }))) : empty(t('Aucune facture sur la période.', 'No invoice in this period.'), 'invoice')),
          h('div', { class: 'card' }, cardHead('star', t('Ce qui se vend', 'What sells')), r.topProducts.length ? rankList(r.topProducts) : empty(t('Rien de vendu sur la période.', 'Nothing sold in this period.'), 'tag'))),
      ].filter(Boolean));
    } catch (err) { toastError(err); }
  }
  function exportCsv() {
    if (!shown) return;
    const lines = [[t('Nuit', 'Night'), t('Chambres vendues', 'Rooms sold'), t('Occupation (%)', 'Occupancy (%)'), t('Revenu des chambres', 'Room revenue')], ...shown.o.days.map((d) => [d.date, d.sold, shown.o.rooms ? Math.round((d.sold / shown.o.rooms) * 100) : 0, d.revenue])];
    download(`occupation-${from.value}_${to.value}.csv`, new Blob([`\ufeff${lines.map((l) => l.map(csvEscape).join(',')).join('\n')}`], { type: 'text/csv;charset=utf-8' }));
  }
  await load();
}

/* ============================================================================
   The hotel's own settings, and what the Sika app shows of it
   ============================================================================ */
async function settings(ctx) {
  const { content, meta } = ctx;
  let s;
  let types;
  try { [s, types] = await Promise.all([get(`${base}/settings`), get(`${base}/roomtypes`)]); } catch (err) { content.append(empty(err.message)); return; }
  const locked = !can(ctx, 'manage');
  const checkin = h('input', { type: 'time', value: s.checkin, disabled: locked });
  const checkout = h('input', { type: 'time', value: s.checkout, disabled: locked });
  const policy = h('textarea', { rows: 3, maxlength: 600, disabled: locked, placeholder: t('Annulation gratuite jusqu’à la veille…', 'Free cancellation until the day before…') });
  policy.value = s.policy;
  const stars = choices([[0, t('Non classé', 'Not rated')], ...[1, 2, 3, 4, 5].map((n) => [n, `${n} ★`])], s.stars);
  const on = new Set(s.amenities);
  const picks = h('div', { class: 'chips wrap' });
  const drawPicks = () => clear(picks).append(...s.all.map((a) => h('button', { class: `chip${on.has(a.v) ? ' on' : ''}`, type: 'button', disabled: locked, 'aria-pressed': String(on.has(a.v)), onclick: () => { if (on.has(a.v)) on.delete(a.v); else on.add(a.v); drawPicks(); } }, lbl(a))));
  drawPicks();
  const save = locked ? null : h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    save.disabled = true;
    try { await put(`${base}/settings`, { checkin: checkin.value, checkout: checkout.value, policy: policy.value, stars: stars.value(), amenities: [...on] }); toast(t('Enregistré', 'Saved')); } catch (err) { toastError(err); } finally { save.disabled = false; }
  } }, t('Enregistrer', 'Save'));
  // What is still missing for guests to find and book this hotel in the app.
  const app = types.filter((x) => x.onApp && x.rooms > 0);
  const c = meta.company;
  const ways = PROVIDERS.filter(([k]) => c.mobileMoney?.[k]?.enabled).map(([, name]) => name);
  const check = (ok, title, sub, href) => ({ lead: tile(icon(ok ? 'check' : 'alert'), ok ? 'ok' : 'danger'), title, sub, href: ok ? null : href });
  const ready = [
    ...(c.appReview ? [check(false, t('Pas encore validé par l’équipe SIKA', 'Not approved by the SIKA team yet'), c.appReview.reason || null)] : []),
    check(c.appVisible !== false, t('Hôtel affiché dans l’appli', 'Hotel shown in the app'), c.appVisible === false ? t('À activer dans « Mon établissement », Page client', 'Turn it on in “My venue”, Guest page') : null, '#/admin/settings'),
    check(hasFeature('reservations'), t('Réservations comprises dans l’offre', 'Bookings included in the plan'), hasFeature('reservations') ? null : t('Voir les offres', 'See the plans'), '#/admin/subscription'),
    check(ways.length > 0, ways.length ? t(`Paiement à l’avance par ${ways.join(' et ')}`, `Paid in advance by ${ways.join(' and ')}`) : t('Pas de numéro marchand Mobile Money', 'No mobile money merchant number'), ways.length ? null : t('Sans lui, aucune réservation dans l’appli : une chambre se paie à l’avance', 'Without it, no booking in the app: a room is paid for in advance'), '#/admin/settings'),
    check(app.length > 0, app.length ? t(`${n1(app.length, 'type de chambre réservable', 'types de chambre réservables')}`, `${n1(app.length, 'room type', 'room types')} can be booked`) : t('Aucun type de chambre réservable', 'No room type can be booked'), app.length ? app.map((x) => x.name).join(', ') : t('Cochez « Réservable dans l’appli Sika » et ajoutez les chambres', 'Tick “Can be booked in the Sika app” and add the rooms'), '#/app/hotel/roomtypes'),
    check(app.some((x) => x.photo?.hasData), t('Photos des chambres', 'Room pictures'), app.some((x) => x.photo?.hasData) ? null : t('Un hôtel sans photo est rarement choisi', 'A hotel without pictures is rarely chosen'), '#/app/hotel/roomtypes'),
    check(!!c.online?.origin, t('Position sur la carte', 'Position on the map'), c.online?.origin ? null : t('Pour les recherches près du client', 'For searches near the guest'), '#/admin/settings')];
  content.append(pageHead(t('Réglages de l’hôtel', 'Hotel settings'), save), h('div', { class: 'mg-stack' },
    h('div', { class: 'card' }, cardHead('mobile', t('Dans l’appli Sika', 'In the Sika app')), listRows(ready)),
    await tablesCard(ctx),
    h('div', { class: 'card' }, cardHead('calendar', t('Arrivées et réservations', 'Arrivals and bookings')),
      h('div', { class: 'form-grid' }, field(t('Chambres données à partir de', 'Rooms given from'), checkin), field(t('Chambres rendues avant', 'Rooms left before'), checkout),
        field(t('Conditions (annulation, animaux…)', 'Conditions (cancellation, pets…)'), policy, 'wide'))),
    h('div', { class: 'card' }, cardHead('star', t('Ce que propose l’hôtel', 'What the hotel offers')), group(t('Étoiles', 'Stars'), stars.el), group(t('Équipements', 'Amenities'), picks))));
}

/** The hotel's restaurant and bar: venues of their own, whose bills can go on the guests' rooms. */
async function tablesCard({ meta }) {
  if (meta.user.role !== 'owner') return '';
  const host = h('div', { class: 'card' });
  const types = meta.establishmentTypes || [];
  const typeName = (k) => lbl(types.find((x) => x.id === k)?.label) || k;
  const link = async (x, linked) => { try { await put(`/api/sites/${x.id}/hotel`, { linked }); toast(linked ? t('Relié à l’hôtel', 'Linked to the hotel') : t('Détaché de l’hôtel', 'Detached from the hotel')); await draw(); } catch (err) { toastError(err); } };
  function add(type) {
    const name = h('input', { maxlength: 120, value: `${type === 'bar' ? t('Bar', 'Bar') : t('Restaurant', 'Restaurant')} ${meta.company.name}` });
    const alert = alertBox();
    const go = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
      go.disabled = true;
      try { await post('/api/sites', { name: name.value.trim(), establishmentType: type, ofHotel: true }); m.close(); toast(t('Créé. Ouvrez-le pour mettre sa carte, ses tables et son équipe.', 'Created. Open it to add its menu, tables and team.')); await draw(); } catch (err) { showError(alert, err); go.disabled = false; }
    } }, t('Créer', 'Create'));
    const m = openModal({ title: type === 'bar' ? t('Bar de l’hôtel', 'Hotel bar') : t('Restaurant de l’hôtel', 'Hotel restaurant'), iconName: type === 'bar' ? 'cocktail' : 'dining', body: h('div', {}, field(t('Nom', 'Name'), name), alert), actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), go] });
  }
  async function open(x) { try { await post(`/api/sites/${x.id}/switch`); location.hash = '#/app'; location.reload(); } catch (err) { toastError(err); } }
  async function draw() {
    const { sites, canAdd } = await get('/api/sites');
    const others = sites.filter((x) => !x.current && x.establishmentType !== 'hotel');
    const mine = others.filter((x) => x.hotelId === meta.company.id);
    const free = others.filter((x) => !x.hotelId);
    clear(host).append(...[cardHead('dining', t('Restaurant et bar de l’hôtel', 'The hotel’s restaurant and bar')),
      h('p', { class: 'muted' }, t('Ils ont leur carte, leurs tables, leur cuisine et leur caisse. À la caisse, une commande peut être mise sur la chambre d’un client : il la paie à son départ.', 'They have their own menu, tables, kitchen and till. At the till, an order can be put on a guest’s room: they pay it when they leave.')),
      mine.length ? listRows(mine.map((x) => ({ lead: tile(icon(x.establishmentType === 'restaurant' ? 'dining' : 'cocktail')), title: x.name, sub: typeName(x.establishmentType),
        actions: [h('button', { class: 'btn btn-soft', type: 'button', onclick: () => open(x) }, t('Ouvrir', 'Open')), h('button', { class: 'btn', type: 'button', onclick: () => link(x, false) }, t('Détacher', 'Detach'))] }))) : null,
      canAdd ? h('div', { class: 'gap ht-billacts' }, h('button', { class: 'btn btn-soft', type: 'button', onclick: () => add('restaurant') }, icon('plus'), t('Créer le restaurant', 'Create the restaurant')), h('button', { class: 'btn btn-soft', type: 'button', onclick: () => add('bar') }, icon('plus'), t('Créer le bar', 'Create the bar')))
        : h('p', { class: 'muted small' }, t('Compris dans l’offre Premium.', 'Included in the Premium plan.')),
      free.length ? h('div', { class: 'ht-link' }, h('small', { class: 'muted' }, t('Déjà dans vos établissements :', 'Already among your venues:')), h('div', { class: 'chips wrap' }, ...free.map((x) => h('button', { class: 'chip', type: 'button', onclick: () => link(x, true) }, t(`Relier ${x.name}`, `Link ${x.name}`))))) : null].filter(Boolean));
  }
  try { await draw(); } catch (err) { return ''; }
  return host;
}
