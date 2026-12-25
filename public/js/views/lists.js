// How each collection is shown in its list screen (crud.js): dishes with their picture, tables by
// zone, bookings day by day… Search, form and export are the same for all and live in crud.js.
import { state, t, lbl, unitLabel, fmtMoney, fmtDate, fmtNum, serviceDay } from '../core.js';
import { h, icon, badge, tile, listRows } from '../ui.js';
import { tableShape } from './figures.js';
import { showPhone } from '../phone.js';
import { HOTEL_LISTS } from './hotel-lists.js';
import { RENTAL_LISTS } from './rental-lists.js';

const byName = (a, b) => (a.name || '').localeCompare(b.name || '', 'fr', { numeric: true });
const plural = (n, one, many) => `${fmtNum(n)} ${n > 1 ? many : one}`;
const people = (n) => t(plural(n, 'personne', 'personnes'), plural(n, 'guest', 'guests'));
/** Rows by a key, in the order the keys first appear. */
function groupBy(rows, key) {
  const map = new Map();
  for (const r of rows) { const k = key(r); if (!map.has(k)) map.set(k, []); map.get(k).push(r); }
  return [...map];
}
const section = (title, note, list) => h('section', { class: 'mg-group' }, h('div', { class: 'mg-group-head' }, h('h3', {}, title), note ? h('span', {}, note) : null), list);
export const dayTitle = (d) => { const s = new Date(`${d}T12:00:00`).toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); return s[0].toUpperCase() + s.slice(1); };
const optionLabel = (field, value) => { const o = (field?.options || []).find((x) => x.v === value); return o ? lbl(o) : value || ''; };
const DRINKS = ['drink', 'beer', 'wine', 'spirit', 'soft', 'bottle', 'cocktail'];
const low = (r) => r.qty <= (r.minQty || 0);
const STATUS = { pending: 'warn', confirmed: 'ok', arrived: '', no_show: 'danger', cancelled: 'grey', planned: '', ongoing: 'ok', finished: 'grey' };
const toCome = [
  { key: 'next', label: () => t('À venir', 'Upcoming'), keep: (r) => r.date >= serviceDay() },
  { key: 'past', label: () => t('Passées', 'Past'), keep: (r) => r.date < serviceDay() },
];
/** A booking still to come that the venue has not answered. */
const toAnswer = (r) => r.status === 'pending' && r.date >= serviceDay();
const GLASS = ['highball', 'rocks', 'flute', 'shot', 'cocktail', 'wine', 'mug'];
const GEAR_ICON = { highball: 'highball', rocks: 'rocks', flute: 'flute', shot: 'shot', cocktail: 'cocktail', wine: 'wine', mug: 'mug', bucket: 'bucket', shaker: 'shaker', pitcher: 'pitcher', plate: 'plate', tray: 'tray', hookah: 'hookah', chair: 'chair', fridge: 'fridge', sound: 'sound' };
/** What nearly every bar owns: added in one tap to an empty list, then corrected to the real figures. */
const GEAR_START = [
  ['Verres à bière', 'Beer glasses', 'mug', 60, 2], ['Verres highball', 'Highball glasses', 'highball', 80, 3], ['Verres à whisky', 'Whisky glasses', 'rocks', 48, 1], ['Coupes à cocktail', 'Cocktail glasses', 'cocktail', 36, 2],
  ['Verres à vin', 'Wine glasses', 'wine', 48, 4], ['Flûtes à champagne', 'Champagne flutes', 'flute', 36, 1], ['Verres à shot', 'Shot glasses', 'shot', 40, 0],
  ['Seaux à glace', 'Ice buckets', 'bucket', 12, 0], ['Shakers', 'Shakers', 'shaker', 4, 0], ['Carafes', 'Pitchers', 'pitcher', 10, 1], ['Plateaux de service', 'Serving trays', 'tray', 14, 0], ['Chichas', 'Hookahs', 'hookah', 8, 1],
  ['Tabourets de bar', 'Bar stools', 'chair', 16, 0], ['Réfrigérateurs vitrés', 'Glass-door fridges', 'fridge', 3, 0], ['Enceintes', 'Speakers', 'sound', 4, 0]];

/** The picture of a dish or an event; the icon shows instead when it cannot be read. */
function photo(url, iconName, cls) {
  const box = tile(null, cls);
  box.append(h('img', { src: url, alt: '', loading: 'lazy', onerror: () => box.replaceChildren(icon(iconName)) }));
  return box;
}

/**
 * Per collection: `filters` (chips above the list; the first one is on) and `draw(rows, c)`, where c =
 * { refs(field): records of the linked collection, field(name), image(record), open(record) | null, answer(record, status, button) | null }.
 */
export const listOf = (modId, page) => ({ hotel: HOTEL_LISTS, rental: RENTAL_LISTS })[modId]?.[page] || LISTS[page];
export const LISTS = {
  categories: {
    draw(rows, { products, productImage, open }) {
      // Each category shows the dishes it holds: up to three pictures, else the drawing of its kind.
      return [h('div', { class: 'cat-grid' }, ...[...rows].sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || byName(a, b)).map((r) => {
        const items = products?.filter((p) => p.categoryId === r.id) || [];
        const pics = items.filter((p) => p.photo?.hasData).slice(0, 3);
        const drinks = items.length ? items.filter((p) => DRINKS.includes(p.kind)).length * 2 > items.length : false;
        const go = open(r);
        return h(go ? 'button' : 'div', { class: 'card cat-card', type: go ? 'button' : null, onclick: go },
          h('span', { class: `cat-view n${pics.length}` }, ...(pics.length ? pics.map((p) => h('img', { src: productImage(p), alt: '', loading: 'lazy', onerror: (e) => e.target.remove() })) : [icon(drinks ? items.every((p) => p.kind === 'cocktail') ? 'cocktail' : 'bottle' : 'kitchen')])),
          h('span', { class: 'cat-text' }, h('b', {}, r.name), h('small', {}, products ? t(plural(items.length, 'article', 'articles'), plural(items.length, 'item', 'items')) : r.description || '')));
      }))];
    },
  },
  products: {
    draw(rows, { refs, image, open, stock }) {
      const row = (r) => ({
        lead: r.photo?.hasData ? photo(image(r), 'tag', 'photo') : tile(icon(['beer', 'wine', 'spirit', 'soft', 'bottle', 'cocktail'].includes(r.kind) ? 'cocktail' : 'kitchen'), 'photo'),
        title: r.name,
        sub: !stock || r.stockLeft == null ? null : r.stockLeft < 1 ? null : t(`${fmtNum(r.stockLeft)} en stock`, `${fmtNum(r.stockLeft)} in stock`),
        tags: [stock && r.stockLeft != null && r.stockLeft < 1 ? badge(t('Épuisé', 'Sold out'), 'danger') : null, r.available === false ? badge(t('Retiré de la vente', 'Not on sale'), 'grey') : null].filter(Boolean),
        value: fmtMoney(r.price), onclick: open(r), tone: r.available === false ? 'off' : '',
      });
      const cats = [...refs('categoryId')].sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || byName(a, b));
      return [...cats, { id: null, name: t('Sans catégorie', 'No category') }].map((c) => {
        const list = rows.filter((r) => (c.id ? r.categoryId === c.id : !cats.some((x) => x.id === r.categoryId))).sort(byName);
        return list.length ? section(c.name, fmtNum(list.length), listRows(list.map(row), { grid: true })) : null;
      });
    },
  },
  stock: {
    filters: [{ key: 'all', label: () => t('Tout', 'All'), keep: () => true }, { key: 'low', label: () => t('À commander', 'To order'), keep: low, alert: true }],
    draw(rows, { open }) {
      const card = (r) => {
        // The gauge starts full when the shelf is filled, and goes down with every sale (server: fullQty).
        const full = r.fullQty || Math.max(r.qty, (r.minQty || 0) * 3) || 1;
        const share = (n) => `${Math.min(100, Math.max(0, (n / full) * 100))}%`;
        const go = open(r);
        return h(go ? 'button' : 'div', { class: `card stock-card${low(r) ? ' low' : ''}`, type: go ? 'button' : null, onclick: go },
          h('span', { class: 'stock-top' }, h('b', {}, r.name), low(r) ? badge(r.qty > 0 ? t('Stock bas', 'Low stock') : t('Épuisé', 'Sold out'), 'danger') : null),
          h('span', { class: 'stock-qty' }, h('b', {}, fmtNum(r.qty)), h('span', {}, r.fullQty ? t(`sur ${fmtNum(full)} ${unitLabel(r.unit, full)}`, `of ${fmtNum(full)} ${unitLabel(r.unit, full)}`) : unitLabel(r.unit, r.qty))),
          h('span', { class: 'stock-gauge' }, h('i', { style: { width: share(r.qty) } }), r.minQty && r.minQty < full ? h('em', { style: { left: share(r.minQty) } }) : null),
          h('span', { class: 'stock-foot' }, h('small', {}, r.usedBy?.length ? r.usedBy.join(', ') : t('Relié à aucun article', 'Linked to no item')), r.minQty ? h('small', {}, t(`Alerte à ${fmtNum(r.minQty)}`, `Alert at ${fmtNum(r.minQty)}`)) : null));
      };
      const grid = (list) => h('div', { class: 'stock-grid' }, ...[...list].sort(byName).map(card));
      const need = rows.filter(low);
      const fine = rows.filter((r) => !low(r));
      return [need.length ? section(t('À commander', 'To order'), fmtNum(need.length), grid(need)) : null, fine.length ? section(t('En stock', 'In stock'), fmtNum(fine.length), grid(fine)) : null].filter(Boolean);
    },
  },
  glasses: {
    start: { label: () => t('Commencer avec une liste d’exemple', 'Start from a sample list'), rows: () => GEAR_START.map(([fr, en, type, qty, broken]) => ({ name: t(fr, en), type, qty, broken })) },
    draw(rows, { field, open }) {
      const card = (r) => {
        const go = open(r);
        const good = r.qty || 0;
        const lost = r.broken || 0;
        return h(go ? 'button' : 'div', { class: 'card gear-card', type: go ? 'button' : null, onclick: go },
          tile(icon(GEAR_ICON[r.type] || 'box'), 'gear'),
          h('span', { class: 'gear-text' }, h('b', {}, r.name), h('small', {}, optionLabel(field('type'), r.type) || '')),
          h('span', { class: 'gear-qty' }, h('b', {}, fmtNum(good)), h('small', {}, t('en service', 'in use'))),
          h('span', { class: 'gear-foot' }, h('span', { class: 'stock-gauge' }, h('i', { style: { width: `${good + lost ? (good / (good + lost)) * 100 : 0}%` } })),
            h('small', { class: lost ? 'lost' : '' }, lost ? t(plural(lost, 'cassé ou perdu', 'cassés ou perdus'), `${fmtNum(lost)} broken or lost`) : t('Aucune casse', 'Nothing broken'))));
      };
      return [[t('Verres', 'Glassware'), (r) => GLASS.includes(r.type)], [t('Équipements', 'Equipment'), (r) => !GLASS.includes(r.type)]].map(([title, keep]) => {
        const list = rows.filter(keep).sort(byName);
        return list.length ? section(title, fmtNum(list.length), h('div', { class: 'gear-grid' }, ...list.map(card))) : null;
      }).filter(Boolean);
    },
  },
  tables: {
    draw(rows, { open }) {
      return groupBy([...rows].sort(byName), (r) => r.zone || t('Salle principale', 'Main room')).sort(([a], [b]) => a.localeCompare(b, 'fr'))
        .map(([zone, list]) => section(zone, t(plural(list.length, 'table', 'tables'), plural(list.length, 'table', 'tables')), h('div', { class: 'mg-tables' }, ...list.map((r) => {
          const go = open(r);
          return h(go ? 'button' : 'div', { class: `mg-table${r.vip ? ' vip' : ''}`, type: go ? 'button' : null, onclick: go }, tableShape(r.seats), h('b', {}, r.name),
            h('small', {}, r.seats ? t(plural(r.seats, 'place', 'places'), plural(r.seats, 'seat', 'seats')) : '—'), r.vip ? badge('VIP') : null);
        }))));
    },
  },
  reservations: {
    // Requests from the Sika app wait for an answer: they have their own chip, and their buttons.
    filters: [toCome[0], { key: 'pending', label: () => t('À confirmer', 'To confirm'), keep: toAnswer, alert: true }, toCome[1]],
    draw(rows, { refs, field, open, answer }, filter) {
      const table = new Map(refs('tableId').map((x) => [x.id, x.name]));
      const event = new Map(refs('eventId').map((x) => [x.id, x.name]));
      const way = filter === 'past' ? -1 : 1;
      const sorted = [...rows].sort((a, b) => way * (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '') || byName(a, b));
      const loc = state.lang === 'en' ? 'en-GB' : 'fr-FR';
      return groupBy(sorted, (r) => r.date).map(([date, list]) => {
        const d = new Date(`${date}T12:00:00`);
        const live = list.filter((r) => !['cancelled', 'no_show'].includes(r.status));
        return h('section', { class: `resa-day${date === serviceDay() ? ' today' : ''}` },
          h('div', { class: 'resa-date' }, h('small', {}, d.toLocaleDateString(loc, { weekday: 'short' }).replace('.', '')), h('b', {}, String(d.getDate())), h('small', {}, d.toLocaleDateString(loc, { month: 'short' }).replace('.', ''))),
          h('div', { class: 'resa-body' }, h('div', { class: 'mg-group-head' }, h('h3', {}, date === serviceDay() ? t('Aujourd’hui', 'Today') : dayTitle(date)),
            h('span', {}, `${t(plural(live.length, 'table', 'tables'), plural(live.length, 'table', 'tables'))} · ${people(live.reduce((n, r) => n + (r.people || 0), 0))}`)),
          h('div', { class: 'resa-grid' }, ...list.map((r) => {
            const go = open(r);
            const inside = [
              h('span', { class: 'resa-top' }, h('b', { class: 'resa-time' }, r.time || '—'), badge(optionLabel(field('status'), r.status), STATUS[r.status] ?? 'grey')),
              h('b', { class: 'resa-name' }, r.name),
              h('span', { class: 'resa-line' }, h('span', {}, icon('users'), people(r.people || 0)), h('span', {}, icon('table'), table.get(r.tableId) || t('Sans table', 'No table'))),
              event.get(r.eventId) ? h('span', { class: 'resa-line' }, h('span', {}, icon('sparkle'), event.get(r.eventId))) : null,
              r.phone ? h('span', { class: 'resa-line' }, h('span', {}, icon('phone'), showPhone(r.phone))) : null,
              r.notes ? h('span', { class: 'resa-note' }, r.notes) : null];
            if (answer && toAnswer(r)) {
              return h('div', { class: 'card resa-card' },
                h('button', { class: 'resa-open', type: 'button', onclick: go }, ...inside),
                h('div', { class: 'resa-actions' },
                  h('button', { class: 'btn', type: 'button', onclick: (e) => answer(r, 'cancelled', e.currentTarget) }, t('Refuser', 'Decline')),
                  h('button', { class: 'btn btn-primary', type: 'button', onclick: (e) => answer(r, 'confirmed', e.currentTarget) }, icon('check'), t('Confirmer', 'Confirm'))));
            }
            return h(go ? 'button' : 'div', { class: `card resa-card${['cancelled', 'no_show'].includes(r.status) ? ' off' : ''}`, type: go ? 'button' : null, onclick: go }, ...inside);
          }))));
      });
    },
  },
  events: {
    filters: [toCome[0], { ...toCome[1], label: () => t('Passés', 'Past') }],
    draw(rows, { field, image, open }, filter) {
      const way = filter === 'past' ? -1 : 1;
      return [h('div', { class: 'mg-events' }, ...[...rows].sort((a, b) => way * (a.date || '').localeCompare(b.date || '')).map((r) => {
        const go = open(r);
        const d = new Date(`${r.date}T12:00:00`);
        const loc = state.lang === 'en' ? 'en-GB' : 'fr-FR';
        return h(go ? 'button' : 'div', { class: `card mg-event${r.status === 'cancelled' ? ' off' : ''}`, type: go ? 'button' : null, onclick: go },
          h('span', { class: 'mg-event-top' }, r.photo?.hasData ? h('img', { src: image(r), alt: '', loading: 'lazy', onerror: (e) => e.target.remove() }) : icon('sparkle'),
            h('span', { class: 'mg-event-day' }, h('small', {}, d.toLocaleDateString(loc, { month: 'short' }).replace('.', '')), h('b', {}, String(d.getDate())))),
          h('span', { class: 'mg-event-text' }, h('b', {}, r.name),
            h('small', {}, [d.toLocaleDateString(loc, { weekday: 'long' }), r.time, r.ticketPrice == null ? null : r.ticketPrice > 0 ? fmtMoney(r.ticketPrice) : t('Entrée libre', 'Free entry')].filter(Boolean).join(' · ')),
            h('span', { class: 'mg-row-tags' }, badge(optionLabel(field('status'), r.status), STATUS[r.status] ?? 'grey'), r.vipOnly ? badge('VIP') : null)));
      }))];
    },
  },
  customers: {
    filters: [{ key: 'all', label: () => t('Tous', 'All'), keep: () => true }, { key: 'sms', label: () => t('Acceptent les SMS', 'Accept SMS'), keep: (r) => !!r.smsConsent }],
    // What the manager does with them: thank the regulars, win back those who stopped coming.
    draw(rows, { open }) {
      const month = serviceDay(-30);
      const kind = (r) => ((r.lastVisitAt || '').slice(0, 10) < month ? 'gone' : (r.visits || 0) >= 3 ? 'loyal' : 'new');
      const last = (r) => {
        if (!r.lastVisitAt) return t('Jamais venu', 'Never came');
        const days = Math.round((Date.parse(serviceDay()) - Date.parse(r.lastVisitAt.slice(0, 10))) / 864e5);
        return days <= 0 ? t('Venu aujourd’hui', 'Here today') : days === 1 ? t('Venu hier', 'Here yesterday') : days <= 30 ? t(`Venu il y a ${days} jours`, `Here ${days} days ago`) : t(`Venu le ${fmtDate(r.lastVisitAt.slice(0, 10))}`, `Last here ${fmtDate(r.lastVisitAt.slice(0, 10))}`);
      };
      return [['loyal', t('Habitués', 'Regulars')], ['new', t('Clients récents', 'Recent customers')], ['gone', t('À faire revenir', 'To win back')]].map(([k, title]) => {
        const list = rows.filter((r) => kind(r) === k).sort((a, b) => (b.visits || 0) - (a.visits || 0) || (b.lastVisitAt || '').localeCompare(a.lastVisitAt || '') || byName(a, b));
        return list.length ? section(title, fmtNum(list.length), h('div', { class: 'guest-grid' }, ...list.map((r) => {
          const go = open(r);
          return h(go ? 'button' : 'div', { class: `card guest-card ${k}`, type: go ? 'button' : null, onclick: go },
            tile((r.name || '#').trim().slice(0, 1).toUpperCase() || '#', 'round'),
            h('span', { class: 'guest-text' }, h('b', {}, r.name || showPhone(r.phone)), r.name ? h('small', {}, showPhone(r.phone)) : null),
            h('span', { class: 'guest-visits' }, h('b', {}, fmtNum(r.visits || 0)), h('small', {}, t((r.visits || 0) > 1 ? 'visites' : 'visite', (r.visits || 0) === 1 ? 'visit' : 'visits'))),
            h('span', { class: 'guest-foot' }, h('small', {}, last(r)), r.smsConsent ? badge('SMS', 'ok') : null));
        }))) : null;
      }).filter(Boolean);
    },
  },
};
