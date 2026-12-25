// Run against a disposable local Compose instance with demo.enabled=true.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const port = Number(process.env.TEST_PORT || '18081')
assert.ok(Number.isInteger(port) && port > 0 && port < 65536)
const endpoint = 'http://127.0.0.1:' + port + '/api'
const suffix = randomUUID().slice(0, 8)
const staffPassword = randomUUID()
const prefix = '/v2/portal'
async function login(username, password = process.env.DEMO_PASSWORD || 'iCode2026!') {
  let cookie = '',
    csrf = ''
  async function request(route, body, status = 200, method = body ? 'POST' : 'GET') {
    const url = /^\/(members|auth|v2)/.test(route) ? route : prefix + route
    const headers = { cookie, 'X-CSRF-TOKEN': csrf }
    const form = body instanceof URLSearchParams
    if (body && !form) headers['Content-Type'] = 'application/json'
    const r = await fetch(endpoint + url, {
      headers,
      method,
      body: form ? body : body && JSON.stringify(body),
      redirect: 'manual',
    })
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
    const raw = await r.text()
    assert.equal(r.status, status, username + ' ' + method + ' ' + route + ' ' + raw.slice(0, 120))
    return raw ? JSON.parse(raw) : null
  }
  csrf = (await request('/auth/csrf')).token
  await request('/auth/login', new URLSearchParams({ username, password }), 204)
  csrf = (await request('/auth/csrf')).token
  const profile = await request('/auth/me')
  return Object.assign(request, { profile })
}
const [owner, op, adm, another, d, support] = await Promise.all(
  ['owner', 'platform', 'admin', 'admin_b', 'dealer', 'support'].map((u) => login(u)),
)
const home = await owner('/home')
assert.ok(home.stats.some((x) => x.page === 'tenants'))
assert.ok((await owner('/staff')).some((x) => x.owner))
await op('/staff', null, 403)
await owner('/org', null, 403)
await adm('/staff', null, 403)
assert.ok(!(await support('/home')).stats.some((x) => x.page === 'tenants'))
await owner('/menus', { code: 'menus', name: '菜单管理', hidden: true }, 409)
console.log('PASS 1  工作台、平台人员、企业组织与保留菜单边界')

const staff = {
  username: 'staff_' + suffix,
  password: staffPassword,
  duty: 'FINANCE',
  active: true,
  name: '财务 ' + suffix,
}
await owner('/staff', staff)
staff.id = (await owner('/staff')).find((s) => s.username === staff.username).id
const finance = await login(staff.username, staffPassword)
assert.ok(finance.profile.permissions.includes('platform.finance'))
await finance('/staff', null, 403)
await owner('/staff', { ...staff, active: false, password: '' })
await finance('/auth/me', null, 401)
console.log('PASS 2  新增财务岗位、限制系统管理、停用后会话失效')

const department = '区域仓储 ' + suffix,
  job = '分拣 ' + suffix
await d('/units', { kind: 'DEPT', name: department })
const dept = (await d('/org')).units.find((u) => u.name === department)
await d('/units', { kind: 'JOB', name: job, parent: dept.id })
const org = await d('/org')
assert.ok(org.units.some((x) => x.parent === dept.id && x.name === job))
const role = {
  name: '甲厂收货 ' + suffix,
  actions: ['flow.read', 'flow.write'],
  maker: adm.profile.tenantId,
  warehouse: org.warehouses[0].id,
  shop: 0,
  department,
}
const first = await d('/roles', role)
const second = await d('/roles', {
  ...role,
  name: '乙厂查看 ' + suffix,
  actions: ['flow.read'],
  maker: another.profile.tenantId,
})
await d('/roles', { ...role, name: '非法授权 ' + suffix, actions: ['org.manage'] }, 403)
const account = {
  name: '仓管 ' + suffix,
  username: 'ware_' + suffix,
  password: staffPassword,
  role: 'VIEWER',
}
const { id } = await d('/members', account)
try {
  await d('/assign', { member: id, department, job, roles: [first.id, second.id] })
  const employee = await login(account.username, staffPassword)
  assert.ok(employee.profile.permissions.includes('flow.write'))
  await employee('/org', null, 403)
  await employee('/v2/flow/recalls', null, 200)
  await employee('/v2/flow/sites', { name: '限制', region: '南京', shop: false }, 403)
  const info = (await d('/org')).members.find((x) => x.id === id)
  assert.deepEqual(
    String(info.memberships)
      .split(',')
      .map(Number)
      .sort((a, b) => a - b),
    [first.id, second.id],
  )
  await d('/assign', { member: id, department, job, roles: [second.id] })
  assert.ok(!(await employee('/auth/me')).permissions.includes('flow.write'))
  await employee('/v2/flow/sale', { codes: 'N/A', note: 'test' }, 403)
} finally {
  await d('/members/' + id, { role: 'VIEWER', active: false }, 200, 'PATCH')
}
console.log('PASS 3  部门岗位、多角色分配、角色权限撤销即生效')

const ticket = await adm('/support', {
  staff: support.profile.id,
  subject: '只读测试 ' + suffix,
  scope: 'PRODUCTS',
  minutes: 5,
})
const url = '/support/' + ticket.id
const view = await support(url)
assert.ok(view.some((x) => x['编号'] === 'SY-001'))
assert.ok(view.every((x) => !('tenant_id' in x)))
await owner(url, null, 404)
await another(url + '/revoke', {}, 404)
await support(url + '/request', { value: '变更测试' }, 403)
await adm(url + '/revoke', {})
await support(url, null, 404)
console.log('PASS 4  按指定人员限时查阅、只读范围、提前撤销')

const cfg = await adm('/support', {
  staff: support.profile.id,
  subject: '配置审批 ' + suffix,
  scope: 'CONFIG',
  minutes: 5,
})
const cfgUrl = '/support/' + cfg.id
const value = '测试号码 ' + suffix
await support(cfgUrl + '/request', { value })
const change = (await adm('/support')).changes.find((x) => x.ticket_id === cfg.id)
assert.equal(change.state, 'PENDING')
const approval = '/changes/' + change.id
await support(approval + '/execute', {}, 409)
await another(approval + '/accept', {}, 404)
await adm(approval + '/accept', {})
await support(approval + '/execute', {})
assert.equal((await support(cfgUrl))[0]['公开服务热线'], value)
await support(approval + '/execute', {}, 409)
await adm(cfgUrl + '/revoke', {})
assert.ok((await adm('/audit')).some((r) => r.actor === 'support' && r.subject.includes('#' + change.id)))
console.log('PASS 5  配置变更单独审批、执行幂等、企业审计记录')

const settings = await owner('/operations')
assert.ok(settings.installed >= 10)
await op('/operations', null, 403)
assert.ok((await support('/logins')).length)
try {
  await owner('/operations', { notice: suffix, minutes: 2 }, 200, 'PUT')
  assert.equal((await adm('/home')).notice, suffix)
  await adm(
    '/support',
    { staff: support.profile.id, subject: '超出支持时限', scope: 'PRODUCTS', minutes: 3 },
    409,
  )
} finally {
  await owner('/operations', { notice: settings.notice, minutes: settings.minutes }, 200, 'PUT')
}
console.log('PASS 6  运行监控、支持时限、工作台通知与登录记录')
