// "Itinéraire" links: the exact point on the map, in Google Maps, nothing without a point.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { directionsUrl, pointOf } from '../public/js/directions.js';

test('links go to the exact coordinates in Google Maps, never to a text search', () => {
  const url = directionsUrl({ lat: -4.266123, lng: 15.283211 });
  assert.equal(url, 'https://www.google.com/maps/dir/?api=1&destination=-4.266123,15.283211&travelmode=driving');
  assert.doesNotMatch(url, /query=|[?&]q=/, 'no text query');
  assert.equal(directionsUrl({ lat: '-4.5', lng: '11.86' }), 'https://www.google.com/maps/dir/?api=1&destination=-4.5,11.86&travelmode=driving');
});

test('without a position on the map there is no link', () => {
  for (const p of [null, undefined, {}, { lat: 0, lng: 0 }, { lat: 'abc', lng: 15 }, { lat: 95, lng: 15 }, { lat: -4.2, lng: 200 }]) {
    assert.equal(pointOf(p), null, JSON.stringify(p));
    assert.equal(directionsUrl(p), null);
  }
});
