// Disposable local test project only. Creates isolated tenants and an employee.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
const port = process.env.TEST_PORT || '18191'
assert.match(port, /^\d+$/)
const base = 'http://127.0.0.1:' + port + '/api'
const tag = randomUUID().slice(0, 8)
const invite = '/v2/activation/tenants'
const activate = '/v2/public/activate'
const transfer = '/v2/activation/transfer'
const demoPassword = process.env.DEMO_PASSWORD || 'iCode2026!'

async function session(username, password = demoPassword, expectedLogin = 204) {
  let cookie = '',
    csrf = ''
  async function call(path, payload, expected = 200, method = payload ? 'POST' : 'GET') {
    const form = payload instanceof URLSearchParams
    const headers = { Cookie: cookie, 'X-CSRF-TOKEN': csrf }
    if (payload && !form) headers['Content-Type'] = 'application/json'
    const r = await fetch(base + path, {
      method,
      headers,
      body: form ? payload : payload && JSON.stringify(payload),
      redirect: 'manual',
    })
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
    const raw = await r.text()
    if (!expected) return r.status
    assert.equal(
      r.status,
      expected,
      method + ' ' + path + ' ' + r.status + ' ' + (r.ok ? '' : raw.slice(0, 100)),
    )
    return raw ? JSON.parse(raw) : null
  }
  csrf = (await call('/auth/csrf')).token
  if (username) {
    await call('/auth/login', new URLSearchParams({ username, password }), expectedLogin)
    csrf = (await call('/auth/csrf')).token
  }
  return call
}

const platform = await session('platform')
const visitor = await session()
const different = await session('admin_b')
const plan = (n) =>
  platform('/platform/plans', {
    name: '激活验收' + tag + '-' + n,
    qr: 2,
    employees: n,
    admins: 1,
    active: true,
  })
const { id: planId } = await plan(1)
const { id: limited } = await plan(0)
const company = (code) => ({
  name: code,
  code,
  contact: '验收管理员',
  email: 'account@example.test',
  active: true,
  kind: 'MAKER',
})
const username = 'activate_' + tag,
  password = randomUUID()
const body = { username, company: company(username), planId }
await different(invite, body, 403)
const first = await platform(invite, body)
const tenant = '/platform/tenants/' + first.id
assert.match(first.token, /^[a-zA-Z0-9_-]{43}$/)
assert(Date.parse(first.expiresAt) > Date.now())
assert((await platform(tenant)).pending_activation)
assert(!JSON.stringify(await platform(invite)).includes(first.token))
await session(username, password, 401)
const renew = () => platform(invite + '/' + first.id + '/renew', {})
let fresh = await renew()
assert.notEqual(fresh.token, first.token)
await visitor(activate, { token: first.token, password }, 409)
await visitor(activate, { token: fresh.token, password: 'short' }, 400)
if (process.env.ACTIVATION_TEST_EXPIRY === '1') {
  assert.equal(port, '18191')
  assert(Number.isSafeInteger(first.id))
  const sql = `UPDATE admin_activation a JOIN tenant t ON t.id=a.tenant_id
    SET a.expires_at=UTC_TIMESTAMP()-INTERVAL 1 SECOND
    WHERE t.id=${first.id} AND t.code='${username}' AND a.used_at IS NULL;
    SELECT ROW_COUNT();`
  const rows = execFileSync(
    'docker',
    ['exec', '-i', 'icode-v2-db-1', 'sh', '-c', 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -N -B -uicode icode'],
    { encoding: 'utf8', input: sql },
  ).trim()
  assert.equal(rows, '1')
  await visitor(activate, { token: fresh.token, password }, 409)
  fresh = await renew()
  console.log('PASS 到期拒绝与重新签发')
}
await platform(tenant, { ...body.company, active: false }, 200, 'PATCH')
await visitor(activate, { token: fresh.token, password }, 409)
await platform(tenant, body.company, 200, 'PATCH')
const payload = { token: fresh.token, password }
const secondVisitor = await session()
const responses = await Promise.all([visitor(activate, payload, 0), secondVisitor(activate, payload, 0)])
assert.deepEqual(responses.sort(), [200, 409])
await visitor(activate, payload, 409)
assert(!(await platform(tenant)).pending_activation)
await platform(invite + '/' + first.id + '/renew', {}, 409)
const manual = 'manual_' + tag
const existing = await platform('/platform/tenants', {
  company: company(manual),
  planId,
  username: manual,
  password,
})
await platform(invite + '/' + existing.id + '/renew', {}, 409)
await session(manual, password)
console.log('PASS 待激活禁登录、重发失效、停用拦截、并发仅一次、手工开通兼容、已开通不能重置')

const admin = await session(username, password)
const replacement = 'replacement_' + tag
const add = (role, name) => admin('/members', { username: name, name, password, role })
await admin('/members', { username: 'more_' + tag, name: '超额管理员', password, role: 'ADMIN' }, 409)
const { id: member } = await add('EDITOR', replacement)
const employee = await session(replacement, password)
const handover = { member, password, confirmed: true }
await employee(transfer, handover, 403)
await admin(transfer, { ...handover, confirmed: false }, 400)
await admin(transfer, { ...handover, password: 'wrong' }, 403)
await admin(transfer, { ...handover, member: (await different('/auth/me')).id }, 404)
await admin('/members/' + member, { role: 'EDITOR', active: false }, 200, 'PATCH')
await admin(transfer, handover, 404)
await admin('/members/' + member, { role: 'EDITOR', active: true }, 200, 'PATCH')
await platform(tenant + '/subscription', { planId: limited }, 200, 'PUT')
await admin(transfer, handover, 409)
assert.equal((await admin('/auth/me')).role, 'ADMIN')
assert.equal((await employee('/auth/me')).role, 'EDITOR')
await platform(tenant + '/subscription', { planId }, 200, 'PUT')
console.log('PASS 权限、本人密码、明确确认、跨企业与停用员工、超额交接回滚')

const concurrent = await session(username, password)
const swapped = await Promise.all([admin(transfer, handover, 0), concurrent(transfer, handover, 0)])
assert.deepEqual(swapped.sort(), [200, 403])
assert.equal((await admin('/auth/me')).role, 'VIEWER')
await admin('/members', null, 403)
assert.equal((await employee('/auth/me')).role, 'ADMIN')
const seats = (await employee('/subscription')).quotas.filter((q) => q.resource.endsWith('_SEAT'))
assert.equal(seats.length, 2)
assert(seats.every((q) => q.used === 1 && q.cap === 1 && q.over === 0))
const audit = await employee('/v2/portal/audit')
for (const action of ['ADMIN_INVITE', 'ADMIN_INVITE_RENEW', 'ADMIN_ACTIVATE', 'ADMIN_TRANSFER'])
  assert(audit.some((event) => event.action === action))
assert(!JSON.stringify(audit).includes(fresh.token))
assert(!JSON.stringify(audit).includes(password))
console.log('PASS 双席位满额原子交接、防重复、现有会话权限切换与审计')
