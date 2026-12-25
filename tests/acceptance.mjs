// Run with Node 22+ against a disposable local Compose project only.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const base = 'http://127.0.0.1:' + (process.env.TEST_PORT || '18081') + '/api'
const password = process.env.DEMO_PASSWORD || 'iCode2026!'
const suffix = randomUUID().slice(0, 8)
const name = (s) => 'test_' + s + '_' + suffix
let count = 0
function pass(title) {
  console.log('PASS ' + ++count + '  ' + title)
}
function session() {
  let cookie, csrf
  async function request(path, method = 'GET', body, status = 200, skipCsrf = false) {
    const headers = {}
    if (cookie) headers.Cookie = cookie
    if (method !== 'GET' && !skipCsrf) headers['X-CSRF-TOKEN'] = csrf
    if (body && !(body instanceof URLSearchParams)) headers['Content-Type'] = 'application/json'
    const r = await fetch(base + path, {
      method,
      headers,
      body: body instanceof URLSearchParams ? body : JSON.stringify(body),
      redirect: 'manual',
    })
    const set = r.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]
    const raw = await r.text()
    if (status === 0) return r.status
    assert.equal(
      r.status,
      status,
      method + ' ' + path + ' expected ' + status + ' got ' + r.status + ' ' + raw.slice(0, 250),
    )
    return raw ? JSON.parse(raw) : null
  }
  return {
    request,
    async login(username) {
      csrf = (await request('/auth/csrf')).token
      await request('/auth/login', 'POST', new URLSearchParams({ username, password }), 204)
      csrf = (await request('/auth/csrf')).token
      return request
    },
  }
}
const login = (user) => session().login(user)
const tenants = '/platform/tenants',
  plans = '/platform/plans'
const template = (s, qr, employees = 2) => ({ name: name(s), qr, admins: 1, employees, active: true })
const company = (s) => ({
  name: name(s),
  code: name(s),
  contact: '测试人员',
  email: 'person@example.test',
  active: true,
})
const info = (s, planId) => ({ company: company(s), username: name(s), password, planId })
const qr = (sub) => sub.quotas.find((i) => i.resource === 'QR_CODE')
const member = (s, role) => ({ username: name(s), name: name(s), password, role })

await session().request('/auth/me', 'GET', undefined, 401)
const op = await login('platform')
await op(plans, 'POST', template('bad', 1), 403, true)
await op(plans, 'POST', template('bad', -1), 400)
await op(plans, 'POST', { ...template('bad', 1), admins: 0 }, 400)
await op('/products', 'GET', undefined, 403)
pass('authentication, CSRF, role and quota input checks')

const tmp = (await op(plans, 'POST', template('unused', 5))).id
await op(plans + '/' + tmp, 'DELETE')
await op(plans + '/' + tmp, 'GET', undefined, 404)
const basic = (await op(plans, 'POST', template('basic', 2))).id
const pro = (await op(plans, 'POST', template('pro', 5, 3))).id
const a = (await op(tenants, 'POST', info('a', basic))).id
const change = (planId) => op(tenants + '/' + a + '/subscription', 'PUT', { planId })
await op(tenants, 'POST', { ...info('rollback', basic), username: name('a') }, 409)
assert(!(await op(tenants)).some((t) => t.code === name('rollback')))
pass('unused plan deletion and atomic onboarding rollback')

const A = await login(name('a'))
const state = async () => qr(await A('/subscription'))
await op(plans + '/' + basic, 'PUT', template('basic', 5))
const b = (await op(tenants, 'POST', info('b', basic))).id
assert.equal((await state()).cap, 2)
assert.equal(qr(await op(tenants + '/' + b + '/subscription')).cap, 5)
await change(basic)
assert.equal((await state()).cap, 5)
await op(plans + '/' + basic, 'PUT', template('basic', 2))
await change(basic)
assert.equal((await state()).cap, 2)
pass('existing subscription snapshot, new subscriber and explicit refresh')

const B = await login(name('b'))
const adminId = (await A('/members'))[0].id
await A('/members/' + adminId, 'PATCH', { active: false, role: 'ADMIN' }, 409)
await A('/members', 'POST', member('secondadmin', 'ADMIN'), 409)
const ed = (await A('/members', 'POST', member('edit', 'EDITOR'))).id
const viewerId = (await A('/members', 'POST', member('view', 'VIEWER'))).id
await A('/members', 'POST', member('overflow', 'EDITOR'), 409)
const view = await login(name('view'))
const ed1 = await login(name('edit')),
  ed2 = await login(name('edit'))
const product = (await ed1('/products', 'POST', { name: 'Sample', sku: 'A01' })).id
const path = '/products/' + product + '/codes'
await view(path, 'POST', undefined, 403)
await B('/products/' + product, 'GET', undefined, 404)
await B(path, 'POST', undefined, 404)
await B('/members/' + ed, 'PATCH', { active: false, role: 'EDITOR' }, 404)
assert.equal((await B('/products')).length, 0)
await A('/products', 'POST', { sku: 'FAKE', name: 'Other', tenantId: b }, 400)
pass('last admin, seat caps, cross-tenant and read-only restrictions')

const first = await ed1(path, 'POST')
const result = await Promise.all([ed1(path, 'POST', undefined, 0), ed2(path, 'POST', undefined, 0)])
assert.deepEqual(result.sort(), [200, 409])
assert.equal((await A(path)).length, 2)
assert.equal((await state()).remaining, 0)
await B('/codes/' + first.id + '/void', 'POST', undefined, 404)
pass('two independent sessions compete for one slot: 200 and 409')

await change(pro)
const third = await ed1(path, 'POST')
assert.equal((await state()).used, 3)
await change(basic)
assert.deepEqual(await state(), { resource: 'QR_CODE', cap: 2, used: 3, remaining: 0, over: 1 })
assert.equal((await A(path)).filter((c) => c.active).length, 3)
assert.equal((await A(path, 'POST', undefined, 409)).code, 'QUOTA_EXCEEDED')
await A('/members/' + viewerId, 'PATCH', { active: false, role: 'VIEWER' })
await view('/products', 'GET', undefined, 401)
await A('/members', 'POST', member('other', 'EDITOR'))
await A('/members/' + viewerId, 'PATCH', { active: true, role: 'VIEWER' }, 409)
await A('/members/' + ed, 'PATCH', { active: true, role: 'VIEWER' })
await ed1(path, 'POST', undefined, 403)
pass('downgrade 3/2 preserves codes, independent seats, old sessions rechecked')

for (let i = 0; i < 2; i++) await A('/codes/' + first.id + '/void', 'POST')
assert.equal((await state()).used, 2)
await A(path, 'POST', undefined, 409)
await A('/codes/' + third.id + '/void', 'POST')
await A(path, 'POST')
assert.equal((await state()).used, 2)
pass('idempotent release, full boundary and recovery')

await change(pro)
const [mutated, issued] = await Promise.all([change(basic), A(path, 'POST', undefined, 0)])
assert([200, 409].includes(issued))
assert.equal((await state()).used, issued === 200 ? 3 : 2)
assert.equal((await state()).cap, 2)
await A(path, 'POST', undefined, 409)
pass('concurrent plan change and creation remain consistent')

assert.equal((await op(plans + '/' + basic, 'DELETE')).retired, true)
await op(tenants, 'POST', info('retired', basic), 409)
assert.equal((await state()).cap, 2)
await op(tenants + '/' + a, 'PATCH', { ...company('a'), active: false })
await A('/products', 'GET', undefined, 401)
await op(tenants + '/' + a, 'PATCH', company('a'))
await op('/auth/logout', 'POST', undefined, 204)
await op('/auth/me', 'GET', undefined, 401)
pass('retired plans, tenant suspension and logout')
console.log('All ' + count + ' groups passed. Test tenant: ' + name('a'))
