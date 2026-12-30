// Hotels: rooms and their types, prices by night, the planning, stays from the booking to the
// invoice, housekeeping, and what the Sika app needs to search and book a room.
//
// A stay is kept in the "orders" of the module, written like an order (items, paid, total): the
// till, the reports and the accounts of the shared engine (src/modules/hospitality.js) read it as
// they read a restaurant's. Its room is chosen as soon as it is booked, whoever books it: a night
// belongs to one stay only, so that the same room is never sold twice.
//
// In the app a room is paid for in full before it is booked: its nights are held for half an hour,
// the guest sends the money to the hotel's own mobile money account, and the front desk confirms once
// it is there. Several rooms booked together are as many stays sharing a `group`.
import { HttpError, NOT_APPROVED, RawReply, Reply, decodeImage } from '../http.js';
import { f, storageKey } from '../collections.js';
import { newId, sha256 } from '../security.js';
import { readDiscount, readReason, publicDiscount, lineGross } from '../discounts.js';
import { MOBILE_MONEY, mobileMoneyOf } from '../payments.js';
import { moveCharge, inHouse, venuesOf } from '../hotel-bill.js';
import { hasFeature } from '../plans.js';
import { notify } from '../push.js';
import { onlineOf } from '../online.js';
import { invoicePrefixOf } from '../invoice-number.js';
import { authorOf, requireSign } from '../screens.js';
import { liveOf } from '../supervision.js';
import { nightOf } from '../venue.js';
import { hospitalityModule, normPhone, PAY_METHODS } from './hospitality.js';

const id = 'hotel';
const S = (c) => storageKey(id, c);
const base = `/api/m/${id}`;
const pub = `/api/public/${id}`;
const READ = `${id}.read`;
const MANAGE = `${id}.manage`;
const DESK = `${id}.desk`;
const CASH = `${id}.cash`;
const CLEAN = `${id}.clean`;
const REPORTS = `${id}.reports`;
const FRONT = [READ, DESK, CASH];

const engine = hospitalityModule({ id, name: { fr: 'Hôtel', en: 'Hotel' }, icon: 'bed', color: '#6023C4' });

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KEY = /^[A-Za-z0-9_-]{16,64}$/;
const today = () => nightOf();
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
const realDay = (d) => DATE.test(String(d || '')) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && addDays(d, 0) === d;
const short = (day) => day.split('-').reverse().slice(0, 2).join('/');
const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'fr', { numeric: true });
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const bad = (fields, fr = 'Champs invalides', en = 'Invalid fields') => new HttpError(400, 'validation', `${fr} / ${en}`, { fields });
const conflict = (code, fr, en, details) => new HttpError(409, code, `${fr} / ${en}`, details);

/** These hold their room: nobody else can have it on their nights. */
const HOLDING = ['pending', 'confirmed', 'in_house'];
const MAX_NIGHTS = 90;
const AHEAD_DAYS = 365;
const MAX_WAITING = 3; // bookings of one phone number not paid for yet
const MAX_ROOMS = 10; // in one booking of the app; 30 at the desk
const HOLD_MS = 30 * 60e3; // the app holds the rooms this long for the money to be sent
export const ROOM_STATES = ['clean', 'dirty', 'cleaning', 'out'];

export const AMENITIES = [
  ['wifi', 'Wi-Fi', 'Wi-Fi'], ['ac', 'Climatisation', 'Air conditioning'], ['breakfast', 'Petit-déjeuner', 'Breakfast'],
  ['pool', 'Piscine', 'Swimming pool'], ['parking', 'Parking', 'Parking'], ['restaurant', 'Restaurant', 'Restaurant'], ['bar', 'Bar', 'Bar'],
  ['gym', 'Salle de sport', 'Gym'], ['shuttle', 'Navette aéroport', 'Airport shuttle'], ['generator', 'Groupe électrogène', 'Generator'],
  ['laundry', 'Blanchisserie', 'Laundry'], ['meeting', 'Salle de réunion', 'Meeting room'], ['reception24', 'Réception 24 h/24', '24-hour desk'],
].map(([v, fr, en]) => ({ v, fr, en }));

/** What the hotel decides once: its hours, and what the app says of it. */
export function hotelOf(c) {
  const h = c.hotel || {};
  return {
    checkin: h.checkin || '14:00', checkout: h.checkout || '12:00',
    stars: Math.min(5, Math.max(0, Math.round(Number(h.stars) || 0))),
    amenities: AMENITIES.map((a) => a.v).filter((v) => (h.amenities || []).includes(v)),
    policy: h.policy || '',
  };
}

/** A field emptied while editing must not leave a room without a name or a night without a price. */
const filled = (data, ...names) => {
  const empty = names.filter((k) => data[k] === null || data[k] === undefined || data[k] === '');
  if (empty.length) throw bad(Object.fromEntries(empty.map((k) => [k, 'required'])));
};

const PHOTO = { image: true, accept: 'image/png,image/jpeg,image/webp' };
const collections = {
  roomtypes: {
    label: { fr: 'Types de chambre & prix', en: 'Room types & prices' }, read: FRONT, write: MANAGE,
    list: ['name', 'price', 'capacity', 'onApp'],
    present(store, company) {
      const rooms = store.list(S('rooms'), company.id);
      return (r) => ({ ...r, rooms: rooms.filter((x) => x.typeId === r.id).length });
    },
    beforeSave(store, company, data) { filled(data, 'name', 'price', 'capacity'); return data; },
    beforeDelete(store, company, rec) {
      if (store.list(S('rooms'), company.id, (r) => r.typeId === rec.id).length) throw conflict('in_use', 'Des chambres sont de ce type : changez-les d’abord', 'Rooms use this type: change them first');
      for (const r of store.list(S('rates'), company.id, (x) => x.typeId === rec.id)) store.remove(S('rates'), company.id, r.id);
    },
    fields: [
      f('name', 'text', 'Nom (Standard, Suite…)', 'Name (Standard, Suite…)', { required: true }),
      f('price', 'number', 'Prix par nuit', 'Price per night', { required: true, min: 0 }),
      f('weekendPrice', 'number', 'Prix les nuits de vendredi et samedi', 'Price on Friday and Saturday nights', { min: 0 }),
      f('capacity', 'number', 'Personnes au plus', 'Most guests', { required: true, min: 1 }),
      f('beds', 'text', 'Lits (1 grand lit, 2 lits simples…)', 'Beds (1 double, 2 singles…)'),
      f('size', 'number', 'Surface (m²)', 'Size (m²)', { min: 0 }),
      f('breakfast', 'bool', 'Petit-déjeuner compris', 'Breakfast included'),
      f('onApp', 'bool', 'Réservable dans l’appli Sika', 'Can be booked in the Sika app'),
      f('description', 'textarea', 'Description', 'Description'),
      f('photo', 'file', 'Photo', 'Photo', PHOTO),
      f('photo2', 'file', 'Deuxième photo', 'Second photo', PHOTO),
      f('photo3', 'file', 'Troisième photo', 'Third photo', PHOTO),
    ],
  },
  rooms: {
    label: { fr: 'Chambres', en: 'Rooms' }, read: [...FRONT, CLEAN], write: MANAGE,
    list: ['name', 'typeId', 'floor', 'state'],
    present(store, company) {
      const inside = new Map(store.list(S('orders'), company.id, (s) => s.status === 'in_house').map((s) => [s.roomId, s]));
      return (r) => ({ ...r, state: r.state || 'clean', guest: inside.get(r.id)?.customerName || null });
    },
    beforeSave(store, company, data, isNew) {
      filled(data, 'name', 'typeId');
      const name = data.name.toLowerCase();
      if (store.list(S('rooms'), company.id, (r) => r.id !== data.id && r.name.toLowerCase() === name).length) throw new HttpError(409, 'duplicate', 'Cette chambre existe déjà / This room already exists', { fields: { name: 'duplicate' } });
      if (isNew) data.state = 'clean';
      return data;
    },
    beforeDelete(store, company, rec) {
      if (staysOf(store, company.id).some((s) => HOLDING.includes(s.status) && s.roomId === rec.id)) throw conflict('room_busy', 'Des séjours sont prévus dans cette chambre : changez-les de chambre d’abord', 'Stays are planned in this room: move them first');
    },
    fields: [
      f('name', 'text', 'Numéro ou nom', 'Number or name', { required: true }),
      f('typeId', 'ref', 'Type de chambre', 'Room type', { ref: 'roomtypes', required: true }),
      f('floor', 'text', 'Étage ou bâtiment', 'Floor or building'),
      f('notes', 'textarea', 'Notes', 'Notes'),
    ],
  },
  rates: {
    label: { fr: 'Tarifs par période', en: 'Prices by period' }, read: FRONT, write: MANAGE,
    list: ['name', 'typeId', 'from', 'to', 'price'],
    beforeSave(store, company, data) {
      filled(data, 'name', 'typeId', 'from', 'to', 'price');
      if (data.to < data.from) throw bad({ to: 'date' }, 'La fin vient avant le début', 'The end comes before the start');
      return data;
    },
    fields: [
      f('name', 'text', 'Nom (Fêtes, haute saison…)', 'Name (Holidays, high season…)', { required: true }),
      f('typeId', 'ref', 'Type de chambre', 'Room type', { ref: 'roomtypes', required: true }),
      f('from', 'date', 'Première nuit', 'First night', { required: true }),
      f('to', 'date', 'Dernière nuit', 'Last night', { required: true }),
      f('price', 'number', 'Prix par nuit', 'Price per night', { required: true, min: 0 }),
    ],
  },
  products: {
    label: { fr: 'Services & suppléments', en: 'Services & extras' }, read: FRONT, write: MANAGE,
    list: ['name', 'kind', 'price', 'available'],
    fields: [
      f('name', 'text', 'Nom', 'Name', { required: true }),
      f('price', 'number', 'Prix', 'Price', { required: true, min: 0 }),
      f('kind', 'select', 'Type', 'Type', { required: true, options: [
        { v: 'food', fr: 'Repas', en: 'Meal' }, { v: 'drink', fr: 'Boisson', en: 'Drink' }, { v: 'service', fr: 'Service (linge, navette…)', en: 'Service (laundry, shuttle…)' },
      ] }),
      f('available', 'bool', 'Proposé en ce moment', 'Available now'),
    ],
  },
  staff: {
    ...engine.collections.staff,
    fields: engine.collections.staff.fields.map((x) => (x.name !== 'role' ? x : { ...x, options: [
      { v: 'receptionist', fr: 'Réceptionniste', en: 'Receptionist' }, { v: 'housekeeper', fr: 'Femme ou valet de chambre', en: 'Housekeeper' },
      { v: 'cashier', fr: 'Caissier', en: 'Cashier' }, { v: 'porter', fr: 'Bagagiste', en: 'Porter' }, { v: 'technician', fr: 'Technicien', en: 'Technician' },
      { v: 'cook', fr: 'Cuisinier', en: 'Cook' }, { v: 'server', fr: 'Serveur', en: 'Waiter' }, { v: 'manager', fr: 'Manager', en: 'Manager' }, { v: 'security', fr: 'Sécurité', en: 'Security' },
    ] })),
  },
  customers: engine.collections.customers,
  invoices: engine.collections.invoices,
};

// ---------- stays, nights and prices ------------------------------------------------------------

/**
 * Every stay. A booking of the app nobody paid for gives its room back after a while: checked
 * whenever the stays are read, so that it never blocks a room for good.
 */
function staysOf(store, cid) {
  const now = new Date().toISOString();
  return store.list(S('orders'), cid).map((s) => {
    if (s.status !== 'pending' || !s.holdUntil || s.holdUntil > now) return s;
    return store.save(S('orders'), { ...s, status: 'cancelled', cancelReason: s.prepay ? 'not_paid' : 'no_answer', closedAt: now });
  });
}
/** The morning the room is free again. A guest still there after their last day keeps it for tonight. */
const freeFrom = (s) => (s.status === 'in_house' && s.checkout < today() ? addDays(today(), 1) : s.checkout);
const overlaps = (s, from, to) => HOLDING.includes(s.status) && s.checkin < to && freeFrom(s) > from;
/** Out of order: from now on, or until a date when there is one. */
const outFor = (room, from) => room.state === 'out' && (!room.outUntil || room.outUntil > from);

function freeRooms(store, cid, from, to, { typeId = null, except = null } = {}) {
  const stays = staysOf(store, cid).filter((s) => s.id !== except && overlaps(s, from, to));
  const taken = new Set(stays.map((s) => s.roomId));
  return store.list(S('rooms'), cid, (r) => (!typeId || r.typeId === typeId) && !taken.has(r.id) && !outFor(r, from)).sort(byName);
}
/** Among the free rooms, the one whose stays before and after are the closest: long gaps stay whole. */
function bestRoom(store, cid, from, to, rooms) {
  const stays = staysOf(store, cid).filter((s) => HOLDING.includes(s.status));
  const gap = (r) => {
    const mine = stays.filter((s) => s.roomId === r.id);
    const before = mine.filter((s) => freeFrom(s) <= from).map((s) => daysBetween(freeFrom(s), from));
    const after = mine.filter((s) => s.checkin >= to).map((s) => daysBetween(to, s.checkin));
    return Math.min(30, ...before) + Math.min(30, ...after) + (from === today() && (r.state || 'clean') !== 'clean' ? 100 : 0);
  };
  return rooms.map((r) => ({ r, g: gap(r) })).sort((a, b) => a.g - b.g || byName(a.r, b.r))[0]?.r || null;
}

/** The price of one night: the shortest period that covers it, else the week-end's, else the usual one. */
function nightPrice(type, rates, day) {
  const rate = rates.filter((r) => r.typeId === type.id && r.from <= day && r.to >= day)
    .sort((a, b) => daysBetween(a.from, a.to) - daysBetween(b.from, b.to) || String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  if (rate) return rate.price;
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return type.weekendPrice != null && (weekday === 5 || weekday === 6) ? type.weekendPrice : type.price;
}
function nightsOf(store, cid, type, from, to) {
  const rates = store.list(S('rates'), cid, (r) => r.typeId === type.id);
  return Array.from({ length: daysBetween(from, to) }, (_, i) => { const date = addDays(from, i); return { date, price: nightPrice(type, rates, date) }; });
}
/** The lines of the bill for the room: one per price. The extras stay as they were. */
function writeNights(stay, nights, taxRate) {
  const at = stay.items?.find((i) => i.kind === 'room')?.createdAt || new Date().toISOString();
  const prices = new Map();
  for (const n of nights) prices.set(n.price, (prices.get(n.price) || 0) + 1);
  const lines = [...prices].map(([price, qty]) => ({ id: newId(), kind: 'room', name: `${stay.typeName}, nuitée`, qty, unitPrice: price, status: 'served', createdAt: at }));
  Object.assign(stay, { nights: nights.length, nightPrices: nights, items: [...lines, ...(stay.items || []).filter((i) => i.kind !== 'room')] });
  return engine.computeTotals(stay, taxRate);
}
/** What the guest pays the hotel: its own bill, and what they had put on their room at its restaurant. */
const wholeOf = (s) => round2((s.total || 0) + (s.venueTotal || 0));
const dueOf = (s) => round2(wholeOf(s) - (s.paidAmount || 0));
const sum = (list, get) => round2(list.reduce((t, x) => t + get(x), 0));

/** The stays booked together with this one, itself included. */
const membersOf = (stays, s) => (s.group ? stays.filter((x) => x.group?.id === s.group.id).sort((a, b) => a.number.localeCompare(b.number)) : [s]);
const isLead = (s) => !s.group || s.group.number === s.number;
/** A booking of the app: 'check' once the guest says the money is sent, 'guest' before that. */
const waitingOf = (s) => (s.status !== 'pending' ? null : !s.prepay || s.prepay.status === 'declared' ? 'check' : 'guest');
/** « 2 × Standard, Suite » */
function roomsText(stays) {
  const types = new Map();
  for (const s of stays) types.set(s.typeName, (types.get(s.typeName) || 0) + 1);
  return [...types].map(([name, n]) => (n > 1 ? `${n} × ${name}` : name)).join(', ');
}

function readDates(b, { guest = false, from: earliest = today() } = {}) {
  const from = String(b.checkin || '');
  const to = String(b.checkout || '');
  if (!realDay(from)) throw bad({ checkin: 'date' }, 'Choisissez la date d’arrivée', 'Pick the arrival date');
  if (!realDay(to) || to <= from) throw bad({ checkout: 'date' }, 'Le départ vient après l’arrivée', 'The departure comes after the arrival');
  if (from < earliest) throw bad({ checkin: 'min' }, 'Cette date est déjà passée', 'This date is already past');
  if (daysBetween(from, to) > (guest ? MAX_NIGHTS : 365)) throw bad({ checkout: 'max' }, `Un séjour va jusqu’à ${guest ? MAX_NIGHTS : 365} nuits`, `A stay goes up to ${guest ? MAX_NIGHTS : 365} nights`);
  if (daysBetween(today(), from) > AHEAD_DAYS) throw bad({ checkin: 'max' }, 'Réservez au plus un an à l’avance', 'Book at most a year ahead');
  return { from, to };
}
function readGuests(b) {
  const adults = b.adults == null || b.adults === '' ? 1 : Number(b.adults);
  const children = b.children == null || b.children === '' ? 0 : Number(b.children);
  if (!Number.isInteger(adults) || adults < 1 || adults > 20) throw bad({ adults: 'number' }, 'Indiquez le nombre d’adultes', 'Give the number of adults');
  if (!Number.isInteger(children) || children < 0 || children > 20) throw bad({ children: 'number' }, 'Indiquez le nombre d’enfants', 'Give the number of children');
  return { adults, children };
}
const findType = (store, cid, typeId) => {
  const type = store.find(S('roomtypes'), cid, String(typeId || ''));
  if (!type) throw bad({ typeId: 'reference' }, 'Choisissez un type de chambre', 'Pick a room type');
  return type;
};
const soldOut = () => conflict('no_room', 'Plus de chambre libre à ces dates', 'No room left on these dates');

/** The room for these nights: the one asked for if it is free, else the best one of the type. */
function takeRoom(store, cid, { from, to, typeId, roomId, except }) {
  const rooms = freeRooms(store, cid, from, to, { typeId: roomId ? null : typeId, except });
  if (!roomId) { const room = bestRoom(store, cid, from, to, rooms); if (!room) throw soldOut(); return room; }
  const room = rooms.find((r) => r.id === String(roomId));
  if (!room) throw conflict('room_taken', 'Cette chambre n’est pas libre à ces dates', 'This room is not free on these dates');
  return room;
}
const placeIn = (stay, room, type) => Object.assign(stay, { roomId: room.id, roomName: room.name, tableName: `Chambre ${room.name}`, typeId: type.id, typeName: type.name });

/** The types asked for, one per room: { rooms: [{ typeId, qty }] }, or a single { typeId }. */
function readRooms(b, types, most) {
  const out = [];
  for (const x of Array.isArray(b.rooms) && b.rooms.length ? b.rooms.slice(0, 50) : [{ typeId: b.typeId }]) {
    const type = types.find((y) => y.id === String(x?.typeId || ''));
    if (!type) throw new HttpError(404, 'type_not_found', 'Cette chambre n’est plus proposée / This room is no longer available');
    const qty = x.qty == null ? 1 : Number(x.qty);
    if (!Number.isInteger(qty) || qty < 1 || out.length + qty > most) throw bad({ rooms: 'range' }, `De 1 à ${most} chambres par réservation`, `1 to ${most} rooms per booking`);
    out.push(...Array.from({ length: qty }, () => type));
  }
  return out;
}
/** A free room for each type, all different. */
function takeRooms(store, cid, types, from, to) {
  const rooms = [];
  for (const type of types) {
    const room = bestRoom(store, cid, from, to, freeRooms(store, cid, from, to, { typeId: type.id }).filter((r) => !rooms.includes(r) && !rooms.some((x) => x.id === r.id)));
    if (!room) throw soldOut();
    rooms.push(room);
  }
  return rooms;
}
/** Who sleeps where, when several rooms are booked at once: somebody in each, then up to its beds. */
function spread(types, { adults, children }) {
  const rooms = types.map((x) => ({ adults: 1, children: 0, left: Math.max(0, x.capacity - 1) }));
  const fill = (key, n) => { for (const r of rooms) { const k = Math.min(n, r.left); r[key] += k; r.left -= k; n -= k; } rooms[0][key] += n; };
  fill('adults', Math.max(0, adults - types.length));
  fill('children', children);
  return rooms.map(({ left, ...r }) => r);
}

/**
 * Writes stays that take nights. On one server nothing happens between the check and the write. If
 * two share the database, the other may book the same room at that very instant: the nights are
 * read again once written, and whoever finds someone else there steps back.
 */
function keepStays(store, stays, before = []) {
  const saved = stays.map((s) => (s.id ? store.save(S('orders'), s) : store.insert(S('orders'), s)));
  const all = staysOf(store, stays[0].companyId);
  if (!saved.some((x) => all.some((s) => s.id !== x.id && s.roomId === x.roomId && overlaps(s, x.checkin, x.checkout)))) return saved;
  saved.forEach((x, i) => { if (before[i]) store.save(S('orders'), before[i]); else store.remove(S('orders'), x.companyId, x.id); });
  throw soldOut();
}

const nextSeq = (store, cid, key) => {
  const fresh = store.getCompany(cid);
  fresh.counters = { ...(fresh.counters || {}), [key]: (fresh.counters?.[key] || 0) + 1 };
  store.saveCompany(fresh);
  return fresh.counters[key];
};

function newStay(store, company, { type, room, from, to, guests, name, phone, email = '', notes = '', source, status, rate = null, extra = {} }) {
  const stay = {
    companyId: company.id, number: `SEJ-${String(nextSeq(store, company.id, `${id}_stay`)).padStart(6, '0')}`, type: 'stay', status,
    checkin: from, checkout: to, ...guests, customerName: name, phone, email, notes, source, rate, items: [], paid: [], paidAmount: 0,
    openedAt: new Date().toISOString(), ...extra,
  };
  placeIn(stay, room, type);
  const nights = nightsOf(store, company.id, type, from, to);
  return writeNights(stay, rate == null ? nights : nights.map((n) => ({ ...n, price: rate })), company.taxRate);
}

/** One stay per room. Several rooms booked together share a group. */
function newStays(store, company, { types, rooms, guests, ...rest }) {
  const seats = types.length > 1 ? spread(types, guests) : [guests];
  const stays = types.map((type, i) => newStay(store, company, { type, room: rooms[i], guests: seats[i], ...rest }));
  const group = stays.length > 1 ? { id: newId(), number: stays[0].number, size: stays.length } : null;
  return group ? stays.map((s) => ({ ...s, group })) : stays;
}
/** Paid after its time had run out: the same rooms if they are still free, or others of the same types. */
function takeAgain(store, cid, stays) {
  const rooms = [];
  return stays.map((s) => {
    if (s.checkout <= today()) throw soldOut();
    const free = freeRooms(store, cid, s.checkin, s.checkout, { typeId: s.typeId }).filter((r) => !rooms.includes(r.id));
    const room = free.find((r) => r.id === s.roomId) || bestRoom(store, cid, s.checkin, s.checkout, free);
    if (!room) throw soldOut();
    rooms.push(room.id);
    const { closedAt, cancelReason, ...rest } = s;
    return { ...rest, status: 'pending', roomId: room.id, roomName: room.name, tableName: `Chambre ${room.name}` };
  });
}

/** Known guests, one record per phone number, one visit per stay. */
function rememberGuest(store, company, { customerName, phone }) {
  if (!phone || !hasFeature(company, 'customers')) return;
  const rec = store.list(S('customers'), company.id, (x) => x.phone === phone)[0];
  const day = today();
  if (rec) store.save(S('customers'), { ...rec, name: rec.name || customerName, visits: (rec.visits || 0) + (rec.lastVisitAt === day ? 0 : 1), lastVisitAt: day });
  else store.insert(S('customers'), { companyId: company.id, name: customerName, phone, visits: 1, firstVisitAt: day, lastVisitAt: day, smsConsent: false, source: 'stay' });
}

const say = (company, page, tag, title, body, extra = {}) => ({ companyId: company.id, module: id, type: 'qr', url: `/#/app/${id}/${page}`, tag, title, body, ttl: 86400, ...extra });
const money = (company, n) => `${Math.round(n).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')} ${['XAF', 'XOF'].includes(company.currency) ? 'FCFA' : company.currency || ''}`.trim();

/** The stay as the staff sees it: the key of the guest's phone never leaves the server. */
const view = ({ tokenHash, ...s }) => ({ ...s, total: wholeOf(s), due: dueOf(s), waiting: waitingOf(s), overdue: s.status === 'in_house' && s.checkout < today(), byApp: !!tokenHash });

/** The same, with the rooms booked together with it. */
function viewIn(stays, s) {
  if (!s.group) return view(s);
  const all = membersOf(stays, s);
  const live = all.filter((x) => !['cancelled', 'no_show'].includes(x.status));
  const kept = live.length ? live : all;
  return { ...view(s), group: { ...s.group, rooms: roomsText(kept), total: sum(kept, wholeOf), due: sum(kept, dueOf), paid: sum(kept, (x) => x.paidAmount || 0),
    members: all.map((x) => ({ id: x.id, roomName: x.roomName, typeName: x.typeName, name: x.customerName, status: x.status, due: dueOf(x) })) } };
}

// ---------- staff -------------------------------------------------------------------------------
function routes(r) {
  const load = (ctx) => {
    const s = staysOf(ctx.store, ctx.company.id).find((x) => x.id === ctx.params.sid);
    if (!s) throw new HttpError(404, 'not_found', 'Séjour introuvable / Stay not found');
    return s;
  };
  const must = (s, statuses, fr = 'Ce séjour ne le permet plus', en = 'This stay no longer allows it') => { if (!statuses.includes(s.status)) throw conflict('stay_closed', fr, en); };
  const save = (ctx, s) => view(ctx.store.save(S('orders'), s));
  const log = (ctx, action, s, more = '') => { ctx.log = { action, detail: `${s.number} · ${s.customerName}${more ? ` · ${more}` : ''}` }; };
  /** A price of one's own, a discount, money given back: a manager signs on a shared screen. */
  const managerOnly = (ctx) => { if (ctx.screen) requireSign(ctx, id, 'manager'); else ctx.need([MANAGE, CASH]); };
  const readRate = (b) => {
    if (b.rate === undefined || b.rate === null || b.rate === '') return null;
    const n = Number(b.rate);
    if (!Number.isFinite(n) || n < 0 || n > 1e9) throw bad({ rate: 'number' }, 'Prix invalide', 'Invalid price');
    return round2(n);
  };
  const readContact = (b, before = {}) => {
    const name = b.name === undefined && before.customerName ? before.customerName : text(b.name, 120);
    if (name.length < 2) throw bad({ name: 'required' }, 'Indiquez le nom du client', 'Give the guest’s name');
    const phone = b.phone === undefined ? before.phone || '' : normPhone(b.phone);
    if (b.phone && !phone) throw bad({ phone: 'phone' }, 'Numéro de téléphone invalide', 'Invalid phone number');
    return { name, phone, email: b.email === undefined ? before.email || '' : text(b.email, 200), notes: b.notes === undefined ? before.notes || '' : text(b.notes, 1000) };
  };

  // ---- planning and availability
  r.add('GET', `${base}/planning`, (ctx) => {
    ctx.need(FRONT);
    const from = realDay(ctx.query.from) ? ctx.query.from : today();
    const days = Math.min(62, Math.max(1, Math.round(Number(ctx.query.days)) || 14));
    const to = addDays(from, days);
    const stays = staysOf(ctx.store, ctx.company.id);
    return {
      from, days, today: today(),
      types: ctx.store.list(S('roomtypes'), ctx.company.id).sort((a, b) => a.price - b.price || byName(a, b)).map((x) => ({ id: x.id, name: x.name, price: x.price })),
      rooms: ctx.store.list(S('rooms'), ctx.company.id).sort(byName).map((x) => ({ id: x.id, name: x.name, typeId: x.typeId, floor: x.floor || '', state: x.state || 'clean', outUntil: x.outUntil || null })),
      stays: stays.filter((s) => (HOLDING.includes(s.status) || s.status === 'paid') && s.checkin < to && freeFrom(s) > from)
        .map((s) => ({ id: s.id, number: s.number, name: s.customerName, roomId: s.roomId, checkin: s.checkin, checkout: freeFrom(s), status: s.status, source: s.source, due: dueOf(s), group: s.group?.number || null })),
    };
  });
  r.add('GET', `${base}/availability`, (ctx) => {
    ctx.need(FRONT);
    const { from, to } = readDates(ctx.query);
    const free = freeRooms(ctx.store, ctx.company.id, from, to, { except: ctx.query.except || null });
    return {
      from, to, nights: daysBetween(from, to),
      types: ctx.store.list(S('roomtypes'), ctx.company.id).sort((a, b) => a.price - b.price).map((x) => {
        const bill = engine.computeTotals({ items: nightsOf(ctx.store, ctx.company.id, x, from, to).map((n) => ({ qty: 1, unitPrice: n.price, status: 'served' })) }, ctx.company.taxRate);
        return { id: x.id, name: x.name, capacity: x.capacity, price: x.price, total: bill.total, rooms: free.filter((y) => y.typeId === x.id).map((y) => ({ id: y.id, name: y.name, state: y.state || 'clean' })) };
      }),
    };
  });

  // ---- stays
  const WHEN = {
    pending: (s) => waitingOf(s) === 'check' && isLead(s),
    arrivals: (s, d) => s.status === 'confirmed' && s.checkin <= d,
    inhouse: (s) => s.status === 'in_house',
    departures: (s, d) => s.status === 'in_house' && s.checkout <= d,
    coming: (s, d) => (s.status === 'confirmed' && s.checkin > d) || waitingOf(s) === 'guest',
    past: (s) => !HOLDING.includes(s.status),
  };
  r.add('GET', `${base}/stays`, (ctx) => {
    ctx.need(FRONT);
    const all = staysOf(ctx.store, ctx.company.id);
    const q = text(ctx.query.q, 60).toLowerCase();
    const digits = q.replace(/\D/g, '');
    const when = WHEN[ctx.query.when];
    const d = today();
    const past = ctx.query.when === 'past';
    const list = all.filter((s) => (q ? [s.customerName, s.number, s.roomName].some((x) => String(x || '').toLowerCase().includes(q)) || (digits.length >= 4 && (s.phone || '').includes(digits)) : when ? when(s, d) : HOLDING.includes(s.status)))
      .sort((a, b) => (past ? String(b.closedAt).localeCompare(String(a.closedAt)) : a.checkin.localeCompare(b.checkin) || String(a.roomName).localeCompare(String(b.roomName), 'fr', { numeric: true })));
    return { today: d, counts: Object.fromEntries(Object.entries(WHEN).filter(([k]) => k !== 'past').map(([k, keep]) => [k, all.filter((s) => keep(s, d)).length])), rows: list.slice(0, 200).map((s) => viewIn(all, s)) };
  });
  r.add('GET', `${base}/stays/:sid`, (ctx) => { ctx.need(FRONT); const s = load(ctx); return viewIn(staysOf(ctx.store, ctx.company.id), s); });

  r.add('POST', `${base}/stays`, (ctx) => {
    ctx.need(DESK);
    const b = ctx.body || {};
    const { store, company } = ctx;
    // Sent twice (double tap, network retry): one stay.
    const key = KEY.test(String(b.clientKey || '')) ? String(b.clientKey) : null;
    const seen = key && store.list(S('orders'), company.id, (s) => s.staffKey === key)[0];
    if (seen) return viewIn(staysOf(store, company.id), seen);
    const { from, to } = readDates(b);
    const guests = readGuests(b);
    const contact = readContact(b);
    const rate = readRate(b);
    if (rate != null) managerOnly(ctx); else requireSign(ctx, id, 'order');
    const many = Array.isArray(b.rooms) && b.rooms.length > 0;
    const types = many ? readRooms(b, store.list(S('roomtypes'), company.id), 30) : [];
    const rooms = many ? takeRooms(store, company.id, types, from, to)
      : [takeRoom(store, company.id, { from, to, typeId: findType(store, company.id, b.typeId || store.find(S('rooms'), company.id, String(b.roomId || ''))?.typeId).id, roomId: b.roomId || null })];
    if (!many) types.push(findType(store, company.id, rooms[0].typeId));
    const source = ['desk', 'phone', 'agency'].includes(b.source) ? b.source : 'desk';
    const who = authorOf(ctx);
    const made = keepStays(store, newStays(store, company, { types, rooms, from, to, guests, ...contact, source, status: 'confirmed', rate,
      extra: { staffId: who.byId, staffName: who.by, ...(key ? { staffKey: key } : {}) } }));
    log(ctx, 'order.created', made[0], `chambre ${rooms.map((x) => x.name).join(', ')}, ${short(from)} au ${short(to)}`);
    return new Reply(201, viewIn(made, made[0]));
  });

  // The guest, the dates, the room, the price. The nights already agreed keep their price.
  r.add('PUT', `${base}/stays/:sid`, (ctx) => {
    ctx.need(DESK);
    const { store, company } = ctx;
    const before = load(ctx);
    must(before, ['confirmed', 'in_house'], 'Cette réservation n’est pas encore payée', 'This booking is not paid for yet');
    const b = ctx.body || {};
    const s = structuredClone(before);
    const { name, phone, email, notes } = readContact(b, s);
    Object.assign(s, { customerName: name, phone, email, notes, ...(b.adults !== undefined || b.children !== undefined ? readGuests({ adults: b.adults ?? s.adults, children: b.children ?? s.children }) : {}) });
    const inside = s.status === 'in_house';
    const from = inside ? s.checkin : b.checkin || s.checkin;
    const to = b.checkout || s.checkout;
    const moved = from !== s.checkin || to !== s.checkout;
    if (moved) readDates({ checkin: from, checkout: to }, { from: from === s.checkin ? s.checkin : today() });
    if (inside && moved && to < today()) throw bad({ checkout: 'min' }, 'Le départ ne peut pas être déjà passé', 'The departure cannot be in the past');
    const wantRoom = b.roomId && b.roomId !== s.roomId ? String(b.roomId) : null;
    const wantType = !wantRoom && b.typeId && b.typeId !== s.typeId ? findType(store, company.id, b.typeId) : null;
    const rate = b.rate === undefined ? s.rate : readRate(b);
    if (rate !== s.rate) managerOnly(ctx); else requireSign(ctx, id, 'order');
    if (moved || wantRoom || wantType || rate !== s.rate) {
      const room = takeRoom(store, company.id, { from, to, typeId: wantType?.id, roomId: wantRoom || (wantType ? null : s.roomId), except: s.id });
      const type = findType(store, company.id, room.typeId);
      if (inside && room.id !== before.roomId) {
        if (outFor(room, today()) || (room.state && room.state !== 'clean')) throw conflict('room_not_ready', 'Cette chambre n’est pas prête', 'This room is not ready');
        const left = store.find(S('rooms'), company.id, before.roomId);
        if (left) store.save(S('rooms'), { ...left, state: 'dirty', stateAt: new Date().toISOString() });
      }
      // Another type has its own prices; moving to a room of the same type, or later dates, keeps what was agreed.
      const agreed = type.id === s.typeId ? new Map(s.nightPrices.map((n) => [n.date, n.price])) : new Map();
      placeIn(s, room, type);
      Object.assign(s, { checkin: from, checkout: to, rate });
      const nights = nightsOf(store, company.id, type, from, to).map((n) => ({ date: n.date, price: rate ?? (before.rate == null ? agreed.get(n.date) : undefined) ?? n.price }));
      writeNights(s, nights, company.taxRate);
    }
    const [saved] = keepStays(store, [s], [before]);
    log(ctx, 'stay.updated', saved, [moved ? `${short(from)} au ${short(to)}` : '', saved.roomId !== before.roomId ? `chambre ${before.roomName} → ${saved.roomName}` : ''].filter(Boolean).join(', '));
    return view(saved);
  });

  // Booked in the app: the guest sends the money to the hotel's own account, the desk looks at the
  // operator's SMS and says whether it is there. Only then is the room booked. It covers every room of
  // the booking, and also a guest who came to pay at the desk instead.
  r.add('POST', `${base}/stays/:sid/payment`, (ctx) => {
    ctx.need(CASH);
    const { store, company } = ctx;
    const b = ctx.body || {};
    const s = load(ctx);
    const all = staysOf(store, company.id);
    if (!['confirm', 'reject'].includes(b.action)) throw bad({ action: 'option' }, 'Dites si l’argent est arrivé', 'Say whether the money arrived');
    if (b.action === 'confirm' && s.status === 'confirmed' && s.prepay?.status === 'confirmed') return viewIn(all, s); // pressed twice
    const late = s.status === 'cancelled' && s.cancelReason === 'not_paid';
    if (!late || b.action === 'reject') must(s, ['pending'], 'Cette réservation n’attend plus de paiement', 'This booking no longer waits for a payment');
    const before = membersOf(all, s).filter((x) => x.status === s.status);
    const at = new Date().toISOString();
    if (b.action === 'reject') {
      if (s.prepay?.status !== 'declared') throw conflict('not_declared', 'Le client n’a pas encore dit avoir payé', 'The guest has not said they paid yet');
      requireSign(ctx, id, 'cash');
      const holdUntil = new Date(Date.now() + HOLD_MS).toISOString();
      const saved = before.map((x) => store.save(S('orders'), { ...x, holdUntil, prepay: { ...x.prepay, status: 'rejected', checkedAt: at, checkedBy: authorOf(ctx).by } }));
      log(ctx, 'stay.payment_rejected', s, money(company, sum(before, dueOf)));
      return viewIn(saved, saved.find((x) => x.id === s.id));
    }
    const method = b.method == null ? 'mobile' : String(b.method);
    if (!PAY_METHODS.includes(method)) throw bad({ method: 'option' }, 'Mode de paiement invalide', 'Invalid payment method');
    const next = late ? takeAgain(store, company.id, before) : before.map((x) => structuredClone(x));
    requireSign(ctx, id, 'cash');
    const provider = method === 'mobile' && (MOBILE_MONEY[b.provider] ? b.provider : s.prepay?.provider);
    const reference = text(b.reference, 40) || (method === 'mobile' ? s.prepay?.reference : '');
    for (const x of next) {
      const amount = dueOf(x);
      if (amount > 0) addMoney(x, [{ method, amount, at, ...(provider ? { provider } : {}), ...(reference ? { reference } : {}), ...authorOf(ctx) }]);
      delete x.holdUntil;
      Object.assign(x, { status: 'confirmed', confirmedAt: at, confirmedBy: authorOf(ctx).by, ...(x.prepay ? { prepay: { ...x.prepay, status: 'confirmed', checkedAt: at, checkedBy: authorOf(ctx).by } } : {}) });
    }
    const saved = keepStays(store, next, before);
    log(ctx, 'stay.confirmed', s, money(company, sum(saved, (x) => x.paidAmount)));
    return viewIn(saved, saved.find((x) => x.id === s.id));
  });

  r.add('POST', `${base}/stays/:sid/arrive`, (ctx) => {
    ctx.need(DESK);
    const { store, company } = ctx;
    const s = load(ctx);
    if (s.status === 'in_house') return view(s);
    must(s, ['confirmed'], 'Cette réservation n’est pas encore payée', 'This booking is not paid for yet');
    if (s.checkin > today()) throw conflict('too_early', `Ce séjour commence le ${short(s.checkin)} : changez d’abord les dates`, 'This stay has not started yet: change the dates first');
    if (s.checkout <= today()) throw conflict('too_late', 'Les dates de ce séjour sont passées : changez-les d’abord', 'The dates of this stay are past: change them first');
    const other = staysOf(store, company.id).find((x) => x.id !== s.id && x.status === 'in_house' && x.roomId === s.roomId);
    if (other) throw conflict('room_busy', `${other.customerName} n’a pas encore quitté la chambre ${s.roomName}`, `${other.customerName} has not left room ${s.roomName} yet`);
    const room = store.find(S('rooms'), company.id, s.roomId);
    if (!room || (room.state || 'clean') !== 'clean') throw conflict('room_not_ready', `La chambre ${s.roomName} n’est pas prête : finissez le ménage ou donnez une autre chambre`, `Room ${s.roomName} is not ready: finish cleaning it or give another room`);
    const b = ctx.body || {};
    const document = { kind: ['id', 'passport', 'permit', 'other'].includes(b.documentKind) ? b.documentKind : 'id', number: text(b.documentNumber, 60), nationality: text(b.nationality, 60) };
    if (document.number.length < 3) throw bad({ documentNumber: 'required' }, 'Indiquez le numéro de la pièce d’identité', 'Give the number of the identity document');
    requireSign(ctx, id, 'order');
    delete s.holdUntil;
    Object.assign(s, { status: 'in_house', arrivedAt: new Date().toISOString(), arrivedBy: authorOf(ctx).by, document });
    rememberGuest(store, company, s);
    log(ctx, 'stay.arrived', s, `chambre ${s.roomName}`);
    return save(ctx, s);
  });

  // ---- the bill
  r.add('POST', `${base}/stays/:sid/extras`, (ctx) => {
    ctx.need(DESK);
    const s = load(ctx);
    must(s, ['confirmed', 'in_house'], 'La note de ce séjour est fermée', 'The bill of this stay is closed');
    const b = ctx.body || {};
    const qty = b.qty == null ? 1 : Number(b.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 500) throw bad({ qty: 'number' }, 'Quantité invalide', 'Invalid quantity');
    let line;
    if (b.productId) {
      const p = ctx.store.find(S('products'), ctx.company.id, String(b.productId));
      if (!p || !p.available) throw bad({ productId: 'reference' }, 'Ce service n’est plus proposé', 'This service is no longer available');
      line = { productId: p.id, name: p.name, kind: p.kind || 'service', unitPrice: p.price };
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
  r.add('POST', `${base}/stays/:sid/extras/:iid/cancel`, (ctx) => {
    ctx.need(DESK);
    const s = load(ctx);
    must(s, ['confirmed', 'in_house'], 'La note de ce séjour est fermée', 'The bill of this stay is closed');
    const item = s.items.find((i) => i.id === ctx.params.iid && i.kind !== 'room');
    if (!item) throw new HttpError(404, 'not_found', 'Supplément introuvable / Extra not found');
    if (item.status === 'cancelled') return view(s);
    managerOnly(ctx);
    Object.assign(item, { status: 'cancelled', cancelledBy: authorOf(ctx).by, cancelledAt: new Date().toISOString() });
    engine.computeTotals(s, ctx.company.taxRate);
    log(ctx, 'order.item_cancelled', s, item.name);
    return save(ctx, s);
  });
  r.add('POST', `${base}/stays/:sid/discount`, (ctx) => {
    ctx.need([DESK, CASH]);
    const s = load(ctx);
    must(s, ['confirmed', 'in_house'], 'La note de ce séjour est fermée', 'The bill of this stay is closed');
    const b = ctx.body || {};
    const discount = b.remove ? null : { ...readDiscount(b, null), ...readReason(b, 'discount') };
    managerOnly(ctx);
    if (discount) s.discount = { ...discount, ...authorOf(ctx), at: new Date().toISOString() }; else delete s.discount;
    engine.computeTotals(s, ctx.company.taxRate);
    log(ctx, discount ? 'order.discount' : 'order.discount_removed', s, discount ? money(ctx.company, s.discount.amount) : '');
    return save(ctx, s);
  });

  /** What was handed over, shared out over the stays it pays for: the first ones are settled first. */
  const readMoney = (stays, raw, ctx) => {
    if (!Array.isArray(raw) || !raw.length || raw.length > 10) throw new HttpError(400, 'payments_required', 'Indiquez au moins un paiement / Provide at least one payment');
    const at = new Date().toISOString();
    const dues = stays.map((s) => Math.max(0, dueOf(s)));
    let left = sum(dues, (n) => n);
    let change = 0;
    const lists = stays.map(() => []);
    if (left <= 0) throw conflict('nothing_to_pay', 'Rien à encaisser', 'Nothing to pay');
    for (const p of raw) {
      if (!PAY_METHODS.includes(p?.method)) throw new HttpError(400, 'invalid_method', 'Mode de paiement invalide / Invalid payment method');
      const amount = round2(Number(p.amount));
      if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, 'invalid_amount', 'Montant invalide / Invalid amount');
      const take = Math.min(amount, left);
      if (take < amount && p.method !== 'cash') throw conflict('overpayment', 'Montant supérieur au reste à payer', 'Amount exceeds balance');
      change = round2(change + amount - take);
      left = round2(left - take);
      let rest = take;
      stays.forEach((s, i) => {
        const part = round2(Math.min(rest, dues[i]));
        if (part <= 0) return;
        rest = round2(rest - part);
        dues[i] = round2(dues[i] - part);
        lists[i].push({ method: p.method, amount: part, at, ...(MOBILE_MONEY[p.provider] ? { provider: p.provider } : {}), ...(p.reference ? { reference: text(p.reference, 40) } : {}), ...authorOf(ctx) });
      });
    }
    return { lists, change };
  };
  const addMoney = (s, list) => { s.paid = [...s.paid, ...list]; s.paidAmount = sum(s.paid, (p) => p.amount); };
  /** Money given back, in cash or mobile money: `amount` in all, taken from these stays in turn. */
  const giveBack = (ctx, stays, amount, b) => {
    const method = String(b.refundMethod || 'cash');
    const reference = text(b.refundReference, 40);
    if (!['cash', 'mobile'].includes(method)) throw bad({ refundMethod: 'option' }, 'Choisissez comment rendre l’argent', 'Choose how to give the money back');
    if (method === 'mobile' && reference.length < 3) throw bad({ refundReference: 'required' }, 'Indiquez la référence Mobile Money', 'Give the mobile money reference');
    managerOnly(ctx);
    let left = amount;
    for (const s of stays) {
      const part = round2(Math.min(left, s.paidAmount));
      if (part <= 0) continue;
      left = round2(left - part);
      addMoney(s, [{ method, amount: -part, at: new Date().toISOString(), refund: true, ...(reference ? { reference } : {}), ...authorOf(ctx) }]);
    }
  };

  // A deposit, or the whole bill, at any time before the guest leaves. `group`: for all the rooms booked together.
  r.add('POST', `${base}/stays/:sid/pay`, (ctx) => {
    ctx.need(CASH);
    const s = load(ctx);
    const b = ctx.body || {};
    const key = KEY.test(String(b.clientKey || '')) ? String(b.clientKey) : null;
    const seen = key && (s.payKeys || []).find((k) => k.key === key);
    if (seen) return { stay: view(s), change: seen.change, replay: true };
    must(s, ['confirmed', 'in_house'], 'La note de ce séjour est fermée, ou son paiement est à vérifier', 'The bill of this stay is closed, or its payment is to be checked');
    requireSign(ctx, id, 'cash');
    const stays = b.group === true ? membersOf(staysOf(ctx.store, ctx.company.id), s).filter((x) => ['confirmed', 'in_house'].includes(x.status)).map((x) => (x.id === s.id ? s : x)) : [s];
    const { lists, change } = readMoney(stays, b.payments, ctx);
    stays.forEach((x, i) => addMoney(x, lists[i]));
    if (key) s.payKeys = [...(s.payKeys || []), { key, change }].slice(-20);
    log(ctx, 'order.partial_payment', s, money(ctx.company, sum(lists.flat(), (p) => p.amount)));
    for (const x of stays) if (x !== s && lists[stays.indexOf(x)].length) ctx.store.save(S('orders'), x);
    save(ctx, s);
    return { stay: viewIn(staysOf(ctx.store, ctx.company.id), s), change };
  });

  // The guest leaves: the bill is settled, the invoice issued, the room goes to housekeeping.
  r.add('POST', `${base}/stays/:sid/depart`, (ctx) => {
    ctx.need(CASH);
    const { store, company } = ctx;
    const s = load(ctx);
    if (s.status === 'paid') return { stay: view(s), invoice: s.invoiceId ? store.find(S('invoices'), company.id, s.invoiceId) : null, replay: true };
    must(s, ['in_house'], 'Ce client n’est pas arrivé', 'This guest has not arrived');
    const b = ctx.body || {};
    // Leaving before the day planned: only the nights slept are billed, unless the hotel keeps them all.
    if (s.checkout > today() && b.bill !== 'planned') {
      const end = today() > s.checkin ? today() : addDays(s.checkin, 1);
      writeNights(s, s.nightPrices.filter((n) => n.date < end), company.taxRate);
      s.checkout = end;
    }
    const due = dueOf(s);
    if (due > 0) throw conflict('due', `Il reste ${money(company, due)} à encaisser`, `${money(company, due)} still to pay`, { due });
    if (due < 0) {
      if (!b.refundMethod) throw conflict('refund_needed', `Il faut rendre ${money(company, -due)} au client`, `${money(company, -due)} to give back to the guest`, { refund: -due });
      giveBack(ctx, [s], -due, b);
    }
    if (ctx.screen && !ctx.staff) requireSign(ctx, id, 'cash');
    const at = new Date().toISOString();
    Object.assign(s, { status: 'paid', closedAt: at, leftBy: authorOf(ctx).by });
    let invoice = null;
    if (wholeOf(s) > 0) {
      const seq = nextSeq(store, company.id, `${id}_invoice`);
      const company1 = store.getCompany(company.id);
      invoice = store.insert(S('invoices'), {
        companyId: company.id, number: `${invoicePrefixOf(company1)}-${at.slice(0, 4)}-${String(seq).padStart(6, '0')}`,
        orderId: s.id, orderNumber: s.number, tableName: s.tableName, customName: text(b.billTo, 120) || s.customerName,
        customer: { name: text(b.billTo, 120) || s.customerName, email: s.email || '', phone: s.phone || '' },
        stay: { checkin: s.checkin, checkout: s.checkout, nights: s.nights, room: s.roomName },
        lines: s.items.filter((i) => i.status !== 'cancelled').map((i) => ({ name: i.name, qty: i.qty, unitPrice: i.unitPrice, total: lineGross(i) })),
        ...(s.discount?.amount ? { discount: { ...publicDiscount(s.discount), amount: s.discount.amount } } : {}), ...(s.discountTotal ? { discountTotal: s.discountTotal } : {}),
        subtotal: s.subtotal, taxRate: company.taxRate || 0, tax: s.tax, total: s.total, payments: s.paid, change: 0, issuedAt: at,
        // Sold and invoiced by the restaurant, paid here with the room: said, never added to the hotel's sales.
        ...(s.venueTotal ? { venues: s.charges.map((x) => ({ name: x.venue, number: x.invoice, at: x.at, amount: x.amount })), toPay: wholeOf(s) } : {}),
      });
      s.invoiceId = invoice.id;
    }
    const room = store.find(S('rooms'), company.id, s.roomId);
    if (room) store.save(S('rooms'), { ...room, state: 'dirty', stateAt: at });
    log(ctx, 'invoice.issued', s, invoice?.number || '');
    return { stay: save(ctx, s), invoice };
  });

  // Cancelled, or never came. What was paid is given back, all or part; the rest stays with the hotel.
  // `group`: every room booked together. A booking of the app not paid for yet always goes as a whole.
  const close = (status, action) => (ctx) => {
    ctx.need(DESK);
    const s = load(ctx);
    if (s.status === status) return view(s);
    must(s, status === 'no_show' ? ['confirmed'] : ['pending', 'confirmed'], 'Ce séjour a commencé ou est terminé', 'This stay has started or is over');
    if (s.prepay?.status === 'declared' && s.status === 'pending') throw conflict('payment_declared', 'Le client dit avoir payé : dites d’abord si l’argent est arrivé', 'The guest says they paid: first say whether the money arrived');
    const b = ctx.body || {};
    if (status === 'no_show' && s.checkin > today()) throw conflict('too_early', 'La date d’arrivée n’est pas encore passée', 'The arrival date has not passed yet');
    const stays = (b.group === true || s.status === 'pending' ? membersOf(staysOf(ctx.store, ctx.company.id), s).filter((x) => x.status === s.status && (status !== 'no_show' || x.checkin <= today())) : [s]).map((x) => (x.id === s.id ? s : x));
    const paid = sum(stays, (x) => x.paidAmount);
    const refund = b.refund == null || b.refund === '' ? 0 : round2(Number(b.refund));
    if (!Number.isFinite(refund) || refund < 0 || refund > paid) throw bad({ refund: 'range' }, `À rendre : de 0 à ${money(ctx.company, paid)}`, `To give back: 0 to ${money(ctx.company, paid)}`);
    if (paid > 0 && b.refund == null) throw conflict('refund_needed', `Le client a payé ${money(ctx.company, paid)} : dites combien lui rendre`, `The guest paid ${money(ctx.company, paid)}: say how much to give back`, { paid });
    if (refund > 0) giveBack(ctx, stays, refund, b); else requireSign(ctx, id, 'order');
    for (const x of stays) {
      delete x.holdUntil;
      Object.assign(x, { status, closedAt: new Date().toISOString(), cancelReason: text(b.reason, 200), cancelledBy: authorOf(ctx).by, ...(x.paidAmount > 0 ? { retained: x.paidAmount } : {}) });
      ctx.store.save(S('orders'), x);
    }
    log(ctx, action, s, [stays.length > 1 ? `${stays.length} chambres` : '', text(b.reason, 200)].filter(Boolean).join(', '));
    return view(s);
  };
  r.add('POST', `${base}/stays/:sid/cancel`, close('cancelled', 'order.cancelled'));
  r.add('POST', `${base}/stays/:sid/no-show`, close('no_show', 'stay.no_show'));

  // What the restaurant put on the wrong room goes to the right one.
  r.add('GET', `${base}/in-house`, (ctx) => { ctx.need(FRONT); return { rows: inHouse(ctx.store, ctx.company.id) }; });
  r.add('POST', `${base}/stays/:sid/charges/:chid/move`, (ctx) => {
    ctx.need([DESK, CASH]);
    const s = load(ctx);
    must(s, ['in_house'], 'La note de ce séjour est fermée', 'The bill of this stay is closed');
    managerOnly(ctx);
    const saved = moveCharge(ctx.store, ctx.company.id, s, ctx.params.chid, ctx.body?.to);
    log(ctx, 'stay.charge_moved', s);
    return view(saved);
  });

  // ---- housekeeping
  r.add('GET', `${base}/housekeeping`, (ctx) => {
    ctx.need([...FRONT, CLEAN]);
    const d = today();
    const stays = staysOf(ctx.store, ctx.company.id).filter((s) => HOLDING.includes(s.status));
    const types = new Map(ctx.store.list(S('roomtypes'), ctx.company.id).map((x) => [x.id, x.name]));
    return ctx.store.list(S('rooms'), ctx.company.id).sort(byName).map((room) => {
      const inside = stays.find((s) => s.status === 'in_house' && s.roomId === room.id);
      return {
        id: room.id, name: room.name, floor: room.floor || '', type: types.get(room.typeId) || '', state: room.state || 'clean', stateAt: room.stateAt || null, stateNote: room.stateNote || '', outUntil: room.outUntil || null,
        occupied: !!inside, leaving: !!inside && inside.checkout <= d, // someone arrives today: this room first
        arriving: stays.some((s) => s.status !== 'in_house' && s.roomId === room.id && s.checkin <= d && s.checkout > d),
      };
    });
  });
  r.add('POST', `${base}/rooms/:rid/state`, (ctx) => {
    ctx.need([MANAGE, DESK, CLEAN]);
    const room = ctx.store.find(S('rooms'), ctx.company.id, ctx.params.rid);
    if (!room) throw new HttpError(404, 'not_found', 'Chambre introuvable / Room not found');
    const state = String(ctx.body?.state || '');
    if (!ROOM_STATES.includes(state)) throw bad({ state: 'option' }, 'État inconnu', 'Unknown state');
    const until = state === 'out' && ctx.body.until ? String(ctx.body.until) : null;
    if (until && (!realDay(until) || until <= today())) throw bad({ until: 'date' }, 'Date de reprise invalide', 'Invalid date');
    if (state === 'out') {
      const hit = staysOf(ctx.store, ctx.company.id).filter((s) => s.roomId === room.id && overlaps(s, today(), until || '9999-12-31'));
      if (hit.length) throw conflict('room_busy', `Un séjour est prévu dans cette chambre (${hit[0].customerName}) : changez-le de chambre d’abord`, `A stay is planned in this room (${hit[0].customerName}): move it first`);
    }
    const saved = ctx.store.save(S('rooms'), { ...room, state, stateNote: text(ctx.body.note, 200), outUntil: until, stateAt: new Date().toISOString() });
    ctx.log = { action: 'room.state', detail: `${room.name} · ${state}` };
    return { id: saved.id, state: saved.state, stateNote: saved.stateNote, outUntil: saved.outUntil };
  });
  // Several rooms at once: "101 à 110" when the hotel is set up.
  r.add('POST', `${base}/rooms/series`, (ctx) => {
    ctx.need(MANAGE);
    const type = findType(ctx.store, ctx.company.id, ctx.body?.typeId);
    const first = Number(ctx.body?.first);
    const last = Number(ctx.body?.last);
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first || last - first >= 200 || last > 99999) throw bad({ last: 'number' }, 'Donnez le premier et le dernier numéro (200 chambres au plus)', 'Give the first and last number (200 rooms at most)');
    const known = new Set(ctx.store.list(S('rooms'), ctx.company.id).map((x) => x.name.toLowerCase()));
    let made = 0;
    ctx.store.transaction(() => {
      for (let n = first; n <= last; n++) {
        if (known.has(String(n))) continue;
        ctx.store.insert(S('rooms'), { companyId: ctx.company.id, name: String(n), typeId: type.id, floor: text(ctx.body.floor, 60), notes: '', state: 'clean' });
        made += 1;
      }
    });
    ctx.log = { action: 'rooms.created', detail: `${type.name} · ${first} à ${last}` };
    return new Reply(201, { made });
  });

  // ---- settings of the hotel
  r.add('GET', `${base}/settings`, (ctx) => { ctx.need(FRONT); return { ...hotelOf(ctx.company), all: AMENITIES }; });
  r.add('PUT', `${base}/settings`, (ctx) => {
    ctx.need(MANAGE);
    const b = ctx.body || {};
    const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
    for (const k of ['checkin', 'checkout']) if (b[k] !== undefined && !TIME.test(b[k])) throw bad({ [k]: 'time' }, 'Heure invalide', 'Invalid time');
    const company = ctx.store.getCompany(ctx.company.id);
    const next = { ...hotelOf(company) };
    for (const k of ['checkin', 'checkout', 'stars', 'amenities']) if (b[k] !== undefined) next[k] = b[k];
    if (!Array.isArray(next.amenities)) next.amenities = [];
    if (b.policy !== undefined) next.policy = text(b.policy, 600);
    company.hotel = hotelOf({ hotel: next });
    ctx.store.saveCompany(company);
    ctx.log = { action: 'hotel.settings', detail: '' };
    return { ...hotelOf(company), all: AMENITIES };
  });

  // ---- the day, and what rings
  r.add('GET', `${base}/summary`, (ctx) => { ctx.need(FRONT); return board(ctx.store, ctx.company); });
  r.add('GET', `${base}/alerts`, (ctx) => {
    ctx.need([...FRONT, CLEAN]);
    const front = ctx.can(FRONT);
    const d = today();
    const stays = staysOf(ctx.store, ctx.company.id);
    const line = (s) => ({ id: s.id, name: s.customerName, checkin: s.checkin, checkout: s.checkout, type: roomsText(membersOf(stays, s)), amount: sum(membersOf(stays, s), dueOf), ...(s.prepay ? { reference: s.prepay.reference } : {}) });
    const fromApp = front ? stays.filter((s) => s.tokenHash && s.checkout > d && isLead(s)) : [];
    return {
      at: new Date().toISOString(),
      // The guest says the money is sent: somebody has to look at the operator's SMS.
      requests: front ? stays.filter((s) => waitingOf(s) === 'check' && isLead(s)).map(line) : [],
      // Said to be paid once the time had run out, and the rooms were gone: the money has to go back.
      late: fromApp.filter((s) => s.status === 'cancelled' && s.prepay?.status === 'late').map(line),
      bookingsOff: fromApp.filter((s) => s.status === 'cancelled' && s.cancelledByGuest && (s.confirmedAt || s.prepay?.declaredAt)).map(line),
      toClean: ctx.store.list(S('rooms'), ctx.company.id, (x) => ['dirty', 'cleaning'].includes(x.state)).map((x) => ({ id: x.id, name: x.name, first: stays.some((s) => ['pending', 'confirmed'].includes(s.status) && s.roomId === x.id && s.checkin <= d) })),
      reviews: ctx.can(READ) ? ctx.store.list(S('reviews'), ctx.company.id).slice(-20).map((x) => ({ id: x.id, rating: x.rating, name: x.name })) : [],
    };
  });

  // How full the hotel was, night by night, with what the rooms brought in.
  r.add('GET', `${base}/occupancy`, (ctx) => {
    ctx.need(REPORTS);
    ctx.feature('reports');
    const from = realDay(ctx.query.from) ? ctx.query.from : addDays(today(), -29);
    const to = realDay(ctx.query.to) ? ctx.query.to : today();
    if (to < from || daysBetween(from, to) > 370) throw new HttpError(400, 'invalid_date', 'Dates invalides / Invalid dates');
    return occupancy(ctx.store, ctx.company.id, from, to);
  });

  // The rest is the shared engine's: signatures, codes, the till, reviews, reports and accounts.
  const shared = /^\/(signers|staff\/:sid\/(pin|unblock)|closing(\/count)?|reviews(\/.*)?|reports|campaigns|accounting(\/.*)?)$/;
  engine.routes({ add: (method, path, ...rest) => { if (path.startsWith(`${base}/`) && shared.test(path.slice(base.length))) r.add(method, path, ...rest); } });
}

function occupancy(store, cid, from, to) {
  const rooms = store.list(S('rooms'), cid).length;
  const days = Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => ({ date: addDays(from, i), sold: 0, revenue: 0 }));
  const at = new Map(days.map((d) => [d.date, d]));
  for (const s of staysOf(store, cid)) {
    if (!['in_house', 'paid'].includes(s.status)) continue;
    for (const n of s.nightPrices || []) { const d = at.get(n.date); if (d) { d.sold += 1; d.revenue = round2(d.revenue + n.price); } }
  }
  const sold = days.reduce((t, d) => t + d.sold, 0);
  const revenue = round2(days.reduce((t, d) => t + d.revenue, 0));
  return { from, to, rooms, days, sold, revenue, rate: rooms ? Math.round((sold / (rooms * days.length)) * 1000) / 10 : 0, average: sold ? round2(revenue / sold) : 0, perRoom: rooms ? round2(revenue / (rooms * days.length)) : 0 };
}

/** What the front desk looks at first. */
function board(store, company) {
  const cid = company.id;
  const d = today();
  const stays = staysOf(store, cid);
  const rooms = store.list(S('rooms'), cid);
  const inside = stays.filter((s) => s.status === 'in_house');
  const tonight = stays.filter((s) => overlaps(s, d, addDays(d, 1)) && !(s.status === 'in_house' && s.checkout === d));
  const arrivals = stays.filter((s) => s.status === 'confirmed' && s.checkin <= d);
  const departures = inside.filter((s) => s.checkout <= d);
  const pending = stays.filter((s) => waitingOf(s) === 'check' && isLead(s));
  const dirty = rooms.filter((r) => ['dirty', 'cleaning'].includes(r.state));
  const got = round2(stays.flatMap((s) => s.paid || []).filter((p) => p.at && nightOf(p.at) === d).reduce((t, p) => t + p.amount, 0));
  const kpis = [
    { key: 'requests', label: { fr: 'Paiements à vérifier', en: 'Payments to check' }, value: pending.length, alert: pending.length > 0 },
    { key: 'arrivals', label: { fr: 'Arrivées', en: 'Arrivals' }, value: arrivals.length },
    { key: 'departures', label: { fr: 'Départs', en: 'Departures' }, value: departures.length },
    { key: 'occupied', label: { fr: 'Chambres prises cette nuit', en: 'Rooms taken tonight' }, value: `${tonight.length}/${rooms.length}` },
    { key: 'toClean', label: { fr: 'Chambres à nettoyer', en: 'Rooms to clean' }, value: dirty.length },
    { key: 'openValue', label: { fr: 'Reste à payer sur place', en: 'Still due in house' }, value: round2(inside.reduce((t, s) => t + Math.max(0, dueOf(s)), 0)), money: true },
    { key: 'revenueToday', label: { fr: 'Encaissé aujourd’hui', en: 'Collected today' }, value: got, money: true },
  ];
  return {
    today: d, kpis, setup: { types: store.list(S('roomtypes'), cid).length, rooms: rooms.length },
    pending: pending.map((s) => viewIn(stays, s)), arrivals: arrivals.map((s) => viewIn(stays, s)), departures: departures.map((s) => viewIn(stays, s)),
    occupiedTables: inside.map((s) => ({ id: s.roomId, name: s.tableName, guest: false, total: wholeOf(s), todo: null })).sort(byName), lowStockItems: [],
  };
}

/** For the supervision from afar: the rooms take the place of the tables. */
function live(store, company, now = Date.now()) {
  const cid = company.id;
  const none = { activeOrdersOf: () => [], guestTables: () => new Set(), awaitingPayment: () => false, allServed: () => true, isLow: () => false };
  const inside = new Map(staysOf(store, cid).filter((s) => s.status === 'in_house').map((s) => [s.roomId, s]));
  const out = liveOf(store, company, id, none, now);
  const tables = store.list(S('rooms'), cid).sort(byName).map((r) => {
    const s = inside.get(r.id);
    const due = s ? Math.max(0, dueOf(s)) : 0;
    return { id: r.id, name: r.name, vip: false, state: !s ? 'free' : s.checkout <= today() && due ? 'pay' : 'busy', since: null, waiting: 0, due,
      orders: s ? [{ id: s.id, number: s.number, openedAt: s.arrivedAt, by: s.customerName, open: true, items: s.items.filter((i) => i.status !== 'cancelled').map((i) => ({ name: i.name, qty: i.qty, total: lineGross(i), status: i.status })), ...(s.discountTotal ? { discount: s.discountTotal } : {}), total: wholeOf(s), paid: s.paidAmount, due }] : [] };
  });
  return { ...out, tables, takings: { ...out.takings, onTables: round2(tables.reduce((t, x) => t + x.due, 0)) } };
}

// ---------- the Sika app -------------------------------------------------------------------------
const version = (rec) => encodeURIComponent(rec.updatedAt || '');
const photosOf = (cid, type) => ['photo', 'photo2', 'photo3'].filter((k) => type[k]?.data).map((k, i) => `${pub}/${cid}/image/room/${type.id}.${i + 1}?v=${version(type)}`);
/** What guests can book: the types put on the app that have at least one room. */
const typesOnApp = (store, cid) => {
  const used = new Set(store.list(S('rooms'), cid).map((r) => r.typeId));
  return store.list(S('roomtypes'), cid, (x) => x.onApp && used.has(x.id)).sort((a, b) => a.price - b.price || byName(a, b));
};
/** The price per night the guest pays, tax included. */
const withTax = (company, price) => round2(price * (1 + (company.taxRate || 0) / 100));

/** On the hotel's card in the app: null when nothing can be booked yet. */
function cardOf(store, company) {
  const types = typesOnApp(store, company.id);
  if (!types.length) return null;
  const h = hotelOf(company);
  const photo = types.map((x) => photosOf(company.id, x)[0]).find(Boolean) || null;
  return { from: withTax(company, Math.min(...types.map((x) => x.price))), stars: h.stars, amenities: h.amenities, photo };
}
/** The types that can take these guests on these nights, cheapest first. */
function offers(store, company, from, to, guests = 1) {
  const free = freeRooms(store, company.id, from, to);
  return typesOnApp(store, company.id).filter((x) => x.capacity >= guests).map((x) => {
    const nights = nightsOf(store, company.id, x, from, to);
    const bill = engine.computeTotals({ items: nights.map((n) => ({ qty: 1, unitPrice: n.price, status: 'served' })) }, company.taxRate);
    return { type: x, left: free.filter((r) => r.typeId === x.id).length, nights: nights.length, total: bill.total };
  });
}

/** One booking as its guest sees it, whatever the number of rooms. */
function guestView(company, all) {
  const h = hotelOf(company);
  const live = all.filter((s) => !['cancelled', 'no_show'].includes(s.status));
  const stays = live.length ? live : all;
  const s = all[0];
  const status = ['pending', 'in_house', 'confirmed', 'paid', 'no_show', 'cancelled'].find((x) => stays.some((y) => y.status === x));
  const inside = stays.filter((x) => x.status === 'in_house');
  const m = s.prepay && mobileMoneyOf(company)[s.prepay.provider];
  return {
    number: s.number, status: status === 'paid' ? 'left' : status, name: s.customerName, checkin: stays.map((x) => x.checkin).sort()[0], checkout: stays.map((x) => x.checkout).sort().at(-1),
    nights: Math.max(...stays.map((x) => x.nights)), adults: sum(stays, (x) => x.adults), children: sum(stays, (x) => x.children), rooms: stays.length,
    // The number of the room is given at the desk; here, only once the guest is in.
    type: roomsText(stays), room: inside.map((x) => x.roomName).join(', '), total: sum(stays, wholeOf), paid: sum(stays, (x) => x.paidAmount || 0), notes: s.guestNote || '',
    ...(s.prepay ? { payment: { provider: s.prepay.provider, label: MOBILE_MONEY[s.prepay.provider].label, amount: sum(stays, (x) => x.total), reference: s.prepay.reference, status: s.prepay.status, until: s.holdUntil || null, merchant: m.merchant, merchantName: m.name || company.name, ussd: m.ussd } } : {}),
    checkinTime: h.checkin, checkoutTime: h.checkout, policy: h.policy,
    cancelledByGuest: !!s.cancelledByGuest, expired: ['not_paid', 'no_answer'].includes(s.cancelReason), reviewed: all.some((x) => x.reviewId), createdAt: s.createdAt,
  };
}

function publicRoutes(r, rateLimit) {
  const here = (ctx) => {
    const c = ctx.store.getCompany(ctx.params.cid);
    if (!c || !(c.modules || []).includes(id)) throw new HttpError(404, 'not_found', 'Établissement introuvable / Not found');
    return c;
  };
  /** The operators the hotel is paid with. Without one, nothing can be paid in advance, so nothing is booked here. */
  const waysOf = (c) => Object.entries(mobileMoneyOf(c)).filter(([, m]) => m.enabled).map(([k]) => k);
  const open = (ctx, c) => hasFeature(c, 'reservations') && ctx.inApp(c) && waysOf(c).length > 0;

  // The hotel's page: its rooms, and what is left on the dates asked for.
  r.add('GET', `${pub}/:cid/rooms`, (ctx) => {
    const c = here(ctx);
    if (!ctx.approved(c)) throw new HttpError(404, 'not_approved', NOT_APPROVED); // bookings already made still open
    const { store, query } = ctx;
    const dated = query.checkin || query.checkout;
    const { from, to } = dated ? readDates(query, { guest: true }) : {};
    const guests = Math.max(1, Math.round(Number(query.guests)) || 1);
    const quotes = dated ? new Map(offers(store, c, from, to, 1).map((o) => [o.type.id, o])) : new Map();
    const h = hotelOf(c);
    return {
      name: c.name, currency: c.currency, bookings: open(ctx, c), pays: waysOf(c), checkinTime: h.checkin, checkoutTime: h.checkout, stars: h.stars, policy: h.policy,
      // Its restaurant and its bar: venues of their own in the app.
      venues: venuesOf(store, c).filter((x) => ctx.inApp(x)).map((x) => ({ companyId: x.id, name: x.name })),
      amenities: AMENITIES.filter((a) => h.amenities.includes(a.v)).map(({ v, fr, en }) => ({ id: v, fr, en })),
      ...(dated ? { checkin: from, checkout: to, nights: daysBetween(from, to) } : {}),
      types: typesOnApp(store, c.id).map((x) => {
        const q = quotes.get(x.id);
        return {
          id: x.id, name: x.name, description: x.description || '', capacity: x.capacity, beds: x.beds || '', size: x.size || null, breakfast: !!x.breakfast, price: withTax(c, x.price), photos: photosOf(c.id, x),
          ...(q ? { total: q.total, left: Math.min(5, q.left), fits: x.capacity >= guests } : {}),
        };
      }),
    };
  }, { public: true });

  r.add('GET', `${pub}/:cid/image/:kind/:key`, (ctx) => {
    const c = here(ctx);
    let data = null;
    if (ctx.params.kind === 'brand' && ['logo', 'cover'].includes(ctx.params.key)) data = c[ctx.params.key];
    else if (ctx.params.kind === 'room') {
      const [typeId, n = '1'] = ctx.params.key.split('.');
      const type = ctx.store.find(S('roomtypes'), c.id, typeId);
      data = type && ['photo', 'photo2', 'photo3'].map((k) => type[k]?.data).filter(Boolean)[Number(n) - 1];
    }
    const image = decodeImage(data);
    if (!image) throw new HttpError(404, 'not_found', 'Image introuvable / Image not found');
    return new RawReply(image.type, image.buffer, { 'Cache-Control': 'public, max-age=86400' });
  }, { public: true });

  /** Every room of the booking this phone holds the key of. */
  const mine = (ctx, c) => {
    const hash = KEY.test(ctx.params.key) ? sha256(ctx.params.key) : null;
    const all = hash ? staysOf(ctx.store, c.id).filter((x) => x.tokenHash === hash).sort((a, b) => a.number.localeCompare(b.number)) : [];
    if (!all.length) throw new HttpError(404, 'not_found', 'Réservation introuvable / Booking not found');
    return all;
  };
  const saveAll = (store, list) => list.map((s) => store.save(S('orders'), s));
  const lineOf = (all) => `${all[0].customerName} · ${roomsText(all)} · ${short(all[0].checkin)} → ${short(all[0].checkout)}`;
  const tell = (ctx, c, all, title, more = '') => { const line = `${lineOf(all)}${more}`; notify(ctx.store, say(c, 'stays?when=pending', `stay-${all[0].id}`, title, { fr: line, en: line })); };

  // Rooms booked from the app, paid for in full or not booked at all: their nights are held for half an
  // hour, the time to send the money. The key of the phone follows the booking, and never books twice.
  r.add('POST', `${pub}/:cid/book`, (ctx) => {
    const c = here(ctx);
    const { store } = ctx;
    const b = ctx.body || {};
    if (!KEY.test(String(b.clientKey || ''))) throw bad({ clientKey: 'required' }, 'Demande invalide', 'Invalid request');
    const tokenHash = sha256(String(b.clientKey));
    const stays = staysOf(store, c.id);
    const already = stays.filter((x) => x.tokenHash === tokenHash).sort((x, y) => x.number.localeCompare(y.number));
    if (already.length) return new Reply(200, guestView(c, already));
    if (!open(ctx, c)) throw new HttpError(403, 'bookings_closed', 'Cet hôtel ne prend pas de réservation ici / This hotel does not take bookings here');
    if (!rateLimit(`qrbook:${ctx.ip}:${c.id}`)) throw new HttpError(429, 'rate_limited', 'Trop de requêtes / Too many requests');
    const name = text(b.customer?.name, 60);
    const phone = normPhone(b.customer?.phone);
    if (name.length < 2 || !phone) throw bad({ ...(name.length < 2 ? { name: 'required' } : {}), ...(phone ? {} : { phone: 'phone' }) }, 'Indiquez votre nom et votre téléphone', 'Give your name and phone');
    if (!waysOf(c).includes(b.pay)) throw bad({ pay: 'option' }, 'Choisissez comment payer', 'Choose how to pay');
    const { from, to } = readDates(b, { guest: true });
    const guests = readGuests(b);
    const types = readRooms(b, typesOnApp(store, c.id), MAX_ROOMS);
    const beds = sum(types, (x) => x.capacity);
    if (guests.adults + guests.children > beds) throw bad({ adults: 'max' }, `${types.length > 1 ? 'Ces chambres accueillent' : 'Cette chambre accueille'} ${beds} personne${beds > 1 ? 's' : ''} au plus`, `${types.length > 1 ? 'These rooms take' : 'This room takes'} ${beds} at most`);
    if (stays.filter((x) => x.tokenHash && x.status === 'pending' && x.phone === phone && isLead(x)).length >= MAX_WAITING) throw conflict('too_many_bookings', 'Vous avez déjà des réservations à payer ici', 'You already have bookings to pay for here');
    const made = newStays(store, c, {
      types, rooms: takeRooms(store, c.id, types, from, to), from, to, guests, name, phone, notes: text(b.notes, 200), source: 'app', status: 'pending',
      extra: { tokenHash, guestNote: text(b.notes, 200), holdUntil: new Date(Date.now() + HOLD_MS).toISOString() },
    });
    // The price seen on the phone may be an old one: the guest sees the new one before they pay.
    const total = sum(made, (s) => s.total);
    if (b.total !== undefined && Number(b.total) !== total) throw conflict('price_changed', `Le prix a changé : ${money(c, total)}`, `The price has changed: ${money(c, total)}`, { total });
    const prepay = { provider: b.pay, reference: made[0].number.replace(/\D/g, ''), status: 'pending' };
    return new Reply(201, guestView(c, keepStays(store, made.map((s) => ({ ...s, prepay })))));
  }, { public: true });
  r.add('GET', `${pub}/:cid/book/:key`, (ctx) => { const c = here(ctx); return guestView(c, mine(ctx, c)); }, { public: true });
  // Another operator, as long as nothing was sent.
  r.add('POST', `${pub}/:cid/book/:key/pay`, (ctx) => {
    const c = here(ctx);
    const all = mine(ctx, c);
    if (waitingOf(all[0]) !== 'guest') throw conflict('booking_closed', 'Le paiement de cette réservation ne change plus', 'The payment of this booking no longer changes');
    if (!waysOf(c).includes(ctx.body?.pay)) throw bad({ pay: 'option' }, 'Choisissez comment payer', 'Choose how to pay');
    return guestView(c, saveAll(ctx.store, all.map((s) => ({ ...s, prepay: { ...s.prepay, provider: ctx.body.pay } }))));
  }, { public: true });
  // « J'ai payé »: from then on the rooms are kept until the hotel has looked, however long it takes.
  // `sent: false` takes it back.
  r.add('POST', `${pub}/:cid/book/:key/paid`, (ctx) => {
    const c = here(ctx);
    const { store } = ctx;
    const all = mine(ctx, c);
    const s = all[0];
    if (!s.prepay) return guestView(c, all);
    const at = new Date().toISOString();
    if (ctx.body?.sent === false) {
      if (s.status !== 'pending' || s.prepay.status !== 'declared') return guestView(c, all);
      return guestView(c, saveAll(store, all.map((x) => ({ ...x, holdUntil: new Date(Date.now() + HOLD_MS).toISOString(), prepay: { ...x.prepay, status: 'pending' } }))));
    }
    const late = s.status === 'cancelled' && s.cancelReason === 'not_paid' && s.prepay.status !== 'late';
    if (!late && waitingOf(s) !== 'guest') return guestView(c, all);
    const declared = (list, status) => list.map(({ holdUntil, ...x }) => ({ ...x, prepay: { ...x.prepay, status, declaredAt: at } }));
    const paid = ` · ${money(c, sum(all, (x) => x.total))} · réf. ${s.prepay.reference}`;
    let saved;
    try {
      saved = keepStays(store, declared(late ? takeAgain(store, c.id, all) : all, 'declared'), all);
    } catch (err) {
      if (!late || err.code !== 'no_room') throw err;
      // The rooms went to somebody else: the hotel has money to give back, and must know it.
      saved = saveAll(store, declared(all, 'late'));
      tell(ctx, c, saved, { fr: 'Payé trop tard : plus de chambre', en: 'Paid too late: no room left' }, paid);
      return guestView(c, saved);
    }
    tell(ctx, c, saved, { fr: 'Chambre réservée, paiement à vérifier', en: 'Room booked, payment to check' }, paid);
    return guestView(c, saved);
  }, { public: true });
  r.add('POST', `${pub}/:cid/book/:key/cancel`, (ctx) => {
    const c = here(ctx);
    const all = mine(ctx, c);
    const s = all[0];
    if (all.every((x) => x.status === 'cancelled')) return guestView(c, all);
    // Money was sent: how much goes back is between the guest and the hotel.
    if (all.some((x) => x.paidAmount > 0) || (s.status === 'pending' && s.prepay?.status === 'declared')) throw conflict('paid', 'Vous avez payé : appelez l’hôtel pour annuler', 'You have paid: call the hotel to cancel');
    if (!all.every((x) => ['pending', 'confirmed', 'cancelled'].includes(x.status))) throw conflict('booking_closed', 'Cette réservation ne peut plus être annulée', 'This booking can no longer be cancelled');
    const saved = saveAll(ctx.store, all.map(({ holdUntil, ...x }) => (x.status === 'cancelled' ? x : { ...x, status: 'cancelled', cancelledByGuest: true, closedAt: new Date().toISOString() })));
    // A booking the hotel never heard of leaves without a word.
    if (s.confirmedAt || s.prepay?.declaredAt) tell(ctx, c, saved, { fr: 'Réservation annulée par le client', en: 'Booking cancelled by the guest' });
    return guestView(c, saved);
  }, { public: true });
  r.add('POST', `${pub}/:cid/book/:key/review`, (ctx) => {
    const c = here(ctx);
    if (!rateLimit(`qrreview:${ctx.ip}:${c.id}`)) throw new HttpError(429, 'rate_limited', 'Trop de requêtes / Too many requests');
    const all = mine(ctx, c);
    const s = all.find((x) => x.status === 'paid') || all[0];
    if (all.some((x) => x.reviewId)) throw conflict('already_reviewed', 'Vous avez déjà donné votre avis sur ce séjour', 'You already reviewed this stay');
    if (s.status !== 'paid') throw conflict('not_left', 'Vous pourrez donner votre avis après votre séjour', 'You can leave a review after your stay');
    const rating = Number(ctx.body?.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw bad({ rating: 'required' }, 'Choisissez une note de 1 à 5 étoiles', 'Pick 1 to 5 stars');
    const rec = ctx.store.insert(S('reviews'), { companyId: c.id, orderId: s.id, orderNumber: s.number, tableName: s.tableName, rating, comment: text(ctx.body?.comment, 500), name: text(ctx.body?.name ?? s.customerName, 40), hidden: false });
    const saved = ctx.store.save(S('orders'), { ...s, reviewId: rec.id });
    notify(ctx.store, { ...say(c, 'reviews', `review-${rec.id}`, { fr: 'Nouvel avis client', en: 'New guest review' }, { fr: '★'.repeat(rating), en: '★'.repeat(rating) }), type: 'review' });
    return new Reply(201, guestView(c, all.map((x) => (x.id === saved.id ? saved : x))));
  }, { public: true });

  engine.publicRoutes({ add: (method, path, ...rest) => { if (path === `${pub}/:cid/reviews`) r.add(method, path, ...rest); } }, rateLimit);
}

export const hotel = {
  id, name: { fr: 'Hôtel', en: 'Hotel' }, icon: 'bed', color: '#6023C4', collections, routes, publicRoutes, storageKey: S,
  summary: board, live, computeTotals: engine.computeTotals, salesReport: engine.salesReport, cardOf,
  /** The cheapest room of the hotel for these nights and guests, or null: the search of the app. */
  offer(store, company, { checkin, checkout, guests }) {
    const all = offers(store, company, checkin, checkout).filter((o) => o.left > 0);
    const found = all.filter((o) => o.type.capacity >= guests).sort((a, b) => a.total - b.total)[0];
    if (found) return { total: found.total, nights: found.nights, type: found.type.name, left: Math.min(5, found.left), rooms: 1 };
    // Too many for one room: several, the best value for each bed first.
    const rooms = all.sort((a, b) => a.total / a.type.capacity - b.total / b.type.capacity).flatMap((o) => Array(o.left).fill(o));
    let beds = 0;
    const taken = rooms.slice(0, MAX_ROOMS).filter((o) => { const more = beds < guests; if (more) beds += o.type.capacity; return more; });
    return beds < guests ? null : { total: sum(taken, (o) => o.total), nights: taken[0].nights, type: roomsText(taken.map((o) => ({ typeName: o.type.name }))), left: 1, rooms: taken.length };
  },
  readDates,
  // Nothing is cooked or carried here: what follows an order of a restaurant has nothing to do.
  orderChanged() {}, awaitingPayment: () => false, waitingOrders: () => [],
  timezone: (company) => onlineOf(company).timezone,
};
