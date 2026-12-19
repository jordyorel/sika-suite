// Where to deliver, the way ride and delivery apps do it: a full-screen map with a pin fixed in
// the middle; the guest moves the map under it (or taps "My location", or searches), the address
// under the pin is named by the server, the price follows the distance, and a landmark is added
// for the rider. The last confirmed addresses are kept on the phone.
import { t, fmtMoney } from './core.js';
import { h, icon, toast } from './ui.js';
import { newMap, locateMe, quoteDelivery, fmtKm, roundPoint, DEFAULT_CENTER, PIN_SVG, SHOP_SVG, ROAD_FACTOR, roadKm } from './map.js';

const RECENT_KEY = 'sika-recent-addresses';
const MAX_RECENT = 5;

export function recentAddresses() {
  try { return (JSON.parse(localStorage.getItem(RECENT_KEY)) || []).filter((a) => a && Number.isFinite(a.lat) && Number.isFinite(a.lng)); } catch { return []; }
}
function rememberAddress(a) {
  const near = (x) => Math.abs(x.lat - a.lat) < 0.0002 && Math.abs(x.lng - a.lng) < 0.0002;
  const list = [a, ...recentAddresses().filter((x) => !near(x))].slice(0, MAX_RECENT);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* private mode: nothing kept */ }
}

/** JSON from our server; gives up after `ms` (a slow network must not leave "Finding…" forever). */
async function getJson(url, signal, ms = 8000) {
  // Works on older phones too (no AbortSignal.any / AbortSignal.timeout needed).
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  signal?.addEventListener('abort', () => ctl.abort());
  let res;
  try { res = await fetch(url, { signal: ctl.signal }); } finally { clearTimeout(timer); }
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/**
 * Opens the address sheet.
 *   start        { lat, lng, label, landmark } already chosen, or null
 *   venue        { lat, lng } of the establishment (bias of the search, distance, marker), or null
 *   tiers        distance steps [{ km, fee, minutes }] when the fee follows the distance, else []
 *   prepMinutes  preparation time, added to the travel time
 *   venueName    for the "too far" message
 *   decorate     (el) => void, applies the venue's theme to the sheet
 *   onConfirm    ({ lat, lng, label, landmark }) => void
 */
export function openAddressSheet({ start = null, venue = null, tiers = [], prepMinutes = 0, venueName = '', decorate = () => {}, onConfirm = () => {} } = {}) {
  let center = start ? { lat: start.lat, lng: start.lng } : null;
  let label = start?.label || '';
  let abroad = false; // the pin is outside the Republic of the Congo (e.g. Kinshasa, across the river)
  let precise = !!start?.label; // the address names a street or a place: the landmark is then optional
  let notFound = false; // no answer for this point (no network, nothing named here)
  let fromGps = false; // the pin was put by "My location"
  let places = []; // places around the pin, nearest first
  let nearbyCtl = null;
  let looking = false;
  let lookup = null; // AbortController of the address being looked up
  let searchCtl = null;
  let knownLabel = null; // { lat, lng, label } given by a suggestion: no need to ask again
  let map = null;
  let closed = false;

  // ---- Top: back + search ----
  const input = h('input', { type: 'search', class: 'as-input', placeholder: t('Rechercher une rue, un quartier, un lieu…', 'Search a street, an area, a place…'),
    autocomplete: 'off', enterkeyhint: 'search', 'aria-label': t('Rechercher une adresse', 'Search an address') });
  const clearBtn = h('button', { class: 'as-clear', type: 'button', 'aria-label': t('Effacer', 'Clear'), hidden: true, onclick: () => { input.value = ''; clearBtn.hidden = true; input.focus(); showList(); } }, icon('close'));
  const results = h('div', { class: 'as-results', role: 'listbox', hidden: true });
  const header = h('div', { class: 'as-top' },
    h('button', { class: 'as-back', type: 'button', 'aria-label': t('Retour', 'Back'), onclick: () => close() }, icon('arrowLeft')),
    h('label', { class: 'as-search' }, icon('search'), input, clearBtn));

  // ---- Map with the pin fixed in the middle ----
  const canvas = h('div', { class: 'as-canvas' });
  const pin = h('div', { class: 'as-pin', 'aria-hidden': 'true' });
  pin.innerHTML = PIN_SVG;
  const mapMsg = h('div', { class: 'as-map-msg', hidden: true });
  // Phones give their position only to secure pages (https): say it plainly instead of failing quietly.
  const secureTip = window.isSecureContext ? null : h('div', { class: 'as-tip' }, icon('locate'),
    h('span', {}, t('« Ma position » demande le lien sécurisé (https). Déplacez la carte jusqu’à votre adresse.', '“My location” needs the secure link (https). Move the map to your address.')));
  const locateBtn = h('button', { class: 'as-locate', type: 'button', 'aria-label': t('Ma position', 'My location'), onclick: () => locate(true) }, icon('locate'));
  const mapBox = h('div', { class: 'as-map' }, canvas, h('div', { class: 'as-pin-shadow' }), pin, mapMsg, secureTip, locateBtn);

  // ---- Bottom card ----
  const addrTitle = h('b', { class: 'as-addr' });
  const addrSub = h('small', { class: 'as-addr-sub' });
  const quoteBox = h('div', { class: 'as-quote' });
  const landmark = h('input', { class: 'as-landmark', type: 'text', maxlength: 300, enterkeyhint: 'done', placeholder: t('Ex. portail bleu, derrière la pharmacie', 'E.g. blue gate, behind the pharmacy') });
  const landmarkHint = h('em', { class: 'as-optional' });
  const nearbyBox = h('div', { class: 'as-nearby', hidden: true });
  landmark.value = start?.landmark || '';
  const confirmBtn = h('button', { class: 'as-confirm', type: 'button', onclick: () => confirm() }, t('Confirmer cette adresse', 'Confirm this address'));
  const card = h('div', { class: 'as-card' },
    h('div', { class: 'as-addr-row' }, icon('pin'), h('div', {}, addrTitle, addrSub)),
    quoteBox,
    nearbyBox,
    h('label', { class: 'as-field' }, h('span', {}, t('Repère pour le livreur', 'Landmark for the rider'), ' ', landmarkHint), landmark),
    confirmBtn);

  const sheet = h('div', { class: 'as-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Adresse de livraison', 'Delivery address') }, header, results, mapBox, card);
  decorate(sheet);
  document.body.append(sheet);
  const scrollY = window.scrollY;
  document.body.classList.add('as-open');
  history.pushState({ sheet: 'address' }, '', location.href);
  const onPop = () => close(true);
  window.addEventListener('popstate', onPop);
  const onKey = (e) => { if (e.key === 'Escape') { if (!results.hidden) hideList(); else close(); } };
  document.addEventListener('keydown', onKey);

  function close(fromBack) {
    if (closed) return;
    closed = true;
    lookup?.abort();
    searchCtl?.abort();
    window.removeEventListener('popstate', onPop);
    document.removeEventListener('keydown', onKey);
    document.body.classList.remove('as-open');
    sheet.classList.add('closing');
    setTimeout(() => { map?.remove(); sheet.remove(); }, 180);
    window.scrollTo(0, scrollY);
    if (!fromBack && history.state?.sheet === 'address') history.back();
  }

  // ---- What the card says ----
  /** No street named under the pin: the nearest named place, if close, says where it is ("Près de …"). */
  function nearestPlace() {
    if (precise || looking) return null;
    // The street the pin is on (measured on its real line) comes first; else the nearest named place.
    const p = places.find((x) => x.here) || places.find((x) => x.metres <= 150 && x.title);
    return p || null;
  }
  const shownLabel = () => {
    const p = nearestPlace();
    if (!p) return label;
    if (p.here) return p.label;
    return `Près de ${p.title}${label ? `, ${label}` : p.detail ? `, ${p.detail}` : ''}`;
  };
  function render() {
    if (!center) {
      addrTitle.textContent = t('Placez le point sur votre adresse', 'Put the pin on your address');
      addrSub.textContent = t('Déplacez la carte, cherchez une adresse ou touchez « Ma position ».', 'Move the map, search an address or tap “My location”.');
    } else if (looking) {
      addrTitle.textContent = t('Recherche de l’adresse…', 'Finding the address…');
      addrSub.textContent = '';
    } else if (notFound && !nearestPlace()) {
      addrTitle.textContent = t('Adresse introuvable ici', 'No address found here');
      addrSub.textContent = t('Déplacez l’épingle ou écrivez un repère pour le livreur.', 'Move the pin or write a landmark for the rider.');
    } else {
      addrTitle.textContent = shownLabel() || t('Point choisi sur la carte', 'Point chosen on the map');
      addrSub.textContent = fromGps ? t('Vous êtes ici ? Sinon, choisissez l’adresse exacte ci-dessous.', 'Are you here? Otherwise pick the exact address below.')
        : label ? '' : t('Adresse sans nom ici : le repère aidera le livreur.', 'No name here: the landmark will guide the rider.');
    }
    // The card changes height: fit the map now, so the pin stays on the chosen point.
    queueMicrotask(fitMap);
    landmarkHint.textContent = precise || nearestPlace() ? t('(facultatif)', '(optional)') : t('(obligatoire ici)', '(needed here)');
    renderNearby();
    const q = tiers.length ? quoteDelivery(venue, tiers, center) : null;
    quoteBox.className = `as-quote${q?.out ? ' out' : q ? ' ok' : ''}`;
    if (q?.out) {
      quoteBox.replaceChildren(icon('bell'), h('span', {}, h('b', {}, t(`Trop loin : ~${fmtKm(q.km)}`, `Too far: ~${fmtKm(q.km)}`)), ' · ',
        t(`${venueName} livre jusqu’à ${fmtKm(q.maxKm)}.`, `${venueName} delivers up to ${fmtKm(q.maxKm)}.`)));
    } else if (q) {
      quoteBox.replaceChildren(icon('scooter'), h('span', {}, `~${fmtKm(q.km)} · `, h('b', {}, q.fee ? fmtMoney(q.fee) : t('livraison offerte', 'free delivery')),
        q.minutes || prepMinutes ? ` · ${t(`arrivée en ~${prepMinutes + (q.minutes || 0)} min`, `arrives in ~${prepMinutes + (q.minutes || 0)} min`)}` : ''));
    } else if (abroad && !looking) {
      quoteBox.className = 'as-quote out';
      quoteBox.replaceChildren(icon('bell'), h('span', {}, h('b', {}, t('Hors du Congo-Brazzaville', 'Outside Congo-Brazzaville')), ' · ',
        t(`vérifiez que ${venueName || 'le restaurant'} livre bien jusque-là.`, `check that ${venueName || 'the venue'} delivers there.`)));
    } else quoteBox.replaceChildren();
    confirmBtn.disabled = !center || looking || !!q?.out;
  }

  /** Resizes the map only when its box really changed size (a resize also fires "moveend"). */
  function fitMap() {
    if (!map) return;
    const c = map.getCanvas();
    if (Math.abs(c.clientHeight - canvas.clientHeight) > 1 || Math.abs(c.clientWidth - canvas.clientWidth) > 1) map.resize();
  }

  // ---- Places around the pin: the guest picks the one where they are ----
  const fmtDist = (m) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : fmtKm(Math.round(m / 100) / 10));
  function renderNearby() {
    const list = places.filter((p) => p.label !== label && p !== nearestPlace()).slice(0, 6);
    nearbyBox.hidden = !list.length || looking;
    if (nearbyBox.hidden) return;
    nearbyBox.replaceChildren(
      h('p', { class: 'as-list-title' }, fromGps ? t('Adresses autour de vous', 'Addresses around you') : t('Autour de ce point', 'Around this point')),
      h('div', { class: 'as-nearby-list' }, ...list.map((p) => h('button', { class: 'as-result', type: 'button', onclick: () => choose(p) },
        icon('pin'), h('span', {}, h('b', {}, p.title), p.detail ? h('small', {}, p.detail) : null), h('i', { class: 'as-dist' }, fmtDist(p.metres))))));
  }
  async function loadNearby(at) {
    nearbyCtl?.abort();
    nearbyCtl = new AbortController();
    try {
      const r = await getJson(`/api/public/geo/nearby?lat=${at.lat}&lng=${at.lng}`, nearbyCtl.signal, 6000);
      if (at !== center) return;
      places = r.places || [];
    } catch {
      if (at !== center) return;
      places = [];
    }
    render();
  }

  // ---- The address under the pin ----
  let timer = null;
  function nameCenterSoon() {
    clearTimeout(timer);
    looking = true;
    render();
    timer = setTimeout(nameCenter, 400);
  }
  async function nameCenter() {
    if (!center) return;
    // The landmark carried over belongs to the old point: once the pin is elsewhere, it no longer applies.
    if (start?.landmark && landmark.value.trim() === start.landmark.trim() && roadKm(start, center) / ROAD_FACTOR > 0.04) landmark.value = '';
    if (knownLabel && Math.abs(knownLabel.lat - center.lat) < 1e-5 && Math.abs(knownLabel.lng - center.lng) < 1e-5) {
      label = knownLabel.label;
      abroad = false;
      notFound = false;
      precise = true;
      looking = false;
      render();
      loadNearby(center);
      return;
    }
    lookup?.abort();
    lookup = new AbortController();
    const at = center;
    loadNearby(at);
    try {
      const r = await getJson(`/api/public/geo/reverse?lat=${at.lat}&lng=${at.lng}`, lookup.signal, 6000);
      if (at !== center) return;
      label = r.label || '';
      precise = !!r.line1;
      notFound = !label;
      abroad = !!r.country && r.country !== 'cg';
    } catch (err) {
      if (at !== center) return;
      label = '';
      precise = false;
      notFound = true;
      abroad = false;
    }
    looking = false;
    render();
  }

  // ---- Search ----
  let searchTimer = null;
  function hideList() { results.hidden = true; }
  function showList(items, title) {
    const recents = recentAddresses();
    const list = items ?? (input.value.trim().length < 3 ? recents.map((a) => ({ ...a, title: a.label, detail: a.landmark || '', recent: true })) : null);
    if (!list) return;
    if (!list.length) {
      results.replaceChildren(h('p', { class: 'as-empty' }, items ? t('Aucun résultat. Essayez un quartier ou un lieu connu, ou déplacez la carte.', 'No result. Try an area or a well-known place, or move the map.') : ''));
      results.hidden = !items;
      return;
    }
    results.replaceChildren(
      h('p', { class: 'as-list-title' }, title || (list[0]?.recent ? t('Récentes', 'Recent') : t('Suggestions', 'Suggestions'))),
      ...list.map((s) => h('button', { class: 'as-result', type: 'button', role: 'option', onclick: () => choose(s) },
        icon(s.recent ? 'clock' : 'pin'), h('span', {}, h('b', {}, s.title), s.detail ? h('small', {}, s.detail) : null))));
    results.hidden = false;
  }
  function choose(s) {
    hideList();
    input.blur();
    input.value = s.title || s.label || '';
    clearBtn.hidden = !input.value;
    if (s.recent && s.landmark && !landmark.value.trim()) landmark.value = s.landmark;
    knownLabel = { lat: s.lat, lng: s.lng, label: s.label || s.title };
    fromGps = false;
    goTo({ lat: s.lat, lng: s.lng }, 17);
  }
  input.addEventListener('focus', () => showList());
  input.addEventListener('input', () => {
    clearBtn.hidden = !input.value;
    clearTimeout(searchTimer);
    const q = input.value.trim();
    if (q.length < 3) { searchCtl?.abort(); showList(); return; }
    searchTimer = setTimeout(async () => {
      searchCtl?.abort();
      searchCtl = new AbortController();
      results.replaceChildren(h('p', { class: 'as-list-title' }, t('Recherche…', 'Searching…')));
      results.hidden = false;
      const near = venue || center || DEFAULT_CENTER;
      try {
        const r = await getJson(`/api/public/geo/search?q=${encodeURIComponent(q)}&lat=${near.lat}&lng=${near.lng}`, searchCtl.signal);
        if (input.value.trim() === q) showList(r.results || []);
      } catch (err) {
        if (err.name !== 'AbortError') results.replaceChildren(h('p', { class: 'as-empty' }, t('Recherche indisponible pour le moment : déplacez la carte jusqu’à votre adresse.', 'Search unavailable right now: move the map to your address.')));
      }
    }, 450);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); results.querySelector('.as-result')?.click(); }
  });

  // ---- My location ----
  let locating = false;
  async function locate(asked) {
    if (locating) return;
    locating = true;
    locateBtn.classList.add('busy');
    try {
      const p = await locateMe();
      if (closed) return;
      fromGps = true;
      goTo(p, 17);
      if (p.accuracy > 150) toast(t('Position approximative : ajustez la carte jusqu’à votre porte.', 'Rough location: adjust the map to your door.'));
    } catch (err) {
      if (asked) toast(err.message, 'err');
      // Opening without the phone's position: the pin starts where the map is.
      else if (!center && map) { center = roundPoint(map.getCenter()); nameCenterSoon(); }
    } finally {
      locating = false;
      locateBtn.classList.remove('busy');
    }
  }
  function goTo(p, zoom) {
    if (!map) { center = roundPoint(p); nameCenterSoon(); return; }
    map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), zoom), duration: 700, essential: true });
  }

  function confirm() {
    if (!center || confirmBtn.disabled) return;
    const mark = landmark.value.trim();
    if (!precise && !nearestPlace() && mark.length < 5) {
      landmark.classList.add('invalid');
      landmark.focus();
      toast(t('Ajoutez un repère pour le livreur (ex. portail bleu, derrière la pharmacie).', 'Add a landmark for the rider (e.g. blue gate, behind the pharmacy).'), 'err');
      return;
    }
    const chosen = { lat: center.lat, lng: center.lng, label: shownLabel(), landmark: mark };
    rememberAddress(chosen);
    close();
    onConfirm(chosen);
  }
  landmark.addEventListener('input', () => landmark.classList.remove('invalid'));

  // ---- Start ----
  render();
  (async () => {
    try {
      const startAt = center || venue || DEFAULT_CENTER;
      const made = await newMap(canvas, { center: startAt, zoom: center ? 17 : venue ? 14 : 13 });
      map = made.map;
      if (closed) { map.remove(); return; }
      const ml = made.ml;
      if (venue) {
        const shop = document.createElement('div');
        shop.className = 'sk-pin venue';
        shop.innerHTML = SHOP_SVG;
        new ml.Marker({ element: shop, anchor: 'center' }).setLngLat([venue.lng, venue.lat]).addTo(map);
      }
      map.on('load', () => {
        if (!venue || !tiers.length) return;
        // The delivery area, faint, so the guest sees how far the venue goes.
        const r = tiers[tiers.length - 1].km / ROAD_FACTOR / 6371;
        const la0 = (venue.lat * Math.PI) / 180;
        const lo0 = (venue.lng * Math.PI) / 180;
        const coords = Array.from({ length: 65 }, (_, i) => {
          const b = (i / 64) * 2 * Math.PI;
          const la = Math.asin(Math.sin(la0) * Math.cos(r) + Math.cos(la0) * Math.sin(r) * Math.cos(b));
          const lo = lo0 + Math.atan2(Math.sin(b) * Math.sin(r) * Math.cos(la0), Math.cos(r) - Math.sin(la0) * Math.sin(la));
          return [(lo * 180) / Math.PI, (la * 180) / Math.PI];
        });
        const color = getComputedStyle(sheet).getPropertyValue('--accent').trim() || '#6d28d9';
        map.addSource('area', { type: 'geojson', data: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [coords] } } });
        map.addLayer({ id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': color, 'line-width': 2, 'line-opacity': 0.55, 'line-dasharray': [2, 2] } });
      });
      map.on('error', () => { if (!map.loaded()) { mapMsg.textContent = t('Carte indisponible : vérifiez votre connexion.', 'Map unavailable: check your connection.'); mapMsg.hidden = false; } });
      map.on('movestart', (e) => { pin.classList.add('lift'); if (e.originalEvent) { fromGps = false; hideList(); input.blur(); } });
      map.on('moveend', () => {
        pin.classList.remove('lift');
        const next = roundPoint(map.getCenter());
        // A resize also ends with "moveend": same point, nothing to look up again.
        if (center && Math.abs(next.lat - center.lat) < 1e-6 && Math.abs(next.lng - center.lng) < 1e-6) return;
        center = next;
        nameCenterSoon();
      });
      new ResizeObserver(fitMap).observe(canvas);
      if (start) { center = { lat: start.lat, lng: start.lng }; if (!label) nameCenterSoon(); else render(); } else locate(false);
    } catch {
      mapMsg.textContent = t('Carte indisponible : vérifiez votre connexion.', 'Map unavailable: check your connection.');
      mapMsg.hidden = false;
    }
  })();
}
