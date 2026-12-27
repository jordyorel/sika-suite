// Administration: company settings and modules.
import { put, state, t, lbl } from '../core.js';
import { h, icon, pageHead, badge, clear, openModal, toast, toastError, formFor, filePick, readImageField } from '../ui.js';
import { printReceipt, printKitchen, cashDrawer, sampleReceipt, receiptSettings, receiptLogo } from '../receipt.js';
import { hasDevice, deviceInfo, changeServer, printerDeclared, declarePrinter } from '../printer.js';
import { venuePicker, pointMap } from '../map.js';

/* ============================================================================
   Mon établissement: every setting readable at a glance, one card per subject.
   "Modifier" opens the subject alone and saves only its own fields.
   ============================================================================ */
const TYPES = [
  { v: 'restaurant', fr: 'Restaurant', en: 'Restaurant' }, { v: 'bar', fr: 'Bar', en: 'Bar' },
  { v: 'lounge', fr: 'Lounge bar', en: 'Lounge bar' }, { v: 'nightclub', fr: 'Boîte de nuit', en: 'Nightclub' }, { v: 'hotel', fr: 'Hôtel', en: 'Hotel' }, { v: 'rental', fr: 'Location de véhicules', en: 'Vehicle rental' }];
/** The kinds this venue may become: one still being tried is not offered (src/app.js). */
const openTypes = () => { const known = (state.meta?.establishmentTypes || []).map((x) => x.id); return known.length ? TYPES.filter((x) => known.includes(x.v)) : TYPES; };
const typeLabel = (v) => lbl(TYPES.find((x) => x.v === v) || TYPES[0]);
const yesNo = (v) => (v ? t('Oui', 'Yes') : t('Non', 'No'));

export async function settingsPage({ content, company, refreshMeta, rerender, user }) {
  const canEdit = user.perms.includes('*') || user.perms.includes('core.settings');
  const mod = company.modules?.[0] || 'restaurant';
  const image = (key) => `/api/public/${mod}/${company.id}/image/brand/${key}?v=${Date.now()}`;

  /** The window of one subject: `part` is { node, collect, form? }. */
  const edit = (title, part) => {
    const save = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
      part.form?.clearErrors();
      save.disabled = true;
      try {
        await put('/api/company', await part.collect());
        await refreshMeta();
        toast(t('Modifications enregistrées', 'Changes saved'));
        modal.close();
        rerender();
      } catch (err) {
        if (err.details?.fields) part.form?.setError(err.details.fields);
        toastError(err);
        save.disabled = false;
      }
    } }, t('Enregistrer', 'Save'));
    const modal = openModal({ title, wide: true, actions: [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, t('Annuler', 'Cancel')), save],
      body: h('form', { class: 'venue-edit', onsubmit: (e) => { e.preventDefault(); if (!save.disabled) save.click(); } }, part.node, h('button', { type: 'submit', hidden: true })) });
  };
  const card = (ic, title, makePart, ...body) => h('section', { class: 'card venue-card' },
    h('div', { class: 'venue-card-head' }, h('span', { class: 'mg-tile' }, icon(ic)), h('h3', {}, title),
      canEdit && makePart ? h('button', { class: 'btn', type: 'button', 'aria-label': `${t('Modifier', 'Edit')} : ${title}`, onclick: () => edit(title, makePart()) }, t('Modifier', 'Edit')) : null),
    ...body);
  const line = (k, v) => h('div', { class: 'venue-line' }, h('span', {}, k), h('b', {}, h('span', {}, v || '—')));

  const pictures = () => edit(t('Logo et photo de couverture', 'Logo and cover photo'), picturesPart(company, image));
  const operator = (id, name, img) => {
    const m = company.mobileMoney?.[id] || {};
    return h('div', { class: 'venue-momo' }, h('img', { src: `/img/pay/${img}`, alt: '' }),
      h('span', {}, h('b', {}, name), h('small', {}, m.merchant || t('Pas encore de numéro', 'No number yet'))),
      badge(m.enabled ? t('Actif', 'On') : t('Inactif', 'Off'), m.enabled ? 'ok' : 'grey'));
  };
  const receipt = receiptSettings(company);
  const point = company.online?.origin || null;
  const type = company.establishmentType || 'restaurant';
  const kitchen = !!company.profile?.kitchen;
  const car = type === 'rental';
  const hotel = type === 'hotel' || car; // no table, no QR code, no kitchen: its own page holds the rest
  const bar = type === 'bar' || type === 'lounge';

  content.append(pageHead(t('Mon établissement', 'My venue')),
    h('section', { class: 'card venue-top' },
      h('div', { class: `venue-cover${company.hasCover ? '' : ' none'}` },
        company.hasCover ? h('img', { src: image('cover'), alt: t('Photo de couverture', 'Cover photo') }) : icon('image'),
        canEdit ? h('button', { class: 'btn', type: 'button', onclick: pictures }, icon('image'), company.hasCover ? t('Changer la photo', 'Change the photo') : t('Ajouter une photo', 'Add a photo')) : null),
      h('div', { class: 'venue-id' },
        h(canEdit ? 'button' : 'span', { class: 'venue-logo', type: canEdit ? 'button' : null, 'aria-label': canEdit ? t('Changer le logo', 'Change the logo') : null, onclick: canEdit ? pictures : null },
          company.hasLogo ? h('img', { src: image('logo'), alt: '' }) : (company.name || '?').slice(0, 1).toUpperCase()),
        h('div', {}, h('b', {}, company.name), h('span', {}, [typeLabel(type), company.address].filter(Boolean).join(' · '))),
        car ? h('a', { class: 'btn btn-soft', href: '#/app/rental/rental' }, icon('car'), t('Conditions et réglages', 'Conditions and settings')) : hotel ? h('a', { class: 'btn btn-soft', href: '#/app/hotel/hotel' }, icon('bed'), t('Réglages de l’hôtel', 'Hotel settings')) : h('a', { class: 'btn btn-soft', href: '#/admin/appearance?voir=1' }, icon('eye'), t('Voir la page client', 'See the guest page')))),
    h('div', { class: 'venue-cards' },
      card('building', t('Identité', 'Identity'), () => identityPart(company),
        line(t('Type', 'Kind'), typeLabel(type)), line(t('Téléphone', 'Phone'), company.phone),
        line(t('Factures', 'Invoices'), `${company.invoicePrefix}-${new Date().getFullYear()}-…`),
        line(t('Devise et TVA', 'Currency and tax'), `${company.currency} · ${String(company.taxRate || 0).replace('.', t(',', '.'))} %`)),
      card('pin', t('Adresse', 'Address'), () => placePart(company),
        point ? h('div', { class: 'venue-map' }, pointMap({ point, venue: point, kind: 'venue', editable: false }).el)
          : h('div', { class: 'notice' }, icon('pin'), h('span', {}, t('Placez votre établissement sur la carte pour que les clients et livreurs vous trouvent.', 'Place your venue on the map so customers and riders can find you.'))),
        h('p', { class: 'venue-address' }, company.address || t('Adresse à renseigner', 'Address missing'))),
      card('wallet', 'Mobile Money', () => mobileMoneyPart(company), operator('mtn', 'MTN MoMo', 'mtn.jpg'), operator('airtel', 'Airtel Money', 'airtel.svg')),
      card('mobile', hotel ? t('Dans l’appli Sika', 'In the Sika app') : t('Page client', 'Guest page'), () => guestPagePart(company),
        hotel ? line(car ? t('Loueur affiché', 'Company shown') : t('Hôtel affiché', 'Hotel shown'), yesNo(company.appVisible)) : line(t('Commande depuis la table', 'Order from the table'), yesNo(company.qrOrdering)), line(t('Horaires', 'Hours'), company.hours),
        company.profile?.type === 'nightclub' ? line(t('Prix à distance', 'Prices from afar'), company.remotePrices === false ? t('Cachés', 'Hidden') : t('Visibles', 'Shown')) : null,
        company.appReview ? line(t('Appli SIKA', 'SIKA app'), company.appReview.status === 'refused' ? t('Masqué par l’équipe SIKA', 'Hidden by the SIKA team') : t('En attente de validation', 'Waiting for approval')) : null,
        line(t('Présentation', 'Description'), company.description)),
      card('print', t('Tickets', 'Receipts'), () => receiptPart(company),
        line(t('Papier', 'Paper'), `${receipt.width} mm`), line(t('À chaque encaissement', 'On every payment'), receipt.auto ? t('Automatique', 'Automatic') : t('Sur demande', 'On request')),
        hotel ? null : line(t('Au bar et en cuisine', 'At the bar and in the kitchen'), yesNo(receipt.kitchen))),
      hotel ? null : card('kitchen', t('Fonctionnement', 'How it works'), bar ? () => kitchenPart(company) : null,
        line(t('Cuisine', 'Kitchen'), yesNo(kitchen)),
        kitchen ? line(t('Plats', 'Dishes'), t('Écran Cuisine', 'Kitchen screen')) : line(t('Commandes', 'Orders'), t('Tout à l’écran Bar', 'All on the Bar screen')),
        kitchen ? line(t('Boissons', 'Drinks'), t('Écran Bar', 'Bar screen')) : line(t('Livraison et commande en ligne', 'Delivery and online ordering'), company.profile?.online ? t('Possibles', 'Available') : t('Non', 'No')))));
}

function identityPart(company) {
  const form = formFor([
    { name: 'name', type: 'text', required: true, label: { fr: 'Nom de l’établissement', en: 'Venue name' } },
    { name: 'establishmentType', type: 'select', required: true, label: { fr: 'Type d’établissement', en: 'Kind of venue' }, options: openTypes() },
    { name: 'phone', type: 'phone', label: { fr: 'Téléphone', en: 'Phone' } },
    { name: 'invoicePrefix', type: 'text', required: true, label: { fr: 'Initiales sur les factures (2 à 6 lettres)', en: 'Initials on the invoices (2 to 6 letters)' } },
    { name: 'currency', type: 'select', required: true, label: { fr: 'Devise', en: 'Currency' }, options: ['XOF', 'XAF', 'GNF', 'CDF', 'MAD', 'NGN', 'GHS', 'KES', 'ZAR', 'EUR', 'USD'].map((c) => ({ v: c, fr: c, en: c })) },
    { name: 'taxRate', type: 'number', label: { fr: 'TVA appliquée aux ventes (%)', en: 'Sales tax rate (%)' } },
    { name: 'language', type: 'select', required: true, label: { fr: 'Langue par défaut', en: 'Default language' }, options: [{ v: 'fr', fr: 'Français', en: 'French' }, { v: 'en', fr: 'Anglais', en: 'English' }] },
  ], company);
  return { node: form.node, form, collect: () => { const d = form.collect(); return { ...d, taxRate: Number(d.taxRate) || 0 }; } };
}

/** Logo and cover, shown on the guest page, the receipts and the QR codes. */
function picturesPart(company, image) {
  const images = {};
  const field = (key, label, opts, current) => {
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', 'aria-label': label });
    const st = { removed: false };
    const pick = filePick(input, { image: true, wide: key === 'cover', onRemove: () => { st.removed = true; }, current: current ? image(key) : '' });
    input.addEventListener('change', () => { if (input.files?.[0]) st.removed = false; });
    images[key] = { input, opts, state: st };
    return h('label', { class: 'field' }, h('span', { class: 'lbl' }, label), pick, h('span', { class: 'err', 'data-err': key }));
  };
  const node = h('div', { class: 'form-grid' },
    field('cover', t('Photo de couverture', 'Cover photo'), { maxSide: 1400 }, company.hasCover),
    field('logo', 'Logo', { maxSide: 512, keepPng: true }, company.hasLogo));
  const errors = (f) => node.querySelectorAll('.err').forEach((e) => { e.textContent = f[e.dataset.err] ? t('Image invalide ou trop lourde', 'Invalid or too large image') : ''; });
  return {
    node,
    form: { clearErrors: () => errors({}), setError: errors },
    async collect() {
      const data = {};
      for (const [key, { input, opts, state: st }] of Object.entries(images)) {
        if (st.removed) { data[key] = null; continue; }
        const file = await readImageField(input, opts);
        if (file) data[key] = file.data;
      }
      return data;
    },
  };
}

/**
 * The address, and where the venue is on the map (company.online.origin). The guests' and riders'
 * "Itinéraire" goes to this exact point: needed for takeaway and dine-in too, so it is set here
 * even when delivery is off. Same point as in "Commande en ligne".
 */
function placePart(company) {
  const start = company.online?.origin || null;
  let point = start;
  const form = formFor([{ name: 'address', type: 'textarea', label: { fr: 'Adresse (affichée sur les factures)', en: 'Address (shown on invoices)' } }], company);
  const text = form.node.querySelector('[name="address"]');
  // The address follows the point, unless it is written by hand meanwhile.
  let typed = false;
  text.addEventListener('input', () => { typed = true; });
  const picker = venuePicker({ point, address: company.address, onPick: (p) => { point = p; typed = false; }, onAddress: (label) => { if (!typed) text.value = label; } });
  return {
    node: h('div', {}, form.node, h('div', { class: 'field' }, h('span', { class: 'lbl' }, t('Position sur la carte', 'Location on the map')), picker.el)),
    form,
    async collect() {
      await picker.ready(); // saved right after a tap: with the address of the new point
      return { ...form.collect(), ...(point && (point.lat !== start?.lat || point.lng !== start?.lng) ? { online: { origin: point } } : {}) };
    },
  };
}

/** Bar or lounge: with a kitchen, the dishes have their own screen (server: src/venue.js). */
function kitchenPart(company) {
  const kitchen = h('input', { type: 'checkbox', checked: !!company.profile?.kitchen });
  return {
    node: h('label', { class: 'field' }, h('span', { class: 'check switch' }, kitchen, h('span', {}, h('b', {}, t('Notre établissement a une cuisine', 'We have a kitchen')),
      h('small', { class: 'muted', style: { display: 'block' } }, t('Oui : les plats vont à l’écran Cuisine, les boissons à l’écran Bar. Non : tout va au Bar.', 'Yes: dishes go to the Kitchen screen, drinks to the Bar screen. No: everything goes to the Bar.'))))),
    collect: () => ({ kitchen: kitchen.checked }),
  };
}

/** Till receipts: paper width of the thermal printer, automatic printing, closing line. */
function receiptPart(company) {
  const r = receiptSettings(company);
  const width = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': t('Largeur du papier', 'Paper width') });
  let chosen = r.width;
  const drawWidth = () => clear(width).append(...[['58', t('58 mm (petite)', '58 mm (small)')], ['80', t('80 mm (standard)', '80 mm (standard)')]].map(([v, label]) =>
    h('button', { class: `seg${chosen === v ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(chosen === v), onclick: () => { chosen = v; drawWidth(); } }, label)));
  drawWidth();
  const auto = h('input', { type: 'checkbox', checked: r.auto });
  const kitchen = h('input', { type: 'checkbox', checked: r.kitchen });
  const drawer = h('input', { type: 'checkbox', checked: r.drawer });
  const device = hasDevice();
  // Kept on this device only, at once: another phone of the same venue may have no printer.
  const here = device ? null : h('input', { type: 'checkbox', checked: printerDeclared(), onchange: () => { declarePrinter(here.checked); toast(here.checked ? t('Les tickets s’imprimeront depuis cet appareil', 'Receipts will print from this device') : t('Cet appareil proposera d’imprimer ou d’envoyer le ticket', 'This device will offer to print or send the receipt')); } });
  // Inside the Sika Caisse app: what the till reports about its printer.
  const status = h('span', { class: 'muted small' }, device ? t('Caisse Sunmi : vérification…', 'Sunmi till: checking…') : t('Imprimante thermique USB ou Bluetooth', 'USB or Bluetooth thermal printer'));
  if (device) deviceInfo(true).then((d) => {
    const state = { ready: t('prête', 'ready'), 'no-paper': t('plus de papier', 'out of paper'), error: t('en erreur', 'error'), none: t('absente', 'missing') }[d?.printer] || t('inconnue', 'unknown');
    status.textContent = d ? `${d.model || 'Sunmi'} · ${t('imprimante', 'printer')} ${state}${d.paper ? ` · ${d.paper} mm` : ''}` : t('Caisse : imprimante injoignable', 'Till: printer unreachable');
  });
  const footer = h('input', { type: 'text', maxlength: 120, value: r.footer, placeholder: t('Merci de votre visite !', 'Thank you for your visit!') });
  const test = h('button', { class: 'btn', type: 'button', onclick: () => {
    const preview = { ...company, receipt: { width: chosen, auto: auto.checked, footer: footer.value } };
    printReceipt(sampleReceipt(), preview, { logoUrl: receiptLogo(company, company.modules?.[0] || 'restaurant') });
  } }, icon('print'), t('Imprimer un ticket test', 'Print a test receipt'));
  const hotel = ['hotel', 'rental'].includes(company.profile?.type); // no kitchen tickets
  const testKitchen = hotel ? null : h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => printKitchen({
    place: 'T1', order: 'CMD-000000', at: new Date().toISOString(),
    lines: [{ qty: 2, name: t('Poulet braisé', 'Grilled chicken'), note: t('Bien cuit', 'Well done') }, { qty: 1, name: t('Saka-saka', 'Saka-saka') }],
  }, { ...company, receipt: { width: chosen } }, { force: true }) }, t('Ticket cuisine test', 'Test kitchen ticket'));
  const testDrawer = device ? h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => cashDrawer(company, [], { force: true }) }, icon('cash'), t('Ouvrir le tiroir', 'Open drawer')) : null;
  const server = device ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => changeServer() }, t('Changer l’adresse du serveur', 'Change server address')) : null;
  const node = h('div', {},
    h('p', {}, status),
    h('div', { class: 'form-grid' },
      h('div', { class: 'field' }, h('span', { class: 'lbl' }, t('Largeur du papier', 'Paper width')), width),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Message en bas du ticket', 'Line at the bottom of the receipt')), footer),
      here ? h('label', { class: 'field wide' }, h('span', { class: 'check switch' }, here,
        h('span', {}, t('Une imprimante de tickets est branchée à cet appareil', 'A receipt printer is connected to this device'),
          h('small', { class: 'muted', style: { display: 'block' } }, t('Sans imprimante, la caisse propose d’imprimer, d’envoyer le ticket par WhatsApp ou SMS, ou de s’en passer.', 'Without one, the till offers to print, to send the receipt by WhatsApp or SMS, or to go without.'))))) : null,
      h('label', { class: 'field wide' }, h('span', { class: 'check switch' }, auto,
        h('span', {}, t('Imprimer le ticket automatiquement à chaque encaissement (espèces, carte, MoMo ou Airtel confirmé)', 'Print the receipt automatically on every payment (cash, card, confirmed MoMo or Airtel)')))),
      hotel ? null : h('label', { class: 'field wide' }, h('span', { class: 'check switch' }, kitchen,
        h('span', {}, t('Imprimer les tickets au bar et en cuisine', 'Print tickets at the bar and in the kitchen'),
          h('small', { class: 'muted', style: { display: 'block' } }, t('Les boissons sortent au bar et les plats en cuisine, commandes QR comprises. Chaque écran qui imprime a besoin de sa propre imprimante : indiquez-la sur l’écran lui-même, dans ses réglages (roue en haut à droite). Sans écran qui imprime, le ticket sort sur l’appareil qui envoie la commande.', 'Drinks print at the bar and dishes in the kitchen, QR orders included. Each screen that prints needs its own printer: say so on the screen itself, in its settings (wheel at the top right). Without a printing screen, the ticket comes out on the device that sends the order.'))))),
      h('label', { class: 'field wide' }, h('span', { class: 'check switch' }, drawer,
        h('span', {}, t('Ouvrir le tiroir-caisse à chaque encaissement en espèces (caisse Sunmi)', 'Open the cash drawer on every cash payment (Sunmi till)'))))),
    h('div', { class: 'gap', style: { justifyContent: 'space-between' } },
      h('p', { class: 'muted small', style: { margin: 0, maxWidth: '60ch' } }, device
        ? t('Caisse Sunmi : les tickets sortent directement sur l’imprimante intégrée, sans fenêtre d’impression.', 'Sunmi till: tickets print directly on the built-in printer, with no print window.')
        : t('L’impression passe par la fenêtre d’impression de l’ordinateur ou de la tablette : choisissez l’imprimante de tickets une fois, elle sera reproposée ensuite. Sur une caisse Sunmi, installez l’appli Sika Caisse pour imprimer sans fenêtre et ouvrir le tiroir.',
          'Printing goes through the computer or tablet print window: pick the receipt printer once and it is offered again next time. On a Sunmi till, install the Sika Caisse app to print without a window and open the drawer.')),
      h('div', { class: 'gap' }, server, testDrawer, testKitchen, test)));
  return { node, collect: () => ({ receipt: { width: chosen, auto: auto.checked, footer: footer.value.trim(), kitchen: kitchen.checked, drawer: drawer.checked } }) };
}

/** Mobile money (pilot): the guest pays the venue's own MTN / Airtel merchant account by USSD. */
function mobileMoneyPart(company) {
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
  const node = h('div', {},
      h('p', { class: 'muted small' }, t('Le client paie directement sur votre compte marchand. L’argent ne passe pas par Sika. À la caisse, vérifiez le SMS reçu puis cliquez « Paiement reçu ».',
        'Guests pay straight into your merchant account. The money never goes through Sika. At the till, check the SMS you received, then click “Payment received”.')),
      company.establishmentType === 'rental' ? h('p', { class: 'muted small' }, t('Sans numéro marchand, aucun véhicule ne peut être réservé dans l’appli : une location se paie à l’avance.', 'Without a merchant number no vehicle can be booked in the app: a rental is paid for in advance.')) : company.establishmentType === 'hotel' ? h('p', { class: 'muted small' }, t('Sans numéro marchand, aucune chambre ne peut être réservée dans l’appli : elle se paie à l’avance.', 'Without a merchant number no room can be booked in the app: it is paid for in advance.')) : null,
    form.node);
  return {
    node,
    form,
    collect() {
      const d = form.collect();
      return { mobileMoney: Object.fromEntries(OPS.map((o) => [o.id, { enabled: !!d[`${o.id}_enabled`], merchant: (d[`${o.id}_merchant`] || '').trim(), name: (d[`${o.id}_name`] || '').trim(), ussd: (d[`${o.id}_ussd`] || '').trim() }])) };
    },
  };
}

/** What guests see and can do after scanning the QR code of their table. */
function guestPagePart(company) {
  const hotel = ['hotel', 'rental'].includes(company.profile?.type);
  const form = formFor([
    hotel ? null : { name: 'qrOrdering', type: 'bool', label: { fr: 'Les clients peuvent commander depuis leur table', en: 'Guests can order from their table' } },
    { name: 'appVisible', type: 'bool', label: { fr: 'Afficher l’établissement dans l’appli Sika', en: 'Show the venue in the Sika app' } },
    ...(company.profile?.type === 'nightclub' ? [{ name: 'remotePrices', type: 'bool', label: { fr: 'Montrer les prix à distance (à table, ils s’affichent toujours)', en: 'Show prices from afar (at the table they always show)' } }] : []),
    { name: 'hours', type: 'text', label: { fr: 'Horaires (ex. Tous les jours, 11h – 23h)', en: 'Opening hours (e.g. Every day, 11am – 11pm)' } },
    { name: 'description', type: 'textarea', label: { fr: 'Courte présentation affichée aux clients', en: 'Short description shown to guests' } },
    hotel ? null : { name: 'publicUrl', type: 'text', label: { fr: 'Adresse des QR codes (laisser vide : adresse actuelle du site)', en: 'QR code address (leave empty: current site address)' } },
  ].filter(Boolean), company);
  return { node: form.node, form, collect: () => form.collect() };
}
