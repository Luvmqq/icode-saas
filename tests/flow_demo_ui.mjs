import { openPasswordForm } from './login-form.mjs'
// Read-only regression for the local demo after seedMaker and seedFlow.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { context } from './demo-session.mjs'

const port = Number(process.env.TEST_PORT || '18191')
assert(Number.isInteger(port) && port > 0 && port < 65536)
process.env.DEMO_ORIGIN = 'http://127.0.0.1:' + port
const ctx = context(),
  base = '/v2/flow'
for (const name of ['admin', 'admin_b', 'dealer', 'keeper', 'keeper_b', 'shop1', 'shop2']) {
  const user = await ctx.login(name)
  const c = await user(base + '/context')
  const owned = c.warehouses.filter((w) => w.tenant_id === c.tenant.id)
  const stock = await user(base + '/stock')
  if (stock.length < 500) {
    for (const w of owned) {
      const active = stock.filter((s) => s.warehouse_id === w.id && s.state === 'AVAILABLE' && !s.recalled)
      assert.equal(w.available, active.length, name + ' inventory availability')
    }
  }
  if (name === 'keeper') {
    assert(
      c.partners.some((p) => p.maker_id === c.tenant.id && p.state === 'ACTIVE'),
      'Missing downstream delivery points',
    )
    const makerA = stock.filter((s) => s.batch_no.startsWith('SY-' + ctx.mark + '-'))
    const makerB = stock.filter((s) => s.batch_no.startsWith('YC-' + ctx.mark + '-'))
    assert(makerA.length && makerB.length)
    assert(makerA.every((s) => s.writable === true) && makerB.every((s) => s.writable === false))
  }
  const recalls = await user(base + '/recalls')
  const example = recalls.find((r) => r.notice?.startsWith(ctx.mark + ' · '))
  if (name === 'admin') assert.equal(example?.affected, 3)
  if (name === 'admin_b') assert(!example)
  if (['shop1', 'shop2', 'dealer', 'keeper'].includes(name)) assert.equal(example?.affected, 1)
  for (const receipt of (await user(base + '/shipments?inbound=true')).filter((r) => r.state === 'TRANSIT')) {
    const lines = await user(base + '/shipments/' + receipt.id)
    assert.equal(
      receipt.canReceive,
      lines.some((l) => l.canReceive),
    )
    if (!receipt.scanRequired) assert(lines.filter((l) => l.state === 'TRANSIT').every((l) => l.canReceive))
  }
}
console.log('PASS 7 accounts, available quantities, manufacturer scopes, recall and receipt permissions')

const localDisplay = (raw) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(raw.endsWith('Z') ? raw : raw + 'Z'))

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined }),
  errors = []
try {
  for (const key of ['admin', 'dealer', 'keeper', 'shop1', 'shop2']) {
    const page = await browser.newPage({ timezoneId: 'UTC', viewport: { width: 1440, height: 930 } })
    page.setDefaultTimeout(6000)
    page.on('pageerror', (e) => errors.push([key, 'pageerror', e.message.slice(0, 100)]))
    page.on('response', (r) => {
      const path = new URL(r.url()).pathname
      if (r.status() >= 400 && path !== '/api/auth/me') errors.push([key, path, r.status()])
    })
    await page.goto(ctx.site + '/login')
    await openPasswordForm(page)
    await page.locator('[autocomplete=username]').fill(key)
    await page.locator('[autocomplete=current-password]').fill(ctx.password(key))
    await page.getByRole('button', { name: '继续' }).click()
    await page.waitForURL('**/app/**')
    const menu = await page.locator('nav a').evaluateAll((links) => links.map((a) => a.getAttribute('href')))
    const pages = menu.filter((s) =>
      /\/(stocktake|stock|sites|partners|regions|receiving|shipping|returns|tracking|recall|packing)$/.test(
        s,
      ),
    )
    assert.equal(pages.length, 11)
    for (const path of pages) {
      const name = path.split('/').at(-1)
      const countRead =
        name === 'stocktake'
          ? page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v2/flow/stocktakes')
          : null
      await page.goto(ctx.site + path)
      await page
        .locator(name === 'stocktake' ? '.ct [aria-busy=false],.ct[aria-busy=false]' : '.flow-pane')
        .first()
        .waitFor()
      await page.locator('.flow-pane .f-load').waitFor({ state: 'detached' })
      if (countRead) {
        const [row] = (await (await countRead).json()).records
        if (row)
          assert(
            (await page.locator('.ct').innerText()).includes(localDisplay(row.created_at)),
            'stocktake time',
          )
      }
      if (name === 'tracking') {
        const unit = page.getByRole('button', { name: '查单品', exact: true }).first()
        const response = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v2/flow/trace')
        await unit.click()
        const first = page.locator('details.f-board').first()
        await first.waitFor()
        const data = (await (await response).json()).items[0]
        const summary = await first.innerText()
        assert(summary.includes(data.produced_on), 'calendar date remains unchanged')
        for (const e of data.events) assert(summary.includes(localDisplay(e.created_at)), 'trace time')
      }
      if (['packing', 'shipping'].includes(name)) {
        const value = await page
          .locator('.flow-pane select')
          .first()
          .evaluate((s) => s.selectedOptions[0]?.innerText)
        if (!value?.includes('可售')) errors.push([key, name, 'missing quantity'])
      }
      if (name === 'receiving') {
        const select = page.locator('[aria-label=单据状态]')
        await select.selectOption('TRANSIT')
        if (await page.getByRole('button', { name: '验收', exact: true }).count())
          await page.getByRole('button', { name: '验收', exact: true }).first().click()
        await select.selectOption('')
      }
      for (const width of [320, 390, 1440]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 930 })
        const state = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - innerWidth,
          warnings: document.querySelectorAll('[role=alert], .error').length,
        }))
        if (state.overflow > 1 || state.warnings) errors.push([key, name, width, state])
      }
    }
    await page.close()
    console.log('checked', key, pages.length, 'menus')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
