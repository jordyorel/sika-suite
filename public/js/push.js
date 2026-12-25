// Phone notifications (level 2): subscribes this phone to the server's Web Push, so alerts arrive
// even when the app is closed or the phone locked. The service worker (/sw.js) shows them.
// Conditions: HTTPS (or localhost) and, on iPhone, the app added to the Home Screen (iOS 16.4+).
import { get, post, state, t } from './core.js';
import { h, icon, toast, openModal } from './ui.js';

const DISMISS_KEY = 'sika_push_prompt_off';

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isMacSafari = () => /Macintosh/.test(navigator.userAgent) && !isIOS() && /^((?!chrome|chromium|crios|android|edg|firefox).)*safari/i.test(navigator.userAgent);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const hasApi = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

let registration = null;
export async function registerWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return null;
  try { registration ||= await navigator.serviceWorker.register('/sw.js'); } catch { registration = null; }
  return registration;
}
// A tapped notification while the app is open: go to its screen.
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.goto) location.href = e.data.goto; });

async function currentSubscription() {
  const reg = registration || await navigator.serviceWorker?.getRegistration?.();
  return reg ? reg.pushManager.getSubscription() : null;
}
export const currentEndpoint = async () => (await currentSubscription().catch(() => null))?.endpoint || null;

/** 'on' | 'off' | 'denied' | 'ios-install' (iPhone: add to Home Screen first) | 'insecure' | 'unsupported' */
export async function pushStatus() {
  if (!window.isSecureContext) return 'insecure';
  if (!hasApi()) return isIOS() && !standalone() ? 'ios-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const sub = await currentSubscription().catch(() => null);
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

const toBytes = (b64u) => Uint8Array.from(atob(b64u.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/**
 * Must run from a tap, with nothing awaited before it: Safari only shows its question straight
 * after the tap. Refused at once, without a question: a private window.
 */
async function askPermission() {
  if (Notification.permission !== 'default') return;
  const asked = Date.now();
  // Old Safari answers through a callback instead of a promise.
  const answer = await new Promise((done, fail) => { Notification.requestPermission(done)?.then?.(done, fail); });
  if (answer === 'granted') return;
  throw new Error(Date.now() - asked < 400 ? REASON.silent() : REASON.denied());
}

async function enablePush() {
  const reg = await registerWorker();
  if (!reg) throw new Error(t('Ce navigateur ne permet pas les notifications.', 'This browser does not allow notifications.'));
  await navigator.serviceWorker.ready;
  const { publicKey } = await get('/api/push');
  let sub = await reg.pushManager.getSubscription();
  const key = sub?.options?.applicationServerKey;
  if (sub && key && btoa(String.fromCharCode(...new Uint8Array(key))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== publicKey) {
    await sub.unsubscribe();
    sub = null;
  }
  try {
    sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(publicKey) });
  } catch { throw new Error(REASON.silent()); }
  await post('/api/push/subscribe', { ...sub.toJSON(), lang: state.lang });
  // The welcome notification is only a check: the device is already subscribed.
  await post('/api/push/test').catch(() => {});
}

/** Can this phone show the guest's order in its notifications? (An iPhone only does it for installed apps.) */
export const canFollow = () => window.isSecureContext && hasApi() && Notification.permission !== 'denied' && !(isIOS() && !standalone());

/** The guest follows one order: `api` is the venue's public address. Runs from a tap (see askPermission). */
export async function followOrder(api, key, path) {
  await askPermission();
  const reg = await registerWorker();
  if (!reg) throw new Error(t('Ce navigateur ne permet pas les notifications.', 'This browser does not allow notifications.'));
  await navigator.serviceWorker.ready;
  const { publicKey } = await (await fetch(`${api}/push-key`)).json();
  if (!publicKey) throw new Error(t('Indisponible dans la démo.', 'Not available in the demo.'));
  let sub = await reg.pushManager.getSubscription();
  try { sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(publicKey) }); } catch { throw new Error(REASON.silent()); }
  const res = await fetch(`${api}/track/${encodeURIComponent(key)}/follow`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...sub.toJSON(), lang: state.lang, path }) });
  if (!res.ok) throw new Error(t('Impossible d’activer les notifications.', 'Could not turn the notifications on.'));
}

/** The guest puts the page away: their order shows in the notifications at once. */
export const leaveOrder = (api, key) => { navigator.sendBeacon?.(`${api}/track/${encodeURIComponent(key)}/follow`, new Blob([JSON.stringify({ leaving: true })], { type: 'application/json' })); };

export async function disablePush() {
  const sub = await currentSubscription().catch(() => null);
  if (!sub) return;
  await post('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

/** After sign-in: the phone's subscription is filed under the account now signed in. */
let synced = '';
export async function syncPush(meta) {
  const who = `${meta.company?.id}:${meta.user?.id}`;
  if (synced === who) return;
  synced = who;
  await registerWorker();
  const sub = await currentSubscription().catch(() => null);
  if (sub && Notification.permission === 'granted') post('/api/push/subscribe', { ...sub.toJSON(), lang: state.lang }).catch(() => {});
}
export function forgetSync() { synced = ''; }

/** How to install on iPhone, shown instead of the permission request when Safari cannot ask yet. */
export function iosInstallHelp(title) {
  openModal({
    title: title || t('Notifications sur iPhone', 'Notifications on iPhone'),
    body: h('div', { class: 'stack' },
      h('p', {}, title
        ? t('Sur iPhone, l’installation se fait depuis Safari :', 'On iPhone, install from Safari:')
        : t('Sur iPhone, les notifications ne marchent qu’avec l’appli installée sur l’écran d’accueil (iOS 16.4 ou plus récent) :',
          'On iPhone, notifications only work with the app on the Home Screen (iOS 16.4 or later):')),
      h('ol', { class: 'steps' },
        h('li', {}, t('Ouvrez ce site dans Safari.', 'Open this site in Safari.')),
        h('li', {}, t('Touchez le bouton Partager (le carré avec une flèche vers le haut).', 'Tap the Share button (square with an up arrow).')),
        h('li', {}, t('Choisissez « Sur l’écran d’accueil », puis « Ajouter ».', 'Choose “Add to Home Screen”, then “Add”.')),
        h('li', {}, title
          ? t('Ouvrez SIKA depuis la nouvelle icône : elle s’ouvre en plein écran, comme une vraie appli.', 'Open SIKA from the new icon: it opens full screen, like a real app.')
          : t('Ouvrez SIKA depuis la nouvelle icône, connectez-vous, puis activez les notifications dans le menu.', 'Open SIKA from the new icon, sign in, then turn notifications on in the menu.')))),
  });
}

const REASON = {
  insecure: () => t('Les notifications demandent une adresse sécurisée (https://…). Ouvrez l’appli avec son adresse en ligne ou celle du tunnel Cloudflare.',
    'Notifications need a secure address (https://…). Open the app with its online or Cloudflare tunnel address.'),
  denied: () => (isMacSafari()
    ? t('Safari bloque les notifications de ce site. Ouvrez Safari → Réglages → Sites web → Notifications, choisissez « Autoriser », puis réessayez.',
      'Safari blocks notifications from this site. Open Safari → Settings → Websites → Notifications, choose “Allow”, then try again.')
    : t('Les notifications sont bloquées pour ce site. Autorisez-les dans les réglages du navigateur (cadenas à côté de l’adresse), puis réessayez.',
      'Notifications are blocked for this site. Allow them in the browser settings (padlock next to the address), then try again.')),
  silent: () => t('Le navigateur a refusé sans poser la question. En navigation privée, les notifications ne marchent pas : ouvrez Sika Suite dans une fenêtre normale, puis réessayez.',
    'The browser refused without asking. Notifications do not work in private browsing: open Sika Suite in a normal window, then try again.'),
  unsupported: () => t('Ce navigateur ne permet pas les notifications. Essayez Chrome (Android) ou Safari (iPhone).', 'This browser does not support notifications. Try Chrome (Android) or Safari (iPhone).'),
};

/** Turns notifications on or off from a tap; explains what to do when the phone cannot. */
export async function togglePush(wantOn) {
  if (wantOn) {
    let refused = null;
    if (window.isSecureContext && hasApi()) await askPermission().catch((err) => { refused = err; });
    if (refused) { toast(refused.message, 'err'); return false; }
    const status = await pushStatus();
    if (status === 'ios-install') { iosInstallHelp(); return false; }
    if (REASON[status]) { toast(REASON[status](), 'err'); return false; }
    try {
      await enablePush();
      toast(t('Notifications activées sur cet appareil.', 'Notifications on for this device.'));
      return true;
    } catch (err) { toast(err.message, 'err'); return false; }
  }
  await disablePush();
  toast(t('Notifications désactivées sur cet appareil.', 'Notifications off for this device.'));
  return false;
}

/** The switch in the side menu. */
export function pushSwitch() {
  const input = h('input', { type: 'checkbox', disabled: true });
  const el = h('label', { class: 'check switch side-sound' }, input, icon('mobile'), h('span', {}, 'Notifications'));
  const refresh = () => pushStatus().then((s) => { input.checked = s === 'on'; input.disabled = false; });
  input.onchange = async () => {
    input.disabled = true;
    await togglePush(input.checked);
    refresh();
  };
  refresh();
  return el;
}

/** A one-time suggestion on the dashboard, until the phone is subscribed or the owner says no. */
export function pushPrompt() {
  const box = h('div', {});
  if (localStorage.getItem(DISMISS_KEY)) return box;
  pushStatus().then((s) => {
    if (s !== 'off' && s !== 'ios-install') return;
    const close = () => { localStorage.setItem(DISMISS_KEY, '1'); box.remove(); };
    box.append(h('div', { class: 'notice push-prompt' }, icon('bell'),
      h('div', { class: 'push-prompt-text' }, h('b', {}, t('Activer les notifications', 'Turn on notifications')),
        h('span', {}, t('Nouvelles commandes, réservations, plats prêts, paiements à vérifier.', 'New orders, bookings, dishes ready, payments to check.'))),
      h('div', { class: 'push-prompt-actions' },
        h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: async () => { if (await togglePush(true)) close(); } }, t('Activer', 'Turn on')),
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: close }, t('Plus tard', 'Later')))));
  });
  return box;
}
