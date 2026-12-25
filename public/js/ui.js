// UI toolkit: DOM builder, icons, modals, toasts, form controls and tables.
// All user-provided text is inserted with textContent (never innerHTML), so the app is XSS-safe.
import { lbl, t, state, fieldErrorText, fmtMoney, laterText } from './core.js';
import { backLayer } from './back.js';
import { isAndroid } from './platform.js';

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') {
      // CSS variables (--name) are only taken by setProperty.
      for (const [p, x] of Object.entries(v)) { if (p.startsWith('--')) el.style.setProperty(p, x); else el.style[p] = x; }
    }
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/**
 * Empty an element, then return a safe appender: null / undefined / false children are
 * dropped (a native append(null) would print the text "null").
 */
/**
 * Redraws part of a page while keeping the pictures already on screen: the same <img> elements are
 * put back, so a tap never makes the photos blink or load again.
 */
export function keepImages(el, redraw) {
  const before = [...el.querySelectorAll('img')];
  const result = redraw();
  const known = new Set(before);
  const free = new Map();
  for (const img of before) if (!img.isConnected) free.set(img.getAttribute('src'), [...(free.get(img.getAttribute('src')) || []), img]);
  for (const img of el.querySelectorAll('img')) {
    const old = known.has(img) ? null : free.get(img.getAttribute('src'))?.shift();
    if (!old) continue;
    old.className = img.className;
    old.alt = img.alt;
    img.replaceWith(old);
  }
  return result;
}
export const clear = (el) => {
  while (el.firstChild) el.removeChild(el.firstChild);
  return {
    append(...children) {
      const nodes = children.flat(Infinity)
        .filter((c) => c !== null && c !== undefined && c !== false)
        .map((c) => (c instanceof Node ? c : document.createTextNode(String(c))));
      el.append(...nodes);
      return el;
    },
  };
};

/* ---------- Icons (static SVG markup, stroke-based) ---------- */
const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/>',
  bed: '<path d="M3 5v14M3 16h18v3M21 16v-3a3 3 0 0 0-3-3h-7v6"/><circle cx="7" cy="11.5" r="2"/>',
  car: '<path d="M3 16.5v-3.2a2 2 0 0 1 1.4-1.9L6 10.8l1.7-4A2.8 2.8 0 0 1 10.3 5h3.4a2.8 2.8 0 0 1 2.6 1.8l1.7 4 1.6.6a2 2 0 0 1 1.4 1.9v3.2H3zM6 10.8h12"/><path d="M5 16.5v2M19 16.5v2M7 13.7h.01M17 13.7h.01"/>',
  key: '<circle cx="8" cy="15.5" r="4.5"/><path d="M11.2 12.3 20 3.5M16.5 7l3 3M14 9.5l2 2"/>',
  broom: '<path d="M20 3 12.5 10.5"/><path d="M9.5 8.5 15.5 14.5 11 21 3 13z"/><path d="M6.5 16.5 8.5 14M9 19l2-2.5"/>',
  table: '<rect x="3" y="4" width="18" height="6" rx="2"/><path d="M6 10v10M18 10v10M3 14h18"/>',
  cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.9a2 2 0 0 0 2-1.5L21 8H6.2"/>',
  kitchen: '<path d="M6 13a4 4 0 0 1 1-7.8A5 5 0 0 1 17 6a4 4 0 0 1 1 7.9V19H6z"/><path d="M6 19h12"/>',
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9.5v.01M18 14.5v.01"/>',
  tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 17h4v4"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.6c2 .6 3.4 2.5 3.5 5.4"/>',
  doc: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  invoice: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h3"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  bar: '<path d="M4 3h16l-2 9a6 6 0 0 1-12 0z"/><path d="M12 12v9M8 21h8"/>',
  cocktail: '<path d="M4 4h16l-8 9z"/><path d="M12 13v7M8 21h8M14 6l4-3"/>',
  bottle: '<path d="M10 2h4v4l2 3v11a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V9l2-3z"/><path d="M10 12h4"/>',
  enterprise: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M10 21v-4h4v4"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
  wallet: '<path d="M3 7a2 2 0 0 1 2-2h13v4"/><rect x="3" y="7" width="18" height="13" rx="2.5"/><circle cx="16.5" cy="13.5" r="1.3"/>',
  calendar: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 10h18M8 2v4M16 2v4"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  filter: '<path d="M4 5h16l-6 7.5V19l-4-2v-4.5z"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
  print: '<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v8H6z"/>',
  check: '<path d="M4 12l5 5L20 6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  building: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z"/>',
  receipt: '<path d="M5 3h14v18l-2.5-1.7L14 21l-2-1.7L10 21l-2.5-1.7L5 21z"/><path d="M9 8h6M9 12h6"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.9 1.8-1.9 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.7 1.8-1.7H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10" cy="7" r="1.2"/><circle cx="14.5" cy="7" r="1.2"/>',
  download: '<path d="M12 3v12m0 0-4.5-4.5M12 15l4.5-4.5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 21a2 2 0 0 0 4 0"/>',
  play: '<path d="M7 5v14l12-7z"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  prev: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  trend: '<path d="M4 17L10 11l4 4 6-7"/><path d="M15 8h5v5"/>',
  badgeCheck: '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
  chat: '<path d="M21 11.5a8.5 8.5 0 0 1-12.5 7.5L3 21l2-5.5A8.5 8.5 0 1 1 21 11.5z"/>',
  mobile: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  call: '<path d="M6.8 3.5h2.6l1.5 4-2 1.6a12 12 0 0 0 5.9 5.9l1.6-2 4 1.5v2.7a2.3 2.3 0 0 1-2.5 2.3A16.5 16.5 0 0 1 4.5 6a2.3 2.3 0 0 1 2.3-2.5z"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
  cake: '<path d="M4 21V12h16v9M4 16c2 1 4 1 4 0s2-1 4 0 2 1 4 0 2-1 4 0M12 8V5M12 3h.01"/>',
  bag: '<path d="M5 8h14l-1 13H6L5 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  pin: '<path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  // Delivery everywhere: a motorbike, its rider and the delivery bag on their back (same drawing in client/src/ui.tsx).
  scooter: '<g stroke-width="1.7"><circle cx="4.7" cy="18.6" r="2.9"/><circle cx="19.3" cy="18.6" r="2.9"/><path d="M15.6 9.6l3.7 9M14.2 9.4l2.6-.5"/></g><g stroke-width="2.1"><path d="M11.6 8.1l3.4 1.7M9.6 12.6l3.5.9-.7 4"/></g><g fill="currentColor" fill-rule="evenodd" stroke="none"><path d="M12.4 1.4a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5zM13 3.3v1.1h1.8a2.5 2.5 0 0 0-.1-1.1z"/><path d="M9.9 6.5c1.2-.4 2.6.2 2.8 1.5.1.6 0 1.1-.2 1.6l-1.3 3.6H7.9z"/><path d="M3.7 4.2h3.4a1.3 1.3 0 0 1 1.3 1.3v4.2A1.3 1.3 0 0 1 7.1 11H3.7a1.3 1.3 0 0 1-1.3-1.3V5.5a1.3 1.3 0 0 1 1.3-1.3zM3.5 6.3v.8h3.8v-.8z"/><path d="M2.6 13.6c0-.6.5-1 1-1h8.2c1 0 1.4.7 2.2.7.9 0 1.4-.6 2.4-.9l1.2 3c-1.6.9-2.3 2-2.6 3.8H8.7c-.2-2.4-1.9-4-4.2-4-.8 0-1.9-.5-1.9-1.6z"/></g>',
  // Eating in: a table between two chairs.
  dinein: '<path d="M7.2 10.2h9.6M12 10.2v9M9.4 19.2h5.2M3 5.2v14M3 13.4h3.6v5.8M21 5.2v14M21 13.4h-3.6v5.8"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/>',
  arrowLeft: '<path d="M21 12H4M11 4.5L3.5 12l7.5 7.5"/>',
  erase: '<path d="M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7z"/><path d="M11.5 9.5l5 5M16.5 9.5l-5 5"/>',
  alert: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17.2v.01"/>',
  minus: '<path d="M5 12h14"/>',
  percent: '<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.6"/><circle cx="17" cy="17" r="2.6"/>',
  gift: '<path d="M4 11h16v9H4zM3 7h18v4H3zM12 7v13"/><path d="M12 7c-1.8 0-5-.4-5-2.6C7 2 11 2.4 12 7zm0 0c1.8 0 5-.4 5-2.6C17 2 13 2.4 12 7z"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="4"/><path d="M9.5 4v16"/>',
  dining: '<path d="M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21v-7M17 14c-2 0-3-1.6-3-4.5C14 6 15.3 3 17 3z"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  flame: '<path d="M12 22c4 0 7-3 7-7 0-4-3-6-4-10-2 2-3 4-3 6-1-1-2-2-2-4-2 2-5 5-5 8 0 4 3 7 7 7z"/>',
  locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  route: '<path d="M3 11l18-8-8 18-2-8-8-2z"/>',
  ticket: '<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M13 6v12" stroke-dasharray="2 2"/>',
  // Glassware and equipment
  highball: '<path d="M7 3h10l-1 18H8z"/><path d="M7.5 9h9"/>',
  rocks: '<path d="M4.500 6h15l-1.500 13H6z"/><path d="M5.300 12h13.400"/>',
  flute: '<path d="M9 2.500h6l-.6 9a2.400 2.400 0 0 1-4.800 0z"/><path d="M12 14v7M8.500 21h7M9.200 6h5.600"/>',
  shot: '<path d="M7.500 8h9l-1.200 11H8.700z"/><path d="M8 13h8"/>',
  wine: '<path d="M7.500 3h9c.8 5-1 9-4.500 9S6.700 8 7.500 3z"/><path d="M12 12v9M8.500 21h7"/>',
  mug: '<path d="M5 6h11v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"/><path d="M16 9h2a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M9 10v7M12 10v7"/>',
  bucket: '<path d="M4 9h16l-2 12H6z"/><path d="M4 9a8 6 0 0 1 16 0M9 13l.5 4M15 13l-.5 4"/>',
  shaker: '<path d="M7 9h10l-1.300 12H8.300zM8.500 9l1-4h5l1 4M10.500 5V2.500h3V5"/>',
  pitcher: '<path d="M6 4h10l1 17H5z"/><path d="M16.300 8H18a2.500 2.500 0 0 1 0 8h-1.400M5.600 11h10.800"/>',
  plate: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.500"/>',
  tray: '<path d="M2.500 17h19M5 17a7 7 0 0 1 14 0M12 10V7.500"/><path d="M4.500 20h15"/>',
  hookah: '<path d="M9 14a5 4 0 1 0 6 0l-1-6h-4zM9 8h6M10.500 8V5h3v3M9.500 5h5"/><path d="M15 11h2.500c2 0 3 1.500 3 3.500V17"/>',
  chair: '<path d="M7 3v18M7 12h10v9M7 5h7a2 2 0 0 1 2 2v5"/>',
  fridge: '<rect x="6" y="2.500" width="12" height="19" rx="2"/><path d="M6 9.500h12M9 5.500v1.500M9 12.500v3"/>',
  sound: '<rect x="6" y="2.500" width="12" height="19" rx="2.500"/><circle cx="12" cy="15" r="3.500"/><circle cx="12" cy="7" r="1.500"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/>',
};

export function icon(name, cls = '') {
  if (name === 'back' && isAndroid) name = 'arrowLeft'; // a chevron on iPhone, an arrow on Android
  const span = document.createElement('span');
  span.className = `ico ${cls}`.trim();
  span.setAttribute('aria-hidden', 'true');
  span.style.display = 'inline-grid';
  span.style.lineHeight = '0';
  const moto = name === 'scooter'; // more drawing than the others: a little larger, to stay readable
  span.innerHTML = `<svg viewBox="0 0 24 24"${moto ? ' class="moto"' : ''} width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ICONS.box}</svg>`;
  return span;
}

/* ---------- Toasts ---------- */
// The Sika mark: a swoosh "S" with a few pixels, in the brand gradient. Same drawing as favicon.svg
// and the home screen icons (public/icons). Each copy has its own gradient id: a gradient that lives
// in a hidden copy (closed menu) would otherwise leave the visible one uncoloured.
let marks = 0;
function sikaMark() {
  const id = `sk-g${++marks}`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 48 40');
  svg.setAttribute('class', 'logo-mark');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a855f7"/><stop offset="1" stop-color="#4c1d95"/></linearGradient></defs>
    <path fill="url(#${id})" d="M33 7c-9-3-21-1-22 6-1 6 9 7 15 9 6 2 4 7-3 8-6 1-14-1-19-5 3 7 13 11 22 10 10-1 15-6 13-12-2-5-9-6-15-8-5-1-6-4-1-5 4-1 8 0 11 2z"/>
    <path fill="none" stroke="url(#${id})" stroke-width="3" stroke-linecap="round" d="M2 30c10 6 28 5 40-6"/>
    <rect x="37" y="2" width="4" height="4" rx="1" fill="#a855f7"/><rect x="43" y="6" width="3" height="3" rx=".8" fill="#c084fc"/><rect x="41" y="10" width="2.5" height="2.5" rx=".6" fill="#7c3aed"/>`;
  return svg;
}

/** The Sika logo (mark and name), the same on the home page, the sign-in page and the app menu. */
export const sikaBrand = (href, cls = '') => h('a', { class: `brand brand-logo ${cls}`.trim(), href },
  sikaMark(), h('span', {}, 'Sika ', h('span', { class: 'grad' }, 'Suite')));

const TOAST_ICON = { ok: 'check', err: 'close', added: 'cart' };
export function toast(message, kind = 'ok') {
  const box = document.getElementById('toasts');
  const el = h('div', { class: `toast ${kind}`, role: 'status' }, icon(TOAST_ICON[kind] || 'check'), h('span', {}, message));
  // One at a time: the latest replaces the one before (the order alerts, in the same place, stay).
  box.querySelectorAll('.toast').forEach((x) => x.remove());
  box.append(el);
  // Just long enough to be read: an error, or a long sentence, stays a little more.
  swipeAway(el, Math.min(kind === 'err' ? 4500 : 3500, (kind === 'err' ? 2400 : 1300) + String(message).length * 22));
}
/**
 * A message at the top of the screen: the finger (or the mouse) sends it away upwards, a two-finger
 * slide on a trackpad too. It leaves by itself after `ms`, but never while it is held. Returns the
 * function that sends it away. While `el.dataset.moved` is set, the touch was a slide, not a tap.
 * The guest page has the same one (client/src/lib/swipe.ts).
 */
export function swipeAway(el, ms) {
  let y0 = null; let dy = 0; let t0 = 0; let leaving = false;
  const leave = () => {
    if (leaving) return;
    leaving = true;
    el.style.transition = 'transform .2s ease-in, opacity .2s';
    el.style.transform = 'translateY(-160%)';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 200);
  };
  let timer = setTimeout(leave, ms);
  el.addEventListener('pointerdown', (e) => {
    if (leaving || e.button) return;
    y0 = e.clientY; dy = 0; t0 = Date.now();
    delete el.dataset.moved;
    clearTimeout(timer);
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (y0 == null || leaving) return;
    dy = e.clientY - y0;
    if (Math.abs(dy) > 8) el.dataset.moved = '1';
    el.style.transition = 'none';
    el.style.transform = `translateY(${dy < 0 ? dy : Math.min(dy / 4, 12)}px)`;
  });
  const up = () => {
    if (y0 == null || leaving) return;
    y0 = null;
    if (dy < -28 || (dy < -10 && Date.now() - t0 < 250)) { leave(); return; }
    el.style.transition = 'transform .2s ease';
    el.style.transform = '';
    timer = setTimeout(leave, Math.min(ms, 2500));
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', (e) => { e.preventDefault(); if (e.deltaY > 8) leave(); }, { passive: false });
  return leave;
}
export const toastError = (err) => toast(err?.message || t('Erreur', 'Error'), 'err');

/* ---------- Bottom sheets (every window opened from the bottom of the screen) ----------
 * One behaviour for all of them, staff windows (.modal-overlay) and guest sheets
 * (.qr-sheet-overlay), whoever creates them: the page behind stays still, the sheet scrolls on
 * its own, and it can be dragged down by its handle (or from its top when scrolled up) to close.
 */
const SHEETS = '.modal-overlay, .qr-sheet-overlay';
function lockPage() {
  document.documentElement.classList.toggle('sheet-open', !!document.querySelector(SHEETS));
}
function enhanceSheet(overlay) {
  if (overlay.dataset.sheet) return;
  overlay.dataset.sheet = '1';
  const sheet = overlay.querySelector('.modal, .qr-sheet');
  if (!sheet || overlay.classList.contains('ask') || (isAndroid && overlay.classList.contains('dialog'))) return; // a centred dialog is not dragged
  const scroller = () => sheet.querySelector('.modal-body') || sheet;
  const closeBtn = () => overlay.querySelector('.modal-head .icon-btn, .qr-sheet-close');
  // Touches on the dimmed background never scroll the page behind.
  overlay.addEventListener('touchmove', (e) => { if (!sheet.contains(e.target)) e.preventDefault(); }, { passive: false });
  let y0 = 0; let dy = 0; let dragging = false; let fromTop = false; let t0 = 0;
  sheet.addEventListener('touchstart', (e) => {
    const head = e.target.closest('.modal-head, .sheet-grip');
    y0 = e.touches[0].clientY; dy = 0; dragging = false; t0 = Date.now();
    // Dragging starts from the handle/title, or anywhere once the content is scrolled to the top.
    fromTop = !!head || scroller().scrollTop <= 0;
  }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (!fromTop) return;
    dy = e.touches[0].clientY - y0;
    if (dy <= 0 && !dragging) { fromTop = e.target.closest('.modal-head, .sheet-grip') ? fromTop : false; return; }
    if (e.target.closest('input, textarea, select, .leaflet-container, .maplibregl-map')) return;
    dragging = true;
    e.preventDefault();
    sheet.style.transition = 'none';
    sheet.style.transform = `translateY(${Math.max(0, dy)}px)`;
  }, { passive: false });
  sheet.addEventListener('touchend', () => {
    if (!dragging) return;
    dragging = false;
    const fast = dy > 40 && Date.now() - t0 < 250;
    if (dy > 110 || fast) {
      sheet.style.transition = 'transform .18s ease-in';
      sheet.style.transform = 'translateY(110%)';
      setTimeout(() => { const b = closeBtn(); if (b) b.click(); else overlay.remove(); }, 170);
    } else {
      sheet.style.transition = 'transform .2s ease';
      sheet.style.transform = '';
    }
  });
}
if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
  new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1 && n.matches?.(SHEETS)) enhanceSheet(n);
    lockPage();
  }).observe(document.body, { childList: true });
}

/* ---------- Modals ---------- */
/**
 * A window over the page. Its icon is the one of the screen it opens from (state.pageIcon), unless
 * `iconName` says otherwise. `ask` is a short question in the middle of the screen (confirmDialog).
 */
export function openModal({ title, body, actions = [], wide = false, dialog = false, ask = false, iconName = state.pageIcon, onClose }) {
  const opener = document.activeElement;
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const overlay = h('div', { class: `modal-overlay${dialog ? ' dialog' : ''}${ask ? ' ask' : ''}`, onclick: (e) => { if (e.target === overlay) close(); } },
    h('div', { class: `modal${wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: '-1' },
      h('div', { class: 'modal-head' },
        iconName && !dialog ? h('span', { class: 'mg-tile modal-ico' }, icon(iconName)) : null,
        h('h3', {}, title),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('Fermer', 'Close'), onclick: () => close() }, icon('close'))),
      h('div', { class: 'modal-body' }, body),
      actions.length ? h('div', { class: 'modal-foot' }, ...actions) : null));
  // Leaving the page (menu link, back button) closes the window too.
  const onNav = () => close();
  let closedNow = () => {};
  function close() {
    closedNow();
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', onNav);
    if (overlay.isConnected) leave(overlay);
    if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
    onClose?.();
  }
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', onNav);
  document.body.append(overlay);
  closedNow = backLayer(close);
  // On a phone the keyboard waits for a tap: it would hide half of the window.
  const first = matchMedia('(pointer: coarse)').matches ? null : overlay.querySelector('input, select, textarea, button.btn-primary');
  (first || overlay.firstChild).focus({ preventScroll: true });
  return { close, el: overlay };
}

/** The window (or guest sheet) slides out. It is no longer a window for the rest of the app: nothing can be touched in it. */
export function leave(overlay) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { overlay.remove(); return; }
  overlay.classList.replace('modal-overlay', 'modal-leave');
  overlay.classList.replace('qr-sheet-overlay', 'qr-sheet-leave');
  overlay.inert = true;
  lockPage();
  setTimeout(() => overlay.remove(), 170);
}

export function confirmDialog(message, { okLabel, danger = true } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; modal.close(); resolve(v); } };
    const modal = openModal({
      title: t('Confirmation', 'Confirm'),
      dialog: true,
      ask: true,
      body: h('div', { class: 'ask-body' }, h('span', { class: `ask-ico${danger ? ' danger' : ''}` }, icon(danger ? 'alert' : state.pageIcon || 'check')), h('p', {}, message)),
      actions: [
        h('button', { class: 'btn', type: 'button', onclick: () => finish(false) }, t('Annuler', 'Cancel')),
        h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'button', onclick: () => finish(true) }, okLabel || t('Confirmer', 'Confirm')),
      ],
      onClose: () => finish(false),
    });
  });
}

/* ---------- Layout helpers ---------- */
export function pageHead(title, ...actions) {
  // Same words as the top bar: on a phone the top bar is enough (CSS hides this one).
  const same = typeof title === 'string' && document.querySelector('.topbar h1')?.textContent.trim() === title.trim();
  return h('div', { class: 'page-head' },
    h('div', {}, h('h2', { class: same ? 'same-as-title' : null }, title)),
    actions.some(Boolean) ? h('div', { class: 'gap' }, ...actions) : null);
}

/** KPI card; with href the whole card is a link to the screen behind the figure. */
export function kpi({ label, value, alert = false, iconName, href }) {
  return h(href ? 'a' : 'div', { class: `kpi${alert ? ' kpi-alert' : ''}${href ? ' kpi-link' : ''}`, href },
    iconName ? icon(iconName, 'kpi-icon') : null,
    h('div', { class: 'label' }, label),
    kpiValue(value));
}

/**
 * The figure of a KPI card. An amount such as "6 206 028 FCFA" is split so the number never
 * breaks and the currency can drop to the next line in a narrow card, instead of being cut off.
 * The full text stays in the tooltip.
 */
export function kpiValue(value) {
  const text = value == null ? '' : String(value);
  const m = typeof value === 'string' || typeof value === 'number' ? text.match(/^([-−+]?[\d\s\u00a0\u202f.,]*\d)[\s\u00a0\u202f]+([^\d\s][^\d]*)$/) : null;
  if (!m) return h('div', { class: 'value', title: typeof value === 'string' ? text : null }, value);
  return h('div', { class: 'value', title: text }, h('span', { class: 'num' }, m[1]), ' ', h('span', { class: 'unit' }, m[2]));
}

/** Ordered for later (venue closed at the time): the hour the guest chose. */
export function laterBadge(o) {
  const at = laterText(o);
  return at ? h('span', { class: 'badge later' }, icon('clock'), `${t('Programmée', 'Scheduled')} · ${at}`) : null;
}
export function badge(text, tone = '') {
  return h('span', { class: `badge ${tone}`.trim() }, text);
}

export function empty(message, iconName = 'box') {
  return h('div', { class: 'empty' }, icon(iconName), h('div', {}, message));
}

export function loading() {
  return h('div', { class: 'empty', role: 'status' }, t('Chargement…', 'Loading…'));
}

/** Title of a card, with its icon tile. */
export function cardHead(iconName, title, ...right) {
  return h('div', { class: 'card-head mg-head' }, h('span', { class: 'mg-tile' }, icon(iconName)), h('h3', {}, title), ...right.filter(Boolean));
}
/** Square at the start of a row: a picture, or an icon, a letter or a figure on a violet tint. */
export const tile = (content, cls = '') => h('span', { class: `mg-tile ${cls}`.trim() }, content);

/**
 * One line of a list: { lead, title, sub, tags, value, note, actions, onclick, href, tone }.
 * With onclick (or href) the whole line opens something; `actions` are its own buttons.
 */
export function listRow({ lead, title, sub, tags, value, note, actions, onclick, href, tone, label }) {
  const inside = [lead,
    h('span', { class: 'mg-row-main' }, h('b', {}, title), sub ? h('small', {}, sub) : null, tags ? h('span', { class: 'mg-row-tags' }, tags) : null),
    value != null || note ? h('span', { class: 'mg-row-end' }, value != null ? h('b', {}, value) : null, note ? h('small', {}, note) : null) : null,
    onclick || href ? icon('next', 'mg-row-go') : null];
  const open = onclick || href
    ? h(href ? 'a' : 'button', { class: 'mg-row-open', type: href ? null : 'button', href, onclick, 'aria-label': label }, ...inside)
    : h('div', { class: 'mg-row-open' }, ...inside);
  return h('div', { class: `mg-row${tone ? ` ${tone}` : ''}` }, open, actions?.length ? h('div', { class: 'mg-row-actions' }, ...actions) : null);
}
/** Rows under one another, or side by side as small cards when there is room (`grid`). */
export const listRows = (rows, { grid = false } = {}) => h('div', { class: grid ? 'mg-grid' : 'mg-rows' }, ...rows.map((r) => (r instanceof Node ? r : listRow(r))));

/** Generic table. columns: [{ label, render(row) -> node|string, className }] */
/**
 * Data table. On a phone each row becomes a card: the first column is its title, the others are
 * "label: value" lines and the action buttons sit at the bottom (CSS, `table.data.cards`).
 * mobile: 'scroll' keeps a real table that scrolls sideways instead.
 * line: (row) => the options of listRow(): on a phone the table is then a list of short rows.
 */
export function table(columns, rows, { rowClass, rowKey, mobile = 'cards', line } = {}) {
  if (line) return h('div', {}, h('div', { class: 'only-narrow' }, listRows(rows.map(line))), h('div', { class: 'only-wide' }, table(columns, rows, { rowClass, rowKey, mobile })));
  const head = h('tr', {}, ...columns.map((c) => h('th', { class: c.className || '' }, c.label)));
  const body = rows.map((r) => h('tr', { class: rowClass ? rowClass(r) : '', 'data-id': rowKey ? rowKey(r) : undefined },
    ...columns.map((c) => h('td', {
      class: c.className || '',
      'data-label': typeof c.label === 'string' && c.label ? c.label : undefined,
    }, c.render ? c.render(r) : (r[c.key] ?? '')))));
  return h('div', { class: 'table-wrap' }, h('table', { class: `data${mobile === 'cards' ? ' cards' : ''}` }, h('thead', {}, head), h('tbody', {}, ...body)));
}

/* ---------- Forms ---------- */
const TEXT_TYPES = { email: 'email', phone: 'tel', date: 'date', time: 'time' };

/** Build the control for one field definition. refOptions: [{id,name}] for ref fields. */
export function fieldControl(field, value, refOptions) {
  const name = field.name;
  const common = { name, id: `f-${name}-${Math.random().toString(36).slice(2, 7)}` };
  let el;
  switch (field.type) {
    case 'textarea':
      el = h('textarea', { ...common, rows: 3 });
      el.value = value ?? '';
      break;
    case 'bool':
      el = h('input', { ...common, type: 'checkbox' });
      el.checked = !!value;
      break;
    case 'select':
      el = h('select', common, h('option', { value: '' }, '—'),
        ...(field.options || []).map((o) => h('option', { value: o.v }, lbl(o))));
      el.value = value ?? '';
      break;
    case 'multi': // read by formFor
      el = h('span', { class: 'multi-field', role: 'group', 'aria-label': lbl(field.label) }, ...(field.options || []).map((o) => h('label', {}, h('input', { type: 'checkbox', value: o.v, checked: (value || []).includes(o.v) }), h('span', {}, lbl(o)))));
      break;
    case 'ref':
      if (refOptions) {
        el = h('select', common, h('option', { value: '' }, '—'), ...refOptions.map((o) => h('option', { value: o.id }, o.name)));
        el.value = value ?? '';
      } else {
        el = h('input', { ...common, type: 'text' });
        el.value = value ?? '';
      }
      break;
    case 'number':
      el = h('input', { ...common, type: 'number', step: 'any', inputmode: 'decimal' });
      el.value = value ?? '';
      break;
    case 'file':
      el = h('input', { ...common, type: 'file', accept: field.accept || '.pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.csv,.txt' });
      break;
    default:
      el = h('input', { ...common, type: TEXT_TYPES[field.type] || 'text', maxlength: 300 });
      el.value = value ?? '';
  }
  if (field.required) el.required = true;
  return el;
}

const sizeOf = (n) => (n > 1048576 ? `${(n / 1048576).toLocaleString(state.lang, { maximumFractionDigits: 1 })} ${t('Mo', 'MB')}` : `${Math.max(1, Math.round(n / 1024))} ${t('Ko', 'KB')}`);
/**
 * A file input dressed as a tile to tap: an empty frame with its drawing, then the picture chosen
 * (or the document's type and name). A file can also be dropped on it. Put it inside a <label>.
 *   image     pictures only, shown in the tile     current   address of the picture already there
 *   hint      what is accepted, in place of the usual text
 *   name      name of the file already there       onRemove  adds a "Remove" button
 */
export function filePick(input, { image = false, wide = false, current = '', name = '', hint: note = '', onRemove = null } = {}) {
  const tile = h('span', { class: 'fp-tile' });
  const title = h('b');
  const hint = h('small');
  const cta = h('span', { class: 'fp-btn' });
  const remove = onRemove ? h('button', { class: 'fp-remove', type: 'button', disabled: input.disabled, onclick: (e) => { e.preventDefault(); input.value = ''; current = ''; name = ''; onRemove(); draw(); } }, icon('trash'), t('Retirer', 'Remove')) : null;
  const el = h('span', { class: `file-pick${wide ? ' wide' : ''}` }, tile, h('span', { class: 'fp-text' }, title, hint, h('span', { class: 'fp-actions' }, cta, remove)), input);
  let shown = '';
  function draw() {
    const f = input.files?.[0];
    if (shown) URL.revokeObjectURL(shown);
    shown = f && image ? URL.createObjectURL(f) : '';
    const src = shown || (image ? current : '');
    const label = f?.name || name;
    const filled = !!(f || src || name);
    el.classList.toggle('filled', filled);
    el.classList.toggle('off', input.disabled);
    const ext = (/\.([a-z0-9]{2,5})$/i.exec(label)?.[1] || '').toUpperCase();
    clear(tile).append(src ? h('img', { src, alt: '' }) : icon(image ? 'image' : 'doc'), src ? '' : h('i', { class: 'fp-badge' }, ext || icon('plus')));
    title.textContent = label || (filled ? t('Photo actuelle', 'Current picture') : image ? t('Ajouter une photo', 'Add a picture') : t('Ajouter un fichier', 'Add a file'));
    hint.textContent = f ? sizeOf(f.size) : note || (image ? t('JPG, PNG ou WebP', 'JPG, PNG or WebP') : t('PDF, Word, Excel, photo', 'PDF, Word, Excel, picture'));
    clear(cta).append(icon('upload'), filled ? t('Changer', 'Change') : image ? t('Choisir une photo', 'Choose a picture') : t('Choisir un fichier', 'Choose a file'));
    if (remove) remove.hidden = !filled;
  }
  input.addEventListener('change', draw);
  el.addEventListener('dragover', (e) => { e.preventDefault(); if (!input.disabled) el.classList.add('over'); });
  el.addEventListener('dragleave', () => el.classList.remove('over'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    el.classList.remove('over');
    if (input.disabled || !e.dataTransfer.files.length) return;
    input.files = e.dataTransfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  draw();
  return el;
}

const AMOUNTS = new Set(['price', 'cost', 'unitCost', 'ticketPrice', 'minSpend', 'amount', 'salary']);
const COUNTS = new Set(['people', 'seats', 'sortOrder']);

/** A small number with a button on each side. */
function stepper(input, label) {
  const min = Number(input.min || 0);
  const move = (by) => () => {
    input.value = Math.max(min, (Number(input.value) || 0) + by);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  input.setAttribute('aria-label', label);
  const btn = (name, text, by) => h('button', { type: 'button', 'aria-label': `${text} · ${label}`, onclick: move(by) }, icon(name));
  return h('span', { class: 'stepper-field' }, btn('minus', t('Moins', 'Less'), -1), input, btn('plus', t('Plus', 'More'), 1));
}

/** A colour among a few, or none. */
const COLOURS = ['#6023C4', '#2F7FE0', '#0B8F7D', '#3F9142', '#E08A00', '#D4552A', '#C0305F', '#4A4562'];
function swatches(input) {
  input.type = 'hidden';
  const now = () => input.value.toUpperCase();
  const all = COLOURS.includes(now()) || !now() ? COLOURS : [now(), ...COLOURS];
  const box = h('span', { class: 'swatches', role: 'group', 'aria-label': t('Couleur', 'Colour') });
  const draw = () => clear(box).append(input, ...all.map((c) => h('button', { type: 'button', class: now() === c ? 'on' : null, style: { background: c }, 'aria-label': c, 'aria-pressed': String(now() === c),
    onclick: () => { input.value = now() === c ? '' : c; draw(); } }, now() === c ? icon('check') : null)));
  draw();
  return box;
}

/** Form with labelled fields. Returns { node, collect(), setError(fields) }. */
export function formFor(fields, values = {}, refs = {}) {
  const controls = {};
  const errors = {};
  const grid = h('div', { class: 'form-grid' });
  for (const field of fields) {
    const control = fieldControl(field, values[field.name], refs[field.name]);
    controls[field.name] = control;
    const errNode = h('span', { class: 'err', 'data-err': field.name });
    const wide = ['textarea', 'file', 'multi'].includes(field.type) ? ' wide' : '';
    let shown = control;
    const own = COUNTS.has(field.name) ? stepper(control, lbl(field.label)) : field.name === 'color' && field.type === 'text' ? swatches(control) : null;
    if (own) shown = own;
    else if (field.type === 'number' && AMOUNTS.has(field.name)) shown = h('span', { class: 'with-unit' }, control, h('i', {}, fmtMoney(0).replace(/[\d\s.,]/g, '')));
    else if (field.type === 'bool') shown = h('span', { class: 'check switch' }, control, h('span', {}, lbl(field.label)));
    else if (field.type === 'file') shown = filePick(control, { image: field.image, current: field.current, name: values[field.name]?.name, onRemove: field.onRemove });
    // A label passes its taps to the first button inside: with buttons, it is a plain group.
    const label = h(own || field.type === 'multi' ? 'div' : 'label', { class: `field${wide}${field.type === 'bool' ? ' field-bool' : ''}` },
      h('span', { class: 'lbl' }, `${lbl(field.label)}${field.required ? ' *' : ''}`),
      shown,
      errNode);
    if (field.type === 'bool') label.querySelector('.lbl').remove();
    grid.append(label);
    errors[field.name] = errNode;
  }
  return {
    node: grid,
    controls,
    collect() {
      const out = {};
      for (const f of fields) {
        const el = controls[f.name];
        if (f.type === 'bool') out[f.name] = el.checked;
        else if (f.type === 'multi') out[f.name] = [...el.querySelectorAll('input:checked')].map((x) => x.value);
        else if (f.type === 'file') continue; // handled by readFileField
        else if (f.type === 'number') out[f.name] = el.value === '' ? null : Number(el.value);
        else out[f.name] = el.value.trim();
      }
      return out;
    },
    setError(fieldErrors) {
      const text = fieldErrorText()(fieldErrors);
      for (const [k, node] of Object.entries(errors)) node.textContent = text[k] || '';
    },
    clearErrors() { for (const node of Object.values(errors)) node.textContent = ''; },
  };
}

/** Read a chosen file into {name,type,data} (data URL). Enforces the 1.5 MB limit. */
export function readFileField(input) {
  const file = input?.files?.[0];
  if (!file) return Promise.resolve(null);
  if (file.size > 1.5 * 1024 * 1024) {
    return Promise.reject(new Error(t('Fichier trop lourd (max 1,5 Mo)', 'File too large (max 1.5 MB)')));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, type: file.type || 'application/octet-stream', data: reader.result });
    reader.onerror = () => reject(new Error(t('Lecture du fichier impossible', 'Cannot read file')));
    reader.readAsDataURL(file);
  });
}

/**
 * Read a chosen picture and shrink it in the browser (phones take 4000 px photos):
 * returns {name,type,data} with a data URL no larger than maxSide pixels.
 */
export async function readImageField(input, { maxSide = 1000, keepPng = false } = {}) {
  const file = input?.files?.[0];
  if (!file) return null;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error(t('Formats acceptés : JPG, PNG ou WebP', 'Accepted formats: JPG, PNG or WebP'));
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error(t('Image illisible', 'Unreadable image')));
      i.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const png = keepPng && file.type === 'image/png';
    const g = canvas.getContext('2d');
    if (!png) { g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); }
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    const type = png ? 'image/png' : 'image/jpeg';
    return { name: file.name.replace(/\.[^.]+$/, '') + (png ? '.png' : '.jpg'), type, data: canvas.toDataURL(type, 0.82) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const langSwitch = (onChange) => {
  const make = (code, text) => h('button', {
    type: 'button', class: state.lang === code ? 'on' : '', 'aria-pressed': state.lang === code ? 'true' : 'false',
    onclick: () => onChange(code),
  }, text);
  return h('div', { class: 'lang-toggle', role: 'group', 'aria-label': 'Language' }, make('fr', 'FR'), make('en', 'EN'));
};

export const download = (name, blob) => {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

// A cell starting with = + - @ is run as a formula by Excel: a guest name such as
// "=HYPERLINK(…)" typed on the QR page must stay text (numbers like -500 are left alone).
export const csvEscape = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

/**
 * "From / To" dates, folded behind a button that shows the period. A date picked applies at once.
 */
export function dateRange(from, to, apply) {
  // The dates stay folded behind the period they give: a touch opens them.
  const day = (d, year) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(t('fr-FR', 'en-GB'), { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }) : '…');
  const label = h('span', {});
  const fields = h('div', { class: 'date-fields', hidden: true },
    h('label', { class: 'date-field' }, h('span', {}, t('Du', 'From')), from),
    h('label', { class: 'date-field' }, h('span', {}, t('Au', 'To')), to));
  const open = h('button', { class: 'btn date-open', type: 'button', 'aria-expanded': 'false', onclick: () => { fields.hidden = !fields.hidden; open.setAttribute('aria-expanded', String(!fields.hidden)); } }, icon('calendar'), label, icon('down'));
  const el = h('div', { class: 'date-range' }, open, fields);
  /** Called when the dates were changed by a preset. */
  el.update = () => { label.textContent = from.value === to.value ? day(from.value, true) : `${day(from.value, from.value.slice(0, 4) !== to.value.slice(0, 4))} – ${day(to.value, true)}`; };
  const changed = () => { el.update(); apply(); };
  from.addEventListener('change', changed);
  to.addEventListener('change', changed);
  el.update();
  return el;
}

/**
 * Photo carousel: slides of { img, eyebrow, title, href?, cta?, onclick? }. Turns by itself every
 * 5 s (not when the visitor asked for reduced motion), with dots, previous / pause / next buttons
 * and a swipe on phones. Stops by itself once taken off the page.
 */
export function carousel(slides, { label = 'Carrousel', interval = 5000 } = {}) {
  // slides may also carry: tag (corner label, e.g. "Sponsorisé"), external (link opens a new tab).
  let at = 0;
  let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const track = h('div', { class: 'carousel-track' }, ...slides.map((s, i) => h('div', {
    class: 'slide', role: 'group', 'aria-roledescription': 'slide', 'aria-label': `${i + 1} / ${slides.length}`,
    style: { backgroundImage: `url("${s.img}")` },
  },
  s.tag ? h('span', { class: 'slide-tag' }, s.tag) : null,
  h('div', { class: 'slide-text' },
    s.eyebrow ? h('span', { class: 'slide-eyebrow' }, s.eyebrow) : null,
    h('h3', {}, s.title),
    s.cta ? h('a', {
      class: 'btn slide-cta', href: s.href || '#/', onclick: s.onclick, tabindex: i ? '-1' : null,
      target: s.external ? '_blank' : null, rel: s.external ? 'noopener sponsored' : null,
    }, s.cta) : null),
  // Without a button, the whole photo opens its page.
  s.href && !s.cta ? h('a', { class: 'slide-link', href: s.href, 'aria-label': s.title, tabindex: i ? '-1' : null }) : null)));
  const dots = h('div', { class: 'carousel-dots' }, ...slides.map((_, i) => h('button', {
    type: 'button', 'aria-label': `${i + 1}`, onclick: () => { go(i); restart(); },
  })));
  const pauseBtn = h('button', { type: 'button', class: 'carousel-btn', onclick: () => { playing = !playing; paint(); restart(); } });
  const root = h('section', { class: `carousel${slides.length < 2 ? ' single' : ''}`, 'aria-roledescription': 'carousel', 'aria-label': label },
    track,
    h('div', { class: 'carousel-bar' }, dots,
      h('div', { class: 'carousel-ctrls' },
        h('button', { type: 'button', class: 'carousel-btn', 'aria-label': t('Précédent', 'Previous'), onclick: () => { go(at - 1); restart(); } }, icon('prev')),
        pauseBtn,
        h('button', { type: 'button', class: 'carousel-btn', 'aria-label': t('Suivant', 'Next'), onclick: () => { go(at + 1); restart(); } }, icon('next')))));

  function paint() {
    track.style.transform = `translateX(${-100 * at}%)`;
    [...dots.children].forEach((d, i) => { d.classList.toggle('on', i === at); d.setAttribute('aria-current', i === at ? 'true' : 'false'); });
    [...track.children].forEach((s, i) => { s.setAttribute('aria-hidden', i === at ? 'false' : 'true'); s.querySelector('a')?.setAttribute('tabindex', i === at ? '0' : '-1'); });
    pauseBtn.replaceChildren(icon(playing ? 'pause' : 'play'));
    pauseBtn.setAttribute('aria-label', playing ? t('Pause', 'Pause') : t('Lecture', 'Play'));
  }
  function go(i) { at = (i + slides.length) % slides.length; paint(); }
  let timer = null;
  function restart() {
    clearInterval(timer);
    if (!playing || slides.length < 2) return;
    timer = setInterval(() => {
      if (!root.isConnected) { clearInterval(timer); return; }
      if (!document.hidden) go(at + 1);
    }, interval);
  }
  // Swipe with a finger.
  let x0 = null;
  track.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  track.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0;
    x0 = null;
    if (Math.abs(dx) > 40) { go(at + (dx < 0 ? 1 : -1)); restart(); }
  });
  paint();
  // Starts once on the page (the interval checks isConnected).
  setTimeout(restart, 0);
  return root;
}
