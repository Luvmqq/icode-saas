// Run with Node 22+ against a disposable local Compose project only.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const base = 'http://127.0.0.1:' + (process.env.TEST_PORT || '18081') + '/api'
const password = process.env.DEMO_PASSWORD || 'iCode2026!'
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
    if (status === -1) return { status: r.status, body: raw ? JSON.parse(raw) : null }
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
    async anonymous() {
      csrf = (await request('/auth/csrf')).token
      return request
    },
    async login(username) {
      csrf = (await request('/auth/csrf')).token
      await request('/auth/login', 'POST', new URLSearchParams({ username, password }), 204)
      csrf = (await request('/auth/csrf')).token
      return request
    },
  }
}
const login = (user) => session().login(user)
const a = await login('admin'),
  b = await login('admin_b'),
  store1 = await login('shop1'),
  store2 = await login('shop2')
const m = '/v2/marketing',
  p = '/v2/print',
  c = '/v2/public/claim',
  s = '/v2/public/scan'
const x = await session().anonymous(),
  y = await session().anonymous(),
  holder = randomUUID()
const info = await a(m)
const orders = await a(p + '/orders?search=DEMO-00')
async function label(mode) {
  const o = orders.find((r) => r.demo && r.mode === mode)
  const labels = (await a(p + '/orders/' + o.id + '/export', 'POST', { format: 'PDF', start: 1, count: 1 }))
    .labels
  return labels[0]
}
const pair = await label('INNER'),
  scratch = await label('SCRATCH')
const product = info.products.find((i) => i.sku === pair.sku),
  batch = info.batches.find((i) => i.product_id === product.id && i.batch_no === pair.batchNo)
const first = await x(s, 'POST', { token: pair.token })
assert.equal(first.status, 'ACTIVE')
assert(!('quality' in first) && !('innerToken' in first))
assert(!JSON.stringify(first).includes(pair.innerToken))
const draft = async (scope, target, title) =>
  (
    await a(m + '/pages', 'POST', {
      scope,
      target: String(target),
      design: {
        radius: 12,
        color: '#008800',
        cards: ['hero', 'benefit', 'quality'].map((type) => ({ type, title, text: '', image: '' })),
      },
    })
  ).id
const brand = await draft('BRAND', product.brand, '品牌页'),
  item = await draft('PRODUCT', product.id, '产品页'),
  v = await draft('BATCH', batch.id, '批次页'),
  v2 = await draft('BATCH', batch.id, '新版')
await b(m + '/pages/' + v, 'GET', undefined, 404)
const set = (id, action = 'publish') => a(m + '/pages/' + id + '/' + action, 'POST')
const scan = async () => await x(s, 'POST', { token: pair.token, holder })
assert.deepEqual((await scan()).design, first.design)
for (const [id, title] of [
  [brand, '品牌页'],
  [item, '产品页'],
  [v, '批次页'],
  [v2, '新版'],
  [v, '批次页'],
]) {
  await set(id)
  const r = await scan()
  assert.equal(r.design.cards[0].title, title)
  assert.ok(r.quality)
}
for (const id of [v, item, brand]) await set(id, 'withdraw')
assert.equal((await scan()).design, undefined)
console.log('PASS brand/product/batch priority, drafts, privacy, rollback, withdrawal')
const iso = (d) => new Date(Date.now() + 86400000 * d).toISOString().slice(0, 10)
async function offer(sku, stores = info.stores) {
  return (
    await a(m + '/campaigns', 'POST', {
      name: '验收' + randomUUID(),
      offer: '满百减二十',
      product: info.products.find((i) => i.sku === sku).id,
      batch: null,
      starts: iso(-2),
      ends: iso(3),
      expires: iso(5),
      stores: stores.map((x) => x.id),
    })
  ).id
}
const campaign = await offer(pair.sku)
const point = m + '/redemption-point'
await a(point, 'GET', undefined, 403)
await a(point, 'PUT', { publicName: '仅门店可以公开兑换点' }, 403)
await store1(point, 'PUT', { publicName: '\n' }, 400)
const original = await store1(point)
const firstStore = (await store1('/auth/me')).tenantId
const points = async () => (await scan()).offers.find((o) => o.id === campaign).stores
const alias = '公开兑换点 ' + randomUUID().slice(0, 8)
try {
  await store1(point, 'PUT', { publicName: alias })
  assert.ok((await points()).includes(alias))
  assert.ok(!(await points()).includes('授权门店 #' + firstStore))
  await store1(point, 'PUT', { publicName: '' })
  assert.ok(!(await points()).includes(alias))
  assert.ok((await points()).includes('授权门店 #' + firstStore))
} finally {
  await store1(point, 'PUT', original)
}
console.log('PASS store-only public alias publication, withdrawal and legacy anonymous identifiers')
for (let j = 0; j < 5; j++) assert.equal((await scan()).offers.find((i) => i.id === campaign).status, 'OPEN')
await x(c, 'POST', { token: pair.token, holder, campaign }, 409)
const inner = { token: pair.innerToken, holder, inner: true, campaign }
const second = { ...inner, holder: randomUUID() }
const claims = await Promise.all([x(c, 'POST', inner, -1), y(c, 'POST', second, -1)])
assert.deepEqual(claims.map((i) => i.status).sort(), [200, 409])
const win = claims[0].status === 200 ? 0 : 1,
  code = claims[win].body.voucher
assert.equal((await x(s, 'POST', win ? second : inner)).offers.find((i) => i.id === campaign).voucher, code)
assert(!(await y(s, 'POST', win ? inner : second)).offers.find((i) => i.id === campaign).voucher)
console.log(
  'PASS five scans do not consume coupon, simultaneous hidden labels issue once, independent holders',
)
const redeem = (shop, code) => shop(m + '/redeem', 'POST', { code }, 0)
assert.deepEqual((await Promise.all([redeem(store1, code), redeem(store2, code)])).sort(), [200, 409])
const awaitStore = (await store1('/auth/me')).tenantId
const act = await offer(
  scratch.sku,
  info.stores.filter((i) => i.id === awaitStore),
)
const pin = { token: scratch.token, campaign: act, holder }
await x(c, 'POST', { ...pin, scratch: 'INVALID' }, 409)
const extra = (await x(c, 'POST', { ...pin, scratch: scratch.scratch })).voucher
assert.equal(await redeem(store2, extra), 404)
assert.equal(await redeem(store1, extra), 200)
console.log('PASS one redemption across two stores, scratched label validation and store limits')
const recalled = await a('/v2/flow/recalls', 'POST', {
  batchId: batch.id,
  notice: '停止使用',
  contact: '测试',
})
try {
  const page = await scan()
  assert.equal(page.recall.notice, '停止使用')
  assert(!page.offers && !page.design)
  await x(c, 'POST', { ...inner, campaign: await offer(pair.sku) }, 409)
  console.log('PASS recall overrides public page and blocks new claims')
} finally {
  await a('/v2/flow/recalls/' + recalled.id + '/close', 'POST')
}
