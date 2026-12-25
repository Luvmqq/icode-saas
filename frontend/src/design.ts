import type { Row } from './api'
export const widgets: Record<string, string> = {
  hero: '品牌主图',
  product: '产品信息',
  batch: '生产批次',
  quality: '原料与质检',
  journey: '产品追溯',
  benefit: '门店优惠',
  text: '图文说明',
  image: '图片',
  contact: '联系厂家',
}
export const templates: Record<string, [string, string[]]> = {
  生活好物: ['#275b4c', ['hero', 'product', 'benefit', 'batch', 'journey', 'contact']],
  食品溯源: ['#8e512c', ['hero', 'batch', 'quality', 'product', 'journey', 'benefit', 'contact']],
  户外装备: ['#244467', ['hero', 'product', 'journey', 'batch', 'contact']],
  个护美妆: ['#863d62', ['hero', 'benefit', 'product', 'quality', 'batch', 'contact']],
}
export function block(type: string) {
  return { type, title: ['hero', 'text', 'image'].includes(type) ? '' : widgets[type], text: '', image: '' }
}
export function template(name = '生活好物'): Row {
  const [color, parts] = templates[name]
  return { color, radius: 18, cards: parts.map(block) }
}
export const couponStates: Record<string, string> = {
  CLAIMED: '已领取',
  USED: '已核销',
  CLOSED: '已结束',
  EXPIRED: '已过期',
}
export const status: Record<string, string> = {
  PENDING: '标签尚未启用',
  VOID: '标签已作废',
  REPLACED: '标签已更换，请扫描新标签',
  LOST: '标签已登记损耗',
  SUSPENDED: '厂家已暂停服务',
  LOGISTICS: '这是物流标签，请扫描商品上的单品码',
  CANCELLED: '工单已取消，标签失效',
  SCRAPPED: '标签已作废',
}
