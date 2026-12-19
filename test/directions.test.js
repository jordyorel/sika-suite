// "Itinéraire" links: the exact point on the map, in the device's own maps app, nothing without a point.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { directionsUrl, pointOf } from '../public/js/directions.js';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const MAC_OR_IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A155F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const VENUE = { lat: -4.266123, lng: 15.283211 };

test('Apple devices open Apple Maps, the others Google Maps, on the exact coordinates', () => {
  for (const ua of [IPHONE, MAC_OR_IPAD]) assert.equal(directionsUrl(VENUE, ua), 'https://maps.apple.com/?daddr=-4.266123,15.283211&dirflg=d');
  for (const ua of [ANDROID, WINDOWS, '']) assert.equal(directionsUrl(VENUE, ua), 'https://www.google.com/maps/dir/?api=1&destination=-4.266123,15.283211&travelmode=driving');
  assert.match(directionsUrl({ lat: '-4.5', lng: '11.86' }, ANDROID), /destination=-4\.5,11\.86&/);
});

test('without a position on the map there is no link', () => {
  for (const p of [null, undefined, {}, { lat: 0, lng: 0 }, { lat: 'abc', lng: 15 }, { lat: 95, lng: 15 }, { lat: -4.2, lng: 200 }]) {
    assert.equal(pointOf(p), null, JSON.stringify(p));
    assert.equal(directionsUrl(p, IPHONE), null);
    assert.equal(directionsUrl(p, ANDROID), null);
  }
});
