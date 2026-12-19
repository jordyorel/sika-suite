// Where to deliver: a full-screen map with a pin fixed in the middle; the guest moves the map under
// it (or taps "Ma position", or searches), the address under the pin is named by the server, the
// price follows the distance, and a landmark is added for the rider. Same behaviour as
// public/js/address-sheet.js; the last confirmed addresses are kept on the phone.
import { useEffect, useReducer, useRef, useState } from 'react';
import { fmtMoney, readJson, t, writeJson } from '../lib/core';
import { DEFAULT_CENTER, ROAD_FACTOR, SHOP_SVG, fmtKm, locateMe, markerEl, newMap, quoteDelivery, ring, roadKm, roundPoint, type GlMap } from '../lib/maps';
import type { Point } from '../lib/types';
import { useGuest } from '../guest';
import { Icon, toast, useBackCloses, useLockPage } from '../ui';

export interface Address extends Point { label: string; landmark: string }
interface Place extends Point { title: string; label: string; detail?: string; metres: number; here?: boolean }
interface Suggestion extends Point { title?: string; label?: string; detail?: string; landmark?: string; recent?: boolean }

const RECENT_KEY = 'sika-recent-addresses';
const recents = () => { const l = readJson<Address[]>(RECENT_KEY, []); return (Array.isArray(l) ? l : []).filter((a) => a && Number.isFinite(a.lat) && Number.isFinite(a.lng)); };
function remember(a: Address) {
  const near = (x: Point) => Math.abs(x.lat - a.lat) < 0.0002 && Math.abs(x.lng - a.lng) < 0.0002;
  writeJson(RECENT_KEY, [a, ...recents().filter((x) => !near(x))].slice(0, 5));
}
/** JSON from our server; gives up after `ms` (a slow network must not leave "Finding…" forever). */
async function getJson(url: string, signal: AbortSignal, ms = 8000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  signal.addEventListener('abort', () => ctl.abort());
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } finally { clearTimeout(timer); }
}
const fmtDist = (m: number) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : fmtKm(Math.round(m / 100) / 10));
const same = (a: Point, b: Point, d: number) => Math.abs(a.lat - b.lat) < d && Math.abs(a.lng - b.lng) < d;

export function AddressSheet({ onClose, onConfirm }: { onClose: () => void; onConfirm: (a: Address) => void }) {
  const { cart, info, byDistance, menu } = useGuest();
  const start: Address | null = cart.loc ? { ...cart.loc, label: cart.locLabel || '', landmark: cart.landmark || '' } : null;
  const venue = info.origin || null;
  const tiers = byDistance ? info.tiers || [] : [];
  const prep = info.prepMinutes || 0;
  const name = menu.company.name;
  useLockPage();
  const close = useBackCloses(onClose);

  // What the map and the lookups change lives in one object: their answers arrive at any time.
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const m = useRef({
    center: start ? { lat: start.lat, lng: start.lng } as Point : null as Point | null,
    label: start?.label || '',
    abroad: false, // outside the Republic of the Congo (e.g. Kinshasa, across the river)
    precise: !!start?.label, // the address names a street or a place: the landmark is then optional
    notFound: false, fromGps: false, looking: false, locating: false, lift: false, closed: false,
    places: [] as Place[], // around the pin, nearest first
    known: null as (Point & { label: string }) | null, // given by a suggestion: no need to ask again
    map: null as GlMap | null,
    lookup: null as AbortController | null, nearby: null as AbortController | null, search: null as AbortController | null,
    timer: 0, searchTimer: 0,
  }).current;
  const [landmark, setLandmark] = useState(start?.landmark || '');
  const landmarkNow = useRef(landmark);
  landmarkNow.current = landmark;
  const [invalid, setInvalid] = useState(false);
  const [mapMsg, setMapMsg] = useState('');
  const [query, setQuery] = useState('');
  const queryNow = useRef('');
  const [results, setResults] = useState<{ title: string; items: Suggestion[]; empty?: string } | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const markInput = useRef<HTMLInputElement>(null);

  /** No street named under the pin: the nearest named place, if close, says where it is. */
  const nearest = () => (m.precise || m.looking ? null : m.places.find((x) => x.here) || m.places.find((x) => x.metres <= 150 && x.title) || null);
  const shownLabel = () => {
    const p = nearest();
    if (!p) return m.label;
    return p.here ? p.label : `Près de ${p.title}${m.label ? `, ${m.label}` : p.detail ? `, ${p.detail}` : ''}`;
  };

  async function loadNearby(at: Point) {
    m.nearby?.abort();
    m.nearby = new AbortController();
    let places: Place[] = [];
    try { places = (await getJson(`/api/public/geo/nearby?lat=${at.lat}&lng=${at.lng}`, m.nearby.signal, 6000)).places || []; } catch { /* none shown */ }
    if (at !== m.center || m.closed) return;
    m.places = places;
    draw();
  }
  function nameCenterSoon() {
    clearTimeout(m.timer);
    m.looking = true;
    draw();
    m.timer = window.setTimeout(nameCenter, 400);
  }
  async function nameCenter() {
    const at = m.center;
    if (!at) return;
    // The landmark carried over belongs to the old point: once the pin is elsewhere, it no longer applies.
    if (start?.landmark && landmarkNow.current.trim() === start.landmark.trim() && roadKm(start, at) / ROAD_FACTOR > 0.04) setLandmark('');
    m.lookup?.abort();
    if (m.known && same(m.known, at, 1e-5)) {
      Object.assign(m, { label: m.known.label, abroad: false, notFound: false, precise: true, looking: false });
      draw();
      loadNearby(at);
      return;
    }
    m.lookup = new AbortController();
    loadNearby(at);
    let r: { label?: string; line1?: string; country?: string } = {};
    try { r = await getJson(`/api/public/geo/reverse?lat=${at.lat}&lng=${at.lng}`, m.lookup.signal, 6000); } catch { /* no name here */ }
    if (at !== m.center || m.closed) return;
    Object.assign(m, { label: r.label || '', precise: !!r.line1, notFound: !r.label, abroad: !!r.country && r.country !== 'cg', looking: false });
    draw();
  }
  function goTo(p: Point, zoom: number) {
    if (!m.map) { m.center = roundPoint(p); nameCenterSoon(); return; }
    m.map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(m.map.getZoom(), zoom), duration: 700, essential: true });
  }
  async function locate(asked: boolean) {
    if (m.locating) return;
    m.locating = true;
    draw();
    try {
      const p = await locateMe();
      if (m.closed) return;
      m.fromGps = true;
      goTo(p, 17);
      if (p.accuracy > 150) toast(t('Position approximative : ajustez la carte jusqu’à votre porte.', 'Rough location: adjust the map to your door.'));
    } catch (err) {
      if (m.closed) return;
      if (asked) toast((err as Error).message, 'err');
      // Opening without the phone's position: the pin starts where the map is.
      else if (!m.center && m.map) { m.center = roundPoint(m.map.getCenter()); nameCenterSoon(); }
    } finally { m.locating = false; if (!m.closed) draw(); }
  }

  useEffect(() => {
    m.closed = false;
    const unavailable = () => setMapMsg(t('Carte indisponible : vérifiez votre connexion.', 'Map unavailable: check your connection.'));
    let ro: ResizeObserver | null = null;
    (async () => {
      const made = await newMap(canvas.current!, { center: m.center || venue || DEFAULT_CENTER, zoom: m.center ? 17 : venue ? 14 : 13 });
      const { ml, map } = made;
      if (m.closed) { map.remove(); return; }
      m.map = map;
      if (venue) new ml.Marker({ element: markerEl('shop-pin', SHOP_SVG), anchor: 'center' }).setLngLat([venue.lng, venue.lat]).addTo(map);
      map.on('load', () => {
        if (!venue || !tiers.length) return;
        // The delivery area, faint, so the guest sees how far the venue goes.
        map.addSource('area', { type: 'geojson', data: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring(venue, tiers[tiers.length - 1].km)] } } });
        map.addLayer({ id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': '#6D28D9', 'line-width': 2, 'line-opacity': 0.55, 'line-dasharray': [2, 2] } });
      });
      map.on('error', () => { if (!map.loaded()) unavailable(); });
      map.on('movestart', (e) => { m.lift = true; if (e.originalEvent) { m.fromGps = false; setResults(null); input.current?.blur(); } draw(); });
      map.on('moveend', () => {
        m.lift = false;
        const next = roundPoint(map.getCenter());
        // A resize also ends with "moveend": same point, nothing to look up again.
        if (m.center && same(next, m.center, 1e-6)) { draw(); return; }
        m.center = next;
        nameCenterSoon();
      });
      ro = new ResizeObserver(() => map.resize());
      ro.observe(canvas.current!);
      if (!start) locate(false); else if (!m.label) nameCenterSoon();
    })().catch(unavailable);
    return () => {
      m.closed = true;
      clearTimeout(m.timer);
      clearTimeout(m.searchTimer);
      m.lookup?.abort(); m.nearby?.abort(); m.search?.abort();
      ro?.disconnect();
      m.map?.remove();
      m.map = null;
    };
    // eslint-disable-next-line
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (results) setResults(null); else close(); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // ---- Search ----
  function showRecents() {
    const items = recents().map((a) => ({ ...a, title: a.label, detail: a.landmark || '', recent: true }));
    setResults(items.length ? { title: t('Récentes', 'Recent'), items } : null);
  }
  function type(v: string) {
    setQuery(v);
    queryNow.current = v.trim();
    clearTimeout(m.searchTimer);
    m.search?.abort();
    const q = v.trim();
    if (q.length < 3) { showRecents(); return; }
    m.searchTimer = window.setTimeout(async () => {
      const ctl = new AbortController();
      m.search = ctl;
      setResults({ title: t('Recherche…', 'Searching…'), items: [] });
      const near = venue || m.center || DEFAULT_CENTER;
      try {
        const items: Suggestion[] = (await getJson(`/api/public/geo/search?q=${encodeURIComponent(q)}&lat=${near.lat}&lng=${near.lng}`, ctl.signal)).results || [];
        if (queryNow.current !== q || m.closed) return;
        setResults(items.length ? { title: t('Suggestions', 'Suggestions'), items } : { title: '', items, empty: t('Aucun résultat. Essayez un quartier ou un lieu connu, ou déplacez la carte.', 'No result. Try an area or a well-known place, or move the map.') });
      } catch {
        if (!ctl.signal.aborted && !m.closed) setResults({ title: '', items: [], empty: t('Recherche indisponible pour le moment : déplacez la carte jusqu’à votre adresse.', 'Search unavailable right now: move the map to your address.') });
      }
    }, 450);
  }
  function choose(s: Suggestion) {
    setResults(null);
    input.current?.blur();
    setQuery(s.title || s.label || '');
    if (s.recent && s.landmark && !landmark.trim()) setLandmark(s.landmark);
    m.known = { lat: s.lat, lng: s.lng, label: s.label || s.title || '' };
    m.fromGps = false;
    goTo(s, 17);
  }
  function confirm() {
    if (!m.center) return;
    const mark = landmark.trim();
    if (!m.precise && !nearest() && mark.length < 5) {
      setInvalid(true);
      markInput.current?.focus();
      toast(t('Ajoutez un repère pour le livreur (ex. portail bleu, derrière la pharmacie).', 'Add a landmark for the rider (e.g. blue gate, behind the pharmacy).'), 'err');
      return;
    }
    const chosen = { ...m.center, label: shownLabel(), landmark: mark };
    remember(chosen);
    onConfirm(chosen);
  }

  // ---- What the card says ----
  const near = nearest();
  const [title, sub] = !m.center ? [t('Placez le point sur votre adresse', 'Put the pin on your address'), t('Déplacez la carte, cherchez une adresse ou touchez « Ma position ».', 'Move the map, search an address or tap “My location”.')]
    : m.looking ? [t('Recherche de l’adresse…', 'Finding the address…'), '']
      : m.notFound && !near ? [t('Adresse introuvable ici', 'No address found here'), t('Déplacez l’épingle ou écrivez un repère pour le livreur.', 'Move the pin or write a landmark for the rider.')]
        : [shownLabel() || t('Point choisi sur la carte', 'Point chosen on the map'), m.fromGps ? t('Vous êtes ici ? Sinon, choisissez l’adresse exacte ci-dessous.', 'Are you here? Otherwise pick the exact address below.')
          : m.label ? '' : t('Adresse sans nom ici : le repère aidera le livreur.', 'No name here: the landmark will guide the rider.')];
  const q = quoteDelivery(venue, tiers, m.center);
  const min = q && !q.out ? prep + (q.minutes || 0) : 0;
  const around = m.looking ? [] : m.places.filter((p) => p.label !== m.label && p !== near).slice(0, 6);
  const placeRow = (s: Suggestion, i: number, right = '') => (
    <button key={i} className="addr-row" type="button" onClick={() => choose(s)}>
      <span className="ico"><Icon name={s.recent ? 'clock' : 'pin'} /></span><span className="grow"><b>{s.title}</b>{s.detail ? <small>{s.detail}</small> : null}</span>{right ? <span className="muted">{right}</span> : null}
    </button>);

  return (
    <div className={`address${results ? ' searching' : ''}`} role="dialog" aria-modal="true" aria-label={t('Adresse de livraison', 'Delivery address')}>
      <div className="map">
        <div className="canvas" ref={canvas} />
        <div className={`pin${m.lift ? ' lift' : ''}`} aria-hidden="true">
          {q && !m.lift ? <div className="bub">~{fmtKm(q.km)}{min ? ` · ${t(`arrivée en ~${min} min`, `arrives in ~${min} min`)}` : ''}</div> : null}
          <div className="head" /><div className="stick" /><div className="dot" />
        </div>
        {mapMsg ? <div className="map-msg">{mapMsg}</div> : null}
        <button className="ib f go-back map-back" type="button" aria-label={t('Retour', 'Back')} onClick={close}><Icon name="back" /></button>
        <button className={`ib f map-locate${m.locating ? ' busy' : ''}`} type="button" aria-label={t('Ma position', 'My location')} onClick={() => locate(true)}><Icon name="locate" /></button>
      </div>
      <div className="msheet">
        <div className="grab" />
        <div className="body">
          <label className="search"><Icon name="search" />
            <input ref={input} type="search" autoComplete="off" enterKeyHint="search" value={query} aria-label={t('Rechercher une adresse', 'Search an address')} placeholder={t('Rechercher une rue, un quartier, un lieu…', 'Search a street, an area, a place…')}
              onFocus={() => { if (query.trim().length < 3) showRecents(); }} onChange={(e) => type(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (results?.items[0]) choose(results.items[0]); } }} />
            {query ? <button type="button" aria-label={t('Effacer', 'Clear')} onClick={() => { type(''); input.current?.focus(); }}><Icon name="close" size={16} /></button> : null}
          </label>
          {results ? <div className="card list">{results.title ? <h3>{results.title}</h3> : null}{results.empty ? <p className="muted">{results.empty}</p> : null}{results.items.map((s, i) => placeRow(s, i))}</div> : <>
            {/* Phones give their position only to secure pages (https): say it plainly. */}
            {!window.isSecureContext ? <p className="lockline"><Icon name="locate" size={18} /><span>{t('« Ma position » demande le lien sécurisé (https). Déplacez la carte jusqu’à votre adresse.', '“My location” needs the secure link (https). Move the map to your address.')}</span></p> : null}
            <div className="card">
              <div className="row"><span className="ico v"><Icon name="pin" /></span><div className="grow"><b>{title}</b>{sub ? <small>{sub}</small> : null}</div></div>
              {q?.out ? <div className="notice err"><Icon name="bell" /><div><b>{t(`Trop loin : ~${fmtKm(q.km)}`, `Too far: ~${fmtKm(q.km)}`)}</b> · {t(`${name} livre jusqu’à ${fmtKm(q.maxKm)}.`, `${name} delivers up to ${fmtKm(q.maxKm)}.`)}</div></div>
                : !q && m.abroad && !m.looking ? <div className="notice err"><Icon name="bell" /><div><b>{t('Hors du Congo-Brazzaville', 'Outside Congo-Brazzaville')}</b> · {t(`vérifiez que ${name} livre bien jusque-là.`, `check that ${name} delivers there.`)}</div></div> : null}
              <label className="lab"><span>{t('Repère pour le livreur', 'Landmark for the rider')} {m.precise || near ? t('(facultatif)', '(optional)') : t('(obligatoire ici)', '(needed here)')}</span>
                <input ref={markInput} className={`field${invalid ? ' invalid' : ''}`} maxLength={300} enterKeyHint="done" value={landmark} onChange={(e) => { setLandmark(e.target.value); setInvalid(false); }} placeholder={t('Ex. portail bleu, derrière la pharmacie', 'E.g. blue gate, behind the pharmacy')} /></label>
            </div>
            {around.length ? <div className="card list"><h3>{m.fromGps ? t('Adresses autour de vous', 'Addresses around you') : t('Autour de ce point', 'Around this point')}</h3>{around.map((p, i) => placeRow(p, i, fmtDist(p.metres)))}</div> : null}
          </>}
        </div>
        <div className="bar">
          {q && !q.out ? <div className="bar-l"><small>{t('Livraison', 'Delivery')}</small><b>{q.fee ? fmtMoney(q.fee) : t('Offerte', 'Free')}</b></div> : null}
          <button className={`b3${q && !q.out ? '' : ' w'}`} type="button" disabled={!m.center || m.looking || !!q?.out} onClick={confirm}>{t('Confirmer cette adresse', 'Confirm this address')}</button>
        </div>
      </div>
    </div>
  );
}
