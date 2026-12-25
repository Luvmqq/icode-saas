// Disposable local Compose project only. Run with Node.js 22+.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
const port = process.env.TEST_PORT || '18191'
assert.match(port, /^\d+$/)
const base = 'http://127.0.0.1:' + port + '/api'
const password = process.env.DEMO_PASSWORD || 'iCode2026!'
const ref = randomUUID().slice(0, 8),
  username = 'bill_' + ref
const pass = (title) => console.log('PASS', title)
async function login(username) {
  let cookie, token
  async function request(path, body, method = body ? 'POST' : 'GET', expected = 200) {
    const headers = {}
    if (cookie) headers.Cookie = cookie
    if (token && method !== 'GET') headers['X-CSRF-TOKEN'] = token
    if (body && !(body instanceof FormData || body instanceof URLSearchParams)) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(body)
    }
    const r = await fetch(base + (path.startsWith('!') ? path.slice(1) : '/v2/billing' + path), {
      method,
      headers,
      body,
      redirect: 'manual',
    })
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
    const raw = await r.text()
    if (expected === 'race') return { status: r.status, data: JSON.parse(raw) }
    assert.equal(r.status, expected, method + ' ' + path + ' ' + r.status + ' ' + raw.slice(0, 220))
    return raw && expected === 200 ? JSON.parse(raw) : undefined
  }
  token = (await request('!/auth/csrf')).token
  await request('!/auth/login', new URLSearchParams({ username, password }), 'POST', 204)
  token = (await request('!/auth/csrf')).token
  return request
}
const owner = await login('owner')
const ops = await login('platform')
assert.equal(
  (await owner('/finance')).sandbox,
  true,
  'Enable DEMO_ENABLED and BILLING_SANDBOX for disposable tests',
)
await ops('/finance', null, 'GET', 403)
const planId = (await ops('!/platform/plans')).find((p) => p.active).id
const { id: tenantId } = await ops('!/platform/tenants', {
  company: {
    name: username,
    code: username,
    email: 'billing@example.test',
    contact: '财务测试',
    active: true,
  },
  username,
  password,
  planId,
})
const buyer = await login(username),
  other = await login('admin_b')
await buyer('/sales', null, 'GET', 403)
const { balances: before } = await buyer('/assets')
const offer = {
  name: '组合-' + ref,
  kind: 'SUBSCRIPTION',
  description: '验收商品',
  priceCents: 2650,
  months: 2,
  features: 'MARKETING,TRACE',
  admins: 2,
  employees: 3,
  units: 20,
  logistics: 8,
  requiresService: false,
  active: true,
  version: 0,
}
await owner('/catalog', { ...offer, features: 'UNKNOWN' }, 'POST', 400)
const { id: offerId } = await owner('/catalog', offer)
const { version } = (await buyer('/shop')).offers.find((x) => x.id === offerId)
const item = { offerId, qty: 1, version }
await buyer('/cart', { items: [item] }, 'PUT')
assert.equal((await buyer('/shop')).cart.items[0].offerId, offerId)
const checkout = { requestId: randomUUID(), channel: 'WECHAT', items: [item] }
await buyer('/orders', { ...checkout, items: [{ ...item, priceCents: 1 }] }, 'POST', 403)
const [a, b] = await Promise.all([buyer('/orders', checkout), buyer('/orders', checkout)])
assert.equal(a.id, b.id)
const order = '/orders/' + a.id
await other(order, null, 'GET', 404)
await buyer(order + '?view=finance', null, 'GET', 403)
await owner('/catalog/' + offerId, { ...offer, version, priceCents: 3200 }, 'PUT')
await buyer('/orders', { ...checkout, requestId: randomUUID() }, 'POST', 409)
assert.equal((await buyer(order)).totalCents, 2650)
pass('权限、购物车、并发下单、价格和权益快照')
await Promise.all([buyer(order + '/simulate', {}), buyer(order + '/simulate', {})])
assert.equal((await buyer(order)).receipts.length, 1)
const paid = await buyer('/assets')
assert.equal(paid.balances.UNIT.available, before.UNIT.available + 20)
assert.equal(paid.balances.LOGISTICS.available, before.LOGISTICS.available + 8)
assert.equal(paid.bonus.admins, 2)
const grant = paid.grants.find((g) => g.offerId === offerId)
const nextItem = { ...item, version: grant.version }
const renew = () =>
  buyer('/orders', {
    requestId: randomUUID(),
    channel: 'ALIPAY',
    items: [{ ...nextItem, renewId: grant.id }],
  })
const terms = await Promise.all([renew(), renew()])
await Promise.all(terms.map((r) => buyer('/orders/' + r.id + '/simulate', {})))
const renewed = await buyer('/assets')
const scheduled = renewed.grants
  .filter((g) => g.status === 'FUTURE')
  .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
assert.equal(scheduled.length, 2)
assert.equal(scheduled[0].startsAt, grant.endsAt)
assert.equal(scheduled[1].startsAt, scheduled[0].endsAt)
assert.equal(renewed.balances.UNIT.available, paid.balances.UNIT.available)
pass('微信与支付宝模拟入账、重复通知、双额度、续费不提前发放')
const sale = {
  requestId: randomUUID(),
  channel: 'BANK',
  tenantId,
  contractNo: '合同-' + ref,
  items: [{ ...nextItem, priceCents: 2500 }],
}
const { id } = await owner('/sales', sale)
const wire = '/orders/' + id,
  finance = '/finance/' + id
assert.equal((await buyer(wire)).totalCents, 2500)
function attachment(key, value) {
  const form = new FormData()
  form.append(key, value)
  form.append('file', new Blob(['%PDF-1.4\n% test\n%%EOF'], { type: 'application/pdf' }), 'test.pdf')
  return form
}
await buyer(wire + '/wire', attachment('note', '模拟入账'))
await owner(finance + '/reject', { note: '补齐凭证' })
await buyer(wire + '/wire', attachment('note', '补充凭证'))
const receipt = { tradeNo: 'REF-' + ref, amountCents: 2500, note: '银行已确认' }
await owner(finance + '/receipt', receipt)
await owner(finance + '/receipt', receipt)
const duplicate = await owner(finance + '/receipt', { ...receipt, tradeNo: 'EXTRA-' + ref })
assert.equal(duplicate.status, 'EXCESS')
const detail = await owner(wire + '?view=finance')
assert.equal(detail.receipts.length, 2)
await other(wire + '/files/' + detail.files[0].id, null, 'GET', 404)
const stmt = { channel: 'BANK', tradeNo: receipt.tradeNo, amountCents: 2500 }
const rows = await owner('/finance/reconcile', { rows: [stmt, stmt, { ...stmt, tradeNo: 'MISSING-' + ref }] })
assert.equal(rows[0].result, '相符')
assert.notEqual(rows[1].result, '相符')
assert.notEqual(rows[2].result, '相符')
pass('销售代下单、协议价、对公凭证、重审、重入账、差异对账、跨企业附件隔离')
const excess = detail.receipts.find((r) => r.status === 'EXCESS')
const extra = await owner('/finance/receipts/' + excess.id + '/return', { note: '重复到账' })
const refundPath = (r) => '/finance/refunds/' + r.id
await owner(refundPath(extra) + '/pay', { resultRef: 'RET-' + ref })
await buyer(wire + '/invoice', { title: username, taxpayer: 'TEST1000000', email: 'billing@example.test' })
await owner(finance + '/invoice', attachment('invoiceNo', 'INV-' + ref))
const refund = await buyer(wire + '/refund', { note: '合同变更' })
const decision = { approve: true, note: '确认退回' }
await owner(refundPath(refund) + '/review', decision, 'POST', 409)
await owner(finance + '/reverse', { note: '已冲红' })
await owner(refundPath(refund) + '/review', decision)
await owner(refundPath(refund) + '/pay', { resultRef: 'REV-' + ref })
assert.equal((await buyer(wire)).status, 'REFUNDED')
assert.equal((await buyer('/assets')).balances.UNIT.available, paid.balances.UNIT.available)
pass('多收退回、开票与冲红、退款审批及权益回收')
const cancelled = await buyer('/orders', { requestId: randomUUID(), channel: 'BANK', items: [nextItem] })
await buyer('/orders/' + cancelled.id + '/cancel', {})
const late = await owner('/finance/' + cancelled.id + '/receipt', {
  ...receipt,
  tradeNo: 'LATE-' + ref,
  amountCents: 3200,
})
assert.equal(late.status, 'EXCESS')
assert.equal((await buyer('/orders/' + cancelled.id)).status, 'CANCELLED')
const nextYear = new Date()
nextYear.setUTCFullYear(nextYear.getUTCFullYear() + 1)
const future = await owner('/sales', {
  ...sale,
  contractNo: 'FUTURE-' + ref,
  requestId: randomUUID(),
  startDate: nextYear.toISOString().slice(0, 10),
})
await owner('/finance/' + future.id + '/receipt', { ...receipt, tradeNo: 'EARLY-' + ref })
const deferred = await buyer('/assets')
assert.equal(deferred.balances.LOGISTICS.available, 8)
assert.equal(deferred.bonus.employees, 3)
pass('已取消订单晚到款、预售合同未到期不发放')
const print = () =>
  buyer(
    '!/v2/print/orders',
    { requestKey: randomUUID(), units: 0, cartons: 7, pallets: 1, site: 'http://127.0.0.1:' + port },
    'POST',
    'race',
  )
const jobs = await Promise.all([print(), print()])
assert.deepEqual(jobs.map((j) => j.status).sort(), [200, 409])
const held = await buyer('/assets')
assert.equal(held.balances.LOGISTICS.available, 0)
assert.equal(held.balances.LOGISTICS.held, 8)
const cancellation = await buyer(order + '/refund', { note: '撤销未用额度' })
await owner(refundPath(cancellation) + '/review', decision, 'POST', 409)
const release = '!/v2/print/orders/' + jobs.find((j) => j.status === 200).data.id + '/cancel'
await buyer(release, {})
await buyer(release, {})
assert.equal((await buyer('/assets')).balances.LOGISTICS.available, 8)
await owner(refundPath(cancellation) + '/review', decision)
await owner(refundPath(cancellation) + '/pay', { query: false })
assert.equal((await buyer('/assets')).balances.LOGISTICS.available, 0)
pass('并发申请不超扣、预占阻止退款、重复释放幂等、线上退款回收')
// A restricted quota is still permanent. It becomes usable again when service resumes.
await buyer('!/v2/flow/context', null, 'GET', 403)
const pack = {
  ...offer,
  name: '额度-' + ref,
  kind: 'QUOTA',
  months: 0,
  features: '',
  admins: 0,
  employees: 0,
  requiresService: true,
}
const independent = { ...pack, name: '独立-' + ref, units: 3, logistics: 1, requiresService: false }
const packs = await Promise.all([pack, independent].map((o) => owner('/catalog', o)))
const bundled = {
  requestId: randomUUID(),
  channel: 'ALIPAY',
  items: packs.map(({ id }) => ({ offerId: id, qty: 1, version: 1 })),
}
const packOrder = (await buyer('/orders', bundled)).id
const assertCredits = async (credited, available, blocked, admins, logistics) => {
  const {
    balances: { UNIT, LOGISTICS },
    bonus,
  } = await buyer('/assets')
  assert.deepEqual(
    [UNIT.credited, UNIT.available, UNIT.blocked, bonus.admins, LOGISTICS.available],
    [credited, available, blocked, admins, logistics],
  )
}
await assertCredits(0, 0, 0, 0, 0)
const simulate = (id) => buyer('/orders/' + id + '/simulate', {})
await Promise.all([simulate(packOrder), simulate(packOrder)])
await assertCredits(23, 3, 20, 0, 1)
const purchase = async () =>
  (await buyer('/orders', { requestId: randomUUID(), channel: 'WECHAT', items: [nextItem] })).id
const pending = await purchase(),
  active = await purchase()
await assertCredits(23, 3, 20, 0, 1)
await simulate(active)
await assertCredits(43, 43, 0, 2, 17)
await buyer('!/v2/flow/context')
await buyer('/orders/' + pending + '/cancel', {})
await assertCredits(43, 43, 0, 2, 17)
pass('组合购买、未付款与取消不发放、独立额度及受限额度、服务恢复')
if (process.env.BILLING_TEST_EXPIRY === '1') {
  // Move only this run's newly created grant in the disposable icode-v2 compose database.
  assert.equal(port, '18191')
  assert(Number.isSafeInteger(active) && Number.isSafeInteger(tenantId))
  assert.match(username, /^bill_[a-f0-9]{8}$/)
  const sql = `UPDATE billing_grant g JOIN billing_line l ON l.id=g.line_id
    JOIN billing_order o ON o.id=l.order_id JOIN tenant t ON t.id=o.tenant_id
    SET g.starts_at=UTC_TIMESTAMP()-INTERVAL 2 MONTH-INTERVAL 1 SECOND,g.ends_at=UTC_TIMESTAMP()-INTERVAL 1 SECOND
    WHERE t.code='${username}' AND o.id=${active} AND g.tenant_id=${tenantId}
      AND o.tenant_id=g.tenant_id AND g.kind='SUBSCRIPTION' AND g.credited=1;
    SELECT ROW_COUNT();`
  const changed = execFileSync(
    'docker',
    ['exec', '-i', 'icode-v2-db-1', 'sh', '-c', 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -N -B -uicode icode'],
    { encoding: 'utf8', input: sql },
  ).trim()
  assert.equal(changed, '1')
  await assertCredits(43, 23, 20, 0, 9)
  await buyer('!/v2/flow/context', null, 'GET', 403)
  const expired = (await buyer('/assets')).grants.find((g) => g.status === 'EXPIRED')
  assert.equal(expired.offerId, offerId)
  const restored = await purchase()
  await simulate(restored)
  await assertCredits(63, 63, 0, 2, 25)
  await simulate(restored)
  await assertCredits(63, 63, 0, 2, 25)
  pass('实际到期后撤席位和功能、永久余量保留、受限额度冻结、重新开通无重复发放')
}
await Promise.all(
  packs.map(({ id }, index) =>
    owner('/catalog/' + id, { ...[pack, independent][index], active: false, version: 1 }, 'PUT'),
  ),
)
await owner('/catalog/' + offerId, { ...offer, version: grant.version, active: false }, 'PUT')
assert(!(await buyer('/shop')).offers.some((o) => o.id === offerId))
pass('商品下架')
