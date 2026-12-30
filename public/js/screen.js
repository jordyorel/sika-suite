// A device of the venue used as a shared screen (server: src/screens.js): its setup page, its bar
// (no menu, no account), and what happens when nobody touches it any more.
import { get, post, setToken, setLang, state, t } from './core.js';
import { h, icon, clear, toast, toastError, langSwitch, openModal, sikaBrand } from './ui.js';
import { loginInput } from './phone.js';
import { signed, onScreen } from './sign.js';
import { soundOn, setSound, stopAlerts } from './alerts.js';
import { forgetData } from './offline.js';
import { hasDevice, deviceInfo, printerDeclared, declarePrinter } from './printer.js';
import { printKitchen, receiptSettings } from './receipt.js';
import { isIOS } from './platform.js';
import { cartsWaiting, clearCarts, dropOldCarts } from './views/hospitality.js';

const FLAG = 'sika_screen'; // this device is (or was) a shared screen: signed out, it shows the setup page
export const MODES = {
  floor: { icon: 'table', fr: 'Serveurs', en: 'Waiters', d: 'Plan des tables, prise de commande, suivi de la préparation', dEn: 'Table plan, orders, preparation to follow' },
  bar: { icon: 'cocktail', fr: 'Bar / caisse', en: 'Bar / till', d: 'Boissons à préparer et encaissement', dEn: 'Drinks to prepare and payments' },
  kitchen: { icon: 'kitchen', fr: 'Cuisine', en: 'Kitchen', d: 'Plats à préparer, sans code', dEn: 'Dishes to prepare, no code' },
  desk: { icon: 'key', fr: 'Réception', en: 'Front desk', d: 'Planning, réservations, arrivées, départs et caisse', dEn: 'Planning, bookings, check-in, check-out and till' },
  counter: { icon: 'car', fr: 'Comptoir', en: 'Rental desk', d: 'Planning, départs, retours, état du parc et caisse', dEn: 'Planning, departures, returns, fleet and till' },
  housekeeping: { icon: 'broom', fr: 'Ménage', en: 'Housekeeping', d: 'Chambres à nettoyer, sans code', dEn: 'Rooms to clean, no code' },
};
export const modeName = (m) => t(MODES[m]?.fr, MODES[m]?.en);

/* ---------- Setup, on the device itself: #/ecran ---------- */
/**
 * The manager signs in on the POS or tablet, chooses who it is for, and locks it with their code.
 * Their account is only used for the setup: never kept on the device, and signed out at the end.
 */
export async function setupPage(root, { go, rerender, refreshMeta }) {
  const kept = !!localStorage.getItem('sika_token'); // the manager was already signed in on this device
  const body = h('div', { class: 'stack' });
  const quit = () => {
    if (state.token && !kept) { post('/api/auth/logout').catch(() => {}); setToken(null); }
    state.meta = null;
    if (!kept) { forgetData(); localStorage.removeItem(FLAG); }
    go(kept ? '/admin/screens' : '/login');
  };
  // Leaving with the back button must not leave the account open on the shared device.
  window.addEventListener('hashchange', () => { if (!kept && state.token && !onScreen() && !localStorage.getItem('sika_token')) { post('/api/auth/logout').catch(() => {}); setToken(null); state.meta = null; } }, { once: true });
  const page = (step, title, text, ...content) => clear(body).append(
    h('div', { class: 'setup-steps', role: 'img', 'aria-label': t(`Étape ${step} sur 3`, `Step ${step} of 3`) }, ...[1, 2, 3].map((n) => h('i', { class: n <= step ? 'on' : '' }))),
    h('h1', {}, title), h('p', { class: 'muted' }, text), ...content);
  clear(root).append(h('main', { class: 'setup-page' }, h('div', { class: 'card setup-card' },
    h('div', { class: 'gap', style: { justifyContent: 'space-between' } }, sikaBrand('#/'), langSwitch((c) => { setLang(c); rerender(); })),
    body,
    h('button', { class: 'btn btn-ghost btn-block', type: 'button', onclick: quit }, t('Annuler', 'Cancel')))));

  function account() {
    const login = loginInput();
    const password = h('input', { type: 'password', name: 'password', autocomplete: 'off', required: true });
    const alert = h('div', { class: 'alert hidden', role: 'alert' });
    const submit = h('button', { class: 'btn btn-primary btn-lg btn-block', type: 'submit' }, t('Continuer', 'Continue'));
    page(1, t('Installer cet écran', 'Set up this screen'),
      t('Le propriétaire ou le gérant se connecte, juste pour l’installation. Son compte ne reste pas sur l’appareil.', 'The owner or manager signs in, only for the setup. Their account does not stay on the device.'),
      h('form', { class: 'stack', novalidate: true, onsubmit: async (e) => {
        e.preventDefault();
        alert.classList.add('hidden');
        submit.disabled = true;
        try {
          const res = await post('/api/auth/login', { phone: login.value(), password: password.value });
          state.token = res.token; // in memory only
          await choose();
        } catch (err) {
          if (state.token) { post('/api/auth/logout').catch(() => {}); setToken(null); }
          alert.textContent = err.code === 'forbidden' ? t('Ce compte ne peut pas installer un écran : demandez au propriétaire ou au gérant.', 'This account cannot set up a screen: ask the owner or manager.') : err.message;
          alert.classList.remove('hidden');
          submit.disabled = false;
        }
      } },
      login.node,
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Mot de passe', 'Password')), password), alert, submit));
    login.focus();
  }

  async function choose() {
    const [{ modes }, meta] = await Promise.all([get('/api/screens'), get('/api/meta')]);
    const modId = meta.modules[0].id;
    const name = h('input', { maxlength: 60, autocomplete: 'off', placeholder: t('Exemple : POS terrasse', 'Example: Terrace POS') });
    let mode = null;
    const next = h('button', { class: 'btn btn-primary btn-lg btn-block', type: 'button', disabled: true, onclick: () => lock(modId, meta, mode, name.value) }, t('Continuer', 'Continue'));
    page(2, t('Qui va utiliser cet écran ?', 'Who will use this screen?'),
      t(`Il restera réservé à cet usage chez ${meta.company.name}.`, `It will stay reserved for this use at ${meta.company.name}.`),
      modePick(modes.map((m) => m.id), null, (id) => { mode = id; next.disabled = false; }),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Nom de l’écran (facultatif)', 'Screen name (optional)')), name), next);
  }

  async function lock(modId, meta, mode, name) {
    let mine = null;
    const alert = h('div', { class: 'alert hidden', role: 'alert' });
    const go3 = h('button', { class: 'btn btn-primary btn-lg btn-block', type: 'button', onclick: async () => {
      alert.classList.add('hidden');
      try {
        const res = await signed(modId, 'manager', (sign) => post('/api/screens', { mode, name, sign }), { always: true });
        if (!res) return;
        forgetData();
        setToken(res.token);
        localStorage.setItem(FLAG, '1');
        state.meta = null;
        await refreshMeta();
        toast(t(`Écran « ${res.screen.name} » installé`, `Screen “${res.screen.name}” set up`));
        history.replaceState(null, '', '/#/app');
        rerender();
      } catch (err) { alert.textContent = err.message; alert.classList.remove('hidden'); }
    } }, icon('lock'), t('Verrouiller avec mon code', 'Lock with my code'));
    try {
      const managers = await get(`/api/m/${modId}/signers?for=manager`);
      if (!managers.length) mine = await ownCode(modId, meta.user.name);
    } catch (err) { toastError(err); return; }
    page(3, t(`Écran ${modeName(mode)}`, `${modeName(mode)} screen`),
      t('Dernière étape : le code du gérant. Sans ce code, personne ne pourra changer l’usage de cet écran ni le retirer.', 'Last step: the manager’s code. Without it, nobody can change what this screen is for, or remove it.'),
      mine ? h('div', { class: 'notice setup-code' }, h('span', {}, h('b', {}, t('Voici votre code de gérant. ', 'Here is your manager code. ')), t('Notez-le, il ne sera plus affiché.', 'Write it down, it will not be shown again.')),
        h('span', { class: 'pin-digits' }, ...[...mine].map((d) => h('i', {}, d)))) : null,
      alert, go3,
      h('button', { class: 'btn btn-block', type: 'button', onclick: () => choose().catch(toastError) }, t('Changer l’usage', 'Change the use')));
  }

  if (!state.token) return account();
  try { await choose(); } catch (err) { if (err.status === 403) { toastError(err); go('/app'); } else clear(body).append(h('p', { class: 'alert' }, err.message)); }
}
/** The manager's own code, created when they have none yet. Shown once. */
export async function ownCode(modId, name) {
  const base = `/api/m/${modId}/staff`;
  const team = await get(base);
  const me = team.find((s) => s.active && s.role === 'manager' && s.name === name) || await post(base, { name, role: 'manager' });
  return (await post(`${base}/${me.id}/pin`)).pin;
}
/** Large choices, one per mode. */
export function modePick(modes, current, onPick) {
  const el = h('div', { class: 'mode-pick' });
  const paint = () => clear(el).append(...modes.map((id) => h('button', { type: 'button', class: id === current ? 'on' : '', 'aria-pressed': String(id === current), onclick: () => { current = id; onPick(id); paint(); } },
    icon(MODES[id].icon), h('b', {}, modeName(id)), h('small', {}, t(MODES[id].d, MODES[id].dEn)))));
  paint();
  return el;
}
/** Signed out while used as a screen: back to the setup page, not to the sign-in page. */
export const wasScreen = () => !!localStorage.getItem(FLAG);

/* ---------- Bar of the shared screen ---------- */
/** Mode and removal, both with a manager's code; language and sounds for anyone. */
export function screenMenu({ rerender, refreshMeta, go }) {
  const s = onScreen();
  const modId = state.meta.modules[0].id;
  const type = state.meta.company.profile?.type;
  const own = { hotel: ['desk', 'housekeeping'], rental: ['counter'] };
  const modes = Object.keys(MODES).filter((m) => (own[type] ? own[type].includes(m) : !Object.values(own).flat().includes(m)) && (m !== 'kitchen' || state.meta.company.profile?.kitchen));
  const printer = h('div', { class: 'stack screen-printer' });
  refreshMeta().catch(() => {}).then(() => printerBlock(printer, s.mode)); // the option may have just been switched on
  const m = openModal({
    title: s.name,
    body: h('div', { class: 'stack' },
      h('p', { class: 'muted small', style: { margin: 0 } }, state.meta.company.name),
      h('b', {}, t('Mode de cet écran', 'Mode of this screen')),
      h('div', { class: 'mode-pick' }, ...modes.map((id) => h('button', { type: 'button', class: id === s.mode ? 'on' : '', disabled: id === s.mode, onclick: async () => {
        try {
          const done = await signed(modId, 'manager', (sign) => post('/api/screen/mode', { mode: id, sign }));
          if (!done) return;
          m.close();
          clearCarts();
          await refreshMeta();
          toast(t(`Écran passé en mode ${modeName(id)}`, `Screen now in ${modeName(id)} mode`));
          go('/app');
          rerender();
        } catch (err) { toastError(err); }
      } }, icon(MODES[id].icon), h('b', {}, modeName(id)), h('small', {}, id === s.mode ? t('Mode actuel', 'Current mode') : t('Code du gérant', 'Manager code'))))),
      h('div', { class: 'gap', style: { justifyContent: 'space-between' } }, h('span', {}, t('Langue', 'Language')), langSwitch((c) => { setLang(c); m.close(); rerender(); })),
      h('label', { class: 'check switch side-sound' }, h('input', { type: 'checkbox', checked: soundOn(), onchange: (e) => setSound(e.target.checked) }), icon('bell'), t('Sons des alertes', 'Alert sounds')),
      printer,
      h('button', { class: 'btn btn-danger btn-block', type: 'button', onclick: async () => {
        try {
          const done = await signed(modId, 'manager', (sign) => post('/api/screen/leave', { sign }), { title: t('Retirer cet écran', 'Remove this screen') });
          if (!done) return;
          m.close();
          leave();
          go('/ecran');
        } catch (err) { toastError(err); }
      } }, icon('logout'), t('Retirer cet écran', 'Remove this screen'))),
  });
}
/** The printer of this very device, and the tickets it prints. */
function printerBlock(el, mode) {
  const { kitchen: on } = receiptSettings(state.meta?.company);
  const small = (...x) => h('p', { class: 'muted small', style: { margin: 0 } }, ...x);
  const what = { bar: t('Les tickets des boissons', 'Drink tickets'), kitchen: t('Les tickets des plats', 'Dish tickets') }[mode];
  const draw = async () => {
    const has = hasDevice() ? (await deviceInfo(true))?.printer !== 'none' : printerDeclared();
    clear(el).append(
      h('b', {}, t('Imprimante', 'Printer')),
      hasDevice() ? small(has ? t('Imprimante intégrée détectée.', 'Built-in printer found.') : t('Aucune imprimante intégrée trouvée.', 'No built-in printer found.'))
        : h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: has, onchange: (e) => { declarePrinter(e.target.checked); draw(); } }), t('Une imprimante est branchée à cet appareil', 'A printer is connected to this device')),
      ...(has ? [
        what ? small(!on ? t(`${what} ne sortent pas : le gérant les active dans « Mon établissement ».`, `${what} are off: the manager turns them on in “My venue”.`)
          : isIOS && !hasDevice() ? t('Un iPhone ou un iPad n’imprime pas tout seul : utilisez le bouton d’impression de chaque commande.', 'An iPhone or iPad does not print by itself: use the print button of each order.')
            : t(`${what} sortent ici tout seuls, commandes QR comprises.`, `${what} come out here by themselves, QR orders included.`)) : null,
        h('button', { class: 'btn btn-block', type: 'button', onclick: () => printKitchen({ station: mode === 'bar' ? 'bar' : 'kitchen', place: 'TEST', order: 'CMD-000000', at: new Date().toISOString(), by: 'Sika', lines: [{ qty: 1, name: t('Ticket de test', 'Test ticket') }] }, state.meta.company, { force: true }) }, icon('print'), t('Imprimer un ticket test', 'Print a test ticket'))] : []).filter(Boolean));
  };
  return draw();
}
function leave() {
  stopAlerts();
  clearCarts();
  forgetData();
  localStorage.removeItem(FLAG);
  setToken(null);
  state.meta = null;
}

/* ---------- Left alone ---------- */
const WARN_S = 20;
let last = Date.now();
let warning = null;
let deps = null;
let checkedAt = 0;
for (const ev of ['pointerdown', 'keydown', 'input', 'scroll']) document.addEventListener(ev, () => { last = Date.now(); }, { passive: true, capture: true });

/**
 * On the waiters' screen, an order started and left there is cleared after a while (setting of the
 * venue), with a warning first. What was sent is never touched. Also follows a mode changed by the
 * manager from their own account.
 */
export function watchScreen(d) {
  const first = !deps;
  deps = d;
  if (first) setInterval(tick, 1000);
}
function tick() {
  const s = onScreen();
  if (!s) return;
  const idle = (state.meta.company.screenIdle || 120) * 1000;
  if (s.mode === 'floor' || s.mode === 'bar') {
    const alone = Date.now() - last;
    const ordering = /^#\/app\/\w+\/(pos|counter)/.test(location.hash);
    if (!ordering) dropOldCarts(idle);
    if (alone >= idle && ordering && !warning) {
      if (cartsWaiting()) warn(); else deps.home();
    }
  }
  if (Date.now() - checkedAt > 20e3 && !document.hidden) { checkedAt = Date.now(); follow(); }
}
async function follow() {
  try {
    const now = await get('/api/screen');
    const s = onScreen();
    if (!s || (now.mode === s.mode && now.name === s.name)) return;
    const changed = now.mode !== s.mode;
    await deps.refreshMeta();
    if (changed) { clearCarts(); deps.home(); }
    deps.rerender();
  } catch { /* no network, or removed: core.js opens the setup page */ }
}
function warn() {
  let left = WARN_S;
  const count = h('b', { class: 'idle-count' }, String(left));
  const stop = () => { clearInterval(timer); warning = null; };
  const timer = setInterval(() => {
    left -= 1;
    count.textContent = String(left);
    if (left > 0) return;
    stop();
    for (const o of document.querySelectorAll('.modal-overlay')) o.querySelector('.modal-head .icon-btn')?.click();
    clearCarts();
    toast(t('Commande non envoyée effacée', 'Unsent order cleared'));
    deps.home();
  }, 1000);
  warning = openModal({
    title: t('Toujours là ?', 'Still there?'), dialog: true,
    body: h('div', { class: 'center idle-warn' }, count, h('p', {}, t('La commande n’est pas envoyée. Sans réponse, elle sera effacée.', 'The order is not sent. Without an answer, it will be cleared.'))),
    actions: [h('button', { class: 'btn btn-primary btn-lg btn-block', type: 'button', onclick: () => warning?.close() }, t('Je continue', 'I’m still here'))],
    onClose: () => { last = Date.now(); stop(); },
  });
}
