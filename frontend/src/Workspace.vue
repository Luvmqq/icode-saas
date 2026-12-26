<script setup lang="ts">
import { groups, visible, prefix, kinds, duties } from './menu'
import { can, beijing } from './api'
import { defineAsyncComponent, computed, onMounted, onUnmounted, ref, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { QrcodeSvg } from 'qrcode.vue'
import {
  PanelLeft,
  Building2,
  Layers3,
  Package,
  Users,
  ChartNoAxesColumn,
  LogOut,
  Plus,
  Search,
  ChevronRight,
  Check,
  ChevronDown,
  Menu,
  X,
  SlidersHorizontal,
  ArrowUpRight,
  ScanQrCode,
  Pencil,
  Archive,
  Trash2,
  RefreshCw,
  CircleAlert,
  Box,
  ArrowRight,
  Sun,
  Moon,
  Building,
} from '@lucide/vue'
import { api, me, roles, labels, notify, type Subscription, type Row, type User } from './api'
import Activation from './Activation.vue'
import Transfer from './Transfer.vue'
import ProductTransfer from './ProductTransfer.vue'
import Logo from './Logo.vue'
import QuotaView from './QuotaView.vue'

const origin = location.origin
const router = useRouter(),
  route = useRoute()
const user = me.value!
const admin = user.role === 'ADMIN',
  readOnly = user.kind === 'MAKER' && !can('product.write'),
  platform = user.role === 'PLATFORM'
const pages: Row = {
  tenants: ['企业管理', Building2, '开通企业', '管理企业资料、服务状态和订阅套餐。'],
  plans: ['套餐管理', Layers3, '新建套餐', '配置二维码和账号额度。已订阅企业保留原有权益。'],
  products: ['产品与二维码', Package, '新建产品', '管理产品档案及其关联的数字身份。'],
  members: ['员工管理', Users, '添加员工', '管理企业成员的角色和访问权限。'],
  subscription: ['订阅与用量', ChartNoAxesColumn, '', '查看当前套餐与各项资源的使用情况。'],
}
const page = String(route.params.page)
const all = computed(() => (me.value ? visible() : [])),
  entry = all.value.find((e) => e.key === page)!
const title = entry.title,
  [, icon, createLabel, description] = pages[page] || [title, null, '', entry.desc]
const finder = ref(''),
  base = prefix(user)
const nav = computed(() =>
  Object.keys(groups)
    .map((name) => ({
      name,
      links: all.value.filter((e) => e.group === name && (name + e.title).includes(finder.value.trim())),
    }))
    .filter((g) => g.links.length),
)
const component = pages[page]
  ? null
  : defineAsyncComponent(() =>
      page.startsWith('billing-')
        ? import('./Billing.vue')
        : page.startsWith('print-')
          ? import('./Printing.vue')
          : page === 'stocktake'
            ? import('./Stocktake.vue')
            : entry.permission === 'flow.read'
              ? import('./Flow.vue')
              : page === 'operations'
                ? import('./Operations.vue')
                : page === 'studio'
                  ? import('./Studio.vue')
                  : ['promotion', 'redeem'].includes(page)
                    ? import('./Campaign.vue')
                    : ['reports', 'dashboard'].includes(page)
                      ? import('./Reports.vue')
                      : import('./Portal.vue'),
    )
const invite = ref<Row>()
async function renew() {
  if (busy.value) return
  busy.value = true
  try {
    const data = await api('/v2/activation/tenants/' + selected.value.id + '/renew', 'POST')
    busy.value = false
    close()
    invite.value = data
  } catch (e) {
    warning.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
const refresh = ref(0)
const isOpen = (name: string) =>
  !!finder.value ||
  name === entry.group ||
  (localStorage.getItem('nav.' + name) ??
    (['订阅中心', '企业管理', '商业管理', '产品中心'].includes(name) ? 'yes' : 'no')) === 'yes'
function toggle(name: string, event: Event) {
  if (!finder.value)
    localStorage.setItem('nav.' + name, (event.target as HTMLDetailsElement).open ? 'yes' : 'no')
}
const side = ref(false),
  collapsed = ref(sessionStorage.getItem('pi.side') === 'closed'),
  dark = ref(document.documentElement.classList.contains('dark'))
const onPhone = () => matchMedia('(max-width: 850px)').matches
function setSidebar(open: boolean) {
  if (!onPhone()) {
    collapsed.value = !open
    sessionStorage.setItem('pi.side', open ? 'open' : 'closed')
    return
  }
  side.value = open
  nextTick(() => {
    const target = open ? 'aside button[aria-label="收起侧栏"]' : 'header .toggle'
    document.querySelector<HTMLElement>(target)?.focus({ preventScroll: true })
    if (open) document.querySelector('nav a.router-link-active')?.scrollIntoView({ block: 'nearest' })
  })
}
function keyboard(e: KeyboardEvent) {
  if (e.key === 'Escape' && side.value && !finder.value) setSidebar(false)
}
function resetDrawer() {
  if (!onPhone()) side.value = false
}
onMounted(() => {
  window.addEventListener('keydown', keyboard)
  window.addEventListener('resize', resetDrawer)
})
onUnmounted(() => {
  window.removeEventListener('keydown', keyboard)
  window.removeEventListener('resize', resetDrawer)
})
function theme() {
  dark.value = !dark.value
  document.documentElement.classList.toggle('dark', dark.value)
  localStorage.setItem('theme', dark.value ? 'dark' : 'light')
}
const items = ref<Row[]>([]),
  plans = ref<Row[]>([]),
  sub = ref<Subscription>(),
  current = ref<Subscription>()
const codes = ref<Row[]>([])
const batches = ref<Row[]>([])
const query = ref(''),
  status = ref(''),
  loading = ref(false),
  error = ref(''),
  busy = ref(false),
  warning = ref('')
const selected = ref<Row>({}),
  form = ref<Row>({}),
  mode = ref(''),
  dialog = ref<HTMLDialogElement>()
const path = platform ? '/platform/' + page : '/' + page
const editable = computed(
  () =>
    !(user.demoSession && ['members', 'tenants'].includes(page)) &&
    !!pages[page] &&
    (page !== 'products' || !readOnly) &&
    page !== 'subscription',
)
const list = computed(() =>
  items.value.filter(
    (i) =>
      (!status.value || String(Number(i.active)) === status.value) &&
      [i.name, i.username, i.code, i.sku, i.planName].some((s) =>
        s?.toLowerCase().includes(query.value.trim().toLowerCase()),
      ),
  ),
)
const cols: Row = {
  tenants: ['企业名称', '当前套餐', '二维码用量', '服务状态'],
  plans: ['套餐名称', '二维码', '管理员', '普通员工', '订阅企业', '状态'],
  members: ['员工', '角色', '账号状态'],
  products: ['产品名称', '产品编号', can('print.read') ? '基础码 / 单品' : '有效基础码', '创建日期'],
}
const caps: Row = { QR_CODE: 'qr', ADMIN_SEAT: 'admins', EMPLOYEE_SEAT: 'employees' }
const targets = computed(() => plans.value.filter((i) => i.active))
const chosen = computed(() => targets.value.find((i) => i.id === form.value.planId))
const quota = (r: string) => sub.value?.quotas.find((q) => q.resource === r)
const memberRoles = ['ADMIN', 'EDITOR', 'VIEWER']
const planFields = [
  ['qr', '二维码', 0],
  ['admins', '管理员席位', 1],
  ['employees', '普通员工席位', 0],
] as const
const fields: Row = {
  tenants: [
    ['name', '企业名称', 90],
    ['code', '企业编号', 32],
    ['contact', '联系人', 60],
    ['email', '联系邮箱', 120],
  ],
  products: [
    ['name', '产品名称', 90],
    ['sku', '产品编号', 48],
  ],
  members: [['name', '姓名', 60]],
  plans: [['name', '套餐名称', 60]],
}
const headings: Row = {
  info: '企业详情',
  change: '变更套餐',
  retire: '移除套餐',
  access: '管理权限',
  codes: '产品详情',
  void: '作废二维码',
  removeProduct: '删除产品',
}
const heading = computed(() =>
  mode.value === 'new'
    ? createLabel
    : mode.value === 'edit'
      ? page === 'plans'
        ? '编辑套餐'
        : page === 'products'
          ? '编辑产品'
          : '编辑企业'
      : headings[mode.value],
)
const date = (s: string) => beijing(s).slice(0, 10)
async function logout() {
  try {
    await api('/auth/logout', 'POST')
    me.value = undefined
    await router.replace('/login')
  } catch (e) {
    error.value = (e as Error).message
  }
}
function reloadProducts() {
  query.value = ''
  return load()
}
async function load() {
  if (component) {
    refresh.value++
    return
  }
  error.value = ''
  loading.value = true
  try {
    if (page !== 'subscription') items.value = await api<Row[]>(path)
    if (page === 'tenants') plans.value = await api<Row[]>('/platform/plans')
    if (admin) sub.value = await api<Subscription>('/subscription')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
  }
}
onMounted(() => {
  document.title = title + ' · iCode'
  load()
  document.querySelector('nav a.router-link-active')?.scrollIntoView({ block: 'nearest' })
})
let closePending = false
function close() {
  if (busy.value) {
    closePending = true
    return
  }
  closePending = false
  dialog.value?.close()
  mode.value = ''
  warning.value = ''
  form.value = {}
}
watch(busy, (inFlight) => {
  if (!inFlight && closePending) close()
})
async function open(kind: string, item: Row = {}) {
  if (busy.value) return
  selected.value = item
  form.value = {
    kind: 'MAKER',
    active: true,
    qr: 100,
    admins: 1,
    employees: 5,
    role: 'EDITOR',
    planId: targets.value[0]?.id,
    ...item,
  }
  if (kind === 'change' && !targets.value.some((t) => t.id === item.planId))
    form.value.planId = targets.value[0]?.id
  mode.value = kind
  warning.value = ''
  await nextTick()
  dialog.value?.showModal()
  dialog.value?.querySelector<HTMLElement>('input:not([type=checkbox]),select')?.focus()
  busy.value = true
  try {
    if (kind === 'info' || kind === 'change') {
      current.value = undefined
      current.value = await api<Subscription>(path + '/' + item.id + '/subscription')
    }
    if (kind === 'codes') {
      codes.value = []
      batches.value = []
      const [basic, printed] = await Promise.all([
        api<Row[]>(path + '/' + item.id + '/codes'),
        item.units > 0 ? api<Row[]>(path + '/' + item.id + '/batches') : Promise.resolve([]),
      ])
      codes.value = basic
      batches.value = printed
    }
  } catch (e) {
    warning.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
const codeToVoid = ref<Row>({})
function confirmVoid(c: Row) {
  codeToVoid.value = c
  mode.value = 'void'
  warning.value = ''
}
async function save() {
  if (busy.value) return
  busy.value = true
  warning.value = ''
  const f = form.value,
    id = selected.value.id,
    create = mode.value === 'new'
  let message = '变更已保存',
    stay = false
  try {
    if (mode.value === 'change') {
      await api(path + '/' + id + '/subscription', 'PUT', { planId: f.planId })
      message = '已应用套餐，原有用量已保留'
    } else if (mode.value === 'retire') {
      const result = await api(path + '/' + id, 'DELETE')
      message = result.retired ? '套餐已停售' : '套餐已删除'
    } else if (page === 'tenants') {
      const company = {
        kind: f.kind,
        name: f.name,
        code: f.code,
        contact: f.contact,
        email: f.email,
        active: f.active,
      }
      if (create) {
        if (f.invite) {
          invite.value = await api('/v2/activation/tenants', 'POST', {
            company,
            planId: f.planId,
            username: f.username,
          })
          message = '已创建待激活企业'
        } else {
          await api(path, 'POST', { company, planId: f.planId, username: f.username, password: f.password })
          message = '企业已开通'
        }
      } else await api(path + '/' + id, 'PATCH', company)
    } else if (page === 'plans') {
      const { name, active, qr, admins, employees } = f
      await api(path + (create ? '' : '/' + id), create ? 'POST' : 'PUT', {
        name,
        active,
        qr,
        admins,
        employees,
      })
      message = create ? '已创建套餐' : '套餐已更新，原订阅保持不变'
    } else if (page === 'members') {
      const { username, name, password, role, active } = f
      if (create) {
        await api(path, 'POST', { username, name, password, role })
        message = '已添加员工'
      } else {
        await api(path + '/' + id, 'PATCH', { active, role })
        if (f.username === user.username) {
          me.value = await api<User>('/auth/me')
          window.location.replace('/app/products')
          return
        }
      }
    } else if (mode.value === 'removeProduct') {
      await api(path + '/' + id, 'DELETE')
      message = '已删除产品'
    } else if (mode.value === 'edit') {
      await api(path + '/' + id, 'PUT', { name: f.name, sku: f.sku })
      if (
        query.value &&
        ![f.name, f.sku].some((v) => v.toLowerCase().includes(query.value.trim().toLowerCase()))
      )
        query.value = ''
      message = '已更新产品'
    } else if (create) {
      await api(path, 'POST', { name: f.name, sku: f.sku })
      query.value = ''
      message = '已创建产品'
    } else {
      if (mode.value === 'void') await api('/codes/' + codeToVoid.value.id + '/void', 'POST')
      else await api(path + '/' + id + '/codes', 'POST')
      stay = true
      mode.value = 'codes'
      codes.value = await api<Row[]>(path + '/' + id + '/codes')
    }
    if (!stay) {
      busy.value = false
      close()
      notify(message)
    }
    await load()
  } catch (e) {
    warning.value = (e as Error).message
    const field = (e as Row).field?.split('.').pop()
    if (field) dialog.value?.querySelector<HTMLElement>('[name="' + field + '"]')?.focus()
    if (admin) sub.value = await api<Subscription>('/subscription').catch(() => sub.value)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="app" :class="{ collapsed, expanded: side }">
    <div v-if="side" class="shade" @click="setSidebar(false)"></div>
    <aside aria-label="导航栏">
      <div class="line brand">
        <Logo /><button class="icon" aria-label="收起侧栏" @click="setSidebar(false)">
          <PanelLeft />
        </button>
      </div>
      <div class="org">
        <span class="tile"><Building /></span>
        <div>
          <b>{{ user.tenant }}</b
          ><small>{{ kinds[user.kind] }}工作空间{{ user.demoSession ? ' · 演示' : '' }}</small>
        </div>
      </div>
      <div class="menu-search">
        <Search /><input v-model="finder" placeholder="搜索菜单" type="search" aria-label="搜索菜单" />
      </div>
      <nav
        class="tree"
        aria-label="功能菜单"
        @click="
          (e) => {
            if (side && (e.target as Element).closest('a')) setSidebar(false)
          }
        "
      >
        <template v-for="g in nav" :key="g.name">
          <RouterLink v-if="g.name === '工作台'" :to="base + 'home'"
            ><component :is="groups[g.name]" />{{ g.links[0].title }}</RouterLink
          >
          <details v-else :open="isOpen(g.name)" @toggle="toggle(g.name, $event)">
            <summary><component :is="groups[g.name]" />{{ g.name }}<ChevronDown /></summary>
            <RouterLink v-for="e in g.links" :key="e.key" :to="base + e.key">{{ e.title }}</RouterLink>
          </details>
        </template>
        <small v-if="!nav.length">没有匹配的菜单</small>
      </nav>
      <button class="theme" @click="theme">
        <component :is="dark ? Sun : Moon" />{{ dark ? '浅色外观' : '深色外观' }}
      </button>
      <div class="profile">
        <span class="avatar">{{ user.name[0] }}</span>
        <div>
          <b>{{ user.name }}</b
          ><small>{{
            user.owner ? '平台所有者' : platform ? duties[user.duty] : user.job || roles[user.role]
          }}</small>
        </div>
        <button class="icon" title="退出登录" aria-label="退出登录" @click="logout"><LogOut /></button>
      </div>
    </aside>
    <main :inert="side">
      <header :class="{ demo: user.demoSession }">
        <button class="icon toggle" @click="setSidebar(true)" aria-label="展开侧栏" :aria-expanded="side">
          <Menu />
        </button>
        <span>{{ user.tenant }}</span
        ><ChevronRight /><span class="crumb" v-if="entry.group !== title">{{ entry.group }}　/</span
        >{{ title }}
        <button v-if="user.demoSession" class="link demo-switch" @click="logout">切换角色</button>
        <button class="icon" aria-label="刷新数据" title="刷新数据" @click="load" :disabled="loading">
          <RefreshCw />
        </button>
      </header>
      <section :class="{ reading: page === 'subscription' }">
        <div class="line title">
          <h1>{{ title }}</h1>
          <button v-if="editable" class="primary" @click="open('new')"><Plus />{{ createLabel }}</button>
        </div>
        <p v-if="description" class="sub">{{ description }}</p>
        <p
          class="sub"
          v-if="
            user.demoSession &&
            ['staff', 'menus', 'roles', 'organization', 'members', 'tenants', 'operations'].includes(page)
          "
        >
          演示身份可查看资料，账号、权限及系统设置需使用密码登录后修改。
        </p>
        <div v-if="component" class="module"><component :is="component" :page="page" :key="refresh" /></div>
        <template v-else>
          <ProductTransfer v-if="page === 'products'" :rows="list" @done="reloadProducts" />
          <Transfer v-if="page === 'members' && admin && !user.demoSession" />
          <div class="quick" v-if="page === 'products' && can('print.read')">
            <RouterLink to="/app/print-batches">生产批次 <ArrowUpRight /></RouterLink
            ><RouterLink to="/app/print-jobs">批量制码与打印 <ArrowUpRight /></RouterLink>
          </div>
          <div v-if="error" class="error" role="alert">{{ error }} <button @click="load">重试</button></div>
          <template v-else-if="page === 'subscription'">
            <QuotaView v-if="sub" :sub="sub" />
            <p v-else>正在加载订阅…</p>
          </template>
          <template v-else>
            <div class="tools">
              <div class="search">
                <Search /><input
                  v-model="query"
                  :placeholder="
                    '搜索' +
                    (
                      {
                        members: '姓名或账号',
                        products: '产品或编号',
                        tenants: '企业或编号',
                        plans: '套餐名称',
                      } as Row
                    )[page]
                  "
                  aria-label="搜索"
                /><button v-if="query" class="icon" aria-label="清空" @click="query = ''"><X /></button>
              </div>
              <label v-if="page === 'tenants' || page === 'members' || page === 'plans'" class="filter">
                <SlidersHorizontal /><select v-model="status" aria-label="筛选状态">
                  <option value="">全部状态</option>
                  <option value="1">{{ page === 'plans' ? '在售' : '启用' }}</option>
                  <option value="0">{{ page === 'plans' ? '停售' : '停用' }}</option></select
                ><ChevronDown />
              </label>
              <RouterLink v-if="admin && sub" class="usage" to="/app/subscription">
                <template v-if="page === 'products'"
                  >基础码 {{ quota('QR_CODE')?.used }} / {{ quota('QR_CODE')?.cap }}</template
                >
                <template v-else
                  >普通席位 {{ quota('EMPLOYEE_SEAT')?.used }} / {{ quota('EMPLOYEE_SEAT')?.cap }}</template
                >
                <ArrowUpRight />
              </RouterLink>
            </div>
            <div class="data" :class="page">
              <div class="tr th">
                <span v-for="c in cols[page]" :key="c">{{ c }}</span
                ><span>操作</span>
              </div>
              <div class="empty" v-if="!list.length">
                <component :is="icon" />{{
                  loading ? '正在加载…' : query || status ? '没有匹配的结果' : '暂无数据'
                }}
              </div>
              <div v-for="i in list" :key="i.id" class="tr">
                <div class="identity">
                  <span
                    v-if="page === 'tenants' || page === 'members'"
                    class="initial"
                    :class="'t' + (i.id % 4)"
                    >{{ i.name[0] }}</span
                  >
                  <span v-else class="tile"><component :is="page === 'plans' ? Layers3 : Box" /></span>
                  <div>
                    <b>{{ i.name }}</b
                    ><small v-if="i.code || i.username"
                      >{{ i.kind ? kinds[i.kind] + ' · ' : '' }}{{ i.code || i.username }}</small
                    >
                  </div>
                </div>
                <template v-if="page === 'tenants'">
                  <span data-label="当前套餐">{{ i.planName }}</span>
                  <div data-label="二维码用量" class="meter">
                    <span>{{ i.qrUsed }} / {{ i.qrCap }}</span>
                    <div class="track">
                      <i
                        :class="{ over: i.qrUsed > i.qrCap }"
                        :style="{ width: Math.min(100, (100 * i.qrUsed) / (i.qrCap || 1)) + '%' }"
                      ></i>
                    </div>
                  </div>
                </template>
                <template v-if="page === 'plans'">
                  <span data-label="二维码">{{ i.qr }}</span
                  ><span data-label="管理员">{{ i.admins }}</span>
                  <span data-label="普通员工">{{ i.employees }}</span
                  ><span data-label="订阅企业">{{ i.subscribers }}</span>
                </template>
                <span v-if="page === 'members'" data-label="角色">{{ roles[i.role] }}</span>
                <template v-if="page === 'products'">
                  <span data-label="产品编号" class="mono">{{ i.sku }}</span>
                  <span :data-label="i.units != null ? '基础码 / 单品' : '有效基础码'"
                    ><ScanQrCode :size="15" /> {{ i.codes
                    }}<template v-if="i.units != null"> / {{ i.units }}</template></span
                  >
                  <span data-label="创建日期" class="muted">{{ date(i.createdAt) }}</span>
                </template>
                <span v-else class="tag" :class="{ ok: i.active }">{{
                  page === 'plans'
                    ? i.active
                      ? '在售'
                      : '停售'
                    : i.pending_activation
                      ? '待激活'
                      : i.active
                        ? '启用'
                        : '停用'
                }}</span>
                <div class="actions">
                  <template v-if="page === 'plans'">
                    <button class="icon" title="编辑套餐" aria-label="编辑套餐" @click="open('edit', i)">
                      <Pencil />
                    </button>
                    <button
                      v-if="!i.used || i.active"
                      class="icon"
                      :title="i.used ? '停售' : '删除'"
                      :aria-label="i.used ? '停售' : '删除'"
                      @click="open('retire', i)"
                    >
                      <component :is="i.used ? Archive : Trash2" />
                    </button>
                  </template>
                  <template v-if="page === 'products' && !readOnly">
                    <button class="icon" title="编辑产品" aria-label="编辑产品" @click="open('edit', i)">
                      <Pencil />
                    </button>
                    <button
                      v-if="admin"
                      class="icon"
                      title="删除产品"
                      aria-label="删除产品"
                      @click="open('removeProduct', i)"
                    >
                      <Trash2 />
                    </button>
                  </template>
                  <button
                    v-if="page !== 'plans' && !(user.demoSession && page === 'members')"
                    class="link"
                    @click="open(page === 'products' ? 'codes' : page === 'tenants' ? 'info' : 'access', i)"
                  >
                    {{ page === 'products' ? '查看二维码' : page === 'tenants' ? '管理' : '权限设置'
                    }}<ChevronRight />
                  </button>
                </div>
              </div>
            </div>
            <div class="foot">共 {{ list.length }} 条记录</div>
          </template>
        </template>
      </section>
    </main>

    <Activation v-if="invite" :invite="invite" @close="invite = undefined" />
    <dialog ref="dialog" @cancel.prevent="close" @click.self="close" aria-labelledby="sheet-title">
      <form @submit.prevent="save" v-if="mode">
        <div class="line sheet-head">
          <h2 id="sheet-title">{{ heading }}</h2>
          <button type="button" class="icon" aria-label="关闭" @click="close"><X /></button>
        </div>
        <div class="body">
          <template v-if="mode === 'info'">
            <div class="line">
              <h3>{{ selected.name }}</h3>
              <button type="button" v-if="!user.demoSession" class="outline" @click="open('edit', selected)">
                <Pencil />编辑企业
              </button>
            </div>
            <p>{{ selected.code }} · {{ selected.active ? '服务已启用' : '服务已停用' }}</p>
            <button
              v-if="selected.pending_activation && !user.demoSession"
              type="button"
              class="outline"
              @click="renew"
              :disabled="busy"
            >
              重新生成激活链接
            </button>
            <p>{{ selected.contact }}　{{ selected.email }}</p>
            <QuotaView v-if="current" :sub="current" />
          </template>
          <template v-else-if="mode === 'change'">
            <h3>{{ selected.name }}</h3>
            <p>已用资源将保留。选择原套餐可重新应用最新额度。</p>
            <label
              >目标套餐<select required v-model="form.planId">
                <option v-for="p in targets" :key="p.id" :value="p.id">{{ p.name }}</option>
              </select></label
            >
            <template v-if="current && chosen">
              <div class="compare muted">
                <span>资源</span><span>已用</span><span>原额度</span><span>新额度</span>
              </div>
              <div
                v-for="q in current.quotas"
                :key="q.resource"
                class="compare"
                :class="{ danger: q.used > chosen[caps[q.resource]] }"
              >
                <span>{{ labels[q.resource] }}</span
                ><span>{{ q.used }}</span
                ><span>{{ q.cap }}</span
                ><b>{{ chosen[caps[q.resource]] }}</b>
              </div>
              <p class="error" v-if="current.quotas.some((q) => q.used > chosen![caps[q.resource]])">
                变更后部分资源将超额。已有数据仍可使用，超额资源暂停新增。
              </p>
            </template>
            <p v-if="!targets.length">请先创建在售套餐。</p>
          </template>
          <template v-else-if="mode === 'removeProduct'">
            <h3>确认删除「{{ selected.name }}」？</h3>
            <p>{{ selected.sku }} · 仅未关联业务记录的产品可以删除，删除后无法恢复。</p>
          </template>
          <template v-else-if="mode === 'retire'">
            <h3>{{ form.used ? '停售' : '删除' }}「{{ form.name }}」？</h3>
            <p>
              {{
                form.used
                  ? '已订阅的企业仍可使用原有额度，新客户将无法选择该套餐。'
                  : '此套餐尚未被使用，删除后无法恢复。'
              }}
            </p>
          </template>
          <template v-else-if="mode === 'codes'">
            <h3>{{ selected.name }}</h3>
            <p>{{ selected.sku }}</p>
            <template v-if="batches.length">
              <h4>已激活单品 · {{ selected.units }} 件</h4>
              <details v-for="b in batches" :key="b.batchNo" class="code-preview">
                <summary>
                  <Package /><span
                    ><b>{{ b.batchNo }}</b
                    ><small>{{ b.units }} 件 · 查看外码示例</small></span
                  ><ChevronDown />
                </summary>
                <div class="qr-print">
                  <QrcodeSvg
                    :value="origin + '/s/' + b.token"
                    :margin="4"
                    :size="168"
                    level="M"
                    role="img"
                    :aria-label="b.batchNo + ' 单品外码'"
                  />
                  <p>
                    <a class="link" :href="'/s/' + b.token" target="_blank" rel="noopener noreferrer"
                      >打开消费者页面（计入扫码）</a
                    >
                  </p>
                </div>
              </details>
            </template>
            <h4 class="basic-heading">基础二维码</h4>
            <p v-if="sub">企业用量 {{ quota('QR_CODE')?.used }} / {{ quota('QR_CODE')?.cap }}</p>
            <div class="empty" v-if="!codes.length && !busy"><ScanQrCode />暂无基础二维码</div>
            <details v-for="c in codes" :key="c.id" class="code-preview">
              <summary>
                <ScanQrCode /><span
                  ><b class="mono">{{ c.token }}</b
                  ><small>{{ date(c.createdAt) }} · {{ c.active ? '有效' : '已作废' }}</small></span
                ><ChevronDown />
              </summary>
              <div v-if="c.active" class="qr-print">
                <QrcodeSvg
                  :value="origin + '/s/' + c.token"
                  :margin="4"
                  :size="168"
                  level="M"
                  role="img"
                  :aria-label="'二维码 ' + c.token"
                />
                <p>扫码查看产品资料。批量标签与营销请使用印刷工单。</p>
              </div>
              <p v-else>该码已作废，不占用额度。</p>
              <button type="button" class="link danger" v-if="admin && c.active" @click="confirmVoid(c)">
                作废
              </button>
            </details>
          </template>
          <template v-else-if="mode === 'void'">
            <h3>确认作废 {{ codeToVoid.token }}？</h3>
            <p>该码将失效并释放一个额度。此操作无法撤销。</p>
          </template>
          <template v-else>
            <template v-if="mode !== 'access'">
              <label v-for="[key, label, max] in fields[page]" :key="key"
                >{{ label }}
                <input
                  required
                  :name="key"
                  :maxlength="max"
                  :type="key === 'email' ? 'email' : 'text'"
                  :pattern="key === 'code' ? '[A-Za-z0-9_\\-]{2,32}' : undefined"
                  v-model.trim="form[key]"
                  :placeholder="key === 'code' ? '2–32 位字母、数字、短横线或下划线' : '请输入' + label"
                />
              </label>
            </template>
            <template v-if="page === 'plans'">
              <label v-for="[key, label, min] in planFields" :key="key"
                >{{ label
                }}<input
                  type="number"
                  :name="key"
                  required
                  :min="min"
                  max="2147483647"
                  v-model.number="form[key]"
              /></label>
              <p>已订阅企业将保留原有额度。管理员至少 1 席。</p>
            </template>
            <template v-if="page === 'tenants' && mode === 'new'">
              <div class="kind-choice">
                <button
                  type="button"
                  :class="{ outline: form.kind === k }"
                  v-for="k in ['MAKER', 'DEALER', 'STORE']"
                  :key="k"
                  @click="form.kind = k"
                >
                  {{ kinds[k] }}
                </button>
              </div>
              <label
                >订阅套餐<select v-model="form.planId" required>
                  <option v-for="p in targets" :key="p.id" :value="p.id">{{ p.name }}</option>
                </select></label
              >
              <p v-if="!targets.length">请先创建在售套餐。</p>
            </template>
            <template v-if="mode === 'new' && (page === 'tenants' || page === 'members')">
              <label
                >{{ page === 'tenants' ? '初始管理员账号' : '登录账号'
                }}<input
                  required
                  name="username"
                  v-model.trim="form.username"
                  pattern="[a-zA-Z0-9_.\-]{3,48}"
                  placeholder="3–48 位字母、数字或 . _ -"
                  autocomplete="off"
              /></label>
              <label class="checkbox" v-if="page === 'tenants'"
                ><input type="checkbox" v-model="form.invite" />由企业管理员通过一次性链接设置密码</label
              >
              <label v-if="!form.invite"
                >初始密码<input
                  required
                  v-model="form.password"
                  type="password"
                  name="password"
                  minlength="8"
                  maxlength="60"
                  autocomplete="new-password"
                  placeholder="至少 8 位"
              /></label>
            </template>
            <template v-if="page === 'members'">
              <h3 v-if="mode === 'access'">{{ form.name }} · {{ form.username }}</h3>
              <label
                >员工角色<select v-model="form.role">
                  <option v-for="r in memberRoles" :key="r" :value="r">{{ roles[r] }}</option>
                </select></label
              >
              <p v-if="sub">
                管理员 {{ quota('ADMIN_SEAT')?.used }} / {{ quota('ADMIN_SEAT')?.cap }} 席　普通员工
                {{ quota('EMPLOYEE_SEAT')?.used }} / {{ quota('EMPLOYEE_SEAT')?.cap }} 席
              </p>
            </template>
            <label
              v-if="page === 'plans' || (mode === 'edit' && page === 'tenants') || mode === 'access'"
              class="checkbox"
            >
              <input v-model="form.active" type="checkbox" />{{
                page === 'plans' ? '上架销售' : page === 'tenants' ? '启用企业服务' : '启用账号'
              }}
            </label>
          </template>
        </div>
        <div v-if="warning" class="error" role="alert"><CircleAlert />{{ warning }}</div>
        <div class="sheet-foot">
          <button
            type="button"
            class="outline"
            @click="mode === 'void' ? ((mode = 'codes'), (warning = '')) : close()"
          >
            {{ mode === 'info' || mode === 'codes' ? '关闭' : '取消' }}
          </button>
          <button type="button" class="primary" v-if="mode === 'info'" @click="open('change', selected)">
            变更套餐<ArrowRight />
          </button>
          <button
            v-else-if="mode !== 'codes' || !readOnly"
            class="primary"
            :class="{ destructive: ['retire', 'void', 'removeProduct'].includes(mode) }"
            :disabled="busy || (mode === 'change' && (!chosen || !current))"
          >
            <component :is="mode === 'codes' ? Plus : Check" />
            {{
              busy
                ? '处理中…'
                : mode === 'codes'
                  ? '生成二维码'
                  : mode === 'removeProduct'
                    ? '确认删除'
                    : mode === 'retire'
                      ? form.used
                        ? '确认停售'
                        : '确认删除'
                      : mode === 'void'
                        ? '确认作废'
                        : mode === 'new'
                          ? createLabel
                          : mode === 'change'
                            ? '确认变更'
                            : '保存'
            }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>
<style scoped>
.demo-switch {
  margin-left: auto;
  white-space: nowrap;
  font-size: 13px;
  flex: none;
}
header .demo-switch + .icon {
  margin-left: 0;
}
header.demo .icon {
  flex-shrink: 0;
}
@media (max-width: 420px) {
  header.demo > span,
  header.demo > svg {
    display: none;
  }
}
</style>
