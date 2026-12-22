import { isIP } from 'node:net';

// Compare individual addresses only. Do not interpret lists, wildcards or CIDR ranges.
export function canonicalIp(value) {
  if (typeof value !== 'string' || value.includes('%')) return '';
  const ip = value.trim();
  const family = isIP(ip);
  if (family === 4) return ip;
  if (family !== 6) return '';
  const v6 = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(v6);
  if (!mapped) return v6;
  const high = parseInt(mapped[1], 16);
  const low = parseInt(mapped[2], 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

export function allowed(ip, list) {
  const address = canonicalIp(ip);
  return Boolean(address && Array.isArray(list) && list.some(entry => canonicalIp(entry) === address));
}

// Only the outer Worker can supply a client address to the private clock object.
// Worker subrequests may carry another Worker's address instead of the visitor's.
export function cloudflareClientIp(request) {
  if (request.headers.has('CF-Worker')) return '';
  const address = canonicalIp(request.headers.get('CF-Connecting-IP'));
  return address === '2a06:98c0:3600::103' ? '' : address;
}
