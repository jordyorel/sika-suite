// Generic collection screen: list, search, create/edit/delete, CSV export and attachments.
// Built entirely from the field definitions served by /api/meta.
import { get, post, put, del, t, lbl, state, fmtMoney, fmtDate, fmtDateTime } from '../core.js';
import { h, icon, pageHead, table, badge, openModal, confirmDialog, formFor, readFileField, readImageField, toast, toastError, download, empty, loading, clear, csvEscape } from '../ui.js';
import { listOf } from './lists.js';
import { roomPhotos } from './hotel-lists.js';
import { carPhotos } from './rental-lists.js';

const MONEY = new Set(['price', 'amount', 'total', 'tax', 'subtotal', 'salary', 'ticketPrice', 'minSpend', 'unitCost', 'revenue']);
const EXTRA_LABELS = {
  customName: { fr: 'Client', en: 'Customer' },
  createdAt: { fr: 'Créée le', en: 'Created' },
  sortOrder: { fr: 'Ordre', en: 'Order' },
  stockLeft: { fr: 'Stock', en: 'Stock' },
  usedBy: { fr: 'Article de la carte', en: 'Menu item' },
};
const TONES = {
  active: 'ok', planned: '', ongoing: 'ok', finished: 'grey', cancelled: 'danger', left: 'grey', leave: 'warn',
  pending: 'warn', confirmed: 'ok', arrived: 'ok', no_show: 'grey', draft: 'grey', sent: '', paid: 'ok', overdue: 'danger', available: 'ok',
};

export const recordName = (rec) => rec.name || rec.title || rec.label || rec.number || rec.id;

export async function crudPage({ content, mod, page, ctl }) {
  const def = mod.collections[page];
  const base = `/api/m/${mod.id}/${page}`;
  const canWrite = !!def.canWrite;
  const fieldByName = Object.fromEntries(def.fields.map((f) => [f.name, f]));
  const columns = (def.list && def.list.length ? def.list : def.fields.slice(0, 4).map((f) => f.name))
    .filter((name) => name !== 'stockLeft' || !mod.collections.stock?.locked);

  // Reference lookups (e.g. product → category name)
  const refMaps = {};
  const refOptions = {};
  const refRows = {};
  let products = null; // how many articles each category holds
  let stockQty = new Map(); // stock item → quantity left
  async function loadRefs() {
    const refFields = def.fields.filter((f) => f.type === 'ref' && f.ref);
    await Promise.all(refFields.map(async (f) => {
      const target = mod.collections[f.ref];
      if (!target?.canRead) return;
      const list = await get(`/api/m/${mod.id}/${f.ref}`);
      refRows[f.name] = list;
      if (f.ref === 'stock') stockQty = new Map(list.map((r) => [r.id, r.qty]));
      refMaps[f.name] = new Map(list.map((r) => [r.id, recordName(r)]));
      refOptions[f.name] = list.map((r) => ({ id: r.id, name: recordName(r) })).sort((a, b) => a.name.localeCompare(b.name));
    }));
    if (page === 'categories' && mod.collections.products?.canRead) products = await get(`/api/m/${mod.id}/products`).catch(() => null);
  }

  const colLabel = (name) => (fieldByName[name] ? lbl(fieldByName[name].label) : lbl(EXTRA_LABELS[name]) || name);

  function cell(rec, name) {
    const f = fieldByName[name];
    const value = rec[name];
    if (name === 'createdAt') return fmtDateTime(value);
    if (name === 'customName') return value || '—';
    if (name === 'stockLeft') return value == null ? badge(t('Non suivi', 'Not followed'), 'grey') : value < 1 ? badge(t('Épuisé', 'Sold out'), 'danger') : String(value);
    if (name === 'usedBy') return value?.length ? value.join(', ') : badge(t('Relié à aucun article', 'Linked to no item'), 'warn');
    if (!f) return MONEY.has(name) && typeof value === 'number' ? fmtMoney(value) : (value ?? '—');
    if (value === null || value === undefined || value === '') return '—';
    switch (f.type) {
      case 'ref': return refMaps[name]?.get(value) || '—';
      case 'bool': return badge(value ? t('Oui', 'Yes') : t('Non', 'No'), value ? 'ok' : 'grey');
      case 'select': {
        const opt = (f.options || []).find((o) => o.v === value);
        const text = opt ? lbl(opt) : value;
        return TONES[value] !== undefined ? badge(text, TONES[value]) : text;
      }
      case 'date': return fmtDate(value);
      case 'number':
        if (MONEY.has(name)) return fmtMoney(value);
        if (name === 'qty' && rec.qty <= (rec.minQty || 0)) {
          return h('span', {}, value, ' ', badge(rec.qty > 0 ? t('Stock bas', 'Low stock') : t('Épuisé', 'Sold out'), 'danger'));
        }
        return value;
      case 'file':
        return value?.hasData ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => downloadFile(rec.id) }, icon('doc'), value.name) : '—';
      default:
        return String(value);
    }
  }

  async function downloadFile(id) {
    try {
      const full = await get(`${base}/${id}`);
      if (!full.file?.data) return;
      const a = h('a', { href: full.file.data, download: full.file.name || 'document' });
      document.body.append(a);
      a.click();
      a.remove();
    } catch (err) { toastError(err); }
  }

  // ---- layout -----------------------------------------------------------------------
  let search = '';
  let rows = [];
  const countEl = h('span', { class: 'muted small' });
  const listHost = h('div', {}, loading());
  const searchInput = h('input', { type: 'search', placeholder: t('Rechercher…', 'Search…'), 'aria-label': t('Rechercher', 'Search') });
  let timer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { search = searchInput.value.trim(); load(); }, 250);
  });

  const addButton = canWrite ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openForm(null) }, icon('plus'), t('Ajouter', 'Add')) : null;
  const exportBtn = h('button', { class: 'btn', type: 'button', onclick: exportCsv }, icon('doc'), t('Exporter CSV', 'Export CSV'));

  const view = listOf(mod.id, page);
  let filter = view?.filters?.[0].key;
  const chips = h('div', { class: 'segmented' });
  content.append(pageHead(lbl(def.label), exportBtn, canWrite && view?.tools ? view.tools({ base: `/api/m/${mod.id}`, load }) : null, addButton));
  if (view) {
    content.append(h('div', { class: 'mg-stack' },
      h('div', { class: 'mg-tools' }, h('div', { class: 'search' }, icon('search'), searchInput), view.filters ? chips : countEl), listHost));
  } else {
    content.append(h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('div', { class: 'search' }, icon('search'), searchInput),
        countEl),
      listHost));
  }

  /** The screen of a collection that has its own look (lists.js). */
  function renderView() {
    const list = view.filters ? rows.filter(view.filters.find((f) => f.key === filter).keep) : rows;
    if (view.filters) {
      clear(chips).append(...view.filters.map((f) => {
        const n = rows.filter(f.keep).length;
        return h('button', { class: `seg${f.key === filter ? ' on' : ''}${f.alert && n ? ' alert' : ''}`, type: 'button', 'aria-pressed': String(f.key === filter), onclick: () => { filter = f.key; renderView(); } }, f.label(), h('small', {}, String(n)));
      }));
    }
    if (!list.length) {
      const none = empty(search ? t('Aucun résultat pour cette recherche.', 'No results for this search.') : rows.length ? t('Rien ici.', 'Nothing here.') : t('Aucun élément pour l’instant.', 'Nothing here yet.'), search ? 'search' : 'box');
      if (canWrite && !search && !rows.length) none.append(h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openForm(null) }, icon('plus'), t('Créer le premier', 'Create the first')),
        view.start ? h('button', { class: 'btn', type: 'button', onclick: (e) => addSamples(e.currentTarget) }, icon('sparkle'), view.start.label()) : '');
      clear(listHost).append(h('div', { class: 'card' }, none));
      return;
    }
    clear(listHost).append(h('div', { class: 'mg-stack' }, ...view.draw(list, {
      products, productImage, stock: !mod.collections.stock?.locked, image: photoUrl, field: (name) => fieldByName[name], refs: (name) => refRows[name] || [],
      open: (r) => (canWrite ? () => openForm(r) : null), answer: canWrite ? answerBooking : null,
    }, filter)));
  }
  /** The venue says yes or no to a table asked for; the guest reads the answer in the Sika app. */
  async function answerBooking(r, status, btn) {
    if (status === 'cancelled') {
      const ok = await confirmDialog(t(`Refuser la réservation de ${r.name} ?`, `Decline the booking of ${r.name}?`) + (r.source === 'app' ? ` ${t('Le client le verra dans son appli.', 'The guest will see it in their app.')}` : ''), { okLabel: t('Refuser', 'Decline') });
      if (!ok) return;
    }
    btn.disabled = true;
    try {
      // The guest may have cancelled since the list was read: their word is not undone.
      const now = await get(`${base}/${r.id}`);
      if (now.status !== 'pending') toast(now.cancelledByGuest ? t('Le client vient d’annuler sa demande', 'The guest just cancelled their request') : t('Quelqu’un a déjà répondu', 'Someone already answered'));
      else {
        await put(`${base}/${r.id}`, { status });
        toast(status === 'confirmed' ? t('Réservation confirmée', 'Booking confirmed') : t('Réservation refusée', 'Booking declined'));
      }
      await load();
    } catch (err) { toastError(err); btn.disabled = false; }
  }
  /** An empty list filled in one tap; every line can then be corrected or deleted. */
  async function addSamples(btn) {
    btn.disabled = true;
    try {
      for (const r of view.start.rows()) await post(base, r);
      toast(t('Liste ajoutée. Touchez une ligne pour la corriger.', 'List added. Tap a line to correct it.'));
    } catch (err) { toastError(err); }
    load();
  }
  const productImage = (r) => `/api/public/${mod.id}/${state.meta.company.id}/image/product/${r.id}?v=${encodeURIComponent(r.updatedAt || '')}`;
  const photoUrl = (r) => `/api/public/${mod.id}/${state.meta.company.id}/image/${page === 'events' ? 'event' : 'product'}/${r.id}?v=${encodeURIComponent(r.updatedAt || '')}`;

  function renderList() {
    countEl.textContent = `${rows.length} ${rows.length > 1 ? t('éléments', 'items') : t('élément', 'item')}`;
    if (view) return renderView();
    if (!rows.length) {
      clear(listHost).append(empty(search ? t('Aucun résultat pour cette recherche.', 'No results for this search.') : t('Aucun élément pour l’instant.', 'Nothing here yet.'), 'box'));
      if (canWrite && !search) listHost.append(h('div', { class: 'center' }, h('button', { class: 'btn btn-primary', onclick: () => openForm(null) }, icon('plus'), t('Créer le premier', 'Create the first'))));
      return;
    }
    const cols = columns.map((name) => ({ label: colLabel(name), className: fieldByName[name]?.type === 'number' ? 'right' : '', render: (r) => cell(r, name) }));
    if (canWrite) {
      cols.push({
        label: '', className: 'right',
        render: (r) => h('div', { class: 'row-actions' },
          h('button', { class: 'icon-btn', type: 'button', title: t('Modifier', 'Edit'), 'aria-label': t('Modifier', 'Edit'), onclick: () => openForm(r) }, icon('edit')),
          h('button', { class: 'icon-btn', type: 'button', title: t('Supprimer', 'Delete'), 'aria-label': t('Supprimer', 'Delete'), onclick: () => removeRow(r) }, icon('trash'))),
      });
    }
    const lowStock = (r) => (page === 'stock' && r.qty <= (r.minQty || 0) ? 'row-alert' : '');
    clear(listHost).append(table(cols, rows, { rowClass: lowStock, rowKey: (r) => r.id }));
  }

  async function load({ quiet = false } = {}) {
    try {
      const next = await get(`${base}${search ? `?q=${encodeURIComponent(search)}` : ''}`);
      if (quiet && JSON.stringify(next) === JSON.stringify(rows)) return;
      rows = next;
      renderList();
    } catch (err) {
      if (quiet) return; // no network: what is on screen stays
      clear(listHost).append(empty(err.message));
    }
  }

  function exportCsv() {
    const headers = [...columns.map(colLabel)];
    const lines = [headers.map(csvEscape).join(',')];
    for (const r of rows) {
      lines.push(columns.map((name) => {
        const f = fieldByName[name];
        let v = r[name];
        if (f?.type === 'ref') v = refMaps[name]?.get(v) || '';
        if (f?.type === 'select') v = (f.options || []).find((o) => o.v === v) ? lbl(f.options.find((o) => o.v === v)) : v;
        if (f?.type === 'bool') v = v ? t('Oui', 'Yes') : t('Non', 'No');
        if (f?.type === 'file') v = r[name]?.name || '';
        if (Array.isArray(v)) v = v.join(', ');
        return csvEscape(v);
      }).join(','));
    }
    download(`${page}-${new Date().toISOString().slice(0, 10)}.csv`, new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
  }

  // ---- create / edit --------------------------------------------------------------------
  // Following the stock of a product: one switch, then how many are left. The stock item is created with it.
  const STOCK_FIELDS = ['stockItemId', 'stockQty', 'qtyPerUnit'];
  const hasStock = page === 'products' && !!fieldByName.stockQty;
  const canStock = hasStock && !!mod.collections.stock?.canWrite && !mod.collections.stock.locked;
  function stockBlock(form, existing) {
    const { stockItemId: item, stockQty: left, qtyPerUnit: per } = form.controls;
    const parts = STOCK_FIELDS.map((k) => form.controls[k].closest('label'));
    const on = h('input', { type: 'checkbox', checked: !!existing?.stockItemId });
    const row = h('label', { class: 'field field-bool wide' }, h('span', { class: 'check switch' }, on, h('span', {}, t('Suivre le stock', 'Follow the stock'))),
      h('small', { class: 'muted' }, t('Le stock baisse à chaque vente, et l’article est marqué « Épuisé » à zéro.', 'The stock goes down with each sale, and the item is marked “Sold out” at zero.')));
    if (item.options[0]) item.options[0].textContent = t('Nouveau, créé avec cet article', 'New, created with this item');
    const known = () => (item.value ? stockQty.get(item.value) ?? '' : '');
    const draw = () => { for (const el of parts) el.classList.toggle('hidden', !on.checked); };
    on.onchange = draw;
    left.addEventListener('input', () => form.clearErrors());
    item.onchange = () => { left.value = known(); };
    left.value = known();
    if (!per.value) per.value = 1;
    parts[0].before(row);
    draw();
    /** Puts what must be saved in `data`; false when the quantity is missing. */
    return (data) => {
      if (!on.checked) { data.stockItemId = null; delete data.stockQty; delete data.qtyPerUnit; return true; }
      if (data.stockQty == null) return false;
      if (item.value && data.stockQty === known()) delete data.stockQty; // not changed: sales made meanwhile are kept
      return true;
    };
  }

  async function openForm(existing) {
    if (canStock) await loadRefs().catch(() => {}); // quantities as they are now
    // A picture already there is shown in the tile where it is changed. A room type has several.
    const fileFields = def.fields.filter((f) => f.type === 'file');
    const several = fileFields.length > 1;
    const photos = several && existing ? new Map((mod.id === 'rental' ? carPhotos : roomPhotos)(existing).map((p) => [p.field, p.url])) : null;
    const removed = new Set();
    const shown = (f) => ({ ...f, current: photos ? photos.get(f.name) || '' : f.image && existing?.[f.name]?.hasData ? photoUrl(existing) : '', ...(several ? { onRemove: () => removed.add(f.name) } : {}) });
    const form = formFor(def.fields.filter((f) => !hasStock || canStock || !STOCK_FIELDS.includes(f.name)).map((f) => (f.type === 'file' ? shown(f) : f)), existing || {}, refOptions);
    const readStock = canStock ? stockBlock(form, existing) : null;
    const saveBtn = h('button', { class: 'btn btn-primary', type: 'button' }, t('Enregistrer', 'Save'));
    const cancelBtn = h('button', { class: 'btn', type: 'button' }, t('Annuler', 'Cancel'));
    const modal = openModal({
      title: existing ? recordName(existing) : `${t('Nouveau', 'New')} · ${lbl(def.label)}`,
      body: form.node,
      actions: [existing && view ? h('button', { class: 'btn btn-ghost mg-delete', type: 'button', onclick: async () => { if (await removeRow(existing)) modal.close(); } }, icon('trash'), t('Supprimer', 'Delete')) : null, cancelBtn, saveBtn].filter(Boolean),
      wide: def.fields.length > 6,
    });
    cancelBtn.onclick = () => modal.close();
    saveBtn.onclick = async () => {
      form.clearErrors();
      saveBtn.disabled = true;
      try {
        const data = form.collect();
        if (readStock && !readStock(data)) { form.setError({ stockQty: 'required' }); form.controls.stockQty.focus(); return; }
        // Only what was changed is sent: a sale made while the form was open is never undone.
        if (existing) for (const [k, v] of Object.entries(data)) if (Array.isArray(v) ? v.join() === (existing[k] || []).join() : (v === '' ? null : v) === (existing[k] ?? null)) delete data[k];
        for (const f of fileFields) {
          const file = f.image ? await readImageField(form.controls[f.name]) : await readFileField(form.controls[f.name]);
          if (file) data[f.name] = file;
          else if (existing && removed.has(f.name)) data[f.name] = null;
        }
        if (existing) await put(`${base}/${existing.id}`, data);
        else await post(base, data);
        modal.close();
        toast(t('Enregistré', 'Saved'));
        load();
      } catch (err) {
        if (err.details?.fields) form.setError(err.details.fields);
        toastError(err);
      } finally {
        saveBtn.disabled = false;
      }
    };
  }

  async function removeRow(rec) {
    const ok = await confirmDialog(t(`Supprimer « ${recordName(rec)} » ? Cette action est définitive.`, `Delete "${recordName(rec)}"? This cannot be undone.`));
    if (!ok) return false;
    try {
      await del(`${base}/${rec.id}`);
      toast(t('Supprimé', 'Deleted'));
      load();
      return true;
    } catch (err) { toastError(err); return false; }
  }

  await loadRefs();
  await load();
  // Sales made meanwhile, and tables asked for from the app, show by themselves.
  if (['stock', 'products', 'reservations', 'rooms', 'vehicles'].includes(page)) ctl?.every(() => { if (!document.hidden) load({ quiet: true }); }, 15000);
}
