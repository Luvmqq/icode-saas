import { openPasswordForm } from './login-form.mjs'
// Browser operations against a disposable local service. Fixture APIs create new SKUs,
// new labels and two throwaway counterparties; every logged business operation uses the UI.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
import { context } from './demo-session.mjs'
const api = 'http://127.0.0.1:18191'
process.env.DEMO_ORIGIN = api
const ctx = context(),
  key = randomUUID().slice(0, 7)
const port = Number(process.env.FLOW_WEB_PORT || 18191)
assert(Number.isInteger(port) && port > 0 && port < 65536)
const site = 'http://127.0.0.1:' + port
const flow = '/api/v2/flow'
const rows = [],
  errors = []
const dir = resolve(import.meta.dirname, '../../tmp')
mkdirSync(dir, { recursive: true })
// --pages isolates the 500-row boundary from the seven-account workflow.
const pagesOnly = process.argv.includes('--pages')
const report = resolve(dir, pagesOnly ? 'flow-pages.json' : 'flow-ops.json')
const save = () => writeFileSync(report, JSON.stringify(rows, null, 2))
function ok(u, action) {
  if (!ordinary.includes(u.name)) return
  const row = { user: u.name, path: u.page, action, result: 'PASS' }
  if (!rows.some((r) => r.user === row.user && r.action === action && r.path === row.path)) rows.push(row)
  save()
}
const pause = (ms) => new Promise((done) => setTimeout(done, ms))
const randomSecret = randomUUID()
const prefix = '验收' + key
const owner = await ctx.login('owner')
assert((await owner('/v2/billing/finance')).sandbox)
const planId = (await owner('/platform/plans')).find((o) => o.active).id
async function partner(kind) {
  const code = 'flow' + kind.slice(0, 1).toLowerCase() + key
  const company = {
    kind,
    code,
    active: true,
    name: prefix + kind,
    email: 'flow@example.test',
    contact: '渠道测试',
  }
  await owner('/platform/tenants', { company, username: code, password: randomSecret, planId })
  return code
}
const [maker, down] = pagesOnly ? [] : await Promise.all([partner('MAKER'), partner('DEALER')])
const ordinary = ['admin', 'admin_b', 'dealer', 'keeper', 'keeper_b', 'shop1', 'shop2']
const qr = createRequire(new URL('../frontend/package.json', import.meta.url))('qrcode')
const imagePath = resolve(dir, 'flow-camera-' + key + '.y4m')
const sample = 'CAMERA-' + key
const matrix = qr.create(sample, { errorCorrectionLevel: 'M' }).modules
const side = 640,
  pixels = Buffer.alloc(side * side, 238),
  step = Math.floor(side / (matrix.size + 12)),
  left = Math.floor((side - matrix.size * step) / 2)
for (let i = 0; i < matrix.size; i++)
  for (let j = 0; j < matrix.size; j++)
    if (matrix.get(i, j))
      for (let k = 0; k < step; k++)
        pixels.fill(
          16,
          side * (left + i * step + k) + left + j * step,
          side * (left + i * step + k) + left + (j + 1) * step,
        )
writeFileSync(
  imagePath,
  Buffer.concat([
    Buffer.from('YUV4MPEG2 W640 H640 F10:1 Ip A1:1 C420jpeg\nFRAME\n'),
    pixels,
    Buffer.alloc((side * side) / 2, 128),
  ]),
)
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || undefined,
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--use-file-for-fake-video-capture=' + imagePath,
  ],
})
const b = (root, name) => root.getByRole('button', { name, exact: true })
const field = (root, word) => root.locator('label').filter({ hasText: word }).first()
const pick = (root, word, v) => field(root, word).locator('select').selectOption(String(v))
const box = (root, word, v) => field(root, word).locator('input').first().fill(String(v))
const cell = (root, text) =>
  root
    .locator('tbody tr')
    .filter({ has: root.page().getByText(String(text), { exact: true }) })
    .first()
const idrow = (root, id) => cell(root, String(id))
const F = (u) => u.p.locator('.flow-pane, .ct').first()
let last = ''
async function enter(name) {
  const p = await browser.newPage({
    viewport: { width: 1536, height: 940 },
    permissions: ['camera', 'clipboard-read', 'clipboard-write'],
    timezoneId: 'UTC',
  })
  p.setDefaultTimeout(11000)
  p.on('pageerror', (e) => errors.push([name, 'page error', e.name]))
  p.on('dialog', (d) => d.accept())
  await p.goto(site + '/login')
  await openPasswordForm(p)
  await p.locator('[autocomplete=username]').fill(name)
  await p
    .locator('[autocomplete=current-password]')
    .fill(ordinary.includes(name) ? ctx.password(name) : randomSecret)
  await b(p, '继续').click()
  await p.waitForURL('**/app/**')
  if (!ordinary.includes(name)) {
    const csrf = (await (await p.request.get(site + '/api/auth/csrf')).json()).token
    const billing = site + '/api/v2/billing'
    const offer = (await (await p.request.get(billing + '/shop')).json()).offers.find(
      (o) => o.kind === 'PERMANENT' && o.features.includes('TRACE'),
    )
    const buy = (path, data) => p.request.post(billing + path, { data, headers: { 'X-CSRF-TOKEN': csrf } })
    const order = await (
      await buy('/orders', {
        requestId: randomUUID(),
        channel: 'WECHAT',
        items: [{ offerId: offer.id, version: offer.version, qty: 1 }],
      })
    ).json()
    assert((await buy('/orders/' + order.id + '/simulate', {})).ok())
  }
  const c = await (await p.request.get(site + flow + '/context')).json()
  assert.ok(c.tenant, name + ' flow subscription missing')
  const u = {
    p,
    name,
    id: c.tenant.id,
    code: c.tenant.code,
    label: c.tenant.name,
    page: '',
    region: name === 'shop2' ? '上海市黄浦区' : '江苏省南京市',
  }
  return u
}
async function read(u, path) {
  const response = await u.p.request.get(site + flow + path)
  assert(response.ok(), 'fixture ' + path.split('?')[0] + ' HTTP ' + response.status())
  return response.json()
}
const wait = async (u) => {
  if (u.page === 'stocktake') await u.p.locator('.ct[aria-busy=false]').waitFor()
  else {
    await u.p.locator('.flow-pane').waitFor()
    await u.p.locator('.f-load').waitFor({ state: 'detached' })
  }
}
async function goto(u, page) {
  last = u.name + ' / ' + page
  u.page = page
  await u.p.goto(site + '/app/' + page)
  await wait(u)
  assert(u.p.url().endsWith('/app/' + page), last + ' route')
  assert.equal(await F(u).locator('[role=alert]:visible').count(), 0, last + ' load')
  ok(u, '打开菜单，加载授权范围内的记录')
  return F(u)
}
async function edit(u, path, button, action, status = 200) {
  last = u.name + ' / ' + u.page + ' / ' + action
  const reload =
    status === 200 && u.page !== 'stocktake'
      ? u.p
          .waitForResponse((r) => new URL(r.url()).pathname === flow + '/context', { timeout: 3200 })
          .catch(() => null)
      : null
  const response = u.p.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === flow + path,
  )
  await button.click()
  const r = await response
  const body = await r.text()
  const info = body ? JSON.parse(body) : {}
  assert.equal(r.status(), status, last + ' ' + r.status() + ' ' + (info.message || ''))
  if (status === 200) {
    if (reload) await reload
    await wait(u)
    assert.equal(await F(u).locator('[role=alert]:visible').count(), 0, last + ' form alert')
  } else {
    await F(u).locator('[role=alert]').first().waitFor()
    await query(u, '/context', () => b(F(u), '重试').click())
    assert.equal(await F(u).locator('[role=alert]').count(), 0)
    ok(u, '业务受限后点击重试，重新加载有效数据')
  }
  ok(u, action)
  return info
}
async function query(u, path, callback) {
  const [r] = await Promise.all([
    u.p.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname === flow + path),
    callback(),
  ])
  const data = await r.json()
  assert(r.ok(), u.name + ' GET ' + path + ' ' + r.status())
  await wait(u)
  return data
}
async function labels(name, units, cartons, pallets) {
  const user = await ctx.login(name)
  const sku = 'OF-' + name + '-' + key
  let batchId, productId
  if (units) {
    productId = (await user('/products', { name: '仓配' + sku, sku })).id
    batchId = (await user('/v2/print/batches', { productId, batchNo: sku, producedOn: '2026-12-01' })).id
  }
  const path = '/v2/print/orders'
  const { id } = await user(path, { requestKey: randomUUID(), units, cartons, pallets, batchId, site: api })
  let job
  for (let i = 0; i < 300; i++) {
    job = await user(path + '/' + id)
    if (job.status === 'READY') break
    await pause(300)
  }
  assert.equal(job.status, 'READY')
  const rows = []
  for (let at = 1; at <= job.quantity; at += 250) {
    rows.push(
      ...(
        await user(path + '/' + id + '/export', {
          format: 'PDF',
          start: at,
          count: Math.min(250, job.quantity - at + 1),
        })
      ).labels,
    )
  }
  await user(path + '/' + id + '/deliver', { lost: [] })
  const by = (k) => rows.filter((o) => o.kind === k).map((o) => o.token)
  return {
    productId,
    batchId,
    sku,
    items: by('UNIT'),
    boxes: by('CARTON'),
    pallets: by('PALLET'),
    serial: (t) => rows.find((i) => i.token === t).serial,
  }
}
async function locations(u) {
  const f = await goto(u, 'sites')
  const area = prefix + u.name
  await b(f, '登记门店').click()
  await box(f, '门店名称', area)
  await box(f, '所在区域', u.region)
  await box(f, '联系方式', '服务台' + key)
  const shop = await edit(u, '/sites', b(f, '保存'), '登记门店和联系方式')
  await b(f, '新建仓库').click()
  for (const k of ['wh', 'alt']) {
    await box(f, '仓库名称', area + k)
    await box(f, '所在区域', u.region)
    await pick(f, '归属门店', k === 'wh' ? shop.id : 0)
    u[k] = (await edit(u, '/sites', b(f, '保存'), k === 'wh' ? '新增门店仓并绑定网点' : '新增独立仓库')).id
  }
  const sites = await read(u, '/context')
  assert(sites.warehouses.some((s) => s.id === u.wh && s.shop_id === shop.id))
  ok(u, '核对门店仓与独立仓')
}
async function invite(u, v, decline) {
  const f = await goto(u, 'partners')
  await box(f, '下游企业编号', v.code)
  await box(f, '授权销售区域', '江苏省')
  const { id } = await edit(u, '/partners', b(f, '发出邀请'), '发出合作邀请')
  const panel = await goto(v, 'partners')
  const row = cell(panel, u.label)
  const reply = decline ? '谢绝' : '接受'
  await edit(v, '/partners/' + id, b(row, reply), reply + '上游邀请')
  if (decline) return
  for (const [label, contact] of [
    ['店名', false],
    ['联系方式', true],
  ]) {
    await row.getByLabel(label, { exact: true }).check()
    await edit(v, '/partners/' + id, b(row, '保存授权'), '勾选' + label + '并保存资料授权')
    const foreign = (await read(u, '/context')).warehouses.find((w) => w.id === v.wh)
    assert(foreign.shop_name.includes(key))
    assert.equal(Boolean(foreign.contact), contact)
  }
  await row.getByLabel('店名', { exact: true }).uncheck()
  await row.getByLabel('联系方式', { exact: true }).uncheck()
  await edit(v, '/partners/' + id, b(row, '保存授权'), '撤销店名和联系方式授权')
  const hidden = (await read(u, '/context')).warehouses.find((w) => w.id === v.wh)
  assert(!hidden.contact && !hidden.shop_name)
  const actor = ordinary.includes(u.name) ? u : v
  const grid = await goto(actor, 'partners')
  await edit(
    actor,
    '/partners/' + id,
    b(cell(grid, actor === v ? u.label : v.label), '终止'),
    '终止本次独立合作',
  )
}
const tokenList = (items) => (Array.isArray(items) ? items.join('\n') : items)
async function warehouse(u, page, siteId = u.wh) {
  const f = await goto(u, page)
  const select = field(f, '操作仓库').locator('select')
  if ((await select.inputValue()) !== String(siteId))
    await query(u, '/stock', () => select.selectOption(String(siteId)))
  assert.equal(await select.inputValue(), String(siteId))
  ok(u, '切换操作仓库并核对库存')
  return f
}
async function inventory(u) {
  const f = await warehouse(u, 'stock')
  if (await b(f, '下一页').count()) {
    await query(u, '/stock', () => b(f, '下一页').click())
    await query(u, '/stock', () => b(f, '返回首页').click())
    ok(u, '库存超过五百件翻页与返回')
  }
  const item = (await read(u, '/stock?warehouse=' + u.wh)).find(
    (r) => r.state === 'AVAILABLE' && r.writable && !r.recalled && !r.pallet,
  )
  assert(item, 'isolated inventory required for ' + u.name)
  const search = f.getByPlaceholder('商品、批次、序号或标签码')
  await search.fill(item.token)
  await query(u, '/stock', () => b(f, '查询').click())
  assert.equal(await f.locator('tbody tr').count(), 1)
  ok(u, '按单品码查询并核对唯一库存')
  await query(u, '/stock', () => pick(f, '库存状态', 'AVAILABLE'))
  ok(u, '库存状态筛选')
  await u.p.bringToFront()
  await f.getByTitle('复制单品码').first().click()
  await u.p.getByText('已复制标签码', { exact: true }).first().waitFor()
  ok(u, '复制单品码')
  await f.locator('button.f-code').first().click()
  assert.equal(await f.locator('textarea').inputValue(), item.token)
  await b(f, '清空').click()
  assert.equal(await f.locator('textarea').inputValue(), '')
  ok(u, '库存标签填入与清空')
}
async function sell(u, token, expected = 200) {
  const f = await warehouse(u, 'stock')
  await f.getByPlaceholder('填写销售单号').fill('R-' + key)
  await f.locator('textarea').fill(token)
  const result = await edit(
    u,
    '/sale',
    b(f, '登记售出'),
    expected === 200 ? '单品售出并核对扣减' : '拦截召回或重复售出',
    expected,
  )
  if (expected === 200) assert.equal(result.count, 1)
}
async function packing(u, kind, parent, items, status = 200) {
  const f = await warehouse(u, 'packing')
  const mode = { pack: '装箱 / 组托', unpack: '拆箱 / 拆托', inbound: '生产入库' }[kind]
  const name = { pack: '确认关联', unpack: '解除关联', inbound: '确认入库' }[kind]
  await b(f, mode).click()
  if (
    kind !== 'inbound' &&
    (await b(f, '下一页').count()) &&
    !rows.some((r) => r.user === u.name && r.path === 'packing' && r.action.includes('翻页'))
  ) {
    await query(u, '/stock', () => b(f, '下一页').click())
    await query(u, '/stock', () => b(f, '返回首页').click())
    ok(u, '包装库存翻页与返回')
  }
  if (kind === 'inbound') {
    await f.getByPlaceholder('商品、批次、序号或标签码').fill(key)
    await query(u, '/stock', () => b(f, '查询').click())
    ok(u, '按生产批次查询待入库标签')
    const button = f.locator('.f-pool button').filter({ hasText: key }).first()
    await button.click()
    await b(f, '清空').click()
    ok(u, '待入库码池选择与清空')
  } else {
    const target = f.getByPlaceholder('输入标签码或扫码链接')
    if (kind === 'pack' && (await f.locator('.f-pool button').filter({ hasText: parent }).count())) {
      await f.locator('.f-pool button').filter({ hasText: parent }).first().click()
      ok(u, '选择已交付外包装')
    } else if (kind === 'unpack') {
      await f.getByPlaceholder('商品、批次、序号或标签码').fill(parent)
      await query(u, '/stock', () => b(f, '查询').click())
      ok(u, '按包装码查询关联的单品')
      const row = f
        .locator('tr')
        .filter({ has: u.p.getByTitle(parent, { exact: true }) })
        .first()
      await b(row, '选作外包装').click()
      ok(u, '从库存选择已装包装')
    }
    if ((await target.inputValue()) !== parent) await target.fill(parent)
  }
  await f.getByPlaceholder('选填').fill(prefix + '包装')
  await f.locator('textarea').fill(tokenList(items))
  const result = await edit(
    u,
    '/' + kind,
    b(f, name),
    status === 200 ? mode + ' · ' + name : '拦截跨厂混箱',
    status,
  )
  if (status === 200) assert(result.count > 0)
  return result
}
async function shipment(u, v, items, kind = 'SHIP', status = 200, from = u.wh, to = v.wh) {
  const f = await warehouse(u, 'shipping', from)
  const title = { SHIP: '发货', TRANSFER: '调拨', RETURN: '退货' }[kind]
  await b(f, title).click()
  if (
    (await b(f, '下一页').count()) &&
    !rows.some((r) => r.user === u.name && r.path === 'shipping' && r.action.includes('翻页'))
  ) {
    await query(u, '/stock', () => b(f, '下一页').click())
    await query(u, '/stock', () => b(f, '返回首页').click())
    ok(u, '发运库存翻页与返回')
  }
  if (kind === 'TRANSFER') {
    const search = f.getByPlaceholder('商品、批次、序号或标签码')
    await search.fill(items)
    const found = await query(u, '/stock', () => b(f, '查询').click())
    assert.equal(found.length, 1)
    assert.equal(found[0].warehouse_id, from)
    await f.getByTitle(items, { exact: true }).first().click()
    assert.equal(await f.locator('textarea').inputValue(), items)
    ok(u, '出库前按标签查询、核对来源仓并选择单品')
  }
  await pick(f, '目的仓库', to)
  await f.getByPlaceholder('选填').fill(prefix + '物流')
  const body = f.locator('textarea')
  await body.fill(tokenList(items))
  await b(f, '清空').click()
  assert.equal(await body.inputValue(), '')
  ok(u, '清空出库标签')
  await body.fill(tokenList(items))
  const order = await edit(
    u,
    '/shipments',
    b(f, '确认' + title),
    status === 200 ? '确认' + title : status === 403 ? '拒绝跨厂家写入' : '拦截区域或包装不符出库',
    status,
  )
  if (status === 200) {
    await b(f, '刷新').click()
    await wait(u)
    const row = idrow(f, order.id)
    await b(row, '明细').click()
    await f.getByText('发货单 #' + order.id, { exact: true }).waitFor()
    await u.p.bringToFront()
    await f.locator('button.f-code').first().click()
    await u.p.getByText('已复制标签码', { exact: true }).first().waitFor()
    ok(u, '复制发运单内单品码')
    await b(f, '关闭').click()
    ok(u, '刷新发货记录、查看及关闭原单明细')
  }
  return order
}
async function release(u, id, cancel = false, status = 200) {
  const f = await goto(u, 'shipping')
  await f.getByLabel('单据状态').selectOption('HELD')
  const title = cancel ? '撤销' : '放行'
  await edit(
    u,
    '/shipments/' + id + (cancel ? '/cancel' : '/release'),
    b(idrow(f, id), title),
    status === 200 ? '筛选待放行并' + title : '未审批前禁止放行',
    status,
  )
}
async function receive(u, id, mode = 'RECEIVED', token = '', readonly = false) {
  const f = await goto(u, 'receiving')
  await f.getByLabel('单据状态').selectOption('TRANSIT')
  await b(f, '刷新').click()
  await wait(u)
  const row = idrow(f, id)
  await b(row, readonly ? '明细' : '验收').click()
  await f.getByText('发货单 #' + id, { exact: true }).waitFor()
  ok(u, '筛选在途、刷新、查看物流明细')
  if (readonly) {
    assert.equal(await b(f, '确认签收').count(), 0)
    await b(f, '关闭').click()
    ok(u, '只读厂家单据无验收入口')
    return
  }
  const title = { RECEIVED: '签收', CHECK: '待检', SHORT: '短少', REFUSED: '拒收' }[mode]
  await b(f, title).click()
  if (token) {
    const code = f.getByTitle(token, { exact: true }).first()
    if (await code.count()) await code.click()
    else await f.locator('textarea').fill(token)
    assert.equal(await f.locator('textarea').inputValue(), token)
    await b(f, '清空').click()
    await f.locator('textarea').fill(token)
    ok(u, '选择标签并清空验收清单')
  }
  if (mode !== 'RECEIVED') await f.getByPlaceholder('记录现场情况').fill(prefix + title)
  const result = await edit(
    u,
    '/shipments/' + id + '/receive',
    b(f, '确认' + title),
    token ? '按标签' + title : '整单确认' + title,
  )
  assert(result.count > 0)
}
async function transfer(u, token) {
  const o = await shipment(u, u, token, 'TRANSFER', 200, u.wh, u.alt)
  await receive(u, o.id)
  const back = await shipment(u, u, token, 'TRANSFER', 200, u.alt, u.wh)
  await receive(u, back.id)
}
async function policy(u, v, item, mode) {
  const f = await goto(u, 'regions')
  const form = f.locator('form').first()
  await pick(form, '渠道商', v.id)
  await pick(form, '产品', item.productId)
  await box(form, '允许区域', '江苏省')
  await pick(form, '跨区发货', mode)
  await box(form, '异地扫码时段', '24')
  await box(form, '去重预警件数', '2')
  const name = { WARN: '只预警', APPROVE: '审批放行', BLOCK: '直接拦截' }[mode]
  const r = await edit(u, '/policies', b(f, '保存规则'), '新增或更新指定产品区域策略 · ' + name)
  assert((await read(u, '/regions')).policies.some((p) => p.id === r.id && p.mode === mode))
}
async function decision(u, shipmentId, mode) {
  const f = await goto(u, 'regions')
  const w = (await read(u, '/regions')).warnings.find((w) => w.shipment_id === shipmentId)
  assert(w)
  const open = w.state === 'PENDING' ? '审批' : '调查'
  const row = cell(f, '发货单 #' + shipmentId)
  await b(row, open).click()
  const form = f.getByRole('dialog')
  await form.getByRole('button').first().click()
  await b(row, open).click()
  await form.locator('select').selectOption(mode)
  const name = { APPROVED: '批准', DENIED: '拒绝', VIOLATION: '确认违规', CLOSED: '办结' }[mode]
  await form.locator('textarea').fill(prefix + name)
  await edit(u, '/warnings/' + w.id, b(form, '确认处理'), open + ' · ' + name)
  assert((await read(u, '/regions')).warnings.find((row) => row.id === w.id).state === mode)
}
async function issue(u, shipmentId, serial, action, token) {
  const f = await goto(u, 'returns')
  const problem = (await read(u, '/cases')).find(
    (c) => c.shipment_id === shipmentId && c.serial === serial && c.state === 'OPEN',
  )
  assert(problem, 'case missing')
  const row = f.locator('tr').filter({ hasText: serial }).filter({ hasText: '待处理' }).first()
  await b(row, '处理').click()
  const dialog = f.getByRole('dialog')
  await dialog.locator('button[type=button]').first().click()
  await b(row, '处理').click()
  ok(u, '取消处理弹窗并重新进入差异工单')
  await dialog.locator('select').selectOption(action)
  if (token) await dialog.locator('input').fill(token)
  const result = {
    PASS: '检验合格',
    SCRAP: '检验报废',
    RECEIVE: '短少补收',
    LOSS: '短少报损',
    BACK: '拒收返运',
    REPLACE: '短少补发',
  }[action]
  await dialog
    .locator('textarea')
    .last()
    .fill(prefix + result)
  await edit(u, '/cases/' + problem.id, b(dialog, '确认处理'), '差异复核 · ' + result)
}
async function recall(u, item, close = false) {
  const f = await goto(u, 'recall')
  if (close) {
    const id = (await read(u, '/recalls')).find((r) => r.batch_id === item.batchId && r.active).id
    await edit(u, '/recalls/' + id + '/close', b(cell(f, item.sku), '解除召回'), '人工确认解除召回')
  } else {
    await pick(f, '产品与批次', item.batchId)
    await box(f, '售后联系方式', '验收服务台')
    await f.locator('textarea').fill(prefix + '专用验收商品，临时隔离')
    await edit(u, '/recalls', b(f, '启动召回'), '发起指定批次召回')
  }
}
async function track(u, item, token, scope = '单品') {
  const f = await goto(u, 'tracking')
  const search = f.locator('form input')
  await search.fill(token)
  const info = await query(u, '/trace', () => b(f, '查询').click())
  assert(info.items.length > 0)
  const trigger = f.locator('details.f-trace summary').first()
  await trigger.click()
  await trigger.click()
  ok(u, scope + '追溯、收起并展开时间线')
  const sampleRow = f.locator('tbody tr').filter({ hasText: item.sku }).first()
  if (await sampleRow.count()) {
    await query(u, '/trace', () => b(sampleRow, '查单品').click())
    ok(u, '库存批次快捷查单品')
    await query(u, '/trace', () => sampleRow.locator('button.f-code').click())
    ok(u, '按库存批次追踪')
    if (await b(f, '下一页').count()) {
      await query(u, '/trace', () => b(f, '下一页').click())
      await query(u, '/trace', () => b(f, '回到首页').click())
      ok(u, '批次超过百件时追溯翻页与返回')
    }
    for (const title of ['查整箱', '查整托'])
      if (await b(sampleRow, title).count()) {
        await query(u, '/trace', () => b(sampleRow, title).click())
        ok(u, '库存快捷' + title)
      }
  }
  return info
}

async function countStart(u, makerId) {
  const f = await goto(u, 'stocktake')
  await b(f, '刷新').click()
  await wait(u)
  await pick(f, '仓库', u.wh)
  await pick(f, '厂家', makerId)
  await box(f, '盘点备注', prefix + '实盘')
  const count = await edit(
    u,
    '/stocktakes',
    b(f, '发起盘点'),
    makerId ? '按厂授权发起盘点' : '选择全仓厂家发起盘点',
  )
  await f.getByText('扫码核对', { exact: true }).first().waitFor()
  ok(u, '刷新盘点记录')
  return count.id
}
async function countFlow(u, makerId = 0) {
  const first = await countStart(u, makerId)
  const f = F(u)
  const reason = () => f.getByPlaceholder('填写核对结果、差异原因或取消原因')
  await reason().fill(prefix + '重盘')
  await edit(u, '/stocktakes/' + first + '/cancel', b(f, '取消盘点'), '取消未提交盘点')
  const countId = await countStart(u, makerId)
  const path = '/stocktakes/' + countId
  const lines = []
  let after = 0
  do {
    const chunk = await read(u, '/stock?warehouse=' + u.wh + '&after=' + after)
    lines.push(...chunk.filter((l) => l.state === 'AVAILABLE' && (!makerId || l.maker_id === makerId)))
    after = chunk.length === 500 ? chunk.at(-1).item_id : 0
  } while (after)
  assert(lines.length >= 2, 'stocktake scope ' + u.name)
  assert(lines.every((l) => l.batch_no.endsWith(key)))
  await b(f, '记录').click()
  await wait(u)
  const record = f
    .locator('tbody tr')
    .filter({ hasText: '#' + countId + ' ·' })
    .first()
  await b(record, '继续盘点').click()
  await wait(u)
  ok(u, '返回记录并继续未完成盘点')
  await b(f, '刷新').click()
  await wait(u)
  ok(u, '刷新单据明细')
  if (lines.length > 50) {
    await b(f, '下一页').click()
    await wait(u)
    await b(f, '返回首页').click()
    await wait(u)
    ok(u, '盘点明细下一页与返回首页')
  }
  const q = f.getByLabel('盘点查询')
  await q.fill(lines[0].serial)
  await query(u, path, () => b(f, '查询').click())
  assert.equal(await f.locator('tbody tr').count(), 1)
  await q.fill('')
  await query(u, path, () => f.getByLabel('明细状态').selectOption('EXPECTED'))
  ok(u, '按序号查询并筛选未核对商品')
  const scan = async (tokens, label) => {
    await f.locator('textarea').fill(tokenList(tokens))
    return edit(u, path + '/scan', b(f, '核对标签'), label)
  }
  const missing = makerId ? 0 : 1
  const group = lines.slice(missing)
  assert.equal(
    (
      await scan(
        group.map((l) => l.token),
        '按单品码核对账面库存',
      )
    ).count,
    group.length,
  )
  assert.equal((await scan(group[0].token, '重复核对不重复计数')).repeated, 1)
  await reason().fill(prefix + '实盘复核')
  await f.locator('.checkbox input[type=checkbox]').first().check()
  const result = await edit(
    u,
    path + '/submit',
    b(f, '提交盘点'),
    missing ? '人工确认差异并隔离' : '盘点一致并结案',
  )
  assert.equal(result.isolated, missing)
  if (missing) {
    await b(f, '记录').click()
    await wait(u)
    await b(record, '查看差异').click()
    await wait(u)
    ok(u, '从单据进入差异复核')
    await b(f, '确认盘亏').click()
    await wait(u)
    await b(f, '全选本页待查').click()
    await b(f, '取消全选').click()
    await f.locator('.cell-actions input[type=checkbox]').first().check()
    ok(u, '全选本页、取消全选并单选隔离项')
    await f.getByLabel('复核意见').fill(prefix + '盘亏确认')
    await edit(u, path + '/review', b(f, '批准盘亏 1 件'), '审核盘亏')
    await b(f, '找回恢复').click()
    await wait(u)
    await f.locator('textarea').fill(lines[0].token)
    await f.getByLabel('复核意见').fill(prefix + '找回核验')
    await edit(u, path + '/review', b(f, '核验并恢复'), '找回原标并恢复可售')
    assert.equal((await read(u, path)).found, 1)
  }
  await b(f, '记录').click()
  await wait(u)
  await b(record, '查看').click()
  await wait(u)
  await f.locator('summary').click()
  assert((await f.locator('.pi-list').count()) > 0)
  ok(u, '查看结案盘点及审批日志')
}
async function camera(u) {
  const f = await goto(u, 'tracking')
  await u.p.bringToFront()
  await b(f, '相机扫码').click()
  await u.p.waitForFunction((t) => document.querySelector('.flow-pane form input')?.value === t, sample, {
    timeout: 5000,
  })
  ok(u, '相机扫码识别本地合成二维码')
}
async function scopeMenu(u, page, label, record) {
  const f = await goto(u, page)
  if (page === 'sites') {
    await f
      .getByText(prefix + 'dealerwh', { exact: true })
      .first()
      .waitFor()
    assert.equal(await b(f, '保存').count(), 0)
  }
  if (page === 'partners') assert.equal(await b(f, '发出邀请').count(), 0)
  if (page === 'recall') {
    assert.equal(await b(f, '启动召回').count(), 0)
    assert.equal(await b(f, '解除召回').count(), 0)
    await cell(f, record).waitFor()
    assert((await cell(f, record).innerText()).includes('已解除'))
  }
  if (page === 'regions') {
    assert.equal(await b(f, '保存规则').count(), 0)
    if (['shop1', 'shop2'].includes(u.name)) {
      await f.getByText('本店收货区域', { exact: true }).waitFor()
      await f
        .getByText(prefix + u.name + 'wh', { exact: true })
        .first()
        .waitFor()
      assert(
        (await f
          .locator('tbody tr')
          .filter({ hasText: prefix + u.name + 'wh' })
          .count()) >= 2,
      )
      ok(u, '核对本门店收货区域和已完成配送目的仓')
    } else {
      await cell(f, '发货单 #' + record).waitFor()
      await f.locator('tbody tr').filter({ hasText: key }).first().waitFor()
      assert.equal(await b(f, '审批').count(), 0)
      assert.equal(await b(f, '调查').count(), 0)
      ok(u, '核对厂家规则和本次跨区发货单，确认无审批和调查权限')
    }
  }
  ok(u, label)
}

async function verifyLedger(users, A, B, D, K, S, T, X, Y) {
  // Compute the expected disposition independently from API responses. Every delivered
  // unit must have exactly one holder, including lost, scrapped and already sold items.
  const expected = new Map()
  for (const [maker, items, n] of [
    [A, X, 26],
    [B, Y, 16],
  ]) {
    items.forEach((t, i) => expected.set(t, { maker, owner: i < n ? D : maker, state: 'AVAILABLE' }))
  }
  const assign = (owner, items, indexes, state = 'AVAILABLE') => {
    for (const i of indexes) Object.assign(expected.get(items[i]), { owner, state })
  }
  assign(A, X, [2, 20])
  assign(B, Y, [7, 10])
  assign(S, X, [1, 3, 7, 8, 13, 14])
  assign(S, Y, [0, 1, 2, 3])
  assign(T, X, [5, 19])
  assign(T, Y, [4, 5, 8, 9])
  assign(D, X, [10, 11], 'LOST')
  assign(S, X, [12], 'SCRAPPED')
  assign(A, X, [34], 'SOLD')
  assign(B, Y, [23], 'SOLD')
  assign(D, X, [17, 18], 'SOLD')
  assign(D, Y, [13], 'SOLD')
  assign(S, X, [0], 'SOLD')
  assign(T, X, [4], 'SOLD')
  for (const u of users) {
    const f = await warehouse(u, 'stock')
    const got = []
    let cursor = 0
    while (true) {
      const chunk = await read(u, '/stock?warehouse=' + u.wh + '&after=' + cursor)
      got.push(...chunk)
      if (chunk.length < 500) break
      cursor = chunk.at(-1).item_id
    }
    const size = [...expected.values()].filter((x) => x.owner.id === u.id).length
    assert.equal(got.length, size, u.name + ' quantity')
    const sites = (await read(u, '/context')).warehouses
    assert.equal(
      sites.find((w) => w.id === u.wh).available,
      got.filter((r) => r.state === 'AVAILABLE').length,
    )
    assert.equal(sites.find((w) => w.id === u.alt).available, 0)
    assert.equal(new Set(got.map((item) => item.token)).size, size, u.name + ' duplicate')
    for (const item of got) {
      const projected = expected.get(item.token)
      assert(projected)
      assert.equal(item.holder_id, projected.owner.id)
      assert.equal(item.warehouse_id, projected.owner.wh)
      assert.equal(item.maker_id, projected.maker.id)
      assert.equal(item.state, projected.state)
      assert.equal(item.writable, u !== K || projected.maker === A)
    }
    const first = got[0]
    await f.getByPlaceholder('商品、批次、序号或标签码').fill(first.token)
    await query(u, '/stock', () => b(f, '查询').click())
    assert.equal(await f.locator('tbody tr').count(), 1)
    assert((await f.locator('tbody tr').innerText()).includes(first.serial))
    ok(u, '核对批次每件库存、所属仓库、可写范围及业务终态')
    const foreign = u.id === D.id ? X[0] : X[6]
    await f.getByPlaceholder('商品、批次、序号或标签码').fill(foreign)
    const outside = await query(u, '/stock', () => b(f, '查询').click())
    assert.equal(outside.length, 0)
    ok(u, '仓库按其他企业单品码查询无结果')
  }
}

async function checkPages() {
  const A = await enter('admin')
  await locations(A)
  const lot = await labels('admin', 501, 0, 0)
  await packing(A, 'inbound', '', lot.items)
  for (const page of ['stock', 'shipping', 'packing']) {
    const panel = await warehouse(A, page)
    const last = await query(A, '/stock', () => b(panel, '下一页').click())
    assert.equal(last.length, 1)
    assert.equal(last[0].batch_no, lot.sku)
    const first = await query(A, '/stock', () => b(panel, '返回首页').click())
    assert.equal(first.length, 500)
    assert.equal(new Set([...first, ...last].map((r) => r.item_id)).size, 501)
    assert(first.every((r) => r.batch_no === lot.sku))
    ok(A, '五百零一件库存翻页、末页一件并返回首页，检查无重复漏项')
  }
  await track(A, lot, lot.items.at(-1))
  assert(rows.some((r) => r.action.includes('追溯翻页')))
  assert((await read(A, '/stock?recent=true')).at(-1).batch_no === lot.sku)
  ok(A, '超过五百件库存时，批次追溯展示最新入库记录')
}
async function workflow() {
  const [A, B, D, K, L, S, T, M, N] = await Promise.all([...ordinary, maker, down].map(enter))
  const users = [A, B, D, K, L, S, T],
    admins = [A, B, D, S, T]
  await Promise.all([...admins, N].map(locations))
  K.wh = L.wh = D.wh
  K.alt = L.alt = D.alt
  console.log('locations', rows.length)
  for (const u of [A, B, D]) await invite(u, N, false)
  for (const u of [D, S, T]) {
    await invite(M, u, true)
    await invite(M, u, false)
  }
  console.log('partners', rows.length)
  const [a, batchB, d, s, t] = await Promise.all([
    labels('admin', process.env.FLOW_BULK ? 532 : 108, 4, 1),
    labels('admin_b', 32, 4, 1),
    labels('dealer', 0, 6, 3),
    labels('shop1', 0, 1, 1),
    labels('shop2', 0, 1, 1),
  ])
  const X = a.items,
    Y = batchB.items
  await Promise.all([packing(A, 'inbound', '', X), packing(B, 'inbound', '', Y)])
  for (const [u, g, receiver] of [
    [A, a, K],
    [B, batchB, L],
  ]) {
    const six = g.items.slice(0, 6)
    await packing(u, 'pack', g.boxes[0], six)
    await packing(u, 'pack', g.pallets[0], g.boxes[0])
    await track(u, g, g.pallets[0], '托盘')
    await packing(u, 'unpack', g.pallets[0], g.pallets[0])
    await packing(u, 'unpack', g.boxes[0], g.boxes[0])
    await packing(u, 'pack', g.boxes[0], six)
    await packing(u, 'pack', g.pallets[0], g.boxes[0])
    const staged = await shipment(u, D, g.pallets[0])
    if (u === B) await receive(K, staged.id, 'RECEIVED', '', true)
    await receive(receiver, staged.id, 'RECEIVED', g.pallets[0])
    await packing(receiver, 'unpack', g.pallets[0], g.pallets[0])
    await packing(receiver, 'unpack', g.boxes[0], g.boxes[0])
    const bulk = await shipment(u, D, g.items.slice(6, u === A ? 26 : 16))
    await receive(D, bulk.id)
  }
  console.log('supply', rows.length)

  await packing(D, 'pack', d.boxes[0], [X[0], Y[0]], 409)
  await policy(A, D, a, 'APPROVE')
  await policy(B, D, batchB, 'BLOCK')
  await shipment(L, T, Y[7], 'SHIP', 409)
  await policy(B, D, batchB, 'WARN')
  for (const [at, take, recipient] of [
    [0, 4, S],
    [4, 2, T],
  ]) {
    const n = recipient === S ? 0 : 2
    const carrier = recipient === S ? D : L
    const palletCode = d.pallets[n / 2]
    await packing(K, 'pack', d.boxes[n], X.slice(at, at + take))
    await packing(L, 'pack', d.boxes[n + 1], Y.slice(at, at + take))
    await packing(carrier, 'pack', palletCode, [d.boxes[n], d.boxes[n + 1]])
    const result = await track(A, a, palletCode, '混托只显示本厂家')
    assert.equal(result.items.length, take)
    assert.equal((await track(B, batchB, palletCode, '混托只显示本厂家')).items.length, take)
    assert.equal((await track(D, a, palletCode, '混托全量')).items.length, take * 2)
    if (recipient === S) await shipment(K, S, palletCode, 'SHIP', 403)
    const job = await shipment(carrier, recipient, palletCode)
    if (recipient === T) {
      assert.equal(job.state, 'HELD')
      const restricted = await goto(K, 'shipping')
      const restrictedRow = idrow(restricted, job.id)
      await restrictedRow.waitFor()
      assert.equal(await b(restrictedRow, '放行').count(), 0)
      assert.equal(await b(restrictedRow, '撤销').count(), 0)
      ok(K, '混合单未取得全部厂家写入授权时不显示放行和撤销')
      await release(carrier, job.id, false, 409)
      await decision(A, job.id, 'APPROVED')
      await decision(B, job.id, 'CLOSED')
      await release(carrier, job.id)
    }
    await receive(recipient, job.id, 'RECEIVED', palletCode)
    await packing(recipient, 'unpack', palletCode, palletCode)
    await packing(recipient, 'unpack', d.boxes[n], d.boxes[n])
    await packing(recipient, 'unpack', d.boxes[n + 1], d.boxes[n + 1])
    const own = recipient === S ? s : t
    await packing(recipient, 'pack', own.boxes[0], X.slice(at, at + take))
    await packing(recipient, 'pack', own.pallets[0], own.boxes[0])
    await packing(recipient, 'unpack', own.pallets[0], own.pallets[0])
    await packing(recipient, 'unpack', own.boxes[0], own.boxes[0])
  }
  console.log('mix', rows.length)
  const denied = await shipment(K, T, X[15])
  assert.equal(denied.state, 'HELD')
  await decision(A, denied.id, 'DENIED')
  await release(K, denied.id, true)
  const warn = await shipment(L, T, Y[7])
  await decision(B, warn.id, 'VIOLATION')
  await receive(T, warn.id)
  const inspect = await shipment(L, S, Y[8])
  await receive(S, inspect.id, 'REFUSED', Y[8])
  const limited = await goto(K, 'returns')
  const restrictedCase = limited
    .locator('tbody tr')
    .filter({ hasText: batchB.serial(Y[8]) })
    .first()
  await restrictedCase.waitFor()
  assert.equal(await b(restrictedCase, '处理').count(), 0)
  ok(K, '只读厂家拒收工单隐藏处理入口')
  await issue(L, inspect.id, batchB.serial(Y[8]), 'BACK')
  await issue(L, inspect.id, batchB.serial(Y[8]), 'PASS')
  const tInspect = await shipment(D, T, Y[8])
  await receive(T, tInspect.id, 'CHECK', Y[8])
  await issue(T, tInspect.id, batchB.serial(Y[8]), 'PASS')
  const abnormal = await shipment(K, S, X.slice(7, 14))
  for (const [index, mode] of [
    [7, 'SHORT'],
    [8, 'CHECK'],
    [9, 'REFUSED'],
    [10, 'SHORT'],
    [11, 'SHORT'],
    [12, 'CHECK'],
  ]) {
    await receive(S, abnormal.id, mode, X[index])
  }
  await receive(S, abnormal.id)
  await issue(S, abnormal.id, a.serial(X[7]), 'RECEIVE', X[7])
  await issue(S, abnormal.id, a.serial(X[8]), 'PASS')
  await issue(S, abnormal.id, a.serial(X[12]), 'SCRAP')
  await issue(D, abnormal.id, a.serial(X[9]), 'BACK')
  await issue(D, abnormal.id, a.serial(X[9]), 'PASS')
  await issue(K, abnormal.id, a.serial(X[10]), 'LOSS')
  await issue(L, abnormal.id, a.serial(X[11]), 'REPLACE', X[14])
  const replacement = (await read(S, '/shipments?inbound=true')).find(
    (s) => s.kind === 'REPLACE' && s.destination_id === S.wh,
  )
  assert(replacement)
  await receive(S, replacement.id)
  console.log('exceptions', rows.length)
  for (const [store, source, data, item] of [
    [S, A, a, X[2]],
    [T, B, batchB, Y[7]],
  ]) {
    const ret = await shipment(store, D, item, 'RETURN')
    await receive(D, ret.id)
    await issue(D, ret.id, data.serial(item), 'PASS')
    const returned = await shipment(D, source, item, 'RETURN')
    await receive(source, returned.id)
    await issue(source, returned.id, data.serial(item), 'PASS')
  }
  for (const [actor, source, group, unit] of [
    [K, A, a, X[20]],
    [L, B, batchB, Y[10]],
  ]) {
    const ret = await shipment(actor, source, unit, 'RETURN')
    await receive(source, ret.id)
    await issue(source, ret.id, group.serial(unit), 'PASS')
  }
  await policy(A, D, a, 'WARN')
  const extra = await shipment(D, T, X[19])
  await decision(A, extra.id, 'CLOSED')
  await receive(T, extra.id)
  await policy(B, D, batchB, 'APPROVE')
  const heldB = await shipment(D, T, Y[9])
  await decision(B, heldB.id, 'DENIED')
  await release(D, heldB.id, true)
  const b2 = await shipment(D, T, Y[9])
  await decision(B, b2.id, 'APPROVED')
  await release(D, b2.id)
  await receive(T, b2.id)
  console.log('returns', rows.length)

  for (const [u, g, i] of [
    [A, a, 40],
    [B, batchB, 25],
    [D, a, 16],
    [K, a, 17],
    [L, batchB, 11],
    [S, a, 0],
    [T, a, 4],
  ]) {
    await transfer(u, g.items[i])
    await inventory(u)
    const latest = (await read(u, '/stock?recent=true')).reverse().find((r) => r.batch_no === g.sku)
    const logist = u === A ? a : u === B ? batchB : u === S ? s : u === T ? t : d
    if (
      latest?.warehouse_id === u.wh &&
      latest.state === 'AVAILABLE' &&
      latest.writable &&
      !latest.carton &&
      !latest.pallet
    ) {
      const carton = logist.boxes.at(-1),
        pallet = logist.pallets.at(-1)
      await packing(u, 'pack', carton, latest.token)
      await packing(u, 'pack', pallet, carton)
      await track(u, g, latest.token)
      await packing(u, 'unpack', pallet, pallet)
      await packing(u, 'unpack', carton, carton)
    } else await track(u, g, g.items[i])
  }
  for (const [u, item] of [
    [A, a],
    [B, batchB],
  ]) {
    await recall(u, item)
    await sell(u, item.items.at(-1), 409)
    await recall(u, item, true)
  }
  console.log('inventory', rows.length)
  await countFlow(K, A.id)
  await countFlow(L, B.id)
  for (const u of admins) await countFlow(u)
  console.log('counts', rows.length)
  for (const [u, token] of [
    [A, X[34]],
    [B, Y[23]],
    [D, X[17]],
    [K, X[18]],
    [L, Y[13]],
    [S, X[0]],
    [T, X[4]],
  ]) {
    await sell(u, token)
    await sell(u, token, 409)
  }
  await verifyLedger(users, A, B, D, K, S, T, X, Y)
  console.log('sales', rows.length)
  for (const u of users) {
    if (['keeper', 'keeper_b', 'shop1', 'shop2', 'dealer'].includes(u.name))
      await scopeMenu(u, 'regions', '核对渠道或门店区域，不显示新增策略', b2.id)
    if (['keeper', 'keeper_b'].includes(u.name)) {
      await scopeMenu(u, 'partners', '仓管只读核对合作方')
      await scopeMenu(u, 'sites', '仓管只读核对仓库与门店')
    }
    if (![A, B].includes(u)) await scopeMenu(u, 'recall', '下游只读核对召回公告', a.sku)
    await camera(u)
  }
}
try {
  if (pagesOnly) await checkPages()
  else await workflow()
  assert.deepEqual(errors, [])
  console.log('PASS operations', rows.length)
} catch (e) {
  console.error(
    last,
    e.name,
    e.message.split('\n')[0].slice(0, 130),
    e.stack
      .split('\n')
      .filter((r) => r.includes('ops-flow.mjs'))
      .slice(0, 3),
  )
  process.exitCode = 1
} finally {
  save()
  await browser.close()
  unlinkSync(imagePath)
}
