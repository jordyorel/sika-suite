// The Android "back" (edge slide or button; same thing in the Sika Caisse app, whose window goes
// back in the page's history). As in any Android app it first closes what is open on top: a window,
// the side menu. Only then does it return to the previous screen.
//
// Each thing open gets a spare history entry with the same address, numbered in `layers`; going
// back uses it up. Closed another way (✕, tap beside), the spare entry stays: it serves the next
// thing opened, or is stepped over when the user goes back. iPhones have no such button: nothing here.

import { isAndroid } from './platform.js';

const open = []; // close functions, the last one is on top
let level = 0;   // spare entries under our feet: `layers` of the current history entry

/** Something opened over the page: `close` is called on "back". Returns what to call once it is closed. */
export function backLayer(close) {
  if (!isAndroid) return () => {};
  open.push(close);
  if (level < open.length) {
    if (history.state?.layers == null) history.replaceState({ ...history.state, layers: level }, '');
    level += 1;
    history.pushState({ ...history.state, layers: level }, '');
  }
  return () => { const i = open.indexOf(close); if (i >= 0) open.splice(i, 1); };
}

/** On a spare entry, a new screen takes its place instead of piling up on it. */
export const onSpareEntry = () => level > 0;

window.addEventListener('popstate', (e) => {
  const was = level;
  level = e.state?.layers ?? 0;
  // A new address (its entry has no number yet), or a return to a screen from another one.
  if (e.state?.layers == null || was <= level) return;
  if (open.length <= level) { history.back(); return; } // spare entry of something already closed
  while (open.length > level) {
    const close = open.pop();
    close();
  }
});
// Not every browser announces a new address with popstate.
window.addEventListener('hashchange', () => { level = history.state?.layers ?? 0; }, true);
level = history.state?.layers ?? 0; // page reloaded on a spare entry
