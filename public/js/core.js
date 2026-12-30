// Core client runtime: state, internationalisation, API client and formatting.

export const state = {
  token: localStorage.getItem('sika_token') || null,
  lang: localStorage.getItem('sika_lang') || (navigator.language?.startsWith('en') ? 'en' : 'fr'),
  meta: null,
  currency: null, // set on public pages (QR ordering) that have no account
};

export function setToken(token) {
  state.token = token || null;
  if (token) localStorage.setItem('sika_token', token);
  else localStorage.removeItem('sika_token');
}

export function setLang(lang) {
  state.lang = lang === 'en' ? 'en' : 'fr';
  localStorage.setItem('sika_lang', state.lang);
}

/** Bilingual text: t('Enregistrer', 'Save') */
export const t = (fr, en) => (state.lang === 'en' ? (en ?? fr) : fr);

/** Pick the localised label from {fr, en} objects. */
export const lbl = (o) => (o ? (o[state.lang] || o.fr || '') : '');

/**
 * Server messages are written "Français / English". Keep only the active language.
 */
export function pickMsg(msg) {
  if (!msg) return '';
  const parts = String(msg).split(' / ');
  if (parts.length < 2) return msg;
  return state.lang === 'en' ? parts[parts.length - 1] : parts[0];
}

// CFA francs and similar currencies have no cents: an average of 22 578,58 F reads as noise.
const NO_CENTS = new Set(['XAF', 'XOF', 'GNF', 'RWF', 'BIF', 'CDF', 'KMF', 'DJF', 'UGX']);
const money = () => {
  const currency = state.meta?.company?.currency || state.currency || 'XOF';
  // Same writing in French and English ("1 500 FCFA"), as prices are shown in the venue.
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency', currency, maximumFractionDigits: NO_CENTS.has(currency) ? 0 : 2,
  });
};
export const fmtMoney = (n) => {
  try { return money().format(Number(n) || 0); } catch { return `${Number(n) || 0}`; }
};
/** Stock unit as people say it: "9 unités", "18 bouteilles", "3 kg". */
export function unitLabel(u, n) {
  const many = Number(n) > 1;
  const fr = { unit: many ? 'unités' : 'unité', bottle: many ? 'bouteilles' : 'bouteille', crate: many ? 'casiers' : 'casier', pack: many ? 'packs' : 'pack' };
  const en = { unit: many ? 'units' : 'unit', bottle: many ? 'bottles' : 'bottle', crate: many ? 'crates' : 'crate', pack: many ? 'packs' : 'pack' };
  return t(fr[u] ?? u ?? '', en[u] ?? u ?? '');
}
export const fmtNum = (n) => new Intl.NumberFormat(state.lang === 'en' ? 'en-GB' : 'fr-FR').format(Number(n) || 0);
export const fmtDate = (d) => (d ? new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const fmtTime = (d) => (d ? new Date(d).toLocaleTimeString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtDateTime = (d) => (d ? `${fmtDate(d)} · ${fmtTime(d)}` : '—');
export const isoDay = (offsetDays = 0) => new Date(Date.now() + offsetDays * 864e5).toISOString().slice(0, 10);
/** Day of service: until 6 a.m. it is still the evening before (server: nightOf in src/venue.js). */
export const serviceDay = (offsetDays = 0) => new Date(Date.now() + offsetDays * 864e5 - 5 * 3600e3).toISOString().slice(0, 10);
/** The day of service a moment belongs to. */
export const serviceDayOf = (iso) => new Date(new Date(iso).getTime() - 5 * 3600e3).toISOString().slice(0, 10);
export const elapsed = (iso) => {
  if (!iso) return '';
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
};

export const METHOD_LABEL = {
  cash: { fr: 'Espèces', en: 'Cash' },
  deposit: { fr: 'Retenu sur la caution', en: 'Kept from the deposit' },
  card: { fr: 'Carte bancaire', en: 'Card' },
  mobile: { fr: 'Mobile money', en: 'Mobile money' },
  transfer: { fr: 'Virement', en: 'Bank transfer' },
  voucher: { fr: 'Bon / avoir', en: 'Voucher' },
  room: { fr: 'Note de la chambre', en: 'Guest’s room' },
};

export const ROLE_LABEL = {
  owner: { fr: 'Propriétaire', en: 'Owner' }, admin: { fr: 'Administrateur', en: 'Administrator' },
  manager: { fr: 'Gérant', en: 'Manager' }, cashier: { fr: 'Caissier', en: 'Cashier' },
  waiter: { fr: 'Serveur', en: 'Waiter' }, kitchen: { fr: 'Cuisinier', en: 'Cook' },
  barman: { fr: 'Barman', en: 'Bartender' }, driver: { fr: 'Livreur', en: 'Rider' }, accountant: { fr: 'Comptable', en: 'Accountant' },
  screen_floor: { fr: 'Écran serveurs', en: 'Waiters’ screen' }, screen_bar: { fr: 'Écran bar / caisse', en: 'Bar / till screen' }, screen_kitchen: { fr: 'Écran cuisine', en: 'Kitchen screen' },
  screen_desk: { fr: 'Écran réception', en: 'Front desk screen' }, screen_housekeeping: { fr: 'Écran ménage', en: 'Housekeeping screen' },
  hr: { fr: 'Responsable RH', en: 'HR manager' }, employee: { fr: 'Employé', en: 'Employee' },
};

let pageVersion = null; // the version of the server when this page was loaded; app.js reloads when it changes

/** Authenticated (or public) JSON request. Throws Error with .code, .status, .details. */
export async function api(method, path, body) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    window.dispatchEvent(new CustomEvent('sika:network', { detail: { online: false } }));
    throw Object.assign(new Error(navigator.onLine
      ? t('Connexion au serveur impossible', 'Cannot reach the server')
      : t('Pas de réseau : réessayez quand la connexion revient.', 'No network: try again when the connection is back.')), { code: 'network' });
  }
  const version = res.headers.get('X-Sika-Offline') ? null : res.headers.get('X-Sika-Version');
  if (version) {
    pageVersion ||= version;
    state.outdated = version !== pageVersion;
  }
  // Answer from the copy kept on the phone (offline mode, see sw.js), or fresh from the server.
  window.dispatchEvent(new CustomEvent('sika:network', { detail: res.headers.get('X-Sika-Offline')
    ? { online: false, savedAt: res.headers.get('X-Sika-Saved-At') }
    : { online: true } }));
  if (res.status === 503 && res.headers.get('X-Sika-Offline')) {
    const data = await res.json().catch(() => null);
    throw Object.assign(new Error(pickMsg(data?.error?.message) || t('Hors ligne', 'Offline')), { code: 'network' });
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const err = new Error(pickMsg(data?.error?.message) || t('Une erreur est survenue', 'Something went wrong'));
    err.code = data?.error?.code;
    err.status = res.status;
    err.details = data?.error?.details;
    if (res.status === 401 && state.token && !path.startsWith('/api/auth/')) {
      setToken(null);
      state.meta = null;
      // A shared screen the manager removed goes back to its setup page (screen.js).
      location.hash = localStorage.getItem('sika_screen') ? '#/ecran' : '#/login';
    }
    throw err;
  }
  return data;
}

export const get = (p) => api('GET', p);
export const post = (p, b) => api('POST', p, b ?? {});
export const put = (p, b) => api('PUT', p, b ?? {});
export const patch = (p, b) => api('PATCH', p, b ?? {});
export const del = (p) => api('DELETE', p);

/** Convert a validation error's field codes into readable text. */
export function fieldErrorText(err) {
  const map = {
    required: t('obligatoire', 'required'), email: t('e-mail invalide', 'invalid email'), phone: t('numéro invalide', 'invalid number'), duplicate: t('déjà utilisé', 'already used'),
    number: t('nombre attendu', 'number expected'), date: t('date AAAA-MM-JJ', 'date YYYY-MM-DD'), time: t('heure invalide', 'invalid time'),
    option: t('choix invalide', 'invalid choice'), reference: t('élément introuvable', 'not found'),
    file: t('fichier invalide', 'invalid file'), file_size: t('fichier trop lourd (max 1,5 Mo)', 'file too large (max 1.5 MB)'),
  };
  return (fields) => Object.fromEntries(Object.entries(fields || {}).map(([k, v]) => {
    const text = String(v).startsWith('min:') ? `${t('minimum', 'min')} ${String(v).slice(4)}` : (map[v] || v);
    return [k, text];
  }));
}

/** An order for later: "ven. 12:30", or null. It counts as waiting from the time to begin it. */
export const laterText = (o) => (o.scheduled ? `${new Date(o.scheduled.for).toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { weekday: 'short' })} ${fmtTime(o.scheduled.for)}` : null);
export const waitsSince = (o, at) => (o.scheduled?.start > at ? o.scheduled.start : at);
export const tooEarly = (o) => !!o.scheduled && Date.parse(o.scheduled.start) > Date.now();

/** On the counter now (a guest who took a table is at that table). Same as the server: src/venue.js. */
export const atCounter = (o) => o?.type === 'counter' && !o.tableName;
/** Where an order goes: its table, the counter ("Comptoir · Awa"), or delivery, or takeaway with who it is for (the guest's table, or a name). */
export function placeOf(o) {
  if (o.tableName) return o.tableName;
  if (atCounter(o)) return [t('Comptoir', 'Counter'), o.counter?.name || o.counter?.no].filter(Boolean).join(' · ');
  if (o.type === 'delivery') return t('Livraison', 'Delivery');
  const from = o.fromTable ? `${/^\d/.test(o.fromTable) ? 'table ' : ''}${o.fromTable}` : o.type === 'takeaway' ? o.customerName : '';
  return [t('À emporter', 'Takeaway'), from].filter(Boolean).join(' · ');
}
