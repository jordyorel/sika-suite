// The rider's way along the streets (public/js/roads.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { along, metres, roadNet, wayLength } from '../public/js/roads.js';

const O = [15.2429, -4.2634];
const at = (x, y) => [O[0] + x / (111320 * Math.cos((O[1] * Math.PI) / 180)), O[1] + y / 111320]; // metres east, north
const street = (cls, ...pts) => ({ properties: { class: cls }, geometry: { type: 'LineString', coordinates: pts.map((p) => at(...p)) } });
const near = (a, b, m = 6) => assert.ok(metres(a, b) <= m, `${metres(a, b)} m apart`);

// A block: two streets east-west (y 0 and 400), two north-south (x 0 and 500), cut in tiles.
const block = [street('minor', [-100, 0], [260, 0]), street('minor', [240, 0], [600, 0]), street('minor', [-100, 400], [600, 400]), street('minor', [0, -100], [0, 500]), street('minor', [500, -100], [500, 500])];

test('follows the streets and turns at the crossings, also across two tiles', () => {
  const way = roadNet(block, [at(100, 0), at(500, 300)]).route(at(100, 12), at(490, 300));
  near(way[0], at(100, 0)); near(way.at(-1), at(500, 300));
  assert.ok(way.some((p) => metres(p, at(500, 0)) < 6), 'passes the corner');
  assert.ok(Math.abs(wayLength(way) - 700) < 8, String(wayLength(way)));
});

test('a street that ends on another is joined; one that goes nowhere gives no way', () => {
  const net = roadNet([street('minor', [0, 0], [400, 0]), street('minor', [200, 2], [200, 300]), street('minor', [900, 0], [900, 300])], [at(0, 0), at(900, 300)]);
  assert.ok(Math.abs(wayLength(net.route(at(20, 0), at(200, 250))) - 430) < 8);
  assert.equal(net.route(at(20, 0), at(900, 200)), null);
  assert.equal(net.snap(at(200, 700), 40), null);
});

test('footpaths and railways are not for motorbikes; no street, no net', () => {
  assert.equal(roadNet([street('path', [0, 0], [100, 0]), street('rail', [0, 0], [0, 100])], [at(0, 0), at(100, 0)]), null);
  assert.equal(roadNet([], [at(0, 0)]), null);
});

test('along the way: what is left, and which way the motorbike looks', () => {
  const way = [at(0, 0), at(100, 0), at(100, 200)];
  const a = along(way, 50); near(a.rest[0], at(50, 0), 1); assert.equal(Math.round(a.heading), 90); assert.equal(a.rest.length, 3);
  const b = along(way, 150); near(b.rest[0], at(100, 50), 1); assert.equal(Math.round(b.heading), 0);
  near(along(way, 9999).rest[0], at(100, 200), 1);
});

test('a town of streets is worked out fast enough for a phone', () => {
  const town = []; for (let i = 0; i <= 50; i++) { const l = Array.from({ length: 51 }, (_, k) => k * 100); town.push(street('minor', ...l.map((k) => [k, i * 100])), street('minor', ...l.map((k) => [i * 100, k]))); }
  const t0 = performance.now(); const net = roadNet(town, [at(150, 150), at(4000, 4500)]); const way = net.route(at(150, 160), at(4020, 4500)); const ms = performance.now() - t0;
  assert.ok(Math.abs(wayLength(way) - 8200) < 60, String(wayLength(way)));
  assert.ok(ms < 1500, `${ms} ms for ${net.size} pieces`);
  console.log(`# ${Math.round(ms)} ms, ${net.size} pieces`);
});
