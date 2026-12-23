// Signing on a shared screen: the person taps their name, then types their 4-digit code
// (server: src/screens.js). With an account of one's own there is nothing to ask.
import { get, state, t } from './core.js';
import { h, icon, clear, openModal } from './ui.js';

const PIN_ERRORS = ['pin_wrong', 'pin_blocked', 'pin_refused', 'sign_required'];
const TITLES = {
  order: () => t('Qui envoie la commande ?', 'Who is sending the order?'),
  cash: () => t('Qui encaisse ?', 'Who is taking the payment?'),
  manager: () => t('Code du gérant', 'Manager code'),
};

/** Is this device a shared screen? */
export const onScreen = () => state.meta?.screen || null;

/**
 * Runs `run(sign)` once someone signed, `sign` being { staffId, pin } to send with the request
 * (undefined with an account). A wrong code keeps the window open; any other error is thrown.
 * `always`: asks for the code with an account too (setting up a screen).
 * Returns what `run` returned, or null when the window was closed without signing.
 */
export async function signed(modId, purpose, run, { preselect = null, title, always = false } = {}) {
  if (!always && !onScreen()) return run(undefined);
  const people = await get(`/api/m/${modId}/signers?for=${purpose}`);
  return new Promise((resolve, reject) => {
    let who = people.find((p) => p.id === preselect) || (people.length === 1 ? people[0] : null);
    let pin = '';
    let busy = false;
    let settled = false;
    const body = h('div', { class: 'sign' });
    const finish = (fn, value) => { if (settled) return; settled = true; document.removeEventListener('keydown', onKey); modal.close(); fn(value); };
    const modal = openModal({
      title: title || TITLES[purpose](), body, dialog: true,
      onClose: () => { document.removeEventListener('keydown', onKey); if (!settled && !busy) { settled = true; resolve(null); } },
    });
    modal.el.classList.add('sign-modal');

    function pickName() {
      who = null;
      pin = '';
      clear(body).append(people.length
        ? h('div', { class: 'sign-names' }, ...people.map((p) => h('button', { class: 'sign-name', type: 'button', onclick: () => { who = p; askPin(); } },
          h('span', { class: 'avatar' }, p.name.slice(0, 1).toUpperCase()), h('b', {}, p.name),
          p.blockedUntil ? h('small', {}, icon('lock'), t('Code bloqué', 'Code blocked')) : null)))
        : h('p', { class: 'muted' }, purpose === 'manager'
          ? t('Aucun gérant n’a de code. Le propriétaire le crée dans « Équipe & codes PIN ».', 'No manager has a code. The owner creates it in “Team & PIN codes”.')
          : t('Personne n’a encore de code. Le gérant ajoute l’équipe dans « Équipe & codes PIN ».', 'Nobody has a code yet. The manager adds the team in “Team & PIN codes”.')));
    }

    const dots = h('div', { class: 'sign-dots', role: 'status' });
    const message = h('p', { class: 'sign-msg', role: 'alert' });
    const drawDots = () => {
      dots.setAttribute('aria-label', t(`${pin.length} chiffres sur 4`, `${pin.length} digits out of 4`));
      clear(dots).append(...[0, 1, 2, 3].map((i) => h('i', { class: i < pin.length ? 'on' : '' })));
    };
    function askPin(error = '') {
      pin = '';
      message.textContent = error;
      drawDots();
      const key = (d) => h('button', { type: 'button', onclick: () => press(d) }, d);
      clear(body).append(
        h('div', { class: 'sign-who' }, h('span', { class: 'avatar' }, who.name.slice(0, 1).toUpperCase()), h('b', {}, who.name),
          people.length > 1 ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { if (!busy) pickName(); } }, t('Ce n’est pas moi', 'Not me')) : null),
        dots, message,
        h('div', { class: 'sign-pad' }, ...'123456789'.split('').map(key), h('span', {}), key('0'),
          h('button', { type: 'button', class: 'erase', 'aria-label': t('Effacer', 'Erase'), onclick: () => press('back') }, icon('erase'))));
    }
    async function press(d) {
      if (busy || !who) return;
      if (d === 'back') { pin = pin.slice(0, -1); drawDots(); return; }
      if (pin.length >= 4) return;
      message.textContent = '';
      pin += d;
      drawDots();
      if (pin.length < 4) return;
      busy = true;
      body.classList.add('busy');
      try {
        const res = await run({ staffId: who.id, pin });
        finish(resolve, res);
      } catch (err) {
        if (!PIN_ERRORS.includes(err.code)) { finish(reject, err); return; }
        if (settled || !modal.el.isConnected) { finish(resolve, null); return; }
        dots.classList.remove('shake');
        askPin(err.message);
        requestAnimationFrame(() => dots.classList.add('shake'));
      } finally { busy = false; body.classList.remove('busy'); }
    }
    function onKey(e) {
      if (/^\d$/.test(e.key)) { e.preventDefault(); press(e.key); }
      if (e.key === 'Backspace') press('back');
    }
    document.addEventListener('keydown', onKey);
    if (who) askPin(); else pickName();
  });
}
