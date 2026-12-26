import { openPasswordForm } from './login-form.mjs'
// Run tests/stocktake.mjs first on a disposable demo instance. No screenshots include label data.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const port = Number(process.env.TEST_PORT || '18191')
assert.ok(Number.isSafeInteger(port) && port > 0 && port < 65536)
const origin = 'http://127.0.0.1:' + port
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(9000)
  const problems = []
  page.on('pageerror', (e) => problems.push(e.message.slice(0, 120)))
  page.on('response', (response) => {
    const url = new URL(response.url())
    if (response.status() >= 400 && url.pathname !== '/api/auth/me')
      problems.push([url.pathname, response.status()])
  })
  page.on('dialog', (dialog) => dialog.accept())
  const button = (name) => page.getByRole('button', { name, exact: true })
  const fit = async () => {
    const width = await page.locator('html').evaluate((e) => e.scrollWidth - innerWidth)
    assert.ok(width <= 1, 'page overflow by ' + width)
    assert.equal(await page.locator('[role=alert]:visible, .error:visible').count(), 0)
  }
  const get = async (path) => {
    const response = await page.request.get(origin + '/api/v2/flow' + path)
    assert.equal(response.status(), 200)
    return response.json()
  }
  await page.goto(origin + '/login')
  await openPasswordForm(page)
  await page.locator('[autocomplete=username]').fill('admin')
  await page.locator('[autocomplete=current-password]').fill(process.env.DEMO_PASSWORD || 'iCode2026!')
  await button('继续').click()
  await page.waitForURL('**/app/**')
  for (const [key, action] of [
    ['organization', '新建部门或岗位'],
    ['roles', '新建角色'],
    ['support', '新建授权'],
  ]) {
    await page.goto(origin + '/app/' + key)
    await button(action).last().click()
    const modal = page.getByRole('dialog')
    await modal.waitFor()
    await modal.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)))
    const inside = await modal.evaluate((e) => {
      const r = e.getBoundingClientRect()
      return (
        r.left >= 0 &&
        r.right <= innerWidth + 1 &&
        r.top >= 0 &&
        r.bottom <= innerHeight + 1 &&
        e.scrollWidth <= e.clientWidth + 1
      )
    })
    assert.ok(inside, key + ' dialog outside viewport')
    await fit()
    await modal.getByRole('button', { name: '关闭', exact: true }).click()
  }
  console.log('PASS 手机端组织、角色、工单对话框')
  const workspace = (await get('/stocktakes')).options.find(
    (o) => o.warehouse.startsWith('盘点仓 ') && o.qty === 4,
  )
  assert.ok(workspace, 'Run tests/stocktake.mjs before this test')
  const items = await get('/stock?warehouse=' + workspace.warehouse_id)
  const issued = [...new Set(items.map((i) => i.pallet || i.carton || i.token))]
  assert.equal(issued.length, 3)
  await page.goto(origin + '/app/stocktake')
  await page.locator('form.ct, .ct form').first().waitFor()
  await page.locator('.ct .fields select').first().selectOption(String(workspace.warehouse_id))
  await page.getByPlaceholder('如 月末例行盘点').fill('移动端复核')
  await fit()
  await button('发起盘点').click()
  await page.locator('.ct textarea').fill(issued.join('\n'))
  await button('核对标签').click()
  await page.getByText('已核对全部实物，确认无差异', { exact: true }).waitFor()
  await page.getByPlaceholder('填写核对结果、差异原因或取消原因').fill('按标签与包装核实无差异')
  await page.locator('.ct .checkbox input').first().check()
  await fit()
  await button('提交盘点').click()
  await page.locator('.ct').getByText('已结案', { exact: true }).waitFor()
  await page.locator('.ct summary').click()
  await page.locator('.ct .pi-list').filter({ hasText: '盘点一致' }).waitFor()
  await fit()
  await page.setViewportSize({ width: 1430, height: 920 })
  await fit()
  await button('记录').click()
  await page.locator('.ct').getByText('盘点记录', { exact: true }).waitFor()
  assert.deepEqual(problems, [])
  console.log('PASS 手机端建单、箱码与单品混合核对、确认结案、日志与桌面复核')
} finally {
  await browser.close()
}
