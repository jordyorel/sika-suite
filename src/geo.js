// Addresses for home delivery: the name of the place under the guest's pin (reverse geocoding)
// and the search bar of the map (suggestions while typing). The browser never calls a map provider
// itself: it asks this server, which caches answers, spaces its calls and keeps any key secret.
//
// Providers:
//   - default, no key: OpenStreetMap. Nominatim names the place under the pin; Photon (made for
//     search-as-you-type, Nominatim does not allow it) gives the suggestions and the places around
//     the guest. Both are free public services with fair-use rules: one request per second at most
//     to each, a clear User-Agent, answers kept.
//   - GOOGLE_MAPS_API_KEY set: Google Geocoding (place under the pin), Places Autocomplete
//     (suggestions) and Places Nearby (places around), same answers for the app. Nothing else changes.
// No country is excluded: results near the venue come first, and the delivery distance decides
// whether an address can be served.

const UA = 'SikaSuite/1.0 (commande et livraison pour restaurants; +https://sika-suite.app)';
const DAY = 24 * 3600e3;
/** Straight-line distance in metres. */
function metres(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const x = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * 6371e3 * Math.asin(Math.min(1, Math.sqrt(x))));
}

/** "Brazzaville (commune)" → "Brazzaville", "Makélékélé (arrondissement 1)" → "Makélékélé". */
/** Shortest distance in metres from a point to a shape (a street line, an area, a point), GeoJSON. */
export function shapeMetres(p, g) {
  if (!g || !g.coordinates) return null;
  const kx = 111320 * Math.cos((p.lat * Math.PI) / 180);
  const ky = 110540;
  const xy = ([lng, lat]) => [(lng - p.lng) * kx, (lat - p.lat) * ky];
  const seg = (a, b) => {
    const [ax, ay] = xy(a); const [bx, by] = xy(b);
    const dx = bx - ax; const dy = by - ay; const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    return Math.hypot(ax + t * dx, ay + t * dy);
  };
  const line = (pts) => (pts.length < 2 ? Math.hypot(...xy(pts[0])) : Math.min(...pts.slice(1).map((b, i) => seg(pts[i], b))));
  const c = g.coordinates;
  switch (g.type) {
    case 'Point': return Math.hypot(...xy(c));
    case 'LineString': return line(c);
    case 'MultiLineString': case 'Polygon': return Math.min(...c.map(line));
    case 'MultiPolygon': return Math.min(...c.flat().map(line));
    default: return null;
  }
}
/** A street this close to the pin is the street the guest is on. */
export const ON_STREET_M = 25;

const clean = (s) => String(s || '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
const uniqueJoin = (parts) => {
  const seen = new Set();
  return parts.map(clean).filter((p) => p && !seen.has(p.toLowerCase()) && seen.add(p.toLowerCase())).join(', ');
};

/**
 * A readable French address from OpenStreetMap address parts:
 * "Avenue de la Paix, Moungali, Brazzaville", or "Près de Pharmacie Mavré, Poto-Poto, Brazzaville",
 * or just "Moukoundzi-Ngouaka, Makélékélé, Brazzaville" when no street has a name.
 */
export function osmLabel(a = {}, name = '') {
  const road = a.road || a.pedestrian || a.footway || a.path || '';
  const street = road ? [a.house_number, road].filter(Boolean).join(' ') : '';
  const poi = name && clean(name) !== clean(road) ? clean(name) : '';
  const area = a.neighbourhood || a.quarter || a.suburb || a.hamlet || '';
  const district = a.city_district || a.district || '';
  const city = a.city || a.town || a.village || a.municipality || a.county || a.state || '';
  const line1 = street || (poi ? `Près de ${poi}` : '');
  const label = uniqueJoin([line1, area, line1 ? '' : district, city]);
  return { label: label || clean(city) || 'Adresse sans nom', line1: clean(line1), area: clean(area || district), city: clean(city), country: String(a.country_code || '').toLowerCase() };
}

export function createGeo({ env = process.env, fetchImpl = globalThis.fetch, minGapMs = 1100 } = {}) {
  const google = env.GOOGLE_MAPS_API_KEY || '';
  const cache = new Map();
  const remember = (key, value) => {
    if (cache.size > 5000) cache.delete(cache.keys().next().value);
    cache.set(key, { at: Date.now(), value });
    return value;
  };
  const recall = (key) => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < DAY) return hit.value;
    cache.delete(key);
    return undefined;
  };

  // One call at a time to each service, spaced out: the public OpenStreetMap services allow one per second.
  const lanes = new Map();
  const spaced = (host, fn) => {
    const lane = lanes.get(host) || { queue: Promise.resolve(), last: 0 };
    lanes.set(host, lane);
    const run = lane.queue.then(async () => {
      const wait = lane.last + minGapMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lane.last = Date.now();
      return fn();
    });
    lane.queue = run.catch(() => {});
    return run;
  };
  async function getJson(url, { spacedOut = true } = {}) {
    const go = async () => {
      const res = await fetchImpl(url, { headers: { 'User-Agent': UA, Referer: 'https://sika-suite.app/', Accept: 'application/json' }, signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error(`geo_${res.status}`);
      return res.json();
    };
    return spacedOut ? spaced(new URL(url).hostname, go) : go();
  }

  /* ---- OpenStreetMap ---- */
  /** The street nearest the pin (zoom 17 = streets), with its shape to measure how near it really is. */
  const streets = new Map(); // point → pending or done lookup, shared by reverse() and nearby()
  function streetAt(lat, lng) {
    const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    const hit = streets.get(key);
    if (hit && Date.now() - hit.at < DAY) return hit.p;
    const p = getJson(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=17&addressdetails=1&polygon_geojson=1&polygon_threshold=0.00001&accept-language=fr`);
    streets.set(key, { p, at: Date.now() });
    if (streets.size > 2000) streets.delete(streets.keys().next().value);
    p.catch(() => streets.delete(key));
    return p;
  }
  /** The street under the pin, as a nearby place (Photon may miss it when its middle is far away). */
  async function osmStreetPlace(lat, lng) {
    const d = await streetAt(lat, lng).catch(() => null);
    const a = d?.address || {};
    const name = clean(a.road || a.pedestrian || a.footway || '');
    if (!d || d.error || d.category !== 'highway' || !name || !d.geojson) return null;
    const l = osmLabel(a);
    const detail = uniqueJoin([l.area, l.city]);
    return { id: `${String(d.osm_type || 'w')[0].toUpperCase()}${d.osm_id}`, title: name, detail, label: uniqueJoin([name, detail]), lat: round(lat), lng: round(lng), street: true, shape: d.geojson };
  }
  async function osmReverse(lat, lng) {
    const d = await streetAt(lat, lng);
    if (!d || d.error) return { label: '', line1: '', area: '', city: '', country: '' };
    const a = { ...(d.address || {}) };
    const far = shapeMetres({ lat, lng }, d.geojson);
    // A street some way off is not where the guest is: keep only the area (the nearby list names the place).
    if (far != null && far > ON_STREET_M) for (const k of ['road', 'pedestrian', 'footway', 'path', 'house_number']) delete a[k];
    return osmLabel(a, d.category === 'highway' ? '' : d.name);
  }
  async function osmSearch(q, near) {
    const bias = near ? `&lat=${near.lat}&lon=${near.lng}&location_bias_scale=0.4&zoom=12` : '';
    const d = await getJson(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=10&lang=fr${bias}`);
    return photonPlaces(d).slice(0, 6);
  }
  /** Places and streets within a few hundred metres, nearest first. */
  async function osmNearby(lat, lng) {
    const d = await getJson(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&limit=15&radius=0.4&lang=fr`);
    const places = photonPlaces(d);
    // Photon gives a street as one point (its middle): fetch the streets' real lines, so a long street
    // the pin is on ranks first instead of after the shops beside its middle.
    const ways = places.filter((x) => x.street && x.id.startsWith('W')).slice(0, 12);
    if (ways.length) {
      try {
        const shapes = await getJson(`https://nominatim.openstreetmap.org/lookup?osm_ids=${ways.map((x) => x.id).join(',')}&format=jsonv2&polygon_geojson=1&polygon_threshold=0.00001`);
        for (const s of Array.isArray(shapes) ? shapes : []) {
          const way = ways.find((x) => x.id === `W${s.osm_id}`);
          if (way && s.geojson) way.shape = s.geojson;
        }
      } catch { /* without the lines, streets keep their middle point */ }
    }
    return places;
  }
  function photonPlaces(d) {
    return (d?.features || [])
      .map((f) => {
        const p = f.properties || {};
        const [lng, lat] = f.geometry.coordinates;
        const title = clean(p.name || [p.housenumber, p.street].filter(Boolean).join(' ')) || clean(p.district || p.city);
        const detail = uniqueJoin([p.name && p.street ? p.street : '', p.district || p.locality, p.city || p.county || p.state].filter((x) => clean(x) !== title));
        return { id: `${p.osm_type}${p.osm_id}`, title, detail, label: uniqueJoin([title, detail]), lat: round(lat), lng: round(lng), ...(p.osm_key === 'highway' ? { street: true } : {}) };
      })
      .filter((x, i, all) => x.title && all.findIndex((y) => y.label === x.label) === i);
  }

  /* ---- Google (with a key) ---- */
  async function googleReverse(lat, lng) {
    const d = await getJson(`https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&language=fr&region=cg&key=${google}`, { spacedOut: false });
    const r = d?.results?.[0];
    if (!r) return { label: '', line1: '', area: '', city: '', country: '' };
    const part = (type, key = 'long_name') => r.address_components.find((c) => c.types.includes(type))?.[key] || '';
    const street = [part('street_number'), part('route')].filter(Boolean).join(' ');
    const poi = part('point_of_interest') || part('establishment');
    const line1 = street || (poi ? `Près de ${poi}` : '');
    const area = part('neighborhood') || part('sublocality_level_1') || part('sublocality');
    const city = part('locality') || part('administrative_area_level_1');
    return { label: uniqueJoin([line1, area, city]) || r.formatted_address, line1, area, city, country: part('country', 'short_name').toLowerCase() };
  }
  async function googleSearch(q, near) {
    const bias = near ? `&location=${near.lat},${near.lng}&radius=30000` : '';
    const d = await getJson(`https://maps.googleapis.com/maps/api/place/autocomplete/json?input=${encodeURIComponent(q)}&language=fr${bias}&key=${google}`, { spacedOut: false });
    const out = [];
    for (const p of (d?.predictions || []).slice(0, 5)) {
      // Autocomplete gives no coordinates: one details call per suggestion (cached below).
      const det = await getJson(`https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(p.place_id)}&fields=geometry&language=fr&key=${google}`, { spacedOut: false });
      const loc = det?.result?.geometry?.location;
      if (!loc) continue;
      const title = p.structured_formatting?.main_text || p.description;
      const detail = p.structured_formatting?.secondary_text || '';
      out.push({ id: p.place_id, title, detail, label: uniqueJoin([title, detail]), lat: round(loc.lat), lng: round(loc.lng) });
    }
    return out;
  }

  async function googleNearby(lat, lng) {
    const d = await getJson(`https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${lat},${lng}&radius=300&language=fr&key=${google}`, { spacedOut: false });
    return (d?.results || []).filter((r) => !r.types?.includes('locality') && !r.types?.includes('political')).map((r) => ({
      id: r.place_id, title: r.name, detail: r.vicinity || '', label: uniqueJoin([r.name, r.vicinity]),
      lat: round(r.geometry.location.lat), lng: round(r.geometry.location.lng),
    }));
  }

  const round = (n) => Math.round(Number(n) * 1e6) / 1e6;
  return {
    provider: google ? 'google' : 'openstreetmap',
    /** Name of the place at a point: { label, line1, area, city }. */
    async reverse(lat, lng) {
      const key = `r:${google ? 'g' : 'o'}:${lat.toFixed(5)},${lng.toFixed(5)}`;
      const hit = recall(key);
      if (hit) return hit;
      const value = google ? await googleReverse(lat, lng) : await osmReverse(lat, lng);
      return remember(key, value);
    },
    /** Suggestions for what the guest types, nearest to `near` first: [{ id, title, detail, label, lat, lng }]. */
    async search(q, near) {
      const text = q.trim().toLowerCase();
      const key = `s:${google ? 'g' : 'o'}:${text}:${near ? `${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : ''}`;
      const hit = recall(key);
      if (hit) return hit;
      const value = google ? await googleSearch(text, near) : await osmSearch(text, near);
      return remember(key, value);
    },
    /** Places around a point (the guest picks the one where they are): [{ ..., metres }], nearest first, 8 at most. */
    async nearby(lat, lng) {
      const key = `n:${google ? 'g' : 'o'}:${lat.toFixed(4)},${lng.toFixed(4)}`;
      let list = recall(key);
      const [found, under] = await Promise.all([list || (google ? googleNearby(lat, lng) : osmNearby(lat, lng)), google ? null : osmStreetPlace(lat, lng)]);
      if (!list) list = remember(key, found);
      const pin = { lat, lng };
      const ranked = (under ? [under, ...list] : list).map(({ shape, ...x }) => {
        const m = Math.round(shape ? shapeMetres(pin, shape) : metres(pin, x));
        // The guest is on this street: choosing it keeps the pin where it is.
        return x.street && shape && m <= ON_STREET_M ? { ...x, lat, lng, metres: m, here: true } : { ...x, metres: m };
      }).filter((x) => x.metres <= 600)
        .sort((a, b) => (b.here ? 1 : 0) - (a.here ? 1 : 0) || a.metres - b.metres)
        .filter((x, i, all) => all.findIndex((y) => y.title === x.title) === i); // one line per name, the nearest
      return ranked.slice(0, 8);
    },
  };
}
