// Paper tickets of the bar and the kitchen. Each station prints its own: the shared screen of the
// bar the drinks, the one of the kitchen the dishes, whoever ordered them (waiter or guest's QR).
// The server hands each ticket to one device only (POST …/tickets), so nothing comes out twice.
import { post, state } from './core.js';
import { hasDevice, hasPrinter } from './printer.js';
import { printKitchen } from './receipt.js';
import { isIOS } from './platform.js';

/** An iPhone or iPad only prints when someone asks for it: nothing comes out by itself there. */
export const printsAlone = async () => (hasDevice() || !isIOS) && hasPrinter();

const done = new Set(); // came out of this printer, in case the server did not hear about it
const keyOf = (tk) => tk.items.join();

/** Prints the tickets one after the other and says which came out. Stops at the first trouble. */
async function printAll(modId, tickets) {
  for (const tk of tickets) {
    if (!done.has(keyOf(tk)) && !await printKitchen(tk, state.meta.company, { force: true })) return; // offered again a little later
    done.add(keyOf(tk));
    await markPrinted(modId, tk.orderId, tk.items);
  }
}
export const markPrinted = (modId, orderId, items) => post(`/api/m/${modId}/tickets/printed`, { orderId, items }).catch(() => {});

/** An order just sent from here: its tickets, for the stations that have no printing screen. */
export async function printSent(modId, orderId) {
  if (!await printsAlone()) return;
  try { await printAll(modId, await post(`/api/m/${modId}/tickets?lang=${state.lang}`, { orderId })); } catch { /* the station has it on its screen */ }
}

let at = null; // { modId, station } printed on this device
let busy = false;
/** Called on every screen: which station this device prints for, if any. */
export function watchTickets(meta, page) {
  const station = meta.screen ? { bar: 'bar', kitchen: 'kitchen' }[meta.screen.mode] : { bar: 'bar', kitchen: 'kitchen' }[page];
  const first = at === null;
  at = station ? { modId: meta.modules[0].id, station } : {};
  if (first) setInterval(round, 4000);
}
async function round() {
  if (busy || !at.station || !state.token || !state.meta) return;
  busy = true;
  try {
    if (await printsAlone()) await printAll(at.modId, await post(`/api/m/${at.modId}/tickets?lang=${state.lang}`, { station: at.station }));
  } catch { /* no network: next round */ } finally { busy = false; }
}
