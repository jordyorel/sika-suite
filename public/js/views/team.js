// The team by first name, with the 4-digit codes given by the system; the tables of each waiter; and
// the shared screens of the venue ("Écrans"). Server: src/screens.js.
import { get, post, put, del, state, t, lbl, fmtTime, ROLE_LABEL } from '../core.js';
import { h, icon, pageHead, cardHead, tile, badge, clear, empty, loading, toast, toastError, openModal, confirmDialog } from '../ui.js';
import { phoneInput, showPhone } from '../phone.js';
import { MODES, modeName, modePick, ownCode } from '../screen.js';

const JOBS = [
  ['server', 'Serveur', 'Waiter'], ['barman', 'Barman', 'Bartender'], ['cashier', 'Caissier', 'Cashier'], ['manager', 'Gérant', 'Manager'],
  ['cook', 'Cuisinier', 'Cook'], ['security', 'Sécurité', 'Security'], ['dj', 'DJ / animation', 'DJ / host'], ['driver', 'Livreur', 'Rider'],
];
const HOTEL_JOBS = [
  ['receptionist', 'Réceptionniste', 'Receptionist'], ['housekeeper', 'Femme ou valet de chambre', 'Housekeeper'], ['cashier', 'Caissier', 'Cashier'], ['manager', 'Gérant', 'Manager'],
  ['porter', 'Bagagiste', 'Porter'], ['technician', 'Technicien', 'Technician'], ['cook', 'Cuisinier', 'Cook'], ['server', 'Serveur', 'Waiter'], ['security', 'Sécurité', 'Security'],
];
const RENTAL_JOBS = [
  ['agent', 'Agent de comptoir', 'Desk agent'], ['cashier', 'Caissier', 'Cashier'], ['manager', 'Gérant', 'Manager'], ['washer', 'Laveur', 'Car washer'], ['technician', 'Mécanicien', 'Mechanic'], ['security', 'Sécurité', 'Security'],
];
const PIN_JOBS = ['server', 'barman', 'cashier', 'manager'];
const TABLE_JOBS = ['server', 'barman', 'manager'];
export const jobName = (role) => { const j = [...JOBS, ...HOTEL_JOBS, ...RENTAL_JOBS].find(([v]) => v === role); return j ? t(j[1], j[2]) : role; };
const initial = (name) => h('span', { class: 'avatar' }, name.slice(0, 1).toUpperCase());

/* ---------- Accounts of the app ---------- */
/** The few people who open the management app itself, with their number and a password. */
function accountsCard({ user, company }) {
  const list = h('div', { class: 'team-list' });
  const boss = user.perms.includes('*');
  // Riders use their own phone, and only see their runs.
  const jobs = [boss ? ['manager', t('Gérant', 'Manager'), t('Voit toute la gestion, sauf la comptabilité', 'Sees all the management, except the accounts')] : null,
    boss ? ['accountant', t('Comptable', 'Accountant'), t('Voit seulement la comptabilité', 'Only sees the accounts')] : null,
    company.profile?.type === 'rental' ? ['driver', t('Chauffeur', 'Driver'), t('Voit seulement ses missions. Même numéro que dans « Chauffeurs ».', 'Only sees their runs. Same number as in “Drivers”.')] : company.profile?.delivery ? ['driver', t('Livreur', 'Rider'), t('Voit seulement ses courses', 'Only sees their runs')] : null].filter(Boolean);
  const inReach = (m) => m.id === user.id || boss || m.role === 'driver';
  const card = h('section', { class: 'accounts' },
    h('div', { class: 'accounts-head' }, h('h3', {}, t('Comptes de l’application', 'App accounts')),
    jobs.length ? h('button', { class: 'btn', type: 'button', onclick: () => edit(null) }, icon('plus'), t('Ajouter un compte', 'Add an account')) : null), list);

  async function load() {
    try {
      // Accounts closed when the shared screens came are not shown any more.
      const accounts = (await get('/api/members')).filter((m) => ['owner', 'admin', 'manager', 'accountant', 'driver'].includes(m.role));
      const rank = (m) => ['owner', 'admin', 'manager', 'accountant', 'driver'].indexOf(m.role);
      clear(list).append(...accounts.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).map((m) => h('article', { class: `card team-row${m.active ? '' : ' off'}` },
        initial(m.name),
        h('div', { class: 'team-info' }, h('b', {}, m.name), h('small', {}, `${m.role === 'driver' && company.profile?.type === 'rental' ? t('Chauffeur', 'Driver') : lbl(ROLE_LABEL[m.role])} · ${showPhone(m.phone) || m.email || t('sans numéro', 'no number')}`)),
        h('div', { class: 'team-state' }, !m.active ? badge(t('Désactivé', 'Disabled'), 'grey') : m.id === user.id ? badge(t('Vous', 'You')) : null),
        inReach(m) ? h('div', { class: 'team-actions' }, h('button', { class: 'icon-btn', type: 'button', title: t('Modifier', 'Edit'), 'aria-label': t(`Modifier le compte de ${m.name}`, `Edit ${m.name}’s account`), onclick: () => edit(m) }, icon('edit'))) : null)));
    } catch (err) { clear(list).append(empty(err.message)); }
  }

  /** `start`: job and name already given in "Add a person". */
  function edit(m, start = {}) {
    const self = m?.id === user.id;
    let role = m?.role || start.role || jobs[0][0];
    const name = h('input', { value: m?.name || start.name || '', maxlength: 60, autocomplete: 'off' });
    const phone = phoneInput(m?.phone);
    const before = phone.value();
    const password = h('input', { type: 'text', autocomplete: 'off', minlength: 8 });
    const active = h('input', { type: 'checkbox', checked: m ? m.active : true });
    const picks = h('div', { class: 'mode-pick' });
    const drawPicks = () => clear(picks).append(...jobs.map(([v, label, d]) => h('button', { type: 'button', class: v === role ? 'on' : '', 'aria-pressed': String(v === role), onclick: () => { role = v; drawPicks(); } }, h('b', {}, label), h('small', {}, d))));
    drawPicks();
    const save = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
      save.disabled = true;
      try {
        const data = { name: name.value.trim() };
        if (!m || phone.value() !== before) data.phone = phone.value();
        if (password.value) data.password = password.value;
        if (!m) await post('/api/members', { ...data, role });
        else await put(`/api/members/${m.id}`, { ...data, ...(self || m.role === 'owner' ? {} : { active: active.checked }) });
        if (self) { user.name = data.name || user.name; if (data.phone) user.phone = data.phone; }
        modal.close();
        toast(t('Compte enregistré', 'Account saved'));
        load();
      } catch (err) {
        const f = err.details?.fields;
        toast(f?.password ? t('Mot de passe : 8 caractères au moins.', 'Password: at least 8 characters.') : f?.name ? t('Tapez le nom.', 'Type the name.') : f?.phone === 'phone' ? t('Tapez un numéro de téléphone complet.', 'Type a complete phone number.') : err.message, 'err');
        save.disabled = false;
      }
    } }, t('Enregistrer', 'Save'));
    const field = (label, el, hint) => h('div', { class: 'field' }, h('span', { class: 'lbl' }, label), el, hint ? h('small', { class: 'muted' }, hint) : null);
    const modal = openModal({ title: m ? m.name : t('Ajouter un compte', 'Add an account'), body: h('div', { class: 'stack' },
      !m && jobs.length > 1 ? picks : null,
      field(t('Nom', 'Name'), name), field(t('Numéro de téléphone', 'Phone number'), phone.node, t('Il sert à se connecter.', 'Used to sign in.')),
      field(m ? t('Nouveau mot de passe (facultatif)', 'New password (optional)') : t('Mot de passe provisoire', 'Temporary password'), password,
        self ? null : t('8 caractères au moins. La personne choisira le sien à la première connexion.', 'At least 8 characters. The person chooses their own at first sign-in.')),
      m && !self && m.role !== 'owner' ? h('label', { class: 'field field-bool' }, h('span', { class: 'check switch' }, active, h('span', {}, t('Compte actif', 'Account active')))) : null),
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, t('Annuler', 'Cancel')), save] });
  }
  load();
  return { card, add: (start) => edit(null, start) };
}

/** The new codes, once: they cannot be read again afterwards. */
function showPins(list) {
  openModal({
    title: list.length > 1 ? t('Les nouveaux codes', 'The new codes') : t(`Code de ${list[0].name}`, `${list[0].name}’s code`),
    body: h('div', { class: 'stack' },
      ...list.map((p) => h('div', { class: 'pin-show' }, list.length > 1 ? h('b', {}, p.name) : null, h('span', { class: 'pin-digits' }, ...[...p.pin].map((d) => h('i', {}, d))))),
      h('p', { class: 'muted' }, t('Notez-le et donnez-le en main propre : il ne sera plus affiché. En cas d’oubli, créez-en un nouveau.', 'Write it down and hand it over in person: it will not be shown again. If forgotten, create a new one.'))),
    actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: (e) => e.target.closest('.modal').querySelector('.modal-head .icon-btn').click() }, t('C’est noté', 'Done'))],
  });
}

export async function teamPage(ctx) {
  const { content, mod, meta } = ctx;
  const car = mod.id === 'rental';
  const hotel = mod.id === 'hotel' || car; // no tables to give out, other jobs
  const jobs = car ? RENTAL_JOBS : hotel ? HOTEL_JOBS : JOBS;
  const signJobs = hotel ? [car ? 'agent' : 'receptionist', 'cashier', 'manager'] : PIN_JOBS;
  const base = `/api/m/${mod.id}`;
  const canWrite = !!mod.collections.staff?.canWrite;
  const host = h('div', {}, loading());
  let team = [];
  let tables = [];
  content.append(pageHead(t('Équipe & codes PIN', 'Team & PIN codes'),
    canWrite && !hotel ? h('button', { class: 'btn', type: 'button', onclick: () => assignTables(ctx, { onDone: load }) }, icon('table'), t('Attribuer les tables', 'Assign tables')) : null,
    canWrite ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => edit(null) }, icon('plus'), t('Ajouter une personne', 'Add a person')) : null), host);
  const accounts = meta.user.perms.some((p) => p === '*' || p === 'core.users') ? accountsCard(meta) : null;
  if (accounts) content.append(accounts.card);

  async function newPin(s) {
    const r = await post(`${base}/staff/${s.id}/pin`);
    return { name: s.name, pin: r.pin };
  }
  async function givePin(s) {
    if (s.hasPin && !await confirmDialog(t(`Donner un nouveau code à ${s.name} ? L’ancien ne marchera plus.`, `Give ${s.name} a new code? The old one will stop working.`), { okLabel: t('Nouveau code', 'New code'), danger: false })) return;
    try { const p = await newPin(s); await load(); showPins([p]); } catch (err) { toastError(err); }
  }
  async function missing(list) {
    const done = [];
    try { for (const s of list) done.push(await newPin(s)); } catch (err) { toastError(err); }
    await load();
    if (done.length) showPins(done);
  }

  async function load() {
    try {
      [team, tables] = await Promise.all([get(`${base}/staff`), hotel ? [] : get(`${base}/tables`)]);
      draw();
    } catch (err) { clear(host).append(empty(err.message)); }
  }
  function draw() {
    const working = team.filter((s) => s.active);
    const without = working.filter((s) => signJobs.includes(s.role) && !s.hasPin);
    const noManager = canWrite && !working.some((s) => s.role === 'manager' && s.hasPin);
    const order = (s) => jobs.findIndex(([v]) => v === s.role);
    const list = [...team].sort((a, b) => Number(b.active) - Number(a.active) || order(a) - order(b) || a.name.localeCompare(b.name));
    clear(host).append(
      noManager ? h('div', { class: 'notice team-note' }, icon('shield'), h('span', {}, h('b', {}, t('Votre code de gérant', 'Your manager code')),
        h('small', {}, hotel ? t('Pour rendre de l’argent, faire une remise ou régler un écran', 'To give money back, make a discount or set up a screen') : t('Pour rembourser, retirer un plat ou régler un écran', 'To refund, remove a dish or set up a screen'))),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: createOwn }, t('Créer mon code', 'Create my code'))) : '',
      canWrite && without.length > 1 ? h('div', { class: 'notice team-note' }, icon('lock'), h('span', {}, h('b', {}, t(`${without.length} personnes sans code`, `${without.length} people without a code`))),
        h('button', { class: 'btn', type: 'button', onclick: () => missing(without) }, t('Créer leurs codes', 'Create their codes'))) : '',
      list.length ? h('div', { class: 'team-grid' }, ...list.map(row)) : empty(car ? t('Ajoutez vos agents de comptoir et vos caissiers par leur prénom.', 'Add your desk agents and cashiers by first name.') : hotel ? t('Ajoutez vos réceptionnistes et votre équipe de ménage par leur prénom.', 'Add your receptionists and housekeepers by first name.') : t('Ajoutez vos serveurs, barmans et caissiers par leur prénom.', 'Add your waiters, bartenders and cashiers by first name.'), 'users'));
  }
  function row(s) {
    const signs = signJobs.includes(s.role);
    const blocked = s.blockedUntil && Date.parse(s.blockedUntil) > Date.now();
    const names = tables.filter((x) => x.staffId === s.id).map((x) => x.name).sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
    const line = (iconName, text, tone = '') => h('div', { class: `team-line ${tone}` }, icon(iconName), h('span', {}, text));
    return h('article', { class: `card team-card${s.active ? '' : ' off'}` },
      h('div', { class: 'team-top' }, initial(s.name), h('div', { class: 'team-info' }, h('b', {}, s.name), h('small', {}, jobName(s.role))),
        canWrite ? h('button', { class: 'icon-btn', type: 'button', title: t('Modifier', 'Edit'), 'aria-label': t(`Modifier ${s.name}`, `Edit ${s.name}`), onclick: () => edit(s) }, icon('edit')) : null),
      h('div', { class: 'team-lines' }, ...[!s.active ? line('lock', t('Désactivé', 'Disabled')) : !signs ? line('lock', t('Pas besoin de code', 'No code needed')) : blocked ? line('lock', t(`Bloqué jusqu’à ${fmtTime(s.blockedUntil)}`, `Blocked until ${fmtTime(s.blockedUntil)}`), 'bad') : s.hasPin ? line('lock', t('Code actif', 'Code active'), 'good') : line('lock', t('Sans code', 'No code'), 'todo'),
        s.active && !hotel && TABLE_JOBS.includes(s.role) ? line('table', names.length ? names.join(', ') : t('Toutes les tables', 'All tables')) : null].filter(Boolean)),
      canWrite ? h('div', { class: 'team-actions' },
        s.active && blocked ? h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: async () => { try { await post(`${base}/staff/${s.id}/unblock`); toast(t(`Code de ${s.name} débloqué`, `${s.name}’s code unblocked`)); load(); } catch (err) { toastError(err); } } }, t('Débloquer', 'Unblock')) : null,
        s.active && signs ? h('button', { class: `btn btn-sm${s.hasPin ? '' : ' btn-soft'}`, type: 'button', onclick: () => givePin(s) }, s.hasPin ? t('Nouveau code', 'New code') : t('Créer le code', 'Create code')) : null,
        s.active && !hotel && TABLE_JOBS.includes(s.role) ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => assignTables(ctx, { staffId: s.id, onDone: load }) }, t('Tables', 'Tables')) : null) : null);
  }
  async function createOwn() {
    try {
      const pin = await ownCode(mod.id, meta.user.name);
      await load();
      showPins([{ name: meta.user.name, pin }]);
    } catch (err) { toastError(err); }
  }

  function edit(s) {
    const name = h('input', { value: s?.name || '', maxlength: 60, required: true, autocomplete: 'off', placeholder: t('Grâce', 'Grace') });
    let role = s?.role || jobs[0][0];
    const picks = h('div', { class: 'chips wrap job-pick', role: 'radiogroup' });
    const drawPicks = () => clear(picks).append(...jobs.map(([v, fr, en]) => h('button', { class: `chip${v === role ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(v === role), onclick: () => { role = v; drawPicks(); } }, t(fr, en))),
      // The accountant has no code in the room but an account: same place to look for it, its own form.
      !s && accounts && meta.user.perms.includes('*') ? h('button', { class: 'chip', type: 'button', onclick: () => { m.close(); accounts.add({ role: 'accountant', name: name.value.trim() }); } }, t('Comptable', 'Accountant')) : '');
    drawPicks();
    const phone = h('input', { type: 'tel', value: s?.phone || '', autocomplete: 'off' });
    const active = h('input', { type: 'checkbox', checked: s ? s.active : true });
    const save = h('button', { class: 'btn btn-primary', type: 'submit', form: 'team-form' }, s ? t('Enregistrer', 'Save') : t('Ajouter', 'Add'));
    const form = h('form', { id: 'team-form', class: 'stack', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      if (!name.value.trim()) { name.focus(); return toast(t('Tapez le prénom.', 'Type the first name.'), 'err'); }
      save.disabled = true;
      try {
        const data = { name: name.value.trim(), role, phone: phone.value.trim(), active: active.checked };
        const rec = s ? await put(`${base}/staff/${s.id}`, data) : await post(`${base}/staff`, data);
        // A job that signs gets its code at once.
        const p = signJobs.includes(role) && active.checked && !s?.hasPin ? await newPin(rec) : null;
        m.close();
        await load();
        if (p) showPins([p]); else toast(t('Enregistré', 'Saved'));
      } catch (err) { toastError(err); save.disabled = false; }
    } },
    h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Prénom', 'First name')), name),
    h('div', { class: 'field' }, h('span', { class: 'lbl' }, t('Fonction', 'Job')), picks),
    h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Téléphone (facultatif)', 'Phone (optional)')), phone),
    s ? h('label', { class: 'field field-bool' }, h('span', { class: 'check switch' }, active, h('span', {}, t('Travaille ici', 'Works here'))),
      h('small', { class: 'muted' }, t('Désactivé, son code ne marche plus. Ses ventes restent à son nom.', 'When off, their code stops working. Their sales stay under their name.'))) : null);
    const m = openModal({ title: s ? s.name : t('Ajouter une personne', 'Add a person'), body: form, actions: [
      s ? h('button', { class: 'btn btn-ghost mg-delete', type: 'button', onclick: async () => {
        if (!await confirmDialog(t(`Supprimer la fiche de ${s.name} ? Ses ventes restent à son nom.`, `Delete ${s.name}’s record? Their sales stay under their name.`))) return;
        try { await del(`${base}/staff/${s.id}`); m.close(); load(); } catch (err) { toastError(err); }
      } }, icon('trash'), t('Supprimer', 'Delete')) : null,
      h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), save].filter(Boolean) });
    name.focus();
  }
  await load();
}

/* ---------- Tables of each waiter ---------- */
/** Pick a person, then tap their tables, or a whole zone. A table given to nobody is everyone's. */
export async function assignTables(ctx, { staffId = null, onDone } = {}) {
  const base = `/api/m/${ctx.mod.id}`;
  let team;
  let tables;
  try { [team, tables] = await Promise.all([get(`${base}/staff`), get(`${base}/tables`)]); } catch (err) { return toastError(err); }
  team = team.filter((s) => s.active && TABLE_JOBS.includes(s.role)).sort((a, b) => TABLE_JOBS.indexOf(a.role) - TABLE_JOBS.indexOf(b.role) || a.name.localeCompare(b.name));
  if (!team.length) return toast(t('Ajoutez d’abord vos serveurs dans « Équipe & codes PIN ».', 'First add your waiters in “Team & PIN codes”.'), 'err');
  if (!tables.length) return toast(t('Créez d’abord vos tables.', 'Create your tables first.'), 'err');
  let who = team.find((s) => s.id === staffId) || team[0];
  const nameOf = new Map(team.map((s) => [s.id, s.name]));
  const owner = new Map(tables.map((x) => [x.id, nameOf.has(x.staffId) ? x.staffId : null]));
  const before = new Map(owner);
  const zones = new Map();
  for (const x of [...tables].sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }))) {
    const z = x.zone || t('Salle principale', 'Main room');
    zones.set(z, [...(zones.get(z) || []), x]);
  }
  const body = h('div', { class: 'assign' });
  function draw() {
    const count = (id) => [...owner.values()].filter((v) => v === id).length;
    clear(body).append(
      h('div', { class: 'chips wrap', role: 'radiogroup', 'aria-label': t('Serveur', 'Waiter') }, ...team.map((s) => h('button', { class: `chip${s === who ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(s === who), onclick: () => { who = s; draw(); } }, s.name, count(s.id) ? h('small', {}, ` ${count(s.id)}`) : null))),
      h('p', { class: 'muted small' }, t(`Touchez les tables de ${who.name}. Une table sans nom est servie par tout le monde.`, `Tap ${who.name}’s tables. A table without a name is served by everyone.`)),
      ...[...zones].map(([zone, list]) => {
        const all = list.every((x) => owner.get(x.id) === who.id);
        return h('section', {},
          h('div', { class: 'assign-zone' }, h('b', {}, zone), h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { for (const x of list) owner.set(x.id, all ? null : who.id); draw(); } }, all ? t('Tout enlever', 'Clear all') : t('Toute la zone', 'Whole zone'))),
          h('div', { class: 'assign-grid' }, ...list.map((x) => {
            const o = owner.get(x.id);
            return h('button', { class: `assign-table${o === who.id ? ' mine' : o ? ' other' : ''}`, type: 'button', 'aria-pressed': String(o === who.id), onclick: () => { owner.set(x.id, o === who.id ? null : who.id); draw(); } }, h('b', {}, x.name), h('small', {}, nameOf.get(o) || '—'));
          })));
      }));
  }
  draw();
  const save = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    save.disabled = true;
    try {
      for (const s of team) {
        const ids = tables.filter((x) => owner.get(x.id) === s.id).map((x) => x.id);
        if (tables.some((x) => (owner.get(x.id) === s.id) !== (before.get(x.id) === s.id))) await put(`${base}/staff/${s.id}/tables`, { tableIds: ids });
      }
      m.close();
      toast(t('Tables attribuées', 'Tables assigned'));
      onDone?.();
    } catch (err) { toastError(err); save.disabled = false; }
  } }, t('Enregistrer', 'Save'));
  const m = openModal({ title: t('Attribuer les tables', 'Assign tables'), body, wide: true, actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')), save] });
}

/* ---------- Shared screens ---------- */
export async function screensPage({ content, ctl, company, refreshMeta }) {
  const host = h('div', {}, loading());
  let modes = [];
  let screens = [];
  /** A delay: its name, and the times side by side, saved as soon as one is touched. */
  const delay = (iconName, title, note, key, seconds, choices, now) => {
    const row = h('div', { class: 'delay-picks', role: 'radiogroup', 'aria-label': title });
    const draw = () => clear(row).append(...[...new Set([...choices, now])].sort((a, b) => a - b).map((n) => h('button', { class: n === now ? 'on' : '', type: 'button', role: 'radio', 'aria-checked': String(n === now), onclick: async () => {
      const before = now;
      now = n; draw();
      try { await put('/api/company', { [key]: n }); await refreshMeta(); toast(t('Enregistré', 'Saved')); } catch (err) { now = before; draw(); toastError(err); }
    } }, h('b', {}, String(seconds && n % 60 ? n : seconds ? n / 60 : n)), h('small', {}, seconds && n % 60 ? 's' : 'min'))));
    draw();
    return h('section', { class: 'card delay' }, h('div', { class: 'delay-head' }, tile(icon(iconName)), h('span', {}, h('b', {}, title), h('small', {}, note))), row);
  };
  content.append(pageHead(t('Écrans', 'Screens'),
    h('a', { class: 'btn btn-primary', href: '#/ecran' }, icon('plus'), t('Installer sur cet appareil', 'Set up on this device'))),
  host,
  ['hotel', 'rental'].includes(company.profile?.type) ? '' : h('div', { class: 'delays' },
    delay('erase', t('Effacer une commande abandonnée', 'Clear an abandoned order'), t('Écran des serveurs, sans aucune touche', 'Waiters’ screen, nobody touching it'), 'screenIdle', true, [60, 120, 180, 300], company.screenIdle || 120),
    delay('bell', t('Alerter le gérant', 'Alert the manager'), t('Commande QR que personne ne prépare', 'QR order nobody is preparing'), 'guestLate', false, [2, 3, 5, 10], company.guestLate || 3)));

  async function load() {
    try { const r = await get('/api/screens'); modes = r.modes.map((m) => m.id); screens = r.screens; draw(); } catch (err) { clear(host).append(empty(err.message)); }
  }
  function draw() {
    clear(host).append(screens.length ? h('div', { class: 'screen-row' }, ...screens.map((s) => h('button', { class: 'card screen-card', type: 'button', onclick: () => edit(s), 'aria-label': t(`Modifier ${s.name}`, `Edit ${s.name}`) },
      h('span', { class: `screen-view ${s.mode}${s.pairedAt && !s.online ? ' off' : ''}`, 'aria-hidden': 'true' }, h('span', { class: 'screen-bar' }, icon(MODES[s.mode].icon)), h('span', { class: 'screen-draw' }, ...Array.from({ length: s.mode === 'floor' ? 12 : 3 }, () => h('i', {})))),
      h('span', { class: 'screen-text' }, h('b', {}, s.name), h('small', {}, modeName(s.mode)),
        !s.pairedAt ? badge(t('Non installé', 'Not set up'), 'warn') : s.online ? badge(t('En ligne', 'Online'), 'ok') : badge(t(`Vu à ${fmtTime(s.lastSeenAt)}`, `Seen at ${fmtTime(s.lastSeenAt)}`), 'grey')))))
      : h('div', { class: 'card' }, cardHead('mobile', t('Installer un POS ou une tablette', 'Set up a POS or a tablet')), h('ol', { class: 'mg-steps' }, ...[
        t('Ouvrez Sika Suite sur l’appareil', 'Open Sika Suite on the device'), t('Touchez «\u00a0Installer un écran de service\u00a0»', 'Tap “Set up a service screen”'),
        company.profile?.type === 'rental' ? t('Choisissez Comptoir', 'Choose Rental desk') : company.profile?.type === 'hotel' ? t('Choisissez Réception ou Ménage', 'Choose Front desk or Housekeeping') : t('Choisissez Serveurs, Bar ou Cuisine', 'Choose Waiters, Bar or Kitchen'), t('Verrouillez avec votre code', 'Lock it with your code')].map((x) => h('li', {}, x)))));
  }
  function edit(s) {
    let { mode } = s;
    const name = h('input', { value: s.name, maxlength: 60, autocomplete: 'off' });
    const m = openModal({ title: s.name, body: h('div', { class: 'stack' }, h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Nom', 'Name')), name), modePick(modes, mode, (x) => { mode = x; })), actions: [
      h('button', { class: 'btn btn-ghost mg-delete', type: 'button', onclick: async () => {
        if (!await confirmDialog(t(`Retirer l’écran « ${s.name} » ? L’appareil sera déconnecté tout de suite.`, `Remove the screen “${s.name}”? The device is signed out at once.`), { okLabel: t('Retirer', 'Remove') })) return;
        try { await del(`/api/screens/${s.id}`); m.close(); load(); } catch (err) { toastError(err); }
      } }, icon('trash'), t('Retirer', 'Remove')),
      h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Annuler', 'Cancel')),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
        try { await put(`/api/screens/${s.id}`, { name: name.value, mode }); m.close(); toast(t('Enregistré', 'Saved')); load(); } catch (err) { toastError(err); }
      } }, t('Enregistrer', 'Save'))] });
  }
  await load();
  ctl.every(() => { if (!document.hidden && !document.querySelector('.modal-overlay')) load(); }, 15000);
}
