import { openPasswordForm } from './login-form.mjs'
// Isolated local demo only. Run with Node 22+ and Playwright. All password changes are on disposable accounts.
import { chromium } from 'playwright'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'

const port = process.env.TEST_PORT || '18191'
assert.match(port, /^\d+$/)
const site = 'http://127.0.0.1:' + port
const folder = new URL('../../tmp/', import.meta.url)
mkdirSync(folder, { recursive: true })
const file = new URL('platform-ops.json', folder)
const part = process.env.OPS_PART || 'all'
const results = part === 'all' || !existsSync(file) ? [] : JSON.parse(readFileSync(file, 'utf8'))
const save = () => writeFileSync(file, JSON.stringify(results, null, 2) + '\n')
const browser = await chromium.launch({
  headless: true,
  channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
})
const pages = new Set()
const suffix = randomUUID().slice(0, 8)
const secret = randomUUID()
const demo = process.env.DEMO_PASSWORD || 'iCode2026!'
const accounts = [
  'owner',
  'platform',
  'support',
  'sales',
  'finance',
  'admin',
  'admin_b',
  'dealer',
  'shop1',
  'shop2',
  'editor',
  'viewer',
  'printer',
  'keeper',
  'keeper_b',
]
const scope = new Set([
  'home',
  'profile',
  'staff',
  'audit',
  'support',
  'menus',
  'organization',
  'roles',
  'members',
  'subscription',
  'tenants',
  'plans',
  'billing-catalog',
  'billing-sales',
  'billing-finance',
  'billing-shop',
  'billing-orders',
  'billing-assets',
])
const btn = (p, label) => p.getByRole('button', { name: label, exact: typeof label === 'string' })
const field = (p, label) => p.getByLabel(label, { exact: typeof label === 'string' })
const dialog = (p) => p.locator('dialog[open]').last()
const input = (p, name) => p.locator('input[name="' + name + '"]')
const text = (p, value) => p.getByText(value, { exact: true }).first()
const main = (p) => p.locator('main')
const url = (p) => new URL(p.url()).pathname
const states = new WeakMap()
let failures = 0,
  step = 'initialization'
function record(p, action, path = url(p), result = 'PASS') {
  const user = states.get(p).user
  const old = results.find((r) => r.path === path && r.user === user && r.action === action)
  if (old) old.result = result
  else results.push({ user, path, action, result })
}
function safeFailure(err) {
  const line = (err.stack || '')
    .split('\n')
    .filter((s) => s.includes('ops-platform.mjs:'))
    .slice(0, 2)
  const refs = line.map((s) =>
    s
      .split('ops-platform.mjs:')
      .at(-1)
      .replace(/[^0-9:]/g, ''),
  )
  return err.name + ' ' + refs.join(' / ')
}
async function attempt(p, title, fn) {
  step = title
  try {
    await fn()
    assert.deepEqual(states.get(p).errors, [])
    save()
    return true
  } catch (e) {
    const info = safeFailure(e)
    failures++
    record(p, title, states.get(p).last || url(p), 'FAIL ' + info)
    save()
    console.error('FAIL', states.get(p).user, title, info)
    states.get(p).errors = []
    await p.keyboard.press('Escape').catch(() => {})
    return false
  }
}
async function login(account, pass = demo, alias = account) {
  const p = await browser.newPage({ viewport: { width: 1480, height: 940 }, acceptDownloads: true })
  p.setDefaultTimeout(6500)
  p.setDefaultNavigationTimeout(15000)
  pages.add(p)
  states.set(p, { user: alias, errors: [], last: null })
  p.on('pageerror', (e) => states.get(p).errors.push(e.name))
  await p.goto(site + '/login')
  await openPasswordForm(p)
  await p.locator('[autocomplete="username"]').fill(account)
  await p.locator('[autocomplete="current-password"]').fill(pass)
  await btn(p, '继续').click()
  await p.locator('nav.tree').waitFor()
  const links = await p.locator('nav.tree a').evaluateAll((list) => list.map((a) => a.getAttribute('href')))
  states.get(p).links = links
  assert(links.length > 1)
  return p
}
async function leave(p) {
  if (!p.isClosed()) await p.close()
  pages.delete(p)
}
async function go(p, key, force = false) {
  const s = states.get(p)
  const path = s.links.find((h) => h.endsWith('/' + key))
  assert(path, 'no ' + key)
  s.last = path
  if (force) await p.goto(site + path)
  else {
    while (await p.locator('dialog[open]').count()) {
      await p.keyboard.press('Escape')
      if (await p.locator('dialog[open]').count()) {
        await p.goto(site + path)
        break
      }
    }
    const nav = p.locator('nav.tree a[href="' + path + '"]')
    if (!(await nav.isVisible())) await nav.locator('../summary').click()
    await nav.click()
  }
  await p.waitForURL(site + path)
  await p.locator('main h1').waitFor()
  await ready(p, key)
}
async function ready(p, key) {
  const selector =
    {
      profile: '.po-chips',
      home: '.overview',
      operations: '.tag',
      staff: '.po-search',
      audit: '.po-search',
      menus: '.po-menu',
      organization: '.po-branch',
      roles: '.po-search',
      support: '.po-search',
      subscription: '.quota',
      members: '.tools',
      plans: '.tools',
      tenants: '.tools',
      'billing-shop': '.bi-cards',
      'billing-catalog': '.bi-cards',
      'billing-assets': '.bi-figure',
    }[key] || '.bi-select'
  await main(p).locator(selector).first().waitFor()
  await main(p).locator('.po-loader').waitFor({ state: 'hidden' })
  await p.waitForFunction(() => !document.querySelector('main header button[aria-label="刷新数据"]:disabled'))
  assert.equal(await main(p).locator('[role=alert]:visible,.error:visible').count(), 0)
}
async function close(p) {
  const box = dialog(p)
  const total = await p.locator('dialog[open]').count()
  await box.locator('button[aria-label="关闭"]').first().click()
  await p.waitForFunction((n) => document.querySelectorAll('dialog[open]').length < n, total)
}
async function clickSubmit(p) {
  const box = dialog(p)
  const b = box
    .locator('.sheet-foot button.primary,.po-footer button.primary,form button.primary:not([type="button"])')
    .last()
  await b.click()
}
async function submit(p) {
  const n = await p.locator('dialog[open]').count()
  await clickSubmit(p)
  await p.waitForFunction((before) => document.querySelectorAll('dialog[open]').length < before, n)
}
async function csv(p, name) {
  const [file] = await Promise.all([(p.page?.() || p).waitForEvent('download'), btn(p, name).click()])
  assert(file.suggestedFilename().endsWith('.csv'))
  const content = readFileSync(await file.path(), 'utf8')
  assert(content.includes(',') && content.includes('\n'))
  await file.delete()
}
async function search(p, label, term = '未命中' + suffix) {
  const f = field(main(p), label)
  await f.fill(term)
  await f.clear()
}
async function checkMenu(p, key) {
  await go(p, key)
  const root = main(p)
  const hit = (action) => record(p, action)
  hit('点击导航并验证菜单内容')
  await btn(root, '刷新数据').click()
  await ready(p, key)
  hit('刷新当前模块')
  const failureUrl =
    key === 'billing-finance' && states.get(p).user === 'finance'
      ? '/billing/finance'
      : key === 'profile' && states.get(p).user === 'support'
        ? '/portal/logins'
        : null
  if (failureUrl) {
    const endpoint = site + '/api/v2' + failureUrl
    await p.route(endpoint, (route) => route.fulfill({ status: 503, json: { message: '服务暂不可用' } }), {
      times: 1,
    })
    await btn(root, '刷新数据').click()
    const [response] = await Promise.all([
      p.waitForResponse((r) => r.url() === endpoint && r.ok()),
      btn(root, '重试').click(),
    ])
    assert.equal(response.status(), 200)
    await ready(p, key)
    await btn(root, '重试').waitFor({ state: 'hidden' })
    hit('浏览器模拟一次 503，点击重试后恢复真实接口数据')
  }
  if (key === 'home') {
    const shortcut = root.locator('a.task,a.quick,a[href]').first()
    if (await shortcut.count()) {
      const href = await shortcut.getAttribute('href')
      await shortcut.click()
      await p.waitForURL((u) => u.pathname === new URL(href, site).pathname)
      await go(p, 'home')
      hit('工作台快捷链接跳转与返回')
    }
  } else if (key === 'profile') {
    assert((await root.locator('input[type=password]').count()) >= 3)
    await btn(root, '更新密码').click()
    assert((await root.locator('input:invalid').count()) > 0)
    hit('账号资料、角色权限、登录记录及空密码校验')
  } else if (['members', 'plans', 'tenants'].includes(key)) {
    await field(root, '搜索').fill('没有记录' + suffix)
    await btn(root, '清空').click()
    const sel = field(root, '筛选状态')
    if (await sel.count()) {
      await sel.selectOption({ index: 1 })
      await sel.selectOption({ index: 2 })
      await sel.selectOption({ index: 0 })
    }
    hit('查询、清空和切换状态筛选')
    const create = { members: '添加员工', plans: '新建套餐', tenants: '开通企业' }[key]
    await btn(root, create).click()
    await clickSubmit(p)
    assert((await dialog(p).locator('input:invalid').count()) > 0)
    await close(p)
    hit(create + '空表校验与关闭')
    const options = { members: '权限设置', plans: '编辑套餐', tenants: '管理' }[key]
    await btn(root, options).first().click()
    await dialog(p).waitFor()
    if (key === 'tenants') {
      await btn(dialog(p), '变更套餐').click()
      await field(dialog(p), /目标套餐/).waitFor()
    }
    await close(p)
    hit(options + '查看、取消，不修改现有记录')
    if (key === 'members') {
      await btn(root, '交接管理员').click()
      await close(p)
      hit('打开交接确认并取消')
    }
  } else if (key === 'subscription') {
    assert((await root.locator('.quota').count()) >= 1)
    hit('核查订阅名称与各资源用量')
  } else if (key === 'organization') {
    await search(p, '搜索成员')
    const branch = root.locator('button.po-branch').filter({ hasText: '部门' }).first()
    if (await branch.count()) {
      await branch.click()
      await root.locator('button.po-branch').first().click()
      hit('切换部门成员筛选后返回全部')
    }
    await btn(root, '新建部门或岗位').last().click()
    await field(dialog(p), /类型/).selectOption('JOB')
    await close(p)
    await btn(root, '分配').first().click()
    await close(p)
    await root.locator('.po-branch').first().click()
    hit('成员查询、岗位切换、查看角色分配、返回全部成员')
  } else if (key === 'roles') {
    await search(p, '搜索角色')
    await btn(root, '新建角色').click()
    await dialog(p).locator('.po-link').first().click()
    await dialog(p).locator('.po-link').first().click()
    await clickSubmit(p)
    await close(p)
    const editRole = root.locator('button[aria-label^="编辑"]').first()
    if (await editRole.count()) {
      await editRole.click()
      assert(await field(dialog(p), '角色名称').inputValue())
      await close(p)
      hit('查看角色编辑表单和数据范围，不提交现有授权')
    }
    await btn(root, '复制角色').first().click()
    await close(p)
    hit('角色查询、新建、权限组全选及清空、复制后取消')
  } else if (key === 'staff') {
    await search(p, '搜索平台人员', '支持')
    await btn(root, '编辑').first().click()
    assert((await dialog(p).locator('[autocomplete=off]').first().getAttribute('readonly')) !== null)
    await close(p)
    hit('查询人员、确认既有账号标识只读')
  } else if (key === 'operations') {
    await field(root, '工作台公告').fill('临时草稿，不提交')
    if (await btn(root, '刷新状态').count()) {
      const [r] = await Promise.all([
        p.waitForResponse((r) => r.url().endsWith('/portal/operations')),
        btn(root, '刷新状态').click(),
      ])
      assert(r.ok())
      assert.equal(await field(root, '工作台公告').inputValue(), '临时草稿，不提交')
      hit('刷新监控保留未提交草稿')
    }
    await field(root, /单次支持授权最长时间/).fill('1441')
    await btn(root, '保存设置').click()
    assert((await root.locator('input:invalid').count()) > 0)
    hit('核查后台状态、授权时长上限表单阻止非法提交')
  } else if (key === 'menus') {
    await search(p, '搜索菜单', '角色')
    const list = field(root, '显示状态')
    await list.selectOption('hidden')
    await list.selectOption('visible')
    await root.locator('.po-menu button').first().click()
    await btn(dialog(p), /恢复原名/).click()
    await close(p)
    hit('菜单名查询、显示筛选、恢复原名预览并取消')
    // Submit the current name unchanged for a mandatory entry. Do not change any role or visibility.
    const home = (await json(p, '/auth/me')).menus.home
    const name = home?.name || '工作台'
    assert(!home?.hidden)
    await field(root, '搜索菜单').fill('工作台')
    await root.locator('.po-menu button').first().click()
    assert.equal(await field(dialog(p), '菜单名称').inputValue(), name)
    assert.equal(await field(dialog(p), '隐藏此入口').count(), 0)
    await btn(dialog(p), '恢复原名「工作台」').waitFor()
    const [res] = await Promise.all([
      p.waitForResponse((r) => r.url().endsWith('/api/v2/portal/menus') && r.request().method() === 'POST'),
      p.waitForEvent('load'),
      clickSubmit(p),
    ])
    assert(res.ok())
    await ready(p, key)
    const saved = (await json(p, '/auth/me')).menus.home
    assert.equal(saved.name, name)
    assert(!saved.hidden)
    assert((await p.locator('nav.tree a[href="/platform/home"]').innerText()).includes(name))
    hit('按原值保存工作台入口，重载后核对可见性、菜单名和侧栏')
  } else if (key === 'support') {
    await search(p, '搜索工单')
    for (const status of ['valid', 'closed', '']) await field(root, '工单授权状态').selectOption(status)
    hit('查询支持工单、筛选授权有效与失效状态')
    if (await btn(root, '新建授权').count()) {
      await btn(root, '新建授权').click()
      await field(dialog(p), /只读范围/).selectOption('PRINT')
      await close(p)
      hit('支持范围切换至印刷工单、取消授权')
    }
  } else if (key === 'audit') {
    await search(p, '搜索操作记录', '登录')
    const who = field(root, '按操作人筛选')
    if ((await who.locator('option').count()) > 1) await who.selectOption({ index: 1 })
    await who.selectOption({ index: 0 })
    hit('按操作与人员查询、清除筛选')
  } else if (key === 'billing-shop' || key === 'billing-catalog') {
    await search(p, '搜索商品', '配套包')
    for (const kind of ['FEATURE', 'SEAT', 'QUOTA', 'SUBSCRIPTION', 'PERMANENT', ''])
      await field(root, '商品类型').selectOption(kind)
    hit('五种商品类型逐项筛选、商品搜索')
    if (key === 'billing-shop') {
      await btn(root, /购物车/).click()
      await close(p)
      hit('查看购物车并关闭，保留原有商品')
    } else {
      await btn(root, '编辑').first().click()
      await close(p)
      hit('核对销售组合设置并取消')
    }
  } else if (key.startsWith('billing-')) {
    if (key === 'billing-assets') {
      await btn(root, '额度流水').click()
      await btn(root, '订阅权益').click()
      await btn(root, '额度流水').click()
      hit('订阅权益、额度流水双向切换')
    }
    await search(p, '搜索')
    const state = field(root, '状态筛选')
    const values = await state.locator('option').evaluateAll((nodes) => nodes.map((n) => n.value))
    for (const v of values.slice(1)) await state.selectOption(v)
    await state.selectOption('')
    await btn(root, '刷新').click()
    await p.waitForFunction(() => !document.querySelector('.billing button[aria-label="刷新"]:disabled'))
    hit('文本查询、遍历 ' + (values.length - 1) + ' 个筛选项并刷新')
    if (await btn(root, '导出').isEnabled()) {
      await csv(p, '导出')
      hit('导出并检查 CSV 内容')
    }
    if ((await btn(root, '下一页').count()) && (await btn(root, '下一页').isEnabled())) {
      await tap(root, '下一页')
      await tap(root, '上一页')
      hit('翻至下一页再返回上一页')
    }
    if (key !== 'billing-assets') {
      const detail = root.locator('.bi-orders tbody button').first()
      if (await detail.count()) {
        await detail.click()
        await dialog(p).locator('.bi-price').first().waitFor()
        await btn(dialog(p), '刷新状态').click()
        if (await dialog(p).locator('summary').count()) {
          await dialog(p).locator('summary').click()
          await dialog(p).locator('summary').click()
          hit('展开与收合订单操作记录')
        }
        await close(p)
        hit('打开订单、刷新详情并返回')
      }
    }
    if (key === 'billing-finance') {
      await btn(root, '收款流水').click()
      if (await root.locator('.bi-receipts tbody button').count()) {
        await root.locator('.bi-receipts tbody button').first().click()
        await dialog(p).locator('.bi-price').first().waitFor()
        await close(p)
        hit('从收款流水打开关联订单并返回')
      }
      await csv(p, '导出')
      await btn(root, '订单与售后').click()
      hit('核对收款列表、导出流水并返回订单')
    }
    if (key === 'billing-sales') {
      await btn(root, '代下单').click()
      await btn(root, '返回订单').click()
      hit('代下单选品页与返回订单')
    }
  }
}
async function sweep(user) {
  const p = await login(user)
  const paths = states
    .get(p)
    .links.map((l) => l.split('/').at(-1))
    .filter((k) => scope.has(k))
  for (const key of paths) await attempt(p, key + '菜单操作', () => checkMenu(p, key))
  await attempt(p, '未授权路由和只读接口一致性', async () => {
    const route = user === 'owner' ? '/app/members' : '/platform/staff'
    const endpoint = user === 'owner' ? '/api/members' : '/api/v2/portal/staff'
    await verifyDenied(p, route)
    const response = await p.request.get(site + endpoint)
    assert.equal(response.status(), 403)
    record(
      p,
      '拒绝访问未授权菜单 ' + route + '，对应查询接口返回 403',
      states.get(p).links.find((h) => h.endsWith('/home')),
    )
  })
  await attempt(p, '界面和会话操作', async () => {
    await go(p, 'home', true)
    await p.locator('aside .theme').click()
    await p.locator('aside .theme').click()
    await p.locator('aside input[type=search]').fill('我的账号')
    await p.locator('aside input[type=search]').clear()
    await btn(p, '收起侧栏').click()
    await btn(p, '展开侧栏').click()
    await btn(p, '退出登录').click()
    await p.waitForURL(site + '/login')
    record(p, '搜索侧栏、折叠展开、深浅主题切换、退出登录', states.get(p).last)
  })
  console.log('MENU', user, paths.length)
  await leave(p)
}

async function execute() {
  if (part === 'all' || part === 'menus') {
    const subset = process.env.OPS_ACCOUNTS?.split(',') || accounts
    for (let i = 0; i < subset.length; i += 3) await Promise.all(subset.slice(i, i + 3).map(sweep))
  }
  if (part === 'all' || part === 'work') await workflows()
}

function wsrow(p, needle) {
  return main(p).locator('.tr').filter({ hasText: needle }).first()
}
function entry(p, needle) {
  return main(p).locator('.pi-list').filter({ hasText: needle }).first()
}
const tap = async (p, label) => btn(p, label).first().click()
async function inputs(p, values) {
  for (const [k, v] of Object.entries(values)) await input(dialog(p), k).fill(String(v))
}
async function expectText(p, needle) {
  await p.getByText(needle, { exact: false }).first().waitFor()
}
async function fillLabel(p, label, value) {
  await field(dialog(p), label).fill(value)
}
async function flag(p, label, checked) {
  await field(dialog(p), label).setChecked(checked)
}
async function pick(p, label, value) {
  await field(dialog(p), label).selectOption(value)
}
async function verifyDenied(p, path) {
  await p.goto(site + path)
  await p.locator('nav.tree').waitFor()
  assert.notEqual(url(p), path)
}
async function json(p, path) {
  const res = await p.request.get(site + '/api' + path)
  assert.equal(res.status(), 200)
  return res.json()
}
async function workStep(p, title, fn) {
  if (!(await attempt(p, title, fn))) return false
  record(p, title, states.get(p).last)
  save()
  return true
}
function entities() {
  return {
    company: '实操企业' + suffix,
    user: 'usr' + suffix,
    code: 'T' + suffix,
    plan: '初始方案' + suffix,
    starter: '体验方案' + suffix,
    sub: '运营订阅' + suffix,
    quota: '配套额度' + suffix,
    login: 'emp' + suffix,
    dept: '品控组' + suffix,
    job: '审核员' + suffix,
    role: '质检只读' + suffix,
  }
}
async function companyRun(op, e) {
  await go(op, 'plans')
  async function newPlan(name, employees) {
    await tap(main(op), '新建套餐')
    await inputs(op, { name, qr: 8, admins: 1, employees })
    await submit(op)
    await wsrow(op, name).waitFor()
  }
  await newPlan(e.plan, 1)
  await newPlan(e.starter, 0)
  record(op, '新增两种套餐，分别配置管理员与普通席位')
  await tap(wsrow(op, e.plan), '编辑套餐')
  await inputs(op, { qr: 12 })
  await submit(op)
  await expectText(wsrow(op, e.plan), '12')
  record(op, '编辑套餐并核对新的基础码上限')
  const removed = '可删除' + suffix
  await newPlan(removed, 1)
  await tap(wsrow(op, removed), '删除')
  await submit(op)
  await wsrow(op, removed).waitFor({ state: 'hidden' })
  record(op, '删除未使用套餐并验证列表消失')
  await go(op, 'tenants')
  await tap(main(op), '开通企业')
  await inputs(op, {
    name: e.company,
    code: e.code,
    contact: '实操管理员',
    email: 'admin@example.test',
    username: e.user,
    password: secret,
  })
  await pick(op, /订阅套餐/, { label: e.plan })
  await submit(op)
  await wsrow(op, e.company).waitFor()
  record(op, '手工密码开通测试企业并绑定指定套餐')
  await tap(wsrow(op, e.company), '管理')
  await tap(dialog(op), '编辑企业')
  await inputs(op, { contact: '测试负责人' })
  await flag(op, '启用企业服务', false)
  await submit(op)
  await expectText(wsrow(op, e.company), '停用')
  await tap(wsrow(op, e.company), '管理')
  await expectText(dialog(op), '测试负责人')
  await tap(dialog(op), '编辑企业')
  await flag(op, '启用企业服务', true)
  await submit(op)
  await expectText(wsrow(op, e.company), '启用')
  record(op, '编辑联系人，仅停用并重新启用新建企业')
  await tap(main(op), '开通企业')
  await inputs(op, {
    name: '重复编号' + suffix,
    code: e.code,
    contact: '重复校验',
    email: 'test@example.test',
    username: 'bad' + suffix,
    password: secret,
  })
  await pick(op, /订阅套餐/, { label: e.plan })
  await clickSubmit(op)
  await dialog(op).getByRole('alert').waitFor()
  await close(op)
  record(op, '重复编号拦截并保留原企业')
}
async function switchPlan(op, e, plan) {
  await go(op, 'tenants', true)
  await tap(wsrow(op, e.company), '管理')
  await tap(dialog(op), '变更套餐')
  await pick(op, /目标套餐/, { label: plan })
  await submit(op)
  await expectText(wsrow(op, e.company), plan)
  record(op, plan === e.plan ? '恢复套餐并确认用量保留' : '降级至零员工席位并保留已开通员工')
}
async function inviteFlow(op, e) {
  await go(op, 'tenants', true)
  const account = 'invite' + suffix
  await tap(main(op), '开通企业')
  await inputs(op, {
    name: account,
    code: account,
    contact: '激活测试',
    email: 'test@example.test',
    username: account,
  })
  await pick(op, /订阅套餐/, { label: e.plan })
  await flag(op, /通过一次性链接/, true)
  await clickSubmit(op)
  const link = () => field(op, '一次性链接').inputValue()
  const first = await link()
  await tap(dialog(op), '复制激活链接')
  await tap(dialog(op), '完成')
  await expectText(wsrow(op, account), '待激活')
  await tap(wsrow(op, account), '管理')
  await tap(dialog(op), '重新生成激活链接')
  const second = await link()
  assert(first !== second && second.startsWith(site + '/activate#'))
  await tap(dialog(op), '完成')
  record(op, '开通待激活企业、复制链接并重新生成')
  const visitor = await browser.newPage()
  visitor.setDefaultTimeout(5000)
  async function activate(token) {
    await visitor.goto(token)
    await field(visitor, '新密码').fill(secret)
    await field(visitor, '确认密码').fill(secret)
    await tap(visitor, '激活账号')
  }
  try {
    await activate(first)
    await visitor.getByRole('alert').waitFor()
    await activate(second)
    await expectText(visitor, '管理员账号已激活')
    assert(!visitor.url().includes('#'))
    await visitor.getByRole('link', { name: '前往登录' }).click()
    await visitor.waitForURL(site + '/login')
    record(op, '浏览器确认旧邀请失效、新链接激活及跳转登录')
  } finally {
    await visitor.close()
  }
  const user = await login(account, secret, '临时首位管理员')
  await changeOwnPassword(user, account)
}
async function changeOwnPassword(p, account) {
  await go(p, 'profile')
  const replacement = randomUUID()
  await field(main(p), '当前密码').fill(secret)
  await field(main(p), '新密码').fill(replacement)
  await field(main(p), '确认新密码').fill(randomUUID())
  await tap(main(p), '更新密码')
  await expectText(main(p), '两次输入的新密码不一致')
  record(p, '密码确认不匹配时阻止修改')
  await field(main(p), '确认新密码').fill(replacement)
  await tap(main(p), '更新密码')
  await p.waitForURL(site + '/login')
  const newLogin = await login(account, replacement, states.get(p).user)
  await leave(newLogin)
  record(p, '临时管理员修改本人的密码、原会话退出、新密码登录', states.get(p).last)
  await leave(p)
}
async function employees(adm, op, e) {
  await go(adm, 'members')
  await tap(main(adm), '添加员工')
  await inputs(adm, { name: '测试接任人', username: e.login, password: secret })
  await pick(adm, /员工角色/, 'VIEWER')
  await submit(adm)
  const row = wsrow(adm, e.login)
  await row.waitFor()
  record(adm, '新增本企业只读员工')
  await tap(main(adm), '添加员工')
  await inputs(adm, { name: '超额员工', username: 'over' + suffix, password: secret })
  await clickSubmit(adm)
  await expectText(dialog(adm), '额度不足')
  await close(adm)
  record(adm, '新增超额员工时提示席位不足')
  await tap(row, '权限设置')
  await pick(adm, /员工角色/, 'ADMIN')
  await clickSubmit(adm)
  await expectText(dialog(adm), '额度不足')
  await pick(adm, /员工角色/, 'EDITOR')
  await flag(adm, '启用账号', false)
  await submit(adm)
  await expectText(row, '停用')
  await tap(row, '权限设置')
  await flag(adm, '启用账号', true)
  await submit(adm)
  await expectText(row, '启用')
  record(adm, '管理员超额拦截、切换员工身份、停用与启用临时员工')
  await switchPlan(op, e, e.starter)
  await go(adm, 'subscription', true)
  await expectText(main(adm), e.starter)
  assert((await json(adm, '/subscription')).quotas.find((q) => q.resource === 'EMPLOYEE_SEAT').over === 1)
  record(adm, '降级显示当前订阅，核实超额员工 1 席')
  await switchPlan(op, e, e.plan)
  await go(adm, 'subscription', true)
  assert((await json(adm, '/subscription')).quotas.find((q) => q.resource === 'EMPLOYEE_SEAT').over === 0)
  record(adm, '恢复套餐后核实员工超额解除')
  await go(op, 'plans')
  await tap(wsrow(op, e.starter), '停售')
  await submit(op)
  await expectText(wsrow(op, e.starter), '停售')
  record(op, '已使用方案停售，保留历史记录')
}
async function organization(adm, e) {
  await go(adm, 'organization')
  for (const [kind, name] of [
    ['DEPT', e.dept],
    ['JOB', e.job],
  ]) {
    await btn(main(adm), '新建部门或岗位').last().click()
    await pick(adm, /类型/, kind)
    await fillLabel(adm, '名称', name)
    if (kind === 'JOB') await pick(adm, /上级部门/, { label: e.dept })
    await submit(adm)
    await expectText(main(adm), name)
    record(adm, kind === 'JOB' ? '新增部门下属岗位' : '新增独立部门')
  }
  await go(adm, 'roles')
  await tap(main(adm), '新建角色')
  await fillLabel(adm, '角色名称', e.role)
  await clickSubmit(adm)
  await expectText(dialog(adm), '请至少选择一项操作权限')
  await pick(adm, /适用部门/, { label: e.dept })
  await flag(adm, '查看产品与码', true)
  await submit(adm)
  await expectText(main(adm), e.role)
  record(adm, '空权限校验后新建部门专属只读角色')
  await tap(main(adm), '编辑' + e.role)
  await flag(adm, '查看批次与工单', true)
  await submit(adm)
  await expectText(main(adm), '查看批次与工单')
  record(adm, '编辑角色增加只读操作并验证')
  await tap(main(adm), '复制角色')
  await fillLabel(adm, '角色名称', e.role + '副本')
  await submit(adm)
  await expectText(main(adm), e.role + '副本')
  record(adm, '复制角色并保存副本')
  await go(adm, 'organization')
  await tap(entry(adm, e.login), '分配')
  const check = dialog(adm).locator('label').filter({ hasText: e.role }).first().locator('input')
  assert(await check.isDisabled())
  await pick(adm, /所在部门/, { label: e.dept })
  await pick(adm, /^岗位/, { label: e.job })
  await check.check()
  await submit(adm)
  await expectText(entry(adm, e.login), e.role)
  await tap(main(adm), new RegExp(e.job))
  await entry(adm, e.login).waitFor()
  await tap(main(adm), new RegExp(e.dept))
  await entry(adm, e.login).waitFor()
  record(adm, '岗位与部门筛选、校验跨部门禁选、分配业务角色')
  const employee = await login(e.login, secret, '临时员工')
  await go(employee, 'profile')
  await expectText(main(employee), '查看批次与工单')
  await verifyDenied(employee, '/app/members')
  record(employee, '验证角色权限生效、拒绝员工进入管理员页', '/app/profile')
  await leave(employee)
}
async function transfer(adm, e) {
  await go(adm, 'members', true)
  await tap(main(adm), '交接管理员')
  const successor = field(dialog(adm), /接任员工/)
  await successor.selectOption({ index: 1 })
  const adminPass = field(dialog(adm), '当前管理员密码')
  await adminPass.fill(randomUUID())
  await flag(adm, /我确认将管理权限交给/, true)
  await tap(dialog(adm), '确认交接')
  await expectText(dialog(adm), '密码不正确')
  await adminPass.fill(secret)
  await tap(dialog(adm), '确认交接')
  await adm.waitForURL(site + '/app/home')
  assert.equal((await json(adm, '/auth/me')).role, 'VIEWER')
  record(adm, '错误密码拒绝交接，满席位交接成功后本人降为只读', '/app/members')
  const employee = await login(e.login, secret, '临时员工')
  await go(employee, 'members')
  await entryOrRow(employee, e.login)
  assert.equal((await json(employee, '/auth/me')).role, 'ADMIN')
  record(employee, '接任后核对管理员身份及员工管理访问')
  await go(employee, 'audit')
  await expectText(main(employee), 'ADMIN_TRANSFER')
  record(employee, '检查交接审计记录')
  await leave(employee)
}
async function entryOrRow(p, name) {
  await wsrow(p, name).waitFor()
}
async function staff(owner) {
  await go(owner, 'staff')
  const id = 'tmp' + suffix
  await tap(main(owner), '新增人员')
  await fillLabel(owner, '姓名', id)
  await fillLabel(owner, '登录账号', id)
  await fillLabel(owner, '初始密码', randomUUID())
  await pick(owner, /平台岗位/, 'SUPPORT')
  await flag(owner, '启用账号', false)
  await submit(owner)
  await expectText(entry(owner, id), '停用')
  record(owner, '新增随机口令、默认停用的临时平台人员')
  await tap(entry(owner, id), '编辑')
  await fillLabel(owner, '姓名', '临时人员' + suffix)
  await pick(owner, /平台岗位/, 'SALES')
  await submit(owner)
  await expectText(entry(owner, id), '临时人员' + suffix)
  record(owner, '调整临时人员姓名与岗位，保持停用')
  await go(owner, 'audit')
  await field(main(owner), '搜索操作记录').fill('平台人员')
  await expectText(main(owner), '调整平台人员')
  record(owner, '搜索核对人员变更审计')
}
async function workflows() {
  const e = entities()
  const op = await login('platform'),
    owner = await login('owner')
  const sandbox = await json(owner, '/v2/billing/finance')
  assert(sandbox.sandbox === true)
  const phase = process.env.OPS_TEST || 'all'
  const want = (key) => phase === 'all' || phase.split(',').includes(key)
  if (want('staff')) await workStep(owner, '平台人员与操作审计', () => staff(owner))
  if (!(await workStep(op, '企业及套餐新增修改和异常校验', () => companyRun(op, e)))) return
  if (want('invite')) await workStep(op, '邀请与本人密码更新', () => inviteFlow(op, e))
  const adm = await login(e.user, secret, '临时企业管理员')
  if (want('members')) {
    if (await workStep(adm, '席位与员工状态变更', () => employees(adm, op, e)))
      await workStep(adm, '组织岗位及自定义权限', () => organization(adm, e))
  }
  if (want('support')) await supportFlow(adm, e)
  if (want('billing')) await billingFlow(adm, op, e)
  if (want('members')) await workStep(adm, '企业管理员交接', () => transfer(adm, e))
}

async function supportFlow(adm, e) {
  const support = await login('support')
  const specialist = (await json(support, '/auth/me')).id
  const currentTickets = []
  await workStep(support, '限时查看与配置变更操作', async () => {
    try {
      for (const mode of ['accept', 'reject', 'read']) {
        const subject = '临时授权 ' + suffix + ' ' + mode
        await go(adm, 'support', true)
        await tap(main(adm), '新建授权')
        await fillLabel(adm, '工单主题', subject)
        await pick(adm, /指定支持人员/, String(specialist))
        await pick(adm, /只读范围/, mode === 'read' ? 'PRINT' : 'CONFIG')
        await fillLabel(adm, /授权时长/, '1')
        await submit(adm)
        currentTickets.push(subject)
        await entry(adm, subject).waitFor()
        record(adm, '授权支持专员仅查看临时企业' + (mode === 'read' ? '印刷工单' : '热线配置'))
        await go(support, 'support', true)
        await field(main(support), '搜索工单').fill(subject)
        await tap(entry(support, subject), '查看资料')
        if (mode === 'read') {
          await expectText(dialog(support), '授权范围内暂无记录')
          assert.equal(await btn(dialog(support), '申请配置变更').count(), 0)
          await close(support)
          record(support, '查看临时企业印刷空清单，确认无配置变更入口')
        } else {
          const value = '热线' + mode + suffix
          await expectText(dialog(support), '公开服务热线')
          await tap(dialog(support), '申请配置变更')
          await fillLabel(support, '申请的新号码', value)
          await submit(support)
          await expectText(entry(support, value), '待企业审批')
          record(support, '提交独立配置变更，等待企业处理')
          await go(adm, 'support', true)
          await tap(entry(adm, value), mode === 'accept' ? '批准' : '拒绝')
          await submit(adm)
          await expectText(entry(adm, value), mode === 'accept' ? '待支持人员执行' : '已拒绝')
          record(adm, mode === 'accept' ? '审核并批准单次热线修改' : '拒绝第二次变更并核实状态')
          await go(support, 'support', true)
          if (mode === 'accept') {
            await tap(entry(support, value), '执行变更')
            await submit(support)
            await expectText(entry(support, value), '已执行')
            record(support, '批准后执行配置变更并核实状态')
          } else {
            await expectText(entry(support, value), '已拒绝')
            assert.equal(await btn(entry(support, value), '执行变更').count(), 0)
          }
          await tap(entry(support, subject), '查看资料')
          await expectText(dialog(support), '热线accept' + suffix)
          record(support, mode === 'accept' ? '重新读取并核对配置已更新' : '拒绝后配置保持原值且无执行按钮')
          await close(support)
        }
        await tap(entry(adm, subject), '撤销')
        await submit(adm)
        await expectText(entry(adm, subject), '已撤销')
        currentTickets.pop()
        record(adm, '提前撤销限时支持授权')
        await go(support, 'support', true)
        await expectText(entry(support, subject), '已撤销')
        assert.equal(await btn(entry(support, subject), '查看资料').count(), 0)
        record(support, '撤销后资料不可见且去除查看入口')
      }
    } finally {
      for (const title of currentTickets) {
        await go(adm, 'support', true)
        const revoke = btn(entry(adm, title), '撤销')
        if (await revoke.isVisible()) {
          await revoke.click()
          await submit(adm)
        }
      }
    }
  })
  await leave(support)
}

function card(p, name) {
  return main(p).locator('.bi-card').filter({ hasText: name }).first()
}
async function waitOrder(p) {
  const root = p.getByRole('dialog', { name: '订单详情' })
  await root.locator('.bi-price').first().waitFor()
  await root.locator('button[disabled]').first().waitFor({ state: 'hidden' })
  return root
}
async function orderId(p) {
  const root = await waitOrder(p)
  const summary = await root.locator('.bi-muted').first().innerText()
  return summary.split(' · ')[0]
}
async function openOrder(p, key, query) {
  await go(p, key, true)
  await field(main(p), '搜索').fill(query)
  const row = main(p).locator('.bi-orders tbody tr').filter({ hasText: query }).first()
  await row.getByRole('button').click()
  await waitOrder(p)
}
async function chargeStep(p, button, fill, expected = '') {
  await tap(dialog(p), button)
  await p.locator('dialog[open]').nth(1).waitFor()
  if (fill) await fill(dialog(p))
  if (expected) {
    await clickSubmit(p)
    await expectText(dialog(p).locator('[role=alert]'), expected)
    await tap(dialog(p), '返回')
  } else {
    await submit(p)
    await waitOrder(p)
    await dialog(p).locator('[role=status]').waitFor()
  }
}
function attachment(tag, ok = true) {
  return {
    name: 'test-' + tag + '.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(ok ? '%PDF-1.4\n% local disposable ' + tag + '\n%%EOF' : 'invalid'),
  }
}
async function downloadEvidence(p, name) {
  const link = dialog(p).getByRole('link', { name }).first()
  const [d] = await Promise.all([p.waitForEvent('download'), link.click()])
  assert(readFileSync(await d.path(), 'utf8').startsWith('%PDF-'))
  await d.delete()
}
async function products(op, e) {
  await go(op, 'billing-catalog', true)
  for (const [kind, name] of [
    ['QUOTA', e.quota],
    ['SUBSCRIPTION', e.sub],
    ['FEATURE', '功能' + suffix],
    ['SEAT', '席位' + suffix],
    ['PERMANENT', '永久' + suffix],
  ]) {
    await tap(main(op), '新建商品')
    await pick(op, /商品类型/, kind)
    await fillLabel(op, '商品名称', name)
    await fillLabel(op, '商品说明', '独立测试销售组合')
    await fillLabel(op, '价格（元）', '32.00')
    if (kind === 'QUOTA') {
      await clickSubmit(op)
      await expectText(dialog(op), '请检查商品类型')
      await fillLabel(op, '单品件数', '20')
      await fillLabel(op, '物流码数', '4')
    } else if (kind === 'SEAT') {
      await fillLabel(op, '员工席位', '2')
      await fillLabel(op, /有效月数/, '3')
    } else {
      await flag(op, '渠道追溯', true)
      if (kind === 'SUBSCRIPTION') {
        await fillLabel(op, /有效月数/, '1')
        await fillLabel(op, '单品件数', '3')
        await flag(op, /制码时需持有/, true)
      }
    }
    if (!['SUBSCRIPTION', 'QUOTA'].includes(kind)) await flag(op, '上架销售', false)
    await submit(op)
    await card(op, name).waitFor()
    record(op, '核验创建商品及上架状态 ' + kind)
  }
  await tap(card(op, e.quota), '编辑')
  await fillLabel(op, '价格（元）', '45.00')
  await submit(op)
  await expectText(card(op, e.quota), '45.00')
  record(op, '调整额度包单价并核对新价格')
}
async function archiveOffers(op, e) {
  await go(op, 'billing-catalog', true)
  for (const name of [e.quota, e.sub]) {
    const c = card(op, name)
    if (!(await c.count())) continue
    await tap(c, '编辑')
    await flag(op, '上架销售', false)
    await submit(op)
    await expectText(c, '已下架')
  }
  record(op, '下架本次创建的销售商品')
}
async function contract(sales, e) {
  await go(sales, 'billing-sales', true)
  await tap(main(sales), '代下单')
  await tap(card(sales, e.quota), '选择')
  await tap(main(sales), /合同清单/)
  const company = field(dialog(sales), /签约企业/)
  const value = await company.locator('option').filter({ hasText: e.company }).getAttribute('value')
  await company.selectOption(value)
  await fillLabel(sales, '合同编号', e.contract)
  await fillLabel(sales, '协议单价（元）', '42.10')
  await tap(dialog(sales), '生成合同订单')
  const order = await waitOrder(sales)
  await expectText(order, e.contract)
  await expectText(order, '42.10')
  const number = await orderId(sales)
  record(sales, '代指定测试企业下单，核对协议价、合同号和订单号')
  await close(sales)
  return number
}
async function bankFlow(adm, sales, finance, e) {
  e.contract = 'OP-' + suffix
  const no = await contract(sales, e)
  const proof = (box) =>
    Promise.all([
      box.locator('textarea').fill('测试合同汇款 ' + suffix),
      box.locator('input[type=file]').setInputFiles(attachment('bank')),
    ])
  const memo = (box) => box.locator('textarea').fill('临时验收 ' + suffix)
  await openOrder(adm, 'billing-orders', no)
  await chargeStep(
    adm,
    '上传汇款凭证',
    async (box) => {
      await box.locator('textarea').fill('非 PDF 测试')
      await box.locator('input[type=file]').setInputFiles(attachment('bad', false))
    },
    '只接受',
  )
  record(adm, '拒绝扩展名为 PDF 但内容无效的凭证')
  await chargeStep(adm, '上传汇款凭证', proof)
  await expectText(dialog(adm), '待审核')
  record(adm, '核对代办合同并提交汇款凭证')
  await openOrder(finance, 'billing-finance', no)
  await downloadEvidence(finance, /汇款凭证/)
  await chargeStep(finance, '退回凭证', memo)
  await expectText(dialog(finance), '待付款')
  record(finance, '下载并核验凭证附件、退回补充资料')
  await openOrder(adm, 'billing-orders', no)
  await chargeStep(adm, '上传汇款凭证', proof)
  record(adm, '凭证退回后重新提交')
  await openOrder(finance, 'billing-finance', no)
  const trade = 'WIRE-' + suffix
  await chargeStep(finance, '登记银行到账', async (box) => {
    assert.equal(await field(box, '实收金额（元）').inputValue(), '42.10')
    await field(box, '银行流水号').fill(trade)
    await field(box, '备注').fill('仅限演示')
  })
  await expectText(dialog(finance), '到账已确认')
  record(finance, '审核通过、按协议价登记银行实收及流水号')
  await chargeStep(finance, '登记银行到账', async (box) => {
    await field(box, '实收金额（元）').fill('1.00')
    await field(box, '银行流水号').fill('EXTRA-' + suffix)
  })
  await expectText(dialog(finance), '异常收款')
  await chargeStep(finance, '退回异常款项', memo)
  await chargeStep(finance, '登记退款', (box) => field(box, '银行退款流水号').fill('BACK-' + suffix))
  await expectText(dialog(finance), '退款完成')
  record(finance, '额外到账分流至异常收款、退回并登记独立退款流水')
  await close(finance)
  await tap(main(finance), '核对账单')
  await field(dialog(finance), '对账明细').fill('ERROR')
  await clickSubmit(finance)
  await expectText(dialog(finance), '请检查第')
  const line = 'BANK,' + trade + ',42.10'
  await field(dialog(finance), '导入对账文件').setInputFiles({
    name: 'test.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(line + '\n' + line + '\nBANK,MISSING-' + suffix + ',2.00'),
  })
  await clickSubmit(finance)
  for (const value of ['相符', '重复行', '系统无此收款']) await expectText(dialog(finance), value)
  await csv(dialog(finance), '导出结果')
  await close(finance)
  record(finance, '错误账单提示、导入 CSV、识别相符/重复/缺失并导出结果')
  await openOrder(adm, 'billing-orders', no)
  await chargeStep(adm, '申请发票', async (box) => {
    await field(box, '纳税人识别号').fill('INV' + suffix.toUpperCase())
    await field(box, '接收邮箱').fill('user@example.test')
  })
  await expectText(dialog(adm), '发票 · 申请开票')
  record(adm, '提交企业抬头、税号和邮箱申请发票')
  await openOrder(finance, 'billing-finance', no)
  await chargeStep(finance, '上传发票', async (box) => {
    await field(box, '发票号码').fill('OPS-' + suffix)
    await box.locator('input[type=file]').setInputFiles(attachment('invoice'))
  })
  await expectText(dialog(finance), '已开票')
  record(finance, '登记发票号码并上传电子票据')
  await openOrder(adm, 'billing-orders', no)
  await downloadEvidence(adm, /发票存档/)
  await chargeStep(adm, '申请退款', memo)
  record(adm, '下载核验电子发票、提交整单退款申请')
  await openOrder(finance, 'billing-finance', no)
  await chargeStep(finance, '驳回', memo)
  await expectText(dialog(finance), '退款驳回')
  record(finance, '驳回退款并检查处理记录')
  await openOrder(adm, 'billing-orders', no)
  await chargeStep(adm, '申请退款', memo)
  record(adm, '驳回后重新申请')
  await openOrder(finance, 'billing-finance', no)
  await chargeStep(finance, '同意退款', memo, '冲红')
  record(finance, '已开票未冲红时阻止同意退款')
  await chargeStep(finance, '登记冲红', memo)
  await chargeStep(finance, '同意退款', memo)
  await chargeStep(finance, '登记退款', (box) => field(box, '银行退款流水号').fill('REF-' + suffix))
  await expectText(dialog(finance), '已退款')
  record(finance, '登记冲红、批准并登记银行退款，订单回到已退款')
  assert.equal((await json(adm, '/v2/billing/assets')).balances.UNIT.available, 0)
  record(adm, '接口核对整单退回后单品余额恢复为零', '/app/billing-assets')
  e.contract = 'CANCEL-' + suffix
  await contract(sales, e)
  await openOrder(sales, 'billing-sales', e.contract)
  await chargeStep(sales, '取消订单')
  await expectText(dialog(sales), '已取消')
  record(sales, '取消尚未支付的测试合同')
}
async function shopFlow(adm, finance, e) {
  await go(adm, 'billing-shop', true)
  await tap(card(adm, e.quota), '加入')
  await tap(card(adm, e.quota), '已选')
  await tap(dialog(adm), '增加')
  await tap(dialog(adm), '减少')
  await tap(dialog(adm), '移除')
  await expectText(dialog(adm), '尚未选择商品')
  await close(adm)
  record(adm, '购物车数量加减、移除及空清单')
  await tap(card(adm, e.sub), '加入')
  await tap(main(adm), /核对清单/)
  await pick(adm, /支付方式/, 'WECHAT')
  await tap(dialog(adm), '提交订单')
  await waitOrder(adm)
  await chargeStep(adm, '模拟微信支付付款')
  await expectText(dialog(adm), '模拟付款已完成')
  await close(adm)
  record(adm, '周期商品下单，沙箱微信回执入账')
  await go(adm, 'billing-assets', true)
  await expectText(main(adm), e.sub)
  await tap(main(adm), '续费')
  await pick(adm, /支付方式/, 'ALIPAY')
  await tap(dialog(adm), '提交订单')
  const id = await orderId(adm)
  await chargeStep(adm, '模拟支付宝付款')
  await close(adm)
  await main(adm).locator('.bi-tag').filter({ hasText: '未生效' }).first().waitFor()
  record(adm, '企业从权益页续费，支付宝沙箱回执形成未生效订阅')
  await openOrder(adm, 'billing-orders', id)
  const memo = (box) => box.locator('textarea').fill('续订退款测试')
  await chargeStep(adm, '申请退款', memo)
  await openOrder(finance, 'billing-finance', id)
  assert.equal((await json(finance, '/v2/billing/finance')).sandbox, true)
  await chargeStep(finance, '同意退款', memo)
  await chargeStep(finance, '模拟退款')
  await expectText(dialog(finance), '已退款')
  record(finance, '模拟线上原路退款，核对退款单状态')
  await go(adm, 'billing-shop', true)
  await tap(card(adm, e.quota), '加入')
  await tap(main(adm), /购物车/)
  await pick(adm, /支付方式/, 'BANK')
  await tap(dialog(adm), '提交订单')
  await waitOrder(adm)
  await chargeStep(adm, '取消订单')
  await expectText(dialog(adm), '已取消')
  record(adm, '企业自主取消未付款的对公订单')
}
async function billingFlow(adm, op, e) {
  const sales = await login('sales'),
    finance = await login('finance')
  try {
    if (!(await workStep(op, '五种销售商品维护', () => products(op, e)))) return
    if (process.env.OPS_BILL !== 'shop')
      await workStep(sales, '合同与财务处理', () => bankFlow(adm, sales, finance, e))
    if (process.env.OPS_BILL !== 'bank')
      await workStep(adm, '企业商城与续费', () => shopFlow(adm, finance, e))
  } finally {
    await archiveOffers(op, e)
    await leave(sales)
    await leave(finance)
  }
}

try {
  await execute()
} catch (e) {
  failures++
  console.error('STOP', step, safeFailure(e))
} finally {
  save()
  console.log('ACTIONS', results.filter((r) => r.result === 'PASS').length, 'FAILED', failures)
  await browser.close()
  if (failures) process.exitCode = 1
}
