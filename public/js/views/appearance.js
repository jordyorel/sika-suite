// "Apparence": how the venue looks to its guests — guest page theme and printed QR codes,
// with a live preview (the real guest page in a phone frame, and the real QR card).
import { get, put, state, t } from '../core.js';
import { h, icon, pageHead, clear, toast, toastError } from '../ui.js';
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

export async function appearancePage({ content, company, refreshMeta }) {
  const mod = company.modules?.[0] || 'restaurant';
  const theme = { ...company.theme };
  const qrStyle = { ...DEFAULT_QR_STYLE, ...company.qrStyle };
  const saved = JSON.stringify({ theme, qrStyle });
  let tab = 'page';
  let table = null;
  let logoImg = null;

  content.append(pageHead(t('Apparence', 'Appearance'),
    t('Les couleurs, la police et le style de votre page client et de vos QR codes. L’aperçu change en direct.',
      'Colours, font and style of your guest page and QR codes. The preview updates live.')));

  try {
    const tables = await get(`/api/m/${mod}/qr-codes`);
    table = tables[0] || null;
  } catch { table = null; }
  if (company.hasLogo) logoImg = await loadImage(`/api/public/${mod}/${company.id}/image/brand/logo?v=${Date.now()}`).catch(() => null);

  // ---------- preview ----------
  const frame = table ? h('iframe', { class: 'ap-phone-screen', title: t('Aperçu de la page client', 'Guest page preview'),
    src: `/t/${mod}/${company.id}/${table.key}` }) : null;
  const sendTheme = () => frame?.contentWindow?.postMessage({ type: 'sika-theme', theme }, location.origin);
  // The guest page says when it listens; `isConnected` is false once this screen is left.
  const onReady = (e) => {
    if (!content.isConnected) return window.removeEventListener('message', onReady);
    if (e.origin === location.origin && e.source === frame?.contentWindow && e.data?.type === 'sika-preview-ready') sendTheme();
  };
  if (frame) window.addEventListener('message', onReady);
  const phone = h('div', { class: 'ap-phone' }, h('div', { class: 'ap-phone-notch' }),
    frame || h('div', { class: 'ap-phone-empty' }, icon('table'), h('p', {}, t('Créez au moins une table pour voir l’aperçu de la page client.', 'Create at least one table to preview the guest page.'))));
  const qrImg = h('img', { class: 'ap-qr-img', alt: t('Aperçu du QR code', 'QR code preview') });
  const qrNote = h('p', { class: 'small muted ap-qr-note' });
  const qrPreview = h('div', { class: 'ap-qr-preview' }, qrImg, qrNote);
  let qrTimer = null;
  const drawQr = () => {
    clearTimeout(qrTimer);
    qrTimer = setTimeout(async () => {
      const fontCss = await ensureFont(theme.font);
      const origin = (company.publicUrl || state.meta.publicUrl || location.origin).replace(/\/+$/, '');
      qrImg.src = renderQrCard({ url: `${origin}/t/${mod}/${company.id}/${table?.key || 'exemple'}`, venue: company.name,
        table: table?.name || '1', style: qrStyle, logo: logoImg, fontCss, scale: QR_SCREEN });
      qrImg.dataset.tpl = qrStyle.template;
      qrNote.textContent = `${pick(QR_TEMPLATES[qrStyle.template].name)} · ${t('impression', 'print')} ${QR_TEMPLATES[qrStyle.template].printWidth}`;
    }, 60);
  };
  const previewBox = h('aside', { class: 'ap-preview' });
  // Both previews stay in the page: taken out and put back, the guest page would load all over again.
  const previewHead = h('div', { class: 'ap-preview-head' });
  previewBox.append(previewHead, phone, qrPreview);
  const drawPreview = () => {
    clear(previewHead).append(...[h('b', {}, tab === 'page' ? t('Aperçu sur téléphone', 'Phone preview') : t('Aperçu du QR', 'QR preview')),
      tab === 'page' && table ? h('a', { class: 'btn btn-sm btn-ghost', href: frame.src, target: '_blank', rel: 'noopener' }, icon('eye'), t('Ouvrir', 'Open')) : null].filter(Boolean));
    phone.hidden = tab !== 'page';
    qrPreview.hidden = tab === 'page';
  };

  // ---------- guest page controls ----------
  const changed = () => { markDirty(); sendTheme(); drawQr(); };
  const presetGrid = h('div', { class: 'ap-presets' });
  const drawPresets = () => clear(presetGrid).append(...PRESETS.map((p) => {
    const { vars } = themeVars(p);
    const on = theme.preset === p.id;
    return h('button', { class: `ap-preset${on ? ' on' : ''}`, type: 'button', 'aria-pressed': String(on), onclick: () => {
      Object.assign(theme, { preset: p.id, primary: p.primary, secondary: p.secondary, background: p.background, font: p.font, radius: p.radius, pattern: p.pattern });
      drawControls(); changed();
    } },
    h('span', { class: 'ap-preset-mock', style: { background: p.background, backgroundImage: vars['--qr-pattern'] } },
      h('i', { class: 'ap-mock-hero', style: { background: `linear-gradient(135deg, ${p.primary}, ${vars['--hero-end']})` } }),
      h('i', { class: 'ap-mock-card', style: { background: vars['--qr-surface'], borderRadius: RADII[p.radius].btn === '999px' ? '10px' : RADII[p.radius].btn === '8px' ? '3px' : '7px' } },
        h('em', { style: { fontFamily: FONTS[p.font].css, color: vars['--ink'] } }, 'Aa'),
        h('u', { style: { background: p.primary } }), h('u', { style: { background: p.secondary, width: '30%' } }))),
    h('span', { class: 'ap-preset-name' }, pick(p.name)));
  }));

  const colors = {};
  const setColor = (k) => (v) => { theme[k] = v; theme.preset = 'custom'; drawPresets(); drawShapes(); modeSeg.refresh(); changed(); };
  colors.primary = colorField(t('Couleur principale', 'Main colour'), theme.primary, setColor('primary'));
  colors.secondary = colorField(t('Couleur secondaire', 'Secondary colour'), theme.secondary, setColor('secondary'));
  colors.background = colorField(t('Fond de page', 'Page background'), theme.background, setColor('background'));

  const modeSeg = h('div');
  modeSeg.refresh = () => clear(modeSeg).append(segmented([['light', t('Clair', 'Light')], ['dark', t('Sombre', 'Dark')]],
    isDark(theme.background) ? 'dark' : 'light', (v) => {
      theme.background = v === 'dark' ? '#121212' : '#f6f5f9';
      colors.background.set(theme.background); theme.preset = 'custom'; drawPresets(); drawShapes(); changed();
    }, t('Mode', 'Mode')));
  modeSeg.refresh();

  const fontGrid = h('div', { class: 'ap-fonts' });
  const drawFonts = () => clear(fontGrid).append(...Object.entries(FONTS).map(([id, f]) =>
    h('button', { class: `ap-font${theme.font === id ? ' on' : ''}`, type: 'button', 'aria-pressed': String(theme.font === id),
      onclick: () => { theme.font = id; theme.preset = 'custom'; drawFonts(); drawPresets(); changed(); } },
    h('span', { style: { fontFamily: f.css } }, company.name || 'Aa'), h('small', {}, f.label))));

  const radiusSeg = h('div');
  const patternGrid = h('div', { class: 'ap-patterns' });
  const drawShapes = () => {
    clear(radiusSeg).append(segmented(Object.entries(RADII).map(([v, r]) => [v, pick(r.label)]), theme.radius,
      (v) => { theme.radius = v; theme.preset = 'custom'; drawPresets(); changed(); }, t('Arrondi', 'Corners')));
    clear(patternGrid).append(...Object.entries(PATTERNS).map(([id, label]) => {
      return h('button', { class: `ap-pattern${theme.pattern === id ? ' on' : ''}`, type: 'button', 'aria-pressed': String(theme.pattern === id),
        onclick: () => { theme.pattern = id; theme.preset = 'custom'; drawShapes(); drawPresets(); changed(); } },
      h('i', { style: { backgroundColor: theme.background, backgroundImage: patternSample(theme, id) } }), h('small', {}, pick(label)));
    }));
  };

  function drawControls() {
    drawPresets(); drawFonts(); drawShapes(); modeSeg.refresh();
    for (const k of ['primary', 'secondary', 'background']) colors[k].set(theme[k]);
  }
  drawControls();

  const pagePanel = h('div', { class: 'stack' },
    h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Thèmes prêts', 'Ready-made themes'))),
      h('p', { class: 'small muted ap-lead' }, t('Un clic pour essayer. Vous pouvez ensuite tout ajuster.', 'One click to try. You can fine-tune everything afterwards.')),
      presetGrid),
    h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Couleurs', 'Colours')), modeSeg),
      h('div', { class: 'ap-colors' }, colors.primary, colors.secondary, colors.background),
      h('p', { class: 'small muted ap-lead' }, t('La couleur principale sert aux boutons, aux prix et au bandeau. Sur un fond sombre, les textes passent en clair automatiquement.',
        'The main colour is used for buttons, prices and the header. On a dark background, text turns light automatically.'))),
    h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Police des titres', 'Heading font'))), fontGrid),
    h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Formes et fond', 'Shapes and background'))),
      h('div', { class: 'ap-block' }, h('span', { class: 'ap-color-label' }, t('Boutons et cartes', 'Buttons and cards')), radiusSeg),
      h('div', { class: 'ap-block' }, h('span', { class: 'ap-color-label' }, t('Motif de fond', 'Background pattern')), patternGrid)));

  const qrPanel = h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('QR codes des tables', 'Table QR codes')),
    h('a', { class: 'btn btn-sm btn-ghost', href: `#/app/${mod}/qr` }, icon('print'), t('Imprimer', 'Print'))),
  qrStyleEditor(qrStyle, { hasLogo: !!logoImg, onChange: () => { markDirty(); drawQr(); } }));

  // ---------- save bar ----------
  const saveBtn = h('button', { class: 'btn btn-primary ap-save', type: 'button', onclick: save }, icon('check'), t('Enregistrer', 'Save'));
  const undoBtn = h('button', { class: 'btn ap-undo', type: 'button', onclick: () => {
    Object.assign(theme, JSON.parse(lastSaved).theme); Object.assign(qrStyle, JSON.parse(lastSaved).qrStyle);
    render(); sendTheme(); drawQr(); markDirty();
  } }, t('Annuler', 'Discard'));
  const status = h('div', { class: 'ap-save-text', role: 'status' });
  const bar = h('div', { class: 'ap-savebar' }, status, h('div', { class: 'ap-save-actions' }, undoBtn, saveBtn));
  let lastSaved = saved;
  function markDirty() {
    const dirty = JSON.stringify({ theme, qrStyle }) !== lastSaved;
    bar.classList.toggle('dirty', dirty);
    if (status.dataset.dirty === String(dirty)) return;
    status.dataset.dirty = String(dirty);
    clear(status).append(icon(dirty ? 'edit' : 'check'), h('span', {},
      h('b', {}, dirty ? t('Modifications non enregistrées', 'Unsaved changes') : t('Tout est enregistré', 'All changes saved')),
      h('small', {}, dirty ? t('Vos clients ne les voient pas encore.', 'Your guests don’t see them yet.') : t('C’est ce que vos clients voient.', 'This is what your guests see.'))));
  }
  async function save() {
    saveBtn.disabled = true;
    try {
      const updated = await put('/api/company', { theme, qrStyle });
      Object.assign(company, { theme: updated.theme, qrStyle: updated.qrStyle, accentColor: updated.accentColor });
      lastSaved = JSON.stringify({ theme, qrStyle });
      markDirty();
      toast(t('Apparence enregistrée : vos clients la voient dès maintenant.', 'Appearance saved: guests see it right away.'));
      refreshMeta?.().catch(() => {});
    } catch (err) { toastError(err); } finally { saveBtn.disabled = false; }
  }

  // ---------- layout ----------
  const tabs = h('div');
  const left = h('div', { class: 'stack ap-controls' });
  function render() {
    clear(tabs).append(segmented([['page', t('Page client', 'Guest page')], ['qr', t('QR codes', 'QR codes')]], tab,
      (v) => { tab = v; render(); }, t('Section', 'Section')));
    if (tab === 'page') drawControls();
    clear(left).append(tab === 'page' ? pagePanel : qrPanel);
    if (tab === 'qr') { clear(qrPanel).append(h('div', { class: 'card-head' }, h('h3', {}, t('QR codes des tables', 'Table QR codes')),
      h('a', { class: 'btn btn-sm btn-ghost', href: `#/app/${mod}/qr` }, icon('print'), t('Imprimer', 'Print'))),
    qrStyleEditor(qrStyle, { hasLogo: !!logoImg, onChange: () => { markDirty(); drawQr(); } })); }
    drawPreview();
    drawQr();
  }
  content.append(h('div', { class: 'ap-tabs' }, tabs), h('div', { class: 'ap-layout' }, left, previewBox), bar);
  render();
  markDirty();
}
