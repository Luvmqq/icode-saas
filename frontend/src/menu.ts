import {
  House,
  Building2,
  Package,
  Printer,
  Waypoints,
  Users,
  Warehouse,
  ChartNoAxesCombined,
  Settings2,
  ReceiptText,
  ShoppingBag,
  PanelsTopLeft,
  UserRound,
  TicketPercent,
  ShieldCheck,
  CreditCard,
} from '@lucide/vue'
import { me, can, type User } from './api'
export const groups: Record<string, any> = {
  工作台: House,
  租户管理: Building2,
  产品中心: Package,
  赋码管理: Printer,
  追溯管理: Waypoints,
  渠道管理: Users,
  仓储管理: Warehouse,
  营销管理: TicketPercent,
  商业管理: ShoppingBag,
  交易管理: ReceiptText,
  财务管理: CreditCard,
  扫码页面: PanelsTopLeft,
  数据中心: ChartNoAxesCombined,
  订阅中心: ShoppingBag,
  企业管理: ShieldCheck,
  系统管理: Settings2,
  个人中心: UserRound,
}
export const kinds: Record<string, string> = {
  PLATFORM: '平台',
  MAKER: '厂家',
  DEALER: '经销商',
  STORE: '门店',
}
export const duties: Record<string, string> = {
  SUPPORT: '支持专员',
  SALES: '销售专员',
  FINANCE: '财务专员',
  OPERATOR: '平台运营员',
}
export type Entry = {
  key: string
  title: string
  group: string
  permission: string
  desc: string
  kind?: string
}
function entry(
  group: string,
  key: string,
  title: string,
  permission: string,
  desc = '',
  kind?: string,
): Entry {
  return { group, key, title, permission, desc, kind }
}
export const catalog = [
  entry('工作台', 'home', '工作台', '', '今日概览与待办事项'),
  entry('租户管理', 'tenants', '企业管理', 'platform.tenants'),
  entry('租户管理', 'support', '支持工单', 'platform.support', '在企业授权范围和时限内处理工单。'),
  entry('商业管理', 'plans', '套餐管理', 'platform.plans'),
  entry('商业管理', 'billing-catalog', '销售组合', 'platform.plans', '管理功能、席位和制码额度包。'),
  entry('交易管理', 'billing-sales', '销售订单', 'platform.sales', '按合同代企业下单，跟踪开通进度。'),
  entry('财务管理', 'billing-finance', '收款与售后', 'platform.finance', '核对到账、退款和发票。'),
  entry('产品中心', 'products', '产品与二维码', 'product.read', '', 'MAKER'),
  entry(
    '产品中心',
    'print-batches',
    '产品与生产批次',
    'print.read',
    '维护品牌、规格、标签方案和质检资料。',
    'MAKER',
  ),
  entry('赋码管理', 'print-labels', '标签设计', 'print.read', '编辑单品、箱和托盘标签。'),
  entry('赋码管理', 'print-jobs', '印刷工单', 'print.read', '批量制码、打印、交付与损耗登记。'),
  entry('赋码管理', 'print-replace', '补印与换码', 'print.read', '按标签状态申请补印或换码。'),
  entry('渠道管理', 'partners', '渠道合作', 'flow.read', '查看上下游合作关系与资料授权。'),
  entry('渠道管理', 'regions', '区域与防窜货', 'flow.read', '管理销售区域、跨区审批与异常调查。'),
  entry('仓储管理', 'sites', '仓库与门店', 'flow.read'),
  entry('仓储管理', 'receiving', '到货验收', 'flow.read'),
  entry('仓储管理', 'shipping', '发货与调拨', 'flow.read'),
  entry('仓储管理', 'stock', '库存与售出', 'flow.read'),
  entry('仓储管理', 'stocktake', '库存盘点', 'flow.read', '按仓库核对单品和包装，复核盘点差异。'),
  entry('仓储管理', 'returns', '差异与退货', 'flow.read'),
  entry('追溯管理', 'packing', '装箱与组托', 'flow.read', '查看包装层级，关联或拆分包装。'),
  entry('追溯管理', 'tracking', '追溯查询', 'flow.read', '按标签或批次查询商品流向。'),
  entry('追溯管理', 'recall', '批次召回', 'flow.read', '跟踪受影响商品与处置进度。'),
  entry(
    '扫码页面',
    'studio',
    '页面装修',
    'marketing.read',
    '选择生效范围，编辑消费者看到的手机页面。',
    'MAKER',
  ),
  entry(
    '营销管理',
    'promotion',
    '优惠活动',
    'marketing.read',
    '凭隐藏内码或刮层验证码领取，每件商品每个活动限领一张。',
    'MAKER',
  ),
  entry('营销管理', 'redeem', '到店核销', 'redeem', '扫描或输入消费者出示的优惠券。', 'STORE'),
  entry('订阅中心', 'subscription', '订阅与用量', 'org.manage'),
  entry('订阅中心', 'billing-shop', '套餐商城', 'billing.write'),
  entry('订阅中心', 'billing-orders', '我的订单', 'billing.read'),
  entry('订阅中心', 'billing-assets', '权益与流水', 'billing.read'),
  entry('数据中心', 'reports', '业务报表', 'report.read'),
  entry('数据中心', 'dashboard', '数据大屏', 'report.read'),
  entry('企业管理', 'members', '员工管理', 'org.manage'),
  entry('企业管理', 'organization', '部门与岗位', 'org.manage'),
  entry('企业管理', 'roles', '角色与权限', 'org.manage', '按角色分配操作权限和可访问的数据范围。'),
  entry('企业管理', 'support', '平台支持', 'ticket.manage', '指定支持人员和授权时限。修改配置需单独审批。'),
  entry('企业管理', 'audit', '操作审计', 'org.manage'),
  entry(
    '系统管理',
    'operations',
    '运行与配置',
    'platform.manage',
    '查看后台任务和服务状态，设置工作台公告与支持授权期限。',
  ),
  entry('系统管理', 'staff', '平台人员', 'platform.manage'),
  entry('系统管理', 'menus', '全局菜单', 'platform.manage', '为各工作空间设置菜单名称与可见性。'),
  entry('系统管理', 'audit', '操作审计', 'platform.audit'),
  entry('个人中心', 'profile', '我的账号', ''),
]
export function visible() {
  const u = me.value
  // Session may clear while the workspace is still rendering during a redirect.
  if (!u) return []
  return catalog
    .filter(
      (e) =>
        (!e.permission || can(e.permission)) && (!e.kind || e.kind === u.kind) && !u.menus[e.key]?.hidden,
    )
    .map((e) => ({ ...e, title: u.menus[e.key]?.name || e.title }))
}
export const prefix = (u: User) => (u.role === 'PLATFORM' ? '/platform/' : '/app/')
export function start(u: User) {
  return (
    prefix(u) +
    (u.kind === 'MAKER' && can('product.read')
      ? 'products'
      : u.kind === 'PLATFORM' && !u.owner && can('platform.tenants')
        ? 'tenants'
        : 'home')
  )
}
