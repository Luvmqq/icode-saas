<script setup lang="ts">
import { beijing } from './api'
import { computed, onMounted, ref, reactive, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import {
  ArrowUpRight,
  ArrowRight,
  Bell,
  Check,
  ChevronRight,
  CircleCheck,
  Clock3,
  Building2,
  FolderTree,
  KeyRound,
  LockKeyhole,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  UserRound,
  Users,
  X,
  TriangleAlert,
} from '@lucide/vue'
import { api, me, notify, roles, type Row } from './api'
import { catalog, visible, prefix, duties, groups, kinds } from './menu'

const { page } = defineProps<{ page: string }>()
const router = useRouter()
const user = me.value!
const platform = user.role === 'PLATFORM'
const tenantName = user.tenant || 'PI 运营平台'
const roleName = platform ? (user.owner ? '平台所有者' : duties[user.duty]) : roles[user.role]
const base = prefix(user)
const links = computed(() => visible())
const isVisible = (key: string) => links.value.some((x) => x.key === key)
const quick = computed(() => {
  const order = platform
    ? [
        'tenants',
        'plans',
        'billing-sales',
        'billing-finance',
        'support',
        'reports',
        'staff',
        'menus',
        'audit',
        'profile',
      ]
    : user.kind === 'MAKER'
      ? [
          'products',
          'print-batches',
          'print-jobs',
          'tracking',
          'studio',
          'promotion',
          'shipping',
          'reports',
          'dashboard',
          'partners',
        ]
      : user.kind === 'STORE'
        ? ['receiving', 'redeem', 'stock', 'returns', 'tracking', 'partners', 'sites', 'reports']
        : ['receiving', 'stock', 'shipping', 'partners', 'returns', 'tracking', 'packing', 'reports']
  const rank = (key: string) => (order.indexOf(key) < 0 ? 100 : order.indexOf(key))
  return [...links.value]
    .filter((l) => l.key !== 'home')
    .sort((a, b) => rank(a.key) - rank(b.key))
    .slice(0, 6)
})
const today = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(
  new Date(),
)
const path = '/v2/portal'
const loading = ref(true),
  saving = ref(false),
  error = ref(''),
  hint = ref(''),
  search = ref(''),
  filter = ref('')
const data = ref<Row>({
  stats: [],
  todos: [],
  staff: [],
  tickets: [],
  changes: [],
  roles: [],
  members: [],
  units: [],
  makers: [],
  warehouses: [],
  shops: [],
  actions: [],
})
const records = ref<Row[]>([])
const stats = computed<Row[]>(() => data.value.stats?.filter((s: Row) => !s.page || isVisible(s.page)) || [])
const todos = computed<Row[]>(() => data.value.todos?.filter((s: Row) => !s.page || isVisible(s.page)) || [])
const departments = computed<Row[]>(() => data.value.units?.filter((v: Row) => v.kind === 'DEPT') || [])
const jobs = computed<Row[]>(() => data.value.units?.filter((v: Row) => v.kind === 'JOB') || [])
const members = computed<Row[]>(
  () =>
    data.value.members?.filter(
      (v: Row) =>
        match(v.name, v.username, v.department, v.job) && (!filter.value || filter.value === v.department),
    ) || [],
)
const allow: Record<string, string> = {
  'product.read': '查看产品与码',
  'product.write': '新增产品与制码',
  'print.read': '查看批次与工单',
  'print.write': '创建工单与打印',
  'print.approve': '审批标签换码',
  'billing.read': '查看订单与权益',
  'billing.write': '购买套餐与申请退款',
  'flow.read': '查看库存和追溯',
  'flow.write': '收发、装拆与销售',
  'flow.approve': '渠道授权与审批',
  'contact.read': '查看已授权联系方式',
  'marketing.read': '查看页面和活动',
  'marketing.write': '发布页面与管理活动',
  redeem: '门店核销',
  'report.read': '查看报表与大屏',
  'report.export': '报表导出',
  'report.design': '大屏设计',
  'ticket.manage': '支持工单授权与审批',
  'org.manage': '组织和角色管理',
  'platform.manage': '管理平台人员与菜单',
  'platform.support': '支持工单',
  'platform.tenants': '管理租户',
  'platform.plans': '管理套餐',
  'platform.sales': '销售订单',
  'platform.finance': '财务管理',
  'platform.audit': '审计日志',
}
const topics: Record<string, string> = {
  product: '产品',
  print: '赋码',
  billing: '订阅与订单',
  flow: '仓储与追溯',
  contact: '门店资料',
  marketing: '扫码营销',
  redeem: '核销',
  report: '数据中心',
  ticket: '技术支持',
}
const scopeNames: Record<string, string> = { PRODUCTS: '产品资料', PRINT: '印刷工单', CONFIG: '服务热线配置' }
const states: Record<string, string> = {
  PENDING: '待企业审批',
  APPROVED: '待支持人员执行',
  REJECTED: '已拒绝',
  DONE: '已执行',
}
const perms = computed(() =>
  Object.entries(topics)
    .map(([id, title]) => ({
      title,
      actions: (data.value.actions || []).filter((p: string) => p.split('.')[0] === id) as string[],
    }))
    .filter((g) => g.actions.length),
)
const match = (...args: any[]) => args.join(' ').toLowerCase().includes(search.value.trim().toLowerCase())
const fmt = beijing
const number = (v: any) => (typeof v === 'number' ? v.toLocaleString('zh-CN') : (v ?? '—'))
const roleList = (person: Row) =>
  (person.memberships ? String(person.memberships).split(',').map(Number) : []) as number[]
const findRole = (id: number) => data.value.roles.find((r: Row) => r.id === id)?.name || '—'
const dutyNames = (p: Row) =>
  roleList(p).length ? roleList(p).map(findRole).join('、') : roles[p.role as keyof typeof roles]
const editor = ref(''),
  modal = ref<HTMLDialogElement>(),
  ticket = ref<Row>()
const details = ref<Row[]>([])
const draft = ref<Row>({})
const availableJobs = computed(() => {
  const dept = departments.value.find(d => d.name === draft.value.department)
  return jobs.value.filter(j => !j.parent || j.parent === dept?.id)
})
const confirmations: Record<string, string> = { accept: '确认批准', reject: '确认拒绝', execute: '执行变更' }
const draftTitles: Record<string, string> = {
  unit: '新建组织节点',
  assign: '岗位与角色',
  role: '角色授权',
  staff: '平台人员',
  ticket: '限时访问授权',
  read: '授权范围内的资料',
  change: '申请配置变更',
  review: '确认配置变更',
  menu: '设置菜单',
  revoke: '撤销支持授权',
}
const readValid = (id: number) => data.value.tickets.some((t: Row) => t.id === id && t.valid)
const menuItems = computed(() => {
  const seen = new Set<string>()
  return catalog
    .filter((x) => {
      if (seen.has(x.key)) return false
      seen.add(x.key)
      return true
    })
    .map((x) => ({
      ...x,
      group: ['support', 'audit'].includes(x.key) ? '共用菜单' : x.group,
      name: me.value?.menus?.[x.key]?.name || x.title,
      hidden: !!me.value?.menus?.[x.key]?.hidden,
    }))
})
const menuGroups = computed(() =>
  [...Object.keys(groups), '共用菜单']
    .map((name) => ({
      name,
      entries: menuItems.value.filter(
        (x) =>
          x.group === name &&
          match(x.name, x.title, name) &&
          (!filter.value || filter.value === (x.hidden ? 'hidden' : 'visible')),
      ),
    }))
    .filter((g) => g.entries.length),
)
const fixed = ['home', 'menus', 'tenants', 'products', 'profile']
const nodes = computed(() => {
  const out: Row[] = []
  const visit = (parent: number | null, depth: number) => {
    for (const n of data.value.units.filter((x: Row) => (x.parent || null) === parent)) {
      out.push({ ...n, depth })
      if (n.kind === 'DEPT') visit(n.id, depth + 1)
    }
  }
  if (data.value.units) visit(null, 0)
  return out
})
const audit = computed(() =>
  records.value.filter(
    (i) => match(i.action, i.subject, i.actor, i.result) && (!filter.value || filter.value === i.actor),
  ),
)
const supportTickets = computed<Row[]>(
  () =>
    data.value.tickets?.filter(
      (t: Row) =>
        match(t.subject, t.company, t.id) &&
        (!filter.value || filter.value === (t.valid ? 'valid' : 'closed')),
    ) || [],
)
const access = reactive({ current: '', replacement: '', repeat: '' })
async function reload() {
  error.value = ''
  loading.value = true
  try {
    const key = page === 'roles' || page === 'organization' ? 'org' : page
    if (key === 'menus') return
    if (key === 'profile') {
      records.value = await api<Row[]>(path + '/logins')
      return
    }
    if (key === 'audit' || key === 'staff') records.value = await api<Row[]>(path + '/' + key)
    else data.value = await api(path + '/' + key)
  } catch (e: any) {
    error.value = e.message
  } finally {
    loading.value = false
  }
}
onMounted(reload)
let watching = false
const poll = async () => {
  if (watching || saving.value || loading.value || document.hidden) return
  watching = true
  try {
    const r = await api(path + '/support')
    if (saving.value || loading.value) return
    data.value = r
    if (ticket.value && !readValid(ticket.value.id)) {
      close()
      notify('访问授权已失效')
    }
  } catch {
    if (ticket.value) close()
  } finally {
    watching = false
  }
}
const timer = page === 'support' ? setInterval(poll, 12000) : undefined
onUnmounted(() => {
  if (timer !== undefined) clearInterval(timer)
})
function open(key: string, value: Row = {}) {
  hint.value = ''
  editor.value = key
  if (key === 'unit') draft.value = { kind: 'DEPT', name: '', parent: null, ...value }
  else if (key === 'assign')
    draft.value = {
      member: value.id,
      name: value.name,
      admin: value.role === 'ADMIN',
      department: value.department || '',
      job: value.job || '',
      roles: roleList(value),
    }
  else if (key === 'role')
    draft.value = {
      id: value.id ?? null,
      name: value.name || '',
      actions: value.permissions?.split(',') || [],
      department: value.department || '',
      maker: value.maker || 0,
      warehouse: value.warehouse || 0,
      shop: value.shop || 0,
    }
  else if (key === 'staff')
    draft.value = {
      id: value.id ?? null,
      username: value.username || '',
      name: value.name || '',
      active: value.active ?? true,
      duty: value.duty || 'OPERATOR',
      password: '',
    }
  else if (key === 'ticket')
    draft.value = { staff: data.value.staff[0]?.id, subject: '', minutes: Math.min(60, data.value.limitMinutes || 1440), scope: 'PRODUCTS' }
  else if (key === 'menu')
    draft.value = { code: value.key, name: value.name, hidden: value.hidden, original: value.title }
  else draft.value = { ...value }
  modal.value?.showModal()
}
function close() {
  modal.value?.close()
  clean()
}
function clean() {
  editor.value = ''
  ticket.value = undefined
  details.value = []
  draft.value = {}
  hint.value = ''
}
async function view(t: Row) {
  saving.value = true
  try {
    const rows = await api<Row[]>(path + '/support/' + t.id)
    details.value = rows
    ticket.value = t
    open('read')
  } catch (e: any) {
    error.value = e.message
    notify(e.message)
  } finally {
    saving.value = false
  }
}
function switchChange() {
  if (!ticket.value) return
  editor.value = 'change'
  draft.value = { id: ticket.value.id, value: '', old: details.value[0]?.['公开服务热线'] || '' }
}
function chooseGroup(keys: string[]) {
  const set = new Set<string>(draft.value.actions)
  if (keys.every((k) => set.has(k))) keys.forEach((k) => set.delete(k))
  else keys.forEach((k) => set.add(k))
  draft.value.actions = [...set]
}
function assignDisabled(role: Row) {
  return role.department && draft.value.department !== role.department
}
function changeDept() {
  if (!availableJobs.value.some(j => j.name === draft.value.job)) draft.value.job = ''
  draft.value.roles = draft.value.roles.filter((id: number) => {
    const role = data.value.roles.find((r: Row) => r.id === id)
    return role && !assignDisabled(role)
  })
}
function scopeText(r: Row) {
  return (
    [
      r.department,
      r.maker && data.value.makers.find((x: Row) => x.id === r.maker)?.name,
      r.warehouse && data.value.warehouses.find((x: Row) => x.id === r.warehouse)?.name,
      r.shop && data.value.shops.find((x: Row) => x.id === r.shop)?.name,
    ]
      .filter(Boolean)
      .join(' · ') || '企业授权范围'
  )
}
async function save() {
  if (saving.value) return
  const f = draft.value
  let url = '',
    body: Row = f,
    success = '已保存'
  const action = editor.value
  if (action === 'unit') url = '/units'
  if (action === 'assign') {
    url = '/assign'
    body = { member: f.member, roles: f.roles, department: f.department, job: f.job }
  }
  if (action === 'role') {
    if (!f.actions.length) {
      hint.value = '请至少选择一项操作权限'
      return
    }
    url = '/roles'
  }
  if (action === 'staff') url = '/staff'
  if (action === 'menu') {
    url = '/menus'
    body = { code: f.code, name: f.name, hidden: f.hidden }
  }
  if (action === 'ticket') {
    url = '/support'
    success = '已授权指定支持人员'
  }
  if (action === 'revoke') {
    url = '/support/' + f.id + '/revoke'
    body = {}
    success = '已撤销工单授权'
  }
  if (action === 'change') {
    url = '/support/' + f.id + '/request'
    body = { value: f.value }
    success = '已提交企业审批'
  }
  if (action === 'review') {
    url = '/changes/' + f.id + '/' + f.action
    body = {}
    success = f.action === 'execute' ? '已执行获批变更' : '审批已完成'
  }
  if (!url) return
  saving.value = true
  hint.value = ''
  try {
    await api(path + url, 'POST', body)
    close()
    notify(success)
    if (action === 'menu') {
      window.location.reload()
      return
    }
    await reload()
  } catch (e: any) {
    hint.value = e.message
  } finally {
    saving.value = false
  }
}
async function changePassword() {
  if (access.replacement !== access.repeat) {
    error.value = '两次输入的新密码不一致'
    return
  }
  if (access.replacement === access.current) {
    error.value = '新密码需与当前密码不同'
    return
  }
  saving.value = true
  error.value = ''
  try {
    await api(path + '/password', 'POST', { current: access.current, replacement: access.replacement })
    access.current = access.replacement = access.repeat = ''
    me.value = undefined
    notify('密码已更新，请重新登录')
    await router.replace('/login')
  } catch (e: any) {
    error.value = e.message
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <div class="portal pi-stack" :aria-busy="loading">
    <div v-if="error" role="alert" class="po-alert">
      <TriangleAlert />{{ error }}<button type="button" @click="reload">重试</button>
    </div>
    <div class="po-loader" v-if="loading">正在读取数据…</div>

    <template v-else-if="page === 'home'">
      <div v-if="data.notice" class="pi-card pi-row"><Bell />{{ data.notice }}</div>
      <div class="overview">
        <div class="po-person">
          <div class="po-initial">{{ user.name.slice(0, 1) }}</div>
          <div>
            <h2>{{ user.name }}，你好</h2>
            <p>{{ tenantName }} · {{ roleName }}</p>
          </div>
        </div>
        <time>{{ today }}</time>
      </div>
      <div class="metrics" v-if="stats.length">
        <component
          v-for="(s, i) of stats"
          :key="i"
          :is="s.page ? 'RouterLink' : 'div'"
          :to="s.page ? base + s.page : undefined"
          class="metric"
        >
          <span
            ><component :is="groups[links.find((x) => x.key === s.page)?.group || '工作台'] || Building2" />{{
              s.title
            }}<ArrowUpRight v-if="s.page"
          /></span>
          <strong>{{ number(s.value) }}</strong>
        </component>
      </div>
      <div class="overview-body">
        <div class="pi-card todo">
          <div class="po-heading">
            <div class="pi-row">
              <Bell />
              <h3>待处理事项</h3>
              <span class="po-count">{{ todos.reduce((sum, task) => sum + Number(task.count || 1), 0) }}</span>
            </div>
          </div>
          <template v-if="todos.length">
            <RouterLink class="task" v-for="(t, i) in todos" :key="i" :to="{ path: base + (t.page || 'home'), query: t.filter ? { task: t.filter } : {} }">
              <span class="dot"></span>
              <div>
                <b>{{ t.title }}</b
                ><small>{{ t.detail }}</small>
              </div>
              <ChevronRight />
            </RouterLink>
          </template>
          <div v-else class="po-empty">
            <CircleCheck />
            <p>当前没有待处理事项</p>
          </div>
        </div>
        <div class="pi-card">
          <div class="po-heading">
            <div class="pi-row">
              <FolderTree />
              <h3>常用功能</h3>
            </div>
          </div>
          <div class="shortcuts">
            <RouterLink
              v-for="link in quick"
              :key="link.key"
              :to="base + link.key"
              :title="link.desc || link.title"
            >
              <component :is="groups[link.group]" />{{ link.title }}
            </RouterLink>
          </div>
        </div>
      </div>
    </template>

    <template v-else-if="page === 'organization'">
      <div class="org-body">
        <div class="pi-card">
          <div class="po-heading">
            <div class="pi-row">
              <FolderTree />
              <h3>部门与岗位</h3>
            </div>
            <button class="icon" @click="open('unit')" aria-label="新建部门或岗位"><Plus /></button>
          </div>
          <button class="po-branch" :class="{ selected: !filter && !search }" @click="filter = search = ''">
            <Building2 />全部成员<span>{{ data.members.length }}</span>
          </button>
          <button
            v-for="n of nodes"
            :key="n.id"
            class="po-branch"
            :style="{ paddingLeft: 10 + Math.min(n.depth, 5) * 14 + 'px' }"
            :class="{ selected: n.kind === 'DEPT' ? filter === n.name : search === n.name }"
            @click="
              filter = n.kind === 'DEPT' ? n.name : '';
              search = n.kind === 'JOB' ? n.name : ''
            "
          >
            <component :is="n.kind === 'DEPT' ? FolderTree : UserRound" />{{ n.name
            }}<small>{{ n.kind === 'DEPT' ? '部门' : '岗位' }}</small>
          </button>
          <p class="pi-hint" v-if="!nodes.length">先新建部门或岗位，再为成员分配角色。</p>
          <button class="outline po-full" @click="open('unit')"><Plus />新建部门或岗位</button>
        </div>
        <div class="pi-card">
          <div class="po-heading">
            <h3>{{ filter || '全部成员' }}</h3>
            <span class="po-count">{{ members.length }}</span>
          </div>
          <div class="po-search">
            <Search /><input
              type="search"
              aria-label="搜索成员"
              v-model="search"
              placeholder="搜索姓名、账号、部门或岗位"
            />
          </div>
          <div class="pi-list" v-for="m of members" :key="m.id">
            <div class="po-identity">
              <span class="po-avatar">{{ m.name.slice(0, 1) }}</span>
              <div>
                <b>{{ m.name }}</b
                ><small>{{ m.username }} · {{ m.active ? '启用' : '停用' }}</small>
              </div>
            </div>
            <div class="po-meta">
              {{ m.department || '未分部门' }} · {{ m.job || '未分岗位' }}<small>{{ dutyNames(m) }}</small>
            </div>
            <button v-if="!user.demoSession" class="outline" @click="open('assign', m)">
              <Pencil />分配
            </button>
          </div>
          <div v-if="!members.length" class="po-empty">没有匹配的成员</div>
        </div>
      </div>
    </template>

    <template v-else-if="page === 'roles'">
      <div class="po-heading">
        <div class="po-search">
          <Search /><input aria-label="搜索角色" type="search" placeholder="搜索角色" v-model="search" />
        </div>
        <button v-if="!user.demoSession" class="primary" @click="open('role')"><Plus />新建角色</button>
      </div>
      <div class="pi-grid">
        <div
          v-for="r in data.roles.filter((v: Row) => match(v.name, v.department))"
          :key="r.id"
          class="pi-card"
        >
          <div class="po-heading">
            <h3>{{ r.name }}</h3>
            <button
              v-if="!user.demoSession"
              class="icon"
              :aria-label="'编辑' + r.name"
              @click="open('role', r)"
            >
              <Pencil />
            </button>
          </div>
          <p class="pi-hint">{{ scopeText(r) }}</p>
          <div class="po-chips">
            <span v-for="p in r.permissions.split(',')" :key="p">{{ allow[p] || p }}</span>
          </div>
          <div class="pi-list po-role-tail">
            <div><Users />{{ data.members.filter((m: Row) => roleList(m).includes(r.id)).length }} 人</div>
            <button v-if="!user.demoSession" @click="open('role', { ...r, id: null, name: r.name + '副本' })">
              复制角色
            </button>
          </div>
        </div>
      </div>
      <div v-if="!data.roles.length" class="pi-card po-empty">
        <ShieldCheck />
        <p>创建角色后，可在「部门与岗位」分配给成员。</p>
      </div>
      <RouterLink v-if="isVisible('organization')" :to="base + 'organization'" class="po-smalllink"
        >{{ user.demoSession ? '查看部门与岗位' : '前往部门与岗位分配角色' }}<ArrowRight
      /></RouterLink>
    </template>

    <template v-else-if="page === 'staff'">
      <div class="po-heading">
        <div class="po-search">
          <Search /><input
            aria-label="搜索平台人员"
            type="search"
            v-model="search"
            placeholder="搜索姓名或账号"
          />
        </div>
        <button v-if="!user.demoSession" class="primary" @click="open('staff')"><Plus />新增人员</button>
      </div>
      <div class="pi-card">
        <div class="pi-list" v-for="p in records.filter((v) => match(v.name, v.username))" :key="p.id">
          <div class="po-identity">
            <span class="po-avatar">{{ p.name.slice(0, 1) }}</span>
            <div>
              <b>{{ p.name }}</b
              ><small>{{ p.username }}</small>
            </div>
          </div>
          <span class="po-meta">{{ p.owner ? '平台所有者' : duties[p.duty] }}</span>
          <span class="po-pill" :class="{ muted: !p.active }">{{ p.active ? '启用' : '停用' }}</span>
          <button class="outline" v-if="!p.owner && !user.demoSession" @click="open('staff', p)">
            <Pencil />编辑
          </button>
          <span v-else class="po-locked"><LockKeyhole />保留</span>
        </div>
      </div>
    </template>

    <template v-else-if="page === 'menus'">
      <div class="pi-row">
        <div class="po-search">
          <Search /><input aria-label="搜索菜单" type="search" v-model="search" placeholder="搜索菜单名称" />
        </div>
        <select v-model="filter" aria-label="显示状态">
          <option value="">全部状态</option>
          <option value="visible">已显示</option>
          <option value="hidden">已隐藏</option>
        </select>
      </div>
      <div class="pi-grid po-menu">
        <div v-for="group of menuGroups" :key="group.name" class="pi-card">
          <div class="po-heading">
            <div class="pi-row">
              <component :is="groups[group.name] || FolderTree" />
              <h3>{{ group.name }}</h3>
            </div>
          </div>
          <button
            v-for="m of group.entries"
            :key="m.key"
            :disabled="user.demoSession"
            class="po-branch"
            @click="open('menu', m)"
          >
            {{ m.name }}<small>{{ m.hidden ? '隐藏' : '显示' }}</small
            ><Pencil />
          </button>
        </div>
      </div>
      <div v-if="!menuGroups.length" class="po-empty">没有匹配的菜单</div>
    </template>

    <template v-else-if="page === 'profile'">
      <div class="pi-grid">
        <div class="pi-card">
          <div class="po-person">
            <div class="po-initial">{{ user.name.slice(0, 1) }}</div>
            <div>
              <h2>{{ user.name }}</h2>
              <small>{{ user.username }}</small>
            </div>
          </div>
          <dl>
            <dt>所在组织</dt>
            <dd>{{ tenantName }}</dd>
            <template v-if="user.department"
              ><dt>部门</dt>
              <dd>{{ user.department }}</dd></template
            >
            <template v-if="user.job"
              ><dt>岗位</dt>
              <dd>{{ user.job }}</dd></template
            >
            <dt>账号类型</dt>
            <dd>{{ kinds[user.kind] || user.kind }}</dd>
            <dt>当前身份</dt>
            <dd>{{ roleName }}</dd>
          </dl>
          <h3>操作权限</h3>
          <div class="po-chips">
            <span v-for="p in user.permissions" :key="p">{{ allow[p] || p }}</span>
          </div>
        </div>
        <form v-if="!user.demoSession" class="pi-card" @submit.prevent="changePassword">
          <h3>修改密码</h3>
          <label
            >当前密码<input v-model="access.current" type="password" autocomplete="current-password" required
          /></label>
          <label
            >新密码<input
              v-model="access.replacement"
              type="password"
              autocomplete="new-password"
              minlength="10"
              maxlength="60"
              placeholder="至少 10 位"
              required
          /></label>
          <label
            >确认新密码<input
              v-model="access.repeat"
              type="password"
              autocomplete="new-password"
              minlength="10"
              maxlength="60"
              required
          /></label>
          <p class="pi-hint">修改后需要重新登录。</p>
          <button class="primary" :disabled="saving"><KeyRound />更新密码</button>
        </form>
      </div>
      <div class="pi-card">
        <h3>最近登录</h3>
        <div class="pi-list" v-for="(r, i) in records" :key="i">
          {{ beijing(r.happened_at) }}　{{ r.result }}
        </div>
      </div>
    </template>

    <template v-else-if="page === 'audit'">
      <div class="pi-row">
        <div class="po-search">
          <Search /><input
            type="search"
            v-model="search"
            aria-label="搜索操作记录"
            placeholder="搜索操作、对象、结果或人员"
          />
        </div>
        <select v-model="filter" aria-label="按操作人筛选">
          <option value="">所有操作人</option>
          <option v-for="u in [...new Set(records.map((r) => r.actor))]" :key="u">{{ u }}</option>
        </select>
      </div>
      <div class="pi-card">
        <div class="po-heading">
          <h3>最近的操作</h3>
          <span class="po-count">{{ audit.length }}</span>
        </div>
        <div class="po-audit" v-for="v in audit" :key="v.id">
          <div>
            <small>{{ fmt(v.happened_at) }}</small
            ><b>{{ v.actor }}</b>
          </div>
          <div>
            <b>{{ v.action }}</b
            ><small>{{ v.subject }}</small>
          </div>
          <span>{{ v.result }}</span>
        </div>
        <div v-if="!audit.length" class="po-empty">暂无匹配记录</div>
      </div>
    </template>

    <template v-else-if="page === 'support'">
      <div class="po-heading">
        <div class="po-search">
          <Search /><input
            type="search"
            aria-label="搜索工单"
            v-model="search"
            placeholder="搜索企业、工单或问题"
          />
        </div>
        <select aria-label="工单授权状态" v-model="filter">
          <option value="">全部工单</option>
          <option value="valid">授权中</option>
          <option value="closed">已失效</option>
        </select>
        <button v-if="!platform" class="primary" @click="open('ticket')"><Plus />新建授权</button>
      </div>
      <div class="pi-card">
        <div class="po-heading">
          <h3>支持工单</h3>
          <span class="po-count">{{ supportTickets.length }}</span>
        </div>
        <div v-for="t in supportTickets" :key="t.id" class="pi-list">
          <div>
            <b>#{{ t.id }} · {{ t.subject }}</b>
            <small
              >{{
                platform
                  ? t.company
                  : data.staff.find((s: Row) => s.id === t.staff_id)?.name || '未启用的支持人员'
              }}
              · {{ scopeNames[t.scope] }}</small
            >
          </div>
          <div class="po-expiry">
            <Clock3 /><small>{{ fmt(t.expires_at) }} 到期</small>
          </div>
          <span class="po-pill" :class="{ muted: !t.valid }">{{
            t.valid ? '授权中' : t.revoked ? '已撤销' : '已到期'
          }}</span>
          <button class="outline" v-if="platform && t.valid" :disabled="saving" @click="view(t)">
            查看资料
          </button>
          <button class="outline" v-if="!platform && t.valid" @click="open('revoke', t)">撤销</button>
        </div>
        <div v-if="!supportTickets.length" class="po-empty"><Clock3 />暂无匹配的支持工单</div>
      </div>
      <div class="pi-card">
        <div class="po-heading">
          <h3>配置变更</h3>
          <span class="po-count">{{ data.changes.length }}</span>
        </div>
        <div v-for="c in data.changes" :key="c.id" class="pi-list">
          <div>
            <b>工单 #{{ c.ticket_id }} · 服务热线</b
            ><small v-if="platform && !readValid(c.ticket_id)">授权结束，配置内容已隐藏</small>
            <small v-else>{{ c.old_value || '未设置' }} → {{ c.new_value }}</small>
          </div>
          <small>{{ fmt(c.created_at) }}</small>
          <span class="po-pill" :class="{ muted: !readValid(c.ticket_id) || c.state === 'REJECTED' }">{{
            !readValid(c.ticket_id) && ['APPROVED', 'PENDING'].includes(c.state)
              ? '授权失效'
              : states[c.state]
          }}</span>
          <template v-if="readValid(c.ticket_id)">
            <template v-if="!platform && c.state === 'PENDING'">
              <button class="outline" @click="open('review', { ...c, action: 'reject' })">拒绝</button>
              <button class="primary" @click="open('review', { ...c, action: 'accept' })">批准</button>
            </template>
            <button
              v-if="platform && c.state === 'APPROVED'"
              class="primary"
              @click="open('review', { ...c, action: 'execute' })"
            >
              执行变更
            </button>
          </template>
        </div>
        <div v-if="!data.changes.length" class="po-empty">暂无配置变更申请</div>
      </div>
    </template>
    <dialog
      class="po-modal"
      ref="modal"
      :class="{ wide: editor === 'role' || editor === 'read' }"
      @close="clean"
      @click.self="close"
      aria-labelledby="po-dialog-title"
    >
      <form v-if="editor" @submit.prevent="save">
        <div class="po-heading">
          <h2 id="po-dialog-title">{{ draftTitles[editor] }}</h2>
          <button type="button" class="icon" aria-label="关闭" @click="close"><X /></button>
        </div>
        <div class="po-fields">
          <template v-if="editor === 'unit'">
            <label
              >类型<select v-model="draft.kind">
                <option value="DEPT">部门</option>
                <option value="JOB">岗位</option>
              </select></label
            >
            <label>名称<input required v-model.trim="draft.name" maxlength="60" /></label>
            <label
              >上级部门<select v-model="draft.parent">
                <option :value="null">直属企业</option>
                <option v-for="d in departments" :key="d.id" :value="d.id">{{ d.name }}</option>
              </select></label
            >
          </template>
          <template v-if="editor === 'assign'">
            <div class="po-person">
              <div class="po-avatar">{{ draft.name.slice(0, 1) }}</div>
              <b>{{ draft.name }}</b>
            </div>
            <div class="po-two">
              <label
                >所在部门<select v-model="draft.department" @change="changeDept">
                  <option value="">未分部门</option>
                  <option v-for="d in departments" :key="d.id">{{ d.name }}</option>
                </select></label
              >
              <label
                >岗位<select v-model="draft.job">
                  <option value="">未分岗位</option>
                  <option v-for="j in availableJobs" :key="j.id">{{ j.name }}</option>
                </select></label
              >
            </div>
            <p v-if="draft.admin" class="pi-hint">企业管理员已拥有全部可用企业权限，无需分配员工角色。</p>
            <template v-else>
              <b>业务角色</b>
              <p class="pi-hint">
                选择多个角色时，每个角色的操作仅在各自授权范围内有效。未分配角色时沿用原有员工权限。
              </p>
              <label class="checkbox po-choice" v-for="r in data.roles" :key="r.id">
                <input
                  type="checkbox"
                  v-model="draft.roles"
                  :value="r.id"
                  :disabled="assignDisabled(r)"
                /><span
                  >{{ r.name
                  }}<small>{{ scopeText(r) }}{{ assignDisabled(r) ? ' · 部门不匹配' : '' }}</small></span
                >
              </label>
              <small v-if="!data.roles.length">暂未创建自定义角色。</small>
            </template>
          </template>
          <template v-if="editor === 'role'">
            <div class="po-two">
              <label
                >角色名称<input required v-model.trim="draft.name" maxlength="48" placeholder="如 华东收货员"
              /></label>
              <label
                >适用部门<select v-model="draft.department">
                  <option value="">不限部门</option>
                  <option v-for="d in departments" :key="d.id">{{ d.name }}</option>
                </select></label
              >
            </div>
            <div class="po-heading"><b>数据范围</b></div>
            <p class="pi-hint">按合作厂家、仓库及门店共同限定，留空时沿用企业的授权范围。</p>
            <div class="po-three">
              <label
                >厂家<select v-model="draft.maker">
                  <option :value="0">全部已授权</option>
                  <option v-for="m in data.makers" :key="m.id" :value="m.id">{{ m.name }}</option>
                </select></label
              >
              <label
                >仓库<select v-model="draft.warehouse">
                  <option :value="0">全部仓库</option>
                  <option v-for="w in data.warehouses" :key="w.id" :value="w.id">{{ w.name }}</option>
                </select></label
              >
              <label
                >门店<select v-model="draft.shop">
                  <option :value="0">全部门店</option>
                  <option v-for="s in data.shops" :key="s.id" :value="s.id">{{ s.name }}</option>
                </select></label
              >
            </div>
            <div class="po-heading">
              <b>操作权限</b><small>已选择 {{ draft.actions.length }} 项</small>
            </div>
            <div v-for="g in perms" :key="g.title" class="po-group">
              <button type="button" class="po-link" @click="chooseGroup(g.actions)">{{ g.title }}</button>
              <div class="po-actions">
                <label class="checkbox" v-for="key in g.actions" :key="key"
                  ><input type="checkbox" :value="key" v-model="draft.actions" />{{
                    allow[key] || key
                  }}</label
                >
              </div>
            </div>
          </template>
          <template v-if="editor === 'staff'">
            <label>姓名<input v-model.trim="draft.name" maxlength="60" required /></label>
            <label
              >登录账号<input
                v-model.trim="draft.username"
                autocomplete="off"
                :readonly="!!draft.id"
                required
                minlength="3"
                maxlength="48"
            /></label>
            <label v-if="!draft.id"
              >初始密码<input
                v-model="draft.password"
                type="password"
                autocomplete="new-password"
                required
                minlength="10"
                maxlength="60"
                placeholder="至少 10 位"
            /></label>
            <label
              >平台岗位<select v-model="draft.duty">
                <option v-for="(label, k) in duties" :key="k" :value="k">{{ label }}</option>
              </select></label
            >
            <label class="checkbox"><input type="checkbox" v-model="draft.active" />启用账号</label>
          </template>
          <template v-if="editor === 'menu'">
            <label>菜单名称<input v-model.trim="draft.name" maxlength="40" required /></label>
            <button type="button" class="po-link" @click="draft.name = draft.original">
              恢复原名「{{ draft.original }}」
            </button>
            <label v-if="!fixed.includes(draft.code)" class="checkbox po-choice"
              ><input type="checkbox" v-model="draft.hidden" />隐藏此入口</label
            >
            <p class="pi-hint">
              {{
                fixed.includes(draft.code) ? '基础入口始终显示。' : '更改将在重新加载后生效。'
              }}显示设置不改变角色和接口权限。
            </p>
          </template>
          <template v-if="editor === 'ticket'">
            <label
              >工单主题<input
                v-model.trim="draft.subject"
                required
                maxlength="160"
                placeholder="需要协助排查的问题"
            /></label>
            <label
              >指定支持人员<select v-model="draft.staff" required>
                <option v-for="s in data.staff" :key="s.id" :value="s.id">{{ s.name }}</option>
              </select></label
            >
            <label
              >只读范围<select v-model="draft.scope">
                <option v-for="(label, k) in scopeNames" :key="k" :value="k">{{ label }}</option>
              </select></label
            >
            <label
              >授权时长（分钟）<input
                required
                type="number"
                min="1"
                :max="data.limitMinutes || 1440"
                v-model.number="draft.minutes"
            /></label>
            <p class="pi-hint">单次最多 {{ data.limitMinutes || 1440 }} 分钟。仅指定人员在有效期内可查看所选资料。企业可随时撤销，配置修改须另行审批。</p>
          </template>
          <template v-if="editor === 'read' && ticket">
            <div class="po-read">
              <b>{{ ticket.company }} · {{ scopeNames[ticket.scope] }}</b
              ><small>{{ ticket.subject }} · {{ fmt(ticket.expires_at) }} 到期</small>
            </div>
            <div class="pi-scroll" v-if="details.length">
              <table>
                <thead>
                  <tr>
                    <th v-for="(_, k) in details[0]" :key="k">{{ k }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(row, i) in details" :key="i">
                    <td v-for="(val, k) in row" :key="k">{{ val || '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-else class="pi-hint">授权范围内暂无记录。</p>
          </template>
          <template v-if="editor === 'change'">
            <p class="pi-hint">当前服务热线为 {{ draft.old || '未设置' }}，需等待客户确认后再执行修改。</p>
            <label>申请的新号码<input v-model.trim="draft.value" required maxlength="60" /></label>
          </template>
          <template v-if="editor === 'review'">
            <b>工单 #{{ draft.ticket_id }} · 服务热线</b>
            <dl>
              <dt>变更前</dt>
              <dd>{{ draft.old_value || '未设置' }}</dd>
              <dt>变更后</dt>
              <dd>{{ draft.new_value }}</dd>
            </dl>
            <p class="pi-hint">
              {{
                draft.action === 'execute'
                  ? '执行后将立即更新企业配置。'
                  : draft.action === 'accept'
                    ? '仅批准本次配置变更，仍需授权人员执行。'
                    : '拒绝后原有配置保持不变。'
              }}
            </p>
          </template>
          <p v-if="editor === 'revoke'">
            确认撤销「{{ draft.subject }}」的访问权限？该工单下尚未执行的变更也将停止。
          </p>
          <div v-if="hint" role="alert" class="po-alert"><TriangleAlert />{{ hint }}</div>
        </div>
        <div class="po-footer">
          <button type="button" @click="close">{{ editor === 'read' ? '关闭' : '取消' }}</button>
          <button
            type="button"
            v-if="editor === 'read' && ticket?.scope === 'CONFIG'"
            class="primary"
            @click="switchChange"
          >
            申请配置变更
          </button>
          <button v-if="editor !== 'read'" type="submit" :disabled="saving" class="primary">
            <Check />{{
              editor === 'ticket'
                ? '确认授权'
                : editor === 'revoke'
                  ? '确认撤销'
                  : editor === 'review'
                    ? confirmations[draft.action]
                    : editor === 'change'
                      ? '提交审批'
                      : '保存'
            }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>
<style scoped>
.portal {
  font-size: 14px;
  margin-bottom: 46px;
  max-width: 100%;
}
.portal * {
  min-width: 0;
}
.portal button {
  font-size: 13px;
}
.portal a,
.portal p,
.portal b,
.portal h3,
.portal label {
  overflow-wrap: anywhere;
}
.portal h3 {
  margin: 0;
}
.overview,
.po-heading,
.po-person,
.po-identity,
.po-expiry,
.po-locked,
.po-role-tail > div,
.po-footer,
.po-alert,
.metric span {
  display: flex;
  align-items: center;
  gap: 10px;
}
.overview,
.po-heading {
  justify-content: space-between;
  flex-wrap: wrap;
}
.overview {
  padding: 3px 0 8px;
}
.overview h2 {
  font-size: 23px;
  letter-spacing: -0.65px;
}
.overview p,
.overview time,
.po-meta,
.po-loader {
  font-size: 13px;
  color: var(--muted);
}
.overview time {
  font-variant-numeric: tabular-nums;
}
.po-initial,
.po-avatar {
  display: grid;
  place-items: center;
  flex: none;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: var(--ink);
  color: var(--paper);
  font-size: 19px;
}
.po-avatar {
  width: 35px;
  height: 35px;
  font-size: 14px;
  color: var(--ink);
  background: var(--hover);
}
.po-person {
  gap: 15px;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(185px, 100%), 1fr));
  gap: 14px;
}
.metric {
  display: block;
  padding: 17px 19px 16px;
  border-radius: 16px;
  background: var(--side);
  border: 1px solid var(--line);
}
a.metric:hover,
.shortcuts a:hover {
  background: var(--hover);
}
.metric span {
  color: var(--muted);
  font-size: 13px;
  font-weight: 500;
}
.metric span svg:last-child {
  margin-left: auto;
  width: 15px;
}
.metric strong {
  display: block;
  margin-top: 13px;
  font-size: clamp(24px, 2.1vw, 34px);
  font-weight: 550;
  letter-spacing: -0.9px;
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.overview-body,
.org-body {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
  gap: 18px;
}
.org-body {
  grid-template-columns: minmax(220px, 1fr) minmax(0, 2.5fr);
  align-items: start;
}
.po-heading + .po-search,
.po-heading + .shortcuts,
.po-heading + .po-branch,
.po-heading + .task {
  margin-top: 14px;
}
.po-full {
  margin-top: 16px;
  width: 100%;
}
.po-heading > select {
  width: auto;
}
.po-count,
.po-pill,
.po-chips > span {
  padding: 4px 9px;
  font-size: 12px;
  line-height: 1.35;
  border-radius: 9px;
  background: var(--side);
  color: var(--muted);
}
.po-pill:not(.muted) {
  background: var(--green);
  color: var(--good);
}
.po-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 13px 0;
}
.po-role-tail {
  border-top: 1px solid var(--line);
  margin-top: 16px;
  padding-bottom: 0;
  font-size: 13px;
  color: var(--muted);
}
.task {
  padding: 13px 8px;
  gap: 12px;
}
.task b {
  font-size: 14px;
  font-weight: 550;
}
.task small {
  margin-top: 3px;
}
.task > svg {
  color: var(--muted);
  margin-left: auto;
}
.dot {
  background: var(--good);
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: none;
}
.shortcuts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.shortcuts a {
  display: flex;
  gap: 10px;
  align-items: center;
  border-radius: 12px;
  padding: 14px 12px;
  background: var(--side);
  font-size: 13px;
}
.po-empty {
  display: flex;
  min-height: 110px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  gap: 8px;
  color: var(--muted);
}
.todo .po-empty {
  min-height: 164px;
}
.po-empty svg {
  width: 24px;
  height: 24px;
  color: var(--good);
}
.po-branch {
  width: 100%;
  overflow-wrap: anywhere;
  text-align: left;
  padding: 11px 10px;
}
.po-branch small,
.po-branch span {
  margin-left: auto;
}
.po-branch.selected {
  background: var(--sel);
}
.po-branch svg,
.po-role-tail svg,
.po-expiry svg,
.po-locked svg {
  width: 15px;
  height: 15px;
  color: var(--muted);
}
.po-locked {
  font-size: 13px;
  padding: 8px 12px;
  color: var(--muted);
}
.po-smalllink {
  align-self: flex-start;
  font-size: 13px;
}
.po-meta {
  flex: 1;
  min-width: 140px;
}
.po-search {
  position: relative;
  flex: 1;
  min-width: min(180px, 100%);
}
.po-search svg {
  position: absolute;
  top: 50%;
  left: 12px;
  transform: translateY(-50%);
  width: 16px;
  color: var(--muted);
}
.po-search input[type='search'] {
  padding: 10px 12px 10px 38px;
  line-height: 1.4;
  font-size: 14px;
}
.po-audit {
  display: grid;
  grid-template-columns: minmax(135px, 1fr) minmax(0, 2fr) minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  padding: 14px 0;
  border-bottom: 1px solid var(--line);
  overflow-wrap: anywhere;
  font-size: 13px;
}
.po-audit:last-child {
  border: none;
}
.po-audit > span {
  text-align: right;
  color: var(--muted);
}
.po-alert {
  color: var(--warn);
  background: var(--tint);
  padding: 12px 16px;
  font-size: 13px;
  border-radius: 13px;
}
dl {
  display: grid;
  grid-template-columns: 90px auto;
  gap: 12px;
  font-size: 13px;
  padding: 14px 0;
}
dt {
  color: var(--muted);
}
dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.po-modal {
  margin: auto;
  height: auto;
  width: min(480px, 94vw);
  padding: 0;
  max-height: 90dvh;
  background: var(--paper);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 22px;
  overflow: hidden;
}
.po-modal.wide {
  width: min(690px, 94vw);
}
.po-modal form {
  height: auto;
  display: flex;
  flex-direction: column;
  max-height: 88dvh;
  padding: 0;
  overflow: hidden;
}
.po-modal form > .po-heading {
  padding: 16px 21px 12px;
  flex: none;
}
.po-modal .po-fields {
  padding: 6px 22px 14px;
  overflow: auto;
  overscroll-behavior: contain;
  font-size: 14px;
}
.po-modal .po-footer {
  justify-content: flex-end;
  border-top: 1px solid var(--line);
  padding: 14px 20px;
  flex: none;
}
.po-modal label {
  font-size: 13px;
  margin: 0 0 14px;
}
.po-modal label.checkbox {
  margin: 0;
}
.po-modal .po-choice {
  padding: 11px 0;
  border-bottom: 1px solid var(--line);
}
.po-modal .po-person,
.po-read {
  margin: 0 0 17px;
}
.po-two,
.po-three {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.po-three {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.po-group {
  display: grid;
  grid-template-columns: 100px minmax(0, 1fr);
  gap: 10px;
  align-items: start;
  border-bottom: 1px solid var(--line);
  padding: 13px 0;
}
.po-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.po-actions .checkbox input {
  flex: none;
}
.po-link {
  color: var(--muted);
  font-weight: 550;
  padding: 2px 0;
  justify-self: start;
}
@media (max-width: 960px) {
  .overview-body,
  .org-body {
    grid-template-columns: 1fr;
  }
  .metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .org-body .pi-card:first-child {
    max-height: 320px;
    overflow: auto;
  }
}
@media (max-width: 600px) {
  .portal {
    gap: 14px;
  }
  .overview h2 {
    font-size: 20px;
  }
  .overview time {
    display: none;
  }
  .metrics {
    gap: 10px;
  }
  .metric {
    padding: 14px;
  }
  .metric span {
    font-size: 12px;
    gap: 6px;
  }
  .shortcuts a {
    padding: 12px 10px;
    gap: 7px;
  }
  .po-audit {
    grid-template-columns: 1fr;
    gap: 5px;
  }
  .po-audit > span {
    text-align: left;
  }
  .po-heading > .po-search {
    flex-basis: 100%;
    max-width: 100%;
  }
  .po-modal .po-fields {
    padding: 3px 16px 12px;
  }
  .po-modal .po-two,
  .po-modal .po-three,
  .po-group {
    grid-template-columns: 1fr;
    gap: 0;
  }
  .po-actions {
    margin-top: 10px;
    gap: 12px;
  }
  .po-group label {
    font-size: 12px;
  }
  .po-modal form > .po-heading,
  .po-modal .po-footer {
    padding: 12px 15px;
  }
  .po-modal h2 {
    font-size: 17px;
  }
  .pi-list .po-meta {
    flex: 1 0 100%;
    order: 3;
  }
  .po-expiry {
    order: 4;
    flex-basis: 100%;
  }
}
</style>
