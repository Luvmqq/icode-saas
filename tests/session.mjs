// Uses a local, disposable Compose environment. No user data is changed.
import assert from 'node:assert/strict'
const origin = 'http://127.0.0.1:' + (process.env.TEST_PORT || '18081')
const home = await fetch(origin)
assert.equal(home.status, 200)
assert.equal(home.headers.get('x-content-type-options'), 'nosniff')
assert.equal(home.headers.get('x-frame-options'), 'DENY')
assert.equal(home.headers.get('referrer-policy'), 'no-referrer')
assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/)
console.log('PASS static page response headers')
let cookie = ''
let token = ''
async function call(path, expected, body) {
  const headers = { Cookie: cookie }
  if (body) headers['X-CSRF-TOKEN'] = token
  const res = await fetch(origin + '/api/auth/' + path, {
    method: body ? 'POST' : 'GET',
    headers,
    body,
    redirect: 'manual',
  })
  assert.equal(res.status, expected, path)
  const set = res.headers.get('set-cookie')
  if (set && path !== 'logout') {
    assert.match(set, /HttpOnly/i)
    assert.match(set, /SameSite=Lax/i)
    cookie = set.split(';')[0]
  }
  if (expected === 200) return res.json()
}
token = (await call('csrf', 200)).token
const initial = cookie
assert.ok(initial)
await call(
  'login',
  204,
  new URLSearchParams({
    username: 'viewer',
    password: process.env.DEMO_PASSWORD || 'iCode2026!',
  }),
)
assert.ok(cookie && cookie !== initial, 'session id should rotate at login')
console.log('PASS HttpOnly, SameSite and session rotation')
token = (await call('csrf', 200)).token
const identity = await call('me', 200)
assert.equal(identity.role, 'VIEWER')
assert.ok(!Object.keys(identity).some((key) => /password|hash|secret/i.test(key)))
await call('logout', 204, new URLSearchParams())
await call('me', 401)
console.log('PASS identity response and logout invalidation')
