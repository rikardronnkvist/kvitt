import test from 'node:test';
import assert from 'node:assert/strict';
import { getOverviewWeatherPlace, groupWeatherPlaces } from './weatherPlaces.js';

const latitudeAt = (meters) => meters / 6_371_008.8 * 180 / Math.PI;
const place = (id, lat, lng = 0) => ({ id, name: id, lat, lng, show_weather: true });
const ids = (groups) => groups.map((group) => group.map((item) => item.id));

test('groups places at most 1,000 metres apart and separates more distant places', () => {
  const a = place('A', 0);
  const near = place('B', latitudeAt(999.99));
  const far = place('C', latitudeAt(-1000.01));
  assert.deepEqual(ids(groupWeatherPlaces([a, near, far])), [['A', 'B'], ['C']]);
  assert.deepEqual(ids(groupWeatherPlaces([a, place('D', latitudeAt(1000))])), [['A', 'D']]);
});

test('groups transitively and preserves the original place order', () => {
  const a = place('A', 0);
  const c = place('C', latitudeAt(1600));
  const b = place('B', latitudeAt(800));
  assert.deepEqual(ids(groupWeatherPlaces([a, c, b])), [['A', 'C', 'B']]);
  assert.deepEqual(groupWeatherPlaces([]), []);
});

test('groups nearby places across the antimeridian', () => {
  assert.deepEqual(ids(groupWeatherPlaces([place('A', 0, 179.999), place('B', 0, -179.999)])), [['A', 'B']]);
});

test('groups selected places regardless of their position', () => {
  const a = place('A', 0);
  const b = { ...place('B', latitudeAt(800)), show_weather: false };
  const c = place('C', latitudeAt(3000));
  const fourth = place('D', latitudeAt(1600));
  assert.deepEqual(ids(groupWeatherPlaces([a, b, c, fourth])), [['A'], ['C'], ['D']]);
  assert.deepEqual(ids(groupWeatherPlaces([fourth, a, b, c])), [['D'], ['A'], ['C']]);
});

test('overview uses the selected main destination only when its forecast is enabled', () => {
  const first = place('A', 0);
  const main = { ...place('B', 1), is_main: true };
  assert.equal(getOverviewWeatherPlace([first, main]), main);
  assert.equal(getOverviewWeatherPlace([main, first]), main);
  assert.equal(getOverviewWeatherPlace([first, { ...main, show_weather: false }]), undefined);
});
