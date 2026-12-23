// Pieces shared by the management screens: the save button that is never out of reach, and the
// phone that shows a real guest page.
import { t } from '../core.js';
import { h, icon } from '../ui.js';

/**
 * "Enregistrer" lives in the page's header (`button`). Once something has changed and that button
 * is scrolled out of view, the same choice sticks to the bottom of the screen.
 *   set(dirty)   something is waiting to be saved, or not      busy(on)   while it is being saved
 */
export function saveBar({ button, onSave, onUndo }) {
  const again = h('button', { class: 'btn btn-primary', type: 'button', onclick: onSave }, t('Enregistrer', 'Save'));
  const el = h('div', { class: 'mg-savebar', hidden: true, role: 'status' }, h('b', {}, t('Modifications non enregistrées', 'Unsaved changes')),
    h('div', {}, onUndo ? h('button', { class: 'btn', type: 'button', onclick: onUndo }, t('Annuler', 'Discard')) : null, again));
  let dirty = false;
  let busy = false;
  let away = false;
  const draw = () => { button.disabled = busy || !dirty; again.disabled = busy; el.hidden = !dirty || !away; };
  new IntersectionObserver(([e]) => { away = !e.isIntersecting; draw(); }, { rootMargin: '-60px 0px 0px' }).observe(button);
  draw();
  return { el, set(v) { dirty = v; draw(); }, busy(v) { busy = v; draw(); } };
}

/**
 * A phone showing one of the venue's public pages. Laid out as on a real phone, then
 * scaled down (CSS .ap-phone.real). Moving it in the page loads it again.
 */
export function phoneFrame(src, title) {
  const frame = h('iframe', { class: 'ap-phone-screen', title, src });
  return { frame, el: h('div', { class: 'ap-phone real' }, h('div', { class: 'ap-phone-notch' }), frame) };
}
export const phoneEmpty = (iconName, ...body) => h('div', { class: 'ap-phone' }, h('div', { class: 'ap-phone-notch' }), h('div', { class: 'ap-phone-empty' }, icon(iconName), ...body));
