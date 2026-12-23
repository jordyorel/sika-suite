// What only a manager may do on an order already sent: a discount, an offered item, removing an
// item, handing the order over, cancelling it. Each asks for a reason, then, on a shared screen,
// for the manager's name and code (server: src/discounts.js).
import { get, post, patch, t, fmtMoney, fmtDate, fmtTime } from './core.js';
import { h, icon, clear, openModal, toast, toastError, empty } from './ui.js';
import { onScreen, signed } from './sign.js';
import { cutLabel } from './discount.js';

const REASONS = {
  cancel: [['changed_mind', 'Le client a changé d’avis', 'Guest changed their mind'], ['mistake', 'Erreur de saisie', 'Typing mistake'], ['unavailable', 'Plus disponible', 'No longer available'],
    ['quality', 'Problème de qualité', 'Quality problem'], ['guest_left', 'Client parti', 'Guest left'], ['other', 'Autre', 'Other']],
  discount: [['gesture', 'Geste commercial', 'Goodwill'], ['regular', 'Client habitué', 'Regular guest'], ['wait', 'Attente trop longue', 'Long wait'],
    ['quality', 'Problème de qualité', 'Quality problem'], ['house_guest', 'Invité de la maison', 'Guest of the house'], ['other', 'Autre', 'Other']],
  transfer: [['end_of_shift', 'Fin de service', 'End of shift'], ['too_many_tables', 'Trop de tables', 'Too many tables'], ['mistake', 'Erreur de serveur', 'Wrong server'], ['other', 'Autre', 'Other']],
  refund: [['dish_unavailable', 'Plat indisponible', 'Dish unavailable'], ['no_rider', 'Pas de livreur', 'No rider'], ['unreachable', 'Client injoignable', 'Guest unreachable']],
};
const reasonLabel = (r) => { const x = Object.values(REASONS).flat().find(([v]) => v === r); return x ? t(x[1], x[2]) : ''; };
const liveItems = (o) => o.items.filter((i) => i.status !== 'cancelled');

/** The reasons to tap, with a few words to write for "Autre". `onChange` when the choice changes. */
function reasonPicker(type, onChange) {
  let reason = '';
  const note = h('input', { type: 'text', maxlength: 200, placeholder: t('Précisez le motif', 'Give the reason'), 'aria-label': t('Précisez le motif', 'Give the reason'), oninput: onChange, hidden: true });
  const chips = REASONS[type].map(([v, fr, en]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', onclick: (e) => {
    reason = v;
    chips.forEach((c) => { const on = c === e.currentTarget; c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on)); });
    note.hidden = v !== 'other';
    if (v === 'other') note.focus();
    onChange();
  } }, t(fr, en)));
  return {
    el: h('div', { class: 'ma-part' }, h('b', {}, t('Motif', 'Reason')), h('div', { class: 'ma-chips' }, ...chips), note),
    ok: () => !!reason && (reason !== 'other' || note.value.trim().length >= 3),
    value: () => ({ reason, ...(reason === 'other' ? { note: note.value.trim() } : {}) }),
  };
}

/** A window asking for a reason (and what `extra` holds), then the code; `send(body)` does it. */
function reasonDialog(ctx, { title, type, extra, ready = () => true, okLabel, danger, send, done }) {
  const go = h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'} btn-block btn-lg`, type: 'button', disabled: true }, okLabel);
  const check = () => { go.disabled = !(why.ok() && ready()); };
  const why = reasonPicker(type, check);
  const m = openModal({ title, body: h('div', { class: 'manager-action' }, extra?.(check) || null, why.el, go) });
  go.addEventListener('click', async () => {
    go.disabled = true;
    try {
      const res = await signed(ctx.mod.id, 'manager', (sign) => send({ ...why.value(), sign }));
      if (!res) { check(); return; }
      m.close();
      done(res);
    } catch (err) { toastError(err); check(); }
  });
  return m;
}

const orderUrl = (ctx, order) => `/api/m/${ctx.mod.id}/orders/${order.id}`;

/** Removes an item already sent. */
export function removeItem(ctx, order, item, onDone) {
  reasonDialog(ctx, {
    title: t(`Retirer ${item.qty} × ${item.name}`, `Remove ${item.qty} × ${item.name}`), type: 'cancel', danger: true, okLabel: t('Retirer', 'Remove'),
    send: (b) => patch(`${orderUrl(ctx, order)}/items/${item.id}`, { status: 'cancelled', ...b }),
    done: (o) => { toast(t(`${item.name} retiré`, `${item.name} removed`)); onDone?.(o); },
  });
}

/** Cancels the whole order: the stock comes back. */
export function cancelWhole(ctx, order, onDone) {
  reasonDialog(ctx, {
    title: t(`Annuler ${order.number}`, `Cancel ${order.number}`), type: 'cancel', danger: true, okLabel: t('Annuler la commande', 'Cancel the order'),
    extra: () => h('p', { class: 'muted small' }, t(`${fmtMoney(order.total)} ne seront pas encaissés. Les articles reviennent en stock.`, `${fmtMoney(order.total)} will not be collected. The items go back to stock.`)),
    send: (b) => post(`${orderUrl(ctx, order)}/cancel`, b),
    done: (o) => { toast(t('Commande annulée', 'Order cancelled')); onDone?.(o); },
  });
}

/** Gives the order to another server. */
async function handOver(ctx, order, onDone) {
  let people;
  try { people = (await get(`/api/m/${ctx.mod.id}/signers?for=order`)).filter((p) => p.id !== order.staffId); } catch (err) { toastError(err); return; }
  let to = null;
  reasonDialog(ctx, {
    title: t('Donner à un autre serveur', 'Give to another server'), type: 'transfer', okLabel: t('Donner la commande', 'Hand the order over'),
    extra: (check) => {
      const chips = people.map((p) => h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', onclick: (e) => {
        to = p;
        chips.forEach((c) => { const on = c === e.currentTarget; c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on)); });
        check();
      } }, p.name));
      return h('div', { class: 'ma-part' }, h('b', {}, order.staffName ? t(`De ${order.staffName} à`, `From ${order.staffName} to`) : t('À qui ?', 'To whom?')),
        people.length ? h('div', { class: 'ma-chips' }, ...chips) : h('p', { class: 'muted' }, t('Personne d’autre dans l’équipe n’a de code.', 'Nobody else on the team has a code.')));
    },
    ready: () => !!to,
    send: (b) => post(`${orderUrl(ctx, order)}/staff`, { staffId: to.id, ...b }),
    done: (o) => { toast(t(`Commande donnée à ${o.staffName}`, `Order given to ${o.staffName}`)); onDone?.(o); },
  });
}

/** A discount (percentage or amount) or an offered item, on one line or the whole order. */
function discountDialog(ctx, order, onDone) {
  const live = liveItems(order);
  let target = null; // an item, or `order` for all of it
  let kind = 'offer';
  let qty = 1;
  let value = '';
  let m = null;
  const itemsNet = live.reduce((s, i) => s + i.qty * i.unitPrice - (i.off || 0), 0);
  const base = () => (target === order ? itemsNet : target.qty * target.unitPrice);
  const cut = () => {
    if (!target) return 0;
    const raw = kind === 'offer' ? (target === order ? base() : qty * target.unitPrice) : kind === 'percent' ? (base() * Number(value)) / 100 : Number(value);
    return Math.min(base(), Number.isInteger(base()) && kind === 'percent' ? Math.round(raw) : raw) || 0;
  };
  const extra = (check) => {
    const rows = h('div', { class: 'ma-rows' });
    const how = h('div', { class: 'ma-part' });
    const result = h('div', { class: 'ma-result', 'aria-live': 'polite' });
    const update = () => {
      const c = cut();
      clear(result).append(target && c > 0 ? h('span', {}, `${fmtMoney(base())} → `, h('b', {}, fmtMoney(base() - c))) : null, target && c > 0 ? h('span', { class: 'ma-minus' }, `− ${fmtMoney(c)}`) : null);
      check();
    };
    const drawRows = () => clear(rows).append(...[...live, order].map((x) => h('button', {
      class: `ma-row${x === target ? ' on' : ''}`, type: 'button', 'aria-pressed': String(x === target),
      onclick: () => { target = x; qty = x === order ? 1 : x.qty; drawRows(); drawHow(); },
    },
      h('span', {}, h('b', {}, x === order ? t('Toute la commande', 'The whole order') : `${x.qty} × ${x.name}`),
        x.discount ? h('small', {}, `${cutLabel(x.discount, x.qty)} · ${reasonLabel(x.discount.reason)}`) : null),
      h('span', {}, fmtMoney(x === order ? itemsNet : x.qty * x.unitPrice)))));
    const drawHow = () => {
      how.hidden = !target;
      if (!target) return;
      const kinds = [['offer', t('Offrir', 'Offer')], ['percent', '%'], ['amount', t('Montant', 'Amount')]];
      const input = h('input', { type: 'number', inputmode: kind === 'percent' ? 'numeric' : 'decimal', min: 1, max: kind === 'percent' ? 100 : null, value,
        placeholder: kind === 'percent' ? t('Pourcentage', 'Percentage') : t('Montant à enlever', 'Amount to take off'), 'aria-label': kind === 'percent' ? t('Pourcentage', 'Percentage') : t('Montant à enlever', 'Amount to take off'),
        oninput: (e) => { value = e.target.value; update(); } });
      clear(how).append(
        h('div', { class: 'segmented ma-kinds' }, ...kinds.map(([k, label]) => h('button', { class: `seg${k === kind ? ' on' : ''}`, type: 'button', 'aria-pressed': String(k === kind), onclick: () => { kind = k; value = ''; drawHow(); } }, label))),
        kind === 'offer' && target !== order && target.qty > 1 ? h('div', { class: 'ma-qty' }, h('span', {}, t('Combien ?', 'How many?')),
          h('button', { class: 'btn', type: 'button', 'aria-label': t('Diminuer', 'Decrease'), disabled: qty <= 1, onclick: () => { qty -= 1; drawHow(); } }, '−'),
          h('b', {}, `${qty} / ${target.qty}`),
          h('button', { class: 'btn', type: 'button', 'aria-label': t('Augmenter', 'Increase'), disabled: qty >= target.qty, onclick: () => { qty += 1; drawHow(); } }, '+')) : null,
        kind === 'percent' ? h('div', { class: 'ma-chips' }, ...[5, 10, 15, 20, 50].map((p) => h('button', { class: `chip${Number(value) === p ? ' on' : ''}`, type: 'button', onclick: () => { value = p; drawHow(); } }, `${p} %`))) : null,
        kind !== 'offer' ? input : null,
        result,
        target.discount ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: takeOff }, icon('close'), t('Enlever la remise actuelle', 'Take the current discount off')) : null);
      update();
    };
    const takeOff = async () => {
      try {
        const o = await signed(ctx.mod.id, 'manager', (sign) => post(`${orderUrl(ctx, order)}/discount`, { ...(target === order ? {} : { itemId: target.id }), kind: 'none', sign }));
        if (!o) return;
        m.close();
        toast(t('Remise enlevée', 'Discount taken off'));
        onDone?.(o);
      } catch (err) { toastError(err); }
    };
    drawRows();
    drawHow();
    return h('div', { class: 'ma-part' }, h('b', {}, t('Sur quoi ?', 'On what?')), rows, how);
  };
  m = reasonDialog(ctx, {
    title: t('Remise ou offert', 'Discount or free'), type: 'discount', okLabel: t('Appliquer', 'Apply'), extra,
    ready: () => !!target && cut() > 0 && !(kind === 'percent' && Number(value) > 100),
    send: (b) => post(`${orderUrl(ctx, order)}/discount`, {
      ...(target === order ? {} : { itemId: target.id }),
      // Offering the whole order is taking everything off it.
      ...(kind === 'offer' ? (target === order ? { kind: 'percent', value: 100 } : { kind, qty }) : { kind, value: Number(value) }), ...b,
    }),
    done: (o) => { toast(t(`Nouveau total : ${fmtMoney(o.total)}`, `New total: ${fmtMoney(o.total)}`)); onDone?.(o); },
  });
}

/** Everything a manager can do on this order, one button per action. `onDone(order)` after each. */
export function managerActions(ctx, order, onDone) {
  const removable = liveItems(order).filter((i) => i.status !== 'served');
  const step = (fn) => () => { m.close(); fn(); };
  const line = (ic, label, hint, run) => h('button', { class: 'ma-action', type: 'button', onclick: step(run) }, icon(ic), h('span', {}, h('b', {}, label), hint ? h('small', {}, hint) : null), icon('next', 'ma-go'));
  const pickItem = () => {
    const p = openModal({ title: t('Quel article retirer ?', 'Which item to remove?'), body: h('div', { class: 'ma-rows' }, ...removable.map((i) => h('button', { class: 'ma-row', type: 'button', onclick: () => { p.close(); removeItem(ctx, order, i, onDone); } },
      h('b', {}, `${i.qty} × ${i.name}`), h('span', {}, fmtMoney(i.qty * i.unitPrice))))) });
  };
  const m = openModal({
    title: t('Actions du gérant', 'Manager actions'),
    body: h('div', { class: 'manager-action' },
      onScreen() ? h('p', { class: 'muted small' }, t('Le code du gérant est demandé à la fin.', 'The manager’s code is asked at the end.')) : null,
      line('tag', t('Remise ou offert', 'Discount or free'), t('Sur un article ou toute la commande', 'On one item or the whole order'), () => discountDialog(ctx, order, onDone)),
      removable.length ? line('close', t('Retirer un article', 'Remove an item'), null, pickItem) : null,
      line('users', t('Donner à un autre serveur', 'Give to another server'), order.staffName ? t(`Aujourd’hui : ${order.staffName}`, `Now: ${order.staffName}`) : null, () => handOver(ctx, order, onDone)),
      order.paidAmount ? null : line('trash', t('Annuler la commande', 'Cancel the order'), null, () => cancelWhole(ctx, order, onDone))),
  });
}

/* ---------- The history of these actions (till page, reports) ---------- */
const ACTIONS = {
  'order.cancelled': ['Commande annulée', 'Order cancelled'], 'order.item_cancelled': ['Article retiré', 'Item removed'], 'order.refunded': ['Remboursement', 'Refund'],
  'order.discount': ['Remise', 'Discount'], 'order.offered': ['Offert', 'Free'], 'order.discount_removed': ['Remise enlevée', 'Discount taken off'], 'order.handed_over': ['Commande donnée', 'Order handed over'],
};
const PLACES = { takeaway: ['À emporter', 'Takeaway'], delivery: ['Livraison', 'Delivery'], dine_in: ['Sur place', 'On site'] };
/** The list of what managers signed for: what, how much, why, for which server, by whom. */
export function sensitiveList(rows, { days = false } = {}) {
  if (!rows.length) return empty(t('Aucune annulation, remise ni offert.', 'No cancellation, discount or free item.'), 'check');
  return h('div', { class: 'ma-log' }, ...rows.map((a) => h('div', { class: 'ma-log-row' },
    h('div', { class: 'ma-log-head' }, h('b', {}, t(...(ACTIONS[a.action] || [a.action, a.action])), a.what && a.action !== 'order.refunded' ? ` ${a.what}` : ''),
      a.action === 'order.handed_over' ? null : h('b', {}, `${a.action === 'order.discount_removed' ? '+' : '−'} ${fmtMoney(a.amount)}`)),
    h('span', {}, [a.item, a.to ? `${a.from || '—'} → ${a.to}` : null, PLACES[a.place] ? t(...PLACES[a.place]) : a.place, a.number].filter(Boolean).join(' · ')),
    a.reason ? h('span', {}, `${t('Motif', 'Reason')} : ${a.note || reasonLabel(a.reason)}`) : null,
    h('small', {}, [days ? fmtDate(a.at) : null, fmtTime(a.at), a.server && !a.to ? t(`serveur ${a.server}`, `server ${a.server}`) : null, t(`validé par ${a.by}`, `approved by ${a.by}`)].filter(Boolean).join(' · ')))));
}
