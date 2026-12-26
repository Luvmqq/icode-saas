import { openPasswordForm } from './login-form.mjs'
// Run against an isolated local demo only. Requires Playwright, Chromium and a running worker.
// Set MAKER_FAILURE_FIXTURE=icode-v2 only for local 18191 with the icode-v2 Docker Compose stack.
// This enables failure/retry tests for dedicated newly created requests, then cancels them.
// OPS_USERS narrows the browser matrix while debugging. Keep the evidence file outside the repository.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'
import { context } from './demo-session.mjs'

const port = process.env.TEST_PORT || '18191'
assert.match(port, /^\d+$/)
const apiSite = 'http://127.0.0.1:' + port
process.env.DEMO_ORIGIN = apiSite
const ctx = context()
assert.equal(ctx.site, apiSite)
const site = apiSite
const suffix =
  process.env.OPS_MODE === 'retry'
    ? '-retry'
    : process.env.OPS_USERS
      ? '-' + process.env.OPS_USERS.replace(/[^a-z0-9_]+/g, '-')
      : ''
const report = fileURLToPath(new URL('../../tmp/maker-ops' + suffix + '.json', import.meta.url))
mkdirSync(dirname(report), { recursive: true })
const rows = [],
  errors = [],
  sessions = new Map(),
  apiClients = new Map(),
  products = new Map(),
  jobs = new Map()
const run = randomUUID().slice(0, 8)
const users = (process.env.OPS_USERS || 'admin printer admin_b dealer shop1 shop2').split(' ')
const expectUsers = new Set(users)
const all = !process.env.OPS_USERS
const browser = await chromium.launch({
  headless: true,
  channel: process.env.BROWSER_CHANNEL || (existsSync(chromium.executablePath()) ? undefined : 'msedge'),
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
})
const pathOf = (p) => new URL(p.url()).pathname.split('/').filter(Boolean).at(-1)
const button = (p, name) => p.getByRole('button', { name, exact: typeof name === 'string' })
const click = (p, text) => button(p, text).click()
const modal = (p) => p.locator('dialog.psheet[open]')
const seen = async (el) => await el.first().waitFor({ state: 'visible' })
const gone = async (el) => await el.first().waitFor({ state: 'hidden' })
const field = (p, title, v) => p.getByLabel(title).fill(String(v))
const filesig = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)
const pixel = { name: 'mark.png', mimeType: 'image/png', buffer: filesig }
const api = async (user) => {
  if (!apiClients.has(user)) apiClients.set(user, await ctx.login(user))
  return apiClients.get(user)
}
let current = { user: '', path: '', action: '' }
function record(user, path, action, result = 'PASS') {
  if (user.startsWith('op_')) return
  if (user.startsWith('opstore_')) user = 'fixture-store'
  if (!rows.some((r) => r.user === user && r.path === path && r.action === action && r.result === result)) {
    rows.push({ user, path, action, result })
    writeFileSync(report, JSON.stringify(rows, null, 2) + '\n')
  }
}
function start(user, path, action) {
  current = { user, path, action }
  return (message = action, result = 'PASS') => record(user, path, message, result)
}
async function check(user, path, action, fn) {
  const finish = start(user, path, action)
  try {
    const value = await fn()
    finish()
    return value
  } catch (e) {
    finish(action, 'FAIL')
    throw e
  }
}
function pass(user, path, action) {
  start(user, path, action)(action)
}
async function mutate(p, url, fn, expected = 200, method = 'POST') {
  const [r] = await Promise.all([
    p.waitForResponse((r) => {
      const dest = new URL(r.url()).pathname
      return (
        r.request().method() === method && (typeof url === 'string' ? dest === '/api' + url : url.test(dest))
      )
    }),
    fn(),
  ])
  if (r.status() !== expected) throw new Error('HTTP ' + r.status() + ' expected ' + expected)
  const body = await r.text()
  return body ? JSON.parse(body) : null
}
async function download(p, trigger, type) {
  const [file] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), trigger()])
  const data = readFileSync(await file.path())
  assert(data.length > 80, 'empty file')
  assert(
    file
      .suggestedFilename()
      .toLowerCase()
      .endsWith('.' + type),
  )
  if (type === 'pdf') assert.equal(data.subarray(0, 5).toString(), '%PDF-')
  if (type === 'zip') assert.equal(data.subarray(0, 2).toString(), 'PK')
  if (type === 'svg') assert(data.toString().includes('<svg'))
  return data
}
async function printPage(p, fn) {
  await p.evaluate(() => {
    window.__printTotal = 0
    window.addEventListener(
      'beforeprint',
      () => {
        window.__printTotal = document.querySelectorAll('#icode-print-sheet>div>svg').length
      },
      { once: true },
    )
  })
  await fn()
  await p.waitForFunction(
    () => window.__printTotal > 0 || document.querySelector('#icode-print-sheet>div>svg'),
  )
  await wait(100)
  if (!(await p.evaluate(() => window.__printTotal))) {
    const pdf = await p.pdf({ preferCSSPageSize: true })
    assert(pdf.length > 1500)
    assert(await p.evaluate(() => window.__printTotal > 0))
  }
}
async function login(user, pwd = ctx.password(user)) {
  if (sessions.has(user)) return sessions.get(user)
  const p = await browser.newPage({ viewport: { width: 1440, height: 930 }, acceptDownloads: true })
  p.setDefaultTimeout(11000)
  p.on('pageerror', () => errors.push([user, pathOf(p)]))
  p.on('dialog', (d) => d.accept())
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write', 'camera'], { origin: site })
  await p.goto(site + '/login')
  await openPasswordForm(p)
  await p.locator('[autocomplete=username]').fill(user, { timeout: 45000 })
  await p.locator('[autocomplete=current-password]').fill(pwd)
  await click(p, '继续')
  await seen(p.locator('nav.tree'))
  sessions.set(user, p)
  return p
}
async function go(user, path, selector) {
  const p = sessions.get(user) || (await login(user))
  await check(user, path, '通过工作区菜单进入并加载数据', async () => {
    const link = p.locator('nav.tree a[href="/app/' + path + '"]')
    if (!(await link.isVisible())) await link.locator('..').locator('summary').click()
    if (pathOf(p) === path) await p.reload()
    else await link.click()
    await p.waitForURL('**/app/' + path)
    await seen(p.locator(selector))
  })
  return p
}
const maker = (u) => ['admin', 'admin_b', 'printer'].includes(u)
const print = '/v2/print',
  marketing = '/v2/marketing'
const day = (n) => new Date(Date.now() + n * 86400000 + 28800000).toISOString().slice(0, 10)
async function batches(user) {
  const path = 'print-batches'
  const create = await api(user === 'printer' ? 'admin' : user)
  const sku = 'OP-' + run + '-' + user,
    name = '试制品 ' + sku,
    batchNo = 'BT-' + sku,
    brand = '品牌' + sku
  const { id } = await create('/products', { name, sku })
  const p = await go(user, path, '.pentry')
  const d = modal(p)
  const step = (action, fn) => check(user, path, action, fn)
  await step('切换产品标签方案，按 SKU 检索产品', async () => {
    await click(p, '产品标签方案')
    await p.getByLabel('搜索产品、编号或批号').fill(sku)
    await p.locator('.pentry').filter({ hasText: sku }).first().click()
    await seen(d.getByLabel('标签方案'))
  })
  const mode = user === 'admin_b' ? 'SCRATCH' : user === 'printer' ? 'SINGLE' : 'INNER'
  await step('编辑品牌、规格、成分与介绍，切换三种标签方案并保存', async () => {
    for (const m of ['SINGLE', 'SCRATCH', 'INNER', mode]) await d.getByLabel('标签方案').selectOption(m)
    for (const [k, v] of [
      ['品牌名称', brand],
      ['规格', '280 mL'],
      ['成分或材质', '玻璃'],
      ['产品介绍', '密封储存'],
    ])
      await field(d, k, v)
    await mutate(p, print + '/products/' + id, () => click(d, '保存设置'), 200, 'PUT')
    await gone(d)
  })
  await step('切换生产批次，新建并验证不合法的有效期', async () => {
    await click(p, '生产批次')
    await click(p, '新建批次')
    await d.locator('select').selectOption(String(id))
    await field(d, '生产批号', batchNo)
    await field(d, '生产日期', day(-1))
    await field(d, '有效期至', day(-2))
    await click(d, '保存批次')
    assert(!(await d.getByLabel('有效期至').evaluate((el) => el.validity.valid)))
  })
  const batchId = await step('录入生产地、原料及质检，保存批次并核对资料', async () => {
    await field(d, '有效期至', day(180))
    await field(d, '产地', '湖州')
    await field(d, '原材料来源', '生产线一')
    await field(d, '质量检验记录', '抽样通过')
    const b = await mutate(p, print + '/batches', () => click(d, '保存批次'))
    await gone(d)
    await p.getByLabel('搜索产品、编号或批号').fill(batchNo)
    await p.locator('.pentry').filter({ hasText: batchNo }).click()
    await seen(d.getByText('抽样通过', { exact: true }))
    return b.id
  })
  await step('由批次打开修改产品标签方案，复核已保存资料并关闭', async () => {
    await click(d, '修改产品标签方案')
    assert.equal(await d.getByLabel('标签方案').inputValue(), mode)
    assert.equal(await d.getByLabel('品牌名称').inputValue(), brand)
    await click(d, '关闭')
  })
  await step('重复批次提交被拒绝', async () => {
    await click(p, '新建批次')
    await d.locator('select').selectOption(String(id))
    await field(d, '生产批号', batchNo)
    await mutate(p, print + '/batches', () => click(d, '保存批次'), 409)
    await seen(d.locator('[role=alert]'))
    await click(d, '关闭')
  })
  products.set(user, { id, sku, name, batchId, batchNo, mode, brand })
}
async function designer(user) {
  const path = 'print-labels',
    p = await go(user, path, '.board img')
  const block = p.locator('.pdesign'),
    surface = p.locator('.board')
  const step = (action, fn) => check(user, path, action, fn)
  const name = '仓库标 ' + user + ' ' + run
  await step('新建标签，切换卷纸和 A4，设置纸张与间距', async () => {
    await click(block, '新建')
    await field(block, '模板名称', name)
    await block.getByLabel('打印纸张').selectOption('ROLL')
    await gone(block.getByLabel('页边距 mm'))
    await block.getByLabel('打印纸张').selectOption('A4')
    await field(block, '宽度 mm', 80)
    await field(block, '高度 mm', 48)
    await field(block, '页边距 mm', 5)
    await field(block, '间距 mm', 2)
  })
  await step('拖动产品名称并通过方向键微调，选择二维码', async () => {
    const product = surface.locator('button[title="产品名称"]')
    const r = await product.boundingBox()
    await p.mouse.move(r.x + 12, r.y + 10)
    await p.mouse.down()
    await p.mouse.move(r.x + 24, r.y + 10, { steps: 8 })
    await p.mouse.up()
    assert((await product.boundingBox()).x > r.x)
    await product.press('ArrowRight')
    await surface.locator('[title="二维码"]').click()
    assert.equal(await block.getByTitle('移除组件').count(), 0)
  })
  const palette = p.locator('.palette')
  for (const label of [
    '产品名称',
    '序列号',
    '商品编号',
    '生产批号',
    '生产日期',
    '文本',
    '一维条码',
    '品牌图标',
  ]) {
    await step('添加、选择和移除组件 · ' + label, async () => {
      const parts = surface.locator('button'),
        count = await parts.count()
      await click(palette, label)
      assert.equal(await parts.count(), count + 1)
      if (label === '文本') await field(block, '文字', '仓储质检')
      if (label === '品牌图标') {
        await block.locator('input[type=file]').setInputFiles(pixel)
        await seen(surface.locator('button.selected img'))
      }
      await block.getByTitle('移除组件').click()
      assert.equal(await parts.count(), count)
    })
  }
  await step('二维码组件重叠校验', async () => {
    await click(palette, '文本')
    await field(block, '横坐标', 2)
    await field(block, '纵坐标', 6)
    await click(block, '保存模板')
    await seen(block.getByText(/组件与二维码重叠/))
    await block.getByTitle('移除组件').click()
  })
  const template = await step('保存新模板，修改尺寸并保存下一版', async () => {
    const t = await mutate(p, print + '/templates', () => click(block, '保存模板'))
    await seen(button(block, '另存'))
    await field(block, '高度 mm', 49)
    const saved = await mutate(p, print + '/templates', () => click(block, '保存模板'))
    assert.equal(t.id, saved.id)
    return t.id
  })
  await step('另存副本，选择模板，删除副本', async () => {
    await click(block, '另存')
    assert((await block.getByLabel('模板名称').inputValue()).includes('副本'))
    const t = await mutate(p, print + '/templates', () => click(block, '保存模板'))
    assert.notEqual(t.id, template)
    await seen(button(block, '删除模板'))
    await mutate(p, print + '/templates/' + t.id, () => click(block, '删除模板'), 200, 'DELETE')
    await block.getByLabel('选择模板').selectOption(String(template))
    assert.equal(await block.getByLabel('模板名称').inputValue(), name)
  })
  await step('下载样张 PDF 并校验文件', () => download(p, () => click(block, '样张 PDF'), 'pdf'))
  await step('试印并确认浏览器进入打印模式', () => printPage(p, () => click(block, '试印')))
  await p.reload({ waitUntil: 'domcontentloaded' })
  await seen(p.locator('.board img'))
  return template
}

async function preview(p, user, path, token) {
  const d = modal(p)
  const step = (action, fn) => check(user, path, action, fn)
  await step('查看二维码预览并复制标识', async () => {
    assert.equal(await d.locator('code').innerText(), token)
    await p.bringToFront()
    await click(d, '复制标识')
    await p.waitForFunction(async (v) => (await navigator.clipboard.readText()) === v, token)
  })
  await step('打开扫码页验证标签状态', async () => {
    const [v] = await Promise.all([p.waitForEvent('popup'), d.getByText('打开扫码页').click()])
    await seen(v.locator('.scan-page h2'))
    if (path === 'print-jobs')
      assert.match(await v.locator('.scan-page h2').first().innerText(), /尚未启用|物流标签/)
    await v.close()
  })
}
async function jobSuite(user, template) {
  const path = 'print-jobs',
    p = await go(user, path, '.pentry,.pempty')
  const d = modal(p),
    prod = products.get(user),
    u = await api(user)
  const step = (action, fn) => check(user, path, action, fn)
  const orders = print + '/orders'
  const search = async (value) => {
    await field(p, '检索印刷记录', value)
    await mutate(p, /\/v2\/print\/orders$/, () => click(p.locator('.psearch'), '搜索'), 200, 'GET')
  }
  await step('按编号搜索空结果，刷新工单', async () => {
    await search('NOMATCH-' + run)
    await seen(p.getByText('暂无记录', { exact: true }))
    await search('')
    await mutate(p, /\/v2\/print\/orders$/, () => click(p.locator('.pprint'), '刷新'), 200, 'GET')
  })
  const submit = async (cancel) => {
    await click(p, '新建工单')
    await d
      .locator('select')
      .first()
      .selectOption(prod && !cancel ? String(prod.batchId) : { index: 0 })
    await d.locator('select').last().selectOption(String(template))
    if (prod && !cancel) await field(d, '单品数量', user === 'printer' ? 4 : 18)
    if (cancel) {
      await field(d, '托盘标数量', 0)
      await field(d, '箱标数量', 0)
      assert(await button(d, '提交工单').isDisabled())
      await field(d, '箱标数量', 100000)
      await field(d, '托盘标数量', 2)
      if (await button(d, '提交工单').isEnabled()) {
        await mutate(p, orders, () => click(d, '提交工单'), 400)
        await seen(d.locator('[role=alert]'))
      } else await seen(d.locator('.pdanger'))
    }
    await field(d, '箱标数量', cancel ? 51 : 2)
    await field(d, '托盘标数量', cancel ? 0 : prod ? 1 : 2)
    const { id } = await mutate(p, orders, () => click(d, '提交工单'))
    await gone(d)
    let job
    for (let n = 0; n < 50; n++) {
      job = await u(orders + '/' + id)
      if (job.status === 'READY') break
      await wait(330)
    }
    assert.equal(job.status, 'READY')
    await search(job.orderNo)
    await p.locator('.plist .pentry').filter({ hasText: job.orderNo }).first().click()
    await seen(d.locator('.psingle'))
    return job
  }
  const big = await step('物流工单数量下限与超额拦截，提交 51 套工单', () => submit(true))
  await step('标签明细下一页、上一页', async () => {
    await click(d, '下一页')
    await seen(d.getByText(big.labels[50].token, { exact: true }))
    await click(d, '上一页')
    await seen(d.getByText(big.labels[0].token, { exact: true }))
  })
  await step('取消本人测试工单，复核已取消和作废状态', async () => {
    await mutate(p, orders + '/' + big.id + '/cancel', () => click(d, '取消工单'))
    await gone(d)
    const data = await u(orders + '/' + big.id)
    assert(data.status === 'CANCELLED' && data.labels.every((l) => l.status === 'VOID'))
  })
  const order = await step('选用自建模板并提交工单，后台配码完成', () => submit(false))
  const uri = orders + '/' + order.id
  assert(await button(d, '确认交付').isDisabled())
  pass(user, path, '领取前禁止确认交付')
  await d.locator('.psingle').first().click()
  await preview(p, user, path, order.labels[0].token)
  await step('预览及导出对话框返回工单', async () => {
    await click(d, '返回工单')
    await click(d, '打印与导出')
    await click(d, '返回工单')
    await seen(d.locator('.psingle'))
  })
  const emit = async (kind, whole) => {
    await click(d, '打印与导出')
    await d.getByLabel('输出格式').selectOption(kind)
    if (kind === 'CSV' && !whole) await d.getByRole('checkbox').uncheck()
    if (!whole) {
      await field(d, '起始序号', 1)
      await field(d, '数量（最多', 1)
    }
    let bytes
    if (kind === 'PRINT') await printPage(p, () => click(d, '打开打印窗口'))
    else
      bytes = await download(
        p,
        () => click(d, '下载文件'),
        kind === 'PDF' ? 'pdf' : kind === 'CSV' ? 'csv' : 'zip',
      )
    await seen(d.locator('.psingle'))
    if (kind === 'CSV') {
      const entries = bytes.toString().trim().split(/\r?\n/).slice(1)
      assert.equal(entries.length, whole ? order.quantity : 1)
      assert(entries[0].includes(order.labels[0].token))
      return entries.map((row) => {
        const parts = row.split(',')
        return { token: parts[4].split('/').at(-1), inner: parts[5].split('/').at(-1), scratch: parts[6] }
      })
    }
  }
  await step('分段下载 PDF 并校验文件', () => emit('PDF', false))
  await step('交付前检测漏领，返回工单', async () => {
    await click(d, '确认交付')
    await mutate(p, uri + '/deliver', () => click(d, '确认启用'), 409)
    await seen(d.getByText(/尚未领取/))
    await click(d, '返回工单')
  })
  for (const kind of ['SVG', 'PNG', 'CSV', 'PRINT'])
    await step(
      kind === 'PRINT' ? '启动浏览器打印并验证打印标签' : '指定起始和数量，导出 ' + kind + ' 并校验文件',
      () => emit(kind, false),
    )
  const labels = await step('导出全部 CSV 并核对所有码对', () => emit('CSV', true))
  await step('无效损耗序号拦截，登记损耗并确认启用', async () => {
    await click(d, '确认交付')
    await field(d, '损耗序号', order.quantity + 1)
    await field(d, '损耗原因', '抽检损耗')
    await click(d, '确认启用')
    await seen(d.getByText(/请使用工单中的正整数序号/))
    await field(d, '损耗序号', order.quantity)
    await mutate(p, uri + '/deliver', () => click(d, '确认启用'))
    await gone(d)
    const detail = await u(uri)
    assert.equal(detail.status, 'DELIVERED')
    assert.equal(detail.lost, 1)
    assert.equal(detail.labels.at(-1).status, 'VOID')
  })
  jobs.set(user, { order, labels })
  await step('交付后重新查看，禁止普通工单重复导出', async () => {
    await search(order.orderNo)
    await p.locator('.plist .pentry').filter({ hasText: order.orderNo }).click()
    await seen(d.locator('.psingle'))
    assert.equal(await button(d, '打印与导出').count(), 0)
    await click(d, '关闭')
  })
  const back = await go(user, 'print-labels', '.board img')
  await check(user, 'print-labels', '删除模板后已交付工单仍保留设计快照', async () => {
    await back.getByLabel('选择模板').selectOption(String(template))
    assert((await back.getByLabel('模板名称').inputValue()).includes(run))
    await mutate(back, print + '/templates/' + template, () => click(back, '删除模板'), 200, 'DELETE')
    assert.equal(JSON.parse((await u(uri)).layout).height, 49)
  })
}
async function temporaryOperator(user, fn) {
  if (user === 'printer') return fn('admin')

  const client = await api(user)
  const name = 'op_' + user + '_' + run,
    password = randomUUID() + 'X1!'
  const role = await client('/v2/portal/roles', {
    name: '独立包装复核 ' + run,
    actions: ['print.read', 'print.write', 'print.approve'],
    department: '',
    maker: 0,
    warehouse: 0,
    shop: 0,
  })
  const employee = await client('/members', {
    username: name,
    name: '包装复核 ' + run,
    password,
    role: 'VIEWER',
  })
  try {
    await client('/v2/portal/assign', { member: employee.id, roles: [role.id], department: '', job: '' })
    await login(name, password)
    await fn(name)
  } finally {
    await client('/members/' + employee.id, { role: 'VIEWER', active: false }, 200, 'PATCH')
    await sessions.get(name)?.close()
    sessions.delete(name)
  }
}
async function applications(user) {
  const path = 'print-replace',
    own = await go(user, path, '.pentry')
  const { order } = jobs.get(user)
  const first = order.labels.find((l) => l.kind === 'CARTON')
  const second = maker(user) ? order.labels.filter((l) => l.kind === 'UNIT')[2] : order.labels[1]
  const step = (action, fn) => check(user, path, action, fn)
  await step('刷新标签清单，下一页并返回上一页', async () => {
    await mutate(own, /\/v2\/print\/labels$/, () => click(own.locator('.pprint'), '刷新'), 200, 'GET')
    await click(own, '下一页')
    await seen(own.locator('.ppager span').filter({ hasText: '2' }))
    await click(own, '上一页')
    await seen(own.locator('.ppager span').filter({ hasText: '1' }))
  })
  const find = async (p, l) => {
    await click(p, '标签清单')
    await field(p, '检索印刷记录', l.token)
    await mutate(p, /\/v2\/print\/labels$/, () => click(p.locator('.psearch'), '搜索'), 200, 'GET')
    const row = p.locator('.plist .pentry').filter({ hasText: l.token })
    await seen(row)
    return row
  }
  const active = await find(own, first)
  await active.getByTitle('查看外码').click()
  await preview(own, user, path, first.token)
  await click(modal(own), '关闭')
  const row = (p, reason) => p.locator('.plist .pentry').filter({ hasText: reason })
  async function apply(p, l, reason, reprint) {
    const found = await find(p, l)
    await click(found, /申请换码|申请补换标/)
    const d = modal(p)
    await d.locator('select').selectOption(reprint ? 'REPRINT' : 'REPLACE')
    await field(d, '申请原因', reason)
    if (reprint) {
      await click(d, '提交审批')
      assert(
        !(await d
          .locator('input[type=checkbox]')
          .first()
          .evaluate((el) => el.validity.valid)),
      )
      await d.getByLabel('旧标签已回收').check()
      await d.getByLabel('原包装完整').check()
    }
    await mutate(p, print + '/labels/' + l.id + '/changes', () => click(d, '提交审批'))
    await seen(row(p, reason))
    assert.equal(await button(row(p, reason), '通过').count(), 0)
    assert.equal(await button(row(p, reason), '驳回').count(), 0)
  }
  const reason = '补印申请 ' + user + ' ' + run
  await step('按外码检索，校验原标回收和包装确认后提交补印，自审按钮隐藏', () =>
    apply(own, first, reason, true),
  )
  const changeReason = '换码申请 ' + user + ' ' + run
  await step('提交换码申请并查看审批进度', () => apply(own, second, changeReason, false))
  const review = async (p, reason, approve) => {
    await click(p, '申请与审批')
    const r = row(p, reason)
    await seen(r)
    await mutate(p, /\/v2\/print\/changes\/\d+\/review$/, () => click(r, approve ? '通过' : '驳回'))
    await seen(r.getByText(approve ? '待领取' : '已驳回', { exact: true }))
  }
  const claim = async (p, reason) => {
    await click(p, '申请与审批')
    await download(p, () => click(row(p, reason), '领取 PDF'), 'pdf')
    await seen(row(p, reason).getByText('已领取', { exact: true }))
    assert.equal(await button(row(p, reason), '领取 PDF').count(), 0)
  }
  await temporaryOperator(user, async (other) => {
    const peer = await go(other, path, '.pentry')
    if (user === 'printer') {
      await step('本账号没有审批按钮', async () => {
        assert.equal(await button(own, '通过').count(), 0)
        assert.equal(await button(own, '驳回').count(), 0)
      })
    }
    {
      await review(peer, reason, true)
      await review(peer, changeReason, true)
      await step('领取一次性补印 PDF，领取后入口消失', () => claim(own, reason))
      await step('领取换码 PDF，旧码停用且身份保留', async () => {
        await claim(own, changeReason)
        const u = await api(user)
        const detail = await u(print + '/orders/' + order.id)
        assert(detail.labels.some((l) => l.token === second.token && l.status === 'REPLACED'))
        assert(
          detail.labels.some(
            (l) =>
              l.status === 'ACTIVE' &&
              l.token !== second.token &&
              (second.itemId ? l.itemId === second.itemId : l.containerId === second.containerId),
          ),
        )
      })
    }
    if (user !== 'printer') {
      const c = order.labels.find((l) => l.kind === 'PALLET' && l.seq !== order.quantity) || order.labels[3]
      const note = '他人补印 ' + user + ' ' + run
      await apply(peer, c, note, c.kind !== 'UNIT')
      await step('驳回他人申请并复核状态', () => review(own, note, false))
      const again = '重新申请 ' + user + ' ' + run
      await apply(peer, c, again, c.kind !== 'UNIT')
      await step('审批通过他人的申请并复核状态', () => review(own, again, true))
      await claim(peer, again)
    }
  })
}

const coupons = []
async function studio(user) {
  const path = 'studio',
    p = await go(user, path, '.studio .phone'),
    pr = products.get(user)
  const step = (action, fn) => check(user, path, action, fn)
  const root = p.locator('.studio'),
    target = p.getByLabel('适用对象')
  const shelf = root.locator('.shelf').last(),
    parts = root.locator('.phone-cards article')
  const editor = root.locator('.pi-card').filter({ hasText: '组件设置' })
  const verifyProduct = async () => assert.equal(await target.inputValue(), String(pr.id))
  await step('依次选择品牌、生产批次和产品范围及目标', async () => {
    for (const [kind, value] of [
      ['BRAND', pr.brand],
      ['BATCH', String(pr.batchId)],
      ['PRODUCT', String(pr.id)],
    ]) {
      await p.getByLabel('发布范围').selectOption(kind)
      await target.selectOption(value)
      assert.equal(await target.inputValue(), value)
    }
    await verifyProduct()
  })
  for (const kind of ['食品溯源', '户外装备', '个护美妆', '生活好物']) {
    await step('应用行业模板 · ' + kind, async () => {
      await click(root.locator('.shelf').first(), kind)
      assert((await parts.count()) >= 5)
    })
  }
  for (const kind of [
    '品牌主图',
    '产品信息',
    '生产批次',
    '原料与质检',
    '产品追溯',
    '门店优惠',
    '图文说明',
    '图片',
    '联系厂家',
  ]) {
    await step('添加并删除组件 · ' + kind, async () => {
      const old = await parts.count()
      await click(shelf, kind)
      await seen(editor.getByText(kind + ' · 组件设置'))
      assert.equal(await parts.count(), old + 1)
      await click(editor, '删除')
      assert.equal(await parts.count(), old)
    })
  }
  await step('拖入图文说明，修改标题正文并上移和下移', async () => {
    const n = await parts.count()
    await button(shelf, '图文说明').dragTo(parts.first())
    await seen(editor.getByText('图文说明 · 组件设置'))
    assert.equal(await parts.count(), n + 1)
    await field(editor, '标题', '材料说明 ' + run)
    await field(editor, '正文', '玻璃瓶可回收')
    await click(editor, '下移')
    assert((await parts.nth(1).innerText()).includes('玻璃瓶可回收'))
    await click(editor, '上移')
    assert((await parts.first().innerText()).includes('玻璃瓶可回收'))
    await click(editor, '下移')
  })
  await step('选择主图，上传、更换和移除图片', async () => {
    const hero = root.locator('article.hero')
    await hero.click()
    const upload = async (label) => {
      const [chooser] = await Promise.all([p.waitForEvent('filechooser'), click(editor, label)])
      await chooser.setFiles(pixel)
      await seen(hero.locator('img'))
    }
    await editor
      .locator('input[type=file]')
      .setInputFiles({ ...pixel, name: 'invalid.txt', mimeType: 'text/plain' })
    await seen(p.locator('.error[role=alert]'))
    await upload('上传图片')
    await gone(p.locator('.error[role=alert]'))
    await upload('更换图片')
    await click(editor, '移除图片')
    await gone(hero.locator('img'))
  })
  await step('调整品牌颜色与卡片圆角，切换手机预览和编辑', async () => {
    await p.getByLabel('品牌颜色').fill('#38745a')
    await root.locator('input[type=range]').press('ArrowLeft')
    await click(p, '手机预览')
    await gone(root.locator('.grab'))
    await click(p, '返回编辑')
    await seen(root.locator('.grab'))
  })
  const pages = marketing + '/pages'
  const version = (id) => root.locator('.pi-list').filter({ hasText: '#' + id + ' ·' })
  const draft = await step('保存草稿、载入并核对内容', async () => {
    await verifyProduct()
    const r = await mutate(p, pages, () => click(p, '保存草稿'))
    await seen(version(r.id))
    await click(root.locator('.shelf').first(), '食品溯源')
    await mutate(p, pages + '/' + r.id, () => click(version(r.id), '载入'), 200, 'GET')
    await seen(root.getByText('玻璃瓶可回收'))
    return r.id
  })
  await step('发布草稿', async () => {
    await verifyProduct()
    await mutate(p, pages + '/' + draft + '/publish', () => click(version(draft), '发布'))
    await seen(version(draft).getByText(/使用中/))
  })
  const latest = await step('直接发布新版本并从装修页打开真实扫码页', async () => {
    await verifyProduct()
    await field(editor, '标题', '专属产品页 ' + run)
    const result = await mutate(p, pages, () => click(p, '发布页面'))
    await seen(version(result.id).getByText(/使用中/))
    const [v] = await Promise.all([
      p.waitForEvent('popup'),
      root.getByText('打开已发布的扫码页', { exact: false }).click(),
    ])
    await seen(v.getByText('专属产品页 ' + run))
    await v.close()
    return result.id
  })
  await step('历史版本回滚，撤下后重新发布专用商品页', async () => {
    await mutate(p, pages + '/' + draft + '/publish', () => click(version(draft), '回滚'))
    await seen(version(draft).getByText(/使用中/))
    await mutate(p, pages + '/' + draft + '/withdraw', () => click(version(draft), '撤下'))
    await seen(button(version(draft), '回滚'))
    await mutate(p, pages + '/' + latest + '/publish', () => click(version(latest), '回滚'))
    await seen(version(latest).getByText(/使用中/))
  })
}
async function promotion(user) {
  const path = 'promotion',
    p = await go(user, path, '.pi-list'),
    pr = products.get(user)
  const step = (action, fn) => check(user, path, action, fn)
  const form = p.locator('form').filter({ hasText: '创建活动' })
  const name = '体验活动 ' + user + ' ' + run
  const entry = p.locator('.pi-list').filter({ hasText: name })
  const history = p.locator('.pi-card').filter({ hasText: '领券与核销记录' })
  await step('选择适用产品和批次，校验时间范围与必选门店', async () => {
    await field(form, '活动名称', name)
    await field(form, '优惠内容', '指定产品第二件七折')
    await form.getByLabel('适用商品').selectOption(String(pr.id))
    await form.getByLabel('生产批次').selectOption(String(pr.batchId))
    assert(await button(form, '创建并启用').isDisabled())
    for (const label of ['南京市', '上海市黄浦区']) await form.getByLabel(new RegExp(label)).first().check()
    await field(form, '开始领取', day(-1))
    await field(form, '领取截止', day(-2))
    await click(form, '创建并启用')
    assert(!(await form.getByLabel('领取截止').evaluate((el) => el.validity.valid)))
    await field(form, '领取截止', day(7))
    await field(form, '使用截止', day(10))
  })
  const campaign = await step('创建并启用活动，核对商品和批次', async () => {
    const { id } = await mutate(p, marketing + '/campaigns', () => click(form, '创建并启用'))
    await seen(entry)
    assert((await entry.innerText()).includes(pr.batchNo))
    return id
  })
  const list = p.locator('.pi-card').filter({ hasText: '活动列表' })
  if (await button(list, '下一页').count()) {
    await step('活动列表的下一页和上一页', async () => {
      await click(list, '下一页')
      await gone(entry)
      await click(list, '上一页')
      await seen(entry)
    })
  }
  await step('按活动名称和状态筛选，暂停及恢复发放', async () => {
    await field(p, '搜索活动', name)
    await p.getByLabel('活动状态').selectOption('发放中')
    await mutate(p, marketing + '/campaigns/' + campaign + '/toggle', () => click(entry, '暂停发放'))
    await gone(entry)
    await p.getByLabel('活动状态').selectOption('已暂停')
    await mutate(p, marketing + '/campaigns/' + campaign + '/toggle', () => click(entry, '恢复发放'))
    await gone(entry)
    await p.getByLabel('活动状态').selectOption('发放中')
    await seen(entry)
  })
  await step('按活动检索领券记录，验证无匹配提示', async () => {
    await field(history, '搜索记录', name)
    await seen(history.getByText('暂无记录'))
  })
  return { name, campaign }
}
async function camera(p, text) {
  const qr = await import('../frontend/node_modules/qrcode/lib/index.js')
  const frames = await Promise.all(
    [0, 1, 2, 3, 4].map((maskPattern) => qr.default.toDataURL(text, { scale: 8, margin: 4, maskPattern })),
  )
  await p.bringToFront()
  await p.evaluate(async (frames) => {
    const images = await Promise.all(
      frames.map(async (src) => {
        const img = new Image()
        img.src = src
        await img.decode()
        return img
      }),
    )
    let frame = 0
    const c = document.createElement('canvas')
    c.width = 640
    c.height = 480
    const g = c.getContext('2d')
    function draw() {
      g.fillStyle = '#fff'
      g.fillRect(0, 0, 640, 480)
      const img = images[Math.floor(frame++ / 4) % images.length]
      g.drawImage(img, (640 - img.width) / 2, (480 - img.height) / 2)
    }
    draw()
    if (window.__qrTimer) clearInterval(window.__qrTimer)
    window.__qrTimer = setInterval(draw, 100)
    navigator.mediaDevices.getUserMedia = async () => c.captureStream(10)
  }, frames)
  await click(p, '相机扫码')
  await gone(p.locator('dialog[open]'))
  await p.waitForFunction(() => document.querySelector('.scanField input')?.value)
  await p.evaluate(() => clearInterval(window.__qrTimer))
}
async function openCameraAndCancel(p) {
  await click(p, '相机扫码')
  await click(p, '关闭扫码')
  await gone(p.locator('dialog[open]'))
}
async function publicCase(user, offer) {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 }, acceptDownloads: true })
  p.setDefaultTimeout(11000)
  await p.context().grantPermissions(['camera', 'clipboard-read', 'clipboard-write'], { origin: site })
  const { labels } = jobs.get(user),
    l = labels[0],
    pair = !!l.inner
  const actor = 'consumer',
    detail = pair ? 'i' : 's'
  const suffix = pair ? ' · 内外码' : ' · 刮层码'
  const step = (part, action, fn) => check(actor, part, action + suffix, fn)
  await p.goto(site + '/check')
  await step('check', '相机扫码和关闭，手动查询无效码后重试', async () => {
    await openCameraAndCancel(p)
    await p.locator('.scanField input').fill('MISSING-' + run)
    await click(p, '查询产品')
    await seen(p.getByText('无法确认该标签'))
    await click(p, '重新查询')
    await seen(p.getByText('无法确认该标签'))
    await p.getByText('查询其他产品').click()
    await seen(p.locator('.scanField input'))
  })
  await step('check', '扫码链接检索已启用外码', async () => {
    await p.locator('.scanField input').fill(site + '/s/' + l.token)
    await click(p, '查询产品')
    await seen(p.locator('.phone .offer'))
  })
  await step('s', '核对产品信息、门店及优惠，补充购买地区并更新查询', async () => {
    await seen(p.getByText('专属产品页 ' + run))
    assert((await p.locator('.points').innerText()).includes('南京市'))
    await p.getByText('补充购买地区').click()
    await p.getByPlaceholder('省、市、区（选填）').fill('江苏省南京市')
    await mutate(p, '/v2/public/scan', () => click(p, '更新查询'))
    await seen(p.locator('.offer'))
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  })
  await step('check', '使用合成二维码视频测试相机解码和路径选择', async () => {
    await p.getByText('查询其他产品').click()
    await seen(p.locator('.scanField input'))
    const raw = site + '/' + detail + '/' + (pair ? l.inner : l.token)
    await camera(p, raw)
    await click(p, '查询产品')
    await p.waitForURL('**/' + detail + '/*')
    await seen(p.locator('.phone .offer'))
  })
  if (!pair)
    await step(detail, '空验证码禁止提交，错误刮层码驳回', async () => {
      assert(await button(p, '立即领取').isDisabled())
      await p.getByPlaceholder('输入刮层验证码').fill('NOT-VALID')
      await mutate(p, '/v2/public/claim', () => click(p, '立即领取'), 409)
      await seen(p.locator('.phone [role=alert]'))
      await p.getByPlaceholder('输入刮层验证码').fill(l.scratch)
    })
  const voucher = await step(detail, '免注册领取优惠券并确认刷新后仍可查看', async () => {
    const response = await mutate(p, '/v2/public/claim', () => click(p, '立即领取'))
    await p.reload()
    await seen(p.locator('.serial'))
    assert.equal(await p.locator('.serial').innerText(), response.voucher)
    return response.voucher
  })
  await step(detail, '保存券码 SVG 并复制券码', async () => {
    await download(p, () => click(p, '保存券码'), 'svg')
    await p.bringToFront()
    await click(p, '复制')
    await p.waitForFunction(async (v) => (await navigator.clipboard.readText()) === v, voucher)
  })
  coupons.push({ voucher, name: offer.name, user, detail })
  await p.close()
}
async function shop(user, order) {
  const path = 'redeem',
    p = await go(user, path, '.scanField input')
  const step = (action, fn) => check(user, path, action, fn)
  const input = p.getByPlaceholder('扫描或输入券码')
  await step('打开相机后关闭，输入无效券码并验证拒绝', async () => {
    await openCameraAndCancel(p)
    await input.fill('INVALID-' + run)
    await mutate(p, marketing + '/redeem', () => click(p, '确认核销'), 404)
    await seen(p.locator('.error'))
  })
  await step('摄像头识别合成二维码，确认实际核销并回查流水', async () => {
    await input.fill('')
    await camera(p, order.voucher)
    const result = await mutate(p, marketing + '/redeem', () => click(p, '确认核销'))
    assert.equal(result.name, order.name)
    await seen(p.locator('.success'))
    await field(p, '搜索记录', order.name)
    await seen(p.locator('table tbody tr').filter({ hasText: order.name }))
  })
  await step('同一券重复核销被拒绝', async () => {
    await input.fill(order.voucher)
    await mutate(p, marketing + '/redeem', () => click(p, '确认核销'), 409)
    await seen(p.getByText('该券已核销', { exact: true }))
  })
  await step('核对原兑换点，空值禁用更新并恢复未保存输入', async () => {
    const el = p.getByLabel('门店名称、地区与兑换位置')
    const original = await el.inputValue()
    assert(original)
    await el.fill('')
    assert(await button(p, '更新展示信息').isDisabled())
    await el.fill(original)
  })
  const admin = sessions.get(order.user)
  await check(order.user, 'promotion', '查询本次领券与核销记录及门店', async () => {
    await admin.reload()
    await field(admin, '搜索记录', order.name)
    const r = admin.locator('table tbody tr').filter({ hasText: order.name })
    await seen(r)
    assert(!(await r.innerText()).includes('未使用'))
  })
}

async function paginate(user, store, offer) {
  const maker = await api(user),
    retailer = await api(store),
    visitor = await api('')
  const pr = products.get(user),
    offers = await maker(marketing)
  const campaign = offers.campaigns.find((c) => c.id === offer.campaign)
  const needed = Math.max(
    0,
    16 - offers.history.length,
    16 - (await retailer(marketing + '/redemptions')).length,
  )
  const { order, labels } = jobs.get(user)
  const current = await maker(print + '/orders/' + order.id)
  const spares = labels
    .slice(1)
    .filter((l) =>
      current.labels.some(
        (item) => item.token === l.token && item.kind === 'UNIT' && item.status === 'ACTIVE',
      ),
    )
  assert(spares.length >= needed)
  for (const entry of spares.slice(0, needed)) {
    const { voucher } = await visitor('/v2/public/claim', {
      token: entry.inner || entry.token,
      inner: !!entry.inner,
      scratch: entry.scratch || null,
      holder: randomUUID(),
      campaign: campaign.id,
    })
    await retailer(marketing + '/redeem', { code: voucher })
  }
  for (let i = offers.campaigns.length; i < 6; i++) {
    const extra = await maker(marketing + '/campaigns', {
      name: '分页夹具 ' + run + ' ' + i,
      offer: '分页验收',
      stores: String(campaign.stores).split(',').map(Number),
      starts: day(12),
      ends: day(15),
      expires: day(20),
      product: pr.id,
      batch: pr.batchId,
    })
    await maker(marketing + '/campaigns/' + extra.id + '/toggle', {})
  }
  for (const [name, path, labels] of [
    [store, 'redeem', ['到店核销记录']],
    [user, 'promotion', ['活动列表', '领券与核销记录']],
  ]) {
    const p = sessions.get(name)
    await p.reload()
    for (const label of labels) {
      await check(name, path, label + '的下一页和上一页', async () => {
        const list = p.locator('.pi-card').filter({ hasText: label })
        await click(list, '下一页')
        await seen(list.locator('.pagination small').filter({ hasText: '2 /' }))
        await click(list, '上一页')
        await seen(list.locator('.pagination small').filter({ hasText: '1 /' }))
      })
    }
  }
  const page = await go(user, 'studio', '.studio .phone')
  await check(user, 'studio', '装修态优惠券不可领取，首张卡片禁用上移', async () => {
    await page.getByLabel('发布范围').selectOption('PRODUCT')
    await page.getByLabel('适用对象').selectOption(String(pr.id))
    await seen(page.getByText('专属产品页 ' + run))
    assert(await button(page, '上移').isDisabled())
    await seen(button(page, '预览中，无法领券'))
    assert(await button(page, '预览中，无法领券').isDisabled())
  })
}

async function retrySuite(user) {
  const path = 'print-jobs'
  if (process.env.MAKER_FAILURE_FIXTURE !== 'icode-v2') {
    record(user, path, '重试任务缺少显式启用的本地故障夹具', 'SKIP')
    return
  }
  assert.equal(site, 'http://127.0.0.1:18191')
  assert.equal(apiSite, site)
  const p = await go(user, path, '.pentry,.pempty'),
    d = modal(p),
    client = await api(user)
  await check(user, path, '重试任务并核对续传、释放额度（本地数据库仅标记本次测试单失败）', async () => {
    const { execFileSync } = await import('node:child_process')
    const orders = print + '/orders'
    const requestKey = randomUUID()
    const { id } = await client(orders, { requestKey, cartons: 501, units: 0, pallets: 0, site })
    assert(Number.isSafeInteger(id))
    let cancelled = false
    const uri = orders + '/' + id
    try {
      const current = async () => await client(uri)
      let job = await current()
      for (let n = 0; n < 70 && job.status === 'QUEUED'; n++) {
        await wait(40)
        job = await current()
      }
      assert.equal(job.status, 'PRINTING')
      const sql =
        "UPDATE print_order SET status='FAILED',message='UI test' WHERE id=" +
        id +
        " AND request_key='" +
        requestKey +
        "' AND status='PRINTING' AND quantity=501 AND cartons=501 AND delivered=0 AND print_count=0; SELECT ROW_COUNT();"
      const count = execFileSync(
        'docker',
        [
          'exec',
          '-i',
          'icode-v2-db-1',
          'sh',
          '-ec',
          'MYSQL_PWD="$MYSQL_PASSWORD" mysql --batch -N -u "$MYSQL_USER" "$MYSQL_DATABASE"',
        ],
        { input: sql, encoding: 'utf8', timeout: 10000, windowsHide: true },
      )
      assert.equal(count.trim(), '1')
      const paused = await current()
      assert.equal(paused.status, 'FAILED')
      assert(paused.generated >= 250 && paused.generated < 501)
      const open = async () => {
        await field(p, '检索印刷记录', job.orderNo)
        await mutate(p, /\/v2\/print\/orders$/, () => click(p.locator('.psearch'), '搜索'), 200, 'GET')
        await p.locator('.plist .pentry').filter({ hasText: job.orderNo }).click()
      }
      await open()
      await mutate(p, uri + '/retry', () => click(d, '重试任务'))
      await gone(d)
      for (let n = 0; n < 40; n++) {
        job = await current()
        if (job.status === 'READY') break
        await wait(250)
      }
      assert.equal(job.status, 'READY')
      assert.equal(job.generated, 501)
      assert.deepEqual(
        job.labels.map((l) => l.id),
        paused.labels.map((l) => l.id),
      )
      await open()
      await mutate(p, uri + '/cancel', () => click(d, '取消工单'))
      await gone(d)
      assert.equal((await current()).status, 'CANCELLED')
      cancelled = true
    } finally {
      if (!cancelled) await client(uri + '/cancel', {}, [200, 409])
    }
  })
}

async function points() {
  const owner = await api('owner')
  const planId = (await owner('/platform/plans')).find((item) => item.active).id
  const username = 'opstore_' + run,
    password = randomUUID() + 'Ab1!'
  const company = {
    name: '自用验收门店' + run,
    code: username,
    kind: 'STORE',
    active: true,
    email: 'test@example.test',
    contact: '验收员',
  }
  const { id } = await owner('/platform/tenants', { company, username, password, planId })
  try {
    await login(username, password)
    const p = await go(username, 'redeem', '.scanField input')
    const field = p.getByLabel('门店名称、地区与兑换位置')
    for (const [label, alias] of [
      ['公开展示', '南京·测试一楼'],
      ['更新展示信息', '南京·测试二楼'],
      ['撤下展示', ''],
    ]) {
      await check('fixture-store', 'redeem', label + '并刷新核对公开信息', async () => {
        if (alias) await field.fill(alias)
        assert.equal(
          (await mutate(p, marketing + '/redemption-point', () => click(p, label), 200, 'PUT')).publicName,
          alias,
        )
        await p.reload()
        await seen(field)
        assert.equal(await field.inputValue(), alias)
      })
    }
  } finally {
    await owner('/platform/tenants/' + id, { ...company, active: false }, 200, 'PATCH')
    await sessions.get(username)?.close()
    sessions.delete(username)
  }
}
async function restricted(user) {
  const page = await login(user)
  const me = await api(user)
  const paths = [
    'print-batches',
    'print-labels',
    'print-jobs',
    'print-replace',
    'studio',
    'promotion',
    'redeem',
  ]
  for (const path of paths)
    await check(user, path, '无授权时菜单隐藏、直接访问跳回允许的页面', async () => {
      const link = page.locator('nav.tree a[href="/app/' + path + '"]')
      assert.equal(await link.count(), 0)
      await page.goto(site + '/app/' + path)
      await seen(page.locator('nav.tree'))
      assert.notEqual(pathOf(page), path)
    })
  for (const [path, endpoint] of [
    ['print-batches', print + '/catalog'],
    ['studio', marketing],
    ['redeem', marketing + '/redemptions'],
  ]) {
    await check(user, path, '[接口] 权限不足时拒绝获取业务数据', async () => {
      await me(endpoint, undefined, 403)
    })
  }
  await page.close()
  sessions.delete(user)
}
async function main() {
  if (process.env.OPS_MODE === 'retry') {
    for (const user of users) {
      console.log('CHECK', user, 'retry')
      await retrySuite(user)
    }
    return
  }
  const guardUsers = 'owner platform support sales finance editor viewer keeper keeper_b'.split(' ')
  if (all || expectUsers.has('points')) await points()
  for (const user of guardUsers)
    if (all || expectUsers.has(user)) {
      console.log('CHECK', user, 'restrictions')
      await restricted(user)
    }
  for (const user of users) {
    if (user === 'points' || guardUsers.includes(user)) continue
    console.log('CHECK', user, 'labels')
    await login(user)
    if (maker(user)) await batches(user)
    const template = await designer(user)
    console.log('CHECK', user, 'jobs')
    await jobSuite(user, template)
    await retrySuite(user)
    console.log('CHECK', user, 'approvals')
    await applications(user)
    if (['admin', 'admin_b'].includes(user)) {
      console.log('CHECK', user, 'studio')
      await studio(user)
      console.log('CHECK', user, 'campaign')
      const offer = await promotion(user)
      console.log('CHECK', user, 'customer')
      await publicCase(user, offer)
      await shop(user === 'admin' ? 'shop1' : 'shop2', coupons.at(-1))
      await paginate(user, user === 'admin' ? 'shop1' : 'shop2', offer)
    }
  }
}
try {
  await main()
  assert(!errors.length, 'browser exception')
  console.log(
    'PASS maker interactions',
    rows.filter((r) => r.result === 'PASS').length,
    'SKIP',
    rows.filter((r) => r.result === 'SKIP').length,
  )
} catch (e) {
  console.error(
    'FAILED',
    JSON.stringify(current),
    e.name,
    e.message
      .split('\n')
      .slice(0, 6)
      .join(' ')
      .replace(/[a-z0-9_-]{12,}/gi, '[private]')
      .slice(0, 300),
  )
  const last = e.stack
    .split('\n')
    .filter((line) => line.includes('ops-maker.mjs:'))
    .slice(0, 2)
  console.error(last.join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
