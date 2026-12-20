import mongoose from 'mongoose';
import { day, boundary, runClock } from './clockCore.js';
export { day, allowed, shift } from './clockCore.js';
import { randomInt } from 'node:crypto';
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
export async function cutover() {
  const date = (await Network.findById('cafe').lean())?.startDate || process.env.ATTENDANCE_START_DATE;
  if (!date) return '9999-12-31';
  if (!Number.isFinite(boundary(date)) || day(boundary(date)) !== date) throw new AppError('Invalid attendance start date', 503);
  return date;
}
export const previous = date => day(boundary(date) - dayMs);
export const nativeId = id => Number(id) >= base;

export const Network = mongoose.model('ClockNetwork', new mongoose.Schema({
  _id: String, ips: [String], startDate: String
}, { timestamps: true }), 'payroll_app_clock_network');

export async function clock(employee, ip, action, id) {
  await Punch.init();
  return runClock(mongoose.connection.db, employee, ip, action, id, process.env.ATTENDANCE_START_DATE);
}

export async function localRows(employee, start, end, switchDate) {
  const first = switchDate || await cutover();
  if (end < first) return [];
  if (start < first) start = first;
  const rows = await Punch.find({ employee, checkIn: { $gt: new Date(boundary(start)), $lte: new Date(boundary(end) + dayMs) } }).lean();
  return rows.map(p => ({ id: p._id, checkIn: p.checkIn.toISOString(), checkOut: p.checkOut?.toISOString() || null,
    workedHours: p.checkOut ? (p.checkOut - p.checkIn) / 3600000 : 0, isInvalid: !p.checkOut }));
}

export async function correct(employee, id, checkIn, checkOut, session) {
  if (!Number.isFinite(checkIn?.getTime()) || !Number.isFinite(checkOut?.getTime()) || +checkIn <= boundary(await cutover()) || +checkOut <= +checkIn || +checkOut > Date.now()) throw new AppError('Invalid corrected times', 400);
  const overlap = await Punch.exists({ employee, _id: { $ne: id }, checkIn: { $lt: checkOut },
    $or: [{ checkOut: null }, { checkOut: { $gt: checkIn } }] }).session(session);
  if (overlap) throw new AppError('Attendance overlaps another punch', 409);
  if (!id) return (await new Punch({ employee, checkIn, checkOut }).save({ session }))._id;
  const result = await Punch.updateOne({ employee, _id: id }, { checkIn, checkOut }, { session });
  if (!result.matchedCount) throw new AppError('Attendance record not found', 404);
  return id;
}
