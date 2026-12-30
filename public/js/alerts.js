// Staff alerts while the app is open (level 1, no push): every 20 s the app asks the server what is
// going on (/alerts), compares with the previous answer and, for each new event, plays a chime,
// vibrates (Android), shows a banner that opens the right screen, and keeps counters on the tabs.
// Nothing runs while the app is in the background (the phone suspends it anyway).
import { get, t, state, fmtMoney, fmtDate, fmtTime } from './core.js';
import { h, icon, swipeAway } from './ui.js';

const POLL_MS = 20_000;
const SOUND_KEY = 'sika_alert_sound';

// Which events ring for which role. Badges on the tabs are shown to everyone concerned.
const ROLE_EVENTS = {
  kitchen: ['toCook'],
  barman: ['toCook', 'counterReady', 'ready', 'qr', 'momo', 'toLeave'],
  waiter: ['ready', 'qr', 'toLeave', 'booking'],
  driver: ['toLeave'],
  screen_floor: ['ready', 'qr', 'booking'],
  screen_bar: ['toCook', 'counterReady', 'momo', 'booking'],
  screen_kitchen: ['toCook'],
  screen_desk: ['booking'],
  screen_counter: ['booking', 'overdue'],
  screen_housekeeping: ['toClean'],
  cashier: ['counterReady', 'qr', 'momo', 'toLeave', 'booking'],
  manager: ['overdue', 'papers', 'late', 'qr', 'momo', 'toLeave', 'lowStock', 'review', 'booking'],
  admin: ['overdue', 'papers', 'late', 'qr', 'momo', 'toLeave', 'lowStock', 'review', 'booking'],
  owner: ['overdue', 'papers', 'late', 'qr', 'momo', 'toLeave', 'lowStock', 'review', 'booking'],
};
// On these screens the matching events ring too, whatever the role (an owner helping in the kitchen).
const PAGE_EVENTS = { kitchen: ['toCook'], bar: ['toCook', 'counterReady'], plan: ['ready'], pos: ['ready'], cashier: ['momo'], housekeeping: ['toClean'] };

let timer = null;
let modId = null;
let who = ''; // venue + account: another sign-in starts from scratch
let prev = null;
let busy = false;
let counts = { kitchen: 0, bar: 0, ready: 0, momo: 0, toLeave: 0, requests: 0, bookings: 0, toClean: 0 };
let currentPage = '';

export const soundOn = () => localStorage.getItem(SOUND_KEY) !== 'off';
export function setSound(on) {
  localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
  if (on) { unlockAudio(); chime(false); }
}

/** Starts (or keeps) the polling for this venue. Called on every screen of the app. */
export function startAlerts(meta, page) {
  currentPage = page || '';
  const m = meta.modules[0];
  if (!m) return;
  const key = `${meta.company.id}:${meta.user.id}`;
  if (timer && who === key) return;
  stopAlerts();
  modId = m.id;
  who = key;
  prev = null;
  poll();
  timer = setInterval(poll, POLL_MS);
}

export function stopAlerts() {
  if (timer) clearInterval(timer);
  timer = null;
  modId = null;
  who = '';
  prev = null;
  counts = { kitchen: 0, bar: 0, ready: 0, momo: 0, toLeave: 0, requests: 0, bookings: 0, toClean: 0 };
}

document.addEventListener('visibilitychange', () => { if (!document.hidden && timer) poll(); });

async function poll() {
  if (busy || document.hidden || !modId || !state.token) return;
  busy = true;
  try {
    const now = await get(`/api/m/${modId}/alerts?lang=${state.lang}`);
    // Each preparation screen its own badge (older servers: everything on the kitchen).
    counts = { kitchen: now.stations?.kitchen ?? now.cooking ?? 0, bar: now.stations?.bar ?? 0, ready: now.tables ?? now.ready?.length ?? 0, momo: now.momo?.length ?? 0, toLeave: now.toLeave?.length ?? 0, requests: now.requests?.length ?? 0, bookings: now.bookings?.length ?? 0, toClean: now.toClean?.length ?? 0 };
    applyBadges();
    if (prev) notify(diff(prev, now));
    prev = now;
  } catch { /* offline or signed out: try again at the next tick */ }
  finally { busy = false; }
}

function diff(before, now) {
  const newOnes = (key) => {
    const seen = new Set((before[key] || []).map((x) => x.id));
    return (now[key] || []).filter((x) => !seen.has(x.id));
  };
  const L = state.lang === 'en';
  const events = [];
  // Dishes ring for the Kitchen screen, drinks for the Bar screen.
  for (const station of ['kitchen', 'bar']) {
    const toCook = newOnes('toCook').filter((i) => (i.station || 'kitchen') === station);
    if (!toCook.length) continue;
    const places = [...new Set(toCook.map((i) => i.place))].join(', ');
    events.push({ type: 'toCook', urgent: true, page: station, icon: station === 'bar' ? 'cocktail' : 'kitchen',
      title: station === 'bar' ? (L ? 'New drinks to prepare' : 'Nouvelles boissons à préparer') : (L ? 'New order to prepare' : 'Nouvelle commande à préparer'),
      text: `${places} · ${toCook.map((i) => `${i.qty} × ${i.name}`).slice(0, 3).join(', ')}${toCook.length > 3 ? '…' : ''}` });
  }
  for (const i of newOnes('ready')) {
    events.push({ type: 'ready', urgent: true, page: 'plan', icon: 'check',
      title: L ? 'Ready to serve' : 'Prêt à servir', text: [i.place, i.server, `${i.qty} × ${i.name}`].filter(Boolean).join(' · ') });
  }
  // A dish for a guest at the counter: the bar is called, not the room.
  for (const i of newOnes('counterReady')) {
    events.push({ type: 'counterReady', urgent: true, page: 'bar', icon: 'check',
      title: L ? 'Dish ready for the counter' : 'Plat prêt pour le comptoir', text: `${i.place} · ${i.qty} × ${i.name}` });
  }
  for (const o of newOnes('toLeave')) {
    events.push({ type: 'toLeave', urgent: true, page: 'deliveries', icon: 'scooter',
      title: L ? 'Delivery ready to leave' : 'Livraison prête à partir',
      text: [o.number, o.name, o.rider || (L ? 'pick a rider' : 'livreur à choisir')].filter(Boolean).join(' · ') });
  }
  // Deliveries for later: given or offered (rider), or nobody took them (team).
  for (const o of newOnes('called')) {
    events.push({ type: 'toLeave', urgent: true, page: 'deliveries', icon: 'scooter',
      title: o.alone ? (L ? 'No rider yet' : 'Aucun livreur') : (L ? 'Delivery run' : 'Course à faire'),
      text: [o.number, o.name, `${L ? 'for' : 'pour'} ${fmtTime(o.for)}`].filter(Boolean).join(' · ') });
  }
  for (const b of newOnes('qr')) {
    events.push({ type: 'qr', urgent: true, page: 'plan', icon: 'qr',
      title: L ? 'New QR order' : 'Nouvelle commande QR',
      text: [b.place, b.server || (b.nobody ? (L ? 'No waiter' : 'Sans serveur') : ''), `${b.count} ${L ? 'item' : 'article'}${b.count > 1 ? 's' : ''}`].filter(Boolean).join(' · ') });
  }
  if (modId !== 'hotel' && modId !== 'rental') for (const o of newOnes('late')) {
    const min = Math.max(1, Math.floor((Date.parse(now.at) - Date.parse(o.since)) / 60e3));
    events.push({ type: 'late', urgent: true, page: 'plan', icon: 'clock',
      title: L ? 'QR order not started' : 'Commande QR pas commencée', text: [o.place, L ? `waiting for ${min} min` : `attend depuis ${min} min`, o.server].filter(Boolean).join(' · ') });
  }
  for (const p of newOnes('momo')) {
    events.push({ type: 'momo', urgent: true, page: 'cashier', icon: 'cash',
      title: L ? 'Mobile money to check' : 'Paiement Mobile Money à vérifier',
      text: `${p.place} · ${fmtMoney(p.amount)} · ${L ? 'ref.' : 'réf.'} ${p.reference}` });
  }
  // Asked for in the Sika app: a table, a room, or a vehicle.
  const hours = (m) => `${fmtDate(m.slice(0, 10))} ${m.slice(11, 16)}`; // moments of the place, as src/modules/rental.js writes them
  const bookedFor = (r) => (r.from ? [r.name, r.type, r.amount > 0 ? fmtMoney(r.amount) : null, `${hours(r.from)} → ${hours(r.to)}`] : r.checkin ? [r.name, r.type, r.amount > 0 ? fmtMoney(r.amount) : null, `${fmtDate(r.checkin)} → ${fmtDate(r.checkout)}`]
    : [r.name, `${fmtDate(r.date)}${L ? ' at ' : ' à '}${r.time}`, `${r.people} ${L ? (r.people > 1 ? 'guests' : 'guest') : 'pers.'}`, r.event]).filter(Boolean).join(' · ');
  const booking = (list, page, name, title) => { for (const r of newOnes(list)) events.push({ type: 'booking', urgent: true, page, icon: name, title, text: bookedFor(r) }); };
  const car = modId === 'rental';
  const hotel = !!now.requests && !car;
  booking('bookings', 'reservations', 'calendar', L ? 'Table requested from the app' : 'Table demandée dans l’appli');
  if (car) {
    booking('requests', 'rentals?when=pending', 'car', L ? 'Vehicle booked, payment to check' : 'Véhicule réservé, paiement à vérifier');
    booking('late', 'rentals?when=past', 'alert', L ? 'Paid too late: vehicle gone' : 'Payé trop tard : véhicule déjà pris');
    for (const r of newOnes('overdue')) events.push({ type: 'overdue', urgent: true, page: 'rentals?when=back', icon: 'clock', title: L ? 'Vehicle not back' : 'Véhicule pas rentré', text: `${r.type} · ${r.name} · ${L ? 'due' : 'prévu'} ${hours(r.to)}` });
    for (const v of newOnes('papers')) events.push({ type: 'papers', page: 'vehicles', icon: 'doc', title: L ? 'Vehicle papers to renew' : 'Papiers d’un véhicule à renouveler', text: v.name });
  } else {
    booking('requests', 'stays?when=pending', 'bed', L ? 'Room booked, payment to check' : 'Chambre réservée, paiement à vérifier');
    if (hotel) booking('late', 'stays?when=past', 'alert', L ? 'Paid too late: no room left' : 'Payé trop tard : plus de chambre');
  }
  booking('bookingsOff', car ? 'rentals?when=past' : hotel ? 'stays' : 'reservations', car ? 'car' : hotel ? 'bed' : 'calendar', L ? 'Booking cancelled by the guest' : 'Réservation annulée par le client');
  // A room to clean.
  for (const r of newOnes('toClean')) {
    events.push({ type: 'toClean', urgent: r.first, page: 'housekeeping', icon: 'broom',
      title: L ? `Room ${r.name} to clean` : `Chambre ${r.name} à nettoyer`, text: r.first ? (L ? 'A guest arrives today' : 'Un client arrive aujourd’hui') : '' });
  }
  for (const s of newOnes('lowStock')) {
    events.push({ type: 'lowStock', page: 'stock', icon: 'box',
      title: L ? 'Low stock' : 'Stock bas', text: s.name });
  }
  for (const v of newOnes('reviews')) {
    events.push({ type: 'review', page: 'reviews', icon: 'star',
      title: L ? 'New guest review' : 'Nouvel avis client', text: `${'★'.repeat(v.rating)}${'☆'.repeat(5 - v.rating)}${v.name ? ` · ${v.name}` : ''}` });
  }
  return events;
}

function notify(events) {
  const role = state.meta?.user?.role;
  const wanted = new Set([...(ROLE_EVENTS[role] || []), ...(PAGE_EVENTS[currentPage] || [])]);
  const shown = events.filter((e) => wanted.has(e.type));
  if (!shown.length) return;
  for (const e of shown.slice(0, 3)) banner(e);
  if (soundOn()) chime(shown.some((e) => e.urgent));
  if (navigator.vibrate) navigator.vibrate(shown.some((e) => e.urgent) ? [180, 90, 180] : 120);
}

/** A banner at the top, with the short messages; a tap opens the screen where the event is handled, a slide up sends it away. */
function banner(e) {
  const box = document.getElementById('toasts');
  const el = h('button', {
    class: `alert-banner${e.urgent ? ' urgent' : ''}`, type: 'button',
    onclick: () => { if (el.dataset.moved) return; close(); location.hash = `#/app/${modId}/${e.page}`; },
  }, h('span', { class: 'alert-ico' }, icon(e.icon)), h('span', { class: 'alert-txt' }, h('b', {}, e.title), h('span', {}, e.text)));
  box.prepend(el);
  const banners = box.querySelectorAll('.alert-banner');
  for (let i = 3; i < banners.length; i += 1) banners[i].remove();
  const close = swipeAway(el, e.urgent ? 9000 : 6000);
}

/** Counters on the tab bar and in the side menu (Kitchen: dishes to make, Tables: those with something to do, Till: payments). */
export function applyBadges() {
  if (!modId) return;
  const set = (page, n) => {
    for (const a of document.querySelectorAll(`.tabbar a[href$="/${page}"], .screen-tabs a[href$="/${page}"], .sidebar a[href$="/${page}"]`)) {
      let b = a.querySelector('.count-badge');
      if (!n) { b?.remove(); continue; }
      if (!b) { b = h('span', { class: 'count-badge' }); a.append(b); }
      b.textContent = n > 99 ? '99+' : String(n);
    }
  };
  set('kitchen', counts.kitchen);
  set('bar', counts.bar);
  set('plan', counts.ready);
  set('cashier', counts.momo);
  set('deliveries', counts.toLeave);
  set('stays', counts.requests);
  set('rentals', counts.requests);
  set('reservations', counts.bookings);
  set('housekeeping', counts.toClean);
  // A folded category of the menu still says that something waits inside.
  for (const head of document.querySelectorAll('.side-group > button.side-section')) {
    const n = [...head.parentNode.querySelectorAll('.side-link .count-badge')].reduce((s, b) => s + (parseInt(b.textContent, 10) || 0), 0);
    let b = head.querySelector('.count-badge');
    if (!n) { b?.remove(); continue; }
    if (!b) { b = h('span', { class: 'count-badge' }); head.querySelector('.side-title').after(b); }
    b.textContent = n > 99 ? '99+' : String(n);
  }
}

// ---- sound: a short two-note chime made with Web Audio (no file to download) ----------------
let audio = null;
function unlockAudio() {
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch { audio = null; }
}
// Phones only allow sound after a first touch on the page.
for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, unlockAudio, { passive: true });

function chime(urgent) {
  if (!audio) return;
  const notes = urgent ? [880, 1175, 880, 1175] : [784, 1047];
  const t0 = audio.currentTime + 0.02;
  notes.forEach((f, i) => {
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    const s = t0 + i * 0.16;
    g.gain.setValueAtTime(0.0001, s);
    g.gain.exponentialRampToValueAtTime(0.35, s + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, s + 0.15);
    o.connect(g).connect(audio.destination);
    o.start(s);
    o.stop(s + 0.16);
  });
}
