import test from 'node:test';
import assert from 'node:assert/strict';
import { allowed, cloudflareClientIp } from '../src/services/clockNetwork.js';

const cafe = '192.0.2.50';
const client = headers => cloudflareClientIp(new Request('https://example.com/', { headers }));

test('only Cloudflare client metadata supplies the public clock address', () => {
  const forwarded = { 'X-Forwarded-For': cafe, 'X-Real-IP': cafe, 'X-Clock-IP': cafe };
  assert.equal(client(forwarded), '');
  assert.equal(client({ ...forwarded, 'CF-Connecting-IP': '192.0.2.99' }), '192.0.2.99');
  assert.equal(client({ 'CF-Connecting-IP': cafe }), cafe);
  assert.equal(client({ 'CF-Connecting-IP': cafe, 'CF-Worker': 'example.com' }), '');
  assert.equal(client({ 'CF-Connecting-IP': '2a06:98c0:3600::103' }), '');
});

test('missing, malformed and ambiguous addresses cannot authorize a punch', () => {
  for (const ip of [null, undefined, '', 'invalid', '192.0.2.50, 192.0.2.51', 'fe80::1%zone']) {
    assert.equal(allowed(ip, [cafe, ip]), false);
  }
  for (const list of [undefined, null, [], cafe, ['*'], ['192.0.2.0/24'], [null]]) {
    assert.equal(allowed(cafe, list), false);
  }
});

test('equivalent IPv6 spellings match while adjacent addresses do not', () => {
  assert.equal(allowed('2001:db8::1', ['2001:0db8:0:0:0:0:0:1']), true);
  assert.equal(allowed('2001:db8::2', ['2001:db8::1']), false);
  assert.equal(allowed('::ffff:c000:232', [cafe]), true);
});
