import { api, type Row } from './api'
export const kinds: Record<string, string> = {
  PERMANENT: '永久套餐',
  SUBSCRIPTION: '周期订阅',
  FEATURE: '功能包',
  SEAT: '席位包',
  QUOTA: '制码额度包',
}
export const modules: Record<string, string> = {
  TRACE: '渠道追溯',
  MARKETING: '扫码营销',
  REPORTS: '报表大屏',
}
export const channels: Record<string, string> = { WECHAT: '微信支付', ALIPAY: '支付宝', BANK: '对公转账' }
export const state: Record<string, string> = {
  PENDING: '待付款',
  REVIEW: '待审核',
  PAID: '已付款',
  REFUNDING: '退款中',
  REFUNDED: '已退款',
  CANCELLED: '已取消',
  REQUESTED: '申请开票',
  ISSUED: '已开票',
  VOID: '已失效',
  EXPIRED: '已到期',
  FUTURE: '未生效',
  ACTIVE: '生效中',
  PROCESSING: '待退款',
  DONE: '退款完成',
  DENIED: '退款驳回',
  APPLIED: '已入账',
  EXCESS: '异常收款',
  RETURNING: '待退回',
  UNIT: '单品',
  LOGISTICS: '物流码',
  CREDIT: '入账',
  REVERSE: '撤回',
  HOLD: '预占',
  SETTLE: '结算',
  DIRECT: '扣减',
}
export const payRoot = '/v2/billing'
export const get = <T = Row>(path: string) => api<T>(payRoot + path)
export const post = <T = Row>(path: string, data?: Row) => api<T>(payRoot + path, 'POST', data)
const cny = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
export const money = (n: number) => cny.format(n / 100)
export const count = (n: number) => n.toLocaleString('zh-CN')
export function cents(text: string | number) {
  if (!/^\d+(\.\d{1,2})?$/.test(String(text)) || Number(text) <= 0)
    throw Error('请输入大于零且最多含两位小数的金额')
  return Math.round(Number(text) * 100)
}
export const period = (o: Row) => (o.months ? o.months + ' 个月' : '永久')
export function benefits(o: Row) {
  const items: string[] = (o.features || '')
    .split(',')
    .filter(Boolean)
    .map((k: string) => modules[k] || k)
  if (o.admins) items.push('管理员 ' + o.admins + ' 席')
  if (o.employees) items.push('员工 ' + o.employees + ' 席')
  if (o.units) items.push('单品 ' + count(o.units) + ' 件')
  if (o.logistics) items.push('物流码 ' + count(o.logistics) + ' 个')
  if (o.requiresService) items.push('制码需有效套餐')
  return items.join(' · ')
}
export const timestamp = (value?: string) =>
  value
    ? new Date(/(Z|[+-]\d\d:\d\d)$/.test(value) ? value : value + 'Z').toLocaleString('zh-CN', {
        hour12: false,
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—'

export async function fileUpload(path: string, field: string, value: string, file?: File) {
  if (!file || file.size > 2 * 1024 * 1024) throw Error('请选择不超过 2 MB 的附件')
  const data = new FormData()
  data.append(field, value)
  data.append('file', file)
  const { token } = await api('/auth/csrf')
  const r = await fetch('/api' + payRoot + path, {
    method: 'POST',
    body: data,
    headers: { 'X-CSRF-TOKEN': token },
  })
  if (!r.ok) throw Error((await r.json().catch(() => null))?.message || '上传失败，请检查文件和登录状态')
}
export function download(name: string, rows: (string | number)[][]) {
  const text = rows
    .map((row) =>
      row
        .map((value) => {
          const v = String(value ?? '')
          return '"' + (/^[=+@\-\t\r]/.test(v) ? "'" : '') + v.replaceAll('"', '""') + '"'
        })
        .join(','),
    )
    .join('\r\n')
  const url = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.download = name + '.csv'
  anchor.href = url
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
