// Passwordless switch regression. No credential file or business mutations.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'

const origin = new URL(process.env.DEMO_ORIGIN || 'http://127.0.0.1:18191')
const local = ['localhost', '127.0.0.1'].includes(origin.hostname)
const site = origin.origin
if (!local && (origin.protocol !== 'https:' || process.env.DEMO_CONFIRM !== site))
  throw Error('Confirm the HTTPS demo site using DEMO_CONFIRM')
const users =
  'owner platform sales finance support admin editor viewer printer admin_b dealer keeper keeper_b shop1 shop2'.split(
    ' ',
  )
const out = process.env.ICODE_SHOTS
if (out) mkdirSync(out, { recursive: true })
const b = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
const p = await b.newPage({ viewport: { width: 1366, height: 864 } })
p.setDefaultTimeout(13000)
const errors = []
p.on('pageerror', (e) => errors.push(e.name))
const button = (name) => p.getByRole('button', { name, exact: true })
const capture = async (name) => {
  if (out) await p.screenshot({ path: out + '/' + name + '.png', fullPage: true })
}
const me = () => p.request.get(site + '/api/auth/me')
const allowed = async () => {
  await p.locator('.demo-picker').waitFor()
  assert.equal(await p.locator('input').count(), 0)
  assert.deepEqual(
    await p.locator('[data-demo]').evaluateAll((els) => els.map((el) => el.dataset.demo)),
    users,
  )
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
}
const check = async (path, data, expected, method = 'POST') => {
  const { token } = await (await p.request.get(site + '/api/auth/csrf')).json()
  const result = await p.request.fetch(site + '/api/' + path, {
    method,
    data,
    headers: { 'X-CSRF-TOKEN': token },
  })
  assert.equal(result.status(), expected, path)
}
try {
  await p.goto(site + '/login?demo=admin')
  await allowed()
  await capture('login-1366')
  assert.equal((await me()).status(), 401)
  if (local) {
    assert.equal(
      (await p.request.post(site + '/api/auth/demo', { data: { username: 'owner' } })).status(),
      403,
    )
    await check('auth/demo', { username: 'unknown-demo' }, 403)
    assert.equal((await me()).status(), 401)
  }
  await button('使用账号密码登录').click()
  await p.locator('input[autocomplete=current-password]').waitFor()
  await button('返回演示角色').click()
  let next = 0
  for (const [i, user] of users.entries()) {
    const width = [1366, 390, 768, 320, 1280][i % 5]
    await p.setViewportSize({ width, height: width === 320 ? 568 : 844 })
    await allowed()
    if (i === 1) await capture('login-390')
    if (!local) await new Promise((resolve) => setTimeout(resolve, Math.max(0, next - Date.now())))
    next = Date.now() + 6200
    const response = p.waitForResponse(
      (r) => r.url().endsWith('/api/auth/demo') && r.request().method() === 'POST',
    )
    await p.locator('[data-demo="' + user + '"]').click()
    assert.equal((await response).status(), 204)
    await p.locator('main h1').waitFor()
    await button('切换角色').waitFor()
    await p.waitForFunction(() => window.scrollY === 0)
    const profile = await (await me()).json()
    assert.equal(profile.username, user)
    assert.equal(profile.demoSession, true)
    assert((await p.locator('nav.tree a').count()) > 0)
    assert.equal(await p.locator('input[autocomplete=current-password]').count(), 0)
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), user + ' layout')
    if (i <= 1 || i === 3) await capture('home-' + width)
    if (local && user === 'owner') {
      await check('auth/demo', { username: 'admin' }, 409)
      assert.equal((await (await me()).json()).username, user)
      await check('v2/portal/operations', {}, 403, 'PUT')
      for (const path of ['v2/portal/menus', 'v2/portal/staff', 'v2/portal/password', 'platform/tenants'])
        await check(path, {}, 403)
    }
    if (local && user === 'admin') {
      for (const path of ['v2/portal/assign', 'v2/portal/roles', 'members', 'v2/activation/transfer'])
        await check(path, {}, 403)
    }
    if (i === 0) {
      await p.reload()
      await button('切换角色').waitFor()
      assert.equal((await (await me()).json()).username, user)
    }
    await button('切换角色').click()
    await allowed()
    assert.equal((await me()).status(), 401)
    console.log('PASS', user, width)
  }
  assert.deepEqual(errors, [])
  console.log('PASS 15 demo identities, session restoration and logout')
} finally {
  await b.close()
}
