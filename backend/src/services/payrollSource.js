import { canonicalIp } from './clockNetwork.js';
import { AppError } from '../middleware/errorHandler.js';

const dayMs = 86400000;
export const day = date => new Date(+date + 8 * 3600000).toISOString().slice(0, 10);
export const boundary = date => Date.parse(date + 'T05:00:00+08:00');
export const workDay = time => day(+time - 5 * 3600000 - 1);
export const previous = date => day(boundary(date) - dayMs);

export function changesFor(network, legacyStart) {
  if (network?.changes) return network.changes;
  const date = network?.startDate || legacyStart;
  if (!date) return [];
  if (!Number.isFinite(boundary(date)) || day(boundary(date)) !== date) throw new AppError('Invalid attendance start date', 503);
  return [{ date, source: 'CAFE' }];
}

// Changes are ordered, effective on the operating day immediately after 05:00 Manila.
export function sourceFor(changes, date) {
  return changes.findLast(change => change.date <= date)?.source || 'ODOO';
}

export function ranges(changes, startDate, endDate) {
  const result = [];
  let source = sourceFor(changes, startDate);
  for (const change of changes) {
    if (change.date <= startDate || change.date > endDate || change.source === source) continue;
    result.push({ startDate, endDate: previous(change.date), source });
    startDate = change.date;
    source = change.source;
  }
  return [...result, { startDate, endDate, source }];
}

export async function networkSettings(db, ip, body, legacyStart) {
  const networks = db.collection('payroll_app_clock_network');
  const now = Date.now();
  const today = workDay(now);
  const nextDate = day(boundary(today) + dayMs);
  if (body) {
    if (body.source !== undefined) {
      if (!['CAFE', 'ODOO'].includes(body.source)) throw new AppError('Invalid payroll source',400);
      const current = await networks.findOne({ _id: 'cafe' });
      if (!current?.ips?.length && body.source === 'CAFE') throw new AppError('Register café Wi-Fi first.',409);
      if (!current || body.revision !== (current.revision || 0) || body.nextDate !== nextDate) {
        throw new AppError('Settings changed. Refresh this page.',409);
      }
      const changes = changesFor(current, legacyStart).filter(c => c.date <= today);
      if (sourceFor(changes, today) !== body.source) changes.push({ date: nextDate, source: body.source });
      const updated = await networks.updateOne({ _id: 'cafe', revision: current.revision ?? null },
        { $set: { changes }, $inc: { revision: 1 }, $unset: { startDate: '' } });
      if (!updated.modifiedCount) throw new AppError('Settings changed. Refresh this page.',409);
    } else {
      const { ips } = body;
      if (body.activate || !Array.isArray(ips) || ips.length > 32 || ips.some(v => !canonicalIp(v))) {
        throw new AppError('Refresh settings and enter valid IP addresses.',400);
      }
      await networks.updateOne({ _id: 'cafe' }, { $set: { ips: [...new Set(ips.map(canonicalIp))] }, $inc: { revision: 1 } }, { upsert: true });
    }
  }
  const network = await networks.findOne({ _id: 'cafe' });
  const changes = changesFor(network, legacyStart);
  return { ip, ips: network?.ips || [], revision: network?.revision || 0, source: sourceFor(changes, today),
    nextSource: sourceFor(changes, nextDate), nextDate };
}
