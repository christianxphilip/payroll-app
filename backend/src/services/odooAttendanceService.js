import { setTimeout as delay } from 'node:timers/promises';
import {
  cacheAttendance,
  getCachedAttendance,
  invalidateEmployeeAttendanceCache
} from './attendanceCacheService.js';

const baseUrl = () => (process.env.ODOO_BASE_URL || 'https://espressionist-attendance.odoo.com').replace(/\/$/, '');

const configuredMode = () => process.env.ODOO_API_MODE
  || (process.env.ODOO_API_KEY && !process.env.ODOO_USERNAME ? 'json2' : 'legacy');

const legacyPassword = () => process.env.ODOO_PASSWORD || process.env.ODOO_API_KEY;

const assertConfigured = () => {
  if (configuredMode() === 'json2' && process.env.ODOO_API_KEY) return;
  if (process.env.ODOO_DATABASE && process.env.ODOO_USERNAME && legacyPassword()) return;
  const error = new Error('Odoo attendance is not configured. Add ODOO_API_KEY, or the legacy ODOO_DATABASE/ODOO_USERNAME/ODOO_PASSWORD settings.');
  error.statusCode = 503;
  throw error;
};

const odooHttpError = (response, message) => {
  const error = new Error(message || `Odoo request failed (${response.status})`);
  error.odooStatus = response.status;
  error.retryAfter = response.headers.get('Retry-After');
  return error;
};

const retryRead = async (read) => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      const retryable = [408, 429, 500, 502, 503, 504].includes(error.odooStatus) ||
        error.name === 'TimeoutError' || (error instanceof TypeError && error.message === 'fetch failed');
      if (!retryable) throw error;

      const retryAfter = error.retryAfter && (
        Number.isFinite(Number(error.retryAfter))
          ? Number(error.retryAfter) * 1000
          : Date.parse(error.retryAfter) - Date.now()
      );
      const backoff = Math.max(500 * 2 ** attempt, retryAfter || 0);
      if (attempt >= 2 || backoff > 10_000) {
        const limited = error.odooStatus === 429;
        const unavailable = new Error(limited
          ? 'Odoo is rate-limiting attendance requests. Wait a moment, then try again.'
          : 'Odoo attendance is temporarily unavailable. Try again in a moment.', { cause: error });
        unavailable.statusCode = limited ? 429 : 502;
        throw unavailable;
      }
      await delay(backoff);
    }
  }
};

const json2Call = async (model, method, payload) => {
  const headers = {
    Authorization: `bearer ${process.env.ODOO_API_KEY}`,
    'Content-Type': 'application/json'
  };
  if (process.env.ODOO_DATABASE) headers['X-Odoo-Database'] = process.env.ODOO_DATABASE;
  const response = await fetch(`${baseUrl()}/json/2/${model}/${method}`, {
    method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw odooHttpError(response, result.message || result.error);
  return result;
};

let legacyUid = null;
const legacyRpc = async (service, method, args) => {
  const response = await fetch(`${baseUrl()}/jsonrpc`, {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { service, method, args }, id: Date.now() })
  });
  const body = response.ok ? await response.json() : await response.json().catch(() => ({}));
  const message = body.error?.data?.message || body.error?.message;
  if (!response.ok) throw odooHttpError(response, message);
  if (body.error) throw new Error(message || 'Odoo RPC request failed');
  return body.result;
};

const legacyCall = async (model, method, args = [], kwargs = {}) => {
  if (!legacyUid) {
    legacyUid = await legacyRpc('common', 'authenticate', [
      process.env.ODOO_DATABASE, process.env.ODOO_USERNAME, legacyPassword(), {}
    ]);
    if (!legacyUid) throw new Error('Odoo authentication failed');
  }
  return legacyRpc('object', 'execute_kw', [
    process.env.ODOO_DATABASE, legacyUid, legacyPassword(), model, method, args, kwargs
  ]);
};

const searchRead = async (model, domain, fields, options = {}) => {
  assertConfigured();
  if (configuredMode() === 'json2') {
    return retryRead(() => json2Call(model, 'search_read', { domain, fields, ...options }));
  }
  return retryRead(() => legacyCall(model, 'search_read', [domain], { fields, ...options }));
};

const getFields = async (model) => {
  assertConfigured();
  if (configuredMode() === 'json2') return retryRead(() => json2Call(model, 'fields_get', { attributes: ['type', 'string'] }));
  return retryRead(() => legacyCall(model, 'fields_get', [], { attributes: ['type', 'string'] }));
};

export const findOdooEmployeeByName = async (employeeName) => {
  const matches = await searchRead('hr.employee', [['name', '=ilike', employeeName]], ['id', 'name'], { limit: 2 });
  if (matches.length === 0) return null;
  if (matches.length > 1) throw new Error(`Multiple Odoo employees match "${employeeName}". Link the Odoo employee ID manually.`);
  return matches[0];
};

const odooDateTime = (date, boundary = 'start') => {
  // The cafe's operating attendance day runs from 10:00 AM Manila time
  // through 5:00 AM Manila time on the day after the selected end date.
  // Odoo stores these values as naive UTC datetimes.
  const value = new Date(`${date}T${boundary === 'end' ? '05:00:00' : '10:00:00'}+08:00`);
  if (boundary === 'end') value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 19).replace('T', ' ');
};

const EMPLOYEE_BATCH_SIZE = 20;
const ATTENDANCE_PAGE_SIZE = 200;

export const getAttendanceByEmployee = async ({ odooEmployeeIds, startDate, endDate, fresh = false }) => {
  const ids = [...new Set(odooEmployeeIds.map(Number))];
  const attendanceByEmployee = new Map();
  const uncached = [];
  for (const odooEmployeeId of ids) {
    const cached = fresh ? null : await getCachedAttendance({ odooEmployeeId, startDate, endDate });
    if (cached) attendanceByEmployee.set(odooEmployeeId, cached);
    else uncached.push(odooEmployeeId);
  }
  if (!uncached.length) return attendanceByEmployee;

  const fieldMap = await getFields('hr.attendance');
  const fields = ['id', 'employee_id', 'check_in', 'check_out', 'worked_hours'];
  if (fieldMap.color) fields.push('color');

  for (let index = 0; index < uncached.length; index += EMPLOYEE_BATCH_SIZE) {
    const batch = uncached.slice(index, index + EMPLOYEE_BATCH_SIZE);
    const rows = new Map(batch.map(id => [id, []]));
    const domain = [
      ['employee_id', 'in', batch],
      ['check_in', '>=', odooDateTime(startDate, 'start')],
      ['check_in', '<=', odooDateTime(endDate, 'end')]
    ];
    let lastId = 0;
    while (true) {
      const records = await searchRead('hr.attendance', [...domain, ['id', '>', lastId]], fields, {
        order: 'id asc', limit: ATTENDANCE_PAGE_SIZE
      });
      if (!Array.isArray(records)) throw new Error('Odoo returned an invalid attendance result');
      for (const record of records) {
        const [employeeId, employeeName = ''] = Array.isArray(record.employee_id)
          ? record.employee_id
          : [record.employee_id];
        rows.get(Number(employeeId))?.push({
          id: record.id,
          employeeId,
          employeeName,
          checkIn: record.check_in || null,
          checkOut: record.check_out || null,
          workedHours: Number(record.worked_hours || 0),
          color: Number(record.color || 0),
          isInvalid: Number(record.color || 0) === 1
        });
      }
      if (records.length < ATTENDANCE_PAGE_SIZE) break;
      const nextId = records.at(-1).id;
      if (!Number.isSafeInteger(nextId) || nextId <= lastId) {
        throw new Error('Odoo attendance pagination did not advance');
      }
      lastId = nextId;
    }

    for (const [odooEmployeeId, attendance] of rows) {
      attendance.sort((a, b) => (b.checkIn || '').localeCompare(a.checkIn || '') || b.id - a.id);
      attendanceByEmployee.set(odooEmployeeId, attendance);
      await cacheAttendance({ odooEmployeeId, startDate, endDate }, attendance);
    }
  }
  return attendanceByEmployee;
};

export const getEmployeeAttendance = async ({ odooEmployeeId, startDate, endDate }) => {
  const attendance = await getAttendanceByEmployee({ odooEmployeeIds: [odooEmployeeId], startDate, endDate });
  return attendance.get(Number(odooEmployeeId));
};

/**
 * Update an hr.attendance record in Odoo with corrected check_in / check_out values.
 * Called when an approval request reaches "Valid" status.
 *
 * @param {number} odooAttendanceId - The hr.attendance record ID in Odoo
 * @param {object} fields            - { checkIn?: ISOString, checkOut?: ISOString }
 */
export const updateOdooAttendance = async (odooAttendanceId, { checkIn, checkOut, odooEmployeeId }) => {
  assertConfigured();
  const vals = {};
  // Odoo stores datetime as naive UTC strings: "YYYY-MM-DD HH:MM:SS"
  if (checkIn)  vals.check_in  = new Date(checkIn).toISOString().slice(0, 19).replace('T', ' ');
  if (checkOut) vals.check_out = new Date(checkOut).toISOString().slice(0, 19).replace('T', ' ');
  if (Object.keys(vals).length === 0) return; // nothing to update

  if (configuredMode() === 'json2') {
    await json2Call('hr.attendance', 'write', { ids: [Number(odooAttendanceId)], vals });
  } else {
    await legacyCall('hr.attendance', 'write', [[Number(odooAttendanceId)], vals]);
  }

  await invalidateEmployeeAttendanceCache(odooEmployeeId);
};


// Reuse a matching punch if Odoo created it before an interrupted approval save.
export const createOdooAttendance = async ({ odooEmployeeId, checkIn, checkOut }) => {
  const vals = {
    employee_id: Number(odooEmployeeId),
    check_in: checkIn.toISOString().slice(0, 19).replace('T', ' '),
    check_out: checkOut.toISOString().slice(0, 19).replace('T', ' ')
  };
  const matches = await searchRead('hr.attendance', Object.entries(vals).map(([field, value]) =>
    [field, '=', value]
  ), ['id'], { limit: 1 });
  const id = matches[0]?.id ?? (configuredMode() === 'json2'
    ? await json2Call('hr.attendance', 'create', { vals_list: [vals] })
    : await legacyCall('hr.attendance', 'create', [vals]));
  const attendanceId = Array.isArray(id) ? id[0] : id;
  if (!Number.isSafeInteger(attendanceId)) throw new Error('Odoo did not return a time-log ID.');
  await invalidateEmployeeAttendanceCache(odooEmployeeId);
  return attendanceId;
};
