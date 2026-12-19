// Only the logo, the cover and the colour change from one venue to another; everything else is the
// Sika look. The venue's background says whether the page is light or dark.
import type { Theme } from './types';

const hex = (c?: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c || '');
  const n = parseInt(m ? m[1] : '6d28d9', 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const luminance = (c?: string) => {
  const [r, g, b] = hex(c).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function applyTheme(th: Theme) {
  const root = document.documentElement;
  const dark = !!th.background && luminance(th.background) < 0.18;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.style.setProperty('--brand', th.primary || '#6D28D9');
  root.style.setProperty('--on-brand', luminance(th.primary) > 0.45 ? '#1E1B2E' : '#FFFFFF');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#131120' : '#F6F5F9');
}
