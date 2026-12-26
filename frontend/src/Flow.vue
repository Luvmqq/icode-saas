<script setup lang="ts">
import { computed, ref, reactive, watch } from 'vue'
import {
  ArrowRight,
  Box,
  Check,
  ChevronDown,
  Copy,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Truck,
  TriangleAlert,
  X,
} from '@lucide/vue'
import { api, beijing, me, can, notify, type Row } from './api'
import Grid from './flowTable.vue'
import Scan from './flowScan.vue'
const props = defineProps<{ page: string }>()
const base = '/v2/flow'
const my = computed(() => Number(me.value?.tenantId))
const write = computed(() => can('flow.write'))
const approve = computed(() => can('flow.approve'))
const init = () => ({
  tenant: {} as Row,
  warehouses: [] as Row[],
  shops: [] as Row[],
  partners: [] as Row[],
  products: [] as Row[],
  batches: [] as Row[],
})
const ctx = ref(init())
const mine = computed(() => ctx.value.warehouses.filter((w) => w.tenant_id === my.value))
const defaultWarehouse = computed(
  () => [...mine.value].sort((a, b) => (b.available || 0) - (a.available || 0))[0]?.id || 0,
)
const customers = computed(() =>
  ctx.value.partners.filter((p) => p.maker_id === my.value && p.state === 'ACTIVE'),
)
const ready = ref(false),
  busy = ref(false),
  error = ref('')
const items = ref<Row[]>([]),
  lists = ref<Row[]>([]),
  labels = ref<Row[]>([]),
  lines = ref<Row[]>([])
const policies = ref<Row[]>([]),
  warnings = ref<Row[]>([]),
  trace = ref<Row>({})
const selected = ref<Row>(),
  answer = ref<Row>(),
  msg = ref('')
const pick = ref('')
const warehouse = ref(0),
  target = ref(0),
  term = ref(''),
  stateFilter = ref(''),
  after = ref(0)
const codes = ref(''),
  parent = ref(''),
  note = ref(''),
  mode = ref('pack'),
  shipMode = ref('SHIP'),
  receiveMode = ref('RECEIVED')
const form = reactive({
  name: '',
  region: '',
  contact: '',
  code: '',
  shopId: 0,
  shop: false,
  batchId: 0,
  notice: '',
  dealerId: 0,
  productId: 0,
  threshold: 3,
  hours: 24,
  policy: 'APPROVE',
})
const shipModes = computed(() => {
  const upstream = ctx.value.partners.some(
    (p) => p.dealer_id === my.value && ['ACTIVE', 'ENDED'].includes(p.state),
  )
  return [
    customers.value.length ? 'SHIP' : '',
    upstream ? 'RETURN' : '',
    mine.value.length > 1 ? 'TRANSFER' : '',
  ].filter(Boolean)
})
const packingModes = computed<Record<string, string>>(
  () =>
    ({
      pack: '装箱 / 组托',
      unpack: '拆箱 / 拆托',
      ...(ctx.value.tenant.kind === 'MAKER' ? { inbound: '生产入库' } : {}),
    }) as Record<string, string>,
)
const recordFilter = ref('')
const shipList = computed(() =>
  lists.value.filter((s) => !recordFilter.value || s.state === recordFilter.value),
)
const traceBatches = computed(() => {
  const groups = new Map<string, Row>()
  for (const row of [...items.value].reverse()) {
    const key = row.manufacturer + '-' + row.batch_no + '-' + row.name
    if (!groups.has(key)) groups.set(key, row)
  }
  return [...groups.values()].slice(0, 8)
})
function traceSearch(value: string) {
  term.value = value
  query()
}
function setWarehouse() {
  parent.value = codes.value = note.value = ''
  query()
}
function selectStock(row: Row, column: string, token: string) {
  if (!write.value || row.writable === false) {
    copy(token)
    return
  }
  if (!warehouse.value) {
    warehouse.value = row.warehouse_id
    query()
  }
  if (row.warehouse_id !== warehouse.value) {
    notify('请选择同一仓库的标签')
    return
  }
  if (props.page === 'packing' && mode.value === 'inbound') {
    notify('该商品已入库，请选用待入库单品')
    return
  }
  if (
    row.state !== 'AVAILABLE' &&
    !(row.state === 'CHECK' && (mode.value === 'unpack' || shipMode.value === 'RETURN'))
  ) {
    notify('当前商品' + text(row.state) + '，不能加入清单')
    return
  }
  if (row.recalled && mode.value !== 'unpack' && shipMode.value !== 'RETURN') {
    notify('该批次正在召回，仅可拆包或退回供货方')
    return
  }
  if (column === 'token' && row.pallet && props.page === 'stock') {
    notify('该单品仍在托盘中，请先拆托')
    return
  }
  add(token)
}
function shipmentLabel(line: Row, column: string, value: string) {
  if (props.page !== 'receiving' || !write.value || line.canReceive === false || line.state !== 'TRANSIT') {
    copy(value)
    return
  }
  if (column !== 'token' && (receiveMode.value !== 'RECEIVED' || selected.value?.scanRequired)) {
    notify('请逐件选择有验收权限的单品')
    return
  }
  add(value)
}
const destinations = computed(() =>
  ctx.value.warehouses.filter((w) => {
    if (shipMode.value === 'TRANSFER') return w.tenant_id === my.value && w.id !== warehouse.value
    if (shipMode.value === 'RETURN')
      return ctx.value.partners.some(
        (p) =>
          p.maker_id === w.tenant_id && p.dealer_id === my.value && ['ACTIVE', 'ENDED'].includes(p.state),
      )
    return customers.value.some((p) => p.dealer_id === w.tenant_id)
  }),
)
const shipmentColumns = computed(() => ({
  id: '单号',
  kind: '业务',
  [props.page === 'receiving' ? 'sender' : 'receiver']: props.page === 'receiving' ? '发货方' : '收货方',
  manufacturer: '货主',
  total: '件数',
  state: '状态',
  created_at: '时间',
}))
const cards = computed(() => {
  if (props.page === 'stock')
    return [
      ['当前列表', items.value.length],
      ['可售', items.value.filter((i) => i.state === 'AVAILABLE' && !i.recalled).length],
      ['在途', items.value.filter((i) => i.state === 'TRANSIT').length],
      ['待检', items.value.filter((i) => i.state === 'CHECK').length],
    ]
  if (props.page === 'receiving' || props.page === 'shipping')
    return [
      ['单据', lists.value.length],
      ['在途件数', lists.value.reduce((s, i) => s + (+i.TRANSIT || 0), 0)],
      ['已签收件数', lists.value.reduce((s, i) => s + (+i.RECEIVED || 0) + (+i.CHECK || 0), 0)],
      ['待核短少', lists.value.reduce((s, i) => s + (+i.SHORT || 0), 0)],
    ]
  return []
})
const tags: Record<string, string> = {
  AVAILABLE: '可售',
  SOLD: '已售',
  CHECK: '待检',
  HELD: '待放行',
  TRANSIT: '在途',
  RETURNED: '已返运',
  ACTIVE: '有效',
  ENDED: '已终止',
  INVITED: '待确认',
  DECLINED: '已谢绝',
  SHORT: '短少',
  REFUSED: '拒收',
  DISABLED: '已停用',
  SCRAPPED: '报废',
  LOST: '已报损',
  COUNT_HOLD: '盘点隔离',
  COUNT_LOST: '已盘亏',
  RETURN: '退货',
  REPLACE: '补发',
  SHIP: '发货',
  TRANSFER: '调拨',
  RECEIVED: '签收',
  DONE: '已完成',
  EXCEPTION: '有差异',
  PENDING: '待审批',
  APPROVED: '已批准',
  DENIED: '已拒绝',
  CANCELLED: '已撤销',
  OPEN: '待处理',
  CLOSED: '已办结',
  VIOLATION: '确认违规',
  APPROVE: '审批放行',
  BLOCK: '拦截',
  WARN: '预警',
  UNIT: '单品',
  BATCH: '生产批次',
  CARTON: '箱标',
  PALLET: '托盘',
  REPLACED: '已换码',
  VOID: '已作废',
  RECALL: '召回隔离',
  PASS: '检验合格',
  SCRAP: '检验报废',
  RECEIVE: '补收入库',
  LOSS: '确认报损',
  BACK: '返运入库',
}
function text(key: string) {
  return tags[key] || key || '—'
}
function date(v: string) {
  return v ? beijing(v) : '—'
}
function count(value: string) {
  return [...new Set(value.split(/[\s,，；;]+/).filter(Boolean))].length
}
function add(token: string) {
  if (token)
    codes.value = Array.from(new Set([...codes.value.trim().split(/[\s,，；;]+/), token]))
      .filter(Boolean)
      .join('\n')
}
async function copy(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    notify('已复制标签码')
  } catch {
    window.prompt('复制标签码', value)
  }
}
let version = 0
async function load(restore = false) {
  const id = ++version,
    p = props.page
  ready.value = false
  error.value = ''
  try {
    const c = await api<ReturnType<typeof init>>(base + '/context')
    if (version !== id) return
    ctx.value = c
    if (p === 'shipping' && !shipModes.value.includes(shipMode.value))
      shipMode.value = shipModes.value[0] || 'SHIP'
    if (!restore || (warehouse.value && !mine.value.some((w) => w.id === warehouse.value)))
      warehouse.value = p === 'stock' ? 0 : defaultWarehouse.value
    if (!restore) {
      form.batchId = c.batches[0]?.id || 0
      form.dealerId = customers.value[0]?.dealer_id || 0
    }
    const get = (path: string) => api<Row[]>(base + path)
    if (p === 'packing' || p === 'shipping' || p === 'stock') {
      const [ss, ll] = await Promise.all([
        get(
          '/stock?' +
            new URLSearchParams({
              q: term.value,
              warehouse: String(warehouse.value),
              state: stateFilter.value,
              after: String(after.value),
            }),
        ),
        p === 'packing' ? get('/labels?q=' + encodeURIComponent(term.value)) : [],
      ])
      if (version !== id) return
      items.value = ss
      labels.value = ll
    }
    if (p === 'shipping' || p === 'receiving' || p === 'returns' || p === 'recall') {
      const rows = await get(
        p === 'returns'
          ? '/cases'
          : p === 'recall'
            ? '/recalls'
            : '/shipments?inbound=' + (p === 'receiving'),
      )
      if (version !== id) return
      lists.value = rows
    }
    if (p === 'regions') {
      const [data, arrivals] = await Promise.all([
        api(base + '/regions'),
        c.tenant.kind === 'STORE' ? get('/shipments?inbound=true') : Promise.resolve([]),
      ])
      if (version !== id) return
      lists.value = arrivals
        .filter((s) => s.receiver_id === my.value && s.kind === 'SHIP')
        .slice(0, 20)
        .map((s) => ({ ...s, warehouseName: mine.value.find((w) => w.id === s.destination_id)?.name || '—' }))
      policies.value = data.policies
      warnings.value = data.warnings
    }
    if (p === 'tracking' && !term.value) {
      const recent = await get('/stock?recent=true')
      if (version !== id) return
      items.value = recent
    }
    if (p === 'tracking' && term.value) {
      const data = await api(base + '/trace?q=' + encodeURIComponent(term.value) + '&after=' + after.value)
      if (version !== id) return
      trace.value = data
    }
  } catch (e: any) {
    if (version === id) error.value = e.message
  } finally {
    if (version === id) ready.value = true
  }
}
watch(
  () => props.page,
  () => {
    items.value = []
    lists.value = []
    labels.value = []
    selected.value = undefined
    answer.value = undefined
    recordFilter.value = ''
    trace.value = {}
    codes.value = parent.value = note.value = term.value = stateFilter.value = ''
    target.value = after.value = 0
    mode.value = props.page === 'stock' ? 'sale' : 'pack'
    receiveMode.value = 'RECEIVED'
    shipMode.value = 'SHIP'
    form.name = form.code = form.region = form.contact = form.notice = ''
    form.shop = false
    form.shopId = 0
    load()
  },
  { immediate: true },
)
watch(destinations, (d) => {
  if (!d.some((w) => w.id === target.value)) target.value = d[0]?.id || 0
})
async function send(path: string, body: Row = {}, success = '操作成功') {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await api(base + path, 'POST', body)
    const extra = result?.count ? ' · ' + result.count + ' 件' : ''
    notify(result?.state === 'HELD' ? '跨区订单已提交，等待厂家批准' : success + extra)
    selected.value = undefined
    answer.value = undefined
    codes.value = note.value = parent.value = pick.value = msg.value = ''
    form.name = form.code = form.region = form.contact = form.notice = ''
    await load(true)
  } catch (e: any) {
    error.value = e.message
    notify(e.message)
  } finally {
    busy.value = false
  }
}
function partner(item: Row, action: string) {
  if (action === 'END' && !confirm('终止后不能新增采购，已购商品可继续售完。确认终止该合作？')) return
  send(
    '/partners/' + item.id,
    { action, shareName: !!item.share_name, shareContact: !!item.share_contact },
    '合作已更新',
  )
}
function move() {
  if (!codes.value.trim()) {
    notify('请先扫描标签或从库存列表选择')
    return
  }
  send(
    '/' + mode.value,
    { codes: codes.value, parent: parent.value, warehouseId: warehouse.value, note: note.value },
    '库存已更新',
  )
}
function dispatch() {
  if (!target.value || !warehouse.value || !codes.value.trim()) {
    notify('请选择仓库并扫描发货标签')
    return
  }
  send(
    '/shipments',
    {
      warehouseId: warehouse.value,
      destinationId: target.value,
      codes: codes.value,
      kind: shipMode.value,
      note: note.value,
    },
    '单据已提交',
  )
}
async function detail(row: Row) {
  try {
    lines.value = await api(base + '/shipments/' + row.id)
    selected.value = row
    receiveMode.value = 'RECEIVED'
    codes.value = note.value = ''
    document.querySelector('.flow-pane')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  } catch (e: any) {
    notify(e.message)
  }
}
function receive() {
  if (!selected.value) return
  if (!codes.value.trim() && selected.value.scanRequired) {
    notify('仅可验收部分单品，请选择对应标签')
    return
  }
  if (!codes.value.trim() && !confirm('确认签收本单内全部剩余商品？')) return
  send(
    '/shipments/' + selected.value.id + '/receive',
    { codes: codes.value, state: receiveMode.value, reason: note.value },
    '验收记录已保存',
  )
}
function actions(r: Row): string[] {
  if (r.state !== 'OPEN') return []
  if (r.kind === 'CHECK' && r.holder_id === my.value) return ['PASS', 'SCRAP']
  if (r.sender_id === my.value)
    return r.kind === 'SHORT' ? ['REPLACE', 'LOSS'] : r.kind === 'REFUSED' ? ['BACK'] : []
  if (r.receiver_id === my.value && r.kind === 'SHORT') return ['RECEIVE']
  return []
}
function choose(item: Row) {
  answer.value = item
  msg.value = codes.value = ''
  pick.value =
    props.page === 'regions' ? (item.state === 'PENDING' ? 'APPROVED' : 'CLOSED') : actions(item)[0]
}
function act() {
  if (!answer.value) return
  const id = answer.value.id
  if (props.page === 'regions')
    send('/warnings/' + id, { decision: pick.value, result: msg.value }, '处理意见已记录')
  else send('/cases/' + id, { action: pick.value, result: msg.value, code: codes.value }, '差异处理已登记')
}
function query() {
  trace.value = {}
  after.value = 0
  load(true)
}
function recall(id: number) {
  if (confirm('确认解除该批次召回？解除后商品将恢复原流通状态。'))
    send('/recalls/' + id + '/close', {}, '召回已解除')
}
</script>
<template>
  <div class="flow-pane">
    <div v-if="error" class="f-error" role="alert">
      <TriangleAlert />{{ error }}<button @click="load(true)">重试</button>
    </div>
    <div v-if="cards.length" class="f-cards">
      <div v-for="[title, value] in cards" :key="title">
        <small>{{ title }}</small
        ><b>{{ value }}</b>
      </div>
    </div>
    <template v-if="page === 'partners'">
      <form
        class="f-board f-bar"
        v-if="approve && ctx.tenant.kind !== 'STORE'"
        @submit.prevent="send('/partners', { code: form.code, region: form.region }, '已发出合作邀请')"
      >
        <label
          >下游企业编号<input v-model.trim="form.code" maxlength="32" placeholder="企业编号" required
        /></label>
        <label
          >授权销售区域<input v-model.trim="form.region" maxlength="80" placeholder="如 江苏省" required
        /></label>
        <button class="primary" :disabled="busy">发出邀请<ArrowRight /></button>
      </form>
      <h3>我的合作方</h3>
      <Grid
        :rows="ctx.partners"
        :columns="{
          upstream: '上游企业',
          downstream: '下游企业',
          region: '销售区域',
          state: '状态',
          share_name: '资料授权',
        }"
        empty="暂无合作方，等待上游邀请或主动添加下游"
      >
        <template #cell="{ item, column, value }">
          <span v-if="column === 'share_name'" class="f-bar">
            <template v-if="approve && item.dealer_id === my && item.state === 'ACTIVE'">
              <label class="checkbox"><input type="checkbox" v-model="item.share_name" />店名</label>
              <label class="checkbox"><input type="checkbox" v-model="item.share_contact" />联系方式</label>
            </template>
            <template v-else>{{
              [item.share_name ? '店名' : '', item.share_contact ? '联系方式' : '']
                .filter(Boolean)
                .join('、') || '仅区域与编号'
            }}</template>
          </span>
          <span v-else-if="column === 'state'" class="f-tag">{{ text(value) }}</span>
          <span v-else>{{ value }}</span>
        </template>
        <template v-if="approve" #tools="{ item }">
          <template v-if="item.dealer_id === my && item.state === 'INVITED'"
            ><button @click="partner(item, 'ACCEPT')">接受</button
            ><button @click="partner(item, 'DECLINE')">谢绝</button></template
          >
          <template v-if="item.state === 'ACTIVE'"
            ><button v-if="item.dealer_id === my" @click="partner(item, 'SHARE')">保存授权</button
            ><button @click="partner(item, 'END')">终止</button></template
          >
        </template>
      </Grid>
      <p class="muted">由下游企业授权上游查看门店资料。终止合作后禁止新增采购，终止前已购商品可继续销售。</p>
    </template>
    <template v-if="page === 'sites'">
      <form
        class="f-board"
        v-if="approve"
        @submit.prevent="
          send(
            '/sites',
            {
              name: form.name,
              region: form.region,
              contact: form.contact,
              shopId: form.shop ? 0 : form.shopId,
              shop: form.shop,
            },
            '已登记',
          )
        "
      >
        <div class="f-switch">
          <button type="button" :class="{ sel: !form.shop }" @click="form.shop = false">新建仓库</button
          ><button type="button" :class="{ sel: form.shop }" @click="form.shop = true">登记门店</button>
        </div>
        <div class="f-bar">
          <label
            >{{ form.shop ? '门店' : '仓库' }}名称<input v-model.trim="form.name" required maxlength="90"
          /></label>
          <label
            >所在区域<input v-model.trim="form.region" placeholder="省市区" maxlength="80" required
          /></label>
          <label v-if="form.shop">联系方式<input v-model.trim="form.contact" maxlength="100" /></label>
          <label v-else
            >归属门店<select v-model.number="form.shopId">
              <option :value="0">独立仓库</option>
              <option v-for="s in ctx.shops" :key="s.id" :value="s.id">{{ s.name }}</option>
            </select></label
          >
          <button class="primary" :disabled="busy">保存</button>
        </div>
      </form>
      <h3>本企业仓库</h3>
      <Grid
        :rows="mine"
        :columns="{ name: '仓库', region: '所在区域', shop_name: '所属门店', contact: '门店联系方式' }"
        empty="登记仓库后可办理入库、发货和调拨"
      />
      <h3>本企业门店</h3>
      <Grid :rows="ctx.shops" :columns="{ name: '门店名称', region: '所在区域', contact: '联系方式' }" />
      <h3>合作收货点</h3>
      <Grid
        :rows="ctx.warehouses.filter((w) => w.tenant_id !== my)"
        :columns="{
          tenant_name: '合作方',
          name: '收货点',
          region: '所在区域',
          shop_name: '门店',
          contact: '联系方式',
        }"
      />
    </template>
    <template v-if="['packing', 'shipping', 'stock'].includes(page)">
      <div class="f-bar">
        <label
          >操作仓库<select v-model.number="warehouse" @change="setWarehouse">
            <option v-if="page === 'stock'" :value="0">全部仓库</option>
            <option v-for="w in mine" :key="w.id" :value="w.id">
              {{ w.name }} · {{ w.region }}{{ w.available == null ? '' : ' · 可售 ' + w.available + ' 件' }}
            </option>
          </select></label
        >
        <label
          >查询库存<input v-model.trim="term" @keyup.enter="query" placeholder="商品、批次、序号或标签码"
        /></label>
        <label v-if="page === 'stock'"
          >库存状态<select v-model="stateFilter" @change="query">
            <option value="">全部状态</option>
            <option
              v-for="k in [
                'AVAILABLE',
                'TRANSIT',
                'CHECK',
                'HELD',
                'REFUSED',
                'SHORT',
                'SOLD',
                'COUNT_HOLD',
                'COUNT_LOST',
                'LOST',
                'SCRAPPED',
              ]"
              :key="k"
              :value="k"
            >
              {{ text(k) }}
            </option>
          </select></label
        >
        <button class="secondary" @click="query"><Search />查询</button>
      </div>
      <div v-if="write && !selected" class="f-board">
        <div class="f-switch" v-if="page === 'packing'">
          <button
            v-for="(title, id) in packingModes"
            :key="id"
            :class="{ sel: mode === id }"
            @click="
              () => {
                mode = id
                parent = codes = ''
              }
            "
          >
            {{ title }}
          </button>
        </div>
        <div class="f-switch" v-if="page === 'shipping'">
          <button
            v-for="k in shipModes"
            :key="k"
            :class="{ sel: shipMode === k }"
            @click="
              () => {
                shipMode = k
                codes = note = ''
              }
            "
          >
            {{ text(k) }}
          </button>
        </div>
        <div class="f-bar">
          <label v-if="page === 'packing' && mode !== 'inbound'"
            >外包装箱码 / 托盘码<Scan v-model="parent"
          /></label>
          <label v-if="page === 'shipping'"
            >目的仓库<select v-model.number="target">
              <option :value="0">请选择目的仓库</option>
              <option v-for="w in destinations" :key="w.id" :value="w.id">
                {{ w.tenant_name }} · {{ w.name }} · {{ w.region }}
              </option>
            </select></label
          >
          <label
            >{{ page === 'stock' ? '销售单号' : '备注'
            }}<input
              v-model.trim="note"
              maxlength="180"
              :placeholder="page === 'stock' ? '填写销售单号' : '选填'"
          /></label>
        </div>
        <label
          >{{ page === 'stock' ? '售出商品' : mode === 'inbound' ? '待入库单品' : '单品、整箱或整托标签' }} ·
          {{ count(codes) }} 个标签<Scan v-model="codes" multiple
        /></label>
        <div class="f-bar">
          <button
            v-if="page === 'shipping'"
            class="primary"
            :disabled="busy || !codes || !target || !warehouse"
            @click="dispatch"
          >
            <Truck />确认{{ text(shipMode) }}
          </button>
          <button
            v-else
            class="primary"
            :disabled="
              busy ||
              !warehouse ||
              !codes ||
              (page === 'stock' && !note) ||
              (page === 'packing' && mode !== 'inbound' && !parent)
            "
            @click="move"
          >
            <Box />{{
              page === 'stock'
                ? '登记售出'
                : mode === 'pack'
                  ? '确认关联'
                  : mode === 'unpack'
                    ? '解除关联'
                    : '确认入库'
            }}
          </button>
          <button v-if="codes" @click="codes = ''">清空</button>
          <small v-if="page === 'stock'">点击单品码可自动选择所在仓库，登记后扣减本仓可售库存。</small>
          <small v-if="page === 'packing'">仅同厂可装箱。不同厂家整箱可共托。</small>
        </div>
      </div>
      <template v-if="page === 'packing' && write && mode !== 'unpack'">
        <h3>{{ mode === 'inbound' ? '待入库单品' : '可用外包装' }}</h3>
        <div v-if="labels.some((l) => (l.kind === 'UNIT') === (mode === 'inbound'))" class="f-pool">
          <button
            v-for="l in labels.filter((l) => (l.kind === 'UNIT') === (mode === 'inbound'))"
            :key="l.token"
            @click="l.kind === 'UNIT' ? add(l.token) : (parent = l.token)"
          >
            <Box /><span
              ><strong>{{ text(l.kind) }} · {{ l.name || l.token.slice(-8) }}</strong
              ><small>{{ l.serial || l.token }}</small></span
            >
          </button>
        </div>
        <small v-else>没有匹配的空白包装或待入库标签，请先交付印刷工单。</small>
      </template>
      <template v-if="page !== 'shipping' || (!selected && write)">
        <div class="f-bar">
          <h3>库存明细</h3>
          <small>{{ write ? '点击可操作的标签码填入清单' : '点击标签码复制' }}</small>
        </div>
        <Grid
          :rows="items"
          :columns="{
            name: '商品',
            manufacturer: '厂家',
            token: '单品码',
            carton: '箱码',
            pallet: '托盘码',
            location: '仓库',
            state: '状态',
          }"
          empty="未找到匹配的库存"
        >
          <template #cell="{ item, column, value }">
            <template v-if="column === 'name'"
              >{{ value }}<small>{{ item.batch_no }} · {{ item.serial }}</small></template
            >
            <button
              v-else-if="['token', 'carton', 'pallet'].includes(column) && value"
              class="f-code"
              :title="value"
              @click="selectStock(item, column, value)"
            >
              {{ value.slice(-9) }}
            </button>
            <span v-else-if="column === 'state'" class="f-tag" :class="{ warn: item.recalled }">{{
              text(item.recalled ? 'RECALL' : value)
            }}</span>
            <span v-else>{{ value || '—' }}</span>
          </template>
          <template #tools="{ item }">
            <button title="复制单品码" @click="copy(item.token)"><Copy /></button>
            <button
              v-if="page === 'packing' && write && item.writable !== false && item.carton"
              @click="
                () => {
                  parent = item.pallet || item.carton
                  mode = 'unpack'
                }
              "
            >
              选作外包装
            </button>
          </template>
        </Grid>
        <div class="f-bar">
          <button v-if="after" @click="query">返回首页</button
          ><button
            v-if="items.length === 500"
            @click="
              () => {
                after = items.at(-1)!.item_id
                load(true)
              }
            "
          >
            下一页
          </button>
        </div>
      </template>
    </template>

    <template v-if="page === 'shipping' || page === 'receiving'">
      <div v-if="selected" class="f-board">
        <div class="f-bar">
          <h3>发货单 #{{ selected.id }}</h3>
          <span class="f-tag">{{ text(selected.kind) }}</span
          ><button
            class="f-end"
            @click="
              () => {
                selected = undefined
                codes = note = ''
              }
            "
          >
            <X />关闭
          </button>
        </div>
        <p>{{ selected.sender }} → {{ selected.receiver }} · {{ selected.destination }}</p>
        <template v-if="page === 'receiving' && write && selected.TRANSIT && selected.canReceive !== false">
          <div class="f-switch">
            <button
              v-for="k in ['RECEIVED', 'CHECK', 'REFUSED', 'SHORT']"
              :key="k"
              :class="{ sel: receiveMode === k }"
              @click="
                () => {
                  receiveMode = k
                  codes = ''
                }
              "
            >
              {{ text(k) }}
            </button>
          </div>
          <label
            >{{ receiveMode === 'RECEIVED' ? '整托、整箱或单品验收' : '逐件选择异常商品'
            }}<Scan
              v-model="codes"
              multiple
              :placeholder="
                receiveMode === 'RECEIVED'
                  ? selected.scanRequired
                    ? '请扫描或选择有验收权限的单品'
                    : '留空签收所有待收商品，或扫描部分标签'
                  : '请从原单清单中选择或扫描单品码'
              "
          /></label>
          <label v-if="receiveMode !== 'RECEIVED'"
            >差异原因<input v-model.trim="note" maxlength="240" placeholder="记录现场情况"
          /></label>
          <div class="f-bar">
            <button
              class="primary"
              :disabled="
                busy ||
                (selected.scanRequired && !codes.trim()) ||
                (receiveMode !== 'RECEIVED' && (!codes || !note))
              "
              @click="receive"
            >
              <Check />确认{{ text(receiveMode) }}
            </button>
            <button v-if="codes" @click="codes = ''">清空</button>
            <small>{{
              selected.scanRequired
                ? '本单包含只读明细，请逐件选择可验收商品。'
                : '先登记异常，再签收余下正常商品。'
            }}</small>
          </div>
        </template>
        <Grid
          :rows="lines"
          :columns="{
            name: '商品',
            manufacturer: '厂家',
            token: '单品码',
            carton: '原箱',
            pallet: '原托',
            state: '验收状态',
            reason: '差异',
          }"
        >
          <template #cell="{ item, column, value }">
            <span v-if="column === 'state'" class="f-tag">{{ text(value) }}</span>
            <button
              v-else-if="['token', 'carton', 'pallet'].includes(column) && value"
              class="f-code"
              :title="value"
              @click="shipmentLabel(item, column, value)"
            >
              {{ value.slice(-9) }}
            </button>
            <span v-else
              >{{ value || '—'
              }}<small v-if="column === 'name'"
                >{{ item.serial
                }}{{
                  page === 'receiving' && item.canReceive === false && item.state === 'TRANSIT'
                    ? ' · 只读'
                    : ''
                }}</small
              ></span
            >
          </template>
        </Grid>
      </div>
      <div class="f-bar">
        <h3>{{ page === 'shipping' ? '发货记录' : '收货清单' }}</h3>
        <select class="f-end" aria-label="单据状态" v-model="recordFilter">
          <option value="">全部状态</option>
          <option v-for="v of ['TRANSIT', 'HELD', 'EXCEPTION', 'DONE', 'CANCELLED']" :key="v" :value="v">
            {{ text(v) }}
          </option>
        </select>
        <button aria-label="刷新" @click="load(true)"><RefreshCw /></button>
      </div>
      <Grid :rows="shipList" :columns="shipmentColumns" empty="当前没有物流单据">
        <template #cell="{ column, value }">
          <span v-if="column === 'state'" class="f-tag">{{ text(value) }}</span>
          <span v-else-if="column === 'kind'">{{ text(value) }}</span>
          <span v-else-if="column === 'created_at'">{{ date(value) }}</span>
          <span v-else>{{ value }}</span>
        </template>
        <template #tools="{ item }">
          <button @click="detail(item)">
            {{ page === 'receiving' && item.TRANSIT && write && item.canReceive !== false ? '验收' : '明细' }}
          </button>
          <template v-if="page === 'shipping' && item.HELD && write && item.canRelease !== false">
            <button @click="send('/shipments/' + item.id + '/release', {}, '已发货')">放行</button>
            <button @click="send('/shipments/' + item.id + '/cancel', {}, '已撤销')">撤销</button>
          </template>
        </template>
      </Grid>
    </template>
    <template v-if="page === 'returns'">
      <p class="muted">
        短少商品由收货方补收，或由发货方补发、报损。拒收后由发货方登记返运。已签收商品可在发货页选择退货。
      </p>
      <Grid
        :rows="lists"
        :columns="{
          shipment_id: '原单',
          name: '商品',
          kind: '差异',
          reason: '情况',
          state: '状态',
          result: '结果',
        }"
        empty="暂无差异工单"
      >
        <template #cell="{ item, column, value }">
          <span v-if="['kind', 'state'].includes(column)" class="f-tag">{{ text(value) }}</span>
          <span v-else
            >{{ value || '—'
            }}<small v-if="column === 'name'"
              >{{ item.serial }} · {{ item.sender }} → {{ item.receiver }}</small
            ></span
          >
        </template>
        <template #tools="{ item }"
          ><button v-if="write && item.canProcess !== false && actions(item).length" @click="choose(item)">
            处理</button
          ><small v-else>{{
            item.state === 'OPEN' ? (actions(item).length ? '只读' : '待对方处理') : '已办结'
          }}</small></template
        >
      </Grid>
    </template>
    <template v-if="page === 'tracking'">
      <form class="f-bar" @submit.prevent="query">
        <label>追溯查询<Scan v-model="term" placeholder="生产批号、单品序号、外码、箱码或托盘码" /></label>
        <button class="primary" :disabled="!term"><Search />查询</button>
      </form>
      <p v-if="trace.kind" class="f-bar">
        <span class="f-tag">{{ text(trace.kind) }} · {{ text(trace.status) }}</span
        >本页 {{ trace.items.length }} 件关联商品<button v-if="after" class="secondary" @click="query">
          回到首页</button
        ><button
          v-if="trace.next"
          class="secondary"
          @click="
            () => {
              after = trace.next
              load(true)
            }
          "
        >
          下一页
        </button>
      </p>
      <details
        class="f-board f-trace"
        v-for="(item, index) in trace.items"
        :key="item.id"
        :open="index === 0"
      >
        <summary>
          <span class="f-trace-box"><Box /></span>
          <span class="f-trace-id">
            <span class="f-trace-title">
              <strong>{{ item.name }}</strong>
              <span v-if="!item.current" class="f-tag">已拆分</span>
              <span
                class="f-tag"
                :class="{ warn: item.recalled, available: !item.recalled && item.state === 'AVAILABLE' }"
                >{{ text(item.recalled ? 'RECALL' : item.state || item.status) }}</span
              >
            </span>
            <small>单品序号 {{ item.serial }}</small>
          </span>
          <ChevronDown class="f-chevron" />
        </summary>
        <div class="f-trace-body">
          <div class="f-facts">
            <div><small>生产批次</small>{{ item.batch_no }}</div>
            <div><small>生产日期</small>{{ item.produced_on }}</div>
            <div><small>产地</small>{{ item.origin || '—' }}</div>
            <div><small>质检</small>{{ item.quality || '—' }}</div>
            <div v-if="item.region"><small>当前区域</small>{{ item.region }}</div>
            <div v-if="item.shop_id">
              <small>门店</small>{{ item.shop_name || '门店 #' + item.shop_id }} {{ item.contact }}
            </div>
            <div v-if="item.carton"><small>当前箱码</small>{{ item.carton }}</div>
            <div v-if="item.pallet"><small>当前托盘码</small>{{ item.pallet }}</div>
          </div>
          <div class="f-timeline">
            <h4>
              流转记录 <small>共 {{ item.events.length }} 条</small>
            </h4>
            <div v-for="e in item.events" :key="e.id" class="f-history">
              <span></span>
              <div>
                <strong>{{ e.event_name }}</strong> {{ e.region }}
                <small>{{ date(e.created_at) }} {{ e.shipment_id ? '· 单据 #' + e.shipment_id : '' }}</small>
                <small v-if="e.note">{{ e.note }}</small>
              </div>
            </div>
            <small v-if="!item.events.length">暂无流转记录</small>
          </div>
        </div>
      </details>
      <div v-if="traceBatches.length" class="f-board">
        <div class="f-bar">
          <h3>库存批次</h3>
          <small>点击批次查看流向，或按单品追踪。</small>
        </div>
        <Grid
          :rows="traceBatches"
          :columns="{ name: '商品', manufacturer: '厂家', batch_no: '生产批次', serial: '单品序号' }"
        >
          <template #cell="{ item, column, value }">
            <button class="f-code" v-if="column === 'batch_no'" @click="traceSearch(item.batch_no)">
              {{ value }}
            </button>
            <span v-else>{{ value }}</span>
          </template>
          <template #tools="{ item }">
            <button @click="traceSearch(item.serial)">查单品</button>
            <button v-if="item.carton" @click="traceSearch(item.carton)">查整箱</button>
            <button v-if="item.pallet" @click="traceSearch(item.pallet)">查整托</button>
          </template>
        </Grid>
      </div>
      <div v-if="!trace.items && !error && !traceBatches.length" class="f-tip">
        <MapPin />扫码或使用商品序号查询包装关系与历史流向。
      </div>
    </template>
    <template v-if="page === 'recall'">
      <form
        class="f-board"
        v-if="approve && ctx.batches.length"
        @submit.prevent="
          send(
            '/recalls',
            { batchId: form.batchId, notice: form.notice, contact: form.contact },
            '已启动批次召回',
          )
        "
      >
        <div class="f-bar">
          <label
            >产品与批次<select v-model.number="form.batchId">
              <option v-for="b in ctx.batches" :key="b.id" :value="b.id">
                {{ b.name }} · {{ b.batch_no }}
              </option>
            </select></label
          >
          <label>售后联系方式<input v-model.trim="form.contact" required maxlength="120" /></label>
        </div>
        <label
          >消费者公告与处置指引<textarea
            v-model.trim="form.notice"
            rows="3"
            required
            maxlength="500"
            placeholder="填写召回原因、涉及批次和退换方式"
          ></textarea>
        </label>
        <div class="f-bar">
          <button class="primary" :disabled="busy"><TriangleAlert />启动召回</button
          ><small>生效后本批次暂停流通和领券，扫码优先展示公告。</small>
        </div>
      </form>
      <h3>召回记录</h3>
      <Grid
        :rows="lists"
        :columns="{
          name: '商品',
          manufacturer: '厂家',
          batch_no: '生产批次',
          affected: '涉及件数',
          notice: '召回公告',
          contact: '联系方式',
          active: '状态',
          created_at: '发起时间',
        }"
      >
        <template #cell="{ item, column, value }">
          <span v-if="column === 'affected'"
            >{{ value ?? '—'
            }}<small v-if="item.sold || item.transit"
              >已售 {{ item.sold }} · 在途 {{ item.transit }}</small
            ></span
          >
          <span v-else-if="column === 'active'" class="f-tag" :class="{ warn: value }">{{
            value ? '召回中' : '已解除'
          }}</span>
          <span v-else-if="column === 'created_at'">{{ date(value) }}</span>
          <span v-else class="f-wrap">{{ value }}</span>
        </template>
        <template #tools="{ item }"
          ><button v-if="approve && item.maker_id === my && item.active" @click="recall(item.id)">
            解除召回
          </button></template
        >
      </Grid>
    </template>
    <template v-if="page === 'regions'">
      <form
        class="f-board"
        v-if="approve && ctx.tenant.kind === 'MAKER' && customers.length"
        @submit.prevent="
          send(
            '/policies',
            {
              dealerId: form.dealerId,
              productId: form.productId,
              region: form.region,
              mode: form.policy,
              threshold: form.threshold,
              hours: form.hours,
            },
            '策略已生效',
          )
        "
      >
        <h3>销售区域规则</h3>
        <div class="f-bar">
          <label
            >渠道商<select v-model.number="form.dealerId">
              <option v-for="p in customers" :key="p.id" :value="p.dealer_id">{{ p.downstream }}</option>
            </select></label
          >
          <label
            >产品<select v-model.number="form.productId">
              <option :value="0">全部产品</option>
              <option v-for="p in ctx.products" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select></label
          >
          <label
            >允许区域<input
              v-model.trim="form.region"
              placeholder="如 江苏省，浙江省"
              required
              maxlength="80"
          /></label>
        </div>
        <div class="f-bar">
          <label
            >跨区发货<select v-model="form.policy">
              <option value="APPROVE">申请特批</option>
              <option value="BLOCK">直接拦截</option>
              <option value="WARN">只预警</option>
            </select></label
          >
          <label
            >异地扫码时段（小时）<input type="number" required min="1" max="8760" v-model.number="form.hours"
          /></label>
          <label
            >去重预警件数<input type="number" required min="1" max="100000" v-model.number="form.threshold"
          /></label>
          <button class="primary" :disabled="busy"><ShieldCheck />保存规则</button>
        </div>
        <small>相同渠道商和产品重新保存后启用新版本。产品专属规则优先。</small>
      </form>
      <template v-if="ctx.tenant.kind === 'STORE'">
        <h3>本店收货区域</h3>
        <Grid
          :rows="mine"
          :columns="{ name: '收货仓库', region: '收货区域', available: '可售件数' }"
          empty="请先在仓库与门店中登记收货仓库"
        />
        <h3>上游合作范围</h3>
        <Grid
          :rows="ctx.partners.filter((p) => p.dealer_id === my)"
          :columns="{ upstream: '供货方', region: '约定销售区域', state: '合作状态' }"
          empty="尚未建立上游合作"
        >
          <template #cell="{ column, value }">{{ column === 'state' ? text(value) : value }}</template>
        </Grid>
        <h3>近期配送区域</h3>
        <Grid
          :rows="lists"
          :columns="{
            id: '单号',
            sender: '供货方',
            warehouseName: '目的仓库',
            destination: '目的地区',
            total: '件数',
            state: '状态',
          }"
          empty="没有配送到本店的单据"
        >
          <template #cell="{ column, value }">{{ column === 'state' ? text(value) : value }}</template>
        </Grid>
        <p class="f-tip">跨区发运由供货方申请、厂家审批。到货后请核对目的仓库与实收商品。</p>
      </template>
      <template v-if="ctx.tenant.kind !== 'STORE' || policies.length || warnings.length">
        <h3>生效规则</h3>
        <Grid
          :rows="policies"
          :columns="{
            dealer: '渠道商',
            product: '产品',
            region: '允许区域',
            mode: '跨区处理',
            threshold_n: '预警件数',
            hours_n: '时段（小时）',
          }"
        >
          <template #cell="{ column, value }">{{
            column === 'mode' ? text(value) : value || '全部产品'
          }}</template>
        </Grid>
        <h3>跨区审批与核查</h3>
        <Grid
          :rows="warnings"
          :columns="{
            dealer: '渠道商',
            shipment_id: '来源',
            region: '出现地区',
            affected: '影响件数',
            state: '状态',
            result: '处理意见',
          }"
          empty="暂无跨区异常"
        >
          <template #cell="{ column, value }">
            <span v-if="column === 'state'" class="f-tag">{{ text(value) }}</span>
            <span v-else-if="column === 'shipment_id'">{{ value ? '发货单 #' + value : '扫码监测' }}</span>
            <span v-else class="f-wrap">{{ value || '—' }}</span>
          </template>
          <template #tools="{ item }"
            ><button
              v-if="approve && item.maker_id === my && ['PENDING', 'OPEN'].includes(item.state)"
              @click="choose(item)"
            >
              {{ item.state === 'PENDING' ? '审批' : '调查' }}
            </button></template
          >
        </Grid>
      </template>
    </template>
    <div v-if="answer" class="f-mask" @click.self="answer = undefined">
      <form
        class="f-sheet f-board"
        role="dialog"
        aria-modal="true"
        aria-label="处理工单"
        @submit.prevent="act"
      >
        <div class="f-bar">
          <h3>处理工单 #{{ answer.id }}</h3>
          <button class="f-end" type="button" @click="answer = undefined"><X /></button>
        </div>
        <p>{{ answer.name || answer.dealer }} · {{ answer.reason || answer.region }}</p>
        <label
          >处理方式<select v-model="pick">
            <option
              v-for="key in page === 'regions'
                ? answer.state === 'PENDING'
                  ? ['APPROVED', 'DENIED']
                  : ['VIOLATION', 'CLOSED']
                : actions(answer)"
              :key="key"
              :value="key"
            >
              {{ text(key) }}
            </option>
          </select></label
        >
        <label v-if="pick === 'REPLACE' || pick === 'RECEIVE'"
          >{{ pick === 'REPLACE' ? '同产品替代单品码' : '原单品码' }}<Scan v-model="codes"
        /></label>
        <label>处理记录<textarea v-model.trim="msg" maxlength="200" required rows="3" /></label>
        <button class="primary" :disabled="busy">确认处理</button>
      </form>
    </div>
    <div v-if="!ready" class="f-load">正在读取业务记录…</div>
  </div>
</template>
<style scoped>
.flow-pane {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  max-width: 100%;
  margin: 8px 0 52px;
}
.flow-pane button {
  font-size: 13px;
  white-space: nowrap;
}
.flow-pane label {
  margin: 0;
  flex: 1;
  min-width: min(155px, 100%);
  font-size: 13px;
}
.flow-pane select.f-end {
  width: auto;
  max-width: 160px;
  padding: 8px 11px;
  font-size: 13px;
}
.flow-pane .checkbox {
  flex: auto;
  width: auto;
  min-width: 0;
}
.flow-pane .checkbox input {
  width: 15px;
  height: 15px;
}
.flow-pane textarea {
  font: inherit;
  color: inherit;
  background: var(--paper);
  border: 1px solid var(--edge);
  border-radius: 10px;
  padding: 10px;
  resize: vertical;
  width: 100%;
}
.f-board {
  border: 1px solid var(--edge);
  padding: 20px;
  border-radius: 18px;
  display: flex;
  gap: 16px;
  flex-direction: column;
  background: var(--paper);
}
.f-bar {
  display: flex;
  align-items: flex-end;
  gap: 12px;
  flex-wrap: wrap;
}
.f-bar > h3,
.f-bar > small {
  align-self: center;
}
.f-end {
  margin-left: auto;
}
.f-switch {
  display: flex;
  gap: 4px;
  align-self: flex-start;
  max-width: 100%;
  flex-wrap: wrap;
  background: var(--side);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 4px;
}
.f-switch button {
  color: var(--muted);
  padding: 7px 12px;
}
.f-switch button.sel {
  background: var(--paper);
  box-shadow: 0 1px 3px #0002;
  color: var(--ink);
  font-weight: 600;
}
.f-error,
.f-tip,
.f-load {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 16px;
  border-radius: 14px;
  background: var(--side);
  color: var(--muted);
}
.f-error,
.f-tag.warn {
  background: var(--tint);
  color: var(--warn);
}
.f-cards {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
}
.f-cards > div {
  padding: 16px 18px;
  background: var(--side);
  border-radius: 16px;
}
.f-cards b {
  font-size: 26px;
  font-weight: 570;
}
.f-pool {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  max-height: 220px;
  overflow: auto;
}
.f-pool button {
  border: 1px solid var(--line);
  text-align: left;
}
.f-pool small {
  font-size: 11px;
}
.f-tag {
  font-size: 12px;
  display: inline-block;
  white-space: nowrap;
  background: var(--side);
  padding: 3px 9px;
  border-radius: 7px;
}
.flow-pane button.f-code {
  display: block;
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: left;
  font:
    12px/1.4 ui-monospace,
    Consolas,
    monospace !important;
  text-decoration: underline;
  text-decoration-color: var(--edge);
  text-underline-offset: 4px;
  padding: 6px 0;
}
.f-wrap {
  display: inline-block;
  white-space: normal;
  max-width: 240px;
  overflow-wrap: anywhere;
}
.flow-pane details.f-trace {
  display: block;
  padding: 0;
  overflow-wrap: anywhere;
}
.f-trace summary {
  justify-content: flex-start;
  gap: 12px;
  padding: 16px 20px;
}
.f-trace-id {
  min-width: 0;
  flex: 1;
}
.f-trace-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 16px;
}
.f-trace-title strong {
  font-weight: 600;
}
.f-trace-id small {
  display: block;
  margin-top: 3px;
  color: var(--muted);
  font-size: 12px;
}
.f-tag.available {
  color: var(--good);
  background: var(--green);
}
.f-trace-box {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: var(--side);
}
.f-trace summary .f-trace-box svg {
  width: 20px;
  transform: none;
}
.f-trace summary .f-chevron {
  width: 18px;
  flex: none;
  color: var(--muted);
}
.f-trace-body {
  border-top: 1px solid var(--line);
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
  align-items: start;
  gap: 24px;
  padding: 20px;
}
.f-facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px 14px;
  font-size: 13px;
  line-height: 1.6;
}
.f-facts small,
.f-history small {
  display: block;
  color: var(--muted);
  font-size: 12px;
}
.f-timeline {
  padding-left: 24px;
  border-left: 1px solid var(--line);
}
.f-timeline h4 {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 16px;
  font-size: 14px;
  font-weight: 600;
}
.f-timeline h4 small {
  font-size: 12px;
  font-weight: 400;
  color: var(--muted);
}
.f-history {
  font-size: 13px;
  position: relative;
  display: flex;
  gap: 14px;
  align-items: flex-start;
  line-height: 1.6;
}
.f-history:not(:last-child) {
  padding-bottom: 14px;
}
.f-history:not(:last-child)::before {
  content: '';
  width: 1px;
  background: var(--edge);
  position: absolute;
  top: 14px;
  bottom: -5px;
  left: 4px;
}
.f-history > span {
  margin-top: 6px;
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  border: 2px solid var(--edge);
  background: var(--paper);
}
.f-history:last-child > span {
  background: var(--good);
  border-color: var(--good);
}
@media (max-width: 1040px) {
  .f-trace-body {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    padding: 16px;
  }
  .f-trace summary {
    padding: 14px;
    gap: 10px;
  }
  .f-timeline {
    border-left: 0;
    padding-left: 0;
    border-top: 1px solid var(--line);
    padding-top: 16px;
  }
}
.f-mask {
  position: fixed;
  inset: 0;
  display: grid;
  place-items: center;
  background: #0006;
  z-index: 120;
  padding: 16px;
}
.f-sheet {
  width: min(100%, 440px);
  max-height: 90dvh;
  overflow: auto;
}
@media (max-width: 680px) {
  .f-cards,
  .f-facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .f-board {
    padding: 14px;
  }
  .flow-pane .f-bar > label:not(.checkbox) {
    flex-basis: 100%;
  }
  .flow-pane .f-bar > .primary {
    width: 100%;
    justify-content: center;
  }
  .f-switch button {
    padding: 7px;
  }
}
</style>
