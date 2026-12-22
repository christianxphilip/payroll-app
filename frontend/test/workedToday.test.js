import test from 'node:test';
import assert from 'node:assert/strict';
import { workedToday } from '../src/lib/workedToday.js';

const now = Date.parse('2026-12-22T13:30:00+08:00');
const minute = 60000;
test('counts an open shift and excludes the gap after checkout', () => {
  const punches = [
    { checkIn: '2026-12-22T13:00:00+08:00', checkOut: null },
    { checkIn: '2026-12-22T09:00:00+08:00', checkOut: '2026-12-22T12:00:00+08:00' }
  ];
  assert.equal(workedToday([], now), 0);
  assert.equal(workedToday(punches, now), 210 * minute);
  assert.equal(workedToday(punches, now + minute), 211 * minute);
});
test('counts only the portion of an overnight shift since Manila midnight', () => {
  const punch = { checkIn: '2026-12-21T15:00:00Z', checkOut: '2026-12-21T16:45:00Z' };
  assert.equal(workedToday([punch], now), 45 * minute);
  assert.equal(workedToday([punch], Date.parse('2026-12-21T16:00:00Z')), 0);
});
test('combines partial minutes before rounding', () => {
  const punches = [0, 1].map(i => ({
    checkIn: new Date(now - (i + 1) * minute).toISOString(),
    checkOut: new Date(now - (i + 1) * minute + 35000).toISOString()
  }));
  assert.equal(workedToday(punches, now), 70000);
});
