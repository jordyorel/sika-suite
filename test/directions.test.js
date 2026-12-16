// "Itinéraire" links: exact point on the map, the phone's own maps app, nothing without a point.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { platformOf, routeLinks, directionsFor, pointOf } from '../public/js/directions.js';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A155F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const VENUE = { lat: -4.266123, lng: 15.283211 };

test('the platform is read from the browser, iPad in desktop mode included', () => {
  assert.equal(platformOf(IPHONE), 'ios');
  assert.equal(platformOf(IPAD_DESKTOP, 5), 'ios', 'iPadOS presents itself as a Mac with a touch screen');
  assert.equal(platformOf(IPAD_DESKTOP, 0), 'desktop', 'a real Mac has no touch screen');
  assert.equal(platformOf(ANDROID, 5), 'android');
  assert.equal(platformOf(WINDOWS), 'desktop');
  assert.equal(platformOf(''), 'desktop');
});

test('links go to the exact coordinates, never to a text search', () => {
  const l = routeLinks(VENUE);
  assert.equal(l.apple, 'https://maps.apple.com/?daddr=-4.266123,15.283211&dirflg=d');
  assert.equal(l.google, 'https://www.google.com/maps/dir/?api=1&destination=-4.266123,15.283211&travelmode=driving');
  assert.equal(l.waze, 'https://waze.com/ul?ll=-4.266123,15.283211&navigate=yes');
  for (const url of Object.values(l)) assert.doesNotMatch(url, /query=|[?&]q=/, 'no text query');
  assert.deepEqual(routeLinks({ lat: '-4.5', lng: '11.86' }).google, 'https://www.google.com/maps/dir/?api=1&destination=-4.5,11.86&travelmode=driving');
});

test('iPhone opens Plans, Android Google Maps, a computer Google Maps on the web', () => {
  const ios = directionsFor(VENUE, 'ios');
  assert.equal(ios.app, 'apple');
  assert.match(ios.url, /^https:\/\/maps\.apple\.com\//);
  assert.deepEqual(ios.others.map((o) => o.app), ['google', 'waze']);
  const android = directionsFor(VENUE, 'android');
  assert.equal(android.app, 'google');
  assert.match(android.url, /^https:\/\/www\.google\.com\/maps\/dir\//);
  assert.deepEqual(android.others.map((o) => o.app), ['waze'], 'no Apple Plans on Android');
  assert.equal(directionsFor(VENUE, 'desktop').app, 'google');
  assert.equal(directionsFor(VENUE).app, 'google', 'outside a browser: desktop');
});

test('without a position on the map there is no link', () => {
  for (const p of [null, undefined, {}, { lat: 0, lng: 0 }, { lat: 'abc', lng: 15 }, { lat: 95, lng: 15 }, { lat: -4.2, lng: 200 }]) {
    assert.equal(pointOf(p), null, JSON.stringify(p));
    assert.equal(routeLinks(p), null);
    assert.equal(directionsFor(p, 'ios'), null);
    assert.equal(directionsFor(p, 'android'), null);
  }
});
