import mongoose from 'mongoose';
import { runClock } from './clockCore.js';
import { boundary, changesFor, ranges, sourceFor, workDay } from './payrollSource.js';
export { day, previous } from './payrollSource.js';
export { allowed } from './clockNetwork.js';
export { shift } from './clockCore.js';
import { randomInt } from 'node:crypto';
import { AppError } from '../middleware/errorHandler.js';

// Keep numeric IDs compatible with existing approval and timesheet references.
const base = 1_000_000_000_000;
const schema = new mongoose.Schema({
  _id: { type: Number, default: () => base + randomInt(2 ** 47) },
  employee: { type: mongoose.Schema.Types.ObjectId, required: true },
  payrollEligible: Boolean,
  checkIn: { type: Date, required: true },
  checkOut: { type: Date, default: null }
}, { timestamps: true });
schema.index({ employee: 1 }, { unique: true, partialFilterExpression: { checkOut: null } });
schema.index({ employee: 1, checkIn: 1 });
export const Punch = mongoose.model('CafePunch', schema, 'payroll_app_punches');

const dayMs = 86400000;
async function changes() {
  return changesFor(await Network.findById('cafe').lean(), process.env.ATTENDANCE_START_DATE);
}
export const payrollRanges = async (start, end) => ranges(await changes(), start, end);
export const usesCafe = async date => sourceFor(await changes(), date) === 'CAFE';
export const nativeId = id => Number(id) >= base;

export const Network = mongoose.model('ClockNetwork', new mongoose.Schema({
  _id: String, ips: [String], startDate: String, changes: { type: [mongoose.Schema.Types.Mixed], default: undefined }
}, { timestamps: true }), 'payroll_app_clock_network');

export async function clock(employee, ip, action, id) {
  await Punch.init();
  return runClock(mongoose.connection.db, employee, ip, action, id, process.env.ATTENDANCE_START_DATE);
}

export async function localRows(employee, start, end, periods) {
  const active = (periods || await payrollRanges(start, end)).filter(p => p.source === 'CAFE');
  if (!active.length) return [];
  // Legacy live punches predate the flag. Explicit beta punches are always excluded.
  const rows = await Punch.find({ employee, payrollEligible: { $ne: false }, $or: active.map(p => ({
    checkIn: { $gt: new Date(boundary(p.startDate)), $lte: new Date(boundary(p.endDate) + dayMs) }
  })) }).lean();
  return rows.map(p => ({ id: p._id, checkIn: p.checkIn.toISOString(), checkOut: p.checkOut?.toISOString() || null,
    workedHours: p.checkOut ? (p.checkOut - p.checkIn) / 3600000 : 0, isInvalid: !p.checkOut }));
}

export async function correct(employee, id, checkIn, checkOut, session) {
  if (!Number.isFinite(checkIn?.getTime()) || !Number.isFinite(checkOut?.getTime()) || !(await usesCafe(workDay(checkIn))) || +checkOut <= +checkIn || +checkOut > Date.now()) throw new AppError('Invalid corrected times', 400);
  const overlap = await Punch.exists({ employee, payrollEligible: { $ne: false }, _id: { $ne: id }, checkIn: { $lt: checkOut },
    $or: [{ checkOut: null }, { checkOut: { $gt: checkIn } }] }).session(session);
  if (overlap) throw new AppError('Attendance overlaps another punch', 409);
  if (!id) return (await new Punch({ employee, checkIn, checkOut, payrollEligible: true }).save({ session }))._id;
  const result = await Punch.updateOne({ employee, _id: id, payrollEligible: { $ne: false } }, { checkIn, checkOut }, { session });
  if (!result.matchedCount) throw new AppError('Attendance record not found', 404);
  return id;
}
