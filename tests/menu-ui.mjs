// Regression for all visible console routes in 15 independent browser contexts.
import { chromium } from 'playwright'
import { context } from './demo-session.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const ctx = context(),
  out = process.env.ICODE_SHOTS,
  issues = [],
  report = []
const users = (
  process.env.MENU_ACCOUNTS ||
  'owner platform support sales finance admin admin_b editor viewer printer dealer keeper keeper_b shop1 shop2'
).split(' ')
let nextLogin = 0
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
if (out) mkdirSync(out, { recursive: true })
async function run(key) {
  if (ctx.site.startsWith('https:')) {
    const turn = Math.max(nextLogin, Date.now())
    nextLogin = turn + 6300
    await new Promise((done) => setTimeout(done, turn - Date.now()))
  }
  const p = await browser.newPage({ viewport: { width: 1366, height: 864 } })
  p.setDefaultTimeout(13000)
  let path = 'login'
  try {
    p.on('pageerror', (e) => issues.push([key, path, e.message.slice(0, 80)]))
    p.on('response', (r) => {
      if (r.status() >= 400 && !r.url().endsWith('/auth/me'))
        issues.push([key, path, r.status(), new URL(r.url()).pathname.split('/').slice(0, 5).join('/')])
    })
    await p.goto(ctx.site + '/login')
    await p.locator('.demo-picker, .login form').first().waitFor()
    if (await p.locator('.demo-picker').isVisible()) {
      await p.locator('[data-demo="' + key + '"]').click()
    } else {
      await p.locator('[autocomplete=username]').fill(key)
      await p.locator('[autocomplete=current-password]').fill(ctx.password(key))
      await p.getByRole('button', { name: '继续' }).click()
    }
    await p.locator('nav.tree').waitFor()
    const links = await p
      .locator('nav.tree a')
      .evaluateAll((els) => els.map((e) => [e.pathname, e.textContent]))
    assert(links.length >= 2)
    for (const [dest, title] of links) {
      path = dest.split('/').at(-1)
      const focus =
        dest.endsWith('/home') ||
        /^(owner|shop1|dealer|admin)$/.test(key) ||
        ['regions', 'reports', 'recall', 'redeem'].includes(path)
      await p.setViewportSize({ width: 1366, height: 864 })
      await p.goto(ctx.site + dest, { waitUntil: 'networkidle' })
      if (new URL(p.url()).pathname !== dest) {
        issues.push([key, path, 'redirect'])
        continue
      }
      await p.locator('main h1').waitFor()
      const row = { key, path, title, viewport: [] }
      for (const w of [1366, 390]) {
        if (w === 390) {
          await p.setViewportSize({ width: w, height: 844 })
          await p.waitForTimeout(95)
        }
        const s = await p.evaluate(() => {
          const doc = document.documentElement,
            m = document.querySelector('main'),
            text = m.innerText
          const active = document.querySelector('nav a[aria-current=page]'),
            nav = document.querySelector('nav')
          const outside =
            active &&
            (active.getBoundingClientRect().top < nav.getBoundingClientRect().top - 1 ||
              active.getBoundingClientRect().bottom > nav.getBoundingClientRect().bottom + 1)
          return {
            overflow: doc.scrollWidth - innerWidth,
            outside: !!outside,
            chars: text.length,
            rows: m.querySelectorAll('tr,.pi-item,.flow-row,.bill-row,.r-tile').length,
            empty: [...new Set(text.match(/(?:暂无|还没有|尚无|没有符合|没有配送|没有可)[^。\n]{0,16}/g) || [])].slice(
              0,
              6,
            ),
            error: [...m.querySelectorAll('.error,[role=alert]')]
              .filter((e) => e.offsetWidth)
              .map((e) => e.innerText)
              .filter(Boolean),
          }
        })
        if (s.error.length || s.overflow > 1 || s.chars < 7) issues.push([key, path, w, s.error, s.overflow])
        row.viewport.push({ w, ...s })
        if (
          out &&
          ((focus && w === 1366) ||
            s.error.length ||
            s.overflow > 1 ||
            (w === 390 && /home|dashboard|stocktake|products|receiving|billing-sales|redeem/.test(path)))
        ) {
          await p.screenshot({ path: out + '/' + key + '-' + path + '-' + w + '.png' })
        }
      }
      report.push(row)
      if (path === 'regions' && key.startsWith('shop')) {
        const text = await p.locator('main').innerText()
        const section = text.split('近期配送区域').at(1) || ''
        assert(section.includes(ctx.mark) && section.includes('远川商贸'))
        assert(section.includes(key === 'shop1' ? '江苏省南京市' : '上海市黄浦区'))
        assert(!text.includes('没有配送到本店的单据'))
      }
      if (path === 'reports' && key === 'finance')
        assert.equal(await p.getByLabel('报表类型').inputValue(), 'cash')
      if (path === 'recall' && key === 'admin_b')
        assert((await p.locator('main').innerText()).includes(ctx.mark))
      if (path === 'dashboard' && ['owner', 'admin', 'admin_b', 'dealer', 'shop1', 'shop2'].includes(key)) {
        const layout = p.getByLabel('大屏布局')
        const option = layout.locator('option').filter({ hasText: ctx.mark }).first()
        await layout.selectOption(await option.getAttribute('value'))
        await p.locator('.rtile').first().waitFor()
        assert.equal(await p.locator('.rtile').count(), 7)
        row.layout = true
        await p.setViewportSize({ width: 1366, height: 864 })
        await p.locator('.rtile').first().getByTitle('查看明细').click()
        await p.getByRole('button', { name: '返回大屏' }).waitFor()
        await p.getByRole('button', { name: '返回大屏' }).click()
        await layout.waitFor()
      }
      if (path === 'products' && key === 'admin') {
        await p.getByRole('button', { name: '展开侧栏' }).click()
        await p.getByRole('button', { name: '收起侧栏' }).waitFor()
        await p.keyboard.press('Escape')
        await p.getByRole('button', { name: '展开侧栏' }).waitFor()
        const product = p.locator('.tr').filter({ hasText: 'SY-' + ctx.mark + '-01' })
        await product.getByText('查看二维码').click()
        await p
          .locator('dialog')
          .getByText('SY-' + ctx.mark + '-01-02', { exact: true })
          .click()
        await p.getByRole('link', { name: /打开消费者页面/ }).waitFor()
        assert.equal(await p.locator('dialog a[href^="/i/"]').count(), 0)
        row.preview = true
      }
    }
    console.log('CHECK', key, links.length)
  } catch (e) {
    issues.push([key, path, e.message.split('\n')[0].slice(0, 100)])
  } finally {
    await p.close()
  }
}
try {
  const q = [...users]
  await Promise.all(
    [1, 2, 3].map(async () => {
      while (q.length) await run(q.shift())
    }),
  )
  console.log(
    'TOTAL',
    report.length,
    'issues',
    issues.length,
    'hidden active',
    report.filter((r) => r.viewport[0].outside).length,
  )
  if (out) writeFileSync(out + '/menu.json', JSON.stringify({ report, issues }, null, 2))
  if (issues.length) {
    console.log(issues.slice(0, 16))
    process.exitCode = 1
  }
} finally {
  await browser.close()
}
