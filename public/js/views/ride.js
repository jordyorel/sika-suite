// The guest's delivery on a map: the venue, the guest's place and the rider moving between them.
import { t, fmtTime } from '../core.js';
import { h, icon } from '../ui.js';
import { fmtKm, newMap, roadKm, PIN_SVG, SHOP_SVG } from '../map.js';
import { streetsOf } from '../map-style.js';
import { along, metres, roadNet, wayLength } from '../roads.js';

const STEP_MS = 10_000; // the rider's phone sends its position this often
const VIOLET = '#6023c4'; // Sika's own colour, the same for every venue
const STREET_M = 60; // the rider is drawn on a street when their phone says they are this close to it
const STILL_M = 12; // less than that is the GPS trembling, not the rider moving

/** The motorbike, its rider and the delivery box seen from above, looking north. */
const MOTO_SVG = `<svg viewBox="0 0 48 76" width="42" height="66" aria-hidden="true">
<g stroke="#fff" stroke-width="5" stroke-linejoin="round" stroke-linecap="round" fill="#fff"><rect x="20.5" y="4" width="7" height="17" rx="3.5"/><rect x="20" y="55" width="8" height="18" rx="4"/><path d="M8.5 20.5 24 17l15.5 3.5" fill="none" stroke-width="8"/><path d="M24 25c8 0 13 3.5 13 9s-4 10-13 10-13-4.5-13-10 5-9 13-9z"/><rect x="12" y="43" width="24" height="23" rx="5"/></g>
<rect x="20.5" y="4" width="7" height="17" rx="3.5" fill="#2a2438"/><rect x="20" y="55" width="8" height="18" rx="4" fill="#2a2438"/><rect x="21.5" y="70" width="5" height="2.6" rx="1.3" fill="#ff5a6a"/>
<path d="M19 14.5c0-3 2-5 5-5s5 2 5 5L30.5 30h-13z" fill="#6023c4"/><ellipse cx="24" cy="12.6" rx="3" ry="1.9" fill="#ffe9a8"/>
<path d="M8.5 20.5 24 17l15.5 3.5" fill="none" stroke="#2a2438" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M13.5 34 10.5 22.5M34.5 34l3-11.5" fill="none" stroke="#7a45d8" stroke-width="5.6" stroke-linecap="round"/>
<path d="M24 25c8 0 13 3.5 13 9s-4 10-13 10-13-4.5-13-10 5-9 13-9z" fill="#7a45d8"/>
<rect x="12" y="43" width="24" height="23" rx="5" fill="#6023c4"/><rect x="14.5" y="45.5" width="19" height="18" rx="3" fill="none" stroke="#a98bf0" stroke-width="1.4"/><path d="M24 45.5v18" stroke="#a98bf0" stroke-width="1.4"/>
<circle cx="24" cy="33" r="8.2" fill="#fff" stroke="#2a2438" stroke-opacity=".18"/><path d="M17.6 29.2a7.6 7.6 0 0 1 12.8 0c-4-1.9-8.8-1.9-12.8 0z" fill="#2a2438"/><path d="M24 30v10.5" stroke="#6023c4" stroke-width="2.6" stroke-linecap="round"/>
</svg>`;

/** Without the rider's position: how much of the way time alone makes likely (as src/guest-push.js). */
const likelyPart = (gone, trip) => { const k = trip ? Math.max(0, gone / trip) : 0.5; return k <= 0.8 ? k : 0.95 - 0.15 * Math.exp((0.8 - k) / 0.15); };

/** Where the run is: from the rider's position when it is shared, else from the time they left. */
export function tripNow(d, origin) {
  const gone = d.onTheWayAt ? Math.max(0, (Date.now() - Date.parse(d.onTheWayAt)) / 60e3) : 0;
  const total = origin && d.location ? roadKm(origin, d.location) : d.distanceKm;
  const live = !!(d.riderAt && d.location);
  // The venue gave no travel time: about 4 minutes a kilometre in town.
  const trip = d.minutes || (total ? Math.max(5, Math.round(total * 4)) : 0);
  const leftKm = live ? roadKm(d.riderAt, d.location) : null;
  const part = live && total ? Math.max(0, Math.min(1, 1 - leftKm / total)) : likelyPart(gone, trip);
  // Never earlier than what the distance left allows.
  const mins = live ? Math.max(1, Math.ceil(total && trip ? trip * Math.min(1, leftKm / total) : leftKm * 4)) : trip ? Math.ceil(trip - gone) : null;
  const title = live && leftKm <= 0.2 ? t('Votre livreur est tout près', 'Your rider is very close')
    : mins === null ? t('En route vers vous', 'On the way to you')
      : mins > 0 ? t(`Arrivée dans ~${mins} min`, `Arrives in ~${mins} min`) : t('Arrivée imminente', 'Arriving any moment');
  return { live, leftKm, total, mins, title, part, pct: Math.round(Math.max(0.03, Math.min(0.97, part)) * 1000) / 10 };
}

/** The run on a straight line, with its kilometres: the motorbike moves along by itself while the page is open. */
export function tripLine(d, origin) {
  const now = tripNow(d, origin);
  const { total } = now;
  const step = total ? [0.1, 0.2, 0.5, 1, 2, 5, 10].find((s) => total / s <= 5) || 20 : 0;
  const marks = [];
  for (let k = step; step && k < total - step * 0.4; k += step) marks.push(Math.round(k * 10) / 10);
  const left = h('b', {});
  const line = h('div', { class: 'gx-way-line', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': t('Progression de la livraison', 'Delivery progress') },
    h('i', {}), ...marks.map((k) => h('span', { class: 'gx-way-km', style: { left: `${(k / total) * 100}%` } }, h('small', {}, fmtKm(k)))), h('span', { class: 'gx-way-end' }, icon('home')), h('span', { class: 'gx-way-moto' }, icon('scooter')));
  const move = () => {
    const n = tripNow(d, origin);
    line.style.setProperty('--at', `${n.pct}%`);
    line.setAttribute('aria-valuenow', Math.round(n.pct));
    const km = n.live ? n.leftKm : total ? Math.max(0.1, Math.round(total * (1 - n.part) * 10) / 10) : null;
    left.textContent = km === null ? '' : t(`Encore ~${fmtKm(km)}`, `~${fmtKm(km)} to go`);
  };
  move();
  const timer = setInterval(() => { if (line.isConnected) move(); else clearInterval(timer); }, 2000);
  return h('div', { class: 'gx-way' }, line, h('div', { class: 'gx-way-foot' }, h('span', {}, d.onTheWayAt ? t(`Parti à ${fmtTime(d.onTheWayAt)}`, `Left at ${fmtTime(d.onTheWayAt)}`) : ''), left));
}

const pt = (p) => [p.lng, p.lat];

/** A light curve between two points, dotted: as long as the streets are not known. */
function curve(a, b, n = 32) {
  const mid = { lng: (a.lng + b.lng) / 2 - (b.lat - a.lat) * 0.18, lat: (a.lat + b.lat) / 2 + (b.lng - a.lng) * 0.18 };
  return Array.from({ length: n + 1 }, (_, i) => {
    const k = i / n;
    return [a.lng * (1 - k) ** 2 + 2 * mid.lng * k * (1 - k) + b.lng * k * k, a.lat * (1 - k) ** 2 + 2 * mid.lat * k * (1 - k) + b.lat * k * k];
  });
}

/**
 * The map of one order. `keep` holds it between two redraws of the page; `keep.failed()` is called
 * when the map cannot be shown (no network): the page then does without it.
 */
export function rideMap(keep, o, origin) {
  const d = o.delivery;
  const going = o.status === 'on_the_way';
  keep.now = { d, origin, from: (going && d.riderAt) || origin, to: d.location };
  const bubble = (el, big, small) => el.replaceChildren(h('b', {}, big), ...(small ? [h('span', {}, small)] : []));
  const update = () => {
    if (!keep.map) return;
    const { live, leftKm, mins, part } = tripNow(d, origin);
    // The rider shares no position: the motorbike rides the way at the pace of the time left.
    const guess = going && !d.riderAt && origin && d.location;
    if (keep.shopSays) {
      keep.shopSays.hidden = going;
      bubble(keep.shopSays, o.status === 'ready' ? t('Prête', 'Ready') : o.status === 'preparing' ? t('En préparation', 'Being prepared') : t('Reçue', 'Received'), '');
    }
    if (!guess) { clearInterval(keep.pace); keep.pace = null; keep.guess = null; }
    if (guess) {
      if (!keep.guess) {
        cancelAnimationFrame(keep.frame);
        keep.leg = null;
        keep.guess = { from: keep.at || pt(origin), part: keep.at ? part : 0 };
        if (!keep.rider) seat(keep.guess.from);
      }
      keep.pace ||= setInterval(ride, 200);
      ride();
      bubble(keep.says, mins > 0 ? `~${mins} min` : t('Tout près', 'Very close'), t('estimé', 'estimated'));
    } else if (going && d.riderAt) {
      const rider = d.riderAt;
      if (!keep.rider) { seat(onStreet(rider)); plan(); face(); }
      if (live) bubble(keep.says, leftKm <= 0.2 ? t('Tout près', 'Very close') : `~${mins} min`, leftKm <= 0.2 ? '' : t(`à ${fmtKm(leftKm)}`, `${fmtKm(leftKm)} away`));
      else bubble(keep.says, d.rider || t('Votre livreur', 'Your rider'));
      glide(rider);
    } else { keep.rider?.remove(); Object.assign(keep, { rider: null, moto: null, at: null, leg: null, goal: null }); plan(); }
    way();
    if (!keep.free) fit();
  };
  /** Puts the motorbike on the map. */
  const seat = (at) => {
    keep.says = h('div', { class: 'gx-ride-says' });
    keep.moto = h('div', { class: 'gx-moto-turn' });
    keep.moto.innerHTML = MOTO_SVG;
    Object.assign(keep, { at, goal: null });
    keep.rider = new keep.ml.Marker({ element: h('div', { class: 'gx-ride-mark' }, keep.says, h('div', { class: 'gx-moto' }, keep.moto)) }).setLngLat(at).addTo(keep.map);
  };
  /** Turned at once towards the way to go. */
  const face = () => {
    keep.moto.style.transition = 'none';
    turn(keep.rest ? along(keep.rest, 5).heading : heading(keep.at, pt(keep.now.to || keep.now.from)));
    requestAnimationFrame(() => { if (keep.moto) keep.moto.style.transition = ''; });
  };
  /** Without a position: as far along the way as the time says. */
  const ride = () => {
    const g = keep.guess;
    if (!g || !keep.rider || document.hidden) return;
    const to = pt(keep.now.to);
    if (!g.way || g.net !== keep.net) {
      const found = keep.net?.route(g.from, to);
      Object.assign(g, { net: keep.net, streets: !!found, way: found ? [g.from, ...found, to] : curve({ lng: g.from[0], lat: g.from[1] }, keep.now.to) });
      g.long = wayLength(g.way);
    }
    const { part } = tripNow(keep.now.d, keep.now.origin);
    const { rest, heading: look } = along(g.way, g.long * Math.max(0, (part - g.part) / Math.max(0.01, 1 - g.part)));
    keep.at = rest[0];
    keep.rest = g.streets ? rest : null;
    keep.rider.setLngLat(keep.at);
    turn(look);
    way(g.streets ? null : rest);
  };
  /** The point on the street, when there is one close by. */
  const onStreet = (p) => keep.net?.snap(pt(p), STREET_M) || pt(p);
  /** The streets from where the rider last was (or the venue) to the guest. */
  const plan = () => {
    const from = keep.goal || keep.at || (keep.now.from && pt(keep.now.from));
    const to = keep.now.to && pt(keep.now.to);
    const found = from && to && keep.net?.route(from, to);
    keep.rest = found ? [from, ...found, to] : null;
  };
  /**
   * Once the streets are drawn around both ends: the net they make. Learnt again when the map comes
   * closer, as it then shows the small streets too.
   */
  const learn = () => {
    const { from, to } = keep.now;
    const zoom = Math.floor(keep.map.getZoom());
    if (!from || !to || keep.free || (keep.net && zoom <= keep.netZoom)) return;
    const net = roadNet(streetsOf(keep.map), [pt(from), pt(to)]);
    if (!net?.route(keep.guess?.from || keep.at || pt(from), pt(to))) return;
    const first = !keep.net;
    Object.assign(keep, { net, netZoom: zoom });
    if (keep.guess) { ride(); if (first) fit(); return; }
    if (first && keep.at && !keep.leg) { keep.at = onStreet({ lng: keep.at[0], lat: keep.at[1] }); keep.goal = keep.at; keep.rider?.setLngLat(keep.at); }
    plan();
    if (keep.moto && !keep.leg && keep.rest) turn(along(keep.rest, 5).heading);
    way();
    if (first) fit();
  };
  /** The way left: the end of the piece being ridden, then the streets to the guest. */
  const way = (dotted = null) => {
    const src = keep.map.getSource?.('ride');
    if (!src) return;
    const a = keep.at || (keep.now.from && pt(keep.now.from));
    const b = keep.now.to && pt(keep.now.to);
    const line = !a || !b ? [] : dotted || (keep.rest ? [...(keep.leg ? along(keep.leg, keep.done).rest : []), ...keep.rest] : curve({ lng: a[0], lat: a[1] }, keep.now.to));
    src.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } });
    if (keep.solid !== !!keep.rest) {
      keep.solid = !!keep.rest;
      keep.map.setPaintProperty('ride', 'line-dasharray', keep.solid ? undefined : [0.2, 1.9]);
    }
  };
  const heading = (a, b) => along([a, b], 0).heading;
  /** Turns the motorbike the short way round. */
  const turn = (deg) => {
    if (deg === null || !keep.moto) return;
    const old = keep.deg ?? 0;
    keep.deg = old + ((((deg - old) % 360) + 540) % 360) - 180;
    lay();
  };
  /** The motorbike lies on the map: it turns and tilts with it. */
  const lay = () => { if (keep.moto) keep.moto.style.transform = `rotateX(${Math.round(keep.map.getPitch())}deg) rotate(${Math.round((keep.deg ?? 0) - keep.map.getBearing())}deg)`; };
  /** Along the streets, from one position to the next at the pace they arrive: the rider rides instead of jumping. */
  const glide = (rider) => {
    const to = onStreet(rider);
    if (metres(keep.goal || keep.at, to) < STILL_M) return;
    cancelAnimationFrame(keep.frame);
    const from = keep.at;
    const straight = metres(from, to);
    const streets = keep.net?.route(from, to);
    // A big detour for a small move: the GPS was wrong, or the streets are not all there.
    const leg = streets && wayLength(streets) < straight * 2.5 + 120 ? [from, ...streets, to] : [from, to];
    const long = wayLength(leg);
    Object.assign(keep, { goal: to, leg, done: 0 });
    plan();
    const jump = document.hidden || straight > 1200 || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const start = performance.now();
    let drawn = 0;
    const step = (time) => {
      if (!keep.rider) return;
      const k = jump ? 1 : Math.min(1, Math.max(0, time - start) / STEP_MS);
      keep.done = long * k;
      const { rest, heading: look } = along(leg, keep.done);
      keep.at = rest[0];
      keep.rider.setLngLat(keep.at);
      // A little ahead: the motorbike starts to turn as it reaches the crossing.
      turn(along(leg, Math.min(long, keep.done + 4)).heading ?? look);
      if (k === 1) keep.leg = null;
      if (k === 1 || time - drawn > 80) { drawn = time; way(); }
      if (k < 1) keep.frame = requestAnimationFrame(step);
    };
    if (jump) step(start); else keep.frame = requestAnimationFrame(step);
  };
  const fit = (duration = 900) => {
    // The whole way first, so that its streets are drawn and learnt; then what is left of it.
    const at = keep.guess && (keep.net ? keep.at : keep.guess.from);
    const from = at ? { lng: at[0], lat: at[1] } : keep.now.from;
    const pts = [from, keep.now.to].filter(Boolean);
    if (pts.length < 2) { keep.map.easeTo({ center: [pts[0].lng, pts[0].lat], zoom: 15, bearing: 0, pitch: 0, duration }); return; }
    // Where the rider is drawn now counts too: they are still riding towards the last position.
    const line = [...(keep.rest || curve(...pts)), ...(keep.at ? [keep.at] : []), ...(at ? [at] : [])];
    const lngs = line.map((p) => p[0]);
    const lats = line.map((p) => p[1]);
    keep.map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: { top: 100, bottom: 62, left: 92, right: 92 }, maxZoom: 16, bearing: 0, pitch: 0, duration });
  };
  keep.update = update;

  if (!keep.box) {
    const canvas = h('div', { class: 'gx-ride-canvas' });
    const back = h('button', { class: 'gx-ride-back', type: 'button', hidden: true, 'aria-label': t('Recentrer sur le livreur', 'Centre on the rider'), onclick: () => { keep.free = false; back.hidden = true; keep.fit(); } }, icon('pin'));
    keep.box = h('section', { class: 'gx-ride', 'aria-label': t('Carte de la livraison', 'Delivery map') }, canvas, back);
    keep.stop = () => { cancelAnimationFrame(keep.frame); clearTimeout(keep.wait); clearInterval(keep.pace); keep.pace = null; keep.guess = null; keep.rider = null; keep.moto = null; keep.seen?.disconnect(); keep.map?.remove(); keep.map = null; };
    newMap(canvas, { center: keep.now.from || keep.now.to, zoom: 14, north: false }).then(({ ml, map }) => {
      Object.assign(keep, { ml, map });
      const mark = (svg, p, anchor, says) => {
        const pin = h('div', { class: 'gx-ride-pin', style: { color: VIOLET } });
        pin.innerHTML = svg;
        new ml.Marker({ element: h('div', { class: 'gx-ride-mark' }, says, pin), anchor }).setLngLat([p.lng, p.lat]).addTo(map);
      };
      if (origin) { keep.shopSays = h('div', { class: 'gx-ride-says' }); mark(SHOP_SVG, origin, 'center', keep.shopSays); }
      if (d.location) mark(PIN_SVG, d.location, 'bottom', null);
      // Moved by hand: the map no longer follows, until the button is tapped.
      for (const ev of ['dragstart', 'zoomstart', 'rotatestart', 'pitchstart']) map.on(ev, (e) => { if (e.originalEvent) { keep.free = true; back.hidden = false; } });
      for (const ev of ['rotate', 'pitch']) map.on(ev, () => { if (!keep.moto) return; keep.moto.style.transition = 'none'; keep.lay(); });
      for (const ev of ['rotateend', 'pitchend']) map.on(ev, () => { if (keep.moto) keep.moto.style.transition = ''; });
      map.on('load', () => {
        map.addSource('ride', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        const layout = { 'line-cap': 'round', 'line-join': 'round' };
        const dark = !!keep.box.closest('.qr-dark');
        const names = map.getLayer('street-names') ? 'street-names' : undefined; // the names stay readable above the way
        map.addLayer({ id: 'ride-edge', type: 'line', source: 'ride', layout, paint: { 'line-color': dark ? '#1d1a26' : '#fff', 'line-width': 10, 'line-opacity': 0.9 } }, names);
        map.addLayer({ id: 'ride', type: 'line', source: 'ride', layout, paint: { 'line-color': dark ? '#a98bf0' : VIOLET, 'line-width': 5.5, 'line-dasharray': [0.2, 1.9] } }, names);
        keep.solid = false;
        const later = () => { clearTimeout(keep.wait); keep.wait = setTimeout(() => { if (keep.map?.areTilesLoaded()) keep.learn(); }, 200); };
        map.on('moveend', later);
        map.on('sourcedata', (e) => { if (e.sourceId === 'osm') later(); });
        keep.update();
        later();
      });
      keep.seen = new ResizeObserver(() => map.resize());
      keep.seen.observe(canvas);
      keep.update();
    }).catch(() => { keep.off = true; keep.failed(); });
  }
  Object.assign(keep, { fit, learn, lay });
  update();
  return keep.box;
}
