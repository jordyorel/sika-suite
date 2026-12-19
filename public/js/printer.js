// The till's own printer and cash drawer.
//
// Inside the "Sika Caisse" Android app (reference device: Sunmi with built-in 80 mm printer), the
// app gives the page a `SikaPOS` object: tickets then print at once, without any window, and the
// cash drawer plugged into the Sunmi opens on a cash payment. Anywhere else (computer, phone,
// other tablet) this object is absent and receipt.js falls back on the browser's print window.
//
// Messages to the app are JSON: { id, cmd: 'info' | 'print' | 'drawer', ... }; it answers
// { id, ok, error?, ...data }.

// Recent WebView: `SikaPOS` (postMessage / onmessage). Older WebView of the first Sunmi models:
// `SikaPOSNative.postMessage`, answers through window.__sikaPosReply; both look the same here.
const native = typeof window === 'undefined' ? null : window.SikaPOS || (window.SikaPOSNative ? (() => {
  const shim = { postMessage: (s) => window.SikaPOSNative.postMessage(s), onmessage: null };
  window.__sikaPosReply = (data) => shim.onmessage?.({ data });
  return shim;
})() : null);
const waiting = new Map();
let seq = 0;

if (native) {
  native.onmessage = (event) => {
    let m;
    try { m = JSON.parse(event.data); } catch { return; }
    const p = waiting.get(m.id);
    if (!p) return;
    waiting.delete(m.id);
    clearTimeout(p.timer);
    if (m.ok) p.resolve(m);
    else p.reject(new Error(m.error || 'printer'));
  };
}

function call(cmd, args = {}, timeout = 20000) {
  if (!native) return Promise.reject(new Error('no-device'));
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error('timeout')); }, timeout);
    waiting.set(id, { resolve, reject, timer });
    native.postMessage(JSON.stringify({ id, cmd, ...args }));
  });
}

/** True inside the Sika Caisse app: tickets print directly and the drawer can open. */
export const hasDevice = () => !!native;

let infoCache = null;
/** What the app reports: { app, model, printer: 'ready'|'no-paper'|'error'|'none', paper: '58'|'80', drawer: bool }. */
export async function deviceInfo(fresh = false) {
  if (!native) return null;
  if (infoCache && !fresh) return infoCache;
  try { infoCache = await call('info', {}, 5000); } catch { infoCache = null; }
  return infoCache;
}

// On a computer or a tablet the browser cannot tell whether a receipt printer is plugged in: the
// venue says so once on that device ("My venue"), and it is remembered there only.
const HERE = 'sika_printer';
export const printerDeclared = () => { try { return localStorage.getItem(HERE) === '1'; } catch { return false; } };
export const declarePrinter = (on) => { try { if (on) localStorage.setItem(HERE, '1'); else localStorage.removeItem(HERE); } catch { /* private browsing */ } };

/** Does a receipt printer answer on this very device? Without one, nothing prints by itself. */
export async function hasPrinter() {
  if (!native) return printerDeclared();
  return (await deviceInfo())?.printer !== 'none'; // no answer: let the print say what is wrong
}

/** Prints the lines of ticket-text.js on the built-in printer. */
export const printLines = (lines) => call('print', { lines });

/** Opens the cash drawer plugged into the till (Sunmi RJ12 port). */
export const openDrawer = () => call('drawer', {}, 5000);

/** Changes the address of the Sika server the app opens (asked by the app on first start). */
export const changeServer = () => call('server', {}, 5000).catch(() => {});

// The logo is printed as a small black and white picture, made once per address.
const logos = new Map();
export function logoForPrinter(url, widthPx = 192) {
  if (!url) return Promise.resolve(null);
  if (!logos.has(url)) {
    logos.set(url, new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const ratio = Math.min(1, widthPx / img.naturalWidth);
          const w = Math.max(1, Math.round(img.naturalWidth * ratio));
          const hgt = Math.max(1, Math.round(img.naturalHeight * ratio));
          const c = document.createElement('canvas');
          c.width = w; c.height = hgt;
          const g = c.getContext('2d');
          g.fillStyle = '#fff'; g.fillRect(0, 0, w, hgt);
          g.drawImage(img, 0, 0, w, hgt);
          const px = g.getImageData(0, 0, w, hgt);
          for (let i = 0; i < px.data.length; i += 4) {
            const v = 0.299 * px.data[i] + 0.587 * px.data[i + 1] + 0.114 * px.data[i + 2] < 150 ? 0 : 255;
            px.data[i] = px.data[i + 1] = px.data[i + 2] = v; px.data[i + 3] = 255;
          }
          g.putImageData(px, 0, 0);
          resolve(c.toDataURL('image/png'));
        } catch { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    }));
  }
  return logos.get(url);
}
