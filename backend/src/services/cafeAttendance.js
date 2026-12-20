import mongoose from 'mongoose';
import { isIP } from 'node:net';
import { randomInt } from 'node:crypto';
import Schedule from '../models/Schedule.js';
import { AppError } from '../middleware/errorHandler.js';

// Keep numeric IDs compatible with existing approval and timesheet references.
const base = 1_000_000_000_000;
const schema = new mongoose.Schema({
  _id: { type: Number, default: () => base + randomInt(2 ** 47) },
  employee: { type: mongoose.Schema.Types.ObjectId, required: true },
  checkIn: { type: Date, required: true },
  checkOut: { type: Date, default: null }
}, { timestamps: true });
schema.index({ employee: 1 }, { unique: true, partialFilterExpression: { checkOut: null } });
schema.index({ employee: 1, checkIn: 1 });
export const Punch = mongoose.model('CafePunch', schema, 'payroll_app_punches');

const dayMs = 86400000;
export const day = date => new Date(+date + 8 * 3600000).toISOString().slice(0, 10);
const boundary = date => Date.parse(date + 'T05:00:00+08:00');
export function cutover() {
  const date = process.env.ATTENDANCE_START_DATE;
  if (!date) return '9999-12-31';
  if (!Number.isFinite(boundary(date)) || day(boundary(date)) !== date) throw new AppError('Invalid attendance start date', 503);
  return date;
}
export const previous = date => day(boundary(date) - dayMs);
export const nativeId = id => Number(id) >= base;

export const Network = mongoose.model('ClockNetwork', new mongoose.Schema({
  _id: String, ips: [String]
}, { timestamps: true }), 'payroll_app_clock_network');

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

export async function clock(employee, ip, action, id) {
  const now = new Date();
  const today = day(now);
  const enabled = +now > boundary(cutover());
  const onSite = allowed(ip, (await Network.findById('cafe').lean())?.ips);
  const owner = { employee: employee._id };
  if (action) {
    if (!enabled || !onSite) throw new AppError('Attendance requires the café network and an active clock.', 403);
    await Punch.init();
    if (action === 'in') {
      try { await Punch.create({ ...owner, checkIn: now }); }
      catch (err) {
        if (err.code !== 11000) throw err;
        throw new AppError('Already checked in. Refresh your clock.', 409);
      }
    } else if (action === 'out' && Number.isSafeInteger(id)) {
      const result = await Punch.updateOne({ ...owner, _id: id, checkOut: null, checkIn: { $lt: now } }, { checkOut: now });
      if (!result.modifiedCount) throw new AppError('This check-in is no longer open.', 409);
    } else throw new AppError('Invalid clock action', 400);
  }
  const midnight = at(today, '00:00');
  const [rows, punches] = await Promise.all([
    Schedule.find({ employeeName: employee.employeeName, isOff: { $ne: true },
      date: { $gte: new Date(midnight - dayMs), $lt: new Date(midnight + dayMs) } }).lean(),
    Punch.find({ ...owner, $or: [{ checkOut: null }, { checkIn: { $gte: new Date(midnight - dayMs) } }] }).sort({ checkIn: 1 }).lean()
  ]);
  const open = punches.find(p => !p.checkOut);
  const shifts = rows.map(shift).filter(s => s.end > s.start && (s.date === today || s.end >= midnight && (s.end >= +now || open && +open.checkIn < s.end))).sort((a,b) => a.start - b.start);
  for (const [i, s] of shifts.entries()) {
    const first = punches.find(p => +p.checkIn < s.end && (!p.checkOut || +p.checkOut > s.start) &&
      (+p.checkIn >= s.start || +p.checkIn >= (shifts[i-1]?.end || midnight - dayMs) || +p.checkIn >= midnight && s.date === today && !i));
    s.arrival = first?.checkIn;
  }
  return { now: Date.now(), name: employee.employeeName, enabled, onSite, shifts, open, last: punches.filter(p => +p.checkOut >= midnight).at(-1) };
}

export async function localRows(employee, start, end) {
  if (end < cutover()) return [];
  const rows = await Punch.find({ employee, checkIn: { $gt: new Date(boundary(start)), $lte: new Date(boundary(end) + dayMs) } }).lean();
  return rows.map(p => ({ id: p._id, checkIn: p.checkIn.toISOString(), checkOut: p.checkOut?.toISOString() || null,
    workedHours: p.checkOut ? (p.checkOut - p.checkIn) / 3600000 : 0, isInvalid: !p.checkOut }));
}

export async function correct(employee, id, checkIn, checkOut, session) {
  if (!Number.isFinite(checkIn?.getTime()) || !Number.isFinite(checkOut?.getTime()) || +checkIn <= boundary(cutover()) || +checkOut <= +checkIn || +checkOut > Date.now()) throw new AppError('Invalid corrected times', 400);
  const overlap = await Punch.exists({ employee, _id: { $ne: id }, checkIn: { $lt: checkOut },
    $or: [{ checkOut: null }, { checkOut: { $gt: checkIn } }] }).session(session);
  if (overlap) throw new AppError('Attendance overlaps another punch', 409);
  if (!id) return (await new Punch({ employee, checkIn, checkOut }).save({ session }))._id;
  const result = await Punch.updateOne({ employee, _id: id }, { checkIn, checkOut }, { session });
  if (!result.matchedCount) throw new AppError('Attendance record not found', 404);
  return id;
}
