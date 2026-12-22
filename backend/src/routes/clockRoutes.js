import express from 'express';
import { networkSettings } from '../services/payrollSource.js';
import Employee from '../models/Employee.js';
import { authenticate, authorize } from '../middleware/authMiddleware.js';
import { AppError } from '../middleware/errorHandler.js';
import * as cafe from '../services/cafeAttendance.js';

const router = express.Router();
// The local development API accepts direct connections only.
const clientIp = req => req.socket.remoteAddress;

router.route('/clock-network').all(authenticate, authorize(['admin']))
  .all(async (req, res, next) => {
    try {
      if (!['GET','PUT'].includes(req.method)) throw new AppError('Method not allowed',405);
      const settings = await networkSettings(cafe.Network.db.db, clientIp(req),
        req.method === 'PUT' ? req.body : null, process.env.ATTENDANCE_START_DATE);
      res.set('Cache-Control', 'no-store').json(settings);
    } catch (err) { next(err); }
  });

async function handleClock(req, res, next) {
  try {
    if (req.user.role !== 'employee' || !req.user.employeeId) throw new AppError('Employee login required', 403);
    const employee = await Employee.findById(req.user.employeeId);
    if (!employee || employee.status === 'RESIGNED') throw new AppError('Inactive employee', 403);
    const action = req.method === 'POST' ? req.body?.action || 'invalid' : null;
    const result = await cafe.clock(employee, clientIp(req), action, req.body?.id);
    if (res.locals.previewClock) Object.assign(result, { enabled: false, onSite: false });
    res.set('Cache-Control', 'no-store').json(result);
  } catch (error) { next(error); }
}
router.get('/employee-portal/clock', authenticate, handleClock);
router.post('/employee-portal/clock', authenticate, handleClock);

export const clockPreview = [authenticate, (req, res, next) => {
  res.locals.previewClock = true;
  return handleClock(req, res, next);
}];

export default router;
