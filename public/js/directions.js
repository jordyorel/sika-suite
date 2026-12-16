// "Itinéraire" links, in one place. Always on the exact point placed on the map (the venue's
// position, or the pin the customer dropped), never on a typed address: in Brazzaville or
// Pointe-Noire most places are not known to Google or Apple, so a text search finds nothing.
// iPhone and iPad open Apple Plans, Android opens Google Maps (app if installed), a computer
// Google Maps on the web. Riders also get the other apps (Google Maps, Waze, Plans).
// Plain functions, no page access: tested in test/directions.test.js.

/** { lat, lng } with sane numbers, or null (0,0 is "never placed"). */
export function pointOf(p) {
  const lat = Number(p?.lat);
  const lng = Number(p?.lng);
  if (p == null || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

/**
 * 'ios', 'android' or 'desktop', from the browser's user agent. iPadOS presents itself as a Mac:
 * a "Macintosh" with a touch screen is an iPad.
 */
export function platformOf(ua = '', maxTouchPoints = 0) {
  const s = String(ua);
  if (/iPhone|iPad|iPod/i.test(s)) return 'ios';
  if (/Macintosh/i.test(s) && maxTouchPoints > 1) return 'ios';
  if (/Android/i.test(s)) return 'android';
  return 'desktop';
}

/** The platform of this browser (desktop outside a browser, e.g. in tests). */
export function currentPlatform() {
  if (typeof navigator === 'undefined') return 'desktop';
  return platformOf(navigator.userAgent, navigator.maxTouchPoints || 0);
}

const coord = (p) => `${p.lat},${p.lng}`;

/** Directions to the point in each app. null without a point. */
export function routeLinks(point) {
  const p = pointOf(point);
  if (!p) return null;
  return {
    apple: `https://maps.apple.com/?daddr=${coord(p)}&dirflg=d`,
    google: `https://www.google.com/maps/dir/?api=1&destination=${coord(p)}&travelmode=driving`,
    waze: `https://waze.com/ul?ll=${coord(p)}&navigate=yes`,
  };
}

export const APP_LABEL = { apple: 'Plans', google: 'Google Maps', waze: 'Waze' };
const PREFERRED = { ios: 'apple', android: 'google', desktop: 'google' };

/**
 * The "Itinéraire" link for this phone: { app, url, others: [{ app, label, url }] },
 * or null when the place has no position on the map (then no link is shown).
 */
export function directionsFor(point, platform = currentPlatform()) {
  const links = routeLinks(point);
  if (!links) return null;
  const app = PREFERRED[platform] || 'google';
  const others = ['google', 'waze', 'apple'].filter((k) => k !== app && (k !== 'apple' || platform === 'ios'))
    .map((k) => ({ app: k, label: APP_LABEL[k], url: links[k] }));
  return { app, label: APP_LABEL[app], url: links[app], others };
}
