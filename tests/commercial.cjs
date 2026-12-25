// Run on an isolated local database. Does not export any label secrets.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const site = 'http://127.0.0.1:' + (process.env.TEST_PORT || '18191')
const shots = process.env.ICODE_SHOTS
if (shots) fs.mkdirSync(shots, { recursive: true })
const issues = []
async function open(browser, key, kind) {
  const p = await browser.newPage({ viewport: { width: 1440, height: 930 } })
  p.setDefaultTimeout(10000)
  p.on('pageerror', (e) => issues.push([key, e.message]))
  p.on('console', (e) => {
    if (e.type() === 'error' && !e.text().includes('401')) issues.push([key, e.text().slice(0, 130)])
  })
  p.on('response', (r) => {
    if (r.status() >= 400 && !r.url().endsWith('/auth/me'))
      issues.push([key, r.url().replace(site, ''), r.status()])
  })
  await p.goto(site + '/login')
  await p.locator('[autocomplete=username]').fill(key)
  await p.locator('[autocomplete=current-password]').fill(process.env.DEMO_PASSWORD || 'iCode2026!')
  await p.getByRole('button', { name: '继续' }).click()
  await p.locator('.tree').waitFor()
  const links = await p.locator('nav a').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('href')))
  assert(links.length > 2 && links.every((h) => h.startsWith('/' + kind + '/')))
  return { p, links }
}
async function check(p, name, w, save) {
  await p.setViewportSize({ width: w, height: w === 390 ? 844 : 930 })
  await p.waitForTimeout(160)
  const s = await p.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    error: [...document.querySelectorAll('.error,[role=alert]')]
      .map((e) => e.innerText)
      .filter(Boolean)
      .join(' '),
  }))
  if (s.overflow > 1 || s.error) issues.push([name, w, s])
  if (shots && (save || s.overflow > 1 || s.error))
    await p.screenshot({ path: shots + '/' + name + '-' + w + '.png' })
}
async function test(browser, key, kind) {
  const { p, links } = await open(browser, key, kind)
  for (const path of links) {
    const page = path.split('/').pop()
    if (
      ['dealer', 'shop1'].includes(key) &&
      !['home', 'redeem', 'partners', 'receiving', 'shipping', 'stock'].includes(page)
    )
      continue
    await p.goto(site + path, { waitUntil: 'networkidle' })
    await p.locator('main h1').waitFor()
    assert(p.url().endsWith(path), 'route ' + path)
    const name = key + '-' + page
    const focus = [
      'home',
      'studio',
      'promotion',
      'redeem',
      'print-jobs',
      'reports',
      'dashboard',
      'products',
      'partners',
      'organization',
      'billing-shop',
    ].includes(page)
    await check(p, name, 1440, focus)
    await check(p, name, 390, focus)
  }
  console.log('PASS', key, links.length, 'authorized links')
  if (key === 'admin') {
    await p.setViewportSize({ width: 1440, height: 930 })
    await p.goto(site + '/app/studio', { waitUntil: 'networkidle' })
    await p.getByRole('button', { name: '图文说明' }).click()
    await p.locator('.studio textarea').fill('专属扫码页面')
    await p.getByRole('button', { name: '保存草稿' }).click()
    await p.getByText('草稿已保存').waitFor()
    await p.getByRole('button', { name: '手机预览' }).click()
    await p.getByText('专属扫码页面', { exact: true }).waitFor()
    const old = await p.locator('.studio a[href^="/s/"]').getAttribute('href')
    const visitor = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await visitor.goto(site + old, { waitUntil: 'networkidle' })
    await visitor.locator('.phone').waitFor()
    assert.equal(await visitor.locator('aside').count(), 0)
    assert(!(await visitor.locator('body').innerText()).includes('专属扫码页面'))
    await check(visitor, 'consumer', 390, true)
    await visitor.close()
    console.log('PASS phone preview, saved draft remains private and public scan has no console navigation')
  }
  await p.close()
}
;(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
  try {
    for (const key of ['owner', 'admin', 'dealer', 'shop1'])
      await test(browser, key, key === 'owner' ? 'platform' : 'app')
    assert.deepEqual(issues, [])
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.log(issues)
  console.error(e)
  process.exitCode = 1
})
