// New maker and store, one batch. Local disposable Compose project with the worker only.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'

const port = process.env.TEST_PORT || '18191'
assert.match(port, /^\d+$/)
const site = 'http://127.0.0.1:' + port
const tag = randomUUID().slice(0, 8)
const password = process.env.DEMO_PASSWORD || 'iCode2026!'
const day = (d) => new Date(Date.now() + (24 * d + 8) * 3600000).toISOString().slice(0, 10)
const billing = '/v2/billing',
  print = '/v2/print',
  marketing = '/v2/marketing',
  flow = '/v2/flow',
  reports = '/v2/reports'

async function session(username) {
  let cookie = '',
    csrf = ''
  async function call(path, body, expected = 200, method = body ? 'POST' : 'GET') {
    const headers = { Cookie: cookie, 'X-CSRF-TOKEN': csrf }
    if (body && !(body instanceof URLSearchParams)) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(body)
    }
    const r = await fetch(site + '/api' + path, { method, headers, body, redirect: 'manual' })
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
    const text = await r.text()
    assert.equal(
      r.status,
      expected,
      (username || 'visitor') + ' ' + path + ' ' + r.status + ' ' + (r.ok ? '' : text.slice(0, 200)),
    )
    return text ? JSON.parse(text) : null
  }
  csrf = (await call('/auth/csrf')).token
  if (username) {
    await call('/auth/login', new URLSearchParams({ username, password }), 204)
    csrf = (await call('/auth/csrf')).token
  }
  return call
}
const owner = await session('owner')
assert.equal((await owner(billing + '/finance')).sandbox, true, 'Use a disposable local sandbox')
const planId = (await owner('/platform/plans')).find((p) => p.active).id
const offer = {
  name: '全流程验收 ' + tag,
  kind: 'SUBSCRIPTION',
  months: 1,
  description: '测试权益',
  features: 'TRACE,MARKETING,REPORTS',
  admins: 0,
  employees: 0,
  units: 3,
  logistics: 2,
  priceCents: 12000,
  active: true,
  requiresService: true,
  version: 0,
}
const offerId = (await owner(billing + '/catalog', offer)).id
async function onboard(kind) {
  const code = 'j' + kind + tag
  const company = { code, name: code, kind, active: true, contact: '验收人员', email: code + '@example.test' }
  const { id } = await owner('/platform/tenants', { company, username: code, password, planId })
  const user = await session(code)
  for (const resource of [flow + '/context', reports + '/catalog']) await user(resource, null, 403)
  const shop = await user(billing + '/shop')
  assert(shop.sandbox)
  const item = shop.offers.find((o) => o.id === offerId)
  const order = await user(billing + '/orders', {
    channel: 'WECHAT',
    requestId: randomUUID(),
    items: [{ offerId, qty: 1, version: item.version }],
  })
  const receipt = await user(billing + '/orders/' + order.id + '/simulate', {})
  assert.equal(receipt.status, 'APPLIED')
  const assets = await user(billing + '/assets')
  assert.equal(assets.balances.UNIT.available, 3)
  assert.equal(assets.balances.LOGISTICS.available, 2)
  assert((await user('/auth/me')).permissions.includes('flow.write'))
  const warehouse = await user(flow + '/sites', { region: '江苏省', name: code + '仓', shop: false })
  return Object.assign(user, { id, code, warehouse: warehouse.id })
}
const maker = await onboard('MAKER')
const store = await onboard('STORE')
await owner(billing + '/catalog/' + offerId, { ...offer, active: false, version: 1 }, 200, 'PUT')
console.log('PASS 1 厂家与门店新建、未购买受限、模拟付款、权益与仓库开通')

const sku = 'SKU' + tag,
  batchNo = 'LOT' + tag
const product = (await maker('/products', { name: '溯源样品' + tag, sku })).id
await maker(print + '/products/' + product, { mode: 'INNER', brand: '验收品牌', spec: '300 ml' }, 200, 'PUT')
const batchId = (
  await maker(print + '/batches', {
    productId: product,
    batchNo,
    producedOn: day(-1),
    expiresOn: day(60),
    quality: '抽检合格',
  })
).id
const job = await maker(print + '/orders', {
  batchId,
  requestKey: randomUUID(),
  site,
  units: 3,
  cartons: 1,
  pallets: 1,
})
const path = print + '/orders/' + job.id
let status
for (let i = 0; i < 100; i++) {
  status = (await maker(path)).status
  if (status === 'READY' || status === 'FAILED') break
  await pause(400)
}
assert.equal(status, 'READY')
const { labels } = await maker(path + '/export', { format: 'PDF', start: 1, count: 5 })
assert.equal(labels.length, 5)
const units = labels.filter((l) => l.kind === 'UNIT'),
  box = labels.find((l) => l.kind === 'CARTON').token
const pallet = labels.find((l) => l.kind === 'PALLET').token
assert.equal(units.length, 3)
const item = units[0]
assert(item.token && item.innerToken)
await maker(path + '/deliver', { lost: [] })
const { balances } = await maker(billing + '/assets')
assert.deepEqual(
  [balances.UNIT.spent, balances.LOGISTICS.spent, balances.UNIT.held, balances.LOGISTICS.held],
  [3, 2, 0, 0],
)
console.log('PASS 2 双码产品、生产批次、后台发码、交付 3 件 1 箱 1 托、双额度结算')

const link = await maker(flow + '/partners', { code: store.code, region: '江苏省' })
await store(flow + '/partners/' + link.id, { action: 'ACCEPT' })
const stock = { warehouseId: maker.warehouse, codes: units.map((l) => l.token).join('\n') }
assert.equal((await maker(flow + '/inbound', stock)).count, 3)
assert.equal((await maker(flow + '/pack', { ...stock, parent: box })).count, 3)
assert.equal((await maker(flow + '/pack', { ...stock, codes: box, parent: pallet })).count, 3)
const shipment = await maker(flow + '/shipments', {
  warehouseId: maker.warehouse,
  destinationId: store.warehouse,
  kind: 'SHIP',
  codes: pallet,
})
const receive = flow + '/shipments/' + shipment.id + '/receive'
assert.equal((await store(receive, { codes: '', state: 'RECEIVED', reason: '' })).count, 3)
assert.equal((await store(flow + '/stock?q=' + batchNo)).length, 3)
assert.equal((await store(flow + '/trace?q=' + encodeURIComponent(pallet))).items.length, 3)
console.log('PASS 3 合作邀请与接受、入库装箱组托、门店收货与托盘追溯')

const title = '批次验真 ' + tag
const design = {
  radius: 10,
  color: '#1f6149',
  cards: ['hero', 'quality', 'benefit'].map((type) => ({ type, title, text: '', image: '' })),
}
const page = await maker(marketing + '/pages', { scope: 'BATCH', target: String(batchId), design })
await maker(marketing + '/pages/' + page.id + '/publish', {})
const { id: campaign } = await maker(marketing + '/campaigns', {
  name: '批次礼遇' + tag,
  offer: '满百减十',
  product,
  batch: batchId,
  starts: day(-1),
  ends: day(2),
  expires: day(3),
  stores: [store.id],
})
const visitor = await session(),
  holder = randomUUID()
const scan = () => visitor('/v2/public/scan', { token: item.token, holder })
const page1 = await scan()
assert.equal(page1.design.cards[0].title, title)
assert.equal(page1.offers.find((o) => o.id === campaign).status, 'OPEN')
assert(!JSON.stringify(page1).includes(item.innerToken))
await scan()
const claim = '/v2/public/claim'
await visitor(claim, { holder, campaign, token: item.token }, 409)
const pair = { token: item.innerToken, inner: true, holder, campaign }
const { voucher } = await visitor(claim, pair)
assert(voucher)
await visitor(claim, { ...pair, holder: randomUUID() }, 409)
await store(marketing + '/redeem', { code: voucher })
await store(marketing + '/redeem', { code: voucher }, 409)
const sale = { codes: item.token, warehouseId: store.warehouse, note: '已收银' }
await store(flow + '/sale', sale, 409)
for (const parent of [pallet, box])
  await store(flow + '/unpack', { warehouseId: store.warehouse, codes: parent, parent })
await store(flow + '/sale', sale)
console.log('PASS 4 批次页发布、免注册扫码、内码领券一次、门店核销一次、销售登记')

await owner(reports + '/rebuild', {})
const totals = async (user, keys) => {
  const { data } = await user(reports + '/summary')
  return Object.fromEntries(keys.map((k) => [k, data[k]?.total]))
}
const targetMaker = { print: 5, output: 3, scans: 2, coupons: 1, redeemed: 1 }
const targetStore = { input: 3, stock: 2, sales: 1, store: 1 }
let brand, shop
for (let i = 0; i < 35; i++) {
  ;[brand, shop] = await Promise.all([
    totals(maker, Object.keys(targetMaker)),
    totals(store, Object.keys(targetStore)),
  ])
  if (brand.redeemed === 1 && shop.sales === 1) break
  await pause(1000)
}
assert.deepEqual(brand, targetMaker)
assert.deepEqual(shop, targetStore)
const scanned = await maker(reports + '/query', { topic: 'scans' })
assert.equal(scanned.distinct, 1)
console.log(
  'PASS 5 厂家交付 5 套、发货 3 件、2 次外码扫码含 1 个单品、领券核销各 1；门店入库 3 件、售出 1 件、余 2 件、核销 1 张',
)
