import { isIP } from 'node:net';
import { randomInt } from 'node:crypto';
import { AppError } from '../middleware/errorHandler.js';

import { day, changesFor, sourceFor, workDay } from './payrollSource.js';

const dayMs = 86400000;
export function allowed(ip, list = []) {
  const normalize = value => value.trim().replace(/^::ffff:/i, '').toLowerCase();
  return !!isIP(normalize(ip || '')) && list.map(normalize).includes(normalize(ip));
}

function at(date, time) {
  const m = time?.trim().match(/^(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?$/i);
  if (!m || +m[1] > 23 || (m[3] && (+m[1] < 1 || +m[1] > 12))) return NaN;
  const hour = m[3] ? +m[1] % 12 + (/pm/i.test(m[3]) ? 12 : 0) : +m[1];
  return Date.parse(date + 'T00:00:00+08:00') + (hour * 60 + Number(m[2] || 0)) * 60000;
}

export function shift(row) {
  const date = day(row.date);
  const start = at(date, row.scheduledStartTime);
  let end = at(date, row.scheduledEndTime);
  if (end < start) end += dayMs;
  return { date, start, end, name: row.shiftName };
}

// Punches arrive in ascending check-in order. Include overnight shifts that end today.
export function todayHistory(punches, midnight) {
  return punches
    .filter(p => !p.checkOut || +p.checkOut >= midnight)
    .map(({ _id, checkIn, checkOut }) => ({ id: _id, checkIn, checkOut: checkOut ?? null }))
    .reverse();
}

export async function runClock(db, employee, ip, action, id, startDate) {
  const now = new Date();
  const today = day(now);
  const Punch = db.collection('payroll_app_punches');
  const Schedule = db.collection('payroll_app_schedules');
  const network = await db.collection('payroll_app_clock_network').findOne({ _id: 'cafe' });
  const payrollSource = sourceFor(changesFor(network, startDate), workDay(now));
  const payrollEligible = payrollSource === 'CAFE';
  const onSite = allowed(ip, network?.ips);
  const owner = { employee: employee._id };
  if (action) {
    if (!onSite) throw new AppError('Attendance requires the café network.', 403);
    await Punch.createIndex({ employee: 1 }, { unique: true, partialFilterExpression: { checkOut: null } });
    if (action === 'in') {
      try { await Punch.insertOne({ ...owner, payrollEligible, _id: 1_000_000_000_000 + randomInt(2 ** 47), checkIn: now, checkOut: null, createdAt: now, updatedAt: now }); }
      catch (err) {
        if (err.code !== 11000) throw err;
        throw new AppError('Already checked in. Refresh your clock.', 409);
      }
    } else if (action === 'out' && Number.isSafeInteger(id)) {
      const result = await Punch.updateOne({ ...owner, _id: id, checkOut: null, checkIn: { $lt: now } }, { $set: { checkOut: now, updatedAt: now } });
      if (!result.modifiedCount) throw new AppError('This check-in is no longer open.', 409);
    } else throw new AppError('Invalid clock action', 400);
  }
  const midnight = at(today, '00:00');
  const [rows, punches] = await Promise.all([
    Schedule.find({ employeeName: employee.employeeName, isOff: { $ne: true },
      date: { $gte: new Date(midnight - dayMs), $lt: new Date(midnight + dayMs) } }).toArray(),
    Punch.find({ ...owner, $or: [{ checkOut: null }, { checkOut: { $gte: new Date(midnight - dayMs) } }] }).sort({ checkIn: 1 }).toArray()
  ]);
  const open = punches.find(p => !p.checkOut);
  const shifts = rows.map(shift).filter(s => s.end > s.start && (s.date === today || s.end >= midnight && (s.end >= +now || open && +open.checkIn < s.end))).sort((a,b) => a.start - b.start);
  for (const [i, s] of shifts.entries()) {
    const first = punches.find(p => +p.checkIn < s.end && (!p.checkOut || +p.checkOut > s.start) &&
      (+p.checkIn >= s.start || +p.checkIn >= (shifts[i-1]?.end || midnight - dayMs) || +p.checkIn >= midnight && s.date === today && !i));
    s.arrival = first?.checkIn;
  }
  return { now: Date.now(), name: employee.employeeName, enabled: true, payrollSource, onSite, shifts, open, history: todayHistory(punches, midnight), last: punches.filter(p => +p.checkOut >= midnight).at(-1) };
}
