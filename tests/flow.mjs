// Disposable local Compose instance only. Uses fresh batches and print orders for each run.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const suffix = randomUUID().slice(0, 8)
const port = Number(process.env.TEST_PORT || '18081')
assert.ok(Number.isInteger(port) && port > 0 && port < 65536)
const host = 'http://127.0.0.1:' + port
const pwd = process.env.DEMO_PASSWORD || 'iCode2026!'
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const login = async (username, password = pwd) => {
  let cookie = '',
    csrf = ''
  async function request(path, body, expected = 200, method = body ? 'POST' : 'GET') {
    const form = body instanceof URLSearchParams
    const headers = { Cookie: cookie, 'X-CSRF-TOKEN': csrf }
    if (body && !form) headers['Content-Type'] = 'application/json'
    const r = await fetch(
      host +
        '/api' +
        (path.startsWith('/auth/') || path.startsWith('/v2/') || path.startsWith('/members')
          ? ''
          : '/v2/flow') +
        path,
      {
        method,
        body: form ? body : body && JSON.stringify(body),
        headers,
        redirect: 'manual',
      },
    )
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
    const raw = await r.text()
    if (expected) assert.equal(r.status, expected, username + ' ' + path + ' ' + raw.slice(0, 180))
    else return r.status
    return raw ? JSON.parse(raw) : null
  }
  csrf = (await request('/auth/csrf')).token
  await request('/auth/login', new URLSearchParams({ username, password }), 204)
  csrf = (await request('/auth/csrf')).token
  const c = await request('/context')
  return Object.assign(request, {
    id: c.tenant.id,
    ctx: c,
    site: c.warehouses.find((x) => x.tenant_id === c.tenant.id).id,
  })
}
async function labels(user, sku, units, cartons, pallets) {
  const base = '/v2/print',
    orders = base + '/orders'
  let batchId
  if (units) {
    const product = (await user(base + '/catalog')).products.find((p) => p.sku === sku)
    batchId = (
      await user(base + '/batches', {
        productId: product.id,
        batchNo: 'FLOW-' + suffix,
        producedOn: '2026-04-02',
      })
    ).id
  }
  const order = await user(orders, { requestKey: randomUUID(), batchId, units, cartons, pallets, site: host })
  const url = orders + '/' + order.id
  let job
  for (let k = 0; k < 100; k++) {
    job = await user(url)
    if (job.status === 'READY') break
    await pause(400)
  }
  assert.equal(job.status, 'READY')
  await user(url + '/export', { start: 1, count: job.quantity, format: 'PDF' })
  await user(url + '/deliver', { lost: [] })
  const tokens = (kind) => job.labels.filter((l) => l.kind === kind).map((l) => l.token)
  const codes = tokens('UNIT'),
    box = tokens('CARTON')[0],
    pallet = tokens('PALLET')[0]
  if (units) {
    const body = { warehouseId: user.site, codes: codes.join('\n') }
    assert.equal((await user('/inbound', body)).count, units)
    assert.equal((await user('/pack', { ...body, parent: box })).count, units)
  }
  return { codes, box, pallet, batchId }
}
const [A, B, D, S, T] = await Promise.all(
  ['admin', 'admin_b', 'dealer', 'shop1', 'shop2'].map((name) => login(name)),
)
const [a, b, d] = await Promise.all([
  labels(A, 'SY-001', 10, 1, 0),
  labels(B, 'YC-001', 8, 1, 0),
  labels(D, '', 0, 1, 1),
])
const ship = (u, v, codes, kind = 'SHIP', status = 200) =>
  u('/shipments', { codes, warehouseId: u.site, destinationId: v.site, kind }, status)
const receive = (u, id, codes = '', state = 'RECEIVED', status = 200) =>
  u('/shipments/' + id + '/receive', { codes, state, reason: state === 'RECEIVED' ? '' : '到货核验' }, status)
const track = (u, code, status = 200) => u('/trace?q=' + encodeURIComponent(code), null, status)
await track(A, b.box, 404)
await ship(A, D, a.codes[0], 'SHIP', 409)
const x = await ship(A, D, a.box),
  y = await ship(B, D, b.box)
await receive(S, x.id, '', 'RECEIVED', 404)
const [k, kb] = await Promise.all([login('keeper'), login('keeper_b')])
await receive(k, x.id)
assert.equal((await k('/shipments/' + y.id)).length, 8)
await receive(k, y.id, '', 'RECEIVED', 403)
await receive(kb, y.id)
const mixedCount = { warehouseId: D.site, makerId: 0, note: '混仓授权检查' }
await k('/stocktakes', mixedCount, 403)
await k('/stocktakes', { ...mixedCount, makerId: B.id }, 403)
const draft = (await k('/stocktakes', { ...mixedCount, makerId: A.id })).id
const checkUrl = '/stocktakes/' + draft
try {
  assert.equal((await k(checkUrl + '/scan', { codes: a.box })).count, 10)
  await k(checkUrl + '/scan', { codes: b.box }, 403)
} finally {
  await k(checkUrl + '/cancel', { reason: '授权检查完毕', missing: 0 })
}
console.log('PASS 同一仓管对松屿可签收，对云川只读，另一仓管可签收云川')
await receive(D, x.id, '', 'RECEIVED', 409)
assert.equal((await track(D, a.box)).items.length, 10)
assert.equal((await track(A, 'FLOW-' + suffix)).items.length, 10)
assert.equal((await track(B, 'FLOW-' + suffix)).items.length, 8)
assert.equal((await track(D, 'FLOW-' + suffix)).items.length, 18)
console.log('PASS 1  印刷交付、分厂入库、整箱交接、防重复与越权签收')
for (const batch of [a, b]) await D('/unpack', { warehouseId: D.site, codes: batch.box, parent: batch.box })
await D('/pack', { warehouseId: D.site, codes: [a.codes[0], b.codes[0]].join('\n'), parent: d.box }, 409)
const more = await labels(D, '', 0, 1, 0)
for (const [batch, box] of [
  [a, d.box],
  [b, more.box],
])
  await D('/pack', { warehouseId: D.site, codes: batch.codes.join('\n'), parent: box })
assert.equal(
  (await D('/pack', { warehouseId: D.site, codes: [d.box, more.box].join('\n'), parent: d.pallet })).count,
  18,
)
assert.equal((await track(A, d.pallet)).items.length, 10)
assert.equal((await track(B, d.pallet)).items.length, 8)
assert.equal((await track(D, d.pallet)).items.length, 18)
const p = await ship(D, S, d.pallet)
assert.equal((await S('/shipments/' + p.id)).length, 18)
assert.ok((await S('/shipments?inbound=true')).some((r) => r.id === p.id && r.total === 18))
const unitRole = (maker, write) =>
  S('/v2/portal/roles', {
    name: '收货 ' + suffix + '-' + maker,
    actions: write ? ['flow.read', 'flow.write'] : ['flow.read'],
    maker,
    warehouse: S.site,
    shop: 0,
    department: '',
  })
const writeA = await unitRole(A.id, true),
  readB = await unitRole(B.id, false)
const staff = {
  name: '收货测试 ' + suffix,
  username: 'rcv_' + suffix,
  password: randomUUID(),
  role: 'VIEWER',
}
const member = (await S('/members', staff)).id
const assign = (roles) => S('/v2/portal/assign', { member, department: '', job: '', roles })
try {
  await assign([writeA.id, readB.id])
  const employee = await login(staff.username, staff.password)
  assert.equal((await employee('/shipments/' + p.id)).length, 18)
  await receive(employee, p.id, d.pallet, 'RECEIVED', 403)
  await receive(employee, p.id, more.box, 'RECEIVED', 403)
  await assign([writeA.id])
  const restricted = await employee('/shipments/' + p.id)
  assert.equal(restricted.length, 10)
  assert.ok(restricted.every((r) => r.state === 'TRANSIT' && r.maker_id === A.id))
  assert.equal((await employee('/shipments?inbound=true')).find((r) => r.id === p.id).total, 10)
} finally {
  await S('/members/' + member, { role: 'VIEWER', active: false }, 200, 'PATCH')
}
console.log('PASS 2  跨厂家混箱拦截、混托、逐厂可见范围、原包装清单')
await receive(S, p.id, a.codes[0], 'CHECK')
await receive(S, p.id, a.codes[1], 'REFUSED')
await receive(S, p.id, a.codes.slice(2, 4).join('\n'), 'SHORT')
await receive(S, p.id, more.box)
assert.equal((await receive(S, p.id)).count, 6)
let stock = await S('/stock?q=FLOW-' + suffix)
assert.equal(stock.filter((s) => s.state === 'AVAILABLE').length, 14)
assert.equal(stock.filter((s) => s.state === 'CHECK').length, 1)
const issues = (await S('/cases')).filter((c) => c.shipment_id === p.id)
assert.equal(issues.length, 4)
const act = (u, c, action, code) => u('/cases/' + c.id, { action, code, result: '核实完成' })
await act(
  S,
  issues.find((c) => c.kind === 'CHECK'),
  'PASS',
)
const short = issues.find((c) => c.kind === 'SHORT')
const token = (await S('/shipments/' + p.id)).find((l) => l.item_id === short.item_id).token
await act(S, short, 'RECEIVE', token)
console.log('PASS 3  短少、待检、拒收、补收及差异处理')
const ret = await ship(S, D, a.codes[0], 'RETURN')
await receive(D, ret.id)
const pending = (await D('/cases')).find((c) => c.shipment_id === ret.id)
assert.equal(pending.kind, 'CHECK')
await act(D, pending, 'PASS')
const policy = {
  dealerId: D.id,
  productId: A.ctx.batches.find((b) => b.id === a.batchId)?.product_id || 0,
  mode: 'APPROVE',
  region: '江苏省',
  threshold: 3,
  hours: 24,
}
await A('/policies', policy)
const held = await ship(D, T, a.codes[0])
assert.equal(held.state, 'HELD')
await D('/shipments/' + held.id + '/release', {}, 409)
const warning = (await A('/regions')).warnings.find((w) => w.shipment_id === held.id)
await B('/warnings/' + warning.id, { decision: 'APPROVED', result: '异厂禁止审批' }, 404)
await A('/warnings/' + warning.id, { decision: 'APPROVED', result: '仅本单批准' })
await D('/shipments/' + held.id + '/release', {})
await receive(T, held.id)
console.log('PASS 4  退回后检验、跨区暂停、审批、放行、到货')
const recall = await A('/recalls', { batchId: a.batchId, notice: '测试批次暂停流通', contact: '厂家客服' })
await T('/sale', { warehouseId: T.site, codes: a.codes[0], note: 'sale-test' }, 409)
assert.ok((await track(T, a.codes[0])).items[0].recalled)
await A('/recalls/' + recall.id + '/close', {})
await T('/sale', { warehouseId: T.site, codes: a.codes[0], note: 'sale-test' })
await T('/sale', { warehouseId: T.site, codes: a.codes[0], note: 'sale-test' }, 409)
console.log('PASS 5  批次召回、解除、销售登记与重复扣库存保护')
