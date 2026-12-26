import { openPasswordForm } from './login-form.mjs'
import { chromium } from 'playwright'
import { context } from './demo-session.mjs'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
const ctx = context()
const { read, save, login, site, mark } = ctx
const goods = read('goods'),
  flow = read('flow'),
  scenario = process.argv[2] || 'A0'
const part = scenario[0] === 'F' ? read('refill') : goods[scenario[0]],
  item = part.items[Number(scenario.slice(1))]
assert(part.batchNo.includes('-' + mark + '-'))
const shop = scenario[0] === 'F' || (scenario[0] === 'A' && item.seq >= 7) ? 'shop2' : 'shop1'
const place = flow[shop].warehouseId
const ref = 'counter-' + scenario
const state = read(ref) || {}
const owner = await login('owner')
assert.equal((await owner('/v2/billing/finance')).sandbox, true)
const clerk = await login(shop)
const stock = async () => (await clerk('/v2/flow/stock')).find((row) => row.item_id === item.itemId)
const original = await stock()
assert.equal(original?.warehouse_id, place)
const out = process.env.ICODE_SHOTS
if (out) mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
async function shot(p, stage) {
  if (out) await p.screenshot({ path: out + '/' + scenario + '-' + stage + '.png' })
  console.log('PASS', shop, scenario, stage)
}
const page = async (key, width = 1366) => {
  const p = await browser.newPage({
    viewport: { width, height: width > 500 ? 864 : 844 },
    ...(key ? {} : { storageState: state.storage }),
  })
  p.setDefaultTimeout(11500)
  if (key) {
    await p.goto(site + '/login')
    await openPasswordForm(p)
    await p.locator('[autocomplete=username]').fill(key)
    await p.locator('[autocomplete=current-password]').fill(ctx.password(key))
    await p.getByRole('button', { name: '继续' }).click()
    await p.locator('main h1').waitFor()
  }
  return p
}
async function checkTrace(user, step) {
  const p = await page(user)
  await p.goto(site + '/app/tracking', { waitUntil: 'networkidle' })
  await p.getByPlaceholder(/生产批号、单品序号/).fill(item.token)
  await p.getByRole('button', { name: '查询', exact: true }).click()
  await p
    .getByText(/件关联商品/)
    .first()
    .waitFor()
  assert((await p.locator('main').innerText()).includes(part.batchNo))
  await shot(p, step)
  await p.close()
}
try {
  if (process.env.CHECK_CHAIN === 'yes') {
    const boss = await page('owner')
    await boss.goto(site + '/platform/billing-sales', { waitUntil: 'networkidle' })
    const filter = boss.getByLabel('搜索', { exact: true })
    await filter.fill(mark)
    await boss
      .getByText('合同 DEMO-' + mark + '-SONGYU-ISSUED', { exact: false })
      .first()
      .waitFor()
    await shot(boss, '01-platform')
    await boss.close()
    await checkTrace('admin', '02-maker')
    await checkTrace('dealer', '03-dealer')
  }
  const buyer = await page('', 390)
  await buyer.goto(site + '/s/' + item.token, { waitUntil: 'networkidle' })
  await buyer.locator('.phone').waitFor()
  assert((await buyer.locator('body').innerText()).includes(part.batchNo))
  if (!state.region && !state.sold) {
    await buyer.getByText('补充购买地区').click()
    await buyer
      .getByPlaceholder('省、市、区（选填）')
      .fill(shop === 'shop2' ? '上海市黄浦区' : '江苏省南京市')
    const done = buyer.waitForResponse((r) => r.url().endsWith('/public/scan'))
    await buyer.getByRole('button', { name: '更新查询' }).click()
    assert((await done).ok())
    state.region = true
  }
  state.storage = await buyer.context().storageState()
  save(ref, state)
  await buyer.evaluate(() => window.scrollTo(0, 0))
  await shot(buyer, '04-consumer')
  if (item.innerToken) await buyer.goto(site + '/i/' + item.innerToken, { waitUntil: 'networkidle' })
  if (!state.code && !state.redeemed) {
    if (item.scratch) await buyer.getByPlaceholder('输入刮层验证码').fill(item.scratch)
    const claim = buyer.getByRole('button', { name: '立即领取' })
    if (await claim.isVisible()) await claim.click()
    const code = buyer.locator('.phone .serial').first()
    await code.waitFor()
    state.code = (await code.innerText()).trim()
    assert(state.code)
    save(ref, state)
  }
  const till = await page(shop, 390)
  await till.goto(site + '/app/redeem', { waitUntil: 'networkidle' })
  if (!state.redeemed) {
    await till.getByPlaceholder('扫描或输入券码').fill(state.code)
    const result = till.waitForResponse((r) => r.url().endsWith('/marketing/redeem'))
    await till.getByRole('button', { name: '确认核销' }).click()
    assert.equal((await result).status(), 200)
    state.redeemed = true
    delete state.code
    save(ref, state)
    await till
      .getByText(/核销成功/)
      .first()
      .waitFor()
    await till.locator('.pi-scroll tbody tr').first().waitFor()
  }
  await shot(till, '05-redeem')
  await buyer.reload({ waitUntil: 'networkidle' })
  await buyer.getByText('已核销', { exact: true }).first().waitFor()
  console.log('PASS buyer sees redeemed state')
  await till.goto(site + '/app/stock', { waitUntil: 'networkidle' })
  if (!state.sold && original.state === 'AVAILABLE') {
    await till.getByLabel('操作仓库').selectOption(String(place))
    const note = till.getByPlaceholder('填写销售单号')
    await note.fill(mark + '-POS-' + scenario)
    await till.getByPlaceholder('扫码或粘贴标签码，每行一个').fill(item.token)
    const result = till.waitForResponse((r) => r.url().endsWith('/flow/sale'))
    await till.getByRole('button', { name: '登记售出' }).click()
    assert.equal((await result).status(), 200)
  }
  assert.equal((await stock()).state, 'SOLD')
  state.sold = true
  save(ref, state)
  await till.getByLabel('操作仓库').selectOption(String(place))
  await till.getByPlaceholder('商品、批次、序号或标签码').fill(item.serial)
  const checked = till.waitForResponse(
    (r) => r.url().includes('/flow/stock?') && r.url().includes(item.serial),
  )
  await till.getByRole('button', { name: '查询', exact: true }).click()
  assert.equal((await checked).status(), 200)
  const sold = till.locator('.records tbody tr').filter({ hasText: item.serial })
  await sold.getByText('已售', { exact: true }).waitFor()
  await till.locator('.toast').waitFor({ state: 'hidden' })
  await sold.evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await shot(till, '06-sold')
  await owner('/v2/reports/rebuild', {})
} catch (e) {
  console.error(
    'FAILED',
    scenario,
    e.message
      .split('\n')[0]
      .replace(/[a-zA-Z0-9_-]{16,}/g, '***')
      .slice(0, 150),
    e.stack
      .split('\n')
      .filter((l) => l.includes('demo-counter'))
      .map((l) => l.split(':').slice(-2).join(':')),
  )
  process.exitCode = 1
} finally {
  await browser.close()
}
