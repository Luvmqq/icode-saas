// Run only on a disposable local Compose stack with DEMO_ENABLED and BILLING_SANDBOX.
// All four trading parties, their subscriptions, warehouses and goods are created here.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

const port = process.env.TEST_PORT || '18191'
assert.match(port, /^\d+$/)
const site = 'http://127.0.0.1:' + port
const suffix = randomUUID().slice(0, 8)
const password = randomUUID()
const flow = '/v2/flow',
  bills = '/v2/billing',
  print = '/v2/print'

async function session(username, secret) {
  let csrf = '',
    cookie = ''
  async function call(route, data, status = 200, method = data ? 'POST' : 'GET') {
    const form = data instanceof URLSearchParams
    const headers = { cookie, 'X-CSRF-TOKEN': csrf }
    if (data && !form) headers['Content-Type'] = 'application/json'
    const url = /^\/(v2|products|platform|auth)\b/.test(route) ? route : flow + route
    const res = await fetch(site + '/api' + url, {
      method,
      headers,
      redirect: 'manual',
      body: data ? (form ? data : JSON.stringify(data)) : undefined,
    })
    const token = res.headers.get('set-cookie')
    if (token) cookie = token.split(';')[0]
    const raw = await res.text()
    assert.equal(
      res.status,
      status,
      method + ' ' + route.split('?')[0] + ' ' + res.status + ' ' + (res.ok ? '' : raw.slice(0, 160)),
    )
    return raw ? JSON.parse(raw) : null
  }
  csrf = (await call('/auth/csrf')).token
  if (username) {
    await call('/auth/login', new URLSearchParams({ username, password: secret }), 204)
    csrf = (await call('/auth/csrf')).token
  }
  return call
}

const owner = await session('owner', process.env.DEMO_PASSWORD || 'iCode2026!')
assert.equal((await owner(bills + '/finance')).sandbox, true)
const planId = (await owner('/platform/plans')).find((p) => p.active).id
async function company(k, kind, region) {
  const code = 'pt_' + k + '_' + suffix
  const company = {
    name: '合作验收' + code,
    code,
    active: true,
    kind,
    email: 'qa@example.test',
    contact: '验收负责人',
  }
  const { id } = await owner('/platform/tenants', { company, username: code, password, planId })
  const user = await session(code, password)
  const offer = (await user(bills + '/shop')).offers.find(
    (o) => o.kind === 'PERMANENT' && o.features.includes('TRACE') && o.units >= 8,
  )
  assert.ok(offer, 'Missing sample TRACE service')
  const order = await user(bills + '/orders', {
    requestId: randomUUID(),
    channel: 'WECHAT',
    items: [{ offerId: offer.id, qty: 1, version: offer.version }],
  })
  await user(bills + '/orders/' + order.id + '/simulate', {})
  const shop = { name: '网点' + code, region, contact: '分店联系人' + code, shop: true }
  const shopId = (await user('/sites', shop)).id
  const warehouse = (await user('/sites', { name: '仓库' + code, region, shop: false, shopId })).id
  return Object.assign(user, { id, code, warehouse, shop })
}
const A = await company('a', 'MAKER', '江苏省南京市')
const B = await company('b', 'MAKER', '江苏省苏州市')
const D = await company('d', 'DEALER', '江苏省扬州市')
const S = await company('s', 'STORE', '浙江省杭州市')
const customer = await session()
const link = async (up, down) => {
  const { id } = await up('/partners', { code: down.code, region: '全国' })
  await down('/partners/' + id, { action: 'ACCEPT' })
  return '/partners/' + id
}
const ad = await link(A, D),
  bd = await link(B, D)
await link(D, S)
const view = async (user, other) => (await user('/context')).warehouses.find((x) => x.id === other.warehouse)
const share = (user, key, shareName, shareContact, expect = 200) =>
  user(key, { action: 'SHARE', shareName, shareContact }, expect)
const privateSite = (x) => {
  assert.ok(!('shop_name' in x))
  assert.ok(!('contact' in x))
}
privateSite(await view(A, D))
await share(A, ad, true, true, 403)
await share(D, ad, true, true)
assert.equal((await view(A, D)).contact, D.shop.contact)
assert.equal((await view(A, D)).shop_name, D.shop.name)
privateSite(await view(B, D))
await share(D, bd, true, false)
assert.equal((await view(B, D)).shop_name, D.shop.name)
assert.ok(!('contact' in (await view(B, D))))
console.log('PASS T13 isolated trade accounts, separate grants and manufacturer cannot grant itself access')

async function make(user, units) {
  const productId = (await user('/products', { name: '产品' + user.code, sku: user.code })).id
  await user(print + '/products/' + productId, { mode: 'SINGLE', brand: '验收' + user.code }, 200, 'PUT')
  const batchId = (
    await user(print + '/batches', { batchNo: 'PT-' + user.code, productId, producedOn: '2026-01-07' })
  ).id
  const order = await user(print + '/orders', { requestKey: randomUUID(), units, batchId, site })
  const uri = print + '/orders/' + order.id
  let o
  for (let i = 0; i < 80; i++) {
    o = await user(uri)
    if (o.status === 'READY') break
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  assert.equal(o.status, 'READY')
  await user(uri + '/export', { format: 'PDF', start: 1, count: units })
  await user(uri + '/deliver', { lost: [] })
  const codes = o.labels.map((l) => l.token)
  await user('/inbound', { codes: codes.join('\n'), warehouseId: user.warehouse })
  return { codes, productId, batchId }
}
const ship = (u, v, tokens, expected = 200) =>
  u(
    '/shipments',
    { warehouseId: u.warehouse, destinationId: v.warehouse, codes: tokens.join('\n'), kind: 'SHIP' },
    expected,
  )
const take = (u, s) => u('/shipments/' + s.id + '/receive', { codes: '', state: 'RECEIVED' })
const sell = (u, tokens) =>
  u('/sale', { warehouseId: u.warehouse, codes: tokens.join('\n'), note: '验收销售 #' + suffix })
const track = async (u, token) => (await u('/trace?q=' + encodeURIComponent(token))).items[0]
const a = await make(A, 8),
  b = await make(B, 1)
const [one, two, three, four, five, stock, transit, unshipped] = a.codes
const tokens = [one, two, three, four, five]
await take(D, await ship(A, D, [...tokens, stock]))
assert.equal((await track(A, one)).contact, D.shop.contact)
await share(D, ad, false, false)
privateSite(await view(A, D))
privateSite(await track(A, one))
assert.equal((await view(B, D)).shop_name, D.shop.name)
console.log(
  'PASS T13 revoking contact visibility affects current context and historical traces only for that relationship',
)

const policy = (mode) =>
  A('/policies', { dealerId: D.id, productId: a.productId, mode, region: '江苏省', threshold: 2, hours: 24 })
const warnings = async (u) => (await u('/regions')).warnings
const byShipment = async (s) => (await warnings(A)).find((w) => w.shipment_id === s.id)
const decide = (u, w, decision, status = 200) =>
  u('/warnings/' + w.id, { decision, result: '核实记录 ' + suffix }, status)
await policy('BLOCK')
await ship(D, S, tokens, 409)
assert.equal((await track(D, one)).state, 'AVAILABLE')
const rule = await policy('APPROVE')
const denied = await ship(D, S, tokens)
assert.equal(denied.state, 'HELD')
await D('/shipments/' + denied.id + '/release', {}, 409)
await decide(A, await byShipment(denied), 'DENIED')
await D('/shipments/' + denied.id + '/release', {}, 409)
await D('/shipments/' + denied.id + '/cancel', {})
assert.equal((await track(D, one)).state, 'AVAILABLE')
const held = await ship(D, S, tokens)
const ticket = await byShipment(held)
assert.equal(ticket.state, 'PENDING')
await decide(B, ticket, 'APPROVED', 404)
await decide(A, ticket, 'APPROVED')
await decide(A, ticket, 'APPROVED', 409)
await D('/shipments/' + held.id + '/release', {})
await take(S, held)
console.log('PASS T14 blocked dispatch, denial and cancellation, release by the correct manufacturer')

const scan = async (token, region = '四川省成都市') => {
  const page = await customer('/v2/public/scan', { token, region })
  assert.equal(page.status, 'ACTIVE')
  assert(!JSON.stringify(page).includes(D.shop.contact))
}
const observed = async () =>
  (await warnings(A)).filter((w) => w.policy_id === rule.id && w.batch_id === a.batchId)
await scan(one, '江苏省南京市')
await scan(two, '江苏省无锡市')
await scan(three, '')
await scan(one)
await scan(one)
await scan(two, '北京市')
assert.equal((await observed()).length, 0)
await scan(two)
let pending = await observed()
assert.equal(pending.length, 1)
assert.equal(pending[0].affected, 2)
assert.equal(pending[0].state, 'OPEN')
await scan(two)
await scan(three)
pending = await observed()
assert.equal(pending.length, 1)
assert.equal(pending[0].affected, 3)
await decide(B, pending[0], 'VIOLATION', 404)
await decide(A, pending[0], 'APPROVED', 409)
await decide(A, pending[0], 'VIOLATION')
await decide(A, pending[0], 'CLOSED', 409)
assert.equal((await observed())[0].state, 'VIOLATION')
await scan(three)
assert.equal((await observed()).length, 1, 'closed evidence should not create a new ticket')
await scan(four)
assert.equal((await observed()).length, 1, 'new investigation must reach its own threshold')
await scan(five)
const next = (await observed()).filter((x) => x.state === 'OPEN')
assert.equal(next.length, 1)
assert.equal(next[0].affected, 2)
await decide(A, next[0], 'CLOSED')
await scan(five)
assert.equal((await observed()).length, 2)
console.log('PASS T14 closed evidence excluded and independent new batch of evidence can reach threshold')
const region = '重庆市北碚区'
await Promise.all([one, two, three, one, two].map((token) => scan(token, region)))
const simultaneous = (await observed()).filter((w) => w.region === region)
assert.equal(simultaneous.length, 1)
assert.equal(simultaneous[0].affected, 3)
await decide(A, simultaneous[0], 'CLOSED')
console.log('PASS T14 simultaneous consumer visits open one ticket for three distinct items')
assert.equal((await track(S, one)).state, 'AVAILABLE')
await sell(S, tokens)
console.log(
  'PASS T14 per-region unique-item threshold, merged evidence, investigation and no automatic consumer scan blocking',
)

await policy('WARN')
const inFlight = await ship(A, D, [transit])
await share(D, ad, true, true)
await D(ad, { action: 'END' })
privateSite(await view(A, D))
privateSite(await track(A, stock))
await ship(A, D, [unshipped], 409)
assert.equal((await track(A, unshipped)).state, 'AVAILABLE')
await take(D, inFlight)
const existing = await ship(D, S, [stock, transit])
assert.equal(existing.state, 'TRANSIT')
const warning = await byShipment(existing)
assert.equal(warning.state, 'OPEN')
await decide(A, warning, 'CLOSED')
await take(S, existing)
assert.equal((await sell(S, [stock, transit])).count, 2)
assert.equal((await track(S, stock)).state, 'SOLD')
assert.equal((await track(S, transit)).state, 'SOLD')
console.log(
  'PASS T13/T14 ended relationship rejects new purchases, accepts in-flight and remaining goods, warning-only dispatch and closure',
)
assert.equal((await view(B, D)).shop_name, D.shop.name)
await take(D, await ship(B, D, b.codes))
await take(S, await ship(D, S, b.codes))
assert.equal((await sell(S, b.codes)).count, 1)
assert.equal((await track(S, b.codes[0])).state, 'SOLD')
console.log('PASS T13 second manufacturer continues shipping and selling')
