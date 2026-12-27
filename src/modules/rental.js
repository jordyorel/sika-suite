// Vehicle rental: the vehicles and their papers, the drivers, the planning, rentals from the booking
// to the return and the invoice, and what the Sika app needs to search and book a vehicle.
//
// A rental is kept in the "orders" of the module, written like an order (items, paid, total), as a
// hotel's stay is (src/modules/hotel.js): the till, the reports and the accounts of the shared engine
// read it as any sale. It is for one precise vehicle, chosen when it is booked, whoever books it: two
// rentals never share a vehicle, nor a driver, at the same time.
//
// In the app a rental is paid for in full before it is booked: the vehicle is held for half an hour,
// the client sends the money to the company's own mobile money account, and the desk confirms it.
//
// The deposit is not a sale: it is the client's money, kept apart in `deposit`, counted in the drawer
// and owed in the books until it is given back. The part kept for a damage pays the bill.
import { HttpError, NOT_APPROVED, RawReply, Reply, decodeImage } from '../http.js';
import { f, storageKey } from '../collections.js';
import { newId, sha256 } from '../security.js';
import { readDiscount, readReason, publicDiscount, lineGross } from '../discounts.js';
import { MOBILE_MONEY, mobileMoneyOf } from '../payments.js';
import { hasFeature } from '../plans.js';
import { notify } from '../push.js';
import { onlineOf } from '../online.js';
import { invoicePrefixOf } from '../invoice-number.js';
import { authorOf, requireSign } from '../screens.js';
import { liveOf } from '../supervision.js';
import { nightOf, shownInApp } from '../venue.js';
import { hospitalityModule, normPhone, PAY_METHODS } from './hospitality.js';

const id = 'rental';
const S = (c) => storageKey(id, c);
const base = `/api/m/${id}`;
const pub = `/api/public/${id}`;
const READ = `${id}.read`;
const MANAGE = `${id}.manage`;
const DESK = `${id}.desk`;
const CASH = `${id}.cash`;
const DRIVE = `${id}.drive`;
const REPORTS = `${id}.reports`;
const FRONT = [READ, DESK, CASH];

const engine = hospitalityModule({ id, name: { fr: 'Location de véhicules', en: 'Vehicle rental' }, icon: 'car', color: '#6023C4' });

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const KEY = /^[A-Za-z0-9_-]{16,64}$/;
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const sum = (list, get) => round2(list.reduce((t, x) => t + get(x), 0));
const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'fr', { numeric: true });
const bad = (fields, fr = 'Champs invalides', en = 'Invalid fields') => new HttpError(400, 'validation', `${fr} / ${en}`, { fields });
const conflict = (code, fr, en, details) => new HttpError(409, code, `${fr} / ${en}`, details);

// Hours are those of the place (UTC+1 all year, as in src/venue.js), written "2026-12-25T09:00".
const HOUR = 3600e3;
const momentOf = (ms) => new Date(ms + HOUR).toISOString().slice(0, 16);
const msOf = (m) => Date.parse(`${m}:00Z`) - HOUR;
const now = () => momentOf(Date.now());
const today = () => now().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const addMinutes = (m, n) => momentOf(msOf(m) + n * 60e3);
const realDay = (d) => DATE.test(String(d || '')) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && addDays(d, 0) === d;
const short = (m) => `${m.slice(8, 10)}/${m.slice(5, 7)} ${m.slice(11, 16).replace(':', 'h')}`;

/** These hold their vehicle: nobody else can have it meanwhile. */
const HOLDING = ['pending', 'confirmed', 'ongoing'];
/** The bill can still change. */
const OPEN = ['confirmed', 'ongoing', 'returned'];
const MAX_DAYS = 90; // in the app; a year at the desk
const AHEAD_DAYS = 365;
const MAX_WAITING = 3; // bookings of one phone number not paid for yet
const HOLD_MS = 30 * 60e3; // the app holds the vehicle this long for the money to be sent
const GRACE_MIN = 60; // an hour more than whole days is not another day
const PAPERS_DAYS = 30; // insurance and inspection: warned this long before they end
const MAX_PHOTOS = 12; // at the departure, and as many at the return
const PHOTO_BYTES = 900 * 1024;
export const VEHICLE_STATES = ['ready', 'dirty', 'out'];

const options = (list) => list.map(([v, fr, en]) => ({ v, fr, en }));
export const CATEGORIES = options([['city', 'Citadine', 'City car'], ['sedan', 'Berline', 'Saloon'], ['suv', 'SUV / 4x4', 'SUV / 4x4'], ['pickup', 'Pick-up', 'Pickup'], ['van', 'Minibus', 'Minibus'], ['truck', 'Utilitaire', 'Van / truck'], ['premium', 'Haut de gamme', 'Premium']]);
const GEARBOX = options([['manual', 'Manuelle', 'Manual'], ['auto', 'Automatique', 'Automatic']]);
const FUEL = options([['petrol', 'Essence', 'Petrol'], ['diesel', 'Diesel', 'Diesel'], ['hybrid', 'Hybride', 'Hybrid'], ['electric', 'Électrique', 'Electric']]);
const COLORS = options([['white', 'Blanc', 'White'], ['pearl', 'Blanc nacré', 'Pearl white'], ['black', 'Noir', 'Black'], ['grey', 'Gris', 'Grey'], ['silver', 'Gris argent', 'Silver'], ['blue', 'Bleu', 'Blue'], ['red', 'Rouge', 'Red'],
  ['green', 'Vert', 'Green'], ['bronze', 'Bronze', 'Bronze'], ['brown', 'Marron', 'Brown'], ['beige', 'Beige', 'Beige'], ['gold', 'Doré', 'Gold'], ['orange', 'Orange', 'Orange'], ['yellow', 'Jaune', 'Yellow'], ['other', 'Autre couleur', 'Another colour']]);
/** What sets one vehicle, and its price, apart from another of the same model. */
const EQUIPMENT = options([['awd', '4 roues motrices', 'Four-wheel drive'], ['leather', 'Sièges en cuir', 'Leather seats'], ['coolSeats', 'Sièges ventilés', 'Ventilated seats'], ['heatedSeats', 'Sièges chauffants', 'Heated seats'], ['sunroof', 'Toit ouvrant', 'Sunroof'],
  ['fridge', 'Réfrigérateur à bord', 'On-board fridge'], ['camera', 'Caméra de recul', 'Reversing camera'], ['camera360', 'Caméra à 360°', '360° camera'], ['sensors', 'Radars de stationnement', 'Parking sensors'], ['cruise', 'Régulateur de vitesse', 'Cruise control'],
  ['keyless', 'Démarrage sans clé', 'Keyless start'], ['screen', 'Écran tactile', 'Touch screen'], ['phone', 'Apple CarPlay / Android Auto', 'Apple CarPlay / Android Auto'], ['wireless', 'Chargeur sans fil', 'Wireless charger']]);
const say3 = (list, v) => { const x = list.find((o) => o.v === v); return x ? { id: x.v, fr: x.fr, en: x.en } : null; };

/** What the company decides once: its hours and its conditions, shown before the client pays. */
export function rentalOf(c) {
  const r = c.rental || {};
  const whole = (v, min, max, usual) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? usual : Math.min(max, Math.max(min, Math.round(Number(v)))));
  return {
    open: TIME.test(r.open) ? r.open : '08:00', close: TIME.test(r.close) ? r.close : '18:00',
    gap: whole(r.gap, 0, 1440, 60), // minutes between two rentals of a vehicle
    notice: whole(r.notice, 0, 168, 2), // hours before a rental booked in the app may start
    minAge: whole(r.minAge, 18, 99, 21), licenceYears: whole(r.licenceYears, 0, 20, 2), // without a driver
    fuelRule: r.fuelRule || '', policy: r.policy || '',
  };
}

const filled = (data, ...names) => {
  const empty = names.filter((k) => data[k] === null || data[k] === undefined || data[k] === '');
  if (empty.length) throw bad(Object.fromEntries(empty.map((k) => [k, 'required'])));
};
const PHOTO = { image: true, accept: 'image/png,image/jpeg,image/webp' };
const plateOf = (v) => String(v || '').trim().toUpperCase().replace(/\s+/g, ' ');

const collections = {
  vehicles: {
    label: { fr: 'Véhicules', en: 'Vehicles' }, read: FRONT, write: MANAGE,
    list: ['name', 'plate', 'priceSelf', 'priceDriver', 'onApp'],
    present(store, company) {
      const out = new Map(rentalsOf(store, company.id).filter((s) => s.status === 'ongoing').map((s) => [s.vehicleId, s]));
      return (v) => ({ ...v, state: v.state || 'ready', papers: papersOf(v), client: out.get(v.id)?.customerName || null, backAt: out.get(v.id)?.to || null });
    },
    beforeSave(store, company, data, isNew) {
      filled(data, 'brand', 'model', 'seats', 'deposit');
      // A vehicle may be written down before its plate is known: it is not rented until then.
      data.plate = plateOf(data.plate);
      if (!data.plate && !isNew && store.find(S('vehicles'), company.id, data.id)?.plate) throw bad({ plate: 'required' }, 'Ce véhicule a déjà une immatriculation : corrigez-la, ne l’effacez pas', 'This vehicle already has a plate: correct it, do not erase it');
      data.name = `${data.brand} ${data.model}`;
      const plate = data.plate.replace(/[^A-Z0-9]/g, '');
      if (data.plate && !plate) throw bad({ plate: 'option' }, 'Immatriculation invalide', 'Invalid plate');
      if (plate && store.list(S('vehicles'), company.id, (v) => v.id !== data.id && v.plate.replace(/[^A-Z0-9]/g, '') === plate).length) throw new HttpError(409, 'duplicate', 'Cette immatriculation est déjà enregistrée / This plate is already registered', { fields: { plate: 'duplicate' } });
      if (!(data.priceSelf > 0) && !(data.priceDriver > 0)) throw bad({ priceSelf: 'required' }, 'Donnez au moins un prix par jour, sans ou avec chauffeur', 'Give at least one price per day, without or with a driver');
      for (const k of ['weekDiscount', 'monthDiscount']) if (data[k] > 90) throw bad({ [k]: 'max' }, 'Une réduction va jusqu’à 90 %', 'A discount goes up to 90%');
      if (isNew) data.state = 'ready';
      return data;
    },
    beforeDelete(store, company, rec) {
      if (rentalsOf(store, company.id).some((s) => HOLDING.includes(s.status) && s.vehicleId === rec.id)) throw conflict('vehicle_busy', 'Des locations sont prévues avec ce véhicule : changez-les d’abord', 'Rentals are planned with this vehicle: change them first');
      for (const u of store.list(S('upkeep'), company.id, (x) => x.vehicleId === rec.id)) store.remove(S('upkeep'), company.id, u.id);
    },
    fields: [
      f('brand', 'text', 'Marque', 'Make', { required: true }),
      f('model', 'text', 'Modèle', 'Model', { required: true }),
      f('trim', 'text', 'Version (GXR, VX…)', 'Trim (GXR, VX…)'),
      f('plate', 'text', 'Immatriculation (sans elle, pas de location)', 'Plate (without it, no rental)'),
      f('year', 'number', 'Année', 'Year', { min: 1980 }),
      f('color', 'select', 'Couleur', 'Colour', { options: COLORS }),
      f('category', 'select', 'Catégorie', 'Category', { required: true, options: CATEGORIES }),
      f('seats', 'number', 'Places', 'Seats', { required: true, min: 1 }),
      f('gearbox', 'select', 'Boîte de vitesses', 'Gearbox', { options: GEARBOX }),
      f('fuel', 'select', 'Carburant', 'Fuel', { options: FUEL }),
      f('ac', 'bool', 'Climatisation', 'Air conditioning'),
      f('equipment', 'multi', 'Options du véhicule', 'Equipment of the vehicle', { options: EQUIPMENT }),
      f('priceSelf', 'number', 'Prix par jour sans chauffeur (vide : non proposé)', 'Price per day without a driver (empty: not offered)', { min: 0 }),
      f('priceDriver', 'number', 'Prix par jour avec chauffeur (vide : non proposé)', 'Price per day with a driver (empty: not offered)', { min: 0 }),
      f('weekDiscount', 'number', 'Réduction à partir de 7 jours (%)', 'Discount from 7 days (%)', { min: 0 }),
      f('monthDiscount', 'number', 'Réduction à partir de 30 jours (%)', 'Discount from 30 days (%)', { min: 0 }),
      f('outside', 'bool', 'Peut sortir de la ville', 'May leave the city'),
      f('outsideFee', 'number', 'Supplément par jour hors de la ville', 'Extra per day outside the city', { min: 0 }),
      f('deposit', 'number', 'Caution', 'Deposit', { required: true, min: 0 }),
      f('kmPerDay', 'number', 'Kilomètres compris par jour (vide : illimité)', 'Kilometres included per day (empty: unlimited)', { min: 0 }),
      f('kmExtra', 'number', 'Prix du kilomètre en plus', 'Price of an extra kilometre', { min: 0 }),
      f('mileage', 'number', 'Kilométrage actuel', 'Current mileage', { min: 0 }),
      f('insuranceUntil', 'date', 'Assurance valable jusqu’au', 'Insurance valid until'),
      f('inspectionUntil', 'date', 'Contrôle technique valable jusqu’au', 'Inspection valid until'),
      f('onApp', 'bool', 'Réservable dans l’appli Sika', 'Can be booked in the Sika app'),
      f('description', 'textarea', 'Description', 'Description'),
      f('photo', 'file', 'Photo', 'Photo', PHOTO),
      f('photo2', 'file', 'Deuxième photo', 'Second photo', PHOTO),
      f('photo3', 'file', 'Troisième photo', 'Third photo', PHOTO),
    ],
  },
  drivers: {
    label: { fr: 'Chauffeurs', en: 'Drivers' }, read: FRONT, write: MANAGE,
    list: ['name', 'phone', 'licence', 'active'],
    present(store, company) {
      const at = now();
      const busy = new Map(rentalsOf(store, company.id).filter((s) => s.driverId && s.status === 'ongoing').map((s) => [s.driverId, s]));
      return (d) => ({ ...d, licenceOver: !!d.licenceUntil && d.licenceUntil < at.slice(0, 10), with: busy.get(d.id)?.customerName || null });
    },
    beforeSave(store, company, data) {
      filled(data, 'name', 'phone', 'licence');
      data.phone = normPhone(data.phone);
      if (!data.phone) throw bad({ phone: 'phone' }, 'Numéro de téléphone invalide', 'Invalid phone number');
      return data;
    },
    beforeDelete(store, company, rec) {
      if (rentalsOf(store, company.id).some((s) => HOLDING.includes(s.status) && s.driverId === rec.id)) throw conflict('driver_busy', 'Des locations sont prévues avec ce chauffeur : changez-les d’abord', 'Rentals are planned with this driver: change them first');
    },
    fields: [
      f('name', 'text', 'Nom', 'Name', { required: true }),
      f('phone', 'phone', 'Téléphone', 'Phone', { required: true }),
      f('licence', 'text', 'Numéro du permis', 'Licence number', { required: true }),
      f('licenceUntil', 'date', 'Permis valable jusqu’au', 'Licence valid until'),
      f('active', 'bool', 'Disponible pour des locations', 'Available for rentals'),
      f('notes', 'textarea', 'Notes', 'Notes'),
    ],
  },
  // Days in the garage, known in advance.
  upkeep: {
    label: { fr: 'Jours d’entretien', en: 'Maintenance days' }, read: FRONT, write: MANAGE,
    list: ['vehicleId', 'from', 'to', 'reason'],
    beforeSave(store, company, data) {
      filled(data, 'vehicleId', 'from', 'to');
      if (data.to < data.from) throw bad({ to: 'date' }, 'La fin vient avant le début', 'The end comes before the start');
      const hit = rentalsOf(store, company.id).find((s) => s.vehicleId === data.vehicleId && holds(s, `${data.from}T00:00`, `${addDays(data.to, 1)}T00:00`, 0));
      if (hit) throw conflict('vehicle_busy', `Ce véhicule est réservé ces jours-là (${hit.customerName})`, `This vehicle is booked on these days (${hit.customerName})`);
      return data;
    },
    fields: [
      f('vehicleId', 'ref', 'Véhicule', 'Vehicle', { ref: 'vehicles', required: true }),
      f('from', 'date', 'Premier jour', 'First day', { required: true }),
      f('to', 'date', 'Dernier jour', 'Last day', { required: true }),
      f('reason', 'text', 'Travaux prévus (vidange, pneus…)', 'Work planned (oil, tyres…)'),
    ],
  },
  products: {
    label: { fr: 'Suppléments', en: 'Extras' }, read: FRONT, write: MANAGE,
    list: ['name', 'price', 'available'],
    fields: [
      f('name', 'text', 'Nom', 'Name', { required: true }),
      f('price', 'number', 'Prix', 'Price', { required: true, min: 0 }),
      f('available', 'bool', 'Proposé en ce moment', 'Available now'),
    ],
  },
  staff: {
    ...engine.collections.staff,
    fields: engine.collections.staff.fields.map((x) => (x.name !== 'role' ? x : { ...x, options: [
      { v: 'agent', fr: 'Agent de comptoir', en: 'Desk agent' }, { v: 'cashier', fr: 'Caissier', en: 'Cashier' }, { v: 'manager', fr: 'Manager', en: 'Manager' },
      { v: 'washer', fr: 'Laveur', en: 'Car washer' }, { v: 'technician', fr: 'Mécanicien', en: 'Mechanic' }, { v: 'security', fr: 'Sécurité', en: 'Security' },
    ] })),
  },
  customers: engine.collections.customers,
  invoices: engine.collections.invoices,
};

// ---------- rentals, vehicles and prices --------------------------------------------------------

/** Every rental. A booking of the app nobody paid for frees its vehicle: checked whenever they are read. */
function rentalsOf(store, cid) {
  const at = new Date().toISOString();
  return store.list(S('orders'), cid).map((s) => {
    if (s.status !== 'pending' || !s.holdUntil || s.holdUntil > at) return s;
    return store.save(S('orders'), { ...s, status: 'cancelled', cancelReason: 'not_paid', closedAt: at });
  });
}
/** When the vehicle is back. One that is late is still out. */
const backAt = (s) => { const n = now(); return s.status === 'ongoing' && s.to < n ? n : s.to; };
/** Does this rental keep its vehicle (and its driver) from this one? `gap`: minutes to get it ready. */
const holds = (s, from, to, gap) => HOLDING.includes(s.status) && s.from < addMinutes(to, gap) && addMinutes(backAt(s), gap) > from;
/** Broken down: from now on, or until a day when there is one. */
const outFor = (v, from) => v.state === 'out' && (!v.outUntil || `${v.outUntil}T00:00` > from);

/** 'over' or 'soon' for each paper that ends. */
export function papersOf(v, day = today()) {
  const left = (d) => (!d ? null : d < day ? 'over' : d <= addDays(day, PAPERS_DAYS) ? 'soon' : null);
  return { insurance: left(v.insuranceUntil), inspection: left(v.inspectionUntil) };
}
/** In the app, a vehicle must be insured until it comes back. */
const inOrder = (v, day) => !!v.plate && !!v.insuranceUntil && v.insuranceUntil >= day && (!v.inspectionUntil || v.inspectionUntil >= day);

function freeVehicles(store, company, from, to, { except = null } = {}) {
  const { gap } = rentalOf(company);
  const taken = new Set(rentalsOf(store, company.id).filter((s) => s.id !== except && holds(s, from, to, gap)).map((s) => s.vehicleId));
  for (const u of store.list(S('upkeep'), company.id)) if (`${u.from}T00:00` < to && `${addDays(u.to, 1)}T00:00` > from) taken.add(u.vehicleId);
  return store.list(S('vehicles'), company.id, (v) => !!v.plate && !taken.has(v.id) && !outFor(v, from)).sort(byName);
}
function freeDrivers(store, company, from, to, { except = null } = {}) {
  const { gap } = rentalOf(company);
  const taken = new Set(rentalsOf(store, company.id).filter((s) => s.id !== except && s.driverId && holds(s, from, to, gap)).map((s) => s.driverId));
  return store.list(S('drivers'), company.id, (d) => d.active && !taken.has(d.id) && (!d.licenceUntil || d.licenceUntil >= to.slice(0, 10))).sort(byName);
}

/** Days billed: 24 hours each, an hour of grace. */
export const daysFor = (from, to) => Math.max(1, Math.ceil((msOf(to) - msOf(from) - GRACE_MIN * 60e3) / 864e5));
const pricesOf = (v, withDriver) => ({ day: withDriver ? v.priceDriver : v.priceSelf, week: v.weekDiscount || 0, month: v.monthDiscount || 0, outside: v.outsideFee || 0 });
/** The price of one day, for a rental of this length. */
const perDay = (p, days) => Math.round(p.day * (1 - (days >= 30 ? Math.max(p.month, p.week) : days >= 7 ? p.week : 0) / 100));

/** The lines of the bill for the vehicle. The extras stay as they were. */
function writeDays(s, taxRate) {
  const at = s.items?.find((i) => i.kind === 'rental')?.createdAt || new Date().toISOString();
  const line = (kind, name, unitPrice) => ({ id: newId(), kind, name, qty: s.days, unitPrice, status: 'served', createdAt: at });
  s.dayPrice = s.rate ?? perDay(s.prices, s.days);
  s.items = [line('rental', `${s.vehicleName}${s.withDriver ? ' avec chauffeur' : ''}, jour`, s.dayPrice),
    ...(s.outside && s.prices.outside > 0 ? [line('outside', 'Hors de la ville, jour', s.prices.outside)] : []),
    ...(s.items || []).filter((i) => !['rental', 'outside'].includes(i.kind))];
  return engine.computeTotals(s, taxRate);
}
const quote = (company, v, { from, to, withDriver, outside }) => writeDays({ vehicleName: v.name, withDriver, outside, days: daysFor(from, to), prices: pricesOf(v, withDriver), rate: null, items: [] }, company.taxRate);
const dueOf = (s) => round2((s.total || 0) - (s.paidAmount || 0));
/** A booking of the app: 'check' once the client says the money is sent, 'client' before that. */
const waitingOf = (s) => (s.status !== 'pending' ? null : s.prepay?.status === 'declared' ? 'check' : 'client');

function readDates(b, { company = null, earliest = `${today()}T00:00` } = {}) {
  const from = String(b.from || '');
  const to = String(b.to || '');
  const ok = (m) => MOMENT.test(m) && realDay(m.slice(0, 10));
  if (!ok(from)) throw bad({ from: 'date' }, 'Choisissez le jour et l’heure de départ', 'Pick the day and time of departure');
  if (!ok(to) || to <= from) throw bad({ to: 'date' }, 'Le retour vient après le départ', 'The return comes after the departure');
  if (from < earliest) throw bad({ from: 'min' }, 'Ce départ est déjà passé', 'This departure is already past');
  const most = company ? MAX_DAYS : 365;
  if (daysFor(from, to) > most) throw bad({ to: 'max' }, `Une location va jusqu’à ${most} jours`, `A rental goes up to ${most} days`);
  if (from.slice(0, 10) > addDays(today(), AHEAD_DAYS)) throw bad({ from: 'max' }, 'Réservez au plus un an à l’avance', 'Book at most a year ahead');
  return { from, to };
}
/** Can this company hand over and take back a vehicle at these hours, asked for this late? */
function reachable(company, from, to) {
  const r = rentalOf(company);
  const inside = (m) => m.slice(11) >= r.open && m.slice(11) <= r.close;
  return { hours: inside(from) && inside(to), notice: from >= addMinutes(now(), r.notice * 60) };
}

const notFree = () => conflict('vehicle_taken', 'Ce véhicule n’est pas libre à ces dates', 'This vehicle is not free on these dates');
const noDriver = () => conflict('no_driver', 'Aucun chauffeur n’est libre à ces dates', 'No driver is free on these dates');
/** The vehicle, if it is free and rented this way. */
function takeVehicle(store, company, { vehicleId, from, to, withDriver, outside, except }) {
  const v = store.find(S('vehicles'), company.id, String(vehicleId || ''));
  if (!v) throw bad({ vehicleId: 'reference' }, 'Choisissez un véhicule', 'Pick a vehicle');
  if (!v.plate) throw conflict('no_plate', 'Donnez d’abord l’immatriculation de ce véhicule', 'Give the plate of this vehicle first');
  if (!(pricesOf(v, withDriver).day > 0)) throw conflict('not_offered', withDriver ? 'Ce véhicule n’est pas loué avec chauffeur' : 'Ce véhicule est loué avec chauffeur seulement', withDriver ? 'This vehicle is not rented with a driver' : 'This vehicle is only rented with a driver');
  if (outside && !v.outside) throw conflict('city_only', 'Ce véhicule ne sort pas de la ville', 'This vehicle does not leave the city');
  if (!freeVehicles(store, company, from, to, { except }).some((x) => x.id === v.id)) throw notFree();
  return v;
}
function takeDriver(store, company, { driverId, from, to, except }) {
  const free = freeDrivers(store, company, from, to, { except });
  const d = driverId ? free.find((x) => x.id === String(driverId)) : free[0];
  if (!d) throw driverId ? conflict('driver_taken', 'Ce chauffeur n’est pas libre à ces dates', 'This driver is not free on these dates') : noDriver();
  return d;
}
const placeIn = (s, v) => Object.assign(s, { vehicleId: v.id, vehicleName: v.name, plate: v.plate, tableName: `${v.name} · ${v.plate}` });
const giveDriver = (s, d) => Object.assign(s, { driverId: d?.id || null, driverName: d?.name || '', driverPhone: d?.phone || '' });

/**
 * Writes a rental that takes dates. If two servers share the database, the other may book the same
 * vehicle or driver at that very instant: read again once written, whoever finds someone else steps back.
 */
function keep(store, company, s, before = null) {
  const { gap } = rentalOf(company);
  const saved = s.id ? store.save(S('orders'), s) : store.insert(S('orders'), s);
  if (!HOLDING.includes(saved.status)) return saved;
  const other = rentalsOf(store, company.id).find((x) => x.id !== saved.id && holds(x, saved.from, saved.to, gap) && (x.vehicleId === saved.vehicleId || (saved.driverId && x.driverId === saved.driverId)));
  if (!other) return saved;
  if (before) store.save(S('orders'), before); else store.remove(S('orders'), company.id, saved.id);
  throw other.vehicleId === saved.vehicleId ? notFree() : noDriver();
}

const nextSeq = (store, cid, key) => {
  const fresh = store.getCompany(cid);
  fresh.counters = { ...(fresh.counters || {}), [key]: (fresh.counters?.[key] || 0) + 1 };
  store.saveCompany(fresh);
  return fresh.counters[key];
};

function newRental(store, company, { v, driver, from, to, withDriver, outside, destination, name, phone, email = '', notes = '', source, status, rate = null, extra = {} }) {
  const s = {
    companyId: company.id, number: `LOC-${String(nextSeq(store, company.id, `${id}_rental`)).padStart(6, '0')}`, type: 'rental', status,
    from, to, days: daysFor(from, to), withDriver, outside, destination, customerName: name, phone, email, notes, source, rate, prices: pricesOf(v, withDriver),
    depositDue: v.deposit || 0, kmPerDay: v.kmPerDay || null, kmExtra: v.kmExtra || 0, items: [], paid: [], paidAmount: 0, openedAt: new Date().toISOString(), ...extra,
  };
  return writeDays(giveDriver(placeIn(s, v), driver), company.taxRate);
}
/** Paid after its time had run out: the same vehicle if it is still free. */
function takeAgain(store, company, s) {
  if (s.to <= now()) throw notFree();
  takeVehicle(store, company, { ...s, except: s.id });
  const { closedAt, cancelReason, ...rest } = s;
  return giveDriver({ ...rest, status: 'pending' }, s.withDriver ? takeDriver(store, company, { from: s.from, to: s.to, except: s.id }) : null);
}

function rememberClient(store, company, { customerName, phone }) {
  if (!phone || !hasFeature(company, 'customers')) return;
  const rec = store.list(S('customers'), company.id, (x) => x.phone === phone)[0];
  const day = today();
  if (rec) store.save(S('customers'), { ...rec, name: rec.name || customerName, visits: (rec.visits || 0) + (rec.lastVisitAt === day ? 0 : 1), lastVisitAt: day });
  else store.insert(S('customers'), { companyId: company.id, name: customerName, phone, visits: 1, firstVisitAt: day, lastVisitAt: day, smsConsent: false, source: 'rental' });
}

const say = (company, page, tag, title, body, extra = {}) => ({ companyId: company.id, module: id, type: 'qr', url: `/#/app/${id}/${page}`, tag, title, body, ttl: 86400, ...extra });
const money = (company, n) => `${Math.round(n).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')} ${['XAF', 'XOF'].includes(company.currency) ? 'FCFA' : company.currency || ''}`.trim();

/** The rental as the staff sees it: the key of the client's phone never leaves the server. */
const view = ({ tokenHash, payKeys, ...s }) => ({ ...s, due: dueOf(s), waiting: waitingOf(s), overdue: s.status === 'ongoing' && s.to < now(), byApp: !!tokenHash });

// ---------- staff -------------------------------------------------------------------------------
function routes(r) {
  const load = (ctx) => {
    const s = rentalsOf(ctx.store, ctx.company.id).find((x) => x.id === ctx.params.sid);
    if (!s) throw new HttpError(404, 'not_found', 'Location introuvable / Rental not found');
    return s;
  };
  const must = (s, statuses, fr = 'Cette location ne le permet plus', en = 'This rental no longer allows it') => { if (!statuses.includes(s.status)) throw conflict('rental_closed', fr, en); };
  const save = (ctx, s) => view(ctx.store.save(S('orders'), s));
  const log = (ctx, action, s, more = '') => { ctx.log = { action, detail: `${s.number} · ${s.customerName}${more ? ` · ${more}` : ''}` }; };
  /** A price of one's own, a discount, money given back or kept: a manager signs on a shared screen. */
  const managerOnly = (ctx) => { if (ctx.screen) requireSign(ctx, id, 'manager'); else ctx.need([MANAGE, CASH]); };
  const readRate = (b) => {
    if (b.rate === undefined || b.rate === null || b.rate === '') return null;
    const n = Number(b.rate);
    if (!Number.isFinite(n) || n < 0 || n > 1e9) throw bad({ rate: 'number' }, 'Prix invalide', 'Invalid price');
    return round2(n);
  };
  const readContact = (b, before = {}) => {
    const name = b.name === undefined && before.customerName ? before.customerName : text(b.name, 120);
    if (name.length < 2) throw bad({ name: 'required' }, 'Indiquez le nom du client', 'Give the client’s name');
    const phone = b.phone === undefined ? before.phone || '' : normPhone(b.phone);
    if (!phone) throw bad({ phone: 'phone' }, 'Indiquez le téléphone du client', 'Give the client’s phone number');
    return { name, phone, email: b.email === undefined ? before.email || '' : text(b.email, 200), notes: b.notes === undefined ? before.notes || '' : text(b.notes, 1000) };
  };
  const vehicleOf = (ctx, s) => ctx.store.find(S('vehicles'), ctx.company.id, s.vehicleId);

  // ---- planning and availability
  r.add('GET', `${base}/planning`, (ctx) => {
    ctx.need(FRONT);
    const { store, company } = ctx;
    const from = realDay(ctx.query.from) ? ctx.query.from : today();
    const days = Math.min(62, Math.max(1, Math.round(Number(ctx.query.days)) || 14));
    const [a, b] = [`${from}T00:00`, `${addDays(from, days)}T00:00`];
    return {
      from, days, today: today(), now: now(),
      vehicles: store.list(S('vehicles'), company.id).sort(byName).map((v) => ({ id: v.id, name: v.name, plate: v.plate, category: v.category, state: v.state || 'ready', outUntil: v.outUntil || null, papers: papersOf(v) })),
      rentals: rentalsOf(store, company.id).filter((s) => [...HOLDING, 'returned', 'paid'].includes(s.status) && s.from < b && (s.backAt || backAt(s)) > a)
        .map((s) => ({ id: s.id, number: s.number, name: s.customerName, vehicleId: s.vehicleId, driver: s.driverName || '', from: s.from, to: s.backAt || backAt(s), planned: s.to, status: s.status, overdue: s.status === 'ongoing' && s.to < now(), due: dueOf(s) })),
      upkeep: store.list(S('upkeep'), company.id, (u) => `${u.from}T00:00` < b && `${addDays(u.to, 1)}T00:00` > a).map((u) => ({ id: u.id, vehicleId: u.vehicleId, from: u.from, to: u.to, reason: u.reason || '' })),
    };
  });
  r.add('GET', `${base}/availability`, (ctx) => {
    ctx.need(FRONT);
    const { store, company, query } = ctx;
    const { from, to } = readDates(query, { earliest: '2000-01-01T00:00' });
    const except = query.except || null;
    const free = new Set(freeVehicles(store, company, from, to, { except }).map((v) => v.id));
    const outside = query.outside === '1';
    return {
      from, to, days: daysFor(from, to),
      vehicles: store.list(S('vehicles'), company.id).sort(byName).map((v) => ({
        id: v.id, name: v.name, plate: v.plate, seats: v.seats, category: v.category, state: v.state || 'ready', outside: !!v.outside, deposit: v.deposit || 0, free: free.has(v.id), papers: papersOf(v, to.slice(0, 10)),
        self: v.priceSelf > 0 ? { day: v.priceSelf, total: quote(company, v, { from, to, withDriver: false, outside }).total } : null,
        driver: v.priceDriver > 0 ? { day: v.priceDriver, total: quote(company, v, { from, to, withDriver: true, outside }).total } : null,
      })),
      drivers: freeDrivers(store, company, from, to, { except }).map((d) => ({ id: d.id, name: d.name })),
    };
  });

  // ---- rentals
  const WHEN = {
    pending: (s) => waitingOf(s) === 'check',
    leaving: (s, d) => s.status === 'confirmed' && s.from.slice(0, 10) <= d,
    out: (s) => s.status === 'ongoing',
    back: (s, d) => (s.status === 'ongoing' && s.to.slice(0, 10) <= d) || s.status === 'returned',
    coming: (s, d) => (s.status === 'confirmed' && s.from.slice(0, 10) > d) || waitingOf(s) === 'client',
    past: (s) => ['paid', 'cancelled', 'no_show'].includes(s.status),
  };
  r.add('GET', `${base}/rentals`, (ctx) => {
    ctx.need(FRONT);
    const all = rentalsOf(ctx.store, ctx.company.id);
    const q = text(ctx.query.q, 60).toLowerCase();
    const digits = q.replace(/\D/g, '');
    const when = Object.hasOwn(WHEN, ctx.query.when) ? WHEN[ctx.query.when] : (s) => !WHEN.past(s);
    const d = today();
    const past = ctx.query.when === 'past';
    const list = all.filter((s) => (q ? [s.customerName, s.number, s.vehicleName, s.plate, s.driverName].some((x) => String(x || '').toLowerCase().includes(q)) || (digits.length >= 4 && (s.phone || '').includes(digits)) : when(s, d)))
      .sort((a, b) => (past ? String(b.closedAt).localeCompare(String(a.closedAt)) : ['back', 'out'].includes(ctx.query.when) ? a.to.localeCompare(b.to) : a.from.localeCompare(b.from)));
    return { today: d, counts: Object.fromEntries(Object.entries(WHEN).filter(([k]) => k !== 'past').map(([k, keepIt]) => [k, all.filter((s) => keepIt(s, d)).length])), rows: list.slice(0, 200).map(view) };
  });
  r.add('GET', `${base}/rentals/:sid`, (ctx) => {
    ctx.need(FRONT);
    const s = load(ctx);
    const v = vehicleOf(ctx, s);
    return { ...view(s), vehicle: v ? { state: v.state || 'ready', mileage: v.mileage ?? null, papers: papersOf(v), fuel: v.fuel || '' } : null, conditions: rentalOf(ctx.company) };
  });

  r.add('POST', `${base}/rentals`, (ctx) => {
    ctx.need(DESK);
    const b = ctx.body || {};
    const { store, company } = ctx;
    // Sent twice (double tap, network retry): one rental.
    const key = KEY.test(String(b.clientKey || '')) ? String(b.clientKey) : null;
    const seen = key && store.list(S('orders'), company.id, (s) => s.staffKey === key)[0];
    if (seen) return view(seen);
    const { from, to } = readDates(b);
    const contact = readContact(b);
    const rate = readRate(b);
    const withDriver = b.withDriver === true;
    const outside = b.outside === true;
    if (rate != null) managerOnly(ctx); else requireSign(ctx, id, 'order');
    const v = takeVehicle(store, company, { vehicleId: b.vehicleId, from, to, withDriver, outside });
    const driver = withDriver ? takeDriver(store, company, { driverId: b.driverId, from, to }) : null;
    const who = authorOf(ctx);
    const s = keep(store, company, newRental(store, company, { v, driver, from, to, withDriver, outside, destination: text(b.destination, 120), ...contact, rate, status: 'confirmed',
      source: ['desk', 'phone', 'agency'].includes(b.source) ? b.source : 'desk', extra: { staffId: who.byId, staffName: who.by, ...(key ? { staffKey: key } : {}) } }));
    log(ctx, 'order.created', s, `${v.name} ${v.plate}, ${short(from)} au ${short(to)}`);
    return new Reply(201, view(s));
  });

  // The client, the dates, the vehicle, the driver, the price. On the road, only what can still change:
  // keeping it longer, going out of the city, another driver.
  r.add('PUT', `${base}/rentals/:sid`, (ctx) => {
    ctx.need(DESK);
    const { store, company } = ctx;
    const before = load(ctx);
    must(before, ['confirmed', 'ongoing'], 'Cette location n’est pas encore payée, ou elle est terminée', 'This rental is not paid for yet, or is over');
    const b = ctx.body || {};
    const s = structuredClone(before);
    const { name, phone, email, notes } = readContact(b, s);
    Object.assign(s, { customerName: name, phone, email, notes, ...(b.destination === undefined ? {} : { destination: text(b.destination, 120) }) });
    const onRoad = s.status === 'ongoing';
    const from = onRoad ? s.from : b.from || s.from;
    const to = b.to || s.to;
    const moved = from !== s.from || to !== s.to;
    if (moved) readDates({ from, to }, { earliest: from === s.from ? s.from : `${today()}T00:00` });
    if (onRoad && moved && to < now()) throw bad({ to: 'min' }, 'Le retour ne peut pas être déjà passé', 'The return cannot be in the past');
    const vehicleId = !onRoad && b.vehicleId ? String(b.vehicleId) : s.vehicleId;
    const withDriver = !onRoad && b.withDriver !== undefined ? b.withDriver === true : s.withDriver;
    const outside = b.outside === undefined ? s.outside : b.outside === true;
    const rate = b.rate === undefined ? s.rate : readRate(b);
    if (rate !== s.rate) managerOnly(ctx); else requireSign(ctx, id, 'order');
    const other = vehicleId !== s.vehicleId || withDriver !== s.withDriver;
    if (moved || other || outside !== s.outside || rate !== s.rate) {
      // Nothing but the price or the destination: the vehicle is already theirs.
      const v = moved || other || (outside && !s.outside) ? takeVehicle(store, company, { vehicleId, from, to, withDriver, outside, except: s.id }) : null;
      if (other) Object.assign(placeIn(s, v), { prices: pricesOf(v, withDriver), depositDue: v.deposit || 0, kmPerDay: v.kmPerDay || null, kmExtra: v.kmExtra || 0 });
      Object.assign(s, { from, to, days: daysFor(from, to), withDriver, outside, rate });
      writeDays(s, company.taxRate);
    }
    if (!withDriver) giveDriver(s, null);
    else if (moved || !s.driverId || (b.driverId && b.driverId !== s.driverId)) {
      const free = freeDrivers(store, company, from, to, { except: s.id });
      giveDriver(s, takeDriver(store, company, { driverId: b.driverId || (free.some((d) => d.id === s.driverId) ? s.driverId : null), from, to, except: s.id }));
    }
    const saved = keep(store, company, s, before);
    log(ctx, 'rental.updated', saved, [moved ? `${short(from)} au ${short(to)}` : '', other ? `${before.plate} → ${saved.plate}` : ''].filter(Boolean).join(', '));
    return view(saved);
  });

  // Booked in the app: the desk looks at the operator's SMS and says whether the money is there.
  r.add('POST', `${base}/rentals/:sid/payment`, (ctx) => {
    ctx.need(CASH);
    const { store, company } = ctx;
    const b = ctx.body || {};
    const s = load(ctx);
    if (!['confirm', 'reject'].includes(b.action)) throw bad({ action: 'option' }, 'Dites si l’argent est arrivé', 'Say whether the money arrived');
    if (b.action === 'confirm' && s.status === 'confirmed' && s.prepay?.status === 'confirmed') return view(s); // pressed twice
    const late = s.status === 'cancelled' && s.cancelReason === 'not_paid';
    if (!late || b.action === 'reject') must(s, ['pending'], 'Cette réservation n’attend plus de paiement', 'This booking no longer waits for a payment');
    const at = new Date().toISOString();
    if (b.action === 'reject') {
      if (s.prepay?.status !== 'declared') throw conflict('not_declared', 'Le client n’a pas encore dit avoir payé', 'The client has not said they paid yet');
      requireSign(ctx, id, 'cash');
      log(ctx, 'rental.payment_rejected', s, money(company, dueOf(s)));
      return save(ctx, { ...s, holdUntil: new Date(Date.now() + HOLD_MS).toISOString(), prepay: { ...s.prepay, status: 'rejected', checkedAt: at, checkedBy: authorOf(ctx).by } });
    }
    const method = b.method == null ? 'mobile' : String(b.method);
    if (!PAY_METHODS.includes(method)) throw bad({ method: 'option' }, 'Mode de paiement invalide', 'Invalid payment method');
    const next = late ? takeAgain(store, company, s) : structuredClone(s);
    requireSign(ctx, id, 'cash');
    const provider = method === 'mobile' && (MOBILE_MONEY[b.provider] ? b.provider : s.prepay?.provider);
    const reference = text(b.reference, 40) || (method === 'mobile' ? s.prepay?.reference : '');
    const amount = dueOf(next);
    if (amount > 0) addMoney(next, [{ method, amount, at, ...(provider ? { provider } : {}), ...(reference ? { reference } : {}), ...authorOf(ctx) }]);
    delete next.holdUntil;
    Object.assign(next, { status: 'confirmed', confirmedAt: at, confirmedBy: authorOf(ctx).by, prepay: { ...next.prepay, status: 'confirmed', checkedAt: at, checkedBy: authorOf(ctx).by } });
    const saved = keep(store, company, next, s);
    log(ctx, 'rental.confirmed', s, money(company, amount));
    return view(saved);
  });

  // ---- the keys: what was checked, the state of the vehicle, the deposit
  const readState = (b, least) => {
    const km = Number(b.km);
    const fuel = Number(b.fuel);
    if (b.km === '' || b.km == null || !Number.isFinite(km) || km < 0 || km > 5e6) throw bad({ km: 'number' }, 'Indiquez le kilométrage', 'Give the mileage');
    if (km < least) throw bad({ km: 'min' }, `Le compteur affichait déjà ${least} km`, `The counter already showed ${least} km`);
    if (b.fuel === '' || b.fuel == null || !Number.isInteger(fuel) || fuel < 0 || fuel > 8) throw bad({ fuel: 'number' }, 'Indiquez le niveau de carburant', 'Give the fuel level');
    return { km: Math.round(km), fuel, damages: text(b.damages, 1000) };
  };
  r.add('POST', `${base}/rentals/:sid/start`, (ctx) => {
    ctx.need(DESK);
    const { store, company } = ctx;
    const s = load(ctx);
    if (s.status === 'ongoing') return view(s);
    must(s, ['confirmed'], 'Cette réservation n’est pas encore payée', 'This booking is not paid for yet');
    if (s.from.slice(0, 10) > today()) throw conflict('too_early', `Cette location commence le ${short(s.from)} : changez d’abord les dates`, 'This rental has not started yet: change the dates first');
    if (s.to <= now()) throw conflict('too_late', 'Les dates de cette location sont passées : changez-les d’abord', 'The dates of this rental are past: change them first');
    const other = rentalsOf(store, company.id).find((x) => x.id !== s.id && x.status === 'ongoing' && (x.vehicleId === s.vehicleId || (s.driverId && x.driverId === s.driverId)));
    if (other) throw conflict('vehicle_busy', `${other.vehicleId === s.vehicleId ? 'Ce véhicule' : 'Ce chauffeur'} n’est pas encore rentré (${other.customerName})`, `${other.vehicleId === s.vehicleId ? 'This vehicle' : 'This driver'} is not back yet (${other.customerName})`);
    const v = vehicleOf(ctx, s);
    if (!v || (v.state || 'ready') !== 'ready') throw conflict('vehicle_not_ready', 'Ce véhicule n’est pas prêt : nettoyez-le ou donnez-en un autre', 'This vehicle is not ready: clean it or give another one');
    const papers = papersOf(v);
    if (papers.insurance === 'over' || papers.inspection === 'over') throw conflict('papers_over', papers.insurance === 'over' ? 'L’assurance de ce véhicule est finie' : 'Le contrôle technique de ce véhicule est fini', papers.insurance === 'over' ? 'The insurance of this vehicle has ended' : 'The inspection of this vehicle has ended');
    const b = ctx.body || {};
    const document = { kind: ['id', 'passport', 'other'].includes(b.documentKind) ? b.documentKind : 'id', number: text(b.documentNumber, 60), licence: s.withDriver ? '' : text(b.licenceNumber, 60) };
    if (document.number.length < 3) throw bad({ documentNumber: 'required' }, 'Indiquez le numéro de la pièce d’identité', 'Give the number of the identity document');
    if (!s.withDriver && document.licence.length < 3) throw bad({ licenceNumber: 'required' }, 'Indiquez le numéro du permis de conduire', 'Give the driving licence number');
    const state = readState(b, v.mileage || 0);
    const amount = s.depositDue > 0 ? round2(Number(b.deposit)) : 0;
    if (s.depositDue > 0 && (b.deposit == null || b.deposit === '' || !Number.isFinite(amount) || amount < 0 || amount > 1e9)) throw bad({ deposit: 'number' }, 'Indiquez la caution reçue', 'Give the deposit received');
    const method = String(b.depositMethod || 'cash');
    const reference = text(b.depositReference, 40);
    if (amount > 0 && !['cash', 'mobile'].includes(method)) throw bad({ depositMethod: 'option' }, 'La caution se donne en espèces ou par Mobile Money', 'The deposit is given in cash or by mobile money');
    if (amount > 0 && method === 'mobile' && reference.length < 3) throw bad({ depositReference: 'required' }, 'Indiquez la référence Mobile Money de la caution', 'Give the mobile money reference of the deposit');
    // Less than what was agreed: a manager decides.
    if (amount < s.depositDue) managerOnly(ctx); else requireSign(ctx, id, 'order');
    const at = new Date().toISOString();
    delete s.holdUntil;
    Object.assign(s, { status: 'ongoing', startedAt: at, startedBy: authorOf(ctx).by, document, start: state,
      ...(amount > 0 ? { deposit: { amount, kept: 0, status: 'held', moves: [{ method, amount, at, ...(reference ? { reference } : {}), ...authorOf(ctx) }] } } : {}) });
    store.save(S('vehicles'), { ...v, mileage: state.km });
    rememberClient(store, company, s);
    log(ctx, 'rental.started', s, `${s.plate}, ${state.km} km${amount ? `, caution ${money(company, amount)}` : ''}`);
    return save(ctx, s);
  });

  // The vehicle is back: free again, to clean. The days late and the kilometres in excess go on the
  // bill; the damages and the fuel are added by hand, then the deposit is given back.
  r.add('POST', `${base}/rentals/:sid/return`, (ctx) => {
    ctx.need(DESK);
    const { store, company } = ctx;
    const s = load(ctx);
    if (s.status === 'returned') return view(s);
    must(s, ['ongoing'], 'Ce véhicule n’est pas parti', 'This vehicle has not left');
    const b = ctx.body || {};
    const state = readState(b, s.start?.km || 0);
    const back = now();
    const real = daysFor(s.from, back);
    const early = b.bill === 'real' && real < s.days;
    const waive = b.late === false || b.extraKm === false;
    if (early || waive) managerOnly(ctx); else requireSign(ctx, id, 'order');
    if (early) writeDays(Object.assign(s, { days: real }), company.taxRate);
    const at = new Date().toISOString();
    const add = (name, qty, unitPrice) => { if (qty > 0 && unitPrice > 0) s.items.push({ id: newId(), kind: 'service', name, qty, unitPrice, status: 'served', createdAt: at, ...authorOf(ctx) }); };
    const lateDays = Math.max(0, real - s.days);
    if (b.late !== false) add('Retard, jour', lateDays, round2(s.dayPrice + (s.outside ? s.prices.outside : 0)));
    const over = s.kmPerDay ? Math.max(0, state.km - s.start.km - s.kmPerDay * Math.max(s.days, real)) : 0;
    if (b.extraKm !== false) add('Kilomètre en plus', over, s.kmExtra);
    engine.computeTotals(s, company.taxRate);
    Object.assign(s, { status: 'returned', backAt: back, returnedAt: at, returnedBy: authorOf(ctx).by, end: { ...state, lateDays, extraKm: over, fuelMissing: Math.max(0, s.start.fuel - state.fuel) } });
    const v = vehicleOf(ctx, s);
    if (v) store.save(S('vehicles'), { ...v, mileage: Math.max(v.mileage || 0, state.km), state: v.state === 'out' ? 'out' : 'dirty', stateAt: at });
    log(ctx, 'rental.returned', s, `${s.plate}, ${state.km} km`);
    return save(ctx, s);
  });

  // The deposit goes back, whole or less what is still due (a damage, some fuel, days late).
  r.add('POST', `${base}/rentals/:sid/deposit`, (ctx) => {
    ctx.need(CASH);
    const s = load(ctx);
    if (s.deposit?.status === 'settled') return view(s);
    must(s, ['returned'], 'La caution se rend au retour du véhicule', 'The deposit is given back when the vehicle returns');
    if (!s.deposit) throw conflict('no_deposit', 'Aucune caution n’a été reçue', 'No deposit was received');
    const b = ctx.body || {};
    const kept = b.keep == null || b.keep === '' ? 0 : round2(Number(b.keep));
    const most = Math.min(s.deposit.amount, Math.max(0, dueOf(s)));
    if (!Number.isFinite(kept) || kept < 0) throw bad({ keep: 'number' }, 'Montant invalide', 'Invalid amount');
    if (kept > most) throw bad({ keep: 'max' }, `À garder : ${money(ctx.company, most)} au plus, ce qui reste à payer. Ajoutez d’abord les dégâts à la note`, `Keep ${money(ctx.company, most)} at most, what is left to pay. Add the damages to the bill first`);
    const reason = text(b.reason, 200);
    if (kept > 0 && reason.length < 3) throw bad({ reason: 'required' }, 'Dites pourquoi vous gardez une partie de la caution', 'Say why part of the deposit is kept');
    const back = round2(s.deposit.amount - kept);
    const method = String(b.method || 'cash');
    const reference = text(b.reference, 40);
    if (back > 0 && !['cash', 'mobile'].includes(method)) throw bad({ method: 'option' }, 'Choisissez comment rendre la caution', 'Choose how to give the deposit back');
    if (back > 0 && method === 'mobile' && reference.length < 3) throw bad({ reference: 'required' }, 'Indiquez la référence Mobile Money', 'Give the mobile money reference');
    if (kept > 0) managerOnly(ctx); else requireSign(ctx, id, 'cash');
    const at = new Date().toISOString();
    if (kept > 0) addMoney(s, [{ method: 'deposit', amount: kept, at, ...authorOf(ctx) }]);
    s.deposit = { ...s.deposit, kept, reason, status: 'settled', settledAt: at, settledBy: authorOf(ctx).by, moves: [...s.deposit.moves, ...(back > 0 ? [{ method, amount: -back, at, ...(reference ? { reference } : {}), ...authorOf(ctx) }] : [])] };
    log(ctx, 'rental.deposit', s, `${money(ctx.company, back)} rendus${kept ? `, ${money(ctx.company, kept)} gardés : ${reason}` : ''}`);
    return save(ctx, s);
  });

  // ---- pictures of the vehicle and the client's signature: kept apart, a rental stays light to read
  r.add('POST', `${base}/rentals/:sid/photos`, (ctx) => {
    ctx.need(DESK);
    const s = load(ctx);
    const stage = String(ctx.body?.stage || '');
    const kind = ctx.body?.kind === 'signature' ? 'signature' : 'photo';
    if (!['start', 'end'].includes(stage)) throw bad({ stage: 'option' }, 'Départ ou retour ?', 'Departure or return?');
    must(s, stage === 'start' ? ['confirmed', 'ongoing'] : ['ongoing', 'returned'], 'Les photos de cette étape ne changent plus', 'The pictures of this step no longer change');
    const image = decodeImage(ctx.body?.data);
    if (!image) throw bad({ data: 'file' }, 'Photo invalide', 'Invalid picture');
    if (image.buffer.length > PHOTO_BYTES) throw bad({ data: 'file_size' }, 'Photo trop lourde', 'Picture too large');
    const had = s.photos || [];
    if (kind === 'photo' && had.filter((p) => p.stage === stage && p.kind === 'photo').length >= MAX_PHOTOS) throw conflict('too_many_photos', `${MAX_PHOTOS} photos au plus`, `${MAX_PHOTOS} pictures at most`);
    const rec = ctx.store.insert(S('photos'), { companyId: ctx.company.id, rentalId: s.id, data: ctx.body.data });
    // Signed again: the last signature counts.
    const gone = kind === 'signature' ? had.filter((p) => p.kind === 'signature' && p.stage === stage) : [];
    for (const p of gone) ctx.store.remove(S('photos'), ctx.company.id, p.id);
    return save(ctx, { ...s, photos: [...had.filter((p) => !gone.includes(p)), { id: rec.id, stage, kind, at: rec.createdAt || new Date().toISOString() }] });
  });
  r.add('GET', `${base}/rentals/:sid/photos/:pid`, (ctx) => {
    ctx.need(FRONT);
    const rec = ctx.store.find(S('photos'), ctx.company.id, ctx.params.pid);
    if (!rec || rec.rentalId !== ctx.params.sid) throw new HttpError(404, 'not_found', 'Photo introuvable / Picture not found');
    return { data: rec.data };
  });

  // Taken by mistake: only before the keys change hands.
  r.add('DELETE', `${base}/rentals/:sid/photos/:pid`, (ctx) => {
    ctx.need(DESK);
    const s = load(ctx);
    const p = (s.photos || []).find((x) => x.id === ctx.params.pid);
    if (!p) throw new HttpError(404, 'not_found', 'Photo introuvable / Picture not found');
    must(s, [p.stage === 'start' ? 'confirmed' : 'ongoing'], 'Les photos de cette étape ne changent plus', 'The pictures of this step no longer change');
    ctx.store.remove(S('photos'), ctx.company.id, p.id);
    return save(ctx, { ...s, photos: s.photos.filter((x) => x !== p) });
  });

  // ---- the bill
  r.add('POST', `${base}/rentals/:sid/extras`, (ctx) => {
    ctx.need(DESK);
    const s = load(ctx);
    must(s, OPEN, 'La note de cette location est fermée', 'The bill of this rental is closed');
    const b = ctx.body || {};
    const qty = b.qty == null ? 1 : Number(b.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 500) throw bad({ qty: 'number' }, 'Quantité invalide', 'Invalid quantity');
    let line;
    if (b.productId) {
      const p = ctx.store.find(S('products'), ctx.company.id, String(b.productId));
      if (!p || !p.available) throw bad({ productId: 'reference' }, 'Ce supplément n’est plus proposé', 'This extra is no longer available');
      line = { productId: p.id, name: p.name, kind: 'service', unitPrice: p.price };
    } else {
      const name = text(b.name, 80);
      const price = Number(b.price);
      if (name.length < 2) throw bad({ name: 'required' }, 'Indiquez ce que c’est', 'Say what it is');
      if (!Number.isFinite(price) || price <= 0 || price > 1e9) throw bad({ price: 'number' }, 'Prix invalide', 'Invalid price');
      line = { name, kind: 'service', unitPrice: round2(price) };
    }
    requireSign(ctx, id, 'order');
    s.items.push({ id: newId(), ...line, qty, status: 'served', createdAt: new Date().toISOString(), ...authorOf(ctx) });
    engine.computeTotals(s, ctx.company.taxRate);
    log(ctx, 'order.items_added', s, `${qty} × ${line.name}`);
    return save(ctx, s);
  });
  r.add('POST', `${base}/rentals/:sid/extras/:iid/cancel`, (ctx) => {
    ctx.need(DESK);
    const s = load(ctx);
    must(s, OPEN, 'La note de cette location est fermée', 'The bill of this rental is closed');
    const item = s.items.find((i) => i.id === ctx.params.iid && !['rental', 'outside'].includes(i.kind));
    if (!item) throw new HttpError(404, 'not_found', 'Supplément introuvable / Extra not found');
    if (item.status === 'cancelled') return view(s);
    managerOnly(ctx);
    Object.assign(item, { status: 'cancelled', cancelledBy: authorOf(ctx).by, cancelledAt: new Date().toISOString() });
    engine.computeTotals(s, ctx.company.taxRate);
    log(ctx, 'order.item_cancelled', s, item.name);
    return save(ctx, s);
  });
  r.add('POST', `${base}/rentals/:sid/discount`, (ctx) => {
    ctx.need([DESK, CASH]);
    const s = load(ctx);
    must(s, OPEN, 'La note de cette location est fermée', 'The bill of this rental is closed');
    const b = ctx.body || {};
    const discount = b.remove ? null : { ...readDiscount(b, null), ...readReason(b, 'discount') };
    managerOnly(ctx);
    if (discount) s.discount = { ...discount, ...authorOf(ctx), at: new Date().toISOString() }; else delete s.discount;
    engine.computeTotals(s, ctx.company.taxRate);
    log(ctx, discount ? 'order.discount' : 'order.discount_removed', s, discount ? money(ctx.company, s.discount.amount) : '');
    return save(ctx, s);
  });

  const addMoney = (s, list) => { s.paid = [...s.paid, ...list]; s.paidAmount = sum(s.paid, (p) => p.amount); };
  const giveBack = (ctx, s, amount, b) => {
    const method = String(b.refundMethod || 'cash');
    const reference = text(b.refundReference, 40);
    if (!['cash', 'mobile'].includes(method)) throw bad({ refundMethod: 'option' }, 'Choisissez comment rendre l’argent', 'Choose how to give the money back');
    if (method === 'mobile' && reference.length < 3) throw bad({ refundReference: 'required' }, 'Indiquez la référence Mobile Money', 'Give the mobile money reference');
    managerOnly(ctx);
    addMoney(s, [{ method, amount: -amount, at: new Date().toISOString(), refund: true, ...(reference ? { reference } : {}), ...authorOf(ctx) }]);
  };
  r.add('POST', `${base}/rentals/:sid/pay`, (ctx) => {
    ctx.need(CASH);
    const s = load(ctx);
    const b = ctx.body || {};
    const key = KEY.test(String(b.clientKey || '')) ? String(b.clientKey) : null;
    const seen = key && (s.payKeys || []).find((k) => k.key === key);
    if (seen) return { rental: view(s), change: seen.change, replay: true };
    must(s, OPEN, 'La note de cette location est fermée, ou son paiement est à vérifier', 'The bill of this rental is closed, or its payment is to be checked');
    requireSign(ctx, id, 'cash');
    if (!Array.isArray(b.payments) || !b.payments.length || b.payments.length > 10) throw new HttpError(400, 'payments_required', 'Indiquez au moins un paiement / Provide at least one payment');
    let left = Math.max(0, dueOf(s));
    let change = 0;
    if (left <= 0) throw conflict('nothing_to_pay', 'Rien à encaisser', 'Nothing to pay');
    const at = new Date().toISOString();
    const list = [];
    for (const p of b.payments) {
      if (!PAY_METHODS.includes(p?.method)) throw new HttpError(400, 'invalid_method', 'Mode de paiement invalide / Invalid payment method');
      const amount = round2(Number(p.amount));
      if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, 'invalid_amount', 'Montant invalide / Invalid amount');
      const take = Math.min(amount, left);
      if (take < amount && p.method !== 'cash') throw conflict('overpayment', 'Montant supérieur au reste à payer', 'Amount exceeds balance');
      change = round2(change + amount - take);
      left = round2(left - take);
      if (take > 0) list.push({ method: p.method, amount: take, at, ...(MOBILE_MONEY[p.provider] ? { provider: p.provider } : {}), ...(p.reference ? { reference: text(p.reference, 40) } : {}), ...authorOf(ctx) });
    }
    addMoney(s, list);
    if (key) s.payKeys = [...(s.payKeys || []), { key, change }].slice(-20);
    log(ctx, 'order.partial_payment', s, money(ctx.company, sum(list, (p) => p.amount)));
    return { rental: save(ctx, s), change };
  });

  // Everything is settled: the deposit is back, the bill is paid, the invoice is issued.
  r.add('POST', `${base}/rentals/:sid/close`, (ctx) => {
    ctx.need(CASH);
    const { store, company } = ctx;
    const s = load(ctx);
    if (s.status === 'paid') return { rental: view(s), invoice: s.invoiceId ? store.find(S('invoices'), company.id, s.invoiceId) : null, replay: true };
    must(s, ['returned'], 'Ce véhicule n’est pas rentré', 'This vehicle is not back');
    if (s.deposit?.status === 'held') throw conflict('deposit_held', 'Rendez d’abord la caution', 'Give the deposit back first', { deposit: s.deposit.amount });
    const b = ctx.body || {};
    const due = dueOf(s);
    if (due > 0) throw conflict('due', `Il reste ${money(company, due)} à encaisser`, `${money(company, due)} still to pay`, { due });
    if (due < 0) {
      if (!b.refundMethod) throw conflict('refund_needed', `Il faut rendre ${money(company, -due)} au client`, `${money(company, -due)} to give back to the client`, { refund: -due });
      giveBack(ctx, s, -due, b);
    }
    if (ctx.screen && !ctx.staff) requireSign(ctx, id, 'cash');
    const at = new Date().toISOString();
    Object.assign(s, { status: 'paid', closedAt: at, closedBy: authorOf(ctx).by });
    let invoice = null;
    if (s.total > 0) {
      const seq = nextSeq(store, company.id, `${id}_invoice`);
      const name = text(b.billTo, 120) || s.customerName;
      invoice = store.insert(S('invoices'), {
        companyId: company.id, number: `${invoicePrefixOf(store.getCompany(company.id))}-${at.slice(0, 4)}-${String(seq).padStart(6, '0')}`,
        orderId: s.id, orderNumber: s.number, tableName: s.tableName, customName: name, customer: { name, email: s.email || '', phone: s.phone || '' },
        rental: { vehicle: s.vehicleName, plate: s.plate, from: s.from, to: s.backAt || s.to, days: s.days, driver: s.driverName || '' },
        lines: s.items.filter((i) => i.status !== 'cancelled').map((i) => ({ name: i.name, qty: i.qty, unitPrice: i.unitPrice, total: lineGross(i) })),
        ...(s.discount?.amount ? { discount: { ...publicDiscount(s.discount), amount: s.discount.amount } } : {}), ...(s.discountTotal ? { discountTotal: s.discountTotal } : {}),
        subtotal: s.subtotal, taxRate: company.taxRate || 0, tax: s.tax, total: s.total, payments: s.paid, change: 0, issuedAt: at,
      });
      s.invoiceId = invoice.id;
    }
    log(ctx, 'invoice.issued', s, invoice?.number || '');
    return { rental: save(ctx, s), invoice };
  });

  // Cancelled, or never came. What was paid is given back, all or part, by the company's own rule.
  const end = (status, action) => (ctx) => {
    ctx.need(DESK);
    const s = load(ctx);
    if (s.status === status) return view(s);
    must(s, status === 'no_show' ? ['confirmed'] : ['pending', 'confirmed'], 'Cette location a commencé ou est terminée', 'This rental has started or is over');
    if (s.prepay?.status === 'declared' && s.status === 'pending') throw conflict('payment_declared', 'Le client dit avoir payé : dites d’abord si l’argent est arrivé', 'The client says they paid: first say whether the money arrived');
    if (status === 'no_show' && s.from > now()) throw conflict('too_early', 'L’heure du départ n’est pas encore passée', 'The departure time has not passed yet');
    const b = ctx.body || {};
    const refund = b.refund == null || b.refund === '' ? 0 : round2(Number(b.refund));
    if (!Number.isFinite(refund) || refund < 0 || refund > s.paidAmount) throw bad({ refund: 'range' }, `À rendre : de 0 à ${money(ctx.company, s.paidAmount)}`, `To give back: 0 to ${money(ctx.company, s.paidAmount)}`);
    if (s.paidAmount > 0 && (b.refund == null || b.refund === '')) throw conflict('refund_needed', `Le client a payé ${money(ctx.company, s.paidAmount)} : dites combien lui rendre`, `The client paid ${money(ctx.company, s.paidAmount)}: say how much to give back`, { paid: s.paidAmount });
    if (refund > 0) giveBack(ctx, s, refund, b); else requireSign(ctx, id, 'order');
    delete s.holdUntil;
    Object.assign(s, { status, closedAt: new Date().toISOString(), cancelReason: text(b.reason, 200), cancelledBy: authorOf(ctx).by, ...(refund > 0 ? { refunded: refund } : {}), ...(s.paidAmount > 0 ? { retained: s.paidAmount } : {}) });
    log(ctx, action, s, text(b.reason, 200));
    return save(ctx, s);
  };
  r.add('POST', `${base}/rentals/:sid/cancel`, end('cancelled', 'order.cancelled'));
  r.add('POST', `${base}/rentals/:sid/no-show`, end('no_show', 'rental.no_show'));

  // ---- the vehicles: ready, to clean, broken down
  r.add('POST', `${base}/vehicles/:vid/state`, (ctx) => {
    ctx.need([MANAGE, DESK]);
    const v = ctx.store.find(S('vehicles'), ctx.company.id, ctx.params.vid);
    if (!v) throw new HttpError(404, 'not_found', 'Véhicule introuvable / Vehicle not found');
    const state = String(ctx.body?.state || '');
    if (!VEHICLE_STATES.includes(state)) throw bad({ state: 'option' }, 'État inconnu', 'Unknown state');
    const until = state === 'out' && ctx.body.until ? String(ctx.body.until) : null;
    if (until && (!realDay(until) || until <= today())) throw bad({ until: 'date' }, 'Date de reprise invalide', 'Invalid date');
    if (state === 'out') {
      const hit = rentalsOf(ctx.store, ctx.company.id).find((s) => s.vehicleId === v.id && s.status !== 'ongoing' && holds(s, now(), until ? `${until}T00:00` : '9998-12-31T00:00', 0));
      if (hit) throw conflict('vehicle_busy', `Une location est prévue avec ce véhicule (${hit.customerName}) : donnez-lui en un autre d’abord`, `A rental is planned with this vehicle (${hit.customerName}): give them another one first`);
    }
    const saved = ctx.store.save(S('vehicles'), { ...v, state, stateNote: text(ctx.body.note, 200), outUntil: until, stateAt: new Date().toISOString() });
    ctx.log = { action: 'vehicle.state', detail: `${[v.name, v.plate].filter(Boolean).join(' ')} · ${state}` };
    return { id: saved.id, state: saved.state, stateNote: saved.stateNote, outUntil: saved.outUntil };
  });

  // ---- a driver with an account sees their own runs, and nothing of the money
  r.add('GET', `${base}/missions`, (ctx) => {
    ctx.need([DRIVE, READ]);
    const tail = (p) => String(p || '').replace(/\D/g, '').slice(-8);
    const mine = tail(ctx.user.phone);
    const me = mine.length === 8 ? ctx.store.list(S('drivers'), ctx.company.id).find((d) => tail(d.phone) === mine) : null;
    return {
      driver: me ? { id: me.id, name: me.name } : null,
      rows: !me ? [] : rentalsOf(ctx.store, ctx.company.id).filter((s) => s.driverId === me.id && ['confirmed', 'ongoing'].includes(s.status)).sort((a, b) => a.from.localeCompare(b.from))
        .map((s) => ({ id: s.id, number: s.number, status: s.status, vehicle: s.vehicleName, plate: s.plate, from: s.from, to: s.to, customer: s.customerName, phone: s.phone, outside: !!s.outside, destination: s.destination || '', notes: s.notes || '' })),
    };
  });

  // ---- settings of the company
  const settingsOf = (c) => ({ ...rentalOf(c), verified: !!c.rentalVerified });
  r.add('GET', `${base}/settings`, (ctx) => { ctx.need(FRONT); return settingsOf(ctx.company); });
  r.add('PUT', `${base}/settings`, (ctx) => {
    ctx.need(MANAGE);
    const b = ctx.body || {};
    for (const k of ['open', 'close']) if (b[k] !== undefined && !TIME.test(b[k])) throw bad({ [k]: 'time' }, 'Heure invalide', 'Invalid time');
    const company = ctx.store.getCompany(ctx.company.id);
    const next = rentalOf(company);
    for (const k of ['open', 'close', 'gap', 'notice', 'minAge', 'licenceYears']) if (b[k] !== undefined) next[k] = b[k];
    if (next.close <= next.open) throw bad({ close: 'time' }, 'La fermeture vient après l’ouverture', 'Closing comes after opening');
    for (const k of ['fuelRule', 'policy']) if (b[k] !== undefined) next[k] = text(b[k], 600);
    company.rental = rentalOf({ rental: next });
    ctx.store.saveCompany(company);
    ctx.log = { action: 'rental.settings', detail: '' };
    return settingsOf(company);
  });

  // ---- the day, and what rings
  r.add('GET', `${base}/summary`, (ctx) => { ctx.need(FRONT); return board(ctx.store, ctx.company); });
  r.add('GET', `${base}/alerts`, (ctx) => {
    ctx.need(FRONT);
    const all = rentalsOf(ctx.store, ctx.company.id);
    const line = (s) => ({ id: s.id, name: s.customerName, from: s.from, to: s.to, type: `${s.vehicleName} ${s.plate}`, amount: Math.max(0, dueOf(s)), ...(s.prepay ? { reference: s.prepay.reference } : {}) });
    const fromApp = all.filter((s) => s.tokenHash && s.to > now());
    return {
      at: new Date().toISOString(),
      requests: all.filter((s) => waitingOf(s) === 'check').map(line),
      // Said to be paid once the time had run out, and the vehicle was gone: the money has to go back.
      late: fromApp.filter((s) => s.status === 'cancelled' && s.prepay?.status === 'late').map(line),
      bookingsOff: fromApp.filter((s) => s.status === 'cancelled' && s.cancelledByClient && (s.confirmedAt || s.prepay?.declaredAt)).map(line),
      overdue: all.filter((s) => s.status === 'ongoing' && s.to < now()).map((s) => ({ ...line(s), phone: s.phone })),
      papers: ctx.store.list(S('vehicles'), ctx.company.id).map((v) => ({ id: `${v.id}:${v.insuranceUntil || ''}:${v.inspectionUntil || ''}`, name: [v.name, v.plate].filter(Boolean).join(' '), ...papersOf(v) })).filter((x) => x.insurance || x.inspection),
      reviews: ctx.can(READ) ? ctx.store.list(S('reviews'), ctx.company.id).slice(-20).map((x) => ({ id: x.id, rating: x.rating, name: x.name })) : [],
    };
  });

  // How much each vehicle was out, and what it brought in.
  r.add('GET', `${base}/usage`, (ctx) => {
    ctx.need(REPORTS);
    ctx.feature('reports');
    const from = realDay(ctx.query.from) ? ctx.query.from : addDays(today(), -29);
    const to = realDay(ctx.query.to) ? ctx.query.to : today();
    if (to < from || addDays(from, 370) < to) throw new HttpError(400, 'invalid_date', 'Dates invalides / Invalid dates');
    return usage(ctx.store, ctx.company.id, from, to);
  });

  // The rest is the shared engine's: signatures, codes, the till, reviews, reports and accounts.
  const shared = /^\/(signers|staff\/:sid\/(pin|unblock)|closing(\/count)?|reviews(\/.*)?|reports|campaigns|accounting(\/.*)?)$/;
  engine.routes({ add: (method, path, ...rest) => { if (path.startsWith(`${base}/`) && shared.test(path.slice(base.length))) r.add(method, path, ...rest); } });
}

function usage(store, cid, from, to) {
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push({ date: d, out: 0, revenue: 0 });
  const at = new Map(days.map((d) => [d.date, d]));
  const cars = new Map(store.list(S('vehicles'), cid).map((v) => [v.id, { id: v.id, name: v.name, plate: v.plate, days: 0, revenue: 0 }]));
  for (const s of rentalsOf(store, cid)) {
    if (!['ongoing', 'returned', 'paid'].includes(s.status)) continue;
    const price = round2(s.dayPrice + (s.outside ? s.prices.outside : 0));
    for (let i = 0; i < s.days; i++) {
      const d = at.get(addDays(s.from.slice(0, 10), i));
      if (!d) continue;
      Object.assign(d, { out: d.out + 1, revenue: round2(d.revenue + price) });
      const car = cars.get(s.vehicleId);
      if (car) Object.assign(car, { days: car.days + 1, revenue: round2(car.revenue + price) });
    }
  }
  const sold = sum(days, (d) => d.out);
  const revenue = sum(days, (d) => d.revenue);
  const all = cars.size * days.length;
  return { from, to, vehicles: cars.size, days, sold, revenue, rate: all ? Math.round((sold / all) * 1000) / 10 : 0, average: sold ? round2(revenue / sold) : 0, byVehicle: [...cars.values()].sort((a, b) => b.revenue - a.revenue || byName(a, b)) };
}

/** What the desk looks at first. */
function board(store, company) {
  const cid = company.id;
  const d = today();
  const all = rentalsOf(store, cid);
  const vehicles = store.list(S('vehicles'), cid);
  const out = all.filter((s) => s.status === 'ongoing');
  const leaving = all.filter((s) => s.status === 'confirmed' && s.from.slice(0, 10) <= d).sort((a, b) => a.from.localeCompare(b.from));
  const back = all.filter((s) => (s.status === 'ongoing' && s.to.slice(0, 10) <= d) || s.status === 'returned').sort((a, b) => a.to.localeCompare(b.to));
  const pending = all.filter((s) => waitingOf(s) === 'check');
  const late = out.filter((s) => s.to < now());
  const dirty = vehicles.filter((v) => v.state === 'dirty');
  const papers = vehicles.map((v) => ({ id: v.id, name: v.name, plate: v.plate, insuranceUntil: v.insuranceUntil || null, inspectionUntil: v.inspectionUntil || null, ...papersOf(v) })).filter((x) => x.insurance || x.inspection);
  const got = sum(all.flatMap((s) => s.paid || []).filter((p) => p.at && nightOf(p.at) === nightOf()), (p) => p.amount);
  const kpis = [
    { key: 'requests', label: { fr: 'Paiements à vérifier', en: 'Payments to check' }, value: pending.length, alert: pending.length > 0 },
    { key: 'leaving', label: { fr: 'Départs', en: 'Departures' }, value: leaving.length },
    { key: 'back', label: { fr: 'Retours', en: 'Returns' }, value: back.length },
    { key: 'late', label: { fr: 'Retours en retard', en: 'Late returns' }, value: late.length, alert: late.length > 0 },
    { key: 'out', label: { fr: 'Véhicules loués', en: 'Vehicles out' }, value: `${out.length}/${vehicles.length}` },
    { key: 'toClean', label: { fr: 'Véhicules à nettoyer', en: 'Vehicles to clean' }, value: dirty.length },
    { key: 'deposits', label: { fr: 'Cautions gardées', en: 'Deposits held' }, value: sum(all.filter((s) => s.deposit?.status === 'held'), (s) => s.deposit.amount), money: true },
    { key: 'openValue', label: { fr: 'Reste à payer', en: 'Still due' }, value: sum(all.filter((s) => ['ongoing', 'returned'].includes(s.status)), (s) => Math.max(0, dueOf(s))), money: true },
    { key: 'revenueToday', label: { fr: 'Encaissé aujourd’hui', en: 'Collected today' }, value: got, money: true },
  ];
  return {
    today: d, kpis, setup: { vehicles: vehicles.length, drivers: store.list(S('drivers'), cid).length }, papers,
    dirty: dirty.sort(byName).map((v) => ({ id: v.id, name: v.name, plate: v.plate, next: all.filter((s) => s.vehicleId === v.id && s.status === 'confirmed').map((s) => s.from).sort()[0] || null })),
    pending: pending.map(view), leaving: leaving.map(view), back: back.map(view),
    occupiedTables: out.map((s) => ({ id: s.vehicleId, name: s.tableName, guest: false, total: s.total, todo: null })).sort(byName), lowStockItems: [],
  };
}

/** For the supervision from afar: the vehicles take the place of the tables. */
function live(store, company, at = Date.now()) {
  const cid = company.id;
  const none = { activeOrdersOf: () => [], guestTables: () => new Set(), awaitingPayment: () => false, allServed: () => true, isLow: () => false };
  const out = new Map(rentalsOf(store, cid).filter((s) => ['ongoing', 'returned'].includes(s.status)).map((s) => [s.vehicleId, s]));
  const base1 = liveOf(store, company, id, none, at);
  const tables = store.list(S('vehicles'), cid).sort(byName).map((v) => {
    const s = out.get(v.id);
    const due = s ? Math.max(0, dueOf(s)) : 0;
    return { id: v.id, name: [v.name, v.plate].filter(Boolean).join(' '), vip: false, state: !s ? 'free' : due && s.to < now() ? 'pay' : 'busy', since: null, waiting: 0, due,
      orders: s ? [{ id: s.id, number: s.number, openedAt: s.startedAt, by: s.customerName, open: true, items: s.items.filter((i) => i.status !== 'cancelled').map((i) => ({ name: i.name, qty: i.qty, total: lineGross(i), status: i.status })), ...(s.discountTotal ? { discount: s.discountTotal } : {}), total: s.total, paid: s.paidAmount, due }] : [] };
  });
  return { ...base1, tables, takings: { ...base1.takings, onTables: sum(tables, (x) => x.due) } };
}

// ---------- the Sika app -------------------------------------------------------------------------
const waysOf = (c) => Object.entries(mobileMoneyOf(c)).filter(([, m]) => m.enabled).map(([k]) => k);
/** Is this company in the app (`shown`: to whoever asks, a test venue only with the test code)? Checked by the Sika team, paid by mobile money, a number to call (it is how a paid rental is cancelled), booking part of its offer. */
export const inApp = (c, shown = shownInApp(c)) => hasFeature(c, id) && hasFeature(c, 'reservations') && shown && !!c.rentalVerified && !!c.phone && waysOf(c).length > 0;
const photosOf = (cid, v) => ['photo', 'photo2', 'photo3'].filter((k) => v[k]?.data).map((k, i) => `${pub}/${cid}/image/vehicle/${v.id}.${i + 1}?v=${encodeURIComponent(v.updatedAt || '')}`);
const withTax = (company, price) => round2(price * (1 + (company.taxRate || 0) / 100));
export const onApp = (store, company, day = today()) => store.list(S('vehicles'), company.id, (v) => v.onApp && inOrder(v, day));

/** One vehicle as the clients see it. The plate is given once it is theirs. */
function card(store, company, v) {
  const drivers = store.list(S('drivers'), company.id, (d) => d.active).length > 0;
  return {
    id: v.id, name: v.name, brand: v.brand, model: v.model, trim: v.trim || '', color: say3(COLORS, v.color), equipment: (v.equipment || []).map((x) => say3(EQUIPMENT, x)).filter(Boolean), year: v.year || null, category: say3(CATEGORIES, v.category), seats: v.seats, gearbox: say3(GEARBOX, v.gearbox), fuel: say3(FUEL, v.fuel), ac: !!v.ac, description: v.description || '', photos: photosOf(company.id, v),
    priceSelf: v.priceSelf > 0 ? withTax(company, v.priceSelf) : null, priceDriver: v.priceDriver > 0 && drivers ? withTax(company, v.priceDriver) : null,
    weekDiscount: v.weekDiscount || 0, monthDiscount: v.monthDiscount || 0, outside: !!v.outside, outsideFee: v.outside ? withTax(company, v.outsideFee || 0) : 0, deposit: v.deposit || 0, kmPerDay: v.kmPerDay || null, kmExtra: v.kmExtra ? withTax(company, v.kmExtra) : 0,
  };
}
/** What it costs on these dates, line by line, or null when it cannot be had this way. */
function offerOf(store, company, v, ask, free) {
  if (!free.vehicles.has(v.id) || !(pricesOf(v, ask.withDriver).day > 0) || (ask.withDriver && !free.drivers) || (ask.outside && !v.outside)) return null;
  const q = quote(company, v, ask);
  const list = v.priceSelf > 0 || v.priceDriver > 0 ? pricesOf(v, ask.withDriver).day : 0;
  return { days: q.days, day: withTax(company, q.dayPrice), usualDay: withTax(company, list), outside: ask.outside ? withTax(company, q.prices.outside) : 0, total: q.total };
}
const freeFor = (store, company, ask) => ({ vehicles: new Set(freeVehicles(store, company, ask.from, ask.to).map((v) => v.id)), drivers: ask.withDriver ? freeDrivers(store, company, ask.from, ask.to).length : 0 });
const askOf = (q) => ({ withDriver: q.driver === '1' || q.withDriver === true, outside: q.outside === '1' || q.outside === true });

/** The vehicles of one company for the search of the app; with dates, only those that are free. */
function search(store, company, dates, { withDriver, outside }, shown) {
  if (!inApp(company, shown)) return [];
  if (dates) { const ok = reachable(company, dates.from, dates.to); if (!ok.hours || !ok.notice) return []; }
  const free = dates ? freeFor(store, company, { ...dates, withDriver }) : null;
  return onApp(store, company, dates?.to.slice(0, 10)).map((v) => {
    const seen = card(store, company, v);
    if (!seen.priceSelf && !seen.priceDriver) return null;
    if (!dates) return { ...seen, offer: null }; // no search yet: the whole fleet
    if (outside && !v.outside) return null;
    const offer = offerOf(store, company, v, { ...dates, withDriver, outside }, free);
    return offer ? { ...seen, offer } : null;
  }).filter(Boolean);
}

/** One rental as its client sees it. */
function clientView(store, company, s) {
  const r = rentalOf(company);
  const m = s.prepay && mobileMoneyOf(company)[s.prepay.provider];
  const v = store.find(S('vehicles'), company.id, s.vehicleId);
  const sure = ['confirmed', 'ongoing', 'returned', 'paid'].includes(s.status);
  return {
    number: s.number, phone: company.phone || '', status: s.status === 'paid' ? 'done' : s.status, name: s.customerName, vehicle: s.vehicleName, photo: v ? photosOf(company.id, v)[0] || null : null, plate: sure ? s.plate : '',
    from: s.from, to: s.to, days: s.days, withDriver: s.withDriver, driver: sure && s.driverId ? { name: s.driverName, phone: s.driverPhone } : null, outside: !!s.outside, destination: s.destination || '',
    lines: s.items.filter((i) => i.status !== 'cancelled').map((i) => ({ name: i.name, qty: i.qty, unitPrice: i.unitPrice, total: lineGross(i) })), total: s.total, paid: s.paidAmount || 0,
    deposit: s.deposit ? { amount: s.deposit.amount, status: s.deposit.status, kept: s.deposit.kept, reason: s.deposit.reason || '' } : { amount: s.depositDue, status: 'due', kept: 0, reason: '' },
    kmPerDay: s.kmPerDay, kmExtra: s.kmExtra, conditions: r, overdue: s.status === 'ongoing' && s.to < now(),
    ...(s.prepay ? { payment: { provider: s.prepay.provider, label: MOBILE_MONEY[s.prepay.provider].label, amount: s.total, reference: s.prepay.reference, status: s.prepay.status, until: s.holdUntil || null, merchant: m.merchant, merchantName: m.name || company.name, ussd: m.ussd } } : {}),
    cancelledByClient: !!s.cancelledByClient, expired: s.cancelReason === 'not_paid', refunded: s.refunded || 0, reviewed: !!s.reviewId, createdAt: s.createdAt,
  };
}

function publicRoutes(r, rateLimit) {
  const here = (ctx) => {
    const c = ctx.store.getCompany(ctx.params.cid);
    if (!c || !(c.modules || []).includes(id)) throw new HttpError(404, 'not_found', 'Établissement introuvable / Not found');
    return c;
  };
  // Waiting for the Sika team, or refused: its page does not open. Bookings already made still do.
  const seen = (ctx) => { const c = here(ctx); if (!ctx.approved(c)) throw new HttpError(404, 'not_approved', NOT_APPROVED); return c; };
  const place = (ctx, c) => ({ companyId: c.id, name: c.name, address: c.address || '', phone: c.phone || '', location: onlineOf(c).origin || null, currency: c.currency, logo: c.logo ? `${pub}/${c.id}/image/brand/logo?v=${encodeURIComponent(c.updatedAt || '')}` : null, conditions: rentalOf(c), pays: waysOf(c), bookings: inApp(c, ctx.inApp(c)) });

  r.add('GET', `${pub}/:cid/vehicles`, (ctx) => {
    const c = seen(ctx);
    const q = ctx.query;
    const dates = q.from || q.to ? readDates(q, { company: c }) : null;
    return { ...place(ctx, c), vehicles: search(ctx.store, c, dates, askOf(q), ctx.inApp(c)) };
  }, { public: true });
  // One vehicle, and its exact price on these dates: `offer` is null when it cannot be had, `why` says it.
  r.add('GET', `${pub}/:cid/vehicles/:vid`, (ctx) => {
    const c = seen(ctx);
    const { store, query } = ctx;
    const v = inApp(c, ctx.inApp(c)) && onApp(store, c).find((x) => x.id === ctx.params.vid);
    if (!v) throw new HttpError(404, 'vehicle_not_found', 'Ce véhicule n’est plus proposé / This vehicle is no longer available');
    const out = { ...place(ctx, c), vehicle: card(store, c, v) };
    if (!query.from && !query.to) return out;
    const dates = readDates(query, { company: c });
    const ask = { ...dates, ...askOf(query) };
    const ok = reachable(c, dates.from, dates.to);
    const free = freeFor(store, c, ask);
    const offer = ok.hours && ok.notice && inOrder(v, dates.to.slice(0, 10)) ? offerOf(store, c, v, ask, free) : null;
    const why = offer ? null : !ok.hours ? 'hours' : !ok.notice ? 'notice' : !(pricesOf(v, ask.withDriver).day > 0) ? 'not_offered' : ask.outside && !v.outside ? 'city_only' : free.vehicles.has(v.id) && ask.withDriver && !free.drivers ? 'no_driver' : 'taken';
    return { ...out, ...dates, offer, why };
  }, { public: true });

  r.add('GET', `${pub}/:cid/image/:kind/:key`, (ctx) => {
    const c = here(ctx);
    let data = null;
    if (ctx.params.kind === 'brand' && ['logo', 'cover'].includes(ctx.params.key)) data = c[ctx.params.key];
    else if (ctx.params.kind === 'vehicle') {
      const [vid, n = '1'] = ctx.params.key.split('.');
      const v = ctx.store.find(S('vehicles'), c.id, vid);
      data = v && ['photo', 'photo2', 'photo3'].map((k) => v[k]?.data).filter(Boolean)[Number(n) - 1];
    }
    const image = decodeImage(data);
    if (!image) throw new HttpError(404, 'not_found', 'Image introuvable / Image not found');
    return new RawReply(image.type, image.buffer, { 'Cache-Control': 'public, max-age=86400' });
  }, { public: true });

  /** The rental this phone holds the key of. */
  const mine = (ctx, c) => {
    const hash = KEY.test(ctx.params.key) ? sha256(ctx.params.key) : null;
    const s = hash && rentalsOf(ctx.store, c.id).find((x) => x.tokenHash === hash);
    if (!s) throw new HttpError(404, 'not_found', 'Réservation introuvable / Booking not found');
    return s;
  };
  const put = (ctx, c, s) => clientView(ctx.store, c, ctx.store.save(S('orders'), s));
  const tell = (ctx, c, s, title, more = '') => { const line = `${s.customerName} · ${s.vehicleName} · ${short(s.from)} → ${short(s.to)}${more}`; notify(ctx.store, say(c, 'rentals?when=pending', `rental-${s.id}`, title, { fr: line, en: line })); };

  // Booked from the app, paid for in full or not booked at all. The key of the phone follows the
  // booking, and never books twice.
  r.add('POST', `${pub}/:cid/book`, (ctx) => {
    const c = here(ctx);
    const { store } = ctx;
    const b = ctx.body || {};
    if (!KEY.test(String(b.clientKey || ''))) throw bad({ clientKey: 'required' }, 'Demande invalide', 'Invalid request');
    const tokenHash = sha256(String(b.clientKey));
    const all = rentalsOf(store, c.id);
    const already = all.find((x) => x.tokenHash === tokenHash);
    if (already) return new Reply(200, clientView(store, c, already));
    if (!inApp(c, ctx.inApp(c))) throw new HttpError(403, 'bookings_closed', 'Ce loueur ne prend pas de réservation ici / This company does not take bookings here');
    if (!rateLimit(`qrbook:${ctx.ip}:${c.id}`)) throw new HttpError(429, 'rate_limited', 'Trop de requêtes / Too many requests');
    const name = text(b.customer?.name, 60);
    const phone = normPhone(b.customer?.phone);
    if (name.length < 2 || !phone) throw bad({ ...(name.length < 2 ? { name: 'required' } : {}), ...(phone ? {} : { phone: 'phone' }) }, 'Indiquez votre nom et votre téléphone', 'Give your name and phone');
    if (!waysOf(c).includes(b.pay)) throw bad({ pay: 'option' }, 'Choisissez comment payer', 'Choose how to pay');
    const { from, to } = readDates(b, { company: c });
    const set = rentalOf(c);
    const ok = reachable(c, from, to);
    if (!ok.hours) throw bad({ from: 'time' }, `Départ et retour entre ${set.open} et ${set.close}`, `Departure and return between ${set.open} and ${set.close}`);
    if (!ok.notice) throw bad({ from: 'min' }, `Réservez au moins ${set.notice} h à l’avance`, `Book at least ${set.notice} hours ahead`);
    const { withDriver, outside } = askOf(b);
    const destination = text(b.destination, 120);
    if (outside && destination.length < 2) throw bad({ destination: 'required' }, 'Dites où vous allez', 'Say where you are going');
    if (!onApp(store, c, to.slice(0, 10)).some((v) => v.id === b.vehicleId)) throw new HttpError(404, 'vehicle_not_found', 'Ce véhicule n’est plus proposé / This vehicle is no longer available');
    if (all.filter((x) => x.tokenHash && x.status === 'pending' && x.phone === phone).length >= MAX_WAITING) throw conflict('too_many_bookings', 'Vous avez déjà des réservations à payer ici', 'You already have bookings to pay for here');
    const v = takeVehicle(store, c, { vehicleId: b.vehicleId, from, to, withDriver, outside });
    const driver = withDriver ? takeDriver(store, c, { from, to }) : null;
    // The price seen on the phone may be an old one: the client sees the new one before they pay.
    const { total } = quote(c, v, { from, to, withDriver, outside });
    if (b.total !== undefined && Number(b.total) !== total) throw conflict('price_changed', `Le prix a changé : ${money(c, total)}`, `The price has changed: ${money(c, total)}`, { total });
    const s = newRental(store, c, { v, driver, from, to, withDriver, outside, destination, name, phone, notes: text(b.notes, 200), source: 'app', status: 'pending', extra: { tokenHash, holdUntil: new Date(Date.now() + HOLD_MS).toISOString() } });
    s.prepay = { provider: b.pay, reference: s.number.replace(/\D/g, ''), status: 'pending' };
    return new Reply(201, clientView(store, c, keep(store, c, s)));
  }, { public: true });
  r.add('GET', `${pub}/:cid/book/:key`, (ctx) => { const c = here(ctx); return clientView(ctx.store, c, mine(ctx, c)); }, { public: true });
  // Another operator, as long as nothing was sent.
  r.add('POST', `${pub}/:cid/book/:key/pay`, (ctx) => {
    const c = here(ctx);
    const s = mine(ctx, c);
    if (waitingOf(s) !== 'client') throw conflict('booking_closed', 'Le paiement de cette réservation ne change plus', 'The payment of this booking no longer changes');
    if (!waysOf(c).includes(ctx.body?.pay)) throw bad({ pay: 'option' }, 'Choisissez comment payer', 'Choose how to pay');
    return put(ctx, c, { ...s, prepay: { ...s.prepay, provider: ctx.body.pay } });
  }, { public: true });
  // « J'ai payé »: from then on the vehicle is kept until the company has looked. `sent: false` takes it back.
  r.add('POST', `${pub}/:cid/book/:key/paid`, (ctx) => {
    const c = here(ctx);
    const { store } = ctx;
    const s = mine(ctx, c);
    if (!s.prepay) return clientView(store, c, s);
    if (ctx.body?.sent === false) {
      if (s.status !== 'pending' || s.prepay.status !== 'declared') return clientView(store, c, s);
      return put(ctx, c, { ...s, holdUntil: new Date(Date.now() + HOLD_MS).toISOString(), prepay: { ...s.prepay, status: 'pending' } });
    }
    const late = s.status === 'cancelled' && s.cancelReason === 'not_paid' && s.prepay.status !== 'late';
    if (!late && waitingOf(s) !== 'client') return clientView(store, c, s);
    const declared = ({ holdUntil, ...x }, status) => ({ ...x, prepay: { ...x.prepay, status, declaredAt: new Date().toISOString() } });
    const paid = ` · ${money(c, s.total)} · réf. ${s.prepay.reference}`;
    let saved;
    try {
      saved = keep(store, c, declared(late ? takeAgain(store, c, s) : s, 'declared'), s);
    } catch (err) {
      if (!late || err.status !== 409) throw err;
      // The vehicle went to somebody else: the company has money to give back, and must know it.
      saved = store.save(S('orders'), declared(s, 'late'));
      tell(ctx, c, saved, { fr: 'Payé trop tard : véhicule déjà pris', en: 'Paid too late: vehicle gone' }, paid);
      return clientView(store, c, saved);
    }
    tell(ctx, c, saved, { fr: 'Véhicule réservé, paiement à vérifier', en: 'Vehicle booked, payment to check' }, paid);
    return clientView(store, c, saved);
  }, { public: true });
  r.add('POST', `${pub}/:cid/book/:key/cancel`, (ctx) => {
    const c = here(ctx);
    const s = mine(ctx, c);
    if (s.status === 'cancelled') return clientView(ctx.store, c, s);
    // Money was sent: how much goes back follows the company's rule, between the two of them.
    if (s.paidAmount > 0 || (s.status === 'pending' && s.prepay?.status === 'declared')) throw conflict('paid', 'Vous avez payé : appelez le loueur pour annuler', 'You have paid: call the company to cancel');
    if (!['pending', 'confirmed'].includes(s.status)) throw conflict('booking_closed', 'Cette réservation ne peut plus être annulée', 'This booking can no longer be cancelled');
    const { holdUntil, ...rest } = s;
    return put(ctx, c, { ...rest, status: 'cancelled', cancelledByClient: true, closedAt: new Date().toISOString() });
  }, { public: true });
  r.add('POST', `${pub}/:cid/book/:key/review`, (ctx) => {
    const c = here(ctx);
    if (!rateLimit(`qrreview:${ctx.ip}:${c.id}`)) throw new HttpError(429, 'rate_limited', 'Trop de requêtes / Too many requests');
    const s = mine(ctx, c);
    if (s.reviewId) throw conflict('already_reviewed', 'Vous avez déjà donné votre avis sur cette location', 'You already reviewed this rental');
    if (!['returned', 'paid'].includes(s.status)) throw conflict('not_back', 'Vous pourrez donner votre avis après la location', 'You can leave a review after the rental');
    const rating = Number(ctx.body?.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw bad({ rating: 'required' }, 'Choisissez une note de 1 à 5 étoiles', 'Pick 1 to 5 stars');
    const rec = ctx.store.insert(S('reviews'), { companyId: c.id, orderId: s.id, orderNumber: s.number, tableName: s.tableName, rating, comment: text(ctx.body?.comment, 500), name: text(ctx.body?.name ?? s.customerName, 40), hidden: false });
    notify(ctx.store, { ...say(c, 'reviews', `review-${rec.id}`, { fr: 'Nouvel avis client', en: 'New client review' }, { fr: '★'.repeat(rating), en: '★'.repeat(rating) }), type: 'review' });
    return new Reply(201, put(ctx, c, { ...s, reviewId: rec.id }));
  }, { public: true });

  engine.publicRoutes({ add: (method, path, ...rest) => { if (path === `${pub}/:cid/reviews`) r.add(method, path, ...rest); } }, rateLimit);
}

export const rental = {
  id, name: { fr: 'Location de véhicules', en: 'Vehicle rental' }, icon: 'car', color: '#6023C4', collections, routes, publicRoutes, storageKey: S,
  summary: board, live, computeTotals: engine.computeTotals, salesReport: engine.salesReport, search, askOf, readDates,
  // Nothing is cooked or carried here: what follows an order of a restaurant has nothing to do.
  orderChanged() {}, awaitingPayment: () => false, waitingOrders: () => [],
  timezone: (company) => onlineOf(company).timezone,
};
