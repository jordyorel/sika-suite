// "Mes établissements" (Premium): the owner's venues, adding one, switching, and comparing them.
import { get, post, state, t, lbl, fmtMoney, fmtNum } from '../core.js';
import { h, icon, pageHead, cardHead, loading, openModal, toast, toastError, clear } from '../ui.js';
import { hasFeature, lockedPage } from './subscription.js';
import { periodPicker } from './growth.js';
import { areaChart, dayMonth, daysBetween, hero, longDay, spark, trendChip } from './figures.js';

const LINES = 4; // lines drawn on the chart: the venues beyond keep their own curve on their card
const change = (now, before) => (before ? ((now - before) / before) * 100 : null);
const shift = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

export async function sitesPage({ content, go, refreshMeta }) {
  if (!hasFeature('multi_site')) return lockedPage(content, 'multi_site');
  const addBtn = h('button', { class: 'btn btn-primary', type: 'button', hidden: true, onclick: addSite }, icon('plus'), t('Ajouter un établissement', 'Add a venue'));
  const figures = h('div', { class: 'mg-stack' });
  const cards = h('div', { class: 'site-grid' }, loading());
  const types = state.meta.establishmentTypes || [];
  const compared = hasFeature('advanced_charts');
  const period = periodPicker(load);
  content.append(pageHead(t('Mes établissements', 'My venues'), addBtn), h('div', { class: 'mg-stack' }, compared ? period.node : null, figures, cards));

  async function switchTo(id) {
    try {
      await post(`/api/sites/${id}/switch`);
      await refreshMeta();
      toast(t('Établissement changé', 'Venue switched'));
      go('/app');
    } catch (err) { toastError(err); }
  }

  function addSite() {
    const name = h('input', { maxlength: 120 });
    const type = h('select', {}, ...types.map((x) => h('option', { value: x.id }, lbl(x.label))));
    const address = h('input', { maxlength: 300 });
    const field = (label, el) => h('label', { class: 'field' }, h('span', { class: 'lbl' }, label), el);
    const add = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
      add.disabled = true;
      try {
        await post('/api/sites', { name: name.value, establishmentType: type.value, address: address.value });
        m.close();
        toast(t('Établissement ajouté. Ouvrez-le pour le configurer.', 'Venue added. Open it to set it up.'));
        await refreshMeta();
        await load();
      } catch (err) { toastError(err); add.disabled = false; }
    } }, t('Ajouter', 'Add'));
    const m = openModal({ title: t('Ajouter un établissement', 'Add a venue'),
      body: h('div', { class: 'stack' }, field(t('Nom', 'Name'), name), field(t('Type', 'Type'), type), field(t('Adresse (facultatif)', 'Address (optional)'), address)),
      actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), add] });
  }

  /** A venue: its photo, its name, what it sold over the period, and the way in. */
  function siteCard(s, k, days, total) {
    const image = (key) => `/api/public/${s.module}/${s.id}/image/brand/${key}`;
    const colour = `c${Math.min(k, LINES) + 1}`;
    const fact = (label, value) => h('span', {}, h('small', {}, label), h('b', {}, value));
    const by = new Map((s.byDay || []).map((d) => [d.date, d.revenue]));
    return h('article', { class: `card site-card${s.current ? ' on' : ''}` },
      h('div', { class: `site-cover${s.hasCover ? '' : ' none'}` }, s.hasCover ? h('img', { src: image('cover'), alt: '', loading: 'lazy' }) : null,
        s.current ? h('span', { class: 'site-now' }, t('Ouvert en ce moment', 'Open now')) : null),
      h('div', { class: 'site-id' },
        h('span', { class: 'site-logo' }, s.hasLogo ? h('img', { src: image('logo'), alt: '' }) : (s.name || '?').replace(/^(le|la|les|l')\s*/i, '').slice(0, 1).toUpperCase()),
        h('span', {}, h('b', {}, s.name), h('small', {}, [lbl(types.find((x) => x.id === s.establishmentType)?.label), s.address].filter(Boolean).join(' · ')))),
      days ? [
        h('div', { class: 'site-sum' }, h('b', {}, fmtMoney(s.revenue)), trendChip(s.trend), h('small', {}, total ? t(`${Math.round((s.revenue / total) * 100)} % du total`, `${Math.round((s.revenue / total) * 100)}% of the total`) : '')),
        s.revenue ? spark(days.map((d) => by.get(d) || 0), colour) : h('span', { class: 'spark none' }),
        h('div', { class: 'site-facts' }, fact(t('Commandes', 'Orders'), fmtNum(s.orders)), fact(t('Panier moyen', 'Average ticket'), fmtMoney(s.avgTicket)), fact(t('Produit star', 'Star product'), s.top || '—')),
      ] : null,
      s.current ? h('a', { class: 'btn', href: '#/app' }, t('Tableau de bord', 'Dashboard')) : h('button', { class: 'btn btn-soft', type: 'button', onclick: () => switchTo(s.id) }, t('Ouvrir', 'Open')));
  }

  async function load() {
    try {
      const { from, to } = period;
      const size = daysBetween(from, to).length;
      const [list, now, before] = await Promise.all([get('/api/sites'),
        compared ? get(`/api/sites/compare?from=${from}&to=${to}`) : null,
        compared ? get(`/api/sites/compare?from=${shift(from, -size)}&to=${shift(from, -1)}`) : null]);
      if (from !== period.from || to !== period.to) return; // another period was picked meanwhile
      addBtn.hidden = !list.canAdd;
      if (!now) { clear(cards).append(...list.sites.map((s, k) => siteCard(s, k))); return; }
      const old = new Map(before.sites.map((s) => [s.id, s]));
      const sites = now.sites.map((s) => ({ ...s, trend: change(s.revenue, old.get(s.id)?.revenue) }));
      const sum = (rows, key) => rows.reduce((n, s) => n + s[key], 0);
      const [total, orders] = [sum(sites, 'revenue'), sum(sites, 'orders')];
      const days = daysBetween(from, to);
      const daily = sites.map((s) => { const by = new Map(s.byDay.map((d) => [d.date, d.revenue])); return days.map((d) => by.get(d) || 0); });
      const several = sites.length > 1;
      clear(figures).append(
        hero({
          label: several ? t('Ventes de tous mes établissements', 'Sales of all my venues') : t('Ventes', 'Sales'), value: fmtMoney(total),
          trend: change(total, sum(before.sites, 'revenue')), note: sum(before.sites, 'revenue') ? t('par rapport à la période d’avant', 'against the period before') : null,
          side: [{ label: t('Établissements', 'Venues'), value: sites.length }, { label: t('Commandes', 'Orders'), value: fmtNum(orders) }, { label: t('Panier moyen', 'Average ticket'), value: fmtMoney(orders ? Math.round(total / orders) : 0) }],
        }),
        total && days.length > 1 ? h('div', { class: 'card' }, cardHead('trend', t('Ventes par jour', 'Sales by day')),
          areaChart(days.map((d, i) => ({ label: dayMonth(d), title: longDay(d), value: daily[0][i] })), { name: sites[0].name, height: 230, others: sites.slice(1, LINES).map((s, k) => ({ name: s.name, values: daily[k + 1] })) })) : '');
      clear(cards).append(...sites.map((s, k) => siteCard(s, k, days, several ? total : 0)));
    } catch (err) { toastError(err); }
  }

  await load();
}
