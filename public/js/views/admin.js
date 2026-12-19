// Administration: remote supervision, team & roles, company settings and modules.
import { get, post, put, state, t, lbl, fmtMoney, fmtDateTime, fmtTime, ROLE_LABEL } from '../core.js';
import { h, icon, pageHead, kpi, badge, table, loading, empty, clear, openModal, toast, toastError, formFor, filePick, readImageField } from '../ui.js';
import { printReceipt, printKitchen, cashDrawer, sampleReceipt, receiptSettings, receiptLogo } from '../receipt.js';
import { hasDevice, deviceInfo, changeServer, printerDeclared, declarePrinter } from '../printer.js';
import { venuePicker } from '../map.js';

const PERM_AREAS = {
  read: { fr: 'Consultation du back-office', en: 'Back-office view' }, pos: { fr: 'Prise de commande', en: 'Order taking' },
  serve: { fr: 'Service des plats prêts', en: 'Serving ready items' }, cash: { fr: 'Encaissement, annulation, clôture', en: 'Payments, cancellations, closing' },
  kitchen: { fr: 'Écran cuisine / bar', en: 'Kitchen / bar screen' }, reports: { fr: 'Rapports & factures', en: 'Reports & invoices' },
  manage: { fr: 'Gestion du catalogue', en: 'Catalogue management' }, finance: { fr: 'Finance', en: 'Finance' },
  hr: { fr: 'Ressources humaines', en: 'Human resources' }, supervise: { fr: 'Supervision', en: 'Supervision' },
  settings: { fr: 'Paramètres de l’établissement', en: 'Venue settings' }, users: { fr: 'Équipe & accès', en: 'Team & access' },
};
/** The kind of venue as its owner chose it ("Boîte de nuit"), never the name of the engine behind it. */
const moduleOf = (id) => state.meta?.modules.find((m) => m.id === id);

export function permLabel(p) {
  if (p === '*') return t('Accès total', 'Full access');
  const [mod, area] = p.split('.');
  const modName = lbl(moduleOf(mod)?.name) || mod;
  if (area === '*') return `${t('Tous les droits', 'All rights')} · ${modName}`;
  return `${lbl(PERM_AREAS[area]) || area} · ${modName}`;
}

/* ============================================================================
   Remote supervision
   ============================================================================ */
export async function supervisionPage({ content, ctl }) {
  const stamp = h('span', { class: 'muted small' });
  const live = h('span', { class: 'badge ok' }, h('span', { class: 'dot on' }), t('En direct', 'Live'));
  const modulesHost = h('div', { class: 'stack' }, loading());
  const membersHost = h('div', {}, loading());
  const activityHost = h('div', { class: 'stack' }, loading());
  const onlineKpi = h('div', { class: 'kpis' });

  content.append(
    pageHead(t('Supervision à distance', 'Remote supervision'),
      t('Suivez votre établissement en temps réel, où que vous soyez.', 'Follow your venue in real time, wherever you are.'),
      live, stamp),
    onlineKpi,
    h('div', { class: 'grid-2' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Indicateurs de l’établissement', 'Venue figures'))), modulesHost),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Activité récente', 'Recent activity'))), activityHost)),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Équipe', 'Team'))), membersHost));

  async function refresh() {
    try {
      const s = await get('/api/supervision');
      stamp.textContent = `${t('Mis à jour', 'Updated')} ${fmtTime(s.generatedAt)}`;
      clear(onlineKpi).append(
        kpi({ label: t('Membres en ligne', 'Members online'), value: `${s.onlineCount}/${s.members.filter((m) => m.active).length}`, iconName: 'users' }),
        ...s.modules.map((m) => {
          const rev = m.kpis.find((k) => k.key === 'revenueToday' || k.key === 'revenueMonth');
          return rev ? kpi({
            label: `${m.name} · ${lbl(rev.label)}`, value: fmtMoney(rev.value),
            iconName: 'cash',
          }) : null;
        }));
      clear(modulesHost).append(...s.modules.map((m) => h('div', { style: { padding: '.8rem', borderRadius: '14px', background: 'var(--p-50)', border: '1px solid var(--p-100)' } },
        h('b', {}, m.name), h('div', { class: 'small muted' }, lbl(m.type)),
        h('div', { class: 'grid-auto', style: { gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '.6rem', marginTop: '.5rem' } },
          ...m.kpis.map((k) => h('div', {},
            h('div', { class: 'small muted' }, lbl(k.label)),
            h('div', { style: { fontWeight: 800, fontSize: '1.15rem', color: k.alert ? 'var(--danger)' : 'var(--ink)' } }, k.money ? fmtMoney(k.value) : String(k.value))))),
        m.occupiedTables.length ? h('div', { class: 'sup-tables' }, ...m.occupiedTables.map((x) => h('span', {}, h('b', {}, x.name), ' ',
          [x.todo?.new ? t(`${x.todo.new} à préparer`, `${x.todo.new} to prepare`) : '', x.todo?.ready ? t(`${x.todo.ready} à servir`, `${x.todo.ready} to serve`) : '',
            x.total != null ? fmtMoney(x.total) : x.todo ? t('déjà payée', 'already paid') : t('client présent', 'guest here')].filter(Boolean).join(' · ')))) : null)));
      clear(membersHost).append(table([
        { label: t('Nom', 'Name'), render: (u) => h('span', { class: 'gap' }, h('span', { class: `dot${u.online && u.active ? ' on' : ''}` }), u.name) },
        { label: t('Rôle', 'Role'), render: (u) => lbl(ROLE_LABEL[u.role]) || u.role },
        { label: t('Statut', 'Status'), render: (u) => u.active ? badge(u.online ? t('En ligne', 'Online') : t('Hors ligne', 'Offline'), u.online ? 'ok' : 'grey') : badge(t('Désactivé', 'Disabled'), 'danger') },
        { label: t('Dernière activité', 'Last seen'), render: (u) => fmtDateTime(u.lastSeenAt) },
      ], s.members));
      clear(activityHost).append(s.activity.length ? h('ol', { style: { listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '.5rem', maxHeight: '420px', overflow: 'auto' } },
        ...s.activity.map((a) => h('li', { style: { display: 'grid', gridTemplateColumns: '64px 1fr', gap: '.6rem', fontSize: '.9rem', borderBottom: '1px dashed var(--line)', paddingBottom: '.45rem' } },
          h('span', { class: 'muted small' }, fmtTime(a.at)),
          h('span', {}, h('b', {}, a.userName || '—'), ' · ', actionLabel(a.action), a.detail ? h('span', { class: 'muted' }, ` — ${a.detail}`) : null))))
        : empty(t('Aucune activité pour l’instant.', 'No activity yet.'), 'eye'));
    } catch (err) {
      toastError(err);
    }
  }
  await refresh();
  ctl.every(refresh, 10000);
}

function actionLabel(a) {
  const map = {
    'order.created': t('a ouvert une commande', 'opened an order'), 'order.items_added': t('a ajouté des articles', 'added items'),
    'order.served': t('a servi toute la commande', 'served the whole order'), 'order.cancelled': t('a annulé une commande', 'cancelled an order'), 'invoice.issued': t('a émis une facture', 'issued an invoice'),
    'order.partial_payment': t('a encaissé un acompte', 'took a partial payment'), 'auth.login': t('s’est connecté', 'signed in'),
    'record.created': t('a créé', 'created'), 'record.updated': t('a modifié', 'updated'), 'record.deleted': t('a supprimé', 'deleted'),
    'member.created': t('a ajouté un membre', 'added a member'), 'member.updated': t('a modifié un membre', 'updated a member'),
    'company.updated': t('a modifié l’établissement', 'updated the venue'), 'company.created': t('a créé l’établissement', 'created the venue'),
  };
  if (map[a]) return map[a];
  const step = { new: ['nouveau', 'new'], preparing: ['en préparation', 'preparing'], ready: ['prêt', 'ready'], served: ['servi', 'served'], cancelled: ['annulé', 'cancelled'] }[a.slice(11)];
  if (a.startsWith('order.item_')) return t(`a mis à jour un article (${step?.[0] || a.slice(11)})`, `updated an item (${step?.[1] || a.slice(11)})`);
  return a;
}

/* ============================================================================
   Team, roles and access
   ============================================================================ */
export async function membersPage({ content, user }) {
  const meta = state.meta;
  // Same rule as the server: a manager only handles the accounts below their rank (and their own).
  const full = user.perms.includes('*');
  const inReach = (role) => full || !['owner', 'admin', 'manager'].includes(role);
  const assignable = meta.roles.filter((r) => r.assignable && (r.id !== 'admin' || user.role === 'owner') && inReach(r.id));
  const canEdit = (m) => m.id === user.id || inReach(m.role);
  const host = h('div', {}, loading());
  content.append(pageHead(t('Équipe & rôles', 'Team & roles'),
    t('Chaque membre accède uniquement aux modules et actions de son rôle.', 'Each member only accesses the modules and actions of their role.'),
    h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openEdit(null) }, icon('plus'), t('Ajouter un membre', 'Add a member'))),
    host,
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', {}, t('Rôles et autorisations', 'Roles & permissions'))),
      h('div', { class: 'grid-auto', style: { gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' } },
        ...meta.roles.map((r) => h('div', { style: { border: '1px solid var(--line)', borderRadius: '14px', padding: '.9rem' } },
          h('b', {}, lbl(r.label)),
          h('div', { class: 'stack', style: { marginTop: '.45rem' } }, ...(ROLE_PERMS[r.id] || []).filter((p) => !/^(restaurant|bar)\./.test(p) || moduleOf(p.split('.')[0])).map((p) => h('div', { class: 'small' }, '✓ ', permLabel(p)))))))));

  async function refresh() {
    try {
      const members = await get('/api/members');
      clear(host).append(table([
        { label: t('Membre', 'Member'), render: (m) => h('span', { class: 'gap' }, h('span', { class: `dot${m.online && m.active ? ' on' : ''}` }), h('span', {}, m.name), m.id === user.id ? badge(t('Vous', 'You'), '') : null) },
        { label: 'E-mail', render: (m) => m.email },
        { label: t('Rôle', 'Role'), render: (m) => badge(lbl(ROLE_LABEL[m.role]) || m.role, m.role === 'owner' ? 'ok' : '') },
        { label: t('Statut', 'Status'), render: (m) => m.active ? t('Actif', 'Active') : badge(t('Désactivé', 'Disabled'), 'danger') },
        { label: '', className: 'right', render: (m) => canEdit(m) ? h('div', { class: 'row-actions' }, h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openEdit(m) }, icon('edit'), t('Modifier', 'Edit'))) : null },
      ], members, { rowKey: (m) => m.id }));
    } catch (err) { clear(host).append(empty(err.message)); }
  }

  function openEdit(m) {
    const isNew = !m;
    const fields = [
      { name: 'name', type: 'text', required: true, label: { fr: 'Nom complet', en: 'Full name' } },
      { name: 'email', type: 'email', required: isNew, label: { fr: 'E-mail (identifiant)', en: 'Email (login)' } },
      { name: 'role', type: 'select', required: true, label: { fr: 'Rôle', en: 'Role' }, options: assignable.map((r) => ({ v: r.id, fr: lbl(r.label), en: lbl(r.label) })) },
      { name: 'password', type: 'text', required: isNew, label: { fr: isNew ? 'Mot de passe initial (8 caractères min.)' : 'Nouveau mot de passe (facultatif)', en: isNew ? 'Initial password (8 characters min.)' : 'New password (optional)' } },
      { name: 'active', type: 'bool', label: { fr: 'Compte actif', en: 'Account active' } },
    ];
    const form = formFor(isNew ? fields.filter((f) => f.name !== 'active') : fields, m ? { name: m.name, email: m.email, role: m.role, active: m.active, password: '' } : { role: 'waiter' });
    if (!isNew) {
      const email = form.controls.email;
      email.disabled = true;
      if (m.role === 'owner' || m.id === user.id) form.controls.role.disabled = true;
      if (m.id === user.id) form.controls.active.disabled = true;
    }
    const save = h('button', { class: 'btn btn-primary', type: 'button' }, isNew ? t('Créer le membre', 'Create member') : t('Enregistrer', 'Save'));
    const modal = openModal({ title: isNew ? t('Nouveau membre', 'New member') : m.name, body: form.node, actions: [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, t('Annuler', 'Cancel')), save] });
    save.onclick = async () => {
      form.clearErrors();
      const data = form.collect();
      if (!data.password) delete data.password;
      if (!isNew) { delete data.email; if (m.role === 'owner' || m.id === user.id) delete data.role; if (m.id === user.id) delete data.active; }
      save.disabled = true;
      try {
        if (isNew) await post('/api/members', data);
        else await put(`/api/members/${m.id}`, data);
        modal.close();
        toast(t('Membre enregistré', 'Member saved'));
        refresh();
      } catch (err) {
        if (err.details?.fields) form.setError(err.details.fields);
        toastError(err);
      } finally { save.disabled = false; }
    };
  }

  await refresh();
}

// Default permission lists shown in the roles reference (mirrors server/src/roles.js).
const ROLE_PERMS = {
  owner: ['*'], admin: ['*'],
  manager: ['restaurant.*', 'bar.*', 'core.settings', 'core.supervise', 'core.users'],
  cashier: ['restaurant.pos', 'restaurant.cash', 'bar.pos', 'bar.cash'],
  waiter: ['restaurant.pos', 'restaurant.serve', 'bar.pos', 'bar.serve'],
  kitchen: ['restaurant.kitchen', 'bar.kitchen'],
  barman: ['restaurant.bar', 'restaurant.pos', 'restaurant.serve', 'bar.pos', 'bar.serve', 'bar.bar', 'bar.cash'],
  driver: ['restaurant.deliver', 'bar.deliver'],
  accountant: ['restaurant.reports', 'bar.reports'],
  employee: ['restaurant.read', 'bar.read'],
};

/* ============================================================================
   Company settings & modules
   ============================================================================ */
export async function settingsPage({ content, company, refreshMeta, rerender, user }) {
  const canEdit = user.perms.includes('*') || user.perms.includes('core.settings');
  const f = [
    { name: 'name', type: 'text', required: true, label: { fr: 'Nom de l’établissement', en: 'Venue name' } },
    { name: 'establishmentType', type: 'select', required: true, label: { fr: 'Type d’établissement', en: 'Kind of venue' }, options: [
      { v: 'restaurant', fr: 'Restaurant', en: 'Restaurant' }, { v: 'bar', fr: 'Bar', en: 'Bar' },
      { v: 'lounge', fr: 'Lounge bar', en: 'Lounge bar' }, { v: 'nightclub', fr: 'Boîte de nuit', en: 'Nightclub' }] },
    { name: 'currency', type: 'select', required: true, label: { fr: 'Devise', en: 'Currency' }, options: ['XOF', 'XAF', 'GNF', 'CDF', 'MAD', 'NGN', 'GHS', 'KES', 'ZAR', 'EUR', 'USD'].map((c) => ({ v: c, fr: c, en: c })) },
    { name: 'taxRate', type: 'number', label: { fr: 'TVA appliquée aux ventes (%)', en: 'Sales tax rate (%)' } },
    { name: 'language', type: 'select', required: true, label: { fr: 'Langue par défaut', en: 'Default language' }, options: [{ v: 'fr', fr: 'Français', en: 'French' }, { v: 'en', fr: 'Anglais', en: 'English' }] },
    { name: 'phone', type: 'phone', label: { fr: 'Téléphone', en: 'Phone' } },
    { name: 'address', type: 'textarea', label: { fr: 'Adresse (affichée sur les factures)', en: 'Address (shown on invoices)' } },
  ];
  const form = formFor(f, company);
  const guest = guestPageSettings(company, canEdit);
  const momo = mobileMoneySettings(company, canEdit);
  const receipt = receiptSettingsCard(company, canEdit);
  const venue = venuePlaceCard(company, canEdit);
  const how = venueModeCard(company, canEdit, form);
  const save = h('button', { class: 'btn btn-primary', type: 'button', disabled: !canEdit }, icon('check'), t('Enregistrer', 'Save'));
  save.onclick = async () => {
    form.clearErrors();
    guest.form.clearErrors();
    momo.form.clearErrors();
    save.disabled = true;
    try {
      const data = { ...form.collect(), ...(await guest.collect()), mobileMoney: momo.collect(), receipt: receipt.collect(), ...venue.collect(), ...how.collect() };
      data.taxRate = Number(data.taxRate) || 0;
      await put('/api/company', data);
      await refreshMeta();
      toast(t('Paramètres enregistrés', 'Settings saved'));
      rerender();
    } catch (err) {
      if (err.details?.fields) { form.setError(err.details.fields); guest.form.setError(err.details.fields); momo.form.setError(err.details.fields); }
      toastError(err);
      save.disabled = false;
    }
  };

  const settingsForm = h('form', { class: 'settings-form', onsubmit: (e) => { e.preventDefault(); if (canEdit && !save.disabled) save.onclick(); } },
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', {}, t('Informations', 'Information'))),
      form.node),
    how.node,
    venue.node,
    guest.node,
    momo.node,
    receipt.node,
    canEdit ? h('div', { class: 'gap', style: { justifyContent: 'flex-end' } }, save) : h('p', { class: 'muted' }, t('Seuls les administrateurs peuvent modifier ces paramètres.', 'Only administrators can change these settings.')));
  content.append(pageHead(t('Mon établissement', 'My venue'), t('Identité, type d’établissement, devise, TVA et page client.', 'Identity, kind of venue, currency, tax and guest page.')), settingsForm);
}

/**
 * Where the venue is on the map (company.online.origin). The guests' and riders' "Itinéraire"
 * goes to this exact point: needed for takeaway and dine-in too, so it is set here even when
 * delivery is off. Same point as in "Commande en ligne".
 */
function venuePlaceCard(company, canEdit) {
  const start = company.online?.origin || null;
  let point = start;
  const badgeHolder = h('span');
  const prompt = h('div', { class: 'notice' }, icon('pin'), h('span', {}, t('Placez votre établissement sur la carte pour que les clients et livreurs vous trouvent.', 'Place your venue on the map so customers and riders can find you.')));
  const okText = h('p', { class: 'muted small' }, t('Le bouton « Itinéraire » de vos clients et de vos livreurs mène à ce point exact (Plans sur iPhone, Google Maps sur Android).', 'The “Directions” button of your customers and riders leads to this exact point (Apple Maps on iPhone, Google Maps on Android).'));
  const show = () => {
    clear(badgeHolder).append(point ? badge(t('Placé sur la carte', 'On the map'), 'ok') : badge(t('À placer', 'To place'), 'warn'));
    prompt.hidden = !!point;
    okText.hidden = !point;
  };
  const picker = venuePicker({ point, editable: canEdit, onPick: (p) => { point = p; show(); } });
  show();
  return {
    node: h('div', { class: 'card', id: 'venue-place' },
      h('div', { class: 'card-head' }, h('h3', {}, t('Position sur la carte', 'Location on the map')), badgeHolder),
      prompt, okText, picker.el),
    collect: () => (point && (point.lat !== start?.lat || point.lng !== start?.lng) ? { online: { origin: point } } : {}),
  };
}

/**
 * How the venue works, in plain words, following its type (server: src/venue.js).
 * Restaurant: kitchen + bar screens. Bar / lounge: kitchen on or off.
 * Nightclub: no kitchen, no delivery or online orders; VIP tables and bottles.
 */
function venueModeCard(company, canEdit, form) {
  const kitchen = h('input', { type: 'checkbox', checked: company.profile?.kitchen ?? company.establishmentType === 'lounge', disabled: !canEdit });
  const body = h('div', {});
  const typeOf = () => form.controls.establishmentType?.value || company.establishmentType || 'restaurant';
  const line = (ic, text) => h('li', {}, icon(ic), h('span', {}, text));
  const draw = () => {
    const type = typeOf();
    const lines = {
      restaurant: [
        line('kitchen', t('Écran Cuisine : les plats commandés, pour les cuisiniers.', 'Kitchen screen: dishes ordered, for the cooks.')),
        line('cocktail', t('Écran Bar : les boissons commandées, pour le barman.', 'Bar screen: drinks ordered, for the barman.')),
        line('scooter', t('Livraison et commande en ligne possibles.', 'Delivery and online ordering available.')),
      ],
      nightclub: [
        line('table', t('Tables VIP : cochez « VIP » sur une table (carré, box…).', 'VIP tables: tick “VIP” on a table (lounge area, box…).')),
        line('bottle', t('Service bouteilles à table, commandes QR depuis la table.', 'Bottle service at the table, QR orders from the table.')),
        line('cocktail', t('Tout part à l’écran Bar. Pas de cuisine, pas de livraison ni de commande en ligne.', 'Everything goes to the Bar screen. No kitchen, no delivery or online orders.')),
      ],
    }[type];
    const isBar = type === 'bar' || type === 'lounge';
    clear(body).append(
      lines ? h('ul', { class: 'mode-list' }, ...lines) : null,
      isBar ? h('div', { class: 'form-grid' },
        h('label', { class: 'field wide' }, h('span', { class: 'check switch' }, kitchen,
          h('span', {}, h('b', {}, t('Notre établissement a une cuisine', 'We have a kitchen')), h('small', { class: 'muted', style: { display: 'block' } },
            t('Oui : les plats vont à l’écran Cuisine (rôle Cuisinier), les boissons à l’écran Bar (rôle Barman). Non : tout va au Bar.', 'Yes: dishes go to the Kitchen screen (Cook role), drinks to the Bar screen (Barman role). No: everything goes to the Bar.'))))),
      ) : null,
    );
  };
  draw();
  form.controls.establishmentType?.addEventListener('change', draw);
  const node = h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, t('Comment fonctionne votre établissement', 'How your venue works'))), body);
  const collect = () => {
    const type = typeOf();
    const out = {};
    if (type === 'bar' || type === 'lounge') out.kitchen = kitchen.checked;
    return out;
  };
  return { node, collect };
}

/** Till receipts: paper width of the thermal printer, automatic printing, closing line. */
function receiptSettingsCard(company, canEdit) {
  const r = receiptSettings(company);
  const width = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': t('Largeur du papier', 'Paper width') });
  let chosen = r.width;
  const drawWidth = () => clear(width).append(...[['58', t('58 mm (petite)', '58 mm (small)')], ['80', t('80 mm (standard)', '80 mm (standard)')]].map(([v, label]) =>
    h('button', { class: `seg${chosen === v ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(chosen === v), disabled: !canEdit, onclick: () => { chosen = v; drawWidth(); } }, label)));
  drawWidth();
  const auto = h('input', { type: 'checkbox', checked: r.auto, disabled: !canEdit });
  const kitchen = h('input', { type: 'checkbox', checked: r.kitchen, disabled: !canEdit });
  const drawer = h('input', { type: 'checkbox', checked: r.drawer, disabled: !canEdit });
  const device = hasDevice();
  // Kept on this device only, at once: another phone of the same venue may have no printer.
  const here = device ? null : h('input', { type: 'checkbox', checked: printerDeclared(), onchange: () => { declarePrinter(here.checked); toast(here.checked ? t('Les tickets s’imprimeront depuis cet appareil', 'Receipts will print from this device') : t('Cet appareil proposera d’imprimer ou d’envoyer le ticket', 'This device will offer to print or send the receipt')); } });
  // Inside the Sika Caisse app: what the till reports about its printer.
  const status = h('span', { class: 'muted small' }, device ? t('Caisse Sunmi : vérification…', 'Sunmi till: checking…') : t('Imprimante thermique USB ou Bluetooth', 'USB or Bluetooth thermal printer'));
  if (device) deviceInfo(true).then((d) => {
    const state = { ready: t('prête', 'ready'), 'no-paper': t('plus de papier', 'out of paper'), error: t('en erreur', 'error'), none: t('absente', 'missing') }[d?.printer] || t('inconnue', 'unknown');
    status.textContent = d ? `${d.model || 'Sunmi'} · ${t('imprimante', 'printer')} ${state}${d.paper ? ` · ${d.paper} mm` : ''}` : t('Caisse : imprimante injoignable', 'Till: printer unreachable');
  });
  const footer = h('input', { type: 'text', maxlength: 120, value: r.footer, disabled: !canEdit, placeholder: t('Merci de votre visite !', 'Thank you for your visit!') });
  const test = h('button', { class: 'btn', type: 'button', onclick: () => {
    const preview = { ...company, receipt: { width: chosen, auto: auto.checked, footer: footer.value } };
    printReceipt(sampleReceipt(), preview, { logoUrl: receiptLogo(company, company.modules?.[0] || 'restaurant') });
  } }, icon('print'), t('Imprimer un ticket test', 'Print a test receipt'));
  const testKitchen = h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => printKitchen({
    place: 'T1', order: 'CMD-000000', at: new Date().toISOString(),
    lines: [{ qty: 2, name: t('Poulet braisé', 'Grilled chicken'), note: t('Bien cuit', 'Well done') }, { qty: 1, name: t('Saka-saka', 'Saka-saka') }],
  }, { ...company, receipt: { width: chosen } }, { force: true }) }, t('Bon cuisine test', 'Test kitchen ticket'));
  const testDrawer = device ? h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => cashDrawer(company, [], { force: true }) }, icon('cash'), t('Ouvrir le tiroir', 'Open drawer')) : null;
  const server = device ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => changeServer() }, t('Changer l’adresse du serveur', 'Change server address')) : null;
  const node = h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, t('Impression des tickets', 'Receipt printing')),
      status),
    h('div', { class: 'form-grid' },
      h('div', { class: 'field' }, h('span', { class: 'lbl' }, t('Largeur du papier', 'Paper width')), width),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Message en bas du ticket', 'Line at the bottom of the receipt')), footer),
      here ? h('label', { class: 'field wide' }, h('span', { class: 'check switch' }, here,
        h('span', {}, t('Une imprimante de tickets est branchée à cet appareil', 'A receipt printer is connected to this device'),
          h('small', { class: 'muted', style: { display: 'block' } }, t('Sans imprimante, la caisse propose d’imprimer, d’envoyer le ticket par WhatsApp ou SMS, ou de s’en passer.', 'Without one, the till offers to print, to send the receipt by WhatsApp or SMS, or to go without.'))))) : null,
      h('label', { class: 'field wide' }, h('span', { class: 'check switch' }, auto,
        h('span', {}, t('Imprimer le ticket automatiquement à chaque encaissement (espèces, carte, MoMo ou Airtel confirmé)', 'Print the receipt automatically on every payment (cash, card, confirmed MoMo or Airtel)')))),
      h('label', { class: 'field wide' }, h('span', { class: 'check switch' }, kitchen,
        h('span', {}, t('Imprimer un bon cuisine à chaque envoi en cuisine (aussi sans réseau)', 'Print a kitchen ticket each time an order is sent (also without network)')))),
      h('label', { class: 'field wide' }, h('span', { class: 'check switch' }, drawer,
        h('span', {}, t('Ouvrir le tiroir-caisse à chaque encaissement en espèces (caisse Sunmi)', 'Open the cash drawer on every cash payment (Sunmi till)'))))),
    h('div', { class: 'gap', style: { justifyContent: 'space-between' } },
      h('p', { class: 'muted small', style: { margin: 0, maxWidth: '60ch' } }, device
        ? t('Caisse Sunmi : les tickets sortent directement sur l’imprimante intégrée, sans fenêtre d’impression.', 'Sunmi till: tickets print directly on the built-in printer, with no print window.')
        : t('L’impression passe par la fenêtre d’impression de l’ordinateur ou de la tablette : choisissez l’imprimante de tickets une fois, elle sera reproposée ensuite. Sur une caisse Sunmi, installez l’appli Sika Caisse pour imprimer sans fenêtre et ouvrir le tiroir.',
          'Printing goes through the computer or tablet print window: pick the receipt printer once and it is offered again next time. On a Sunmi till, install the Sika Caisse app to print without a window and open the drawer.')),
      h('div', { class: 'gap' }, server, testDrawer, testKitchen, test)));
  return { node, collect: () => ({ width: chosen, auto: auto.checked, footer: footer.value.trim(), kitchen: kitchen.checked, drawer: drawer.checked }) };
}

/** Settings of the page guests see after scanning a table QR code (branding, ordering switch). */
/** Mobile money (pilot): the guest pays the venue's own MTN / Airtel merchant account by USSD. */
function mobileMoneySettings(company, canEdit) {
  const mm = company.mobileMoney || {};
  const OPS = [
    { id: 'mtn', label: 'MTN MoMo', ussd: '*105#' },
    { id: 'airtel', label: 'Airtel Money', ussd: '*128#' },
  ];
  const fields = OPS.flatMap((o) => [
    { name: `${o.id}_enabled`, type: 'bool', label: { fr: `Proposer ${o.label} aux clients`, en: `Offer ${o.label} to guests` } },
    { name: `${o.id}_merchant`, type: 'text', label: { fr: `${o.label} : numéro ou code marchand`, en: `${o.label}: merchant number or code` } },
    { name: `${o.id}_name`, type: 'text', label: { fr: `${o.label} : nom affiché sur le compte (pour que le client vérifie)`, en: `${o.label}: name shown on the account (so guests can check)` } },
    { name: `${o.id}_ussd`, type: 'text', label: { fr: `${o.label} : code USSD (par défaut ${o.ussd}, à confirmer auprès de l’opérateur)`, en: `${o.label}: USSD code (default ${o.ussd}, to confirm with the operator)` } },
  ]);
  const values = {};
  for (const o of OPS) {
    const m = mm[o.id] || {};
    Object.assign(values, { [`${o.id}_enabled`]: !!m.enabled, [`${o.id}_merchant`]: m.merchant || '', [`${o.id}_name`]: m.name || '', [`${o.id}_ussd`]: m.ussd || o.ussd });
  }
  const form = formFor(fields, values);
  const node = h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, t('Paiement Mobile Money', 'Mobile money payment')),
      h('span', { class: 'muted small' }, t('Le client paie directement sur votre compte marchand. L’argent ne passe pas par Sika. À la caisse, vérifiez le SMS reçu puis cliquez « Paiement reçu ».',
        'Guests pay straight into your merchant account. The money never goes through Sika. At the till, check the SMS you received, then click “Payment received”.'))),
    form.node);
  if (!canEdit) node.querySelectorAll('input, textarea').forEach((el) => { el.disabled = true; });
  return {
    node,
    form,
    collect() {
      const d = form.collect();
      return Object.fromEntries(OPS.map((o) => [o.id, { enabled: !!d[`${o.id}_enabled`], merchant: (d[`${o.id}_merchant`] || '').trim(), name: (d[`${o.id}_name`] || '').trim(), ussd: (d[`${o.id}_ussd`] || '').trim() }]));
    },
  };
}

function guestPageSettings(company, canEdit) {
  const fields = [
    { name: 'qrOrdering', type: 'bool', label: { fr: 'Les clients peuvent commander depuis leur table', en: 'Guests can order from their table' } },
    { name: 'hours', type: 'text', label: { fr: 'Horaires (ex. Tous les jours, 11h – 23h)', en: 'Opening hours (e.g. Every day, 11am – 11pm)' } },
    { name: 'description', type: 'textarea', label: { fr: 'Courte présentation affichée aux clients', en: 'Short description shown to guests' } },
    { name: 'publicUrl', type: 'text', label: { fr: 'Adresse des QR codes (laisser vide : adresse actuelle du site)', en: 'QR code address (leave empty: current site address)' } },
  ];
  const form = formFor(fields, company);
  const accent = h('input', { type: 'color', style: { width: '64px', height: '40px', padding: '2px' }, value: company.accentColor || '#6d28d9', 'aria-label': t('Couleur principale', 'Main color'), disabled: !canEdit });
  let accentTouched = false;
  let accentReset = false;
  accent.addEventListener('input', () => { accentTouched = true; accentReset = false; });
  const resetAccent = h('button', { class: 'btn btn-sm btn-ghost', type: 'button', disabled: !canEdit, onclick: () => { accent.value = '#6d28d9'; accentReset = true; } }, t('Couleur Sika', 'Sika color'));

  const images = {};
  const imageField = (key, label, opts, current) => {
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', 'aria-label': label, disabled: !canEdit });
    const st = { removed: false };
    const pick = filePick(input, { image: true, wide: key === 'cover', onRemove: () => { st.removed = true; },
      current: current ? `/api/public/${(company.modules || [])[0]}/${company.id}/image/brand/${key}?v=${Date.now()}` : '' });
    input.addEventListener('change', () => { if (input.files?.[0]) st.removed = false; });
    images[key] = { input, opts, state: st };
    return h('label', { class: 'field' }, h('span', { class: 'lbl' }, lbl(label)), pick, h('span', { class: 'err', 'data-err': key }));
  };

  const node = h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, t('Page client (QR code)', 'Guest page (QR code)')),
      h('span', { class: 'muted small' }, t('Ce que voient vos clients après avoir scanné le QR code de leur table.', 'What guests see after scanning their table’s QR code.'))),
    form.node,
    h('div', { class: 'form-grid' },
      imageField('logo', { fr: 'Logo', en: 'Logo' }, { maxSide: 512, keepPng: true }, company.hasLogo),
      imageField('cover', { fr: 'Photo de couverture', en: 'Cover photo' }, { maxSide: 1400 }, company.hasCover),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Couleur principale', 'Main color')), h('div', { class: 'gap' }, accent, resetAccent))));
  if (!canEdit) node.querySelectorAll('input, textarea').forEach((el) => { el.disabled = true; });

  return {
    node,
    form: {
      clearErrors: () => { form.clearErrors(); node.querySelectorAll('.form-grid .err').forEach((e) => { e.textContent = ''; }); },
      setError: (f) => { form.setError(f); for (const k of ['logo', 'cover']) { const e = node.querySelector(`[data-err="${k}"]`); if (e && f[k]) e.textContent = t('Image invalide ou trop lourde', 'Invalid or too large image'); } },
    },
    async collect() {
      const data = form.collect();
      if (accentReset) data.accentColor = '';
      else if (accentTouched) data.accentColor = accent.value;
      for (const [key, { input, opts, state: st }] of Object.entries(images)) {
        if (st.removed) data[key] = null;
        else {
          const file = await readImageField(input, opts);
          if (file) data[key] = file.data;
        }
      }
      return data;
    },
  };
}
