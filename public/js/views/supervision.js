// Remote supervision: the venue at a glance, on a phone (one column) or a computer (two).
// The figures come from src/supervision.js; the bell lets each manager choose their alerts.
import { get, put, state, t, lbl, fmtMoney, fmtNum, fmtTime, unitLabel, elapsed, ROLE_LABEL } from '../core.js';
import { h, icon, loading, empty, clear, openModal, toastError } from '../ui.js';
import { hero, facts, columns } from './figures.js';
import { pushStatus, togglePush } from '../push.js';
import { jobName } from './team.js';

const REFRESH_MS = 10_000;
const FEW_MOVES = 5;

const nameIsNumber = (name) => /^(table|t)?\s*\d+$/i.test(name.trim());
const shortName = (name) => name.replace(/^table\s+/i, '');
/** "La table 7", or the name the venue gave: "Terrasse 2". */
const kind = () => state.meta?.company?.profile?.type;
/** What stands in for the tables: the rooms of a hotel, the vehicles of a rental. */
const word = (hotel, rental, usual) => (kind() === 'hotel' ? hotel : kind() === 'rental' ? rental : usual);
const noTables = () => ['hotel', 'rental'].includes(kind());
const theTable = (name) => (kind() === 'hotel' ? t(`La chambre ${name}`, `Room ${name}`) : kind() === 'rental' ? name : nameIsNumber(name) ? t(`La table ${name.replace(/\D/g, '')}`, `Table ${name.replace(/\D/g, '')}`) : name);
const plural = (n, one, many) => (n > 1 ? many : one);
const placeOf = (o) => o.table || [o.type === 'counter' ? t('Comptoir', 'Counter') : o.type === 'delivery' ? t('Livraison', 'Delivery') : t('À emporter', 'Takeaway'), (o.type !== 'delivery' && o.from) || o.name].filter(Boolean).join(' · ');

export async function supervisionPage({ content, ctl, company }) {
  let data = null;
  let drawn = '';
  let allMoves = false;
  const mod = () => data.modules[0].id;
  const to = (page) => `#/app/${mod()}/${page}`;

  // The top bar says which venue this is and when it was last seen, and holds the bell.
  const live = h('small', { class: 'sup-live' }, t('Connexion…', 'Connecting…'));
  const bar = document.querySelector('.topbar');
  bar?.classList.add('sup-top');
  bar?.querySelector('h1')?.replaceChildren(company.name, live);
  bar?.querySelector(':scope > .gap')?.append(h('button', { class: 'icon-btn sup-bell', type: 'button', 'aria-label': t('Choisir mes alertes', 'Choose my alerts'), title: t('Choisir mes alertes', 'Choose my alerts'), onclick: () => data && alertsSheet() }, icon('bell')));

  const [money, watch, room, team, moves] = ['money', 'watch', 'room', 'team', 'moves'].map((k) => h('section', { class: `sup-${k}` }));
  const page = h('div', { class: 'sup' }, money, h('div', { class: 'sup-main' }, room, moves), h('div', { class: 'sup-side' }, watch, team));
  const host = h('div', {}, loading());
  content.append(host);

  async function refresh() {
    try {
      data = await get('/api/supervision');
      const fresh = Date.now() - Date.parse(data.generatedAt) < 60e3; // else the copy kept on the phone
      live.className = `sup-live${fresh ? ' on' : ''}`;
      live.textContent = `${fresh ? t('En direct', 'Live') : t('Hors ligne, vu à', 'Offline, seen at')}${fresh ? ',' : ''} ${fmtTime(data.generatedAt)}`;
      // Drawn again only when something changed, or a minute has passed (waiting times).
      const now = JSON.stringify({ ...data, generatedAt: data.generatedAt.slice(0, 16) });
      if (now === drawn) return;
      drawn = now;
      draw();
      if (!page.isConnected) clear(host).append(page);
    } catch (err) {
      if (!data) clear(host).append(empty(err.message));
      else { live.className = 'sup-live'; live.textContent = `${t('Hors ligne, vu à', 'Offline, seen at')} ${fmtTime(data.generatedAt)}`; }
    }
  }

  function draw() { drawMoney(); drawWatch(); drawRoom(); drawTeam(); drawMoves(); }

  function drawMoney() {
    const { today, lastWeek, onTables, onCounter } = data.takings;
    const at = new Date(data.generatedAt);
    const day = at.toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { weekday: 'long' });
    const time = fmtTime(data.generatedAt);
    const diff = lastWeek ? Math.round(((today - lastWeek) / lastWeek) * 100) : null;
    const { count, hours } = data.takings;
    // From the first sale of the service to now.
    const start = hours.findIndex((x) => x.total > 0);
    const now = (at.getHours() + 18) % 24; // the service starts at 6 a.m.
    const from = Math.max(0, Math.min(start < 0 ? now : start, now) - 1);
    const span = hours.slice(Math.min(from, Math.max(0, now - 5)), now + 1);
    const taken = data.tables.filter((x) => x.state !== 'free').length;
    clear(money).append(hero({
      label: t('Encaissé aujourd’hui', 'Collected today'), value: fmtMoney(today), trend: diff,
      note: lastWeek ? t(`par rapport à ${day} dernier à ${time}`, `against last ${day} at ${time}`) : null,
      side: [{ label: word(t('Reste à payer sur place', 'Still due in house'), t('Reste à payer', 'Still due'), t('Encore sur les tables', 'Still on the tables')), value: fmtMoney(onTables) }, onCounter ? { label: t('Notes au comptoir', 'Counter tabs'), value: fmtMoney(onCounter) } : null, { label: t('Factures', 'Invoices'), value: count }, { label: t('Panier moyen', 'Average ticket'), value: fmtMoney(count ? Math.round(today / count) : 0) }],
      chart: start < 0 ? null : columns(span.map((x) => ({ label: t(`${x.hour} h`, `${x.hour}:00`), title: t(`De ${x.hour} h à ${(x.hour + 1) % 24} h`, `${x.hour}:00 to ${(x.hour + 1) % 24}:00`), value: x.total })), { light: true, height: 130 }),
    }), facts([
      { icon: word('bed', 'car', 'table'), label: word(t('Chambres occupées', 'Rooms taken'), t('Véhicules loués', 'Vehicles out'), t('Tables occupées', 'Tables taken')), value: t(`${taken} sur ${data.tables.length}`, `${taken} of ${data.tables.length}`), share: data.tables.length ? taken / data.tables.length : 0 },
      { icon: 'cash', label: t('À encaisser', 'To collect'), value: data.tables.filter((x) => x.state === 'pay').length },
      noTables() ? null : { icon: 'clock', label: t('En retard', 'Late'), value: data.tables.filter((x) => x.state === 'late').length + data.away.length, alert: data.tables.some((x) => x.state === 'late') || data.away.length > 0 },
      noTables() ? null : { icon: 'box', label: t('Stock bas', 'Low stock'), value: data.lowStock.length, alert: data.lowStock.length > 0 }]));
  }

  function drawWatch() {
    const rows = [];
    const row = (iconName, title, sub, open, tone = '') => rows.push(h('button', { class: `sup-row ${tone}`, type: 'button', onclick: open },
      h('span', { class: 'sup-ico' }, icon(iconName)), h('span', { class: 'sup-txt' }, h('b', {}, title), h('small', {}, sub)), icon('next', 'sup-go')));

    const late = [
      ...data.tables.filter((x) => x.state === 'late').map((x) => ({ since: x.since, name: theTable(x.name), n: x.waiting, open: () => tableSheet(x) })),
      ...data.away.map((x) => ({ since: x.since, name: placeOf(x), n: x.order.items.filter((i) => i.status === 'new').reduce((s, i) => s + i.qty, 0), open: () => awaySheet(x) })),
    ].sort((a, b) => a.since.localeCompare(b.since));
    const waits = (x) => t(`${x.name} attend depuis ${elapsed(x.since)}`, `${x.name} has waited ${elapsed(x.since)}`);
    if (late.length > 2) {
      row('clock', t(`${late.length} commandes attendent`, `${late.length} orders are waiting`), waits(late[0]), () => listSheet(t('Commandes en attente', 'Waiting orders'), t('Pas encore commencées', 'Not started yet'), late.map((x) => [x.name, elapsed(x.since)]), t('Ouvrir les tables', 'Open the tables'), to('plan')), 'late');
    } else for (const x of late) row('clock', waits(x), t(`${x.n} ${plural(x.n, 'article pas encore commencé', 'articles pas encore commencés')}`, `${x.n} ${plural(x.n, 'item', 'items')} not started yet`), x.open, 'late');

    const pay = data.tables.filter((x) => x.state === 'pay');
    if (pay.length) {
      const sum = pay.reduce((s, x) => s + x.due, 0);
      row('cash', pay.length === 1 ? t(`${theTable(pay[0].name)} est à encaisser`, `${theTable(pay[0].name)} is ready to pay`) : word(t(`${pay.length} chambres à encaisser`, `${pay.length} rooms ready to pay`), t(`${pay.length} locations à encaisser`, `${pay.length} rentals to pay`), t(`${pay.length} tables à encaisser`, `${pay.length} tables ready to pay`)),
        `${pay.length > 1 && pay.length < 5 ? `${pay.every((x) => nameIsNumber(x.name)) ? word(t('Chambres ', 'Rooms '), '', 'Tables ') : ''}${pay.map((x) => shortName(x.name)).join(', ')} · ` : ''}${fmtMoney(sum)}`,
        pay.length === 1 ? () => tableSheet(pay[0])
          : () => listSheet(word(t(`${pay.length} chambres à encaisser`, `${pay.length} rooms ready to pay`), t(`${pay.length} locations à encaisser`, `${pay.length} rentals to pay`), t(`${pay.length} tables à encaisser`, `${pay.length} tables ready to pay`)), word(t('Départ aujourd’hui, reste à encaisser', 'Leaving today, still to pay'), t('Retour attendu, reste à encaisser', 'Return due, still to pay'), t('Tout est servi, reste à encaisser', 'All served, still to pay')), pay.map((x) => [x.name, fmtMoney(x.due)]), t('Ouvrir la caisse', 'Open the till'), to('cashier'), fmtMoney(sum)));
    }
    if (data.momo.length) {
      const n = data.momo.length;
      row('mobile', t(`${n} ${plural(n, 'paiement mobile', 'paiements mobiles')} à vérifier`, `${n} mobile ${plural(n, 'payment', 'payments')} to check`), fmtMoney(data.momo.reduce((s, x) => s + x.amount, 0)),
        () => listSheet(t('Paiements à vérifier', 'Payments to check'), t('Le client dit avoir payé par Mobile Money', 'The guest says they paid by mobile money'), data.momo.map((x) => [placeOf(x), fmtMoney(x.amount)]), t('Ouvrir la caisse', 'Open the till'), to('cashier')));
    }
    const low = data.lowStock;
    if (low.length) {
      const left = (s) => (s.qty <= 0 ? t('épuisé', 'sold out') : t(`reste ${fmtNum(s.qty)} ${unitLabel(s.unit, s.qty)}`, `${fmtNum(s.qty)} ${unitLabel(s.unit, s.qty)} left`));
      row('box', low.length === 1 ? (low[0].qty <= 0 ? t(`Plus de ${low[0].name}`, `No more ${low[0].name}`) : t(`Bientôt plus de ${low[0].name}`, `Almost out of ${low[0].name}`)) : t(`${low.length} produits en stock bas`, `${low.length} products low in stock`),
        low.length === 1 ? (low[0].qty <= 0 ? t('Épuisé', 'Sold out') : t(`Il en reste ${fmtNum(low[0].qty)}`, `${fmtNum(low[0].qty)} left`)) : low.slice(0, 3).map((s) => s.name).join(', ') + (low.length > 3 ? '…' : ''),
        () => listSheet(t('Stock bas', 'Low stock'), t('Sous le seuil que vous avez choisi', 'Under the threshold you chose'), low.map((s) => [s.name, left(s)]), t('Ouvrir le stock', 'Open the stock'), to('stock')));
    }
    clear(watch).append(h('h2', {}, t('À surveiller', 'To watch')), h('div', { class: 'sup-card' }, ...(rows.length ? rows
      : [h('div', { class: 'sup-fine' }, h('span', { class: 'sup-ico' }, icon('check')), h('span', { class: 'sup-txt' }, h('b', {}, t('Tout va bien', 'All is well')), h('small', {}, t('Rien ne demande votre attention.', 'Nothing needs your attention.'))))])));
  }

  function drawRoom() {
    const list = data.tables;
    const busy = list.filter((x) => x.state !== 'free').length;
    const SAY = {
      free: () => t('Libre', 'Free'), guest: () => t('Client là', 'Guest here'), busy: (x) => fmtNum(x.due), paid: () => t('Payée', 'Paid'),
      late: (x) => elapsed(x.since), pay: () => t('À encaisser', 'To pay'),
    };
    const tile = (x) => {
      const kids = [h('b', { class: shortName(x.name).length > 4 ? 'long' : null }, shortName(x.name)), h('span', {}, SAY[x.state](x)), x.vip ? h('em', {}, 'VIP') : null];
      const label = `${x.name}, ${SAY[x.state](x)}`;
      return x.state === 'free' ? h('div', { class: 'sup-table free' }, ...kids)
        : h('button', { class: `sup-table ${x.state}`, type: 'button', 'aria-label': label, onclick: () => tableSheet(x) }, ...kids);
    };
    clear(room).append(
      h('div', { class: 'sup-title' }, h('h2', {}, word(t('Les chambres', 'The rooms'), t('Les véhicules', 'The vehicles'), t('La salle', 'The room'))), list.length ? h('span', {}, kind() === 'rental' ? t(`${busy} sur ${list.length} ${plural(busy, 'loué', 'loués')}`, `${busy} of ${list.length} out`) : kind() === 'hotel' ? t(`${busy} sur ${list.length} ${plural(busy, 'occupée', 'occupées')}`, `${busy} of ${list.length} taken`) : t(`${busy} ${plural(busy, 'table', 'tables')} sur ${list.length} ${plural(busy, 'occupée', 'occupées')}`, `${busy} of ${list.length} tables taken`)) : null),
      list.length ? h('div', { class: 'sup-card sup-room-card' }, h('div', { class: 'sup-tables' }, ...list.map(tile)),
        h('div', { class: 'sup-legend' }, ...[['late', t('En retard', 'Late')], ['pay', t('À encaisser', 'To collect')], ['busy', t('Occupée', 'Taken')], ['free', t('Libre', 'Free')]].filter(([k]) => list.some((x) => (k === 'busy' ? ['busy', 'paid', 'guest'].includes(x.state) : x.state === k))).map(([k, name]) => h('span', {}, h('i', { class: k }), name))))
        : h('div', { class: 'sup-card' }, h('p', { class: 'sup-none' }, word(t('Aucune chambre pour le moment.', 'No room yet.'), t('Aucun véhicule pour le moment.', 'No vehicle yet.'), t('Aucune table pour le moment.', 'No table yet.')))));
  }

  function drawTeam() {
    const ago = (at) => { const min = (Date.now() - Date.parse(at)) / 60e3; return min < 1 ? t('à l’instant', 'just now') : t(`il y a ${elapsed(at)}`, `${elapsed(at)} ago`); };
    clear(team).append(h('h2', {}, t('L’équipe en ce moment', 'The team right now')), h('div', { class: 'sup-card' }, ...(data.team.length ? data.team.map((p) => h('div', { class: 'sup-person' },
      h('span', { class: `sup-face${Date.now() - Date.parse(p.seenAt) < 15 * 60e3 ? ' on' : ''}` }, p.name.trim().slice(0, 1).toUpperCase()),
      h('span', { class: 'sup-txt' }, h('b', {}, p.name), h('small', {}, lbl(ROLE_LABEL[p.role]) || jobName(p.role))),
      h('span', { class: 'sup-when' }, ago(p.seenAt)))) : [h('p', { class: 'sup-none' }, t('Personne n’a encore travaillé aujourd’hui.', 'Nobody has worked yet today.'))])));
  }

  function drawMoves() {
    const WHAT = {
      guest: t('Commande par QR', 'QR order'), order: t('Nouvelle commande', 'New order'), added: t('Articles ajoutés', 'Items added'),
      paid: t('Paiement reçu', 'Payment received'), partial: t('Acompte reçu', 'Part payment'), momo: t('Paiement mobile reçu', 'Mobile payment received'),
      cancelled: t('Commande annulée', 'Order cancelled'), itemCancelled: t('Article retiré', 'Item removed'), refunded: t('Commande remboursée', 'Order refunded'),
      discount: t('Remise', 'Discount'), offered: t('Offert', 'Free item'), discountRemoved: t('Remise enlevée', 'Discount taken off'), handedOver: t('Commande donnée', 'Order handed over'),
      pinBlocked: t('Code bloqué', 'Code blocked'), unverified: t('Code non vérifié', 'Code not verified'),
    };
    const MARK = { guest: 'qr', order: 'receipt', added: 'plus', paid: 'cash', partial: 'cash', momo: 'mobile', cancelled: 'close', itemCancelled: 'close', refunded: 'cash', discount: 'tag', offered: 'heart', discountRemoved: 'tag', handedOver: 'users', pinBlocked: 'lock', unverified: 'lock' };
    const MONEY_IN = ['paid', 'partial', 'momo'];
    const ALERT = ['cancelled', 'itemCancelled', 'refunded', 'pinBlocked', 'unverified'];
    const who = (m) => [m.kind === 'pinBlocked' ? '' : placeOf(m), m.item, m.kind === 'guest' ? (m.table ? m.name : '') || t('par le client', 'by the guest') : m.by ? t(`par ${m.by}`, `by ${m.by}`) : ''].filter(Boolean).join(', ');
    // A guest's order placed from the online page did not come from a table's QR.
    const what = (m) => (m.kind === 'guest' && !m.table ? t('Commande en ligne', 'Online order') : WHAT[m.kind]);
    const list = allMoves ? data.moves : data.moves.slice(0, FEW_MOVES);
    clear(moves).append(h('h2', {}, t('Derniers mouvements', 'Latest moves')), h('div', { class: 'sup-card' }, ...(list.length ? list.map((m) => h('div', { class: `sup-move${ALERT.includes(m.kind) ? ' lost' : ''}` },
      h('span', { class: `sup-ico${MONEY_IN.includes(m.kind) ? ' in' : ''}` }, icon(MARK[m.kind] || 'receipt')), h('span', { class: 'sup-txt' }, h('b', {}, what(m)), h('small', {}, who(m))),
      h('span', { class: 'sup-end' }, m.amount ? h('b', { class: 'sup-sum' }, `${MONEY_IN.includes(m.kind) ? '+ ' : ''}${fmtMoney(m.amount)}`) : null, h('time', {}, fmtTime(m.at)))))
      : [h('p', { class: 'sup-none' }, t('Rien pour l’instant aujourd’hui.', 'Nothing yet today.'))]),
    data.moves.length > FEW_MOVES ? h('button', { class: 'sup-more', type: 'button', onclick: () => { allMoves = !allMoves; drawMoves(); } }, allMoves ? t('Voir moins', 'Show less') : t('Tout voir', 'See all')) : null));
  }

  /* ---- sheets: from the bottom on a phone, a window on a computer ---- */
  function sheet(title, sub, body, action, href) {
    const m = openModal({ title, body: h('div', { class: 'sup-sheet' }, sub ? h('p', { class: 'sup-sub' }, sub) : null, ...body),
      actions: action ? [h('a', { class: 'btn btn-primary', href, onclick: () => m.close() }, action)] : [] });
    return m;
  }
  const line = (a, b, cls = '') => h('div', { class: `sup-line ${cls}` }, h('span', {}, a), h('span', {}, b));
  function listSheet(title, sub, pairs, action, href, total) {
    sheet(title, sub, [...pairs.map(([a, b]) => line(a, b)), total ? line(t('Total', 'Total'), total, 'total') : null], action, href);
  }
  /** What was ordered and what is left to pay. */
  function orderLines(orders) {
    return orders.flatMap((o) => [
      orders.length > 1 ? h('h4', {}, o.open ? o.number : `${o.number} · ${t('déjà payée', 'already paid')}`) : null,
      ...o.items.map((i) => line(`${i.qty} × ${i.name}`, fmtMoney(i.total))),
      o.discount ? line(t('Remises et offerts', 'Discounts and free items'), `− ${fmtMoney(o.discount)}`) : null,
      line(t('Total', 'Total'), fmtMoney(o.total), 'total'),
      o.open && o.paid > 0 ? line(t('Déjà payé', 'Already paid'), fmtMoney(o.paid)) : null,
      o.open && o.paid > 0 ? line(t('Reste à payer', 'Left to pay'), fmtMoney(o.due), 'total') : null]);
  }
  function lateText(since, waiting, orders) {
    const all = orders.flatMap((o) => o.items).reduce((s, i) => s + i.qty, 0);
    const rest = waiting >= all ? t('rien n’est commencé', 'nothing is started') : t(`${waiting} ${plural(waiting, 'article pas commencé', 'articles pas commencés')}`, `${waiting} ${plural(waiting, 'item', 'items')} not started`);
    return h('span', { class: 'late' }, t(`Commandée à ${fmtTime(since)}, ${rest}`, `Ordered at ${fmtTime(since)}, ${rest}`));
  }
  function tableSheet(x) {
    const o = x.orders.find((y) => y.open) || x.orders[0];
    const sub = x.state === 'late' ? lateText(x.since, x.waiting, x.orders)
      : kind() === 'rental' ? t(`${o.by}, parti à ${fmtTime(o.openedAt)}`, `${o.by}, left at ${fmtTime(o.openedAt)}`) : kind() === 'hotel' ? t(`${o.by}, arrivé à ${fmtTime(o.openedAt)}`, `${o.by}, arrived at ${fmtTime(o.openedAt)}`)
      : x.state === 'pay' ? t('Tout est servi, reste à encaisser', 'All served, still to pay')
        : x.state === 'paid' ? t('Déjà payée, il reste des articles à servir', 'Already paid, some items are still to serve')
          : x.state === 'guest' ? t('Un client est à table, sans commande pour l’instant.', 'A guest is at the table, no order yet.')
            : o.by ? t(`Prise par ${o.by} à ${fmtTime(o.openedAt)}`, `Taken by ${o.by} at ${fmtTime(o.openedAt)}`) : t(`Ouverte à ${fmtTime(o.openedAt)}`, `Opened at ${fmtTime(o.openedAt)}`);
    sheet(noTables() ? theTable(x.name) : nameIsNumber(x.name) ? `Table ${x.name.replace(/\D/g, '')}` : x.name, sub, orderLines(x.orders), x.state === 'guest' ? null : word(t('Ouvrir les séjours', 'Open the stays'), t('Ouvrir les locations', 'Open the rentals'), t('Ouvrir la commande', 'Open the order')), to(word('stays?when=inhouse', 'rentals?when=out', `pos?table=${x.id}`)));
  }
  function awaySheet(x) {
    const n = x.order.items.filter((i) => i.status === 'new').reduce((s, i) => s + i.qty, 0);
    sheet(placeOf(x), lateText(x.since, n, [x.order]), orderLines([x.order]),
      x.type === 'delivery' ? t('Ouvrir les livraisons', 'Open deliveries') : t('Ouvrir la caisse', 'Open the till'), to(x.type === 'delivery' ? 'deliveries' : 'cashier'));
  }

  /* ---- the bell ---- */
  function alertsSheet() {
    const NAMES = [
      ['cancelled', t('Une commande est annulée', 'An order is cancelled')], ['late', t(`Une commande n’est pas commencée (QR : ${state.meta.company.guestLate || 3} min, autres : 15 min)`, `An order is not started (QR: ${state.meta.company.guestLate || 3} min, others: 15 min)`)],
      ['lowStock', t('Un produit arrive en stock bas', 'A product runs low')], ['report', t('Le bilan du jour, à la fermeture', 'The day’s report, at closing time')],
    ];
    const toggle = ([key, name]) => {
      const input = h('input', { type: 'checkbox', role: 'switch', checked: !!data.alerts[key] });
      input.onchange = async () => {
        try { data.alerts = await put('/api/supervision/alerts', { [key]: input.checked }); } catch (err) { input.checked = !input.checked; toastError(err); }
      };
      return h('label', { class: 'sup-toggle check switch' }, h('span', {}, name), input);
    };
    // Without the device's permission nothing would arrive: say it here, with the button that fixes it.
    const device = h('div', {});
    const check = () => pushStatus().then((s) => {
      clear(device).append(...(s === 'on' ? [] : [h('div', { class: 'sup-device' },
        h('span', {}, t('Les notifications sont coupées sur cet appareil.', 'Notifications are off on this device.')),
        h('button', { class: 'btn btn-soft', type: 'button', onclick: async () => { await togglePush(true); check(); } }, t('Activer', 'Turn on')))]));
    });
    check();
    const m = openModal({
      title: t('Me prévenir quand', 'Tell me when'),
      body: h('div', { class: 'sup-sheet' }, h('p', { class: 'sup-sub' }, t('Vous recevez une notification, même téléphone verrouillé.', 'You get a notification, even with the phone locked.')), ...NAMES.map(toggle), device),
      actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: () => m.close() }, t('Terminé', 'Done'))],
    });
  }

  await refresh();
  ctl.every(refresh, REFRESH_MS);
}
