// "Install the app" button. Android and computers (Chrome, Edge, Samsung Internet) offer the
// install window themselves once the browser has said it is possible (beforeinstallprompt);
// on iPhone Apple gives no such window, so the button shows the Share > Home Screen steps.
import { t } from './core.js';
import { h, icon, toast, openModal } from './ui.js';
import { iosInstallHelp } from './push.js';

let deferred = null;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; });
window.addEventListener('appinstalled', () => {
  deferred = null;
  document.querySelectorAll('.install-btn').forEach((b) => b.remove());
  toast(t('SIKA est installée : retrouvez-la sur votre écran d’accueil.', 'SIKA is installed: find it on your home screen.'));
});

export async function installApp() {
  if (deferred) {
    try {
      await deferred.prompt();
      const choice = await deferred.userChoice.catch(() => null);
      if (choice?.outcome === 'accepted') deferred = null;
      return;
    } catch { /* the browser refused to open its window: show the steps instead */ }
  }
  if (isIOS()) return iosInstallHelp(t('Installer SIKA sur l’iPhone', 'Install SIKA on iPhone'));
  openModal({
    title: t('Installer SIKA', 'Install SIKA'),
    body: h('div', { class: 'stack' },
      !window.isSecureContext ? h('div', { class: 'notice' }, t('L’installation demande une adresse sécurisée (https://…). Ouvrez SIKA avec son adresse en ligne.', 'Installing needs a secure address (https://…). Open SIKA with its online address.')) : null,
      h('ol', { class: 'steps' },
        h('li', {}, t('Ouvrez le menu du navigateur (⋮ en haut à droite dans Chrome).', 'Open the browser menu (⋮ top right in Chrome).')),
        h('li', {}, t('Choisissez « Installer l’application » ou « Ajouter à l’écran d’accueil ».', 'Choose “Install app” or “Add to Home screen”.')),
        h('li', {}, t('Ouvrez ensuite SIKA depuis sa nouvelle icône : elle s’ouvre en plein écran, comme une vraie appli.', 'Then open SIKA from its new icon: it opens full screen, like a real app.')))),
  });
}

/** The menu button; absent once SIKA runs as an installed app. */
export function installButton() {
  if (isInstalled()) return null;
  return h('button', { class: 'btn btn-soft btn-block install-btn', type: 'button', onclick: installApp }, icon('mobile'), t('Installer l’appli', 'Install the app'));
}
