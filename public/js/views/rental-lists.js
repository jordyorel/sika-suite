// How the lists of a vehicle rental are shown (crud.js, through lists.js): vehicles with their
// pictures and papers, drivers, maintenance days and extras.
import { state, t, lbl, fmtMoney, fmtNum, fmtDate } from '../core.js';
import { h, icon, badge, tile, listRows } from '../ui.js';
import { showPhone } from '../phone.js';

const byName = (a, b) => (a.name || '').localeCompare(b.name || '', 'fr', { numeric: true });

export const CAR_STATE = {
  ready: { fr: 'Prêt', en: 'Ready', tone: 'ok' }, dirty: { fr: 'À nettoyer', en: 'To clean', tone: 'warn' }, out: { fr: 'En panne', en: 'Broken down', tone: 'danger' },
};
export const carBadge = (v) => (v.client ? badge(t('Loué', 'Rented out')) : badge(lbl(CAR_STATE[v.state] || CAR_STATE.ready), (CAR_STATE[v.state] || CAR_STATE.ready).tone));
/** What is wrong with the papers of a vehicle, in words. */
export const paperBadges = (p = {}, more = {}) => [
  p.insurance === 'over' ? badge(t('Assurance finie', 'Insurance ended'), 'danger') : p.insurance === 'soon' ? badge(t(`Assurance bientôt finie${more.insuranceUntil ? ` (${fmtDate(more.insuranceUntil)})` : ''}`, 'Insurance ends soon'), 'warn') : null,
  p.inspection === 'over' ? badge(t('Contrôle technique fini', 'Inspection ended'), 'danger') : p.inspection === 'soon' ? badge(t(`Contrôle technique bientôt fini${more.inspectionUntil ? ` (${fmtDate(more.inspectionUntil)})` : ''}`, 'Inspection ends soon'), 'warn') : null,
].filter(Boolean);
const colorOf = (v) => { const o = state.meta.modules?.find?.((m) => m.id === 'rental')?.collections.vehicles.fields.find((x) => x.name === 'color')?.options.find((x) => x.v === v.color); return o && o.v !== 'other' ? lbl(o) : ''; };
/** Pictures of a vehicle, in order: the server numbers those that exist, whatever their field. */
export const carPhotos = (v) => ['photo', 'photo2', 'photo3'].filter((k) => v[k]?.hasData)
  .map((k, i) => ({ field: k, url: `/api/public/rental/${state.meta.company.id}/image/vehicle/${v.id}.${i + 1}?v=${encodeURIComponent(v.updatedAt || '')}` }));

export const RENTAL_LISTS = {
  vehicles: {
    filters: [{ key: 'all', label: () => t('Tous', 'All'), keep: () => true }, { key: 'out', label: () => t('Loués', 'Rented out'), keep: (v) => !!v.client },
      { key: 'papers', label: () => t('Papiers à renouveler', 'Papers to renew'), keep: (v) => !!(v.papers?.insurance || v.papers?.inspection), alert: true },
      { key: 'plates', label: () => t('Sans immatriculation', 'Without a plate'), keep: (v) => !v.plate, alert: true }],
    draw(rows, { open }) {
      return [h('div', { class: 'ht-types' }, ...[...rows].sort(byName).map((v) => {
        const go = open(v);
        const pic = carPhotos(v)[0];
        const day = Math.min(...[v.priceSelf, v.priceDriver].filter((x) => x > 0));
        return h(go ? 'button' : 'div', { class: 'card ht-type', type: go ? 'button' : null, onclick: go },
          h('span', { class: 'ht-type-pic' }, pic ? h('img', { src: pic.url, alt: '', loading: 'lazy', onerror: (e) => e.target.replaceWith(icon('car')) }) : icon('car')),
          h('span', { class: 'ht-type-text' },
            h('b', {}, v.name), h('small', {}, [v.plate, v.trim, v.year, colorOf(v), t(`${v.seats} places`, `${v.seats} seats`)].filter(Boolean).join(' · ')),
            h('span', { class: 'ht-type-price' }, h('b', {}, fmtMoney(day)), h('small', {}, v.priceSelf > 0 ? t('par jour', 'a day') : t('par jour, avec chauffeur', 'a day, with a driver'))),
            h('span', { class: 'mg-row-tags' }, carBadge(v), ...paperBadges(v.papers), !v.plate ? badge(t('Immatriculation à compléter', 'Plate missing'), 'warn') : null, !v.insuranceUntil ? badge(t('Assurance à renseigner', 'Insurance date missing'), 'warn') : null,
              v.onApp && v.plate && v.insuranceUntil && v.papers?.insurance !== 'over' && v.papers?.inspection !== 'over' ? badge(t('Dans l’appli', 'In the app'), 'ok') : badge(t('Pas dans l’appli', 'Not in the app'), 'grey'))));
      }))];
    },
  },
  drivers: {
    draw(rows, { open }) {
      return [listRows([...rows].sort(byName).map((d) => ({ lead: tile(icon('users')), title: d.name, sub: [showPhone(d.phone), t(`permis ${d.licence}`, `licence ${d.licence}`)].join(' · '),
        tags: [d.with ? badge(t(`Avec ${d.with}`, `With ${d.with}`)) : null, d.licenceOver ? badge(t('Permis expiré', 'Licence expired'), 'danger') : null, d.active ? null : badge(t('Pas disponible', 'Not available'), 'grey')].filter(Boolean),
        onclick: open(d), tone: d.active ? '' : 'off' })), { grid: true })];
    },
  },
  upkeep: {
    draw(rows, { refs, open }) {
      const cars = new Map(refs('vehicleId').map((x) => [x.id, x]));
      return [listRows([...rows].sort((a, b) => b.from.localeCompare(a.from)).map((u) => ({ lead: tile(icon('gear')), title: cars.get(u.vehicleId)?.name || '—', sub: [cars.get(u.vehicleId)?.plate, u.reason].filter(Boolean).join(' · '),
        value: u.from === u.to ? fmtDate(u.from) : t(`du ${fmtDate(u.from)} au ${fmtDate(u.to)}`, `${fmtDate(u.from)} to ${fmtDate(u.to)}`), onclick: open(u) })), { grid: true })];
    },
  },
  products: {
    start: { label: () => t('Suppléments courants', 'Common extras'), rows: () => [
      ['Siège enfant', 'Child seat', 5000], ['Nettoyage complet', 'Full cleaning', 10000], ['Livraison du véhicule en ville', 'Delivery in the city', 5000],
    ].map(([fr, en, price]) => ({ name: t(fr, en), price, available: true })) },
    draw(rows, { open }) {
      return [listRows([...rows].sort(byName).map((r) => ({ lead: tile(icon('sparkle')), title: r.name, tags: r.available ? null : badge(t('Pas proposé en ce moment', 'Not available now'), 'grey'), value: fmtMoney(r.price), onclick: open(r), tone: r.available ? '' : 'off' })), { grid: true })];
    },
  },
};
export const kmText = (n) => `${fmtNum(n)} km`;
