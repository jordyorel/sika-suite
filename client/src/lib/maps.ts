// Distance, price and map loading: same rules as public/js/map.js (the server has the final word).
// MapLibre (public/vendor/maplibre) is loaded only when a map is shown.
import { state, t } from './core';
import type { Point, Tier } from './types';

const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
export const DEFAULT_CENTER: Point = { lat: -4.2634, lng: 15.2429 }; // Brazzaville, centre-ville
export const ROAD_FACTOR = 1.3;

/** The part of MapLibre used here. */
export interface GlMap {
  remove(): void; resize(): void; getCanvas(): HTMLCanvasElement; getCenter(): Point; getZoom(): number; loaded(): boolean;
  getBounds(): { contains(p: [number, number]): boolean };
  flyTo(o: object): void; jumpTo(o: object): void; fitBounds(b: [[number, number], [number, number]], o: object): void;
  on(event: string, fn: (e: { originalEvent?: Event }) => void): void;
  addSource(id: string, o: object): void; addLayer(o: object): void;
  touchZoomRotate?: { disableRotation(): void };
}
export interface GlMarker { setLngLat(p: [number, number]): GlMarker; addTo(m: GlMap): GlMarker }
interface MapLibre { Map: new (o: object) => GlMap; Marker: new (o: object) => GlMarker }

let lib: Promise<MapLibre> | null = null;
function loadMaps() {
  if (!lib) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '/vendor/maplibre/maplibre-gl.css';
    document.head.append(css);
    const src = '/vendor/maplibre/maplibre-gl.mjs';
    lib = (import(/* @vite-ignore */ src) as Promise<MapLibre>).catch((err) => { lib = null; throw err; });
  }
  return lib;
}
export async function newMap(container: HTMLElement, { center = DEFAULT_CENTER, zoom = 12 }: { center?: Point; zoom?: number } = {}) {
  const ml = await loadMaps();
  const map = new ml.Map({
    container, style: STYLE, center: [center.lng, center.lat], zoom, interactive: true,
    attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxZoom: 19,
  });
  map.touchZoomRotate?.disableRotation();
  // Small map: the credits stay behind their (i) button.
  map.on('load', () => container.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show'));
  return { ml, map };
}

/** Estimated distance by road between two points, in km with one decimal. */
export function roadKm(a: Point, b: Point) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const x = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.min(1, Math.sqrt(x))) * ROAD_FACTOR * 10) / 10;
}
export type Quote = { km: number; out?: false; fee: number; minutes: number } | { km: number; out: true; maxKm: number };
export function quoteDelivery(origin?: Point | null, tiers?: Tier[], point?: Point | null): Quote | null {
  if (!origin || !point || !tiers?.length) return null;
  const km = roadKm(origin, point);
  const tier = tiers.find((x) => km <= x.km);
  return tier ? { km, fee: tier.fee, minutes: tier.minutes } : { km, out: true, maxKm: tiers[tiers.length - 1].km };
}
export const fmtKm = (km: number) => `${state.lang === 'en' ? String(km) : String(km).replace('.', ',')} km`;
export const roundPoint = (p: Point): Point => ({ lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6 });

/** A circle of `km` (by road) around a point. */
export function ring(c: Point, km: number): [number, number][] {
  const r = km / ROAD_FACTOR / 6371;
  const la0 = (c.lat * Math.PI) / 180;
  const lo0 = (c.lng * Math.PI) / 180;
  return Array.from({ length: 65 }, (_, i) => {
    const b = (i / 64) * 2 * Math.PI;
    const la = Math.asin(Math.sin(la0) * Math.cos(r) + Math.cos(la0) * Math.sin(r) * Math.cos(b));
    const lo = lo0 + Math.atan2(Math.sin(b) * Math.sin(r) * Math.cos(la0), Math.cos(r) - Math.sin(la0) * Math.sin(la));
    return [(lo * 180) / Math.PI, (la * 180) / Math.PI];
  });
}

/** Where the phone is. Rejects with a message the guest can read. */
export function locateMe() {
  return new Promise<Point & { accuracy: number }>((resolve, reject) => {
    if (!window.isSecureContext || !navigator.geolocation) {
      reject(new Error(!window.isSecureContext
        ? t('La localisation demande le lien sécurisé (https://…). Avec ce lien, déplacez la carte jusqu’à votre adresse.', 'Location needs the secure link (https://…). With this link, move the map to your address.')
        : t('Votre navigateur ne peut pas donner votre position : déplacez la carte jusqu’à votre adresse.', 'Your browser cannot share your location: move the map to your address.')));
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

/** "Itinéraire": Apple Plans on iPhone and iPad, Google Maps elsewhere, always on the exact point. */
export function directionsUrl(p?: Point | null) {
  const lat = Number(p?.lat);
  const lng = Number(p?.lng);
  if (p == null || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  return ios ? `https://maps.apple.com/?daddr=${lat},${lng}&dirflg=d` : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
}

export const SHOP_SVG = '<svg viewBox="0 0 36 36" width="34" height="34" aria-hidden="true"><circle cx="18" cy="18" r="16" fill="currentColor" stroke="#fff" stroke-width="2.5"/><path d="M11 15h14l-1.2 9.5h-11.6zM14.5 15v-1.5a3.5 3.5 0 0 1 7 0V15" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
export function markerEl(cls: string, svg = '') {
  const el = document.createElement('div');
  el.className = cls;
  el.innerHTML = svg;
  return el;
}
