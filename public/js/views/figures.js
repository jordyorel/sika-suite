// The figures of the management screens, drawn the same way everywhere: the violet panel with the
// main amount, columns by day or by hour, key facts, payment methods, and the month to look at.
import { state, t, lbl, fmtMoney, fmtNum, serviceDay, METHOD_LABEL } from '../core.js';
import { h, icon, tile, kpiValue, clear } from '../ui.js';

const locale = () => (state.lang === 'en' ? 'en-GB' : 'fr-FR');
const capital = (s) => s[0].toUpperCase() + s.slice(1);
/** 319000 → "319k": for the axis and the top of a column. */
export const short = (n) => (n >= 1e6 ? `${fmtNum(Math.round(n / 1e5) / 10)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : fmtNum(Math.round(n)));
export const dayMonth = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }).replace('.', '');
export const longDay = (d) => capital(new Date(`${d}T12:00:00`).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }));
export const monthName = (m) => capital(new Date(`${m}-15T12:00:00`).toLocaleDateString(locale(), { month: 'long', year: 'numeric' }));
/** Every day from one date to the other, sold or not. */
export function daysBetween(a, b) {
  const out = [];
  for (let ts = Date.parse(`${a}T12:00:00Z`); ts <= Date.parse(`${b}T12:00:00Z`) && out.length < 400; ts += 864e5) out.push(new Date(ts).toISOString().slice(0, 10));
  return out;
}

/** ▲ 12 % in green, ▼ 8 % in red; nothing when there is nothing to compare with. */
export const trendChip = (pct) => (pct == null ? null
  : h('span', { class: `chip-trend ${pct >= 0 ? 'up' : 'down'}` }, `${pct >= 0 ? '▲' : '▼'} ${fmtNum(Math.abs(Math.round(pct)))} %`));

/**
 * The violet panel at the top of a screen: { label, value, trend, note, side, chart }.
 * side: [{ label, value, trend, href }], the figures that go with the main one.
 */
export function hero({ label, value, trend, note, side = [], chart }) {
  return h('section', { class: 'fig-hero' },
    h('div', { class: 'fig-top' },
      h('div', { class: 'fig-main' }, h('span', { class: 'fig-label' }, label), kpiValue(value),
        trend != null || note ? h('span', { class: 'fig-note' }, trendChip(trend), note) : null),
      side.filter(Boolean).length ? h('div', { class: 'fig-side' }, ...side.filter(Boolean).map((s) => h(s.href ? 'a' : 'div', { class: 'fig-item', href: s.href },
        h('span', { class: 'fig-label' }, s.label), h('span', { class: 'fig-item-value' }, kpiValue(s.value), trendChip(s.trend))))) : null),
    chart || null);
}

/** Small cards side by side: [{ icon, label, value, note, href, alert, share }]; share (0 to 1) draws a gauge. */
export const facts = (list) => h('div', { class: 'fig-facts' }, ...list.filter(Boolean).map((f) => h(f.href ? 'a' : 'div', { class: `card fig-fact${f.alert ? ' alert' : ''}`, href: f.href },
  tile(icon(f.icon), f.alert ? 'danger' : ''),
  h('span', { class: 'fig-fact-text' }, h('small', {}, f.label), h('b', { title: String(f.value) }, f.value), f.note ? h('small', {}, f.note) : null),
  f.share == null ? null : h('span', { class: 'fig-gauge' }, h('i', { style: { width: `${Math.min(1, f.share) * 100}%` } })))));

/** A round top for the axis: 319 000 → 400 000. */
function roundTop(max) {
  const p = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 3, 4, 5, 6, 8, 10].map((k) => k * p).find((v) => v >= max);
}
/**
 * Columns. rows: [{ label, title, values: [n, …] }] (or `value`); series: [{ name }] when there are two.
 * light: for the violet panel. The figures of a column show under the finger or the mouse.
 */
export function columns(rows, { series = null, format = fmtMoney, light = false, height = 190 } = {}) {
  const valuesOf = (r) => r.values || [r.value];
  const max = Math.max(0, ...rows.flatMap(valuesOf));
  const top = max > 0 ? roundTop(max) : 1;
  const step = rows.length > 12 ? Math.ceil(rows.length / 7) : 1;
  const best = rows.findIndex((r) => valuesOf(r)[0] === max);
  const tip = h('div', { class: 'cols-tip', hidden: true });
  const cols = rows.map((r, i) => h('div', { class: `cols-col${r.off ? ' off' : ''}` },
    h('div', { class: 'cols-bars' }, ...valuesOf(r).map((v, k) => h('i', { class: v > 0 ? `s${k + 1}` : 'none', style: { height: v > 0 ? `max(3px, ${(v / top) * 100}%)` : null } },
      !series && max > 0 && i === best ? h('b', {}, format === fmtMoney ? short(v) : format(v)) : null))),
    h('span', { class: 'cols-label' }, i % step === 0 ? r.label : '\u00a0')));
  const plot = h('div', { class: 'cols-plot' },
    max > 0 && !light ? h('div', { class: 'cols-axis', 'aria-hidden': 'true' }, ...[1, 0.5].map((k) => h('span', { style: { bottom: `${k * 100}%` } }, short(top * k)))) : null, ...cols, tip);
  const hide = () => { tip.hidden = true; cols.forEach((c) => c.classList.remove('on')); };
  const show = (e) => {
    const i = cols.findIndex((c) => { const b = c.getBoundingClientRect(); return e.clientX >= b.left - 2 && e.clientX <= b.right + 2; });
    if (i < 0) return hide();
    cols.forEach((c, k) => c.classList.toggle('on', k === i));
    clear(tip).append(h('small', {}, rows[i].title || rows[i].label), ...valuesOf(rows[i]).map((v, k) => h('span', {}, series ? [h('i', { class: `s${k + 1}` }), `${series[k].name} `] : null, h('b', {}, format(v)))));
    tip.hidden = false;
    const box = plot.getBoundingClientRect(); const c = cols[i].getBoundingClientRect(); const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(box.width - half, c.left - box.left + c.width / 2))}px`;
  };
  follow(plot, show, hide);
  const said = rows.filter((r) => valuesOf(r).some((v) => v > 0)).map((r) => `${r.title || r.label} : ${valuesOf(r).map((v, k) => (series ? `${series[k].name} ${format(v)}` : format(v))).join(', ')}`).join(' ; ');
  return h('div', { class: `cols${light ? ' light' : ''}${rows.length > 14 ? ' dense' : ''}`, style: { '--cols-h': `${height}px` } },
    series ? h('div', { class: 'cols-legend' }, ...series.map((s, k) => h('span', {}, h('i', { class: `s${k + 1}` }), s.name))) : null,
    h('div', { role: 'img', 'aria-label': said || t('Aucune vente', 'No sales') }, plot));
}

/**
 * Sales day by day as a line, the period before as a thin dashed one behind it.
 * rows: [{ label, title, value, before }]. The figures of a day show under the finger or the mouse.
 * others: [{ name, values }], more lines of the same kind (one per venue), each in its own colour.
 */
export function areaChart(rows, { height = 200, beforeName = '', name = '', others = [] } = {}) {
  const NS = 'http://www.w3.org/2000/svg';
  const W = 1000;
  const max = Math.max(0, ...rows.flatMap((r) => [r.value, r.before || 0]), ...others.flatMap((o) => o.values));
  const top = max > 0 ? roundTop(max) : 1;
  const x = (i) => (rows.length > 1 ? (i / (rows.length - 1)) * W : W / 2);
  const y = (v) => height - (v / top) * height;
  // Curved, but never above or below the days themselves.
  const path = (get) => rows.map((r, i) => {
    const [px, py] = [x(i), y(get(r, i))];
    if (!i) return `M${px} ${py}`;
    const mid = (x(i - 1) + px) / 2;
    return `C${mid} ${y(get(rows[i - 1], i - 1))} ${mid} ${py} ${px} ${py}`;
  }).join('');
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', rows.filter((r) => r.value).map((r) => `${r.title} : ${fmtMoney(r.value)}`).join(' ; ') || t('Aucune vente', 'No sales'));
  const draw = (cls, d) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('class', cls); p.setAttribute('d', d); svg.append(p); };
  const line = path((r) => r.value);
  draw('area', `${line}L${x(rows.length - 1)} ${height}L${x(0)} ${height}Z`);
  if (rows.some((r) => r.before)) draw('before', path((r) => r.before || 0));
  others.forEach((o, k) => draw(`line c${k + 2}`, path((r, i) => o.values[i] || 0)));
  draw('line', line);
  const at = (i) => ({ left: `${(x(i) / W) * 100}%`, top: `${(y(rows[i].value) / height) * 100}%` });
  const best = others.length ? -1 : rows.findIndex((r) => r.value === max && max > 0);
  const dot = h('i', { class: 'area-dot', hidden: true });
  const tip = h('div', { class: 'cols-tip', hidden: true });
  const plot = h('div', { class: 'area-plot', style: { height: `${height}px` } },
    ...[1, 0.5].map((k) => h('span', { class: 'area-axis', style: { top: `${(1 - k) * 100}%` } }, max > 0 ? short(top * k) : '')), svg,
    best >= 0 ? h('b', { class: `area-best${best / rows.length > 0.9 ? ' end' : best / rows.length < 0.1 ? ' start' : ''}`, style: at(best) }, short(max)) : null, dot, tip);
  const hide = () => { tip.hidden = true; dot.hidden = true; plot.classList.remove('on'); };
  const show = (e) => {
    const box = plot.getBoundingClientRect();
    const i = Math.max(0, Math.min(rows.length - 1, Math.round(((e.clientX - box.left) / box.width) * (rows.length - 1))));
    const r = rows[i];
    clear(tip).append(h('small', {}, r.title), h('span', {}, others.length ? [h('i', { class: 'c1' }), `${name} `] : null, h('b', {}, fmtMoney(r.value))),
      ...others.map((o, k) => h('span', {}, h('i', { class: `c${k + 2}` }), `${o.name} `, h('b', {}, fmtMoney(o.values[i] || 0)))), ...(r.before == null ? [] : [h('small', {}, `${beforeName} : ${fmtMoney(r.before)}`)]));
    Object.assign(dot.style, at(i));
    tip.hidden = false; dot.hidden = false; plot.classList.add('on');
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(box.width - half, (x(i) / W) * box.width))}px`;
  };
  follow(plot, show, hide);
  const step = Math.max(1, Math.ceil(rows.length / 6));
  return h('div', { class: 'area' },
    beforeName || others.length ? h('div', { class: 'area-legend' }, h('span', {}, h('i', {}), name), ...others.map((o, k) => h('span', {}, h('i', { class: `c${k + 2}` }), o.name)), beforeName ? h('span', {}, h('i', { class: 'before' }), beforeName) : null) : null,
    plot, h('div', { class: `area-labels${rows.length > 12 ? ' many' : ''}` }, ...rows.map((r, i) => (i % step === 0 && i <= rows.length - 1 - step / 2 ? h('span', { style: { left: `${(x(i) / W) * 100}%` } }, r.label) : null)).filter(Boolean)));
}

/** The same curve, tiny and without figures: the shape of a period in a card. */
export function spark(values, cls = 'c1') {
  const top = Math.max(1, ...values);
  const x = (i) => (values.length > 1 ? (i / (values.length - 1)) * 300 : 0);
  const y = (v) => 50 - (v / top) * 46;
  const line = values.map((v, i) => (i ? `C${(x(i - 1) + x(i)) / 2} ${y(values[i - 1])} ${(x(i - 1) + x(i)) / 2} ${y(v)} ${x(i)} ${y(v)}` : `M0 ${y(v)}`)).join('');
  const box = h('span', { class: `spark ${cls}`, 'aria-hidden': 'true' });
  box.innerHTML = `<svg viewBox="0 0 300 52" preserveAspectRatio="none"><path class="area" d="${line}L300 52L0 52Z"/><path class="line" d="${line}"/></svg>`;
  return box;
}

/** The mouse leaves: the figures go. The finger lifts: they stay, until a touch elsewhere. */
function follow(plot, show, hide) {
  plot.addEventListener('pointermove', show);
  plot.addEventListener('pointerdown', show);
  plot.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') { hide(); return; }
    const away = (ev) => { if (plot.contains(ev.target)) return; hide(); document.removeEventListener('pointerdown', away); };
    document.addEventListener('pointerdown', away);
  });
}

/** One bar cut in parts, then each part with its amount: [{ name, value }], the largest first. */
export function splitBar(rows, { max = 5 } = {}) {
  const sorted = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  const list = sorted.length > max ? [...sorted.slice(0, max - 1), { name: t('Autres', 'Others'), value: sorted.slice(max - 1).reduce((n, r) => n + r.value, 0) }] : sorted;
  const total = list.reduce((n, r) => n + r.value, 0) || 1;
  return h('div', { class: 'split' },
    h('div', { class: 'split-bar', 'aria-hidden': 'true' }, ...list.map((r, i) => h('i', { class: `v${i + 1}`, style: { flexGrow: String(r.value / total) } }))),
    h('div', { class: 'split-list' }, ...list.map((r, i) => h('div', {}, h('i', { class: `v${i + 1}` }), h('span', {}, r.name), h('b', {}, fmtMoney(r.value)), h('small', {}, `${Math.round((r.value / total) * 100)} %`)))));
}

/** A table seen from above, with its seats around it (12 drawn at most). */
export function tableShape(seats, cls = '') {
  const n = Math.max(1, Math.min(12, Number(seats) || 4));
  const ends = n > 6 ? 1 : 0;
  const side = n - ends * 2;
  const row = (k) => h('span', {}, ...Array.from({ length: k }, () => h('i', {})));
  return h('span', { class: `tshape ${cls}`.trim(), 'aria-hidden': 'true', style: { '--seats': Math.ceil(side / 2) } },
    row(Math.ceil(side / 2)), h('span', { class: 'tshape-mid' }, ends ? h('i', { class: 'end' }) : null, h('b', {}), ends ? h('i', { class: 'end' }) : null), row(Math.floor(side / 2)));
}

/* ---------- Payment methods, with their own mark ---------- */
const PAY = {
  mtn: { name: 'MTN MoMo', img: '/img/pay/mtn.jpg' }, airtel: { name: 'Airtel Money', img: '/img/pay/airtel.svg' }, cash: { img: '/img/pay/cash.svg' },
  mobile: { icon: 'mobile' }, card: { icon: 'wallet' }, transfer: { icon: 'doc' }, room: { icon: 'bed' },
};
/** [{ key: 'mtn' | 'cash' | …, value, note }]: mark, name, amount and share of the total. */
export function payMethods(rows) {
  const total = rows.reduce((s, r) => s + Math.max(0, r.value), 0) || 1;
  return h('div', { class: 'pay-list' }, ...rows.map((r) => {
    const p = PAY[r.key] || {};
    const share = (Math.max(0, r.value) / total) * 100;
    return h('div', { class: 'pay-row' }, tile(p.img ? h('img', { src: p.img, alt: '' }) : icon(p.icon || 'wallet'), 'pay'),
      h('span', { class: 'pay-name' }, h('b', {}, p.name || lbl(METHOD_LABEL[r.key]) || r.key), r.note ? h('small', {}, r.note) : null),
      h('span', { class: 'pay-sum' }, h('b', {}, fmtMoney(r.value)), h('small', {}, `${Math.round(share)} %`)),
      h('span', { class: 'fig-gauge' }, h('i', { style: { width: `${share}%` } })));
  }));
}

/** ‹ Décembre 2026 ›: never after the month under way. */
export function monthNav(value, onChange) {
  const last = serviceDay().slice(0, 7);
  const name = h('b', { 'aria-live': 'polite' });
  const go = (m) => { value = m; name.textContent = monthName(m); next.disabled = m >= last; };
  const move = (n) => () => {
    const [y, m] = value.split('-').map(Number);
    go(new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7));
    onChange(value);
  };
  const next = h('button', { class: 'btn acc-next', type: 'button', 'aria-label': t('Mois suivant', 'Next month'), onclick: move(1) }, icon('arrowLeft'));
  go(value);
  return { node: h('div', { class: 'toolbar acc-month' }, h('button', { class: 'btn', type: 'button', 'aria-label': t('Mois précédent', 'Previous month'), onclick: move(-1) }, icon('arrowLeft')), name, next),
    set: (m) => { go(m); onChange(m); } };
}
