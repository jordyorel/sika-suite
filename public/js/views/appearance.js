// "Apparence": how the venue looks to its guests — guest page theme and printed QR codes,
// each theme drawn on the venue's own page, the real guest page in "Voir ma page", and the real QR card.
import { get, put, state, t } from '../core.js';
import { h, icon, pageHead, badge, openModal, clear, toast, toastError } from '../ui.js';
import { saveBar, phoneFrame } from './manage-parts.js';
import { PRESETS, FONTS, RADII, PATTERNS, themeVars, patternSample, isDark } from '../theme.js';
import { QR_DOTS, QR_CORNERS, QR_TEMPLATES, DEFAULT_QR_STYLE, QR_SCREEN, renderQrCard, loadImage, ensureFont } from '../qr-card.js';

const pick = (pair) => (Array.isArray(pair) ? t(pair[0], pair[1]) : pair);

/** Segmented control: options = [[value, label], ...]. */
export function segmented(options, value, onPick, aria) {
  const box = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': aria || '' });
  let current = value;
  const draw = () => clear(box).append(...options.map(([v, label]) =>
    h('button', { class: `seg${current === v ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(current === v),
      onclick: () => { current = v; draw(); onPick(v); } }, label)));
  draw();
  return box;
}

function colorField(label, value, onInput) {
  const swatch = h('input', { type: 'color', value, 'aria-label': label });
  const code = h('input', { type: 'text', value: value.toUpperCase(), maxlength: 7, spellcheck: 'false', class: 'ap-hex', 'aria-label': `${label} (hex)` });
  swatch.addEventListener('input', () => { code.value = swatch.value.toUpperCase(); onInput(swatch.value); });
  code.addEventListener('change', () => {
    const v = code.value.trim().replace(/^([^#])/, '#$1');
    if (/^#[0-9a-f]{6}$/i.test(v)) { swatch.value = v.toLowerCase(); code.value = v.toUpperCase(); onInput(v.toLowerCase()); } else code.value = swatch.value.toUpperCase();
  });
  const node = h('label', { class: 'ap-color' }, h('span', { class: 'ap-color-label' }, label), h('span', { class: 'ap-color-row' }, swatch, code));
  node.set = (v) => { swatch.value = v; code.value = v.toUpperCase(); };
  return node;
}

/** QR look controls, shared by this page and the "QR codes" page. Mutates `style`, then calls onChange(). */
export function qrStyleEditor(style, { hasLogo, onChange }) {
  const changed = () => onChange?.();
  const templates = h('div', { class: 'ap-templates' });
  const drawTemplates = () => clear(templates).append(...Object.entries(QR_TEMPLATES).map(([id, tpl]) =>
    h('button', { class: `ap-template${style.template === id ? ' on' : ''}`, type: 'button', 'aria-pressed': String(style.template === id),
      onclick: () => { style.template = id; drawTemplates(); changed(); } },
    h('span', { class: `ap-tpl-ico ap-tpl-${id}` }, h('i')), h('b', {}, pick(tpl.name)), h('small', {}, pick(tpl.hint)))));
  drawTemplates();

  const color2 = colorField(t('2e couleur du dégradé', 'Gradient 2nd colour'), style.color2 || '#6d28d9', (v) => { style.color2 = v; changed(); });
  color2.hidden = !style.gradient;
  const gradient = h('input', { type: 'checkbox', checked: !!style.gradient });
  gradient.addEventListener('change', () => { style.gradient = gradient.checked; color2.hidden = !gradient.checked; changed(); });
  const text = h('input', { type: 'text', maxlength: 80, value: style.text ?? '', placeholder: t('Texte sous le QR', 'Text under the QR') });
  text.addEventListener('input', () => { style.text = text.value; changed(); });
  const logo = h('input', { type: 'checkbox', checked: style.logo !== false && hasLogo, disabled: !hasLogo });
  logo.addEventListener('change', () => { style.logo = logo.checked; changed(); });

  return h('div', { class: 'stack ap-qr-editor' },
    h('div', { class: 'ap-block' }, h('h4', {}, t('Modèle à imprimer', 'Print template')), templates),
    h('div', { class: 'ap-block ap-two' },
      h('div', { class: 'field' }, h('span', { class: 'ap-color-label' }, t('Style des points', 'Dot style')),
        segmented(Object.entries(QR_DOTS).map(([v, l]) => [v, pick(l)]), style.dots, (v) => { style.dots = v; changed(); })),
      h('div', { class: 'field' }, h('span', { class: 'ap-color-label' }, t('Forme des coins', 'Corner shape')),
        segmented(Object.entries(QR_CORNERS).map(([v, l]) => [v, pick(l)]), style.corners, (v) => { style.corners = v; changed(); }))),
    h('div', { class: 'ap-block ap-colors' },
      colorField(t('Couleur du QR', 'QR colour'), style.color, (v) => { style.color = v; changed(); }),
      colorField(t('Couleur du cadre', 'Frame colour'), style.frame, (v) => { style.frame = v; changed(); }),
      color2),
    h('label', { class: 'check switch' }, gradient, h('span', {}, t('QR en dégradé de couleurs', 'Gradient QR'))),
    h('label', { class: 'field' }, h('span', { class: 'ap-color-label' }, t('Texte d’invitation', 'Call to action')), text),
    h('label', { class: 'check switch' }, logo, h('span', {}, hasLogo ? t('Logo au centre du QR', 'Logo in the middle of the QR')
      : t('Logo au centre (ajoutez d’abord un logo dans Mon établissement)', 'Logo in the middle (add a logo in My venue first)'))));
}

export async function appearancePage({ content, company, refreshMeta, query }) {
  const mod = company.modules?.[0] || 'restaurant';
  const theme = { ...company.theme };
  const qrStyle = { ...DEFAULT_QR_STYLE, ...company.qrStyle };
  const saved = JSON.stringify({ theme, qrStyle });
  let tab = 'page';
  let table = null;
  let logoImg = null;

  const viewBtn = h('button', { class: 'btn', type: 'button', onclick: () => viewPage() }, icon('eye'), t('Voir ma page', 'See my page'));
  const saveBtn = h('button', { class: 'btn btn-primary mg-save', type: 'button', onclick: save }, t('Enregistrer', 'Save'));
  content.append(pageHead(t('Apparence', 'Appearance'), viewBtn, saveBtn));

  try {
    const tables = await get(`/api/m/${mod}/qr-codes`);
    table = tables[0] || null;
  } catch { table = null; }
  const brand = (key) => `/api/public/${mod}/${company.id}/image/brand/${key}?v=${Date.now()}`;
  if (company.hasLogo) logoImg = await loadImage(brand('logo')).catch(() => null);
  if (!content.isConnected) return;

  // ---------- the real guest page, with the look being tried ----------
  function viewPage() {
    if (!table) return toast(t('Créez au moins une table pour voir la page client.', 'Create at least one table to see the guest page.'), 'err');
    const src = `/t/${mod}/${company.id}/${table.key}`;
    const { el, frame } = phoneFrame(src, t('Aperçu de la page client', 'Guest page preview'));
    const onReady = (e) => {
      if (e.origin === location.origin && e.source === frame.contentWindow && e.data?.type === 'sika-preview-ready') frame.contentWindow.postMessage({ type: 'sika-theme', theme }, location.origin);
    };
    window.addEventListener('message', onReady);
    openModal({ title: t('Votre page client', 'Your guest page'), body: h('div', { class: 'mg-view' }, el),
      actions: [h('a', { class: 'btn', href: src, target: '_blank', rel: 'noopener' }, icon('eye'), t('Ouvrir en grand', 'Open full size'))],
      onClose: () => window.removeEventListener('message', onReady) });
  }

  // ---------- printed QR ----------
  const qrImg = h('img', { class: 'ap-qr-img', alt: t('Aperçu du QR code', 'QR code preview') });
  const qrNote = h('p', { class: 'small muted ap-qr-note' });
  const qrPreview = h('aside', { class: 'ap-preview' }, h('div', { class: 'ap-qr-preview' }, qrImg, qrNote));
  let qrTimer = null;
  const drawQr = () => {
    clearTimeout(qrTimer);
    if (tab !== 'qr') return;
    qrTimer = setTimeout(async () => {
      const fontCss = await ensureFont(theme.font);
      const origin = (company.publicUrl || state.meta.publicUrl || location.origin).replace(/\/+$/, '');
      qrImg.src = renderQrCard({ url: `${origin}/t/${mod}/${company.id}/${table?.key || 'exemple'}`, venue: company.name,
        table: table?.name || '1', style: qrStyle, logo: logoImg, fontCss, scale: QR_SCREEN });
      qrImg.dataset.tpl = qrStyle.template;
      qrNote.textContent = `${pick(QR_TEMPLATES[qrStyle.template].name)} · ${t('impression', 'print')} ${QR_TEMPLATES[qrStyle.template].printWidth}`;
    }, 60);
  };

  // ---------- themes, each one drawn on the venue's own page ----------
  const cover = company.hasCover ? brand('cover') : '/img/slide-salle.jpg';
  const onlinePreset = () => JSON.parse(lastSaved).theme.preset;
  // The theme being adjusted keeps its place: its phone shows the changes as they are made.
  let base = PRESETS.some((p) => p.id === theme.preset) ? theme.preset : 'custom';
  let allThemes = false;
  const mini = (th) => {
    const { vars } = themeVars(th);
    const r = RADII[th.radius] || RADII.soft;
    return h('span', { class: 'mg-mini', style: { background: vars['--qr-bg'], backgroundImage: vars['--qr-pattern'] } },
      h('img', { src: cover, alt: '' }),
      h('b', { style: { color: vars['--ink'], fontFamily: vars['--qr-title-font'] } }, company.name),
      h('small', { style: { color: vars['--muted'] } }, company.hours || company.address || t('Votre établissement', 'Your venue')),
      h('span', {},
        h('i', { style: { background: vars['--accent'], color: vars['--on-accent'], borderRadius: r.btn } }, t('Commander', 'Order')),
        h('i', { style: { color: vars['--ink'], border: `1px solid ${vars['--line']}`, background: vars['--qr-surface'], borderRadius: r.btn } }, t('La carte', 'Menu'))));
  };
  const grid = h('div', { class: 'mg-themes' });
  const moreBtn = h('button', { class: 'btn', type: 'button', onclick: () => { allThemes = true; drawThemes(); } }, t(`Voir les ${PRESETS.length} thèmes`, `See all ${PRESETS.length} themes`));
  const drawThemes = () => {
    const mine = { id: 'custom', name: ['Votre thème', 'Your theme'], ...(base === 'custom' ? theme : JSON.parse(lastSaved).theme) };
    const list = [...(base === 'custom' || onlinePreset() === 'custom' ? [mine] : []), ...PRESETS];
    let shown = allThemes ? list : list.slice(0, 6);
    if (!allThemes && !shown.some((p) => p.id === base)) shown = [...shown.slice(0, 5), list.find((p) => p.id === base)];
    clear(grid).append(...shown.map((p) => {
      const on = p.id === base;
      const live = on && !themeDirty();
      const choose = () => {
        base = p.id;
        Object.assign(theme, { preset: p.id, primary: p.primary, secondary: p.secondary, background: p.background, font: p.font, radius: p.radius, pattern: p.pattern });
        drawControls(); changed();
      };
      return h('div', { class: `mg-theme${on ? ' on' : ''}` },
        h('button', { class: 'mg-theme-view', type: 'button', 'aria-pressed': String(on), 'aria-label': pick(p.name), onclick: () => { if (!on) choose(); } }, mini(on ? theme : p)),
        h('div', { class: 'mg-theme-foot' }, h('b', {}, pick(p.name)),
          live ? badge(t('En ligne', 'Live'), 'ok') : on ? badge(t('À enregistrer', 'To save'), 'warn')
            : h('button', { class: 'btn', type: 'button', onclick: choose }, t('Essayer', 'Try'))));
    }));
    moreBtn.hidden = allThemes;
    adjustTitle.textContent = t(`Ajuster « ${pick((list.find((p) => p.id === base) || mine).name)} »`, `Adjust “${pick((list.find((p) => p.id === base) || mine).name)}”`);
  };
  const themeDirty = () => JSON.stringify(theme) !== JSON.stringify(JSON.parse(lastSaved).theme);

  // ---------- fine tuning ----------
  const adjustTitle = h('h3');
  const changed = () => { drawThemes(); markDirty(); };
  const adjusted = () => { theme.preset = 'custom'; changed(); };
  const colors = {};
  const setColor = (k) => (v) => { theme[k] = v; drawSwatches(); drawShapes(); modeSeg.refresh(); adjusted(); };
  colors.primary = colorField(t('Autre couleur', 'Other colour'), theme.primary, setColor('primary'));
  colors.secondary = colorField(t('Couleur secondaire', 'Secondary colour'), theme.secondary, setColor('secondary'));
  colors.background = colorField(t('Fond de page', 'Page background'), theme.background, setColor('background'));

  const SWATCHES = [['#1F4A3C', t('vert', 'green')], ['#b45309', t('orange', 'orange')], ['#6d28d9', t('violet', 'violet')], ['#a87a22', t('or', 'gold')], ['#0369a1', t('bleu', 'blue')], ['#171717', t('noir', 'black')]];
  const swatches = h('div', { class: 'mg-swatches' });
  const drawSwatches = () => clear(swatches).append(...SWATCHES.map(([c, name]) => h('button', { type: 'button', style: { background: c, outlineColor: c },
    class: theme.primary.toLowerCase() === c.toLowerCase() ? 'on' : '', 'aria-pressed': String(theme.primary.toLowerCase() === c.toLowerCase()), 'aria-label': `${t('Couleur', 'Colour')} ${name}`,
    onclick: () => { colors.primary.set(c); setColor('primary')(c); } })));

  const modeSeg = h('div');
  modeSeg.refresh = () => clear(modeSeg).append(segmented([['light', t('Clair', 'Light')], ['dark', t('Sombre', 'Dark')]],
    isDark(theme.background) ? 'dark' : 'light', (v) => {
      theme.background = v === 'dark' ? '#24262d' : '#f6f5f9';
      colors.background.set(theme.background); drawShapes(); adjusted();
    }, t('Mode', 'Mode')));

  const fontGrid = h('div', { class: 'mg-fonts' });
  const drawFonts = () => clear(fontGrid).append(...Object.entries(FONTS).map(([id, f]) =>
    h('button', { class: theme.font === id ? 'on' : '', type: 'button', 'aria-pressed': String(theme.font === id),
      onclick: () => { theme.font = id; drawFonts(); adjusted(); } },
    h('span', { style: { fontFamily: f.css } }, 'Aa'), h('small', {}, f.label.replace(' Display', '').replace('Sika (Inter)', 'Sika')))));

  const radiusSeg = h('div');
  const patternGrid = h('div', { class: 'ap-patterns' });
  const drawShapes = () => {
    clear(radiusSeg).append(segmented(Object.entries(RADII).map(([v, r]) => [v, pick(r.label)]), theme.radius,
      (v) => { theme.radius = v; adjusted(); }, t('Boutons', 'Buttons')));
    clear(patternGrid).append(...Object.entries(PATTERNS).map(([id, label]) => {
      return h('button', { class: `ap-pattern${theme.pattern === id ? ' on' : ''}`, type: 'button', 'aria-pressed': String(theme.pattern === id),
        onclick: () => { theme.pattern = id; drawShapes(); adjusted(); } },
      h('i', { style: { backgroundColor: theme.background, backgroundImage: patternSample(theme, id) } }), h('small', {}, pick(label)));
    }));
  };

  function drawControls() {
    drawSwatches(); drawFonts(); drawShapes(); modeSeg.refresh();
    for (const k of ['primary', 'secondary', 'background']) colors[k].set(theme[k]);
  }

  const part = (label, ...body) => h('div', { class: 'mg-part' }, h('span', { class: 'ap-color-label' }, label), ...body);
  const pagePanel = h('div', { class: 'mg-stack' }, grid, h('div', { class: 'center' }, moreBtn),
    h('section', { class: 'card' }, h('div', { class: 'card-head' }, adjustTitle),
      h('div', { class: 'mg-adjust' },
        part(t('Couleur', 'Colour'), swatches),
        part(t('Police des titres', 'Heading font'), fontGrid),
        part(t('Boutons', 'Buttons'), radiusSeg)),
      h('details', { class: 'mg-more' }, h('summary', {}, icon('next'), t('Plus de réglages', 'More settings')),
        h('div', { class: 'mg-adjust' },
          part(t('Mode', 'Mode'), modeSeg),
          h('div', { class: 'ap-colors' }, colors.primary, colors.secondary, colors.background),
          part(t('Motif de fond', 'Background pattern'), patternGrid)))));

  // ---------- saving ----------
  let lastSaved = saved;
  const bar = saveBar({ button: saveBtn, onSave: save, onUndo: () => {
    Object.assign(theme, JSON.parse(lastSaved).theme); Object.assign(qrStyle, JSON.parse(lastSaved).qrStyle);
    base = PRESETS.some((p) => p.id === theme.preset) ? theme.preset : 'custom';
    render(); markDirty();
  } });
  function markDirty() { bar.set(JSON.stringify({ theme, qrStyle }) !== lastSaved); }
  async function save() {
    bar.busy(true);
    try {
      const sent = JSON.stringify({ theme, qrStyle });
      const updated = await put('/api/company', JSON.parse(sent));
      Object.assign(company, { theme: updated.theme, qrStyle: updated.qrStyle, accentColor: updated.accentColor });
      lastSaved = sent;
      if (theme.preset === 'custom') base = 'custom';
      drawThemes();
      toast(t('Apparence enregistrée : vos clients la voient dès maintenant.', 'Appearance saved: guests see it right away.'));
      refreshMeta?.().catch(() => {});
    } catch (err) { toastError(err); } finally { bar.busy(false); markDirty(); }
  }

  // ---------- layout ----------
  const tabs = h('div');
  const panel = h('div');
  function render() {
    clear(tabs).append(segmented([['page', t('Page client', 'Guest page')], ['qr', t('QR codes', 'QR codes')]], tab,
      (v) => { tab = v; render(); }, t('Section', 'Section')));
    drawControls(); drawThemes();
    clear(panel).append(tab === 'page' ? pagePanel : h('div', { class: 'ap-layout' },
      h('section', { class: 'card ap-controls' }, h('div', { class: 'card-head' }, h('h3', {}, t('QR codes des tables', 'Table QR codes')),
        h('a', { class: 'btn btn-sm btn-ghost', href: `#/app/${mod}/qr` }, icon('print'), t('Imprimer', 'Print'))),
      qrStyleEditor(qrStyle, { hasLogo: !!logoImg, onChange: () => { markDirty(); drawQr(); } })), qrPreview));
    drawQr();
  }
  content.append(tabs, panel, bar.el);
  render();
  markDirty();
  if (query?.voir) { history.replaceState(null, '', '#/admin/appearance'); viewPage(); }
}
