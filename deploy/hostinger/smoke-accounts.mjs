// Run on the VPS against the loopback-only account candidate. Never print OAuth URLs or cookies.
import assert from 'node:assert/strict';

const base = 'http://127.0.0.1:18083';
const origin = 'https://gym-app.srv2151906.hstgr.cloud';
const request = (path) =>
  fetch(`${base}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });

const page = await request('/');
assert.equal(page.status, 200, 'Account frontend did not respond');
assert.match(page.headers.get('content-type') ?? '', /text\/html/);
for (const path of ['/api/auth/session', '/api/sync/snapshot']) {
  const response = await request(path);
  assert.equal(response.status, 401, `${path} must require an account`);
  assert.match(response.headers.get('cache-control') ?? '', /\bno-store\b/);
}
const start = await request('/api/auth/google/start');
assert.ok([302, 303].includes(start.status), 'Google sign-in did not redirect');
const location = start.headers.get('location');
assert.ok(location, 'Missing Google authorization redirect');
const url = new URL(location);
assert.ok(url.origin === 'https://accounts.google.com', 'Unexpected authorization origin');
assert.ok(
  url.searchParams.get('redirect_uri') === `${origin}/api/auth/google/callback`,
  'Wrong callback URI',
);
assert.ok(
  url.searchParams.has('state') && url.searchParams.has('nonce'),
  'Missing OAuth request binding',
);
assert.ok(url.searchParams.get('code_challenge_method') === 'S256', 'Missing PKCE');
assert.ok(
  (start.headers.get('set-cookie') ?? '').includes('Secure'),
  'Missing secure OAuth cookie',
);
console.log('Account candidate smoke checks passed. Real Google login has not been tested.');
