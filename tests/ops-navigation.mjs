import { chromium } from 'playwright'
import { context } from './demo-session.mjs'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
const ctx = context(),
  site = ctx.site
const users = (
  process.env.MENU_ACCOUNTS ||
  'owner platform admin admin_b dealer shop1 shop2 keeper keeper_b finance support sales editor viewer printer'
).split(' ')
const online = site.startsWith('https:')
const log = [],
  inventory = [],
  errors = []
const b = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
function flush() {
  if (process.env.OPS_OUT)
    writeFileSync(process.env.OPS_OUT, JSON.stringify({ log, inventory, errors }, null, 2))
}
let next = 0
async function run(user) {
  if (online) {
    const at = Math.max(next, Date.now())
    next = at + 6600
    await new Promise((r) => setTimeout(r, at - Date.now()))
  }
  let path = 'login'
  const p = await b.newPage({ viewport: { width: 1366, height: 864 } })
  p.setDefaultTimeout(14000)
  const record = (action) => log.push({ user, path, action, result: 'PASS' })
  const button = (name) => p.getByRole('button', { name, exact: true })
  const search = p.locator('aside').getByLabel('搜索菜单', { exact: true })
  const nav = p.locator('nav.tree')
  const check = async () => {
    await p.locator('main h1').waitFor()
    assert(!(await p.locator('main .error:visible').count()))
  }
  p.on('response', (r) => {
    if (r.status() >= 400 && !r.url().endsWith('/auth/me')) errors.push([user, path, 'HTTP', r.status()])
  })
  p.on('pageerror', (e) => errors.push([user, path, e.name]))
  try {
    await p.goto(site + '/login?demo=' + user)
    await p.locator('.demo-picker, .login form').first().waitFor()
    const quick = await p.locator('.demo-picker').isVisible()
    if (quick) {
      assert.equal(await p.locator('.demo-picker button').count(), 15)
      assert.equal(await p.locator('.login input').count(), 0)
      await p.locator('[data-demo="' + user + '"]').click()
    } else {
      const pass = p.locator('[autocomplete=current-password]')
      await p.locator('[autocomplete=username]').fill(user)
      await pass.fill(ctx.password(user))
      await button('显示密码').click()
      assert.equal(await pass.getAttribute('type'), 'text')
      await button('隐藏密码').click()
      assert.equal(await pass.getAttribute('type'), 'password')
      await button('继续').click()
    }
    await nav.waitFor()
    const me = await (await p.request.get(site + '/api/auth/me')).json()
    assert.equal(me.username, user)
    assert.equal(me.demoSession, quick)
    record(quick ? '免密选择角色并核对当前身份' : '密码显隐、登录并核对当前身份')
    console.log('LOGIN', user)
    const links = await nav
      .locator('a')
      .evaluateAll((es) => es.map((e) => [e.pathname, e.textContent.trim()]))
    path = 'home'
    await button('深色外观').click()
    await button('浅色外观').click()
    await button('收起侧栏').click()
    await button('展开侧栏').click()
    await search.fill('没有这个模块-000')
    await nav.getByText('没有匹配的菜单').waitFor()
    await search.fill('')
    for (const s of await nav.locator('details summary').all()) {
      await s.click()
      await s.click()
    }
    record('切换深浅色、收展侧栏与分组、无结果菜单搜索')
    for (const [dest, title] of links) {
      path = dest.split('/').at(-1)
      await search.fill(title)
      await nav.locator('a[href="' + dest + '"]').click()
      await p.waitForURL(site + dest)
      await p
        .locator('main h1')
        .getByText(title, { exact: true })
        .or(p.locator('main h1').filter({ hasText: title }))
        .first()
        .waitFor()
      await search.fill('')
      const reload = button('刷新数据')
      await reload.click()
      // SPA navigation can retain the preceding document's networkidle event.
      const module = p.locator('main .module')
      if (await module.count()) await module.locator(':scope > *').first().waitFor({ state: 'attached' })
      else await p.locator('main .data, main .reading').first().waitFor()
      await p.waitForLoadState('networkidle')
      await check()
      const controls = await p
        .locator('main button:visible, main [type=file], main a:visible, main summary:visible')
        .count()
      const widths = []
      for (const width of [1366, 390]) {
        await p.setViewportSize({ width, height: width === 390 ? 844 : 864 })
        await p.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
        )
        const extra = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
        if (extra > 1) errors.push([user, path, width, 'overflow', extra])
        await check()
        widths.push(width)
      }
      await p.setViewportSize({ width: 1366, height: 864 })
      inventory.push({ user, path, title, controls, widths })
      record('搜索菜单、点击进入、刷新数据并核对页面标题')
    }
    path = 'profile'
    await p.setViewportSize({ width: 390, height: 844 })
    await button('展开侧栏').click()
    await search.fill('工作台')
    await nav.locator('a').first().click()
    await p.waitForURL(/\/home$/)
    await button('展开侧栏').click()
    await button('退出登录').click()
    await p.waitForURL(site + '/login')
    await p.locator('.demo-picker,.login form').first().waitFor()
    assert.equal((await p.request.get(site + '/api/auth/me')).status(), 401)
    record('移动端打开菜单、返回工作台、退出并核对会话失效')
    console.log('PASS', user, links.length)
  } catch (e) {
    errors.push([
      user,
      path,
      e.name,
      e.stack
        ?.split('\n')
        .filter((l) => l.includes('ops-navigation'))
        .map((s) => s.split(':').slice(-2).join(':')),
    ])
    console.log('ERROR', user, path, errors.at(-1)[3])
  } finally {
    await p.close()
    flush()
  }
}
try {
  const q = [...users]
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (q.length) await run(q.shift())
    }),
  )
  console.log('Actions', log.length, 'menus', inventory.length, 'errors', errors.length)
  if (errors.length) process.exitCode = 1
} finally {
  flush()
  await b.close()
}
