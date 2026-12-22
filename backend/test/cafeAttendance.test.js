import test from 'node:test';
import assert from 'node:assert/strict';
import { allowed, shift, day, previous, nativeId, Punch } from '../src/services/cafeAttendance.js';

test('network is closed by default and matches exact addresses', () => {
  assert.equal(allowed('127.0.0.1'), false);
  assert.equal(allowed('::ffff:192.0.2.5', ['192.0.2.5']), true);
  assert.equal(allowed('192.0.2.51', ['192.0.2.5']), false);
  assert.equal(allowed('192.0.2.5, 10.0.0.2', ['192.0.2.5']), false);
});

test('Manila midnight, CSV and 24 hour overnight shifts', () => {
  const date = new Date('2026-01-01');
  const s = shift({ date, scheduledStartTime: '7PM', scheduledEndTime: '01:30' });
  assert.equal(day(s.end), '2026-01-02');
  assert.equal(s.end - s.start, 6.5 * 3600000);
  assert.equal(previous(day(date)), '2025-12-31');
  assert.equal(new Date(shift({ date, scheduledStartTime: '12:15 AM' }).start).toISOString(), '2025-12-31T16:15:00.000Z');
});

test('clock IDs are safe numeric approval references in a separate range', () => {
  const id = new Punch()._id;
  assert.ok(Number.isSafeInteger(id) && nativeId(id));
  assert.equal(nativeId(123456), false);
});

import { ranges, workDay, boundary } from '../src/services/payrollSource.js';
test('switches split a cutoff in both directions at the 5 AM Manila boundary', () => {
  const changes = [{ date: '2026-01-03', source: 'CAFE' }, { date: '2026-01-05', source: 'ODOO' }];
  assert.deepEqual(ranges(changes, '2026-01-01', '2026-01-15'), [
    { startDate: '2026-01-01', endDate: '2026-01-02', source: 'ODOO' },
    { startDate: '2026-01-03', endDate: '2026-01-04', source: 'CAFE' },
    { startDate: '2026-01-05', endDate: '2026-01-15', source: 'ODOO' }
  ]);
  assert.equal(workDay(boundary('2026-01-03')), '2026-01-02');
  assert.equal(workDay(boundary('2026-01-03') + 1), '2026-01-03');
});

import { todayHistory } from '../src/services/clockCore.js';
test('Manila history excludes yesterday, keeps overnight checkout and shows open punch first', () => {
  const midnight = Date.parse('2026-12-22T00:00:00+08:00');
  const entries = [
    { _id: 1, checkIn: new Date(midnight - 5000), checkOut: new Date(midnight - 1) },
    { _id: 2, checkIn: new Date(midnight - 1000), checkOut: new Date(midnight) },
    { _id: 3, checkIn: new Date(midnight + 1000), checkOut: null }
  ];
  assert.deepEqual(todayHistory(entries, midnight).map(p => p.id), [3, 2]);
  assert.deepEqual(todayHistory([], midnight), []);
});
