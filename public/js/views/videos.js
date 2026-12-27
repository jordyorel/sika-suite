// The short videos of the venue in « Découvrir » of the Sika app: the manager sends them here, the Sika
// team watches them (Espace plateforme › Vidéos), then guests see them (server: src/videos.js).
import { get, post, put, del, t, lbl, pickMsg, fmtNum, fmtDate, state } from '../core.js';
import { h, icon, pageHead, badge, empty, loading, toast, toastError, clear, openModal, confirmDialog } from '../ui.js';

const STATUS = {
  processing: [() => t('En préparation', 'Being prepared'), 'warn'], pending: [() => t('En attente de validation', 'Waiting for approval'), 'warn'],
  published: [() => t('En ligne', 'Live'), 'ok'], refused: [() => t('Refusée', 'Refused'), 'danger'], failed: [() => t('Non préparée', 'Not prepared'), 'danger'],
};
const statusBadge = (v) => badge(STATUS[v.status]?.[0]() || v.status, STATUS[v.status]?.[1] || '');
const field = (label, control) => h('label', { class: 'field' }, h('span', { class: 'lbl' }, label), control);
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const figure = (name, n, label) => h('span', { title: label, 'aria-label': `${label} : ${n}` }, icon(name), fmtNum(n));
const figures = (v) => h('div', { class: 'vid-figures' }, figure('eye', v.views, t('Vues', 'Views')), figure('heart', v.likes, t('J’aime', 'Likes')), figure('mobile', v.taps, t('Appuis sur le bouton', 'Taps on the button')));
/** The still picture of a video, which plays in a window when touched. */
const still = (v) => h('button', { class: 'vid-still', type: 'button', disabled: !v.video, 'aria-label': `${t('Regarder', 'Watch')} : ${v.caption}`, onclick: () => watch(v) },
  v.poster ? h('img', { src: v.poster, alt: '', loading: 'lazy' }) : icon(v.status === 'processing' ? 'clock' : 'alert'), v.video ? icon('play', 'vid-play') : null);

function watch(v) {
  openModal({ title: v.companyName || t('Vidéo', 'Video'), iconName: 'play', body: h('div', { class: 'vid-watch' },
    h('video', { src: v.video, poster: v.poster, controls: true, playsinline: true, autoplay: true }), h('p', {}, v.caption)) });
}

/** Sends the film in pieces; each one is tried again when the network drops. */
async function sendFilm(file, words, onProgress, left) {
  const { id, partBytes } = await post('/api/videos', { ...words, size: file.size, type: file.type || 'video/mp4' });
  let at = 0;
  let tries = 0;
  while (at < file.size) {
    if (left()) throw Object.assign(new Error(t('Envoi annulé', 'Upload cancelled')), { code: 'left' });
    let res = null;
    try {
      res = await fetch(`/api/videos/${id}/part?at=${at}`, { method: 'PUT', headers: { Authorization: `Bearer ${state.token}`, 'Content-Type': 'application/octet-stream' }, body: file.slice(at, at + partBytes) });
    } catch { /* no network: tried again below */ }
    const body = await res?.json().catch(() => null);
    const received = body?.received ?? body?.error?.details?.received;
    if (Number.isInteger(received) && received > at) { at = received; tries = 0; onProgress(at / file.size); continue; }
    if (res && res.status < 500 && res.status !== 409) throw new Error(pickMsg(body?.error?.message) || t('Envoi impossible', 'Upload failed'));
    tries += 1;
    if (tries > 6) throw new Error(t('La connexion est trop faible. Réessayez plus tard.', 'The connection is too weak. Try again later.'));
    await wait(1000 * tries);
  }
  return post(`/api/videos/${id}/finish`);
}

/** Length of the film, when this browser can read it (the server checks it anyway). */
const lengthOf = (video) => new Promise((resolve) => {
  if (Number.isFinite(video.duration) && video.duration > 0) return resolve(video.duration);
  video.addEventListener('loadedmetadata', () => resolve(video.duration), { once: true });
  video.addEventListener('error', () => resolve(null), { once: true });
  return undefined;
});

export async function videosPage({ content }) {
  const out = h('div', { class: 'stack' }, loading());
  const add = h('button', { class: 'btn btn-primary', type: 'button', disabled: true, onclick: () => edit(null) }, icon('plus'), t('Ajouter une vidéo', 'Add a video'));
  content.append(pageHead(t('Vidéos', 'Videos'), add), out);
  let info = null;
  await load();

  async function load() {
    try { info = await get('/api/videos'); } catch (err) { clear(out).append(empty(err.message)); return; }
    add.disabled = false;
    clear(out).append(info.videos.length ? h('div', { class: 'vid-grid' }, ...info.videos.map(card)) : empty(t('Montrez votre établissement en 30 secondes dans l’appli SIKA.', 'Show your venue in 30 seconds in the SIKA app.'), 'play'));
    if (info.videos.some((v) => v.status === 'processing')) { await wait(3000); if (out.isConnected) load(); }
  }

  function card(v) {
    return h('article', { class: 'card vid-card' }, still(v), h('div', { class: 'vid-body' },
      h('div', {}, statusBadge(v)), h('b', { class: 'vid-caption' }, v.caption), v.reason ? h('p', { class: 'small vid-reason' }, pickMsg(v.reason)) : null,
      v.publishedAt ? figures(v) : null,
      h('div', { class: 'gap' },
        v.video ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => edit(v) }, icon('edit'), t('Modifier', 'Edit')) : null,
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('Supprimer', 'Delete'), onclick: () => remove(v) }, icon('trash')))));
  }

  async function remove(v) {
    if (!(await confirmDialog(t('Supprimer cette vidéo ? Ses vues et ses j’aime seront perdus.', 'Delete this video? Its views and likes will be lost.'), { okLabel: t('Supprimer', 'Delete') }))) return;
    try { await del(`/api/videos/${v.id}`); toast(t('Vidéo supprimée', 'Video deleted')); load(); } catch (err) { toastError(err); }
  }

  function edit(v) {
    let film = null;
    let shown = '';
    let sending = false;
    let closed = false;
    const file = h('input', { type: 'file', accept: 'video/mp4,video/quicktime,video/webm,video/x-m4v,video/3gpp', hidden: true });
    const preview = h('div', { class: 'vid-pick' });
    const caption = h('textarea', { rows: 2, maxlength: 150, placeholder: t('ex. Le poulet braisé, servi tous les soirs', 'e.g. Grilled chicken, served every evening') }, v?.caption || '');
    const action = h('select', {}, ...info.actions.map((a) => h('option', { value: a.id, selected: v?.action === a.id }, lbl(a.label))));
    const vehicle = info.vehicles.length ? h('select', {}, ...info.vehicles.map((x) => h('option', { value: x.id, selected: v?.vehicleId === x.id }, x.name))) : null;
    const bar = h('progress', { max: 1, value: 0, 'aria-label': t('Envoi', 'Upload') });
    const progress = h('div', { class: 'vid-progress', hidden: true, role: 'status' }, bar, h('span', { class: 'small' }));
    const save = h('button', { class: 'btn btn-primary', type: 'button', onclick: submit }, v ? t('Enregistrer', 'Save') : t('Envoyer', 'Send'));
    const draw = () => {
      if (shown) URL.revokeObjectURL(shown);
      shown = film ? URL.createObjectURL(film) : '';
      clear(preview).append(film ? h('video', { src: shown, controls: true, playsinline: true, muted: true }) : h('span', { class: 'mg-tile' }, icon('play')),
        h('div', { class: 'stack' }, h('b', {}, film ? film.name : t('30 secondes au plus, filmée debout', '30 seconds at most, filmed upright')),
          h('button', { class: 'btn btn-sm', type: 'button', onclick: () => file.click() }, icon('upload'), film ? t('Changer', 'Change') : t('Choisir une vidéo', 'Choose a video'))));
    };
    file.addEventListener('change', async () => {
      const chosen = file.files?.[0];
      file.value = '';
      if (!chosen || sending) return;
      if (chosen.size > info.maxBytes) { toast(t(`Vidéo trop lourde : ${info.maxBytes / 1048576} Mo au plus`, `Video too large: ${info.maxBytes / 1048576} MB at most`), 'err'); return; }
      film = chosen;
      draw();
      const seconds = await lengthOf(preview.querySelector('video'));
      if (film === chosen && seconds > info.maxSeconds + 1) {
        toast(t(`Cette vidéo dure ${Math.round(seconds)} secondes : ${info.maxSeconds} au plus`, `This video lasts ${Math.round(seconds)} seconds: ${info.maxSeconds} at most`), 'err');
        film = null;
        draw();
      }
    });
    const m = openModal({
      title: v ? t('Modifier la vidéo', 'Edit the video') : t('Nouvelle vidéo', 'New video'), iconName: 'play',
      body: h('div', { class: 'stack' }, v ? null : preview, v ? null : file,
        field(t('Phrase sur la vidéo', 'Sentence on the video'), caption),
        info.actions.length > 1 ? field(t('Bouton', 'Button'), action) : null,
        vehicle ? field(t('Véhicule', 'Vehicle'), vehicle) : null, progress),
      actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), save],
      onClose: () => { closed = true; if (shown) URL.revokeObjectURL(shown); },
    });
    draw();

    async function submit() {
      const words = { caption: caption.value.trim(), action: action.value, ...(vehicle ? { vehicleId: vehicle.value } : {}) };
      if (!v && !film) { toast(t('Choisissez une vidéo', 'Choose a video'), 'err'); return; }
      if (!words.caption) { toast(t('Écrivez une phrase', 'Write a sentence'), 'err'); caption.focus(); return; }
      save.disabled = true;
      sending = true;
      try {
        if (v) await put(`/api/videos/${v.id}`, words);
        else {
          progress.hidden = false;
          const show = (done) => { bar.value = done; progress.lastChild.textContent = `${Math.round(done * 100)} %`; };
          show(0);
          await sendFilm(film, words, show, () => closed);
        }
        toast(v ? t('Vidéo enregistrée', 'Video saved') : t('Vidéo envoyée. L’équipe SIKA la valide avant sa mise en ligne.', 'Video sent. The SIKA team approves it before it goes live.'));
        m.close();
        load();
      } catch (err) {
        if (err.code !== 'left') toastError(err);
        save.disabled = false;
        sending = false;
        progress.hidden = true;
      }
    }
  }
}

/** « Espace plateforme › Vidéos »: what waits for a yes or a no, what guests reported, and the rest. */
export async function platformVideos(out, reload) {
  const list = await get('/api/platform/videos');
  const reported = list.filter((v) => v.status === 'published' && v.reports.length);
  const groups = [
    [t('À valider', 'To approve'), list.filter((v) => v.status === 'pending')], [t('Signalées', 'Reported'), reported],
    [t('En ligne', 'Live'), list.filter((v) => v.status === 'published' && !reported.includes(v))], [t('Refusées', 'Refused'), list.filter((v) => v.status === 'refused')],
  ].filter(([, rows]) => rows.length);
  clear(out).append(...(groups.length ? groups.map(([title, rows]) => h('section', { class: 'stack' }, h('h3', { class: 'vid-title' }, `${title} (${rows.length})`), h('div', { class: 'vid-grid' }, ...rows.map(card)))) : [empty(t('Aucune vidéo.', 'No video.'), 'play')]));

  function card(v) {
    return h('article', { class: 'card vid-card' }, still(v), h('div', { class: 'vid-body' },
      h('span', { class: 'small muted' }, `${v.companyName} · ${fmtDate(v.createdAt)}`), h('b', { class: 'vid-caption' }, v.caption),
      h('span', { class: 'small muted' }, [lbl(v.actionLabel), v.vehicleName].filter(Boolean).join(' · ')),
      v.reason ? h('p', { class: 'small vid-reason' }, v.reason) : null, v.publishedAt ? figures(v) : null,
      v.reports.length ? h('ul', { class: 'small vid-reports' }, ...v.reports.map((r) => h('li', {}, [lbl(r.reason), r.note].filter(Boolean).join(' : ')))) : null,
      h('div', { class: 'gap' },
        v.status !== 'published' || v.reports.length ? h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => decide(v, { publish: true }) }, icon('check'), v.status === 'published' ? t('Garder', 'Keep') : t('Publier', 'Publish')) : null,
        v.status !== 'refused' ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => refuse(v) }, icon('close'), v.status === 'published' ? t('Retirer', 'Take down') : t('Refuser', 'Refuse')) : null)));
  }
  async function decide(v, body) {
    try {
      await put(`/api/platform/videos/${v.id}/decision`, body);
      toast(body.publish ? t('Vidéo en ligne', 'Video live') : t('Vidéo retirée', 'Video taken down'));
      reload();
      return true;
    } catch (err) { toastError(err); return false; }
  }
  function refuse(v) {
    const reason = h('textarea', { rows: 3, maxlength: 300 });
    const m = openModal({
      title: v.status === 'published' ? t('Retirer la vidéo', 'Take the video down') : t('Refuser la vidéo', 'Refuse the video'), iconName: 'play',
      body: field(t('Raison, lue par l’établissement', 'Reason, read by the venue'), reason),
      actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')),
        h('button', { class: 'btn btn-danger', type: 'button', onclick: async () => { if (await decide(v, { reason: reason.value })) m.close(); } }, t('Confirmer', 'Confirm'))],
    });
  }
}
