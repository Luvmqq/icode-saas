// Requires Playwright and a disposable Compose test instance (default port 18081).
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const url = 'http://127.0.0.1:' + (process.env.TEST_PORT || '18081')
const shotDir = process.env.ICODE_SHOTS
const unique = 'UX' + Date.now()
async function main() {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined, headless: true })
  const p = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  p.setDefaultTimeout(8000)
  const errors = []
  p.on('pageerror', (err) => errors.push(err.message))
  p.on('console', (m) => {
    if (m.type() === 'warning') console.log(m.text().slice(0, 160))
  })
  const text = (s) => p.getByText(s, { exact: true })
  const button = (s) => p.getByRole('button', { name: s, exact: true })
  const field = (s, v) => p.locator('dialog[aria-labelledby=sheet-title] input[name="' + s + '"]').fill(v)
  async function shot(name) {
    await p.waitForTimeout(230)
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow: ' + name)
    if (shotDir) {
      fs.mkdirSync(shotDir, { recursive: true })
      await p.screenshot({ path: shotDir + '/' + name + '.png', fullPage: true })
    }
  }
  async function signIn(account) {
    await p.goto(url + '/login')
    await text(account).click()
    if (process.env.DEMO_PASSWORD)
      await p.locator('input[autocomplete=current-password]').fill(process.env.DEMO_PASSWORD)
    await button('继续').click()
    await p.locator('.tr:not(.th)').first().waitFor()
  }
  const submit = () => p.locator('dialog[aria-labelledby=sheet-title] .primary').click()
  async function dismiss() {
    await p.keyboard.press('Escape')
    await p.locator('dialog[aria-labelledby=sheet-title]').waitFor({ state: 'hidden' })
  }
  const go = async (label) => {
    await p.locator('nav').getByText(label,{exact:true}).click()
    await p.getByRole('heading',{level:1,name:label,exact:true}).waitFor()
  }
  try {
    await p.goto(url)
    await button('继续').waitFor()
    await shot('login')
    await signIn('PI · 平台运营员')
    await shot('tenants')
    await go('套餐管理')
    await text('专业版').waitFor()
    await shot('plans')
    await button('新建套餐').click()
    await field('name', unique)
    await field('qr', '7')
    await submit()
    await text(unique).waitFor()
    const row = p.locator('.tr').filter({ hasText: unique })
    await row.getByTitle('编辑套餐').click()
    await field('employees', '12')
    await submit()
    await row.getByText('12', { exact: true }).waitFor()
    await go('企业管理')
    await button('开通企业').click()
    for (const [k, v] of Object.entries({
      name: unique,
      code: unique,
      contact: '林女士',
      email: 'demo@example.test',
      username: unique,
      password: 'LocalDemo88',
    }))
      await field(k, v)
    await p.locator('dialog[aria-labelledby=sheet-title] select').selectOption({ label: unique })
    await submit()
    await row.getByText('管理').click()
    await p.locator('dialog[aria-labelledby=sheet-title] .quota').waitFor()
    await button('变更套餐').click()
    await p.locator('dialog[aria-labelledby=sheet-title] select').selectOption({ label: '专业版' })
    await p.locator('.compare').first().waitFor()
    await submit()
    await row.getByText('专业版').waitFor()
    await button('退出登录').click()
    console.log('PASS plan create/edit, onboarding and subscription switch')
    await signIn('松屿 · 企业管理员')
    await shot('products')
    await button('新建产品').click()
    await field('name', '演示产品')
    await field('sku', unique)
    await submit()
    await p.locator('.tr').filter({ hasText: unique }).getByText('查看二维码').click()
    await button('生成二维码').click()
    await p.locator('.code-preview summary').first().click()
    await p.locator('.qr-print svg').first().waitFor()
    await shot('qr-preview')
    await button('作废').first().waitFor()
    await button('生成二维码').click()
    await p.getByRole('alert').filter({ hasText: '额度不足' }).waitFor()
    await shot('limit')
    await button('作废').first().click()
    await button('确认作废').click()
    await p
      .getByText(/· 已作废/)
      .first()
      .waitFor()
    await dismiss()
    await go('员工管理')
    await text('沈知秋').waitFor()
    await shot('members')
    await button('添加员工').click()
    await field('name', '员工' + unique)
    await field('username', 'u' + unique)
    await field('password', 'LocalDemo88')
    await submit()
    await text('员工' + unique).waitFor()
    await p
      .locator('.tr')
      .filter({ hasText: '员工' + unique })
      .getByText('权限设置')
      .click()
    await p.locator('dialog[aria-labelledby=sheet-title] input[type="checkbox"]').uncheck()
    await submit()
    await p
      .locator('.tr')
      .filter({ hasText: '员工' + unique })
      .getByText('停用')
      .waitFor()
    await go('订阅与用量')
    await p.locator('.quota').waitFor()
    await shot('subscription')
    await button('深色外观').click()
    await shot('dark')
    await button('浅色外观').click()
    await p.setViewportSize({ width: 375, height: 812 })
    await shot('mobile-subscription')
    await button('展开侧栏').click()
    await go('产品与二维码')
    await text('演示产品').first().waitFor()
    await shot('mobile-products')
    await p.setViewportSize({ width: 1360, height: 850 })
    await button('退出登录').click()
    await signIn('松屿 · 只读员工')
    assert.equal(await button('新建产品').count(), 0)
    await button('查看二维码').first().click()
    assert.equal(await button('生成二维码').count(), 0)
    assert.deepEqual(errors, [])
    console.log('PASS product, QR limit/release, member, mobile, theme and viewer')
  } catch (e) {
    console.log(p.url(), (await p.locator('body').innerText()).slice(-600), errors)
    if (shotDir) await p.screenshot({ path: shotDir + '/failure.png' })
    throw e
  } finally {
    await browser.close()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
