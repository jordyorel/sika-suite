// How the lists of a hotel are shown (crud.js, through lists.js): room types with their pictures,
// rooms by floor, prices by period, services and extras.
import { get, post, state, t, lbl, fmtMoney, fmtNum, fmtDate, serviceDay } from '../core.js';
import { h, icon, badge, tile, listRows, openModal, toast, toastError } from '../ui.js';

const byName = (a, b) => (a.name || '').localeCompare(b.name || '', 'fr', { numeric: true });
const section = (title, note, list) => h('section', { class: 'mg-group' }, h('div', { class: 'mg-group-head' }, h('h3', {}, title), note ? h('span', {}, note) : null), list);
const count = (n, one, many) => `${fmtNum(n)} ${n > 1 ? many : one}`;
const rooms = (n) => t(count(n, 'chambre', 'chambres'), count(n, 'room', 'rooms'));
const guests = (n) => t(count(n, 'personne', 'personnes'), count(n, 'guest', 'guests'));

export const ROOM_STATE = {
  clean: { fr: 'Prête', en: 'Ready', tone: 'ok' }, dirty: { fr: 'À nettoyer', en: 'To clean', tone: 'warn' },
  cleaning: { fr: 'Ménage en cours', en: 'Being cleaned', tone: '' }, out: { fr: 'Hors service', en: 'Out of order', tone: 'danger' },
};
export const stateBadge = (s) => badge(lbl(ROOM_STATE[s] || ROOM_STATE.clean), (ROOM_STATE[s] || ROOM_STATE.clean).tone);
/** Pictures of a room type, in order: the server numbers those that exist, whatever their field. */
export const roomPhotos = (r) => ['photo', 'photo2', 'photo3'].filter((k) => r[k]?.hasData)
  .map((k, i) => ({ field: k, url: `/api/public/hotel/${state.meta.company.id}/image/room/${r.id}.${i + 1}?v=${encodeURIComponent(r.updatedAt || '')}` }));

export const HOTEL_LISTS = {
  roomtypes: {
    draw(rows, { open }) {
      return [h('div', { class: 'ht-types' }, ...[...rows].sort((a, b) => a.price - b.price || byName(a, b)).map((r) => {
        const go = open(r);
        const pic = roomPhotos(r)[0];
        return h(go ? 'button' : 'div', { class: 'card ht-type', type: go ? 'button' : null, onclick: go },
          h('span', { class: 'ht-type-pic' }, pic ? h('img', { src: pic.url, alt: '', loading: 'lazy', onerror: (e) => e.target.replaceWith(icon('bed')) }) : icon('bed')),
          h('span', { class: 'ht-type-text' },
            h('b', {}, r.name), h('small', {}, [guests(r.capacity), r.beds, r.size ? `${fmtNum(r.size)} m²` : null].filter(Boolean).join(' · ')),
            h('span', { class: 'ht-type-price' }, h('b', {}, fmtMoney(r.price)), h('small', {}, t('la nuit', 'a night'))),
            h('span', { class: 'mg-row-tags' }, badge(rooms(r.rooms || 0), r.rooms ? 'grey' : 'warn'),
              r.onApp ? badge(t('Dans l’appli', 'In the app'), 'ok') : badge(t('Pas dans l’appli', 'Not in the app'), 'grey'), r.breakfast ? badge(t('Petit-déjeuner', 'Breakfast')) : null)));
      }))];
    },
  },
  rooms: {
    filters: [{ key: 'all', label: () => t('Toutes', 'All'), keep: () => true }, { key: 'dirty', label: () => t('À nettoyer', 'To clean'), keep: (r) => ['dirty', 'cleaning'].includes(r.state), alert: true },
      { key: 'out', label: () => t('Hors service', 'Out of order'), keep: (r) => r.state === 'out' }],
    tools: ({ base, load }) => h('button', { class: 'btn', type: 'button', onclick: () => seriesForm(base, load) }, icon('layers'), t('Ajouter une série', 'Add a series')),
    draw(rows, { refs, open }) {
      const types = new Map(refs('typeId').map((x) => [x.id, x.name]));
      const floors = new Map();
      for (const r of [...rows].sort(byName)) { const k = r.floor || ''; floors.set(k, [...(floors.get(k) || []), r]); }
      return [...floors].sort(([a], [b]) => a.localeCompare(b, 'fr', { numeric: true })).map(([floor, list]) => section(floor || t('Sans étage', 'No floor'), rooms(list.length),
        h('div', { class: 'ht-rooms' }, ...list.map((r) => {
          const go = open(r);
          return h(go ? 'button' : 'div', { class: `card ht-room ${r.state}`, type: go ? 'button' : null, onclick: go },
            h('b', {}, r.name), h('small', {}, types.get(r.typeId) || '—'), r.guest ? h('small', { class: 'ht-guest' }, icon('users'), r.guest) : null, stateBadge(r.state));
        }))));
    },
  },
  rates: {
    filters: [{ key: 'next', label: () => t('En cours et à venir', 'Current and upcoming'), keep: (r) => r.to >= serviceDay() }, { key: 'past', label: () => t('Passés', 'Past'), keep: (r) => r.to < serviceDay() }],
    draw(rows, { refs, open }) {
      const types = new Map(refs('typeId').map((x) => [x.id, x]));
      return [listRows([...rows].sort((a, b) => a.from.localeCompare(b.from) || byName(a, b)).map((r) => {
        const usual = types.get(r.typeId)?.price;
        return { lead: tile(icon('calendar')), title: r.name, sub: `${types.get(r.typeId)?.name || '—'} · ${t(`du ${fmtDate(r.from)} au ${fmtDate(r.to)}`, `${fmtDate(r.from)} to ${fmtDate(r.to)}`)}`,
          value: fmtMoney(r.price), note: usual ? t(`au lieu de ${fmtMoney(usual)}`, `instead of ${fmtMoney(usual)}`) : null, onclick: open(r) };
      }), { grid: true })];
    },
  },
  products: {
    start: { label: () => t('Commencer avec des services courants', 'Start with common services'), rows: () => [
      ['Petit-déjeuner', 'Breakfast', 'food', 5000], ['Blanchisserie (la pièce)', 'Laundry (per item)', 'service', 1000], ['Navette aéroport', 'Airport shuttle', 'service', 10000], ['Lit supplémentaire', 'Extra bed', 'service', 10000], ['Eau minérale', 'Mineral water', 'drink', 1000],
    ].map(([fr, en, kind, price]) => ({ name: t(fr, en), kind, price, available: true })) },
    draw(rows, { open }) {
      const KINDS = [['food', t('Repas', 'Meals'), 'kitchen'], ['drink', t('Boissons', 'Drinks'), 'cocktail'], ['service', t('Services', 'Services'), 'sparkle']];
      return KINDS.map(([k, title, ic]) => {
        const list = rows.filter((r) => (r.kind || 'service') === k).sort(byName);
        return list.length ? section(title, fmtNum(list.length), listRows(list.map((r) => ({ lead: tile(icon(ic)), title: r.name, tags: r.available ? null : badge(t('Pas proposé en ce moment', 'Not available now'), 'grey'), value: fmtMoney(r.price), onclick: open(r), tone: r.available ? '' : 'off' })), { grid: true })) : null;
      }).filter(Boolean);
    },
  },
};

/** "101 à 110": the rooms of a floor in one go. */
async function seriesForm(base, done) {
  let types = [];
  try { types = await get(`${base}/roomtypes`); } catch (err) { return toastError(err); }
  if (!types.length) return toast(t('Créez d’abord un type de chambre.', 'Create a room type first.'), 'err');
  const field = (label, el) => h('label', { class: 'field' }, h('span', { class: 'lbl' }, label), el);
  const type = h('select', {}, ...types.map((x) => h('option', { value: x.id }, x.name)));
  const first = h('input', { type: 'number', inputmode: 'numeric', min: 0, placeholder: '101' });
  const last = h('input', { type: 'number', inputmode: 'numeric', min: 0, placeholder: '110' });
  const floor = h('input', { maxlength: 60, autocomplete: 'off', placeholder: t('1er étage', '1st floor') });
  const save = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    save.disabled = true;
    try {
      const { made } = await post(`${base}/rooms/series`, { typeId: type.value, first: first.value === '' ? null : Number(first.value), last: last.value === '' ? null : Number(last.value), floor: floor.value.trim() });
      m.close();
      toast(t(`${rooms(made)} ${made > 1 ? 'ajoutées' : 'ajoutée'}`, `${rooms(made)} added`));
      done();
    } catch (err) { toastError(err); save.disabled = false; }
  } }, t('Ajouter', 'Add'));
  const m = openModal({ title: t('Ajouter une série de chambres', 'Add a series of rooms'), body: h('div', { class: 'form-grid' },
    field(t('Premier numéro', 'First number'), first), field(t('Dernier numéro', 'Last number'), last), field(t('Type de chambre', 'Room type'), type), field(t('Étage ou bâtiment', 'Floor or building'), floor)),
  actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), save] });
}
