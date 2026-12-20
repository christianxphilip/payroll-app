import express from 'express';
import { isIP } from 'node:net';
import Employee from '../models/Employee.js';
import { authenticate, authorize } from '../middleware/authMiddleware.js';
import { AppError } from '../middleware/errorHandler.js';
import * as cafe from '../services/cafeAttendance.js';

const router = express.Router();
const clientIp = req => (process.env.CLOCK_CONTAINER === 'true'
  ? req.get('X-Clock-IP') || '' : req.ip).replace(/^::ffff:/i, '');

router.route('/clock-network').all(authenticate, authorize(['admin']))
  .get(async (req, res, next) => {
    try {
      const network = await cafe.Network.findById('cafe').lean();
      res.set('Cache-Control', 'no-store').json({ ip: clientIp(req), ips: network?.ips || [] });
    } catch (err) { next(err); }
  })
  .put(async (req, res, next) => {
    try {
      const ips = req.body?.ips;
      if (!Array.isArray(ips) || ips.length > 32 || ips.some(ip => typeof ip !== 'string' || !isIP(ip))) {
        throw new AppError('Enter valid IP addresses', 400);
      }
      await cafe.Network.updateOne({ _id: 'cafe' }, { $set: { ips: [...new Set(ips)] } }, { upsert: true });
      res.json({ success: true });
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
