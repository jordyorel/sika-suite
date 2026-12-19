// Language, money, dates and storage: same rules as public/js/core.js, same storage keys, so a
// guest keeps their language, cart and orders whichever version of the page they open.
export type Lang = 'fr' | 'en';

const read = (store: () => Storage, key: string) => { try { return store().getItem(key); } catch { return null; } };
export const state: { lang: Lang; currency: string } = {
  lang: (read(() => localStorage, 'sika_lang') as Lang | null) || (navigator.language?.startsWith('en') ? 'en' : 'fr'),
  currency: 'XOF',
};
export function setLang(lang: Lang) {
  state.lang = lang === 'en' ? 'en' : 'fr';
  try { localStorage.setItem('sika_lang', state.lang); } catch { /* storage disabled */ }
}

export type Pair = readonly [string, string];
/** Bilingual text: t('Enregistrer', 'Save') */
export const t = (fr: string, en: string) => (state.lang === 'en' ? en : fr);

/** Server messages are written "Français / English": keep the active language. */
export function pickMsg(msg?: string | null): string {
  if (!msg) return '';
  const parts = String(msg).split(' / ');
  if (parts.length < 2) return msg;
  return state.lang === 'en' ? parts[parts.length - 1] : parts[0];
}

const NO_CENTS = new Set(['XAF', 'XOF', 'GNF', 'RWF', 'BIF', 'CDF', 'KMF', 'DJF', 'UGX']);
export function fmtMoney(n: number) {
  try {
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: state.currency, maximumFractionDigits: NO_CENTS.has(state.currency) ? 0 : 2 }).format(Number(n) || 0);
  } catch { return `${Number(n) || 0}`; }
}
const locale = () => (state.lang === 'en' ? 'en-GB' : 'fr-FR');
export const fmtTime = (d?: string | null) => (d ? new Date(d).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtRating = (v: number) => (Number(v) || 0).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export function fmtAgo(iso: string) {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (d <= 0) return t('Aujourd’hui', 'Today');
  if (d === 1) return t('Hier', 'Yesterday');
  if (d < 30) return t(`Il y a ${d} jours`, `${d} days ago`);
  return new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
}
export const hhmm = (s: string) => (state.lang === 'en' ? s : s.replace(':', 'h'));

export const enc = encodeURIComponent;
export function readJson<T>(key: string, fallback: T): T {
  try { return (JSON.parse(localStorage.getItem(key) as string) as T) ?? fallback; } catch { return fallback; }
}
export function writeJson(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or disabled */ }
}
export const removeKey = (key: string) => { try { localStorage.removeItem(key); } catch { /* nothing kept */ } };

/** Random key that identifies one submission (works on plain http, unlike crypto.randomUUID). */
export function randomKey() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const telHref = (phone: string) => `tel:${phone.replace(/\s+/g, '')}`;
