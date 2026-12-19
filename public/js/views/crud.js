// Generic collection screen: list, search, create/edit/delete, CSV export and attachments.
// Built entirely from the field definitions served by /api/meta.
import { get, post, put, del, t, lbl, state, fmtMoney, fmtDate, fmtDateTime } from '../core.js';
import { h, icon, pageHead, table, badge, openModal, confirmDialog, formFor, readFileField, readImageField, toast, toastError, download, empty, loading, clear, csvEscape } from '../ui.js';

const MONEY = new Set(['price', 'amount', 'total', 'tax', 'subtotal', 'salary', 'ticketPrice', 'minSpend', 'unitCost', 'revenue']);
const EXTRA_LABELS = {
  customName: { fr: 'Client', en: 'Customer' },
  createdAt: { fr: 'Créée le', en: 'Created' },
  sortOrder: { fr: 'Ordre', en: 'Order' },
};
const TONES = {
  active: 'ok', planned: '', ongoing: 'ok', finished: 'grey', cancelled: 'danger', left: 'grey', leave: 'warn',
  draft: 'grey', sent: '', paid: 'ok', overdue: 'danger', available: 'ok',
};

export const recordName = (rec) => rec.name || rec.title || rec.label || rec.number || rec.id;

export async function crudPage({ content, mod, page }) {
  const def = mod.collections[page];
  const base = `/api/m/${mod.id}/${page}`;
  const canWrite = !!def.canWrite;
  const fieldByName = Object.fromEntries(def.fields.map((f) => [f.name, f]));
  const columns = (def.list && def.list.length ? def.list : def.fields.slice(0, 4).map((f) => f.name));

  // Reference lookups (e.g. product → category name)
  const refMaps = {};
  const refOptions = {};
  async function loadRefs() {
    const refFields = def.fields.filter((f) => f.type === 'ref' && f.ref);
    await Promise.all(refFields.map(async (f) => {
      const target = mod.collections[f.ref];
      if (!target?.canRead) return;
      const list = await get(`/api/m/${mod.id}/${f.ref}`);
      refMaps[f.name] = new Map(list.map((r) => [r.id, recordName(r)]));
      refOptions[f.name] = list.map((r) => ({ id: r.id, name: recordName(r) })).sort((a, b) => a.name.localeCompare(b.name));
    }));
  }

  const colLabel = (name) => (fieldByName[name] ? lbl(fieldByName[name].label) : lbl(EXTRA_LABELS[name]) || name);

  function cell(rec, name) {
    const f = fieldByName[name];
    const value = rec[name];
    if (name === 'createdAt') return fmtDateTime(value);
    if (name === 'customName') return value || '—';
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
        if (name === 'qty' && rec.minQty !== undefined && rec.qty <= rec.minQty && rec.minQty > 0) {
          return h('span', {}, value, ' ', badge(t('Stock bas', 'Low stock'), 'danger'));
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

  content.append(
    pageHead(lbl(def.label), '', exportBtn, addButton),
    h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('div', { class: 'search' }, icon('search'), searchInput),
        countEl),
      listHost));

  function renderList() {
    countEl.textContent = `${rows.length} ${rows.length > 1 ? t('éléments', 'items') : t('élément', 'item')}`;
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
    const lowStock = (r) => (r.minQty > 0 && r.qty <= r.minQty ? 'row-alert' : '');
    clear(listHost).append(table(cols, rows, { rowClass: lowStock, rowKey: (r) => r.id }));
  }

  async function load() {
    try {
      rows = await get(`${base}${search ? `?q=${encodeURIComponent(search)}` : ''}`);
      renderList();
    } catch (err) {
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
        return csvEscape(v);
      }).join(','));
    }
    download(`${page}-${new Date().toISOString().slice(0, 10)}.csv`, new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
  }

  // ---- create / edit --------------------------------------------------------------------
  function openForm(existing) {
    const fileField = def.fields.find((f) => f.type === 'file');
    // A picture already there is shown in the tile where it is changed.
    const kept = fileField?.image && existing?.[fileField.name]?.hasData ? `/api/public/${mod.id}/${state.meta.company.id}/image/product/${existing.id}?v=${encodeURIComponent(existing.updatedAt || '')}` : '';
    const form = formFor(def.fields.map((f) => (f === fileField ? { ...f, current: kept } : f)), existing || {}, refOptions);
    const fileInput = fileField ? form.controls[fileField.name] : null;
    const saveBtn = h('button', { class: 'btn btn-primary', type: 'button' }, t('Enregistrer', 'Save'));
    const cancelBtn = h('button', { class: 'btn', type: 'button' }, t('Annuler', 'Cancel'));
    const modal = openModal({
      title: `${existing ? t('Modifier', 'Edit') : t('Nouveau', 'New')} · ${lbl(def.label)}`,
      body: form.node,
      actions: [cancelBtn, saveBtn],
      wide: def.fields.length > 6,
    });
    cancelBtn.onclick = () => modal.close();
    saveBtn.onclick = async () => {
      form.clearErrors();
      saveBtn.disabled = true;
      try {
        const data = form.collect();
        if (fileField) {
          const file = fileField.image ? await readImageField(fileInput) : await readFileField(fileInput);
          if (file) data[fileField.name] = file;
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
    if (!ok) return;
    try {
      await del(`${base}/${rec.id}`);
      toast(t('Supprimé', 'Deleted'));
      load();
    } catch (err) { toastError(err); }
  }

  await loadRefs();
  await load();
}
