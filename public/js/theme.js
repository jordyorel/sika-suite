// Guest page look: ready-made palettes and the CSS variables a theme turns into.
// Shared by the guest page (qr-public.js) and the "Apparence" settings page.

// `text`: readable in small sizes too, used for the whole page. The others (display faces) are for titles.
export const FONTS = {
  system: { label: 'Sika (Inter)', css: 'var(--font)' },
  inter: { label: 'Inter', css: '"Inter", system-ui, sans-serif', text: true },
  playfair: { label: 'Playfair Display', css: '"Playfair Display", Georgia, serif' },
  lora: { label: 'Lora', css: '"Lora", Georgia, serif', text: true },
  poppins: { label: 'Poppins', css: '"Poppins", system-ui, sans-serif', text: true },
  montserrat: { label: 'Montserrat', css: '"Montserrat", system-ui, sans-serif', text: true },
  dmserif: { label: 'DM Serif Display', css: '"DM Serif Display", Georgia, serif' },
  grotesk: { label: 'Space Grotesk', css: '"Space Grotesk", system-ui, sans-serif', text: true },
  pacifico: { label: 'Pacifico', css: '"Pacifico", cursive' },
};

export const RADII = {
  sharp: { label: ['Droit', 'Sharp'], card: '6px', btn: '8px', pill: '8px' },
  soft: { label: ['Arrondi', 'Rounded'], card: '18px', btn: '14px', pill: '999px' },
  round: { label: ['Très arrondi', 'Very round'], card: '28px', btn: '999px', pill: '999px' },
};

export const PATTERNS = {
  none: ['Aucun', 'None'],
  dots: ['Points', 'Dots'],
  grid: ['Quadrillage', 'Grid'],
  diagonal: ['Rayures', 'Stripes'],
  waves: ['Vagues', 'Waves'],
};

// The first one is the default look (src/app.js THEME_DEFAULTS); "Nuit" is the nightclubs' default.
export const PRESETS = [
  { id: 'epure', name: ['Sika épuré', 'Sika clean'], primary: '#171717', secondary: '#1F4A3C', background: '#F4F4F1', font: 'system', radius: 'soft', pattern: 'none' },
  { id: 'nuit', name: ['Nuit', 'Night'], primary: '#F5F3EE', secondary: '#3FA37A', background: '#24262D', font: 'system', radius: 'soft', pattern: 'none' },
  { id: 'sika', name: ['Sika violet', 'Sika violet'], primary: '#6d28d9', secondary: '#f59e0b', background: '#f6f5f9', font: 'system', radius: 'soft', pattern: 'none' },
  { id: 'sombre', name: ['Élégant sombre', 'Dark elegance'], primary: '#d4a64a', secondary: '#e8d5a8', background: '#25262B', font: 'playfair', radius: 'soft', pattern: 'none' },
  { id: 'tropical', name: ['Tropical', 'Tropical'], primary: '#0f9d58', secondary: '#ff8a00', background: '#f3fbf6', font: 'poppins', radius: 'round', pattern: 'dots' },
  { id: 'dore', name: ['Chic doré', 'Golden chic'], primary: '#8b6b2e', secondary: '#1f1a14', background: '#faf6ef', font: 'playfair', radius: 'sharp', pattern: 'none' },
  { id: 'neon', name: ['Lounge néon', 'Neon lounge'], primary: '#ff2bd6', secondary: '#22d3ee', background: '#242236', font: 'montserrat', radius: 'round', pattern: 'grid' },
  { id: 'terracotta', name: ['Terracotta', 'Terracotta'], primary: '#c2410c', secondary: '#65a30d', background: '#fbf3ee', font: 'lora', radius: 'soft', pattern: 'waves' },
  { id: 'ocean', name: ['Océan', 'Ocean'], primary: '#0369a1', secondary: '#f59e0b', background: '#f0f7fb', font: 'poppins', radius: 'soft', pattern: 'waves' },
  { id: 'maquis', name: ['Maquis', 'Street food'], primary: '#e11d48', secondary: '#facc15', background: '#fff8f0', font: 'grotesk', radius: 'round', pattern: 'diagonal' },
  { id: 'cafe', name: ['Café', 'Coffee'], primary: '#6f4e37', secondary: '#c08552', background: '#f5efe6', font: 'dmserif', radius: 'soft', pattern: 'dots' },
  { id: 'minimal', name: ['Minimal', 'Minimal'], primary: '#111111', secondary: '#6b7280', background: '#f7f7f7', font: 'inter', radius: 'sharp', pattern: 'none' },
];

const hex = (c) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c || '');
  const n = parseInt(m ? m[1] : '6d28d9', 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const toHex = (rgb) => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a, b, w) => toHex(hex(a).map((v, i) => v * (1 - w) + hex(b)[i] * w));
export const luminance = (c) => {
  const [r, g, b] = hex(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const isDark = (c) => luminance(c) < 0.18;
/** Text colour readable on top of a filled colour: white when it reads well, else near black. */
export const onColor = (c) => (1.05 / (luminance(c) + 0.05) >= 4.5 ? '#ffffff' : '#16131f');

/** The colour, darkened only as much as white text on it needs (contrast 4.5). */
function underWhite(c) {
  let out = c;
  for (let w = 0; 1.05 / (luminance(out) + 0.05) < 4.5 && w < 1; w += 0.05) out = mix(c, '#000000', w);
  return out;
}

/** Contrast between two colours, from 1 (the same) to 21 (black on white). */
export const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

/** The colour as text on this background: lightened (or darkened) only as much as reading it needs. */
function readableOn(c, bg) {
  let out = c;
  for (let w = 0.05; contrast(out, bg) < 5 && w <= 1.001; w += 0.05) out = mix(c, isDark(bg) ? '#ffffff' : '#000000', w);
  return out;
}

function patternImage(pattern, color) {
  const c = encodeURIComponent(color);
  const svg = {
    dots: `<svg xmlns='http://www.w3.org/2000/svg' width='22' height='22'><circle cx='2' cy='2' r='1.6' fill='${c}'/></svg>`,
    grid: `<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28'><path d='M28 0H0V28' fill='none' stroke='${c}' stroke-width='1'/></svg>`,
    diagonal: `<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16'><path d='M-4 4L4-4M0 16L16 0M12 20L20 12' stroke='${c}' stroke-width='1.4'/></svg>`,
    waves: `<svg xmlns='http://www.w3.org/2000/svg' width='60' height='20'><path d='M0 10c10-8 20-8 30 0s20 8 30 0' fill='none' stroke='${c}' stroke-width='1.3'/></svg>`,
  }[pattern];
  return svg ? `url("data:image/svg+xml,${svg}")` : 'none';
}

/** A dark page is a soft night grey, never black: a venue that kept an old near-black gets it lifted, in its own hue. */
const softDark = (c) => (isDark(c) ? mix(c, '#3a3d49', 0.5 * Math.max(0, Math.min(1, (0.02 - luminance(c)) / 0.012))) : c);

/** The pattern drawn with more contrast than on the page: on a small sample the real one can hardly be seen. */
export function patternSample(th, pattern) {
  const dark = isDark(th.background);
  return patternImage(pattern, dark ? 'rgba(255,255,255,.62)' : isDark(th.primary) || luminance(th.primary) > 0.6 ? 'rgba(0,0,0,.5)' : th.primary);
}

/** CSS custom properties for a theme (works on light and dark backgrounds). */
export function themeVars(th = {}) {
  const t = { ...PRESETS[0], ...Object.fromEntries(Object.entries(th).filter(([, v]) => v)) };
  t.background = softDark(t.background);
  const dark = isDark(t.background);
  const surface = dark ? mix(t.background, '#ffffff', 0.055) : '#ffffff';
  const ink = dark ? '#f4f4f8' : '#171717';
  // A main colour that melts into the page (black on a dark page) cannot carry the buttons: "Voir mon
  // panier" would not be seen. The venue's second colour takes over, or the main one made readable.
  const main = contrast(t.primary, surface) >= (dark ? 1.7 : 1.25) ? t.primary
    : contrast(t.secondary, surface) >= 3 ? t.secondary : readableOn(t.primary, surface);
  // Soft tinted boxes ("Vous êtes à la Table 4"): the main colour, or the second one when the main is near black or white.
  const plain = luminance(main) < 0.02 || luminance(main) > 0.8;
  const tintOf = plain ? t.secondary : main;
  const tint = dark ? mix(surface, tintOf, 0.22) : mix('#ffffff', tintOf, 0.08);
  const r = RADII[t.radius] || RADII.soft;
  const patternColor = dark ? 'rgba(255,255,255,.12)' : (isDark(t.primary) ? 'rgba(0,0,0,.06)' : `${t.primary}22`);
  return {
    dark,
    vars: {
      '--accent': main,
      // The main colour for writing, icons and outlines: a black chosen on a dark page would not be seen.
      '--accent-text': readableOn(main, surface),
      // Outline of the filled buttons, only when their colour melts into the page.
      '--accent-edge': contrast(main, surface) < 1.6 ? readableOn(main, surface) : main,
      '--accent-2': t.secondary,
      '--on-accent': onColor(main),
      '--on-accent-2': onColor(t.secondary),
      '--qr-bg': t.background,
      '--qr-surface': surface,
      '--qr-surface-2': dark ? mix(t.background, '#ffffff', 0.105) : mix(t.background, '#000000', 0.03),
      '--ink': ink,
      '--ink-2': dark ? '#d6d7e0' : '#3a3a3a',
      '--muted': dark ? '#abadbc' : '#6b6b6b',
      '--line': dark ? 'rgba(255,255,255,.075)' : mix(t.background, '#171717', 0.08),
      '--tint': tint,
      '--tint-ink': readableOn(dark ? mix(tintOf, '#ffffff', 0.55) : mix(tintOf, '#000000', 0.1), tint),
      '--p-50': dark ? mix(surface, main, 0.18) : mix('#ffffff', main, 0.08),
      '--hero-end': dark ? mix(t.background, '#000000', 0.2) : mix(main, '#0b0718', 0.65),
      '--qr-title-font': (FONTS[t.font] || FONTS.system).css,
      '--qr-text-font': FONTS[t.font]?.text ? FONTS[t.font].css : 'var(--font)',
      '--card-top': underWhite(main),
      '--qr-r-card': r.card,
      '--qr-r-btn': r.btn,
      '--qr-r-pill': r.pill,
      '--qr-pattern': patternImage(t.pattern, patternColor),
    },
  };
}

/** Put a theme on an element of the guest page (the page itself and the sheets drawn outside it). */
export function applyTheme(el, th) {
  if (!el) return;
  const { dark, vars } = themeVars(th);
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
  el.classList.add('qr-themed');
  el.classList.toggle('qr-dark', dark);
}
