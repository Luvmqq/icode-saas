// Run against a disposable local Compose instance with demo.enabled=true.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const port = Number(process.env.TEST_PORT || '18081')
assert.ok(Number.isInteger(port) && port > 0 && port < 65536)
const endpoint = 'http://127.0.0.1:' + port + '/api'
const suffix = randomUUID().slice(0, 8)
const staffPassword = randomUUID()
const prefix = '/v2/flow'
async function login(username, password = process.env.DEMO_PASSWORD || 'iCode2026!') {
  let cookie = '',
    csrf = ''
  async function request(route, body, status = 200, method = body ? 'POST' : 'GET') {
    const url = /^\/(members|auth|v2)/.test(route) ? route : prefix + route
    const headers = { cookie, 'X-CSRF-TOKEN': csrf }
    const form = body instanceof URLSearchParams
    if (body && !form) headers['Content-Type'] = 'application/json'
    const r = await fetch(endpoint + url, {
      headers,
      method,
      body: form ? body : body && JSON.stringify(body),
      redirect: 'manual',
    })
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
    const raw = await r.text()
    assert.equal(r.status, status, username + ' ' + method + ' ' + route + ' ' + raw.slice(0, 120))
    return raw ? JSON.parse(raw) : null
  }
  csrf = (await request('/auth/csrf')).token
  await request('/auth/login', new URLSearchParams({ username, password }), 204)
  csrf = (await request('/auth/csrf')).token
  const profile = await request('/auth/me')
  return Object.assign(request, { profile })
}
const [admin, other] = await Promise.all([login('admin'), login('admin_b')])
const stocktakes = '/stocktakes'
const name = '盘点仓 ' + suffix
const target = (await admin('/sites', { name, region: '江苏省南京市', shop: false, shopId: 0 })).id
const original = (await admin('/context')).warehouses.find(
  (w) => w.tenant_id === admin.profile.tenantId && w.id !== target,
).id
const batch = (await admin('/v2/print/catalog')).batches.find((b) => b.sku === 'SY-001')
const print = '/v2/print/orders'
const { id: job } = await admin(print, {
  batchId: batch.id,
  units: 4,
  cartons: 1,
  pallets: 1,
  site: 'http://127.0.0.1:' + port,
  requestKey: randomUUID(),
})
let labels
for (let i = 0; i < 90; i++) {
  const data = await admin(print + '/' + job)
  if (data.status === 'READY') {
    labels = data.labels
    break
  }
  await new Promise((r) => setTimeout(r, 400))
}
assert.equal(labels.length, 6)
await admin(print + '/' + job + '/export', { format: 'PDF', start: 1, count: 6 })
await admin(print + '/' + job + '/deliver', { lost: [] })
const [c1, c2, c3, c4, carton, pallet] = labels.map((l) => l.token)
const scope = { warehouseId: target, makerId: admin.profile.tenantId, note: '季度盘点' }
const act = (path, codes, parent) => admin(path, { warehouseId: target, codes, parent })
const units = [c1, c2, c3, c4].join('\n')
await act('/inbound', units)
await act('/pack', c1 + '\n' + c2, carton)
await act('/pack', carton, pallet)
const options = await admin(stocktakes)
assert.equal(options.options.find((o) => o.warehouse_id === target).qty, 4)
await other(stocktakes, scope, 404)
const count = await admin(stocktakes, scope)
const url = stocktakes + '/' + count.id
assert.equal((await admin(url)).total, 4)
await other(url, null, 404)
await admin(stocktakes, { ...scope, makerId: 0 }, 409)
const employee = {
  username: 'cnt_' + suffix,
  password: staffPassword,
  name: '仓管 ' + suffix,
  role: 'VIEWER',
}
const member = (await admin('/members', employee)).id
const newRole = (w, label) =>
  admin('/v2/portal/roles', {
    name: label + suffix,
    actions: ['flow.read', 'flow.write'],
    maker: 0,
    warehouse: w,
    shop: 0,
    department: '',
  })
const allowed = await newRole(target, '盘点仓管 '),
  limited = await newRole(original, '原仓仓管 ')
const assign = (role) => admin('/v2/portal/assign', { member, roles: [role.id], department: '', job: '' })
try {
  await assign(limited)
  const agent = await login(employee.username, employee.password)
  await agent(url, null, 403)
  assert.equal(
    (await agent(stocktakes)).records.some((c) => c.id === count.id),
    false,
  )
  await assign(allowed)
  assert.equal((await agent(url + '/scan', { codes: pallet })).count, 2)
  assert.deepEqual(await agent(url + '/scan', { codes: carton }), { count: 0, repeated: 2 })
  await agent(url + '/scan', { codes: c1 + '\n' + carton }, 409)
  await agent(url + '/submit', { missing: 3, reason: '过期确认' }, 409)
  const submit = { missing: 2, reason: '两件待核对' }
  assert.equal((await agent(url + '/submit', submit)).isolated, 2)
  await agent(url + '/submit', submit, 409)
  await agent(url + '/review', { action: 'FOUND', codes: c3, reason: '找回' }, 403)
  await other(url + '/review', { action: 'FOUND', codes: c3, reason: '跨租户' }, 404)
  console.log('PASS 1  盘点范围隔离、整托整箱核对、重复扫码去重、过期提交和越权复核拒绝')
} finally {
  await admin('/members/' + member, { role: 'VIEWER', active: false }, 200, 'PATCH')
}
const detail = await admin(url)
assert.equal(detail.state, 'REVIEW')
assert.equal(detail.held, 2)
assert.equal(detail.matched, 2)
await admin('/sale', { warehouseId: target, codes: c3, note: '不能销售' }, 409)
await admin('/pack', { warehouseId: target, codes: c4, parent: carton }, 409)
await admin(url + '/review', { action: 'FOUND', codes: carton, reason: '必须验单品' }, 409)
const hold = await admin(url + '?q=' + c4 + '&state=HOLD')
assert.equal(hold.lines.length, 1)
await admin(url + '/review', { action: 'FOUND', codes: c3, reason: '已核实货架' }, 200)
await admin(url + '/review', { action: 'LOST', items: [hold.lines[0].item_id], reason: '清点时缺失' }, 200)
assert.equal((await admin(url)).state, 'CLOSED')
assert.equal((await admin(url)).lost, 1)
await admin('/sale', { warehouseId: target, codes: c4, note: '已盘亏' }, 409)
await admin(url + '/review', { action: 'FOUND', codes: c4, reason: '在盘亏货架找回' }, 200)
await admin(url + '/review', { action: 'FOUND', codes: c4, reason: '重复入账' }, 409)
const finished = await admin(url)
assert.equal(finished.lost, 0)
assert.equal(finished.found, 2)
assert.equal(finished.log.filter((l) => l.action === '找回恢复').length, 2)
assert.equal((await admin('/stock?warehouse=' + target)).filter((s) => s.state === 'AVAILABLE').length, 4)
console.log('PASS 2  差异隔离、防止销售出库、单品找回、盘亏审批、结案后核验找回及日志')
const next = stocktakes + '/' + (await admin(stocktakes, scope)).id
await admin(next + '/scan', { codes: units })
await act('/unpack', pallet, pallet)
await admin(next + '/submit', { missing: 0, reason: '中途发生拆包' }, 409)
await admin(next + '/cancel', { reason: '重新盘点', missing: 0 })
const final = stocktakes + '/' + (await admin(stocktakes, scope)).id
await admin(final + '/scan', { codes: units })
assert.equal((await admin(final + '/submit', { missing: 0, reason: '全部已核对' })).isolated, 0)
assert.equal((await admin(final)).state, 'CLOSED')
console.log('PASS 3  快照变化阻断调账、取消重盘、无差异结案')
