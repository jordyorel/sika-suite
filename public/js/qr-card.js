// Printable table QR codes: dot style, corner shape, gradient and print templates.
// Used by the "QR codes" page and the "Apparence" page. Needs the global qrcode() from /vendor/qrcode.js.
import { t } from './core.js';
import { FONTS } from './theme.js';

export const QR_DOTS = { rounded: ['Arrondis', 'Rounded'], square: ['Carrés', 'Square'], dots: ['Ronds', 'Dots'] };
export const QR_CORNERS = { rounded: ['Arrondis', 'Rounded'], square: ['Carrés', 'Square'], circle: ['Cercles', 'Circles'] };
export const QR_TEMPLATES = {
  card: { name: ['Carte de table', 'Table card'], hint: ['Format classique, à poser ou coller.', 'Classic format to stand or stick.'], printWidth: '70mm' },
  tent: { name: ['Chevalet', 'Table tent'], hint: ['À plier en deux : lisible des deux côtés de la table.', 'Fold in half: readable from both sides of the table.'], printWidth: '95mm' },
  sticker: { name: ['Autocollant rond', 'Round sticker'], hint: ['Petit format à coller sur la table.', 'Small format to stick on the table.'], printWidth: '60mm' },
  a6: { name: ['Affichette A6', 'A6 flyer'], hint: ['105 × 148 mm, avec les 3 étapes pour commander.', '105 × 148 mm, with the 3 steps to order.'], printWidth: '105mm' },
};

/** Downloaded file: 4 times the screen size, over 600 dots per inch at the printed width. */
export const QR_HD = 4;
/** Printing every table at once: over 300 dots per inch, light enough for a phone to hold them all. */
export const QR_PRINT = 2;
/** On screen: phones have 3 dots per point, and a picture kept with a long press must stay sharp too. */
export const QR_SCREEN = 2;

export const DEFAULT_QR_STYLE = {
  color: '#1b0b3d', frame: '#6d28d9', text: 'Scannez pour voir la carte et commander', logo: true,
  dots: 'rounded', corners: 'rounded', gradient: false, color2: '#6d28d9', template: 'card',
};

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Make sure the venue font is ready before drawing on a canvas. */
export async function ensureFont(font) {
  const css = (FONTS[font] || FONTS.system).css.replace('var(--font)', '"Inter"');
  try { await document.fonts.load(`700 40px ${css}`); } catch { /* falls back to the system font */ }
  return css;
}

/**
 * Draws one table QR and returns a PNG data URL.
 * opts: { url, venue, table, style, logo (Image|null), fontCss, scale }
 * scale: 1 on screen; QR_HD or QR_PRINT for paper (drawn at that size, not enlarged).
 */
export function renderQrCard(opts) {
  if (typeof qrcode !== 'function') return '';
  const style = { ...DEFAULT_QR_STYLE, ...Object.fromEntries(Object.entries(opts.style || {}).filter(([, v]) => v !== '' && v != null)) };
  const tpl = QR_TEMPLATES[style.template] ? style.template : 'card';
  if (tpl === 'tent') return tent(opts, style);
  const cv = document.createElement('canvas');
  const g = cv.getContext('2d');
  if (tpl === 'sticker') sticker(cv, g, opts, style);
  else if (tpl === 'a6') a6(cv, g, opts, style);
  else card(cv, g, opts, style);
  return toPng(cv);
}

/** Sets the canvas to W × H drawing units, each `scale` pixels wide. */
function setSize(cv, g, W, H, scale = 1) {
  cv.width = W * scale; cv.height = H * scale;
  g.scale(scale, scale);
  g.imageSmoothingQuality = 'high';
}
/** The PNG, then the canvas memory is given back (phones keep little of it, and a venue has many tables). */
function toPng(cv) {
  const url = cv.toDataURL('image/png');
  cv.width = 0; cv.height = 0;
  return url;
}

const font = (opts, weight, size) => `${weight} ${size}px ${opts.fontCss || 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif'}`;
const body = (weight, size) => `${weight} ${size}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
const tableLabel = (name) => (/^(table|tab\.?)\s/i.test(name) ? name : `${t('Table', 'Table')} ${name}`);

function card(cv, g, opts, style) {
  const W = 600, H = 820, pad = 36, band = 110;
  setSize(cv, g, W, H, opts.scale);
  g.fillStyle = style.frame; roundRect(g, 0, 0, W, H, 40); g.fill();
  g.fillStyle = '#ffffff'; roundRect(g, 18, band, W - 36, H - band - 130, 28); g.fill();
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = readableOn(style.frame);
  g.font = font(opts, 700, 40);
  g.fillText(fit(g, opts.venue, W - 2 * pad), W / 2, band / 2 + 4);
  const size = W - 36 - 2 * pad - 40;
  drawQr(g, opts, style, (W - size) / 2, band + 30, size);
  g.fillStyle = '#1f2937';
  g.font = body(800, 46);
  g.fillText(fit(g, tableLabel(opts.table), W - 2 * pad), W / 2, band + 30 + size + 48);
  if (style.text) {
    g.fillStyle = readableOn(style.frame);
    g.font = body(600, 30);
    wrap(g, style.text, W - 2 * pad).slice(0, 2).forEach((line, i, all) => g.fillText(line, W / 2, H - 65 + (i - (all.length - 1) / 2) * 36));
  }
}

function sticker(cv, g, opts, style) {
  const S = 640;
  setSize(cv, g, S, S, opts.scale);
  const c = S / 2;
  g.fillStyle = style.frame; g.beginPath(); g.arc(c, c, c, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffffff'; g.beginPath(); g.arc(c, c, c - 26, 0, Math.PI * 2); g.fill();
  const size = 330;
  drawQr(g, opts, style, c - size / 2, c - size / 2 - 22, size);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#1f2937';
  g.font = body(800, 34);
  g.fillText(fit(g, tableLabel(opts.table), 300), c, c + size / 2 + 12);
  g.fillStyle = style.frame;
  g.font = font(opts, 700, 28);
  g.fillText(fit(g, opts.venue, 330), c, 82);
  if (style.text) {
    g.fillStyle = '#4b5563';
    g.font = body(600, 20);
    wrap(g, style.text, 380).slice(0, 2).forEach((line, i) => g.fillText(line, c, c + size / 2 + 48 + i * 24));
  }
}

function a6(cv, g, opts, style) {
  const W = 840, H = 1184, pad = 56; // 105 × 148 mm
  setSize(cv, g, W, H, opts.scale);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  g.fillStyle = style.frame; g.fillRect(0, 0, W, 230);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  let y = 100;
  if (style.logo && opts.logo) {
    const s = 96;
    g.save(); roundRect(g, pad, 67, s, s, 22); g.clip();
    const k = Math.max(s / opts.logo.width, s / opts.logo.height);
    g.drawImage(opts.logo, pad + s / 2 - (opts.logo.width * k) / 2, 67 + s / 2 - (opts.logo.height * k) / 2, opts.logo.width * k, opts.logo.height * k);
    g.restore();
  }
  g.fillStyle = readableOn(style.frame);
  g.font = font(opts, 700, 56);
  g.fillText(fit(g, opts.venue, W - 2 * pad - 200), W / 2, y);
  g.font = body(700, 34);
  g.globalAlpha = 0.85; g.fillText(tableLabel(opts.table), W / 2, y + 70); g.globalAlpha = 1;
  const size = 520;
  drawQr(g, opts, style, (W - size) / 2, 290, size);
  g.fillStyle = '#1f2937';
  g.font = body(800, 40);
  wrap(g, style.text || t('Scannez pour commander', 'Scan to order'), W - 2 * pad).slice(0, 2)
    .forEach((line, i) => g.fillText(line, W / 2, 870 + i * 48));
  const steps = [t('Scannez', 'Scan'), t('Commandez', 'Order'), t('Payez', 'Pay')];
  const colW = (W - 2 * pad) / 3;
  steps.forEach((label, i) => {
    const x = pad + colW * i + colW / 2;
    g.fillStyle = style.frame; g.beginPath(); g.arc(x, 1030, 34, 0, Math.PI * 2); g.fill();
    g.fillStyle = readableOn(style.frame); g.font = body(800, 32); g.fillText(String(i + 1), x, 1031);
    g.fillStyle = '#374151'; g.font = body(700, 30); g.fillText(label, x, 1102);
  });
}

function tent(opts, style) {
  // Two copies of the card on one sheet; the top one upside down, so it reads right once folded.
  const one = document.createElement('canvas');
  card(one, one.getContext('2d'), opts, style);
  const gap = 60, k = opts.scale || 1, W = one.width / k, h1 = one.height / k, H = h1 * 2 + gap;
  const cv = document.createElement('canvas');
  const g = cv.getContext('2d');
  setSize(cv, g, W, H, k);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  g.save(); g.translate(W, h1); g.rotate(Math.PI); g.drawImage(one, 0, 0, W, h1); g.restore();
  g.drawImage(one, 0, h1 + gap, W, h1);
  one.width = 0; one.height = 0;
  g.strokeStyle = '#9ca3af'; g.setLineDash([14, 10]); g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, h1 + gap / 2); g.lineTo(W, h1 + gap / 2); g.stroke();
  g.setLineDash([]); g.fillStyle = '#6b7280'; g.font = body(600, 18); g.textAlign = 'right'; g.textBaseline = 'middle';
  g.fillText(t('pliez ici', 'fold here'), W - 12, h1 + gap / 2 - 14);
  return toPng(cv);
}

/** The QR itself: modules, finder patterns, optional gradient and logo. */
function drawQr(g, opts, style, ox, oy, size) {
  const withLogo = style.logo && opts.logo;
  const q = qrcode(0, withLogo ? 'H' : 'M');
  q.addData(opts.url);
  q.make();
  const n = q.getModuleCount();
  // Each square of the code covers a whole number of pixels, on the pixel grid: no grey, blurred edges.
  const k = opts.scale || 1;
  const cell = Math.max(1, Math.floor((size * k) / n)) / k;
  ox = Math.round((ox + (size - cell * n) / 2) * k) / k;
  oy = Math.round((oy + (size - cell * n) / 2) * k) / k;
  size = cell * n;
  let ink = style.color;
  if (style.gradient) {
    ink = g.createLinearGradient(ox, oy, ox + size, oy + size);
    ink.addColorStop(0, style.color);
    ink.addColorStop(1, style.color2 || style.frame);
  }
  g.fillStyle = ink;
  const finder = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) {
    if (!q.isDark(r, c) || finder(r, c)) continue;
    const x = ox + c * cell, y = oy + r * cell;
    if (style.dots === 'square') { g.fillRect(x, y, cell, cell); continue; }
    g.beginPath();
    if (style.dots === 'dots') g.arc(x + cell / 2, y + cell / 2, cell * 0.5, 0, Math.PI * 2);
    else roundRect(g, x + cell * 0.06, y + cell * 0.06, cell * 0.88, cell * 0.88, cell * 0.3);
    g.fill();
  }
  for (const [r, c] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    const x = ox + c * cell, y = oy + r * cell;
    if (style.corners === 'circle') {
      const cx = x + 3.5 * cell, cy = y + 3.5 * cell;
      g.fillStyle = ink; g.beginPath(); g.arc(cx, cy, 3.5 * cell, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(cx, cy, 2.5 * cell, 0, Math.PI * 2); g.fill();
      g.fillStyle = ink; g.beginPath(); g.arc(cx, cy, 1.5 * cell, 0, Math.PI * 2); g.fill();
      continue;
    }
    const round = style.corners === 'square' ? 0 : 1;
    g.fillStyle = ink; roundRect(g, x, y, 7 * cell, 7 * cell, cell * 1.8 * round); g.fill();
    g.fillStyle = '#ffffff'; roundRect(g, x + cell, y + cell, 5 * cell, 5 * cell, cell * 1.2 * round); g.fill();
    g.fillStyle = ink; roundRect(g, x + 2 * cell, y + 2 * cell, 3 * cell, 3 * cell, cell * 0.9 * round); g.fill();
  }
  if (withLogo) {
    const s = size * 0.22, lx = ox + size / 2 - s / 2, ly = oy + size / 2 - s / 2;
    g.fillStyle = '#ffffff'; roundRect(g, lx - 8, ly - 8, s + 16, s + 16, 18); g.fill();
    g.save(); roundRect(g, lx, ly, s, s, 12); g.clip();
    const zoom = Math.max(s / opts.logo.width, s / opts.logo.height);
    g.drawImage(opts.logo, ox + size / 2 - (opts.logo.width * zoom) / 2, oy + size / 2 - (opts.logo.height * zoom) / 2, opts.logo.width * zoom, opts.logo.height * zoom);
    g.restore();
  }
}

export function roundRect(g, x, y, w, hgt, r) {
  g.beginPath();
  if (!r) { g.rect(x, y, w, hgt); return; }
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + hgt, r); g.arcTo(x + w, y + hgt, x, y + hgt, r);
  g.arcTo(x, y + hgt, x, y, r); g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
/** White or near-black text, whichever reads best on the given background colour. */
export function readableOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#ffffff';
  const v = parseInt(m[1], 16);
  const lum = (0.299 * ((v >> 16) & 255) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255;
  return lum > 0.6 ? '#111827' : '#ffffff';
}
function fit(g, text, max) {
  let s = String(text || '');
  while (s.length > 1 && g.measureText(s).width > max) s = s.slice(0, -2) + '…';
  return s;
}
function wrap(g, text, max) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (g.measureText(next).width > max && line) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}
