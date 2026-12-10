import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRange, formatRangeDetail } from './format.js';

const now = new Date('2027-01-15T12:00:00Z');

test('formats ranges in the current year without the year', () => {
  assert.equal(formatRange('2027-05-06', '2027-05-09', now), '6–9 maj');
  assert.equal(formatRange('2027-05-30', '2027-06-02', now), '30 maj – 2 juni');
});

test('adds the year for other years and across years', () => {
  assert.equal(formatRange('2028-05-06', '2028-05-09', now), '6–9 maj 2028');
  assert.equal(formatRange('2027-12-30', '2028-01-02', now), '30 dec 2027 – 2 jan 2028');
});

test('describes weekdays and length', () => {
  assert.equal(formatRangeDetail('2027-05-06', '2027-05-09'), 'tors–sön · 4 dagar');
});
