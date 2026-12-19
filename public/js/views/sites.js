// "Mes établissements" (Premium): the owner's venues, adding one, switching, and comparing them.
import { get, post, state, t, lbl, fmtMoney, isoDay } from '../core.js';
import { h, icon, pageHead, kpi, badge, empty, loading, toast, toastError, clear, table } from '../ui.js';
import { hasFeature, lockedPage } from './subscription.js';
import { lineChart, periodPicker } from './growth.js';

export async function sitesPage({ content, go, refreshMeta }) {
  if (!hasFeature('multi_site')) return lockedPage(content, 'multi_site');
  const listCard = h('div', { class: 'card' }, loading());
  const compareCard = h('div', { class: 'stack' });
  const types = state.meta.establishmentTypes || [];
  content.append(pageHead(t('Mes établissements', 'My venues'),
    t('Gérez plusieurs restaurants, bars ou lounges avec un seul compte et une seule offre.', 'Run several restaurants, bars or lounges with one account and one plan.')),
  listCard, compareCard);

  async function switchTo(id) {
    try {
      await post(`/api/sites/${id}/switch`);
      await refreshMeta();
      toast(t('Établissement changé', 'Venue switched'));
      go('/app');
    } catch (err) { toastError(err); }
  }

  async function loadList() {
    try {
      const d = await get('/api/sites');
      const name = h('input', { placeholder: t('Nom du nouvel établissement', 'New venue name'), maxlength: 120 });
      const type = h('select', { 'aria-label': t('Type', 'Type') }, ...types.map((x) => h('option', { value: x.id }, lbl(x.label))));
      const address = h('input', { placeholder: t('Adresse (facultatif)', 'Address (optional)'), maxlength: 300 });
      const add = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
        add.disabled = true;
        try {
          await post('/api/sites', { name: name.value, establishmentType: type.value, address: address.value });
          toast(t('Établissement ajouté. Choisissez-le pour le configurer (menu, tables, équipe).', 'Venue added. Switch to it to set it up (menu, tables, team).'));
          await refreshMeta();
          await loadList();
        } catch (err) { toastError(err); add.disabled = false; }
      } }, icon('plus'), t('Ajouter', 'Add'));
      clear(listCard).append(
        h('div', { class: 'card-head' }, h('h3', {}, t(`${d.sites.length} établissement${d.sites.length > 1 ? 's' : ''}`, `${d.sites.length} venue${d.sites.length > 1 ? 's' : ''}`))),
        table([
          { label: t('Nom', 'Name'), render: (s) => h('b', {}, s.name) },
          { label: t('Type', 'Type'), render: (s) => lbl(types.find((x) => x.id === s.establishmentType)?.label) },
          { label: t('Adresse', 'Address'), render: (s) => s.address || '—' },
          { label: '', className: 'right', render: (s) => (s.current ? badge(t('Ouvert en ce moment', 'Open now'), 'ok')
            : h('button', { class: 'btn btn-sm', type: 'button', onclick: () => switchTo(s.id) }, t('Ouvrir', 'Open'))) },
        ], d.sites),
        d.canAdd ? h('div', { class: 'period-row site-add mt' }, name, type, address, add) : null,
        h('p', { class: 'muted small' }, t('Chaque établissement a son menu, ses tables, ses QR codes, son équipe et sa caisse. L’offre est partagée.',
          'Each venue has its own menu, tables, QR codes, team and till. The plan is shared.')));
    } catch (err) { toastError(err); }
  }

  const period = periodPicker(loadCompare);
  async function loadCompare() {
    if (!hasFeature('advanced_charts')) return;
    try {
      const c = await get(`/api/sites/compare?from=${period.from}&to=${period.to}`);
      const days = [];
      for (let ts = Date.parse(`${c.from}T12:00:00Z`); ts <= Date.parse(`${c.to}T12:00:00Z`); ts += 864e5) days.push(new Date(ts).toISOString().slice(0, 10));
      const total = c.sites.reduce((a, s) => a + s.revenue, 0);
      clear(compareCard).append(
        h('div', { class: 'card stack' }, h('h3', {}, t('Comparer mes établissements', 'Compare my venues')), period.node),
        h('div', { class: 'kpis' }, kpi({ label: t('Total tous sites', 'All venues'), value: fmtMoney(total), iconName: 'building' }),
          ...c.sites.map((s) => kpi({ label: s.name, value: fmtMoney(s.revenue) }))),
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Ventes par jour', 'Sales by day'))),
          lineChart(c.sites.map((s) => {
            const by = new Map(s.byDay.map((d) => [d.date, d.revenue]));
            return { label: s.name, values: days.map((d) => by.get(d) || 0) };
          }), days.map((d) => d.slice(8)))),
        h('div', { class: 'card' }, table([
          { label: t('Établissement', 'Venue'), render: (s) => s.name },
          { label: t('Ventes', 'Sales'), className: 'right', render: (s) => fmtMoney(s.revenue) },
          { label: t('Part', 'Share'), className: 'right', render: (s) => (total ? `${Math.round((s.revenue / total) * 100)} %` : '—') },
          { label: t('Commandes', 'Orders'), className: 'right', render: (s) => s.orders },
          { label: t('Panier moyen', 'Avg ticket'), className: 'right', render: (s) => fmtMoney(s.avgTicket) },
          { label: t('Annulées', 'Cancelled'), className: 'right', render: (s) => s.cancelled },
          { label: t('Produit star', 'Star product'), render: (s) => s.top || '—' },
        ], c.sites)));
    } catch (err) { toastError(err); }
  }

  await loadList();
  await loadCompare();
}

export { isoDay };
