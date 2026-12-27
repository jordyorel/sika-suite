// New venues and the SIKA app. Whoever signs up waits for the Sika team: the owner reads it at the top of
// their screens, the team decides in « Espace plateforme › À valider » (server: src/platform.js).
import { get, put, t, lbl, fmtDate, state } from '../core.js';
import { h, icon, badge, empty, toast, toastError, clear, openModal } from '../ui.js';
import { canUse } from './nav.js';
import { showPhone } from '../phone.js';

/** For the managers of a venue that is not in the app yet, or no longer; null otherwise. */
export function reviewBanner() {
  const review = state.meta?.company?.appReview;
  if (!review || !canUse(state.meta?.user?.perms || [], 'core.settings')) return null;
  const refused = review.status === 'refused';
  return h('div', { class: `plan-banner${refused ? ' expired' : ''}`, role: 'status' }, icon(refused ? 'alert' : 'clock'), h('span', {}, refused
    ? `${t('Votre établissement n’est pas visible dans l’app SIKA.', 'Your venue is not visible in the SIKA app.')} ${review.reason ? `${t('Motif :', 'Reason:')} ${review.reason}` : t('Contactez l’équipe SIKA.', 'Contact the SIKA team.')}`
    : t('Votre établissement sera visible dans l’app SIKA après validation.', 'Your venue will be visible in the SIKA app once approved.')));
}

export const missingText = (missing) => (missing.length ? `${t('Il manque : ', 'Missing: ')}${missing.map((m) => lbl(m).toLowerCase()).join(', ')}` : t('Fiche complète', 'Complete page'));

/** Yes at once; no asks for a reason, which may stay empty. */
export async function decideReview(c, publish, reload) {
  const send = async (body) => {
    try {
      await put(`/api/platform/companies/${c.id}/app-review`, body);
      toast(body.publish ? t(`${c.name} est validé`, `${c.name} is approved`) : t(`${c.name} est masqué dans l’app`, `${c.name} is hidden from the app`));
      reload();
      return true;
    } catch (err) { toastError(err); return false; }
  };
  if (publish) { await send({ publish: true }); return; }
  const reason = h('textarea', { rows: 3, maxlength: 300 });
  const m = openModal({
    title: `${c.name} · ${t('masquer dans l’app', 'hide from the app')}`, iconName: 'eye',
    body: h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Motif, lu par le propriétaire (facultatif)', 'Reason, read by the owner (optional)')), reason),
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')),
      h('button', { class: 'btn btn-danger', type: 'button', onclick: async () => { if (await send({ publish: false, reason: reason.value })) m.close(); } }, t('Confirmer', 'Confirm'))],
  });
}

/** « Espace plateforme › À valider »: who waits for a yes or a no, then who was refused. */
export async function platformApprovals(out, reload, typeLabel) {
  const list = await get('/api/platform/approvals');
  const groups = [[t('À valider', 'To approve'), list.filter((c) => c.status === 'pending')], [t('Refusés ou masqués', 'Refused or hidden'), list.filter((c) => c.status === 'refused')]].filter(([, rows]) => rows.length);
  clear(out).append(...(groups.length ? groups.map(([title, rows]) => h('section', { class: 'stack' }, h('h3', { class: 'vid-title' }, `${title} (${rows.length})`), h('div', { class: 'vid-grid' }, ...rows.map(card))))
    : [empty(t('Aucun établissement à valider.', 'No venue to approve.'), 'check')]));

  function card(c) {
    return h('article', { class: 'card vid-card' }, h('div', { class: 'vid-body' },
      h('span', { class: 'small muted' }, `${typeLabel[c.establishmentType] || c.establishmentType} · ${t('inscrit le', 'signed up on')} ${fmtDate(c.createdAt)}`),
      h('a', { class: 'pf-link', href: `#/admin/platform?tab=client&id=${c.id}` }, h('b', {}, c.name)),
      h('span', { class: 'small' }, c.city || t('Ville non indiquée', 'City not given')),
      c.owner ? h('span', { class: 'small' }, [c.owner.name, showPhone(c.owner.phone), c.owner.email].filter(Boolean).join(' · ')) : null,
      c.missing.length ? h('span', { class: 'small muted' }, missingText(c.missing)) : h('div', {}, badge(missingText(c.missing), 'ok')),
      c.reason ? h('span', { class: 'small' }, `${t('Motif :', 'Reason:')} ${c.reason}`) : null,
      h('div', { class: 'gap' },
        h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => decideReview(c, true, reload) }, icon('check'), t('Valider', 'Approve')),
        c.status === 'pending' ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => decideReview(c, false, reload) }, icon('close'), t('Refuser', 'Refuse')) : null)));
  }
}
