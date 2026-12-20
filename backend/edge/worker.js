import { Container, getContainer } from '@cloudflare/containers';

export class Clock extends Container {
  defaultPort = 9001;
  sleepAfter = '15m';
  envVars = {
    CLOCK_CONTAINER: 'true',
    NODE_ENV: 'production',
    MONGODB_URI: this.env.MONGODB_URI,
    JWT_SECRET: this.env.JWT_SECRET,
    ADMIN_PASSWORD: this.env.ADMIN_PASSWORD,
    ATTENDANCE_START_DATE: this.env.ATTENDANCE_START_DATE
  };
}

const paths = new Set(['/api/auth/login', '/api/auth/verify', '/api/employee-portal/clock', '/api/clock-network']);
export default {
  async fetch(request, env) {
    if (!paths.has(new URL(request.url).pathname)) return new Response(null, { status: 404 });
    const forwarded = new Request(request);
    forwarded.headers.set('X-Clock-IP', request.headers.get('CF-Connecting-IP') || '');
    return getContainer(env.CLOCK, 'cafe').fetch(forwarded);
  },
  async scheduled(event, env) {
    const result = await getContainer(env.CLOCK, 'cafe').fetch('http://clock/health');
    if (!result.ok) throw new Error('Clock health check failed');
  }
};
