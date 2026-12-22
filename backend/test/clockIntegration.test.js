import entries from '../src/routes/timesheetEntryRoutes.js';
import TimesheetLog from '../src/models/TimesheetLog.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import express from 'express';
import bcrypt from 'bcryptjs';
import Employee from '../src/models/Employee.js';
import Schedule from '../src/models/Schedule.js';
import auth from '../src/routes/authRoutes.js';
import clock from '../src/routes/clockRoutes.js';
import { day, previous, localRows } from '../src/services/cafeAttendance.js';

test('isolated login, Wi-Fi policy, clock transitions and payroll read', { skip: !process.env.CLOCK_TEST_URI }, async t => {
  const uri = process.env.CLOCK_TEST_URI;
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\//);
  Object.assign(process.env, { JWT_SECRET: 'isolated-test', ADMIN_PASSWORD: 'local-test', ATTENDANCE_START_DATE: '2020-01-01' });
  await mongoose.connect(uri, { dbName: 'clock_' + Date.now() + '_test' });
  t.after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  const app = express();
  app.use(express.json(), clock);
  app.use('/auth', auth);
  app.use('/entries', entries);
  app.use((err, req, res, next) => res.status(err.statusCode || 500).json({ error: err.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => server.close());
  const call = (path, token, body, method = 'POST') => fetch('http://127.0.0.1:' + server.address().port + path, {
    method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-Forwarded-For': '192.0.2.1', 'X-Clock-IP': '192.0.2.1' },
    body: JSON.stringify(body)
  });
  const employeeName = 'Clock Test';
  const today = day(new Date());
  const { insertedId } = await Employee.collection.insertOne({ employeeName, username: 'clock', status: 'ACTIVE', password: await bcrypt.hash('test', 4) });
  await Schedule.create({ employeeName, date: new Date(today), scheduledStartTime: '10AM', scheduledEndTime: '6PM' });
  const login = async (username, password) => (await (await call('/auth/login', '', { username, password })).json()).token;
  const admin = await login('admin', 'local-test');
  const user = await login('clock', 'test');
  assert.ok(admin && user);
  const set = (token, ip) => call('/clock-network', token, { ips: [ip] }, 'PUT');
  const punch = (action, id) => call('/employee-portal/clock', user, { action, id });
  assert.equal((await set(user, '127.0.0.1')).status, 403);
  assert.equal((await set(admin, '192.0.2.1')).status, 200);
  const offsite = await (await call('/employee-portal/clock', user, undefined, 'GET')).json();
  assert.equal(offsite.onSite, false);
  assert.equal(offsite.shifts.length, 1);
  const punches = mongoose.connection.db.collection('payroll_app_punches');
  assert.equal((await call('/employee-portal/clock', user, { action: 'in', ip: '192.0.2.1', onSite: true })).status, 403);
  assert.equal(await punches.countDocuments(), 0);
  await set(admin, '127.0.0.1');
  delete process.env.ATTENDANCE_START_DATE;
  const beta = await (await punch('in')).json();
  assert.equal(beta.payrollSource, 'ODOO');
  assert.equal(beta.open.payrollEligible, false);
  // A previously valid check-in does not authorize checkout after removal.
  await call('/clock-network', admin, { ips: [] }, 'PUT');
  assert.equal((await punch('out', beta.open._id)).status, 403);
  assert.equal((await punches.findOne({ _id: beta.open._id })).checkOut, null);
  await set(admin, '127.0.0.1');
  assert.equal((await punch('out', beta.open._id)).status, 200);
  assert.deepEqual(await localRows(insertedId, previous(today), today), []);
  const settings = await (await call('/clock-network', admin, undefined, 'GET')).json();
  const change = (source, current) => call('/clock-network', admin, {
    source, revision: current.revision, nextDate: current.nextDate
  }, 'PUT');
  const pending = await (await change('CAFE', settings)).json();
  assert.equal(pending.source, 'ODOO');
  assert.equal(pending.nextSource, 'CAFE');
  assert.equal((await change('ODOO', settings)).status, 409);
  const canceled = await (await change('ODOO', pending)).json();
  assert.equal(canceled.nextSource, 'ODOO');
  // Simulate a later policy change covering the beta date. Its punches stay excluded.
  await mongoose.connection.db.collection('payroll_app_clock_network').updateOne({ _id: 'cafe' },
    { $set: { changes: [{ date: '2020-01-01', source: 'CAFE' }] } });
  const results = await Promise.all([punch('in'), punch('in')]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const { open, shifts, history } = await results.find(r => r.ok).json();
  assert.equal(shifts.length, 1);
  assert.deepEqual(history.map(p => p.id), [open._id, beta.open._id]);
  assert.equal(history[0].checkOut, null);
  assert.ok(history[1].checkOut);
  assert.equal((await punch('out', open._id + 1)).status, 409);
  const closed = await (await punch('out', open._id)).json();
  assert.equal(closed.history.length, 2);
  assert.equal(closed.history[0].checkOut, closed.last.checkOut);
  assert.equal((await punch('out', open._id)).status, 409);
  const rows = await localRows(insertedId, previous(today), today);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].checkOut);
  const imported = await call('/entries', admin, {
    name: 'Clock test', startDate: previous(today), endDate: today, generateFromOdoo: true
  });
  assert.ok(imported.ok, await imported.text());
  const log = await TimesheetLog.findOne({ odooAttendanceId: open._id });
  assert.equal(log.source, 'CAFE');
  assert.equal(await TimesheetLog.countDocuments({ odooAttendanceId: beta.open._id }), 0);
  assert.equal(log.timeOut.toISOString(), rows[0].checkOut);
});
