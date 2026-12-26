import { ref } from 'vue'
// MySQL DATETIME is returned in UTC without an offset. Reports use the Beijing business day.
export function beijing(value?: string | null) {
  if (!value) return '—'
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return value
  const stamp = value.replace(' ', 'T')
  const utc = Date.parse(/(Z|[+-]\d\d:\d\d)$/i.test(stamp) ? stamp : stamp + 'Z')
  return Number.isFinite(utc) ? new Date(utc + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : '—'
}
export type Role = 'PLATFORM' | 'ADMIN' | 'EDITOR' | 'VIEWER'
export function can(permission: string) {
  return !!me.value?.permissions?.includes(permission)
}
export interface User {
  id: number
  tenantId: number
  permissions: string[]
  kind: string
  department: string
  job: string
  duty: string
  owner: boolean
  demoSession?: boolean
  menus: Record<string, { name: string; hidden: boolean }>
  name: string
  username: string
  tenant: string
  role: Role
}
export type Row = Record<string, any>
export interface Quota {
  resource: string
  used: number
  cap: number
  remaining: number
  over: number
}
export interface Subscription {
  planId: number
  planName: string
  startedAt: string
  quotas: Quota[]
}
export const roles: Record<string, string> = {
  PLATFORM: '平台运营员',
  ADMIN: '企业管理员',
  EDITOR: '业务员工',
  VIEWER: '只读员工',
}
export const labels: Record<string, string> = {
  QR_CODE: '二维码',
  ADMIN_SEAT: '企业管理员',
  EMPLOYEE_SEAT: '普通员工',
}
export const me = ref<User>()
export const alertText = ref('')
let timer: number
export function notify(text: string) {
  alertText.value = text
  clearTimeout(timer)
  timer = window.setTimeout(() => (alertText.value = ''), 3200)
}
export async function api<T = Row>(path: string, method = 'GET', body?: Row | URLSearchParams): Promise<T> {
  const headers: Record<string, string> = {}
  if (method !== 'GET') {
    const csrf = await fetch('/api/auth/csrf')
    if (!csrf.ok) throw Error('暂时无法连接，请稍后重试')
    headers['X-CSRF-TOKEN'] = (await csrf.json()).token
    if (body && !(body instanceof URLSearchParams)) headers['Content-Type'] = 'application/json'
  }
  const response = await fetch('/api' + path, {
    method,
    headers,
    body: body instanceof URLSearchParams ? body : JSON.stringify(body),
  })
  if (response.status === 429) {
    throw Error(path.startsWith('/auth/') ? '登录请求较多，请稍等片刻再试。' : '操作过于频繁，请稍后再试。')
  }
  const raw = await response.text()
  let data
  try {
    data = raw ? JSON.parse(raw) : null
  } catch {
    throw Error('服务连接异常，请稍后重试')
  }
  if (!response.ok) {
    if (response.status === 401 && path != '/auth/login' && me.value) {
      me.value = undefined
      window.location.replace('/login')
    }
    throw Object.assign(
      Error(data?.message || (response.status === 400 ? '输入格式不正确' : '操作失败，请重试')),
      { field: data?.field },
    )
  }
  if (method !== 'GET' && me.value && path.startsWith('/v2/billing/')) {
    const before = me.value
    const current = await api<User>('/auth/me').catch(() => undefined)
    if (current && current.id === before.id && current.tenantId === before.tenantId)
      Object.assign(before, current)
  }
  return data
}
