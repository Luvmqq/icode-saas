import { openPasswordForm } from './login-form.mjs'
// Disposable local demo only. Requires worker, demo data and Playwright for Chromium.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { context } from './demo-session.mjs'
import { seedBusiness } from './demo-business.mjs'

process.env.DEMO_ORIGIN = 'http://127.0.0.1:' + (process.env.TEST_PORT || '18191')
const ctx = context(),
  { login, site, mark } = ctx
const B = '/v2/billing',
  P = '/v2/portal'
const owner = await login('owner'),
  admin = await login('admin')
assert.equal((await owner(B + '/finance')).sandbox, true, 'Only run on local demo sandbox')
await seedBusiness(ctx)
let writes = 0
await seedBusiness({
  ...ctx,
  login: async (username) => {
    const user = await login(username)
    return async (path, body, expected = 200, method = body == null ? 'GET' : 'POST') => {
      if (method !== 'GET') writes++
      return user(path, body, expected, method)
    }
  },
})
assert.equal(writes, 0)
console.log('PASS repeated seed does not write business data')

const finance = await login('finance'),
  sales = await login('sales'),
  support = await login('support')
const contracts = (await sales(B + '/sales')).orders
const orders = contracts.filter((o) => o.contractNo.startsWith('DEMO-' + mark + '-'))
assert.equal(orders.length, 11)
assert.equal(orders.filter((o) => o.status === 'REFUNDED').length, 1)
assert(orders.some((o) => o.invoiceStatus === 'ISSUED'))
assert(orders.some((o) => o.invoiceStatus === 'REQUESTED'))
assert(orders.some((o) => o.refundStatus === 'REVIEW'))
const receipts = (await finance(B + '/finance')).receipts.filter((r) =>
  orders.some((o) => o.id === r.orderId),
)
assert(receipts.some((r) => r.matchedAt))
assert(receipts.some((r) => !r.matchedAt))
const issued = orders.find((o) => o.invoiceStatus === 'ISSUED')
const detail = await finance(B + '/orders/' + issued.id + '?view=finance')
assert(detail.files.some((f) => f.purpose === 'WIRE') && detail.files.some((f) => f.purpose === 'INVOICE'))
const salesView = await sales(B + '/orders/' + issued.id + '?view=sales')
assert(!salesView.files && !salesView.history)
await sales(B + '/orders/' + issued.id + '?view=finance', null, 403)
console.log('PASS contract, billing, reconciliation, invoice and refund examples by duty')
for (const agent of [owner, finance]) {
  const { todos } = await agent(P + '/home')
  for (const [title, filter] of [
    ['审批退款', 'reviewRefund'],
    ['审核汇款凭证', 'REVIEW'],
    ['开具发票', 'invoice'],
  ])
    assert(
      todos.some(
        (t) => t.page === 'billing-finance' && t.title === title && t.count > 0 && t.filter === filter,
      ),
      title,
    )
}
const salesHome = await sales(P + '/home')
assert.equal(salesHome.stats.find((x) => x.page === 'billing-sales').value, contracts.length)
assert(!salesHome.todos.some((t) => t.page === 'billing-finance'))
assert((await admin(P + '/home')).todos.some((t) => t.page === 'billing-orders'))
const config = await owner(P + '/operations')
const tickets = await support(P + '/support')
assert.equal(tickets.limitMinutes, config.minutes)
const closed = tickets.tickets.find((t) => t.subject.includes(mark) && t.revoked)
assert(closed && !closed.valid)
await support(P + '/support/' + closed.id, null, 404)
for (const row of tickets.changes.filter((r) => !tickets.tickets.find((t) => t.id === r.ticket_id)?.valid)) {
  assert.equal(row.new_value, null)
  assert.equal(row.old_value, null)
}
assert(!(await support(P + '/home')).todos.some((t) => t.page === 'billing-finance'))
for (const username of ['admin', 'admin_b', 'dealer', 'shop1', 'shop2']) {
  const tenant = await login(username)
  const history = await tenant(P + '/support')
  const ticket = history.tickets.find((t) => t.subject.includes(mark) && t.scope === 'CONFIG')
  assert(ticket.revoked && !ticket.valid)
  assert(history.changes.some((c) => c.ticket_id === ticket.id && c.state === 'REJECTED'))
}
const org = await admin(P + '/org')
const department = org.units.find((d) => d.kind === 'DEPT' && d.name.endsWith(mark))
assert(org.units.some((j) => j.kind === 'JOB' && j.parent === department.id))
const employee = org.members.find((m) => m.role === 'VIEWER' && m.active)
if (employee) {
  const wrongDeptRole = org.roles.find((r) => r.department === department.name)
  await admin(P + '/assign', { member: employee.id, department: '', job: '', roles: [wrongDeptRole.id] }, 409)
  const mismatch = org.units.find((j) => j.kind === 'JOB' && j.parent === department.id)
  await admin(P + '/assign', { member: employee.id, department: '', job: mismatch.name, roles: [] }, 409)
  assert.deepEqual(
    (await admin(P + '/org')).members.find((m) => m.id === employee.id),
    employee,
  )
  console.log('PASS department, role and position mismatch rejected without employee changes')
}
console.log('PASS home action queues, sales scope, support limits and revoked visibility')

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined, headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(7000)
  await page.goto(site + '/login')
  await openPasswordForm(page)
  await page.getByPlaceholder('输入账号').fill('owner')
  await page.getByPlaceholder('输入密码').fill(ctx.password('owner'))
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await page.waitForURL(/\/platform\//)
  await page.goto(site + '/platform/home')
  await page.getByRole('link').filter({ hasText: '审批退款' }).first().click()
  await page.waitForURL(/billing-finance\?task=reviewRefund/)
  assert.equal(await page.getByLabel('状态筛选').inputValue(), 'reviewRefund')
  await page.locator('.bi-orders tbody tr').first().getByText('退款 · 待审核').waitFor()
  for (const key of ['billing-sales', 'billing-finance']) {
    await page.goto(site + '/platform/' + key)
    const target = page.locator('.bi-orders tbody tr').first()
    await target.waitFor()
    for (const width of [390, 320, 1360]) {
      await page.setViewportSize({ width, height: 844 })
      const data = await target.evaluate((el) => {
        const table = el.closest('.bi-table')
        const shown = (e) =>
          e.getBoundingClientRect().left >= 0 && e.getBoundingClientRect().right <= innerWidth
        return {
          fit: table.scrollWidth <= table.clientWidth + 1,
          status: shown(el.querySelector('.bi-tag')),
          action: shown(el.querySelector('button')),
          page: document.documentElement.scrollWidth <= innerWidth,
        }
      })
      assert(Object.values(data).every(Boolean), key + ' ' + width + ' ' + JSON.stringify(data))
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await target.getByRole('button').click()
    await page.getByRole('dialog', { name: '订单详情' }).waitFor()
  }
  assert.deepEqual(errors, [])
  console.log('PASS sales and finance status and actions visible at 320, 390 and 1360 px')
} finally {
  await browser.close()
}
