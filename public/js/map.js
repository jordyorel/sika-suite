// Maps for home delivery. In Brazzaville or Pointe-Noire few streets have numbers, so, like the
// ride and delivery apps, the guest moves the map under a pin (or lets the phone find them), the
// address is named by the server (src/geo.js) and the guest adds a landmark. The venue places
// itself once; the rider opens directions on the pin.
// MapLibre GL (public/vendor/maplibre, BSD-3 licence) draws vector maps from OpenFreeMap (free,
// no key). It is loaded only when a map is shown, so the menu itself costs no extra data.
import { state, t } from './core.js';
import { h, icon } from './ui.js';
import { directionsFor } from './directions.js';

// To change the map look or provider, change STYLE and the Content-Security-Policy
// (src/security.js and netlify.toml: img-src and connect-src).
export const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
export const DEFAULT_CENTER = { lat: -4.2634, lng: 15.2429 }; // Brazzaville, centre-ville
/** Roads wind: distance by road = straight line × this factor. Same value as the server (src/online.js). */
export const ROAD_FACTOR = 1.3;

let lib = null;
/** Loads MapLibre once (module + style sheet from this site). */
export function loadMaps() {
  if (!lib) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '/vendor/maplibre/maplibre-gl.css';
    document.head.append(css);
    lib = import('/vendor/maplibre/maplibre-gl.mjs').catch((err) => { lib = null; throw err; });
  }
  return lib;
}

/** A MapLibre map in `container`, centred on `center`. */
export async function newMap(container, { center = DEFAULT_CENTER, zoom = 12, interactive = true } = {}) {
  const ml = await loadMaps();
  const map = new ml.Map({
    container, style: STYLE, center: [center.lng, center.lat], zoom, interactive,
    attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxZoom: 19,
  });
  map.touchZoomRotate?.disableRotation();
  return { ml, map };
}

/** Estimated distance by road between two points, in km with one decimal. */
export function roadKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.min(1, Math.sqrt(x))) * ROAD_FACTOR * 10) / 10;
}

/** Price of a delivery to a point, as the server will compute it: { km, fee, minutes } or { km, out, maxKm }. */
export function quoteDelivery(origin, tiers, point) {
  if (!origin || !point || !tiers?.length) return null;
  const km = roadKm(origin, point);
  const tier = tiers.find((x) => km <= x.km);
  return tier ? { km, fee: tier.fee, minutes: tier.minutes } : { km, out: true, maxKm: tiers[tiers.length - 1].km };
}

/** "2,4 km" / "2.4 km". */
export const fmtKm = (km) => `${state.lang === 'en' ? String(km) : String(km).replace('.', ',')} km`;
export const roundPoint = (p) => ({ lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6 });

/** Where the phone is. Rejects with a message the guest can read. */
export function locateMe() {
  return new Promise((resolve, reject) => {
    if (!window.isSecureContext || !navigator.geolocation) {
      reject(Object.assign(new Error(!window.isSecureContext
        ? t('La localisation demande le lien sécurisé (https://…). Avec ce lien, déplacez la carte jusqu’à votre adresse.', 'Location needs the secure link (https://…). With this link, move the map to your address.')
        : t('Votre navigateur ne peut pas donner votre position : déplacez la carte jusqu’à votre adresse.', 'Your browser cannot share your location: move the map to your address.')), { insecure: !window.isSecureContext }));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (err) => reject(new Error(err.code === 1
        ? t('Position refusée. Autorisez la localisation pour ce site dans les réglages du navigateur, ou déplacez la carte jusqu’à votre adresse.', 'Location refused. Allow location for this site in the browser settings, or move the map to your address.')
        : t('Position introuvable pour le moment (activez le GPS), ou déplacez la carte jusqu’à votre adresse.', 'Location not found right now (turn on GPS), or move the map to your address.'))),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  });
}

/**
 * "Itinéraire" to an exact point (see directions.js), or null when there is no point.
 *   label    button text (default "Itinéraire")
 *   others   also offer the other apps ("Autre appli": Google Maps, Waze, Plans), for riders
 */
export function routeButton(point, { cls = 'btn btn-sm btn-soft', label = t('Itinéraire', 'Directions'), others = false, showApp = false } = {}) {
  const d = directionsFor(point);
  if (!d) return null;
  const main = h('a', { class: cls, href: d.url, target: '_blank', rel: 'noopener', 'data-app': d.app }, icon('route'), showApp ? `${label} · ${d.label}` : label);
  if (!others) return main;
  return h('span', { class: 'route-btns' }, main,
    h('details', { class: 'route-more' },
      h('summary', {}, t('Autre appli', 'Other app')),
      h('div', { class: 'route-more-list' }, ...d.others.map((o) => h('a', { href: o.url, target: '_blank', rel: 'noopener', 'data-app': o.app }, icon('route'), o.label)))));
}

/** The pin and the shop drawn on maps (plain SVG, coloured by the page's accent). */
export const PIN_SVG = '<svg viewBox="0 0 40 52" width="40" height="52" aria-hidden="true"><path d="M20 50s17-16 17-30.5A17 17 0 0 0 3 19.5C3 34 20 50 20 50z" fill="currentColor" stroke="#fff" stroke-width="3"/><circle cx="20" cy="19.5" r="6.5" fill="#fff"/></svg>';
export const SHOP_SVG = '<svg viewBox="0 0 36 36" width="34" height="34" aria-hidden="true"><circle cx="18" cy="18" r="16" fill="currentColor" stroke="#fff" stroke-width="2.5"/><path d="M11 15h14l-1.2 9.5h-11.6zM14.5 15v-1.5a3.5 3.5 0 0 1 7 0V15" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
const markerEl = (svg, cls) => {
  const el = document.createElement('div');
  el.className = `sk-pin ${cls}`;
  el.innerHTML = svg;
  return el;
};

/** A circle of `km` (by road) around a point, as a GeoJSON polygon. */
function ring(center, km) {
  const r = km / ROAD_FACTOR / 6371;
  const lat = (center.lat * Math.PI) / 180;
  const lng = (center.lng * Math.PI) / 180;
  const pts = [];
  for (let i = 0; i <= 64; i++) {
    const b = (i / 64) * 2 * Math.PI;
    const la = Math.asin(Math.sin(lat) * Math.cos(r) + Math.cos(lat) * Math.sin(r) * Math.cos(b));
    const lo = lng + Math.atan2(Math.sin(b) * Math.sin(r) * Math.cos(lat), Math.cos(r) - Math.sin(lat) * Math.sin(la));
    pts.push([(lo * 180) / Math.PI, (la * 180) / Math.PI]);
  }
  return pts;
}
const accentOf = (el) => getComputedStyle(el).getPropertyValue('--map-accent').trim() || getComputedStyle(el).getPropertyValue('--accent').trim() || '#6d28d9';

/**
 * A map to show or choose one point (venue settings).
 *   point        the chosen point, or null
 *   editable     a tap on the map, or dragging the pin, moves the point (onPick is called)
 *   kind         'home' (delivery point) or 'venue' (the establishment)
 *   venue        the establishment, shown as a second marker
 *   rings        distance steps drawn around `venue`: [{ km }]
 *   hint         text shown on the map while no point is chosen
 * Returns { el, setPoint(p), setRings(venue, rings), focus() }. The same element can be taken out
 * of the page and put back (screens redraw): the map is kept and simply resized.
 */
export function pointMap({ point = null, editable = true, kind = 'home', venue = null, rings = [], hint = '', onPick = () => {} } = {}) {
  const canvas = h('div', { class: 'sk-map-canvas' });
  const msg = h('div', { class: 'sk-map-msg' }, t('Chargement de la carte…', 'Loading the map…'));
  const tip = h('div', { class: 'sk-map-tip' }, icon('pin'), h('span', {}, hint));
  const el = h('div', { class: `sk-map${editable ? ' editable' : ''}` }, canvas, msg, hint && !point ? tip : null);
  let ml = null;
  let map = null;
  let ready = false;
  let marker = null;
  let venueMarker = null;
  let current = point;
  let currentVenue = venue;
  let currentRings = rings;

  function pick(p) {
    current = roundPoint(p);
    drawPoint();
    tip.remove();
    if (map.getZoom() < 15) map.flyTo({ center: [current.lng, current.lat], zoom: 16, duration: 600 });
    onPick(current);
  }
  function drawPoint() {
    if (!map) return;
    if (!current) { marker?.remove(); marker = null; return; }
    if (!marker) {
      marker = new ml.Marker({ element: markerEl(kind === 'venue' ? SHOP_SVG : PIN_SVG, kind), draggable: editable, anchor: kind === 'venue' ? 'center' : 'bottom' })
        .setLngLat([current.lng, current.lat]).addTo(map);
      if (editable) marker.on('dragend', () => pick(marker.getLngLat()));
    } else marker.setLngLat([current.lng, current.lat]);
  }
  function drawVenue() {
    if (!ready) return;
    venueMarker?.remove();
    venueMarker = null;
    if (currentVenue && kind !== 'venue') venueMarker = new ml.Marker({ element: markerEl(SHOP_SVG, 'venue'), anchor: 'center' }).setLngLat([currentVenue.lng, currentVenue.lat]).addTo(map);
    const features = currentVenue ? currentRings.map((r, i) => ({ type: 'Feature', properties: { last: i === currentRings.length - 1 }, geometry: { type: 'Polygon', coordinates: [ring(currentVenue, r.km)] } })) : [];
    map.getSource('rings').setData({ type: 'FeatureCollection', features });
  }
  /** Shows the point, the venue and the whole delivery area. */
  function focus() {
    if (!map) return;
    const outer = currentVenue && currentRings.length && (kind === 'venue' || !current) ? ring(currentVenue, currentRings[currentRings.length - 1].km) : null;
    const pts = outer || [current, currentVenue].filter(Boolean).map((p) => [p.lng, p.lat]);
    if (pts.length > 1) {
      const lngs = pts.map((p) => p[0]);
      const lats = pts.map((p) => p[1]);
      map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 24, maxZoom: 16, duration: 0 });
    } else if (pts.length === 1) map.jumpTo({ center: pts[0], zoom: 16 });
    else map.jumpTo({ center: [DEFAULT_CENTER.lng, DEFAULT_CENTER.lat], zoom: 12 });
  }

  async function init() {
    ({ ml, map } = await newMap(canvas, { center: current || currentVenue || DEFAULT_CENTER }));
    map.addControl(new ml.NavigationControl({ showCompass: false }), 'top-left');
    map.on('error', () => { if (!ready) { msg.textContent = t('Carte indisponible : vérifiez votre connexion.', 'Map unavailable: check your connection.'); msg.hidden = false; } });
    map.on('load', () => {
      ready = true;
      msg.hidden = true;
      // Small map: the map credits stay behind their (i) button.
      el.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show');
      const color = accentOf(el);
      map.addSource('rings', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'rings-fill', type: 'fill', source: 'rings', paint: { 'fill-color': color, 'fill-opacity': ['case', ['get', 'last'], 0.08, 0.05] } });
      map.addLayer({ id: 'rings-line', type: 'line', source: 'rings', paint: { 'line-color': color, 'line-width': ['case', ['get', 'last'], 2, 1.2], 'line-dasharray': ['case', ['get', 'last'], ['literal', [1, 0]], ['literal', [2, 2]]] } });
      drawVenue();
      focus();
    });
    if (editable) map.on('click', (e) => pick(e.lngLat));
    drawPoint();
  }

  // MapLibre needs the map in the page with a size: start (and resize) when it gets one.
  let starting = false;
  new ResizeObserver(() => {
    if (!canvas.offsetWidth) return;
    if (map) { map.resize(); return; }
    if (starting) return;
    starting = true;
    init().catch(() => { starting = false; msg.textContent = t('Carte indisponible : vérifiez votre connexion.', 'Map unavailable: check your connection.'); msg.hidden = false; });
  }).observe(canvas);

  return {
    el,
    get point() { return current; },
    setPoint(p, { fly = true } = {}) {
      current = p ? { lat: p.lat, lng: p.lng } : null;
      if (current) tip.remove();
      drawPoint();
      if (fly && map && current) map.flyTo({ center: [current.lng, current.lat], zoom: Math.max(map.getZoom(), 16), duration: 600 });
    },
    setRings(v, r) { currentVenue = v; currentRings = r || []; drawVenue(); },
    focus,
  };
}

/**
 * Where the venue is: a map to tap (or drag the pin), a search by name of place or area, and
 * "Ma position" when the manager is on site. Used by "Mon établissement" and "Commande en ligne".
 * Returns { el, map } (map: the pointMap, for rings). onPick(point) on every change.
 */
export function venuePicker({ point = null, editable = true, rings = [], onPick = () => {} } = {}) {
  const map = pointMap({
    point, kind: 'venue', editable, venue: point, rings,
    hint: t('Touchez la carte à l’endroit de votre établissement', 'Tap the map where your venue is'),
    onPick: (p) => { map.setRings(p, currentRings); onPick(p); },
  });
  let currentRings = rings;
  const setRings = map.setRings;
  map.setRings = (v, r) => { currentRings = r || []; setRings(v, currentRings); };
  const place = (p, zoom = true) => {
    const at = roundPoint(p);
    map.setPoint(at);
    map.setRings(at, currentRings);
    if (zoom) map.focus();
    onPick(at);
  };

  const locateBtn = h('button', { class: 'btn btn-sm', type: 'button', disabled: !editable, onclick: async () => {
    locateBtn.disabled = true;
    try {
      place(await locateMe());
      note.textContent = t('Position trouvée : ajustez le point si besoin, puis enregistrez.', 'Location found: adjust the pin if needed, then save.');
    } catch (err) { note.textContent = err.message; } finally { locateBtn.disabled = !editable; }
  } }, icon('locate'), t('Ma position (sur place)', 'My location (on site)'));

  const input = h('input', { type: 'search', placeholder: t('Chercher un lieu, un quartier…', 'Search a place, an area…'), 'aria-label': t('Chercher un lieu', 'Search a place'), disabled: !editable });
  const results = h('div', { class: 'venue-results', hidden: true });
  let ctl = null;
  const search = async () => {
    const q = input.value.trim();
    if (q.length < 3) return;
    ctl?.abort();
    ctl = new AbortController();
    results.hidden = false;
    results.replaceChildren(h('p', { class: 'muted small' }, t('Recherche…', 'Searching…')));
    const near = map.point || DEFAULT_CENTER;
    try {
      const res = await fetch(`/api/public/geo/search?q=${encodeURIComponent(q)}&lat=${near.lat}&lng=${near.lng}`, { signal: ctl.signal });
      const list = res.ok ? (await res.json()).results || [] : [];
      results.replaceChildren(...(list.length ? list.slice(0, 6).map((s) => h('button', { class: 'venue-result', type: 'button', onclick: () => {
        results.hidden = true;
        place({ lat: s.lat, lng: s.lng });
        note.textContent = t('Lieu trouvé : déplacez le point jusqu’à votre porte, puis enregistrez.', 'Place found: drag the pin to your door, then save.');
      } }, icon('pin'), h('span', {}, h('b', {}, s.title || s.label), s.detail ? h('small', { class: 'muted' }, ` · ${s.detail}`) : null)))
        : [h('p', { class: 'muted small' }, t('Rien trouvé : touchez la carte à l’endroit de votre établissement.', 'Nothing found: tap the map where your venue is.'))]));
    } catch (err) {
      if (err.name !== 'AbortError') results.replaceChildren(h('p', { class: 'muted small' }, t('Recherche indisponible : touchez la carte à l’endroit de votre établissement.', 'Search unavailable: tap the map where your venue is.')));
    }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } });
  const searchBtn = h('button', { class: 'btn btn-sm btn-ghost', type: 'button', disabled: !editable, onclick: search }, icon('search'), t('Chercher', 'Search'));
  const note = h('span', { class: 'muted' }, t('Ou touchez la carte, puis déplacez le point pour le placer exactement.', 'Or tap the map, then drag the pin to place it exactly.'));

  const el = h('div', { class: 'venue-picker' },
    editable ? h('div', { class: 'venue-search' }, input, searchBtn) : null,
    results,
    map.el,
    editable ? h('div', { class: 'sk-map-actions' }, locateBtn, note) : null);
  return { el, map };
}
