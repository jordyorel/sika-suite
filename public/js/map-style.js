// The look of our maps: Sika's lilac paper, white streets, soft green and blue, labels in Inter.
// Only the drawing is ours; the data stays OpenStreetMap, served by OpenFreeMap (OpenMapTiles
// layers: water, landuse, transportation, building, place, poi…). Without a "glyphs" address
// MapLibre draws the letters itself with the page's own font, so nothing else is downloaded.
const LIGHT = {
  land: '#f4f2f9', town: '#efecf6', green: '#dcedde', field: '#e6f1e2', sand: '#f5eddc', care: '#f8e9ee', school: '#efe8fb', water: '#c9dcf6',
  building: '#e7e2f1', buildingEdge: '#dbd4ea', edge: '#dfd9eb', road: '#ffffff', main: '#ffffff', big: '#e4d9fb', bigEdge: '#c9b8f0', path: '#d3cbe4', rail: '#cfc8de', border: '#b3a7d1',
  text: '#5b5470', strong: '#2c2542', place: '#6b5a9c', green2: '#4d7f5a', water2: '#5479ad', dot: '#8f6fd8', halo: '#fbfaff',
};
const DARK = {
  land: '#25222f', town: '#292634', green: '#26352f', field: '#29352d', sand: '#37322b', care: '#38293a', school: '#302a42', water: '#1d2c45',
  building: '#322e40', buildingEdge: '#3b364b', edge: '#1f1c28', road: '#3d384c', main: '#48425a', big: '#5a4a86', bigEdge: '#2a2440', path: '#47415a', rail: '#4a455a', border: '#6d6294',
  text: '#aaa3bf', strong: '#e9e5f5', place: '#b9a6ec', green2: '#86b796', water2: '#86a8d8', dot: '#a98bf0', halo: '#211e2b',
};
// The first name gives the weight, the second the font (public/fonts/fonts.css).
const REGULAR = ['Inter Medium', 'Inter'];
const BOLD = ['Inter Semibold', 'Inter'];

const is = (...classes) => ['match', ['get', 'class'], classes, true, false];
const line = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
/** A width that doubles with each zoom step, as the streets do. */
const grow = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
const round = { 'line-cap': 'round', 'line-join': 'round' };
/** Places worth finding: in a town where few streets have numbers, people say "behind the pharmacy". */
const LANDMARKS = ['hospital', 'pharmacy', 'school', 'college', 'place_of_worship', 'fuel', 'bank', 'police', 'post', 'town_hall', 'stadium', 'lodging', 'grocery', 'shop', 'restaurant', 'bar', 'cafe', 'fast_food', 'museum', 'attraction', 'cinema', 'theatre', 'bus', 'rail', 'park', 'cemetery', 'harbor', 'embassy', 'library'];

/** The MapLibre style. `lang`: 'fr' or 'en'. */
export function mapStyle({ dark = false, lang = 'fr' } = {}) {
  const c = dark ? DARK : LIGHT;
  const name = ['coalesce', ['get', `name:${lang}`], ['get', 'name:latin'], ['get', 'name']];
  const layer = (id, type, source, rest) => ({ id, type, source: 'osm', 'source-layer': source, ...rest });
  const area = (id, source, filter, color, more = {}) => layer(id, 'fill', source, { filter, paint: { 'fill-color': color, ...more } });
  const label = (id, source, { filter, minzoom, maxzoom, layout, color, halo = 1.6 }) => layer(id, 'symbol', source, {
    ...(filter ? { filter } : {}), ...(minzoom ? { minzoom } : {}), ...(maxzoom ? { maxzoom } : {}),
    layout: { 'text-field': name, 'text-font': REGULAR, 'text-size': 12, 'text-max-width': 8, 'text-padding': 6, ...layout },
    paint: { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': halo },
  });
  /** One kind of street: its edge below every street, its surface above. */
  const street = (id, classes, minzoom, width, color, edge) => {
    const filter = ['all', line, is(...classes)];
    return {
      edge: layer(`${id}-edge`, 'line', 'transportation', { filter, minzoom, layout: round, paint: { 'line-color': edge, 'line-width': grow(...width.map((v, i) => (i % 2 ? v + (v > 3 ? 2 : 1) : v))) } }),
      top: layer(id, 'line', 'transportation', { filter, minzoom, layout: round, paint: { 'line-color': color, 'line-width': grow(...width) } }),
    };
  };
  const streets = [
    street('service', ['service', 'track'], 14, [14, 0.8, 16, 3, 19, 12], c.road, c.edge),
    street('minor', ['minor'], 12, [12, 0.7, 14, 2.4, 16, 7, 19, 26], c.road, c.edge),
    street('middle', ['secondary', 'tertiary'], 9, [9, 0.7, 12, 2, 14, 5, 16, 11, 19, 34], c.main, c.edge),
    street('main', ['primary', 'trunk'], 6, [6, 0.7, 10, 1.8, 12, 3.2, 14, 6.5, 16, 13, 19, 38], c.big, c.bigEdge),
    street('motorway', ['motorway'], 5, [5, 0.8, 10, 2.4, 12, 4, 14, 7.5, 16, 14, 19, 40], c.big, c.bigEdge),
  ];
  return {
    version: 8,
    name: dark ? 'Sika nuit' : 'Sika',
    sources: { osm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      area('town', 'landuse', is('residential', 'commercial', 'retail', 'industrial'), c.town),
      area('wood', 'landcover', is('wood', 'grass'), c.field),
      area('sand', 'landcover', is('sand'), c.sand),
      layer('park', 'fill', 'park', { paint: { 'fill-color': c.green } }),
      area('pitch', 'landuse', is('pitch', 'track', 'cemetery', 'stadium'), c.green),
      area('care', 'landuse', is('hospital'), c.care),
      area('school', 'landuse', is('school', 'university', 'college'), c.school),
      layer('river-line', 'line', 'waterway', { layout: round, paint: { 'line-color': c.water, 'line-width': grow(8, 0.8, 14, 2.5, 19, 14) } }),
      layer('water', 'fill', 'water', { paint: { 'fill-color': c.water } }),
      layer('runway', 'line', 'aeroway', { minzoom: 11, filter: line, layout: round, paint: { 'line-color': c.big, 'line-width': grow(11, 2, 14, 12, 17, 50) } }),
      layer('building', 'fill', 'building', { minzoom: 14, paint: { 'fill-color': c.building, 'fill-outline-color': c.buildingEdge, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15.2, 1] } }),
      layer('path', 'line', 'transportation', { minzoom: 14.5, filter: ['all', line, is('path', 'pedestrian')], layout: round, paint: { 'line-color': c.path, 'line-width': grow(14, 0.8, 19, 4), 'line-dasharray': [1, 2] } }),
      layer('rail', 'line', 'transportation', { minzoom: 10, filter: ['all', line, is('rail', 'transit')], paint: { 'line-color': c.rail, 'line-width': grow(10, 0.7, 16, 2.5), 'line-dasharray': [4, 2] } }),
      ...streets.map((s) => s.edge),
      ...streets.map((s) => s.top),
      layer('border', 'line', 'boundary', { filter: ['all', ['<=', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]], layout: round, paint: { 'line-color': c.border, 'line-width': 1.2, 'line-dasharray': [3, 2.5] } }),
      layer('landmark-dot', 'circle', 'poi', { minzoom: 15, filter: ['all', is(...LANDMARKS), ['has', 'name'], ['any', ['<', ['get', 'rank'], 12], ['>=', ['zoom'], 16.5]]], paint: { 'circle-radius': 3.6, 'circle-color': ['match', ['get', 'class'], ['hospital', 'pharmacy'], dark ? '#e58aa4' : '#d8597c', ['park', 'cemetery'], c.green2, c.dot], 'circle-stroke-color': c.halo, 'circle-stroke-width': 1.6 } }),
      label('street-names', 'transportation_name', { filter: is('minor', 'service', 'track', 'path'), minzoom: 15, color: c.text, layout: { 'symbol-placement': 'line', 'text-size': ['interpolate', ['linear'], ['zoom'], 15, 11, 19, 14], 'text-max-angle': 30 } }),
      label('avenue-names', 'transportation_name', { filter: is('motorway', 'trunk', 'primary', 'secondary', 'tertiary'), minzoom: 13, color: c.strong, layout: { 'symbol-placement': 'line', 'text-size': ['interpolate', ['linear'], ['zoom'], 13, 11, 19, 15], 'text-max-angle': 30, 'symbol-spacing': 320 } }),
      label('landmark-names', 'poi', { filter: ['all', is(...LANDMARKS), ['any', ['<', ['get', 'rank'], 12], ['>=', ['zoom'], 16.5]]], minzoom: 15, color: c.text, layout: { 'text-size': 11.5, 'text-anchor': 'top', 'text-offset': [0, 0.6], 'symbol-sort-key': ['get', 'rank'] } }),
      label('river-names', 'waterway', { minzoom: 11, color: c.water2, layout: { 'symbol-placement': 'line', 'text-size': 11.5, 'text-letter-spacing': 0.08 } }),
      label('water-names', 'water_name', { color: c.water2, layout: { 'text-size': 13, 'text-letter-spacing': 0.06 } }),
      label('areas', 'place', { filter: is('suburb', 'quarter', 'neighbourhood', 'village', 'hamlet', 'island'), minzoom: 10.5, maxzoom: 17, color: c.place, halo: 2, layout: { 'text-font': BOLD, 'text-size': ['interpolate', ['linear'], ['zoom'], 11, 11, 15, 14.5], 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99], 'text-padding': 12 } }),
      label('towns', 'place', { filter: is('town', 'city'), maxzoom: 12.6, color: c.strong, halo: 2, layout: { 'text-font': BOLD, 'text-size': ['interpolate', ['linear'], ['zoom'], 5, ['match', ['get', 'class'], 'city', 13, 10], 12, ['match', ['get', 'class'], 'city', 21, 15]], 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99] } }),
      label('countries', 'place', { filter: is('country'), maxzoom: 8, color: c.place, halo: 2, layout: { 'text-font': BOLD, 'text-size': 14 } }),
    ],
  };
}

/** The streets the map has loaded (src: "transportation" above), for the rider's way (roads.js). */
export const streetsOf = (map) => (map.getSource('osm') ? map.querySourceFeatures('osm', { sourceLayer: 'transportation' }) : []);
