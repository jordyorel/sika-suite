// A restaurant or a bar of a hotel: a venue of its own (tables, kitchen, till, team), linked to the
// hotel by `hotelId`. A guest of the hotel can have their order put on their room: the restaurant
// closes it as paid by « note de la chambre », and the amount joins the bill of the stay, paid to the
// hotel. The sale belongs to the restaurant; the hotel only collects it, so it is never counted twice.
import { storageKey } from './collections.js';
import { HttpError } from './http.js';
import { newId } from './security.js';

const STAYS = storageKey('hotel', 'orders');
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** The hotel this venue belongs to, or null. Both are always the same owner's. */
export function hotelFor(store, company) {
  const h = company?.hotelId ? store.getCompany(company.hotelId) : null;
  return h && h.groupId && h.groupId === company.groupId && (h.modules || []).includes('hotel') ? h : null;
}
/** The restaurants and bars of a hotel. */
export const venuesOf = (store, hotel) => (hotel.groupId ? store.listCompanies().filter((c) => c.hotelId === hotel.id && c.groupId === hotel.groupId) : []);

/** The guests in the house now: what the restaurant needs to find one, and nothing more. */
export const inHouse = (store, hotelId) => store.list(STAYS, hotelId, (s) => s.status === 'in_house')
  .map((s) => ({ id: s.id, room: s.roomName, name: s.customerName }))
  .sort((a, b) => String(a.room).localeCompare(String(b.room), 'fr', { numeric: true }));

export function guestIn(store, hotelId, stayId) {
  const s = store.find(STAYS, hotelId, String(stayId || ''));
  if (!s || s.status !== 'in_house') throw new HttpError(409, 'guest_left', 'Ce client n’est plus à l’hôtel : choisissez une autre chambre / This guest is no longer in the hotel: pick another room');
  return s;
}

const totalOf = (charges) => round2((charges || []).reduce((t, c) => t + c.amount, 0));
export function chargeRoom(store, hotelId, stayId, charge) {
  const s = guestIn(store, hotelId, stayId);
  const charges = [...(s.charges || []), { id: newId(), ...charge }];
  return store.save(STAYS, { ...s, charges, venueTotal: totalOf(charges) });
}
/** Put on the wrong room: the same line, on the bill of another guest in the house. */
export function moveCharge(store, hotelId, from, chargeId, toId) {
  const line = (from.charges || []).find((c) => c.id === chargeId);
  if (!line) throw new HttpError(404, 'not_found', 'Note introuvable / Bill not found');
  const to = guestIn(store, hotelId, toId);
  if (to.id === from.id) return from;
  store.save(STAYS, { ...to, charges: [...(to.charges || []), line], venueTotal: totalOf([...(to.charges || []), line]) });
  const charges = from.charges.filter((c) => c.id !== chargeId);
  return store.save(STAYS, { ...from, charges, venueTotal: totalOf(charges) });
}
