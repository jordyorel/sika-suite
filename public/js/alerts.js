// Staff alerts while the app is open (level 1, no push): every 20 s the app asks the server what is
// going on (/alerts), compares with the previous answer and, for each new event, plays a chime,
// vibrates (Android), shows a banner that opens the right screen, and keeps counters on the tabs.
// Nothing runs while the app is in the background (the phone suspends it anyway).
import { get, t, state, fmtMoney } from './core.js';
import { h, icon } from './ui.js';

const POLL_MS = 20_000;
const SOUND_KEY = 'sika_alert_sound';

// Which events ring for which role. Badges on the tabs are shown to everyone concerned.
const ROLE_EVENTS = {
  kitchen: ['toCook'],
  barman: ['toCook', 'ready', 'qr', 'momo', 'toLeave'],
  waiter: ['ready', 'qr', 'toLeave'],
  driver: ['toLeave'],
  cashier: ['qr', 'momo', 'toLeave'],
  manager: ['qr', 'momo', 'toLeave', 'lowStock', 'review'],
  admin: ['qr', 'momo', 'toLeave', 'lowStock', 'review'],
  owner: ['qr', 'momo', 'toLeave', 'lowStock', 'review'],
};
// On these screens the matching events ring too, whatever the role (an owner helping in the kitchen).
const PAGE_EVENTS = { kitchen: ['toCook'], bar: ['toCook'], plan: ['ready'], pos: ['ready'], cashier: ['momo'] };

let timer = null;
let modId = null;
let who = ''; // venue + account: another sign-in starts from scratch
let prev = null;
let busy = false;
let counts = { kitchen: 0, bar: 0, ready: 0, momo: 0, toLeave: 0 };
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
  counts = { kitchen: 0, bar: 0, ready: 0, momo: 0, toLeave: 0 };
}

document.addEventListener('visibilitychange', () => { if (!document.hidden && timer) poll(); });

async function poll() {
  if (busy || document.hidden || !modId || !state.token) return;
  busy = true;
  try {
    const now = await get(`/api/m/${modId}/alerts`);
    // Each preparation screen its own badge (older servers: everything on the kitchen).
    counts = { kitchen: now.stations?.kitchen ?? now.cooking ?? 0, bar: now.stations?.bar ?? 0, ready: now.ready?.length ?? 0, momo: now.momo?.length ?? 0, toLeave: now.toLeave?.length ?? 0 };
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
      title: L ? 'Ready to serve' : 'Prêt à servir', text: `${i.place} · ${i.qty} × ${i.name}` });
  }
  for (const o of newOnes('toLeave')) {
    events.push({ type: 'toLeave', urgent: true, page: 'deliveries', icon: 'scooter',
      title: L ? 'Delivery ready to leave' : 'Livraison prête à partir',
      text: [o.number, o.name, o.rider || (L ? 'pick a rider' : 'livreur à choisir')].filter(Boolean).join(' · ') });
  }
  for (const b of newOnes('qr')) {
    events.push({ type: 'qr', urgent: true, page: 'plan', icon: 'qr',
      title: L ? 'New QR order' : 'Nouvelle commande QR',
      text: `${b.place}${b.name ? ` · ${b.name}` : ''} · ${b.count} ${L ? 'item(s)' : 'article(s)'}` });
  }
  for (const p of newOnes('momo')) {
    events.push({ type: 'momo', urgent: true, page: 'cashier', icon: 'cash',
      title: L ? 'Mobile money to check' : 'Paiement Mobile Money à vérifier',
      text: `${p.place} · ${fmtMoney(p.amount)} · ${L ? 'ref.' : 'réf.'} ${p.reference}` });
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

/** A banner at the top of the screen; a tap opens the screen where the event is handled. */
function banner(e) {
  let box = document.getElementById('alerts');
  if (!box) { box = h('div', { id: 'alerts', class: 'alerts', 'aria-live': 'assertive' }); document.body.append(box); }
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 200); };
  const el = h('button', {
    class: `alert-banner${e.urgent ? ' urgent' : ''}`, type: 'button',
    onclick: () => { close(); location.hash = `#/app/${modId}/${e.page}`; },
  }, h('span', { class: 'alert-ico' }, icon(e.icon)), h('span', { class: 'alert-txt' }, h('b', {}, e.title), h('span', {}, e.text)));
  box.prepend(el);
  while (box.children.length > 3) box.lastChild.remove();
  setTimeout(close, e.urgent ? 9000 : 6000);
}

/** Counters on the tab bar and in the side menu (Kitchen: dishes to make, Tables: ready, Till: payments). */
export function applyBadges() {
  if (!modId) return;
  const set = (page, n) => {
    for (const a of document.querySelectorAll(`.tabbar a[href$="/${page}"], .sidebar a[href$="/${page}"]`)) {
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
