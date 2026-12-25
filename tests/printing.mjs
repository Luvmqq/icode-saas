// Local, disposable commercial test data only. Requires the worker, printer, admin, admin_b and viewer.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const base = 'http://127.0.0.1:' + (process.env.TEST_PORT || '18191')
async function login(name) {
  let cookie = '',
    token = ''
  const call = async (path, method = 'GET', body, status = 200) => {
    const headers = { cookie, 'X-CSRF-TOKEN': token }
    if (body && !(body instanceof URLSearchParams)) headers['Content-Type'] = 'application/json'
    const res = await fetch(base + '/api/' + (/^(auth|v2)\//.test(path) ? '' : 'v2/print/') + path, {
      method,
      headers,
      body: body instanceof URLSearchParams ? body : JSON.stringify(body),
      redirect: 'manual',
    })
    const set = res.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]
    const text = await res.text()
    assert.equal(res.status, status, method + ' ' + path + ' ' + (res.ok ? '' : text.slice(0, 200)))
    return text ? JSON.parse(text) : null
  }
  token = (await call('auth/csrf')).token
  if (!name) return call
  await call(
    'auth/login',
    'POST',
    new URLSearchParams({ username: name, password: process.env.DEMO_PASSWORD || 'iCode2026!' }),
    204,
  )
  token = (await call('auth/csrf')).token
  return call
}
const admin = await login('admin'),
  staff = await login('printer'),
  other = await login('admin_b'),
  viewer = await login('viewer')
await viewer('catalog', 'GET', undefined, 403)
const catalog = await staff('catalog')
const demo = catalog.batches.find((b) => b.batchNo === 'DEMO-001' && b.mode === 'INNER')
assert.ok(demo)
const iso = (offset) => new Date(Date.now() + 86400000 * offset).toISOString().slice(0, 10)
const batch = await staff('batches', 'POST', {
  productId: demo.productId,
  batchNo: 'PRINT-' + randomUUID(),
  producedOn: iso(-1),
})
const layout = {
  width: 70,
  height: 40,
  paper: 'A4',
  margin: 7,
  gap: 2,
  parts: [{ type: 'qr', x: 2, y: 2, w: 28, h: 28 }],
}
await staff(
  'templates',
  'POST',
  {
    name: '错误模板',
    layout: { ...layout, parts: [...layout.parts, { type: 'name', x: 2, y: 1, w: 6, h: 4 }] },
  },
  400,
)
const template = (await staff('templates', 'POST', { name: '样张-' + randomUUID(), layout })).id
await other('templates/' + template, 'DELETE', undefined, 404)
const order = {
  site: base,
  requestKey: randomUUID(),
  units: 3,
  cartons: 1,
  pallets: 1,
  batchId: batch.id,
  templateId: template,
}
await other('orders', 'POST', order, 404)
const before = await staff('balances')
const [{ id }, copy] = await Promise.all([staff('orders', 'POST', order), staff('orders', 'POST', order)])
assert.equal(id, copy.id)
await staff('orders', 'POST', { ...order, units: 4 }, 409)
await other('orders/' + id, 'GET', undefined, 404)
const held = await staff('balances')
assert.equal(held.UNIT.held - before.UNIT.held, 3)
assert.equal(held.LOGISTICS.held - before.LOGISTICS.held, 2)
console.log('PASS tenant boundaries, idempotent dual resource holds')
async function poll(id) {
  for (let i = 0; i < 50; i++) {
    const o = await staff('orders/' + id)
    if (o.status === 'READY') return o
    assert.notEqual(o.status, 'FAILED')
    await new Promise((resolve) => setTimeout(resolve, 350))
  }
  throw Error('Worker did not finish order #' + id)
}
const o = await poll(id)
assert.equal(o.labels.length, 5)
assert(o.labels.every((l) => !('innerToken' in l) && !('scratch' in l)))
const path = 'orders/' + id
const pdf = { format: 'PDF', start: 1, count: 5 }
for (let retry = 0; retry < 2; retry++) await staff(path + '/export', 'POST', { ...pdf, count: 1 })
const partial = await staff(path)
assert.equal(partial.issued, 1)
assert.equal(partial.nextStart, 2)
await staff(path + '/deliver', 'POST', { lost: [] }, 409)
const labels = (await staff(path + '/export', 'POST', pdf)).labels
assert.equal(labels.filter((l) => l.innerToken).length, 3)
const ack = path + '/device-receipts',
  receipt = { device: 'LOCAL-01', reference: randomUUID(), state: 'PRINTED', start: 1, count: 5 }
assert.equal((await staff(ack, 'POST', receipt)).recorded, true)
assert.equal((await staff(ack, 'POST', receipt)).recorded, false)
await staff(ack, 'POST', { ...receipt, count: 1 }, 409)
assert.equal((await staff(path)).status, 'READY')
console.log('PASS simulated device confirmation is idempotent and does not activate labels')
assert.equal(labels.find((l) => l.kind === 'CARTON').containerId, labels[3].id)
const csv = await staff(path + '/export', 'POST', { format: 'CSV', start: 1, count: 250 })
assert(csv.csv.includes(labels[0].innerToken))
assert.equal(csv.csv.trim().split('\n').length, 5)
await staff(path + '/deliver', 'POST', { lost: [6], reason: '越界' }, 400)
await staff(path + '/deliver', 'POST', { lost: [2, 5], reason: '测试损耗' })
await staff(path + '/deliver', 'POST', { lost: [2, 5], reason: '测试损耗' })
await staff(path + '/export', 'POST', pdf, 409)
const done = await staff('balances')
assert.equal(done.UNIT.spent - before.UNIT.spent, 2)
assert.equal(done.LOGISTICS.spent - before.LOGISTICS.spent, 1)
assert.equal(done.UNIT.held, before.UNIT.held)
assert.equal(done.LOGISTICS.held, before.LOGISTICS.held)
console.log('PASS worker, pairing, CSV, delivery, spoilage, duplicate confirmations')
const context = await admin('v2/flow/context')
const warehouseId = context.warehouses.find((w) => w.tenant_id === context.tenant.id).id
const unit = labels[0]
const body = { warehouseId, codes: unit.token }
await admin('v2/flow/inbound', 'POST', body)
await admin('v2/flow/pack', 'POST', { ...body, parent: labels[3].token })
const trace = (token) => admin('v2/flow/trace?q=' + encodeURIComponent(token))
const initial = (await trace(unit.token)).items[0]
assert.equal(initial.events.length, 2)
const customer = await login()
const marketing = await admin('v2/marketing')
const { id: campaign } = await admin('v2/marketing/campaigns', 'POST', {
  name: '换标复验-' + randomUUID(),
  offer: '测试优惠',
  product: demo.productId,
  batch: batch.id,
  starts: iso(-1),
  ends: iso(1),
  expires: iso(3),
  stores: marketing.stores.map((x) => x.id),
})
const claim = { campaign, holder: randomUUID(), inner: true, token: unit.innerToken }
const scan = (token) => customer('v2/public/scan', 'POST', { token, holder: claim.holder })
const views = (await scan(unit.token)).scans
const { voucher } = await customer('v2/public/claim', 'POST', claim)
const replace = { action: 'REPLACE', reason: '测试换码', intact: false, recovered: false }
const source = 'labels/' + labels[0].id + '/changes'
await staff(source, 'POST', { ...replace, action: 'REPRINT', intact: true, recovered: true }, 400)
const req = (await staff(source, 'POST', replace)).id
await staff(source, 'POST', replace, 409)
await staff('changes/' + req + '/review', 'POST', { approve: true }, 403)
await admin('changes/' + req + '/review', 'POST', { approve: true })
const newLabel = await staff('changes/' + req + '/export', 'POST')
assert.equal(newLabel.itemId, labels[0].itemId)
assert.notEqual(newLabel.token, labels[0].token)
assert.notEqual(newLabel.innerToken, labels[0].innerToken)
const old = await trace(unit.token),
  renewed = await trace(newLabel.token)
assert.equal(old.status, 'REPLACED')
assert.equal(renewed.status, 'ACTIVE')
assert.deepEqual(old.items, renewed.items)
assert.equal(renewed.items[0].serial, initial.serial)
assert.equal(renewed.items[0].carton, labels[3].token)
assert.deepEqual(renewed.items[0].events, initial.events)
assert.equal((await scan(unit.token)).status, 'REPLACED')
const fresh = await scan(newLabel.token)
assert.equal(fresh.scans, views + 1)
assert.equal(fresh.offers.find((o) => o.id === campaign).voucher, voucher)
await customer('v2/public/claim', 'POST', claim, 409)
await customer('v2/public/claim', 'POST', { ...claim, token: newLabel.innerToken, holder: randomUUID() }, 409)
await admin('v2/marketing/campaigns/' + campaign + '/toggle', 'POST')
assert.deepEqual(await staff('balances'), done)
console.log('PASS replacement preserves stock, carton, trace, scan count, claimed voucher and quota')
await staff('changes/' + req + '/export', 'POST', undefined, 409)
assert.equal((await staff(path)).labels[0].status, 'REPLACED')
const carton = 'labels/' + labels[3].id + '/changes'
await staff(carton, 'POST', { ...replace, action: 'REPRINT' }, 400)
const reprint = (
  await staff(carton, 'POST', { ...replace, action: 'REPRINT', recovered: true, intact: true })
).id
await admin('changes/' + reprint + '/review', 'POST', { approve: true })
await staff(carton, 'POST', replace, 409)
assert.equal((await staff('changes/' + reprint + '/export', 'POST')).token, labels[3].token)
console.log('PASS replacement preserves identity, controlled carton reprint')
const job = await staff('orders', 'POST', {
  ...order,
  units: 251,
  batchId: catalog.batches.find((b) => b.mode === 'SCRATCH').id,
  requestKey: randomUUID(),
})
const generated = await poll(job.id)
assert.equal(generated.generated, 253)
const last = (await staff('orders/' + job.id + '/export', 'POST', { format: 'SVG', start: 251, count: 3 }))
  .labels
assert.ok(last[0].scratch)
assert(!last[1].scratch)
await staff('orders/' + job.id + '/cancel', 'POST')
await staff('orders/' + job.id + '/export', 'POST', pdf, 409)
assert((await staff('orders/' + job.id)).labels.every((l) => l.status === 'VOID'))
const end = await staff('balances')
for (const key of ['UNIT', 'LOGISTICS']) {
  assert.equal(end[key].held, done[key].held)
  assert.equal(end[key].spent, done[key].spent)
}
await staff('templates/' + template, 'DELETE')
console.log('PASS multiple chunks, scratch pairing, cancellation invalidates downloaded labels')
