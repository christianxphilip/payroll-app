import { DurableObject } from 'cloudflare:workers';
import { MongoClient, ObjectId } from 'mongodb';
import { compare } from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { isIP } from 'node:net';
import { runClock, day } from '../src/services/clockCore.js';
import { AppError } from '../src/middleware/errorHandler.js';

const routes = new Map([
  ['/api/auth/login', ['POST']], ['/api/auth/verify', ['POST']],
  ['/api/employee-portal/clock', ['GET','POST']], ['/api/clock-network', ['GET','PUT']]
]);
const origins = new Set(['https://payroll.espro.site','https://espro-payroll-frontend.vercel.app']);
const json = (body, status = 200) => Response.json(body, { status });
const error = (message, status) => json({ success: false, error: message }, status);

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    const origin = request.headers.get('Origin');
    if (!routes.has(path) || (origin && !origins.has(origin))) return error('Unavailable', 404);
    const headers = new Headers({
      'Cache-Control': 'no-store', 'Vary': 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    if (origin) headers.set('Access-Control-Allow-Origin', origin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    let res;
    try {
      if (!routes.get(path).includes(request.method)) res = error('Method not allowed', 405);
      else {
        const req = new Request(request);
        req.headers.set('X-Clock-IP', request.headers.get('CF-Connecting-IP') || '');
        res = await env.CLOCK.getByName('cafe').fetch(req);
      }
    } catch { res = error('Clock unavailable', 503); }
    headers.set('Content-Type','application/json');
    return new Response(res.body, { status: res.status, headers });
  }
};

export class Clock extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.key = new TextEncoder().encode(env.JWT_SECRET);
    this.client = new MongoClient(env.MONGODB_URI, { maxPoolSize: 3, serverSelectionTimeoutMS: 7000, maxIdleTimeMS: 60000 });
  }
  async fetch(req) {
    try {
      const path = new URL(req.url).pathname;
      if (!this.env.JWT_SECRET || !this.env.AUTH_PASSWORD) return error('Configuration incomplete',503);
      if (Number(req.headers.get('content-length')) > 16384) return error('Request too large',413);
      const raw = await req.text();
      if (raw.length > 16384) return error('Request too large',413);
      const body = raw ? JSON.parse(raw) : {};
      if (!body || typeof body !== 'object') return error('Invalid input',400);
      const ip = req.headers.get('X-Clock-IP');
      if (path === '/api/auth/login') return await this.login(body);
      let user;
      try {
        const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
        user = (await jwtVerify(token, this.key, { algorithms: ['HS256'], requiredClaims: ['exp'] })).payload;
        if (!['employee','admin'].includes(user.role) || !user.authenticated) throw new Error();
      } catch { return error('Sign in again',401); }
      if (path === '/api/auth/verify') return json({ success: true, user });
      const db = this.client.db();
      if (path === '/api/clock-network') {
        if (user.role !== 'admin') return error('Admin only',403);
        const networks = db.collection('payroll_app_clock_network');
        if (req.method === 'PUT') {
          const { ips, activate } = body;
          if (!Array.isArray(ips) || ips.length > 32 || ips.some(v => typeof v !== 'string' || !isIP(v))) return error('Invalid address',400);
          if (activate === true) {
            if (!ips.includes(ip)) return error('Activate on the registered café Wi-Fi.',403);
            const startDate = day(Date.now() + 19 * 3600000);
            const result = await networks.updateOne({ _id: 'cafe', startDate: { $exists: false }, ips: ip },
              { $set: { startDate, activatedAt: new Date() } });
            if (!result.modifiedCount) return error('Save this network first or refresh settings.',409);
          } else {
            await networks.updateOne({ _id: 'cafe' }, { $set: { ips: [...new Set(ips)] } }, { upsert: true });
          }
        }
        const network = await networks.findOne({ _id: 'cafe' });
        return json({ ip, ips: network?.ips || [], startDate: network?.startDate || null });
      }
      if (user.role !== 'employee' || !ObjectId.isValid(user.employeeId)) return error('Employee only',403);
      const employee = await db.collection('payroll_app_employees').findOne({ _id: new ObjectId(user.employeeId), status: { $ne: 'RESIGNED' } }, { projection: { employeeName: 1 } });
      if (!employee) return error('Employee inactive',403);
      const action = req.method === 'POST' ? body.action || 'invalid' : null;
      return json(await runClock(db, employee, ip, action, body.id));
    } catch (e) {
      if (e instanceof AppError) return error(e.message,e.statusCode);
      if (e instanceof SyntaxError) return error('Invalid request',400);
      console.error('Clock operation failed', e.name, e.code, e.cause?.code, e.reason?.type);
      return error('Clock service unavailable',503);
    }
  }
  async login({username = '', password}) {
    if (typeof username !== 'string' || typeof password !== 'string' || !password) return error('Invalid credentials',400);
    username = username.trim().toLowerCase();
    let user;
    if ((!username || username === 'admin') && password === this.env.AUTH_PASSWORD) {
      user = { username: 'admin', role: 'admin', employeeId: null, employeeName: null, managerScope: null, scheduleLeadRole: 'NONE' };
    } else if (username) {
      const employee = await this.client.db().collection('payroll_app_employees').findOne({ username, status: { $ne: 'RESIGNED' } },
        { projection: { username: 1, password: 1, employeeName: 1, scheduleLeadRole: 1 } });
      if (employee?.password && await compare(password,employee.password)) {
        const scope = ['KITCHEN','BAR'].includes(employee.scheduleLeadRole) ? employee.scheduleLeadRole : 'NONE';
        user = { username, role: 'employee', employeeId: String(employee._id), employeeName: employee.employeeName,
          managerScope: scope === 'NONE' ? null : scope.toLowerCase(), scheduleLeadRole: scope };
      }
    }
    if (!user) return error('Invalid username or password',401);
    const token = await new SignJWT({ authenticated:true, ...user }).setProtectedHeader({alg:'HS256',typ:'JWT'}).setIssuedAt().setExpirationTime('7d').sign(this.key);
    return json({success:true, user, token});
  }
}
