// Local, disposable commercial test data only. Requires seeded commercial roles and a separate worker.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const base = 'http://127.0.0.1:' + (process.env.TEST_PORT || '18191')
async function login(name, password = process.env.DEMO_PASSWORD || 'iCode2026!') {
  let cookie = '',
    token = ''
  const call = async (path, method = 'GET', body, status = 200) => {
    const headers = { cookie, 'X-CSRF-TOKEN': token }
    if (body && !(body instanceof URLSearchParams)) headers['Content-Type'] = 'application/json'
    const res = await fetch(
      base + '/api/' + (/^(auth|members|v2)\b/.test(path) ? '' : 'v2/reports/') + path,
      {
        method,
        headers,
        body: body instanceof URLSearchParams ? body : JSON.stringify(body),
        redirect: 'manual',
      },
    )
    const set = res.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]
    const text = await res.text()
    assert.equal(res.status, status, method + ' ' + path + ' ' + (res.ok ? '' : text.slice(0, 200)))
    return text ? JSON.parse(text) : null
  }
  token = (await call('auth/csrf')).token
  await call('auth/login', 'POST', new URLSearchParams({ username: name, password }), 204)
  token = (await call('auth/csrf')).token
  return call
}

const owner = await login('owner'),
  admin = await login('admin'),
  other = await login('admin_b')
const dealer = await login('dealer'),
  shop = await login('shop1'),
  viewer = await login('viewer')
await viewer('catalog', 'GET', undefined, 403)
await owner('query', 'POST', { topic: 'stock' }, 403)
await admin('rebuild', 'POST', {}, 403)
await admin('query', 'POST', { topic: 'cash' }, 403)
await admin('query', 'POST', { topic: 'store' }, 403)
await dealer('query', 'POST', { topic: 'scans' }, 403)
await shop('query', 'POST', { topic: 'risk' }, 403)
const rebuild = (await owner('catalog')).clock.rebuilt
await owner('rebuild', 'POST', {})
console.log('PASS platform and tenant report boundaries')
for (const [name, call] of Object.entries({ owner, admin, dealer, shop })) {
  const c = await call('catalog')
  assert(c.topics.length)
  for (const t of c.topics) {
    const r = await call('query', 'POST', { topic: t.key })
    assert.equal(r.topic, t.key)
    assert(r.count >= r.rows.length)
    assert(
      !r.rows.some((x) =>
        Object.keys(x).some((f) => /secret|password|token|contact|mobile|holder|voucher/.test(f)),
      ),
    )
  }
  const board = await call('summary')
  assert.equal(Object.keys(board.data).length, c.topics.length)
  assert(board.clock.synced, 'worker has not completed the first report refresh')
  console.log('PASS ' + name + ' ' + c.topics.length + ' projections, dashboard')
}
const filtered = await admin('query', 'POST', { topic: 'print', search: 'DEMO-001' })
assert(filtered.rows.length && filtered.rows.every((r) => r.category === 'DEMO-001'))
const ref = await admin('downloads', 'POST', { kind: 'XLSX', filter: { topic: 'print' } })
await other('downloads/' + ref.id, 'POST', {}, 404)
const xlsx = await admin('downloads/' + ref.id, 'POST')
assert(xlsx.rows.length)
await admin('downloads/' + ref.id, 'POST', {}, 404)
const name = '验收大屏-' + randomUUID()
const body = { name, shared: true, tiles: [{ metric: 'print', chart: 'bar', height: 1, width: 2 }] }
const { id } = await admin('boards', 'POST', body)
assert(!(await other('boards')).some((b) => b.id === id))
await admin('boards', 'POST', { ...body, id, version: 1, shared: false })
await admin('boards', 'POST', { ...body, id, version: 1 }, 409)
await admin(
  'boards',
  'POST',
  { name, shared: true, tiles: [{ metric: 'cash', chart: 'bar', height: 1, width: 2 }] },
  403,
)
await admin('boards/' + id, 'DELETE')
console.log('PASS download scope and single-use grant, layout publish, draft, stale version and deletion')

const org = await dealer('v2/portal/org')
const maker = (await admin('auth/me')).tenantId
const role = {
  name: '仓库报表 ' + randomUUID().slice(0, 8),
  actions: ['report.read', 'report.export', 'flow.read', 'print.read'],
  maker,
  warehouse: org.warehouses[0].id,
  department: '',
  shop: 0,
}
const grant = await dealer('v2/portal/roles', 'POST', role)
const staff = {
  name: '报表验收',
  username: 'reports_' + randomUUID().slice(0, 10),
  password: randomUUID(),
  role: 'VIEWER',
}
const member = (await dealer('members', 'POST', staff)).id
try {
  await dealer('v2/portal/assign', 'POST', { member, department: '', job: '', roles: [grant.id] })
  const user = await login(staff.username, staff.password)
  const stock = await user('query', 'POST', { topic: 'stock' })
  const makerName = (await admin('auth/me')).tenant
  assert(stock.rows.every((row) => row.note.includes(makerName) && row.note.includes(org.warehouses[0].name)))
  assert.equal((await user('query', 'POST', { topic: 'print' })).count, 0)
  assert.equal((await user('summary?metrics=print')).data.print.total, 0)
  await user('v2/print/catalog', 'GET', undefined, 403)
  const download = await user('downloads', 'POST', { kind: 'PDF', filter: { topic: 'stock' } })
  await dealer('v2/portal/roles', 'POST', { ...role, id: grant.id, actions: ['report.read', 'flow.read'] })
  await user('downloads/' + download.id, 'POST', {}, 403)
} finally {
  await dealer('members/' + member, 'PATCH', { role: 'VIEWER', active: false })
}
console.log('PASS warehouse and maker scope, download permission revoked after request')
for (let i = 0; i < 40; i++) {
  const current = (await owner('catalog')).clock
  if (!current.requested && current.rebuilt !== rebuild) break
  await new Promise((resolve) => setTimeout(resolve, 1000))
}
const now = (await owner('catalog')).clock
assert(!now.requested && now.rebuilt !== rebuild, 'worker did not complete manual rebuild')
const totals = await admin('query', 'POST', { topic: 'print', category: '' })
assert.equal(totals.consistent, true)
console.log('PASS manual report rebuild and reconciliation')
