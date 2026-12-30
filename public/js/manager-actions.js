// What only a manager may do on an order already sent: a discount, an offered item, removing an
// item, handing the order over, cancelling it. Each asks for a reason, then, on a shared screen,
// for the manager's name and code (server: src/discounts.js).
import { get, post, patch, t, placeOf, atCounter, fmtMoney, fmtDate, fmtTime } from './core.js';
import { h, icon, clear, openModal, toast, toastError, empty, tile } from './ui.js';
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
const PLACES = { takeaway: ['À emporter', 'Takeaway'], delivery: ['Livraison', 'Delivery'], dine_in: ['Sur place', 'On site'] };
const placeName = (o) => o.tableName || (atCounter(o) ? placeOf(o) : '') || (PLACES[o.type] ? t(...PLACES[o.type]) : '');
const liveItems = (o) => o.items.filter((i) => i.status !== 'cancelled');

/** The reasons to tap, with a few words to write for "Autre". `onChange` when the choice changes. */
function reasonPicker(type, onChange) {
  let reason = '';
  const note = h('input', { type: 'text', maxlength: 200, placeholder: t('Précisez le motif', 'Give the reason'), 'aria-label': t('Précisez le motif', 'Give the reason'), oninput: onChange, hidden: true });
  const chips = REASONS[type].map(([v, fr, en]) => h('button', { type: 'button', 'aria-pressed': 'false', onclick: (e) => {
    reason = v;
    chips.forEach((c) => { const on = c === e.currentTarget; c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on)); });
    note.hidden = v !== 'other';
    if (v === 'other') note.focus();
    onChange();
  } }, t(fr, en)));
  return {
    el: h('div', { class: 'ma-part' }, h('b', {}, t('Motif', 'Reason')), h('div', { class: 'ma-why' }, ...chips), note),
    ok: () => !!reason && (reason !== 'other' || note.value.trim().length >= 3),
    value: () => ({ reason, ...(reason === 'other' ? { note: note.value.trim() } : {}) }),
  };
}

/** What the action does to the bill, at the top of its window: a label, the amount, what was there before. */
function billBox(order) {
  const box = h('div', { class: 'ma-bill', 'aria-live': 'polite' });
  const show = (label, amount, before = null) => clear(box).append(
    h('div', {}, h('small', {}, label), h('b', {}, fmtMoney(amount))),
    h('div', { class: 'ma-bill-side' }, before !== null && before !== amount ? [h('s', {}, fmtMoney(before)), h('span', {}, `− ${fmtMoney(before - amount)}`)] : [h('small', {}, placeName(order)), h('small', {}, order.number)]));
  return { box, show };
}

/** A window asking for a reason (and what `extra` holds), then the code; `send(body)` does it. */
function reasonDialog(ctx, { title, iconName, type, extra, ready = () => true, okLabel, danger, send, done }) {
  const go = h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'} btn-lg`, type: 'button', disabled: true }, okLabel);
  const check = () => { go.disabled = !(why.ok() && ready()); };
  const why = reasonPicker(type, check);
  const m = openModal({ title, iconName, body: h('div', { class: 'manager-action' }, extra?.(check) || null, why.el), actions: [go] });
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
    title: t(`Retirer ${item.qty} × ${item.name}`, `Remove ${item.qty} × ${item.name}`), iconName: 'minus', type: 'cancel', danger: true, okLabel: t('Retirer', 'Remove'),
    send: (b) => patch(`${orderUrl(ctx, order)}/items/${item.id}`, { status: 'cancelled', ...b }),
    done: (o) => { toast(t(`${item.name} retiré`, `${item.name} removed`)); onDone?.(o); },
  });
}

/** Cancels the whole order: the stock comes back. */
export function cancelWhole(ctx, order, onDone) {
  reasonDialog(ctx, {
    title: t(`Annuler ${order.number}`, `Cancel ${order.number}`), type: 'cancel', danger: true, okLabel: t('Annuler la commande', 'Cancel the order'),
    iconName: 'trash',
    extra: () => { const b = billBox(order); b.show(t('Ne sera pas encaissé', 'Will not be collected'), order.total); b.box.classList.add('off'); return b.box; },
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
    title: t('Donner à un autre serveur', 'Give to another server'), iconName: 'users', type: 'transfer', okLabel: t('Donner la commande', 'Hand the order over'),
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

/** Same sums as the server (src/discounts.js): what an order would come to with the discount `d` on `target`. */
function totalWith(order, target, d) {
  const cutOf = (x, gross, unit) => {
    if (!x) return 0;
    const raw = x.kind === 'offer' ? x.qty * unit : x.kind === 'percent' ? (gross * x.value) / 100 : x.value;
    return Math.min(gross, Number.isInteger(gross) && x.kind === 'percent' ? Math.round(raw) : raw);
  };
  const net = (changed) => {
    const items = liveItems(order).reduce((s, i) => { const g = i.qty * i.unitPrice; return s + g - cutOf(changed && i === target ? d : i.discount, g, i.unitPrice); }, 0);
    return items - cutOf(changed && target === order ? d : order.discount, items);
  };
  const fee = order.delivery?.fee || 0;
  const now = net(false);
  const total = now ? ((order.total - fee) * net(true)) / now : net(true); // the tax follows
  return (Number.isInteger(order.total) ? Math.round(total) : Math.round(total * 100) / 100) + fee;
}

/** A discount (percentage or amount), or something offered, on one line or the whole order. */
function discountDialog(ctx, order, onDone, offering) {
  const live = liveItems(order);
  let target = offering ? null : order; // an item, or `order` for all of it
  let kind = 'percent';
  let qty = 1;
  let value = '';
  let m = null;
  const bill = billBox(order);
  // Offering the whole order is taking everything off it.
  const chosen = () => (!target ? null : offering ? (target === order ? { kind: 'percent', value: 100 } : { kind: 'offer', qty }) : Number(value) > 0 ? { kind, value: Number(value) } : null);
  const extra = (check) => {
    const rows = h('div', { class: 'ma-rows' });
    const how = h('div', { class: 'ma-part' });
    const update = () => {
      const d = chosen();
      bill.show(d ? t('Nouveau total', 'New total') : t('Total', 'Total'), d ? totalWith(order, target, d) : order.total, d ? order.total : null);
      check();
    };
    const drawRows = () => clear(rows).append(...[order, ...live].map((x) => {
      const on = x === target;
      const row = h('button', { class: `ma-row${on ? ' on' : ''}`, type: 'button', 'aria-pressed': String(on), onclick: () => { target = x; qty = x === order ? 1 : x.qty; drawRows(); update(); } },
        h('i', { 'aria-hidden': 'true' }),
        h('span', {}, h('b', {}, x === order ? t('Toute la commande', 'The whole order') : `${x.qty} × ${x.name}`),
          x.discount ? h('small', {}, `${cutLabel(x.discount, x.qty)}${x.discount.reason ? ` · ${reasonLabel(x.discount.reason)}` : ''}`) : null),
        x === order ? null : h('span', {}, fmtMoney(x.qty * x.unitPrice)));
      const more = !on ? [] : [
        offering && x !== order && x.qty > 1 ? h('div', { class: 'ma-qty' }, h('span', {}, t('Combien ?', 'How many?')),
          h('button', { type: 'button', 'aria-label': t('Diminuer', 'Decrease'), disabled: qty <= 1, onclick: () => { qty -= 1; drawRows(); update(); } }, icon('minus')),
          h('b', {}, `${qty} / ${x.qty}`),
          h('button', { type: 'button', 'aria-label': t('Augmenter', 'Increase'), disabled: qty >= x.qty, onclick: () => { qty += 1; drawRows(); update(); } }, icon('plus'))) : null,
        x.discount ? h('button', { class: 'ma-undo', type: 'button', onclick: takeOff }, t('Enlever la remise actuelle', 'Take the current discount off')) : null].filter(Boolean);
      return h('div', { class: 'ma-line' }, row, ...more);
    }));
    const drawHow = () => {
      if (offering) return;
      const field = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: kind === 'percent' ? 100 : null, value,
        placeholder: kind === 'percent' ? t('Autre', 'Other') : t('Montant à enlever', 'Amount to take off'), 'aria-label': kind === 'percent' ? t('Autre pourcentage', 'Other percentage') : t('Montant à enlever', 'Amount to take off'),
        oninput: (e) => { value = e.target.value; pct.querySelectorAll('button').forEach((b) => b.classList.remove('on')); update(); } });
      const pct = h('div', { class: 'ma-pct' }, ...(kind === 'percent' ? [5, 10, 15, 20, 50].map((p) => h('button', { class: Number(value) === p ? 'on' : '', type: 'button', onclick: () => { value = p; drawHow(); } }, `${p} %`)) : []),
        h('span', { class: 'with-unit' }, field, h('i', {}, kind === 'percent' ? '%' : fmtMoney(0).replace(/[\d\s.,]/g, ''))));
      if (kind === 'percent' && [5, 10, 15, 20, 50].includes(Number(value))) field.value = '';
      clear(how).append(h('div', { class: 'segmented ma-kinds' }, ...[['percent', t('Pourcentage', 'Percentage')], ['amount', t('Montant', 'Amount')]].map(([k, label]) => h('button', { class: `seg${k === kind ? ' on' : ''}`, type: 'button', 'aria-pressed': String(k === kind), onclick: () => { kind = k; value = ''; drawHow(); } }, label))), pct);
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
    if (offering) update();
    return [bill.box, offering ? null : how, h('div', { class: 'ma-part' }, h('b', {}, offering ? t('Quoi offrir ?', 'What to offer?') : t('Sur quoi ?', 'On what?')), rows)];
  };
  m = reasonDialog(ctx, {
    title: offering ? t('Offrir', 'Offer') : t('Remise', 'Discount'), iconName: offering ? 'gift' : 'percent', type: 'discount', okLabel: offering ? t('Offrir', 'Offer') : t('Appliquer la remise', 'Apply the discount'), extra,
    ready: () => { const d = chosen(); return !!d && !(d.kind === 'percent' && d.value > 100); },
    send: (b) => post(`${orderUrl(ctx, order)}/discount`, { ...(target === order ? {} : { itemId: target.id }), ...chosen(), ...b }),
    done: (o) => { toast(t(`Nouveau total : ${fmtMoney(o.total)}`, `New total: ${fmtMoney(o.total)}`)); onDone?.(o); },
  });
}

/** Everything a manager can do on this order, one tile per action. `onDone(order)` after each. */
export function managerActions(ctx, order, onDone) {
  const removable = liveItems(order).filter((i) => i.status !== 'served');
  const served = liveItems(order).some((i) => i.status === 'served');
  const step = (fn) => () => { m.close(); fn(); };
  const action = (ic, label, run) => h('button', { class: 'ma-tile', type: 'button', disabled: !run, onclick: run ? step(run) : null }, icon(ic), h('b', {}, label));
  const pickItem = () => {
    const p = openModal({ title: t('Retirer un article', 'Remove an item'), iconName: 'minus', body: h('div', { class: 'ma-rows' }, ...removable.map((i) => h('button', { class: 'ma-row', type: 'button', onclick: () => { p.close(); removeItem(ctx, order, i, onDone); } },
      h('span', {}, h('b', {}, `${i.qty} × ${i.name}`)), h('span', {}, fmtMoney(i.qty * i.unitPrice)), icon('next', 'ma-go')))) });
  };
  const bill = billBox(order);
  bill.show(t('Total', 'Total'), order.total);
  const m = openModal({
    title: t('Actions du gérant', 'Manager actions'), iconName: 'shield',
    body: h('div', { class: 'manager-action' }, bill.box,
      h('div', { class: 'ma-tiles' },
        action('percent', t('Remise', 'Discount'), () => discountDialog(ctx, order, onDone, false)),
        action('gift', t('Offrir', 'Offer'), () => discountDialog(ctx, order, onDone, true)),
        action('minus', t('Retirer un article', 'Remove an item'), removable.length ? pickItem : null),
        action('users', t('Changer de serveur', 'Change server'), () => handOver(ctx, order, onDone))),
      // Where to go when what was served is wrong: it can no longer be taken off line by line.
      served ? h('p', { class: 'ma-note' }, icon('bell'), h('span', {}, order.paidAmount ? t('Un article déjà servi ne se retire plus : offrez-le pour ne pas le faire payer.', 'An item already served can no longer be removed: offer it so that it is not charged.') : t('Un article déjà servi ne se retire plus : offrez-le pour ne pas le faire payer, ou annulez toute la commande.', 'An item already served can no longer be removed: offer it so that it is not charged, or cancel the whole order.'))) : null,
      order.paidAmount ? null : h('button', { class: 'ma-cancel', type: 'button', onclick: step(() => cancelWhole(ctx, order, onDone)) }, t('Annuler la commande', 'Cancel the order')),
      onScreen() ? h('p', { class: 'muted small center' }, t('Le code du gérant est demandé à la fin.', 'The manager’s code is asked at the end.')) : null),
  });
}

/* ---------- The history of these actions (till page, reports) ---------- */
const ACTIONS = {
  'order.cancelled': ['Commande annulée', 'Order cancelled'], 'order.item_cancelled': ['Article retiré', 'Item removed'], 'order.refunded': ['Remboursement', 'Refund'],
  'order.discount': ['Remise', 'Discount'], 'order.offered': ['Offert', 'Free'], 'order.discount_removed': ['Remise enlevée', 'Discount taken off'], 'order.handed_over': ['Commande donnée', 'Order handed over'],
};
const LOG_KINDS = {
  cancel: [['order.cancelled', 'order.item_cancelled', 'order.refunded'], 'Annulations', 'Cancellations'],
  cut: [['order.discount', 'order.discount_removed'], 'Remises', 'Discounts'],
  offer: [['order.offered'], 'Offerts', 'Free items'],
};
const LOG_ICON = { 'order.cancelled': 'trash', 'order.item_cancelled': 'minus', 'order.refunded': 'refresh', 'order.discount': 'percent', 'order.offered': 'gift', 'order.discount_removed': 'percent', 'order.handed_over': 'users' };
const LOG_FIRST = 6;
/** The list of what managers signed for: what, how much, why, for which server, by whom. */
export function sensitiveList(rows, { days = false } = {}) {
  if (!rows.length) return empty(t('Aucune annulation, remise ni offert.', 'No cancellation, discount or free item.'), 'check');
  let only = '';
  let all = false;
  const box = h('div', { class: 'ma-log' });
  const row = (a) => h('div', { class: 'ma-log-row' }, tile(icon(LOG_ICON[a.action] || 'shield')),
    h('div', {}, h('div', { class: 'ma-log-head' }, h('b', {}, t(...(ACTIONS[a.action] || [a.action, a.action])), a.what && a.action !== 'order.refunded' ? ` ${a.what}` : ''),
      a.action === 'order.handed_over' ? null : h('b', { class: 'ma-log-sum' }, `${a.action === 'order.discount_removed' ? '+' : '−'} ${fmtMoney(a.amount)}`)),
      h('span', {}, [a.item, a.to ? `${a.from || '—'} → ${a.to}` : null, PLACES[a.place] ? t(...PLACES[a.place]) : a.place, a.reason ? a.note || reasonLabel(a.reason) : null].filter(Boolean).join(' · ')),
      h('small', {}, [days ? fmtDate(a.at) : null, fmtTime(a.at), a.number, a.server && !a.to && a.server !== a.by ? t(`serveur ${a.server}`, `server ${a.server}`) : null, t(`validé par ${a.by}`, `approved by ${a.by}`)].filter(Boolean).join(' · '))));
  const draw = () => {
    const list = only ? rows.filter((a) => LOG_KINDS[only][0].includes(a.action)) : rows;
    const tabs = Object.entries(LOG_KINDS).map(([k, [actions, fr, en]]) => [k, t(fr, en), rows.filter((a) => actions.includes(a.action)).length]);
    clear(box).append(
      h('div', { class: 'ma-log-tabs' }, ...tabs.map(([k, label, n]) => h('button', { type: 'button', class: k === only ? 'on' : '', disabled: !n, 'aria-pressed': String(k === only), onclick: () => { only = only === k ? '' : k; all = false; draw(); } }, h('b', {}, String(n)), h('span', {}, label)))),
      ...(all ? list : list.slice(0, LOG_FIRST)).map(row),
      !all && list.length > LOG_FIRST ? h('button', { class: 'btn btn-soft ma-log-more', type: 'button', onclick: () => { all = true; draw(); } }, t(`Tout voir (${list.length})`, `See all (${list.length})`)) : '');
  };
  draw();
  return box;
}
