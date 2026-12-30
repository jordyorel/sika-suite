// What waits for the waiters, always in sight on their shared screen (server: GET …/service): the
// guests' orders at a table without a server, then what is ready to bring, the oldest first.
import { get, post, state, t } from '../core.js';
import { h, icon, clear, toast, toastError } from '../ui.js';
import { signed } from '../sign.js';

/** "3 min", counted with the server's clock: a POS is often a few minutes off. */
const waited = (since, now) => {
  const min = Math.max(0, Math.floor((now - Date.parse(since)) / 60e3));
  return min < 1 ? t('à l’instant', 'just now') : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
};
const SLOW_MIN = 5; // ready for longer than this: it is getting cold

/** Someone takes this guest's order: their name and code. */
export async function takeOrder(modId, x) {
  try {
    const o = await signed(modId, 'order', (sign) => post(`/api/m/${modId}/orders/${x.orderId}/take`, { sign }), { title: t(`Qui prend ${x.place} ?`, `Who takes ${x.place}?`) });
    if (o) toast(t(`${x.place} : ${o.staffName} s’en occupe`, `${x.place}: ${o.staffName} is on it`));
    return !!o;
  } catch (err) { toastError(err); return true; }
}

/** The two lists. `onChange`: the tables beside them have to be read again. */
export function serviceBoard(modId, { onChange } = {}) {
  const el = h('aside', { class: 'service hidden', 'aria-label': t('À servir', 'To serve') });
  const gone = new Set(); // served here a moment ago: does not come back with an answer already on its way
  let drawn = '';

  const who = (x) => h('small', { class: `sv-who${x.nobody ? ' nobody' : ''}` }, x.server ? [icon('users'), x.server] : x.nobody ? t('Sans serveur', 'No waiter') : null);
  const head = (x, now, slow) => h('div', { class: 'sv-head' }, h('b', {}, x.place), who(x), h('span', { class: `sv-time${slow ? ' slow' : ''}` }, icon('clock'), waited(x.since, now)));

  function take(x, now) {
    return h('article', { class: 'sv-row sv-take' }, head(x, now, false),
      h('p', {}, [x.name, t(`${x.count} article${x.count > 1 ? 's' : ''}`, `${x.count} item${x.count > 1 ? 's' : ''}`)].filter(Boolean).join(' · ')),
      h('button', { class: 'btn', type: 'button', onclick: async () => { if (await takeOrder(modId, x)) { await refresh(); } } }, t('Je la prends', 'I’ll take it')));
  }
  function ready(x, now) {
    const btn = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
      btn.disabled = true;
      try {
        await post(`/api/m/${modId}/orders/${x.orderId}/serve`, { items: x.items.map((i) => i.id) });
        for (const i of x.items) gone.add(i.id);
        toast(t(`${x.place} : servi`, `${x.place}: served`));
        await refresh();
      } catch (err) { btn.disabled = false; toastError(err); }
    } }, icon('check'), x.type === 'takeaway' || x.type === 'counter' ? t('Remis', 'Handed over') : t('Servi', 'Served'));
    return h('article', { class: 'sv-row' }, head(x, now, now - Date.parse(x.since) >= SLOW_MIN * 60e3),
      h('ul', {}, ...x.items.map((i) => h('li', {}, h('b', {}, `${i.qty} ×`), h('span', {}, i.name, i.note ? h('small', {}, i.note) : null)))), btn);
  }

  async function refresh() {
    let data;
    try { data = await get(`/api/m/${modId}/service?lang=${state.lang}`); } catch { return; } // no network: what is shown stays
    const now = Date.parse(data.now);
    const list = data.ready.map((x) => ({ ...x, items: x.items.filter((i) => !gone.has(i.id)) })).filter((x) => x.items.length);
    // Redrawn only when something or the minute changed: a button is not replaced under the finger.
    const sig = JSON.stringify([list.map((x) => [x, waited(x.since, now)]), data.toTake.map((x) => [x, waited(x.since, now)])]);
    if (sig === drawn) return;
    if (drawn) onChange?.(); // the tables beside show the same thing at the same time
    drawn = sig;
    el.classList.remove('hidden');
    el.classList.toggle('idle', !list.length && !data.toTake.length);
    clear(el).append(
      data.toTake.length ? h('section', { class: 'sv-block' }, h('h3', {}, t('Sans serveur', 'No waiter'), h('span', { class: 'sv-count warn' }, String(data.toTake.length))), ...data.toTake.map((x) => take(x, now))) : null,
      h('section', { class: 'sv-block' }, h('h3', {}, t('Prêtes à servir', 'Ready to serve'), h('span', { class: `sv-count${list.length ? ' on' : ''}` }, String(list.length))),
        ...(list.length ? list.map((x) => ready(x, now)) : [h('p', { class: 'sv-empty' }, t('Rien n’attend pour le moment.', 'Nothing is waiting right now.'))])));
  }
  return { el, refresh };
}
