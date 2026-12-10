import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRange, formatRangeDetail } from './format.js';

test('formats ranges within and across months', () => {
  assert.equal(formatRange('2027-05-06', '2027-05-09'), '6–9 maj');
  assert.equal(formatRange('2027-05-30', '2027-06-02'), '30 maj – 2 juni');
});

test('describes weekdays and length', () => {
  assert.equal(formatRangeDetail('2027-05-06', '2027-05-09'), 'tors–sön · 4 dagar');
});
