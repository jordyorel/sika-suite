// "Itinéraire" links, in one place. Always on the exact point placed on the map (the venue's
// position, or the pin the customer dropped), never on a typed address: in Brazzaville or
// Pointe-Noire most places are not known to Google or Apple, so a text search finds nothing.
// Apple devices (iPhone, iPad, Mac) open Apple Maps, Android and the others Google Maps. Nothing else
// is offered: Waze does not work here. No page access: tested in test/directions.test.js.

/** { lat, lng } with sane numbers, or null (0,0 is "never placed"). */
export function pointOf(p) {
  const lat = Number(p?.lat);
  const lng = Number(p?.lng);
  if (p == null || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

/** Directions to the exact point, or null when the place has no position on the map (then no link is shown). */
export function directionsUrl(point, ua = globalThis.navigator?.userAgent || '') {
  const p = pointOf(point);
  if (!p) return null;
  // iPads present themselves as a Mac.
  return /iPhone|iPad|iPod|Macintosh/.test(ua) ? `https://maps.apple.com/?daddr=${p.lat},${p.lng}&dirflg=d`
    : `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=driving`;
}
