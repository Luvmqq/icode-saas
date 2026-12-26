<script setup lang="ts">
import { beijing } from './api'
import { computed, onUnmounted, ref, watch, nextTick } from 'vue'
import {
  Plus,
  ChevronRight,
  ChevronLeft,
  Boxes,
  QrCode,
  Copy,
  X,
  Download,
  Printer,
  Search,
  RefreshCw,
  Box,
  ArrowUpRight,
  Layers,
  Check,
  ListChecks,
} from '@lucide/vue'
import { api, can, me, notify, type Row } from './api'
import PrintDesigner from './printDesigner.vue'
import {
  defaultLayout,
  svgQr,
  kindName,
  modeName,
  produce,
  saveCsv,
  csvData,
  type Layout,
} from './printRender'

const props = defineProps<{ page: string }>()
const path = '/v2/print'
const site = location.origin
const canEdit = computed(() => can('print.write'))
const title = ref(''),
  modal = ref<HTMLDialogElement>(),
  panel = ref(''),
  active = ref<Row>({}),
  selection = ref<Row>({})
const orders = ref<Row[]>([]),
  labels = ref<Row[]>([]),
  changes = ref<Row[]>([])
const catalog = ref<{ products: Row[]; batches: Row[]; templates: Row[]; site: string }>({
  products: [],
  batches: [],
  templates: [],
  site: '',
})
const balances = ref<Row>({})
const busy = ref(false),
  loading = ref(false),
  progress = ref(''),
  problem = ref(''),
  search = ref(''),
  listOffset = ref(0),
  detailOffset = ref(0)
const batch = ref<Row>({}),
  job = ref<Row>({}),
  product = ref<Row>({}),
  request = ref<Row>({})
const tab = ref('batches')
const lossText = ref(''),
  lossReason = ref(''),
  output = ref('PDF'),
  rangeStart = ref(1),
  rangeCount = ref(1),
  allCsv = ref(false)
const status: Record<string, string> = {
  QUEUED: '排队中',
  PRINTING: '配码中',
  READY: '待确认交付',
  CANCELLED: '已取消',
  DELIVERED: '已交付',
  FAILED: '已中断',
  ACTIVE: '已启用',
  PENDING: '待启用',
  REPLACED: '已换标',
  VOID: '已作废',
  WAITING: '待审批',
  APPROVED: '待领取',
  ISSUED: '已领取',
  REJECTED: '已驳回',
}
const mode = (value: string) => modeName[value] || '单外码'
const freshKey = () => Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
const date = (value: string) => (value ? beijing(value) : '')
const selectedBatch = computed(() => catalog.value.batches.find((v) => v.id === job.value.batchId))
const totalLog = computed(() => Number(job.value.cartons || 0) + Number(job.value.pallets || 0))
const stock = (type: string) => Number(balances.value[type]?.available || 0).toLocaleString()
const afford = computed(
  () =>
    totalLog.value <= Number(balances.value.LOGISTICS?.available ?? 0) &&
    Number(job.value.units || 0) <= Number(balances.value.UNIT?.available ?? 0),
)
const sourceRows = computed(() =>
  props.page === 'print-jobs' ? orders.value : tab.value === 'changes' ? changes.value : labels.value,
)
const sourceFilter = computed(() => {
  const list = tab.value === 'batches' ? catalog.value.batches : catalog.value.products
  const q = search.value.trim().toLowerCase()
  return list.filter((r) =>
    [r.name, r.sku, r.batchNo, r.brand, r.origin].some((value) =>
      String(value || '')
        .toLowerCase()
        .includes(q),
    ),
  )
})
function qrUrl(token: string, origin = site) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgQr(origin + '/s/' + token))
}
function show(view: string, heading: string) {
  title.value = heading
  panel.value = view
  problem.value = ''
  if (!modal.value?.open) modal.value?.showModal()
  nextTick(() => modal.value?.scrollTo(0, 0))
}
function close() {
  modal.value?.close()
  panel.value = ''
  title.value = ''
  problem.value = ''
  selection.value = {}
}
async function run(fn: () => Promise<void>) {
  if (busy.value) return
  problem.value = ''
  busy.value = true
  try {
    await fn()
  } catch (error) {
    problem.value = (error as Error).message || '操作失败，请重试'
  } finally {
    busy.value = false
    progress.value = ''
  }
}
let pulse: number | undefined,
  generation = 0
function dispose() {
  window.clearTimeout(pulse)
  generation++
}
onUnmounted(dispose)
async function reload(quiet = false) {
  dispose()
  const n = generation
  const page = props.page
  if (!quiet) loading.value = true
  if (!busy.value && !quiet) problem.value = ''
  try {
    const query = '?offset=' + listOffset.value + '&search=' + encodeURIComponent(search.value.trim())
    if (page === 'print-jobs') {
      const [c, b, o] = await Promise.all([
        api<typeof catalog.value>(path + '/catalog'),
        api(path + '/balances'),
        api<Row[]>(path + '/orders' + query),
      ])
      if (n !== generation) return
      catalog.value = c
      balances.value = b
      orders.value = o
      if (panel.value === 'detail' && !busy.value) await getDetail(active.value.id, detailOffset.value)
      if (o.some((r) => ['QUEUED', 'PRINTING'].includes(r.status)))
        pulse = window.setTimeout(() => reload(true), 2200)
    } else if (page === 'print-replace') {
      const list = await api<Row[]>(path + (tab.value === 'changes' ? '/changes' : '/labels') + query)
      if (n !== generation) return
      if (tab.value === 'changes') changes.value = list
      else labels.value = list
    } else {
      const c = await api<typeof catalog.value>(path + '/catalog')
      if (n === generation) catalog.value = c
    }
  } catch (error) {
    if (n === generation) problem.value = (error as Error).message
  } finally {
    if (n === generation) loading.value = false
  }
}
watch(
  () => props.page,
  () => {
    close()
    tab.value = props.page === 'print-replace' ? 'labels' : 'batches'
    search.value = ''
    listOffset.value = 0
    reload()
  },
  { immediate: true },
)
function goTab(v: string) {
  tab.value = v
  search.value = ''
  listOffset.value = 0
  reload()
}
function searchPage(step = 0) {
  listOffset.value = step === 0 ? 0 : Math.max(0, listOffset.value + step * 50)
  reload()
}

function newBatch() {
  const t = new Date()
  batch.value = {
    productId: catalog.value.products[0]?.id || '',
    batchNo: '',
    producedOn: new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 10),
    expiresOn: '',
    origin: '',
    quality: '',
    materials: '',
  }
  show('batch', '新建生产批次')
}
function addBatch() {
  run(async () => {
    await api(path + '/batches', 'POST', { ...batch.value, expiresOn: batch.value.expiresOn || null })
    close()
    search.value = ''
    await reload()
    notify('生产批次已建立')
  })
}
function profile(r: Row) {
  product.value = { ...r }
  show('product', '产品资料与标签方案')
}
function saveProfile() {
  run(async () => {
    const { id, mode, brand, spec, description, ingredients } = product.value
    await api(path + '/products/' + id, 'PUT', { mode, brand, spec, ingredients, description })
    close()
    await reload()
    notify('新的制码工单将使用此方案')
  })
}
function newJob() {
  const batchId = catalog.value.batches[0]?.id || null
  job.value = {
    batchId,
    units: batchId ? 10 : 0,
    cartons: batchId ? 1 : 0,
    pallets: batchId ? 0 : 1,
    templateId: null,
    requestKey: freshKey(),
    site: catalog.value.site || site,
  }
  show('job', '新建印刷工单')
}
function submitJob() {
  run(async () => {
    if (!afford.value) throw Error('可用额度不足，请调整数量或增购额度包')
    if (!job.value.batchId && job.value.units) throw Error('单品制码需要生产批次')
    if (job.value.units + totalLog.value <= 0) throw Error('至少选择一种标签并填写数量')
    await api(path + '/orders', 'POST', { ...job.value })
    close()
    search.value = ''
    listOffset.value = 0
    await reload()
    notify('已预占额度，后台正在生成标签')
  })
}
async function getDetail(id: number, offset = 0) {
  const data = await api(path + '/orders/' + id + '?offset=' + offset)
  active.value = data
  detailOffset.value = offset
}
function view(id: number, offset = 0) {
  run(async () => {
    await getDetail(id, offset)
    show('detail', active.value.orderNo)
  })
}
function workflow(id: number, action: 'retry' | 'cancel') {
  if (action === 'cancel' && !window.confirm('取消工单后，已下载标签也将失效。确定取消并释放预占额度？'))
    return
  run(async () => {
    await api(path + '/orders/' + id + '/' + action, 'POST')
    close()
    await reload()
    notify(action === 'retry' ? '任务已重新排队' : '工单已取消，已释放预占额度')
  })
}
function confirmDelivery() {
  lossText.value = ''
  lossReason.value = ''
  show('deliver', '确认交付')
}
function finishJob() {
  run(async () => {
    const lost = Array.from(
      new Set(
        lossText.value
          .split(/[\s,，、;；]+/)
          .filter(Boolean)
          .map(Number),
      ),
    )
    if (lost.some((n) => !Number.isSafeInteger(n) || n < 1 || n > active.value.quantity))
      throw Error('请使用工单中的正整数序号')
    if (lost.length && !lossReason.value.trim()) throw Error('请填写损耗原因')
    await api(path + '/orders/' + active.value.id + '/deliver', 'POST', {
      lost,
      reason: lossReason.value.trim(),
    })
    close()
    await reload()
    notify('交付完成，已启用合格标签')
  })
}
function preview(r: Row) {
  selection.value = r
  show('preview', kindName[r.kind] + ' · 外码')
}
async function copyToken() {
  try {
    await navigator.clipboard.writeText(selection.value.token)
    window.alert('已复制标识码')
  } catch {
    problem.value = '请长按标识码复制'
  }
}
function beginExport() {
  const order = active.value
  rangeStart.value = order.nextStart <= order.quantity ? order.nextStart : 1
  rangeCount.value = Math.min(50, order.quantity - rangeStart.value + 1)
  output.value = 'PDF'
  allCsv.value = true
  show('export', '获取印刷文件')
}
function layoutOf(order: Row): Layout {
  return order.layout ? JSON.parse(order.layout) : defaultLayout()
}
function exportOrder() {
  run(async () => {
    const o = active.value
    const whole = output.value === 'CSV' && allCsv.value
    const start = whole ? 1 : rangeStart.value
    const count = whole ? o.quantity : rangeCount.value
    const end = start + count - 1
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(count) ||
      count < 1 ||
      start < 1 ||
      end > o.quantity ||
      (!whole && count > 250)
    )
      throw Error('输出范围超出工单数量或单次 250 套上限')
    const name = o.orderNo + '_' + start + '-' + end
    const base = path + '/orders/' + o.id + '/export'
    if (whole) {
      let csv = ''
      for (let seq = 1; seq <= o.quantity; seq += 250) {
        progress.value = '汇总 ' + seq + ' / ' + o.quantity
        const data = await api(base, 'POST', { format: 'CSV', start: seq, count: 250 })
        csv += data.csv ?? csvData(data.labels)
      }
      saveCsv(csv, name)
    } else {
      const data = await api(base, 'POST', { format: output.value, start, count })
      if (data.csv) saveCsv(data.csv, name)
      else await produce(data.labels, layoutOf(o), output.value as 'PDF', name, (x) => (progress.value = x))
    }
    await getDetail(o.id, detailOffset.value)
    show('detail', o.orderNo)
    await reload(true)
  })
}
function requestChange(r: Row) {
  selection.value = r
  request.value = { action: 'REPLACE', reason: '', intact: false, recovered: false }
  show('change', '申请换码或补印')
}
function submitChange() {
  run(async () => {
    await api(path + '/labels/' + selection.value.id + '/changes', 'POST', request.value)
    close()
    goTab('changes')
    notify('申请已发送，待其他审批人处理')
  })
}
function review(r: Row, approve: boolean) {
  if (
    !window.confirm(
      approve
        ? r.action === 'REPLACE'
          ? '通过后原码将失效，申请人可领取新标签。确认通过？'
          : '确认原包装完整、内容未变且旧标已回收？'
        : '确定驳回本次申请？',
    )
  )
    return
  run(async () => {
    await api(path + '/changes/' + r.id + '/review', 'POST', { approve })
    await reload()
    notify(approve ? '已通过审批' : '已驳回申请')
  })
}
function issue(r: Row) {
  if (!window.confirm('本次批准仅可领取一次印刷文件，请妥善保存。确定现在下载？')) return
  run(async () => {
    const row = await api(path + '/changes/' + r.id + '/export', 'POST')
    await produce([row], layoutOf(row), 'PDF', '换标-' + r.id, (x) => (progress.value = x))
    await reload()
    notify('印刷文件已生成')
  })
}
</script>

<template>
  <div class="pprint">
    <div v-if="!panel && problem" class="perror" role="alert">{{ problem }}</div>
    <div v-if="!panel && progress" class="pcallout">{{ progress }}</div>
    <PrintDesigner v-if="page === 'print-labels'" :templates="catalog.templates" @reload="reload()" />
    <template v-else-if="page === 'print-batches'">
      <div class="ptools">
        <div class="ptabs">
          <button :class="{ pactive: tab === 'batches' }" @click="goTab('batches')">生产批次</button>
          <button :class="{ pactive: tab === 'products' }" @click="goTab('products')">产品标签方案</button>
        </div>
        <span class="pspacer" />
        <input
          type="search"
          v-model="search"
          placeholder="搜索产品、编号或批号"
          aria-label="搜索产品、编号或批号"
        />
        <button v-if="canEdit && tab === 'batches'" class="pprimary" @click="newBatch">
          <Plus />新建批次
        </button>
      </div>
      <div v-if="!sourceFilter.length" class="pempty">
        <Boxes />
        <h3>{{ loading ? '正在读取批次' : '没有匹配记录' }}</h3>
        <p>先在产品管理添加商品，再建立生产批次。</p>
      </div>
      <div v-else class="plist">
        <button
          class="pentry"
          v-for="r in sourceFilter"
          :key="r.id"
          @click="tab === 'batches' ? ((batch = r), show('batchInfo', '批次资料')) : profile(r)"
        >
          <span class="picon"><Box v-if="tab === 'batches'" /><QrCode v-else /></span>
          <span class="pmajor"
            ><strong>{{ r.name }}</strong
            ><small>{{ r.sku }} · {{ r.batchNo || r.brand || '待补充品牌' }}</small></span
          >
          <span v-if="tab === 'batches'" class="pfield"
            ><span>{{ date(r.producedOn) }}</span
            ><small>{{ r.origin || '产地未登记' }}</small></span
          >
          <span v-else class="pfield">{{ r.spec || '未登记规格' }}</span>
          <span class="pfield"
            >{{ mode(r.mode) }}<small v-if="tab === 'batches'">已启用 {{ r.activeCount }} 件</small></span
          >
          <ChevronRight />
        </button>
      </div>
    </template>
    <template v-else>
      <div v-if="page === 'print-jobs'" class="pbalance">
        <div>
          <Box />单品可用 <b>{{ stock('UNIT') }}</b> 件 <small>预占 {{ balances.UNIT?.held || 0 }}</small>
        </div>
        <div>
          <Layers />物流码可用 <b>{{ stock('LOGISTICS') }}</b> 个
          <small>预占 {{ balances.LOGISTICS?.held || 0 }}</small>
        </div>
      </div>
      <div class="ptools">
        <div v-if="page === 'print-replace'" class="ptabs">
          <button :class="{ pactive: tab === 'labels' }" @click="goTab('labels')">标签清单</button>
          <button :class="{ pactive: tab === 'changes' }" @click="goTab('changes')">申请与审批</button>
        </div>
        <form v-if="tab !== 'changes'" class="psearch" @submit.prevent="searchPage()">
          <input
            type="search"
            v-model="search"
            :placeholder="page === 'print-jobs' ? '工单编号、产品或批次' : '外码、单品序列号或批次'"
            aria-label="检索印刷记录"
            @search="searchPage()"
          />
          <button aria-label="搜索" type="submit"><Search /></button>
        </form>
        <span class="pspacer" />
        <button @click="reload()" :disabled="loading" aria-label="刷新"><RefreshCw /></button>
        <button v-if="page === 'print-jobs' && canEdit" @click="newJob" class="pprimary">
          <Plus />新建工单
        </button>
      </div>
      <div v-if="!sourceRows.length" class="pempty">
        <ListChecks />
        <h3>{{ loading ? '正在读取' : '暂无记录' }}</h3>
        <p v-if="tab === 'changes'">在标签清单中选择已启用的标签并提交申请。</p>
      </div>
      <div v-else-if="page === 'print-jobs'" class="plist">
        <button class="pentry" v-for="r in orders.slice(0, 50)" :key="r.id" @click="view(r.id)">
          <span class="picon"><Printer /></span>
          <span class="pmajor">
            <strong>{{ r.name || '物流标签' }} <span v-if="r.demo" class="ptag">样单</span></strong>
            <small
              >{{ r.orderNo }}<span v-if="r.batchNo"> · {{ r.batchNo }}</span></small
            >
          </span>
          <span class="pfield"
            >{{ r.units }} 件 · {{ r.cartons }} 箱 · {{ r.pallets }} 托<small>{{
              r.units ? mode(r.mode) : '仅物流码'
            }}</small></span
          >
          <span class="pfield"
            ><span class="ptag" :class="'p' + r.status">{{ status[r.status] }}</span>
            <small v-if="['QUEUED', 'PRINTING'].includes(r.status)"
              >{{ r.generated }} / {{ r.quantity }}</small
            >
            <small v-else-if="r.status === 'DELIVERED'">交付 {{ r.delivered }} · 损耗 {{ r.lost }}</small>
            <small v-else>{{ date(r.createdAt) }}</small>
          </span>
          <ChevronRight />
        </button>
      </div>
      <div v-else-if="tab === 'labels'" class="plist">
        <div class="pentry" v-for="r in labels.slice(0, 50)" :key="r.id">
          <button class="picon" title="查看外码" @click="preview(r)"><QrCode /></button>
          <div class="pmajor">
            <strong>{{ kindName[r.kind] }} · {{ r.name || r.orderNo }}</strong
            ><small>{{ r.serial || '物流标识 ' + r.containerId }}</small>
          </div>
          <div class="pfield">
            <small>{{ r.token }}</small
            ><span class="ptag" :class="'p' + r.status">{{ status[r.status] }}</span>
          </div>
          <button v-if="canEdit && r.status === 'ACTIVE'" class="poutline" @click="requestChange(r)">
            申请{{ r.kind === 'UNIT' ? '换码' : '补换标' }}
          </button>
        </div>
      </div>
      <div v-else class="plist">
        <div class="pentry" v-for="r in changes.slice(0, 50)" :key="r.id">
          <div class="pmajor">
            <strong
              >{{ kindName[r.kind] }} · {{ r.action === 'REPLACE' ? '更换新码' : '补印原码' }}
              <span class="ptag" :class="'p' + r.status">{{ status[r.status] }}</span></strong
            >
            <small>{{ r.createdBy }} · {{ date(r.createdAt) }} · {{ r.reason }}</small>
            <small v-if="r.action === 'REPRINT'">原包装及清单已核对，旧标已回收</small>
            <small v-if="r.reviewedBy">审批人 {{ r.reviewedBy }} · {{ date(r.reviewedAt) }}</small>
          </div>
          <div class="pfield">
            <small>原码 {{ r.token }}</small
            ><small v-if="r.replacementToken && r.action !== 'REPRINT'">新码 {{ r.replacementToken }}</small>
          </div>
          <div
            class="pactions"
            v-if="r.status === 'WAITING' && can('print.approve') && r.applicant !== me?.id"
          >
            <button class="pdanger" :disabled="busy" @click="review(r, false)">驳回</button>
            <button class="pprimary" :disabled="busy" @click="review(r, true)">通过</button>
          </div>
          <button
            v-if="r.status === 'APPROVED' && r.applicant === me?.id && canEdit"
            :disabled="busy"
            class="poutline"
            @click="issue(r)"
          >
            <Download />领取 PDF
          </button>
          <small v-if="r.status === 'WAITING' && r.applicant === me?.id">需其他审批人复核</small>
        </div>
      </div>
      <div class="ppager" v-if="listOffset > 0 || sourceRows.length > 50">
        <button :disabled="!listOffset" @click="searchPage(-1)"><ChevronLeft />上一页</button>
        <span>{{ 1 + listOffset / 50 }}</span>
        <button :disabled="sourceRows.length <= 50" @click="searchPage(1)">下一页<ChevronRight /></button>
      </div>
    </template>
    <dialog ref="modal" class="psheet" @cancel="busy ? $event.preventDefault() : close()">
      <div class="ptop">
        <h2>{{ title }}</h2>
        <button :disabled="busy" @click="close" aria-label="关闭"><X /></button>
      </div>
      <div class="pcontent">
        <form v-if="panel === 'batch'" @submit.prevent="addBatch">
          <label
            >产品<select v-model="batch.productId" required>
              <option v-if="!catalog.products.length" value="">请先添加产品</option>
              <option v-for="p in catalog.products" :value="p.id" :key="p.id">
                {{ p.name }} · {{ p.sku }}
              </option>
            </select></label
          >
          <label
            >生产批号<input v-model.trim="batch.batchNo" required maxlength="48" placeholder="如 P202612001"
          /></label>
          <div class="pduo">
            <label>生产日期<input type="date" required v-model="batch.producedOn" /></label>
            <label>有效期至<input type="date" :min="batch.producedOn" v-model="batch.expiresOn" /></label>
          </div>
          <label>产地<input v-model.trim="batch.origin" maxlength="120" /></label>
          <label>原材料来源<textarea v-model.trim="batch.materials" maxlength="500"></textarea></label>
          <label
            >质量检验记录<textarea
              v-model.trim="batch.quality"
              maxlength="500"
              placeholder="录入可供消费者查询的检验结论"
            ></textarea>
          </label>
          <button class="pprimary" :disabled="busy || !catalog.products.length">保存批次</button>
        </form>
        <template v-else-if="panel === 'batchInfo'">
          <h3>{{ batch.name }}</h3>
          <p>{{ batch.sku }} · {{ batch.batchNo }}</p>
          <dl>
            <dt>生产日期</dt>
            <dd>{{ date(batch.producedOn) }}</dd>
            <dt>有效期至</dt>
            <dd>{{ date(batch.expiresOn) || '—' }}</dd>
            <dt>生产地点</dt>
            <dd>{{ batch.origin || '—' }}</dd>
            <dt>原材料来源</dt>
            <dd>{{ batch.materials || '—' }}</dd>
            <dt>质量检验</dt>
            <dd>{{ batch.quality || '—' }}</dd>
            <dt>新工单标签</dt>
            <dd>{{ mode(batch.mode) }}</dd>
            <dt>已启用单品</dt>
            <dd>{{ batch.activeCount }} 件</dd>
          </dl>
          <button
            v-if="canEdit"
            class="poutline"
            @click="profile(catalog.products.find((p) => p.id === batch.productId)!)"
          >
            修改产品标签方案
          </button>
        </template>
        <form v-else-if="panel === 'product'" @submit.prevent="saveProfile">
          <fieldset :disabled="!canEdit">
            <p>{{ product.name }} · {{ product.sku }}</p>
            <label
              >标签方案<select v-model="product.mode">
                <option v-for="(v, k) in modeName" :value="k" :key="k">{{ v }}</option>
              </select></label
            >
            <label>品牌名称<input v-model.trim="product.brand" maxlength="80" /></label>
            <label>规格<input v-model.trim="product.spec" maxlength="120" /></label>
            <label>成分或材质<textarea v-model.trim="product.ingredients" maxlength="500"></textarea></label>
            <label>产品介绍<textarea v-model.trim="product.description" maxlength="1000"></textarea></label>
            <small>方案变更仅应用于新工单，旧标签依照原方案查询和验证。</small>
            <button v-if="canEdit" class="pprimary" :disabled="busy">保存设置</button>
          </fieldset>
        </form>
        <form v-else-if="panel === 'job'" @submit.prevent="submitJob">
          <label
            >生产批次<select v-model="job.batchId" @change="!job.batchId && (job.units = 0)">
              <option :value="null">单独制作物流标签</option>
              <option v-for="b in catalog.batches" :key="b.id" :value="b.id">
                {{ b.name }} · {{ b.batchNo }}
              </option>
            </select></label
          >
          <label
            >标签模板<select v-model="job.templateId">
              <option :value="null">标准产品标签 · 70 × 40 mm</option>
              <option v-for="t in catalog.templates" :value="t.id" :key="t.id">
                {{ t.name }} · V{{ t.version }}
              </option>
            </select></label
          >
          <label v-if="selectedBatch"
            >单品数量 · {{ mode(selectedBatch.mode)
            }}<input required type="number" min="0" max="100000" v-model.number="job.units"
          /></label>
          <div class="pduo">
            <label
              >箱标数量<input required type="number" min="0" max="100000" v-model.number="job.cartons"
            /></label>
            <label
              >托盘标数量<input required type="number" min="0" max="100000" v-model.number="job.pallets"
            /></label>
          </div>
          <div class="pcallout">
            <p>预占 {{ job.units || 0 }} 件单品额度和 {{ totalLog }} 个物流码额度。</p>
            <small
              >当前可用 {{ stock('UNIT') }} 件单品、{{ stock('LOGISTICS') }} 个物流码。每张工单最多 100,000
              套。</small
            >
            <small>扫码地址 {{ job.site }}</small>
            <p v-if="!afford" class="pdanger">额度不足，请调整数量或增购。</p>
          </div>
          <button class="pprimary" :disabled="busy || !afford || job.units + totalLog < 1">提交工单</button>
        </form>

        <template v-else-if="panel === 'detail'">
          <div class="pcallout">
            <div class="ptools">
              <span class="ptag" :class="'p' + active.status">{{ status[active.status] }}</span
              ><strong>{{ active.units }} 件 · {{ active.cartons }} 箱 · {{ active.pallets }} 托</strong>
            </div>
            <small>{{ mode(active.mode) }} · 已生成 {{ active.generated }} / {{ active.quantity }} 套</small>
            <small v-if="active.status === 'READY'"
              >已领取 {{ active.issued }} / {{ active.quantity }} 套<span
                v-if="active.nextStart <= active.quantity"
              >
                · 待领取序号自 {{ active.nextStart }} 开始</span
              ></small
            >
            <small v-if="active.status === 'DELIVERED'"
              >已交付 {{ active.delivered }} 套，损耗 {{ active.lost }} 套</small
            >
            <progress
              v-if="['QUEUED', 'PRINTING'].includes(active.status)"
              :max="active.quantity"
              :value="active.generated"
            ></progress>
          </div>
          <div class="ptools" v-if="canEdit">
            <button
              class="pprimary"
              :disabled="busy"
              v-if="active.status === 'READY' || active.demo"
              @click="beginExport"
            >
              <Download />打印与导出
            </button>
            <button
              class="poutline"
              :disabled="busy || !active.printCount"
              v-if="active.status === 'READY'"
              @click="confirmDelivery"
            >
              <Check />确认交付
            </button>
            <button
              class="poutline"
              :disabled="busy"
              v-if="active.status === 'FAILED'"
              @click="workflow(active.id, 'retry')"
            >
              重试任务
            </button>
            <button
              class="pdanger"
              :disabled="busy"
              v-if="!['CANCELLED', 'DELIVERED'].includes(active.status)"
              @click="workflow(active.id, 'cancel')"
            >
              取消工单
            </button>
          </div>
          <small v-if="active.status === 'READY'"
            >核对文件、抽检样张后再确认交付。确认后仅能通过审批补印。</small
          >
          <h3>标签清单</h3>
          <button class="psingle" v-for="r in active.labels.slice(0, 50)" :key="r.id" @click="preview(r)">
            <QrCode /><span
              >{{ r.seq || '换标' }} · {{ kindName[r.kind] }}<small>{{ r.token }}</small></span
            ><span class="pspacer" /> <span class="ptag" :class="'p' + r.status">{{ status[r.status] }}</span
            ><ChevronRight />
          </button>
          <div v-if="active.labels.length > 50 || detailOffset" class="ppager">
            <button :disabled="!detailOffset" @click="view(active.id, detailOffset - 50)">上一页</button>
            <button :disabled="active.labels.length <= 50" @click="view(active.id, detailOffset + 50)">
              下一页
            </button>
          </div>
          <h3>工单记录</h3>
          <div v-for="(event, index) in active.events" :key="index" class="pevent">
            {{ event.action }} · {{ event.actor || '后台任务' }}
            <small>{{ date(event.time) }}　{{ event.detail }}</small>
          </div>
        </template>
        <form v-else-if="panel === 'export'" @submit.prevent="exportOrder">
          <label
            >输出格式<select v-model="output">
              <option value="PDF">PDF 排版文件</option>
              <option value="PRINT">浏览器打印</option>
              <option value="SVG">SVG 矢量图压缩包</option>
              <option value="PNG">PNG 图片压缩包</option>
              <option value="CSV">CSV 印厂配对清单</option>
            </select></label
          >
          <label class="checkbox" v-if="output === 'CSV'"
            ><input type="checkbox" v-model="allCsv" />全部 {{ active.quantity }} 套</label
          >
          <div v-if="output !== 'CSV' || !allCsv" class="pduo">
            <label
              >起始序号<input
                type="number"
                required
                min="1"
                :max="active.quantity"
                v-model.number="rangeStart"
            /></label>
            <label
              >数量（最多 250 套）<input
                type="number"
                required
                min="1"
                :max="Math.min(250, active.quantity - rangeStart + 1)"
                v-model.number="rangeCount"
            /></label>
          </div>
          <p>
            共 {{ active.quantity }} 套，按单品、箱标、托盘标顺序输出。打印时请选择实际大小，关闭页眉和页脚。
          </p>
          <p v-if="active.mode !== 'SINGLE'" class="pcallout">
            文件含{{
              active.mode === 'INNER' ? '隐藏二维码' : '刮层验证码'
            }}，仅向授权印厂交付。内外标签按序列号配对印制，请勿将两者同时外露。
          </p>
          <div class="ptools">
            <button type="submit" class="pprimary" :disabled="busy">
              <Download />{{ output === 'PRINT' ? '打开打印窗口' : '下载文件' }}
            </button>
            <button type="button" :disabled="busy" @click="show('detail', active.orderNo)">返回工单</button>
          </div>
        </form>
        <form v-else-if="panel === 'deliver'" @submit.prevent="finishJob">
          <p>{{ active.orderNo }} · 共 {{ active.quantity }} 套。请核对实际成品数量及内外码配对。</p>
          <label
            >损耗序号（无损耗留空）<textarea v-model="lossText" placeholder="如 2, 5, 13"></textarea>
          </label>
          <label v-if="lossText.trim()"
            >损耗原因<input v-model.trim="lossReason" maxlength="240" required
          /></label>
          <p class="pcallout">确认后启用合格码并扣减额度，损耗码作废并释放预占。请先保存印刷文件。</p>
          <div class="ptools">
            <button type="submit" class="pprimary" :disabled="busy">确认启用</button>
            <button type="button" :disabled="busy" @click="show('detail', active.orderNo)">返回工单</button>
          </div>
        </form>
        <template v-else-if="panel === 'preview'">
          <div class="pcenter">
            <h3>{{ selection.name || selection.orderNo }}</h3>
            <p>{{ selection.serial || kindName[selection.kind] }} · {{ status[selection.status] }}</p>
            <img :src="qrUrl(selection.token, selection.site || site)" alt="外码" width="230" height="230" />
            <code>{{ selection.token }}</code>
            <small v-if="selection.status === 'PENDING'">等待工单交付，当前仅供抽检</small>
          </div>
          <div class="ppager">
            <button @click="copyToken"><Copy />复制标识</button>
            <a :href="'/s/' + selection.token" target="_blank" rel="noopener"><ArrowUpRight />打开扫码页</a>
          </div>
          <button class="poutline" v-if="page === 'print-jobs'" @click="show('detail', active.orderNo)">
            返回工单
          </button>
        </template>
        <form v-else-if="panel === 'change'" @submit.prevent="submitChange">
          <p>{{ kindName[selection.kind] }} · {{ selection.token }}</p>
          <label
            >申请方式<select v-model="request.action">
              <option value="REPLACE">旧码停用，签发新码</option>
              <option v-if="selection.kind !== 'UNIT'" value="REPRINT">补印原物流码</option>
            </select></label
          >
          <template v-if="request.action === 'REPRINT'">
            <label class="checkbox"
              ><input type="checkbox" required v-model="request.recovered" />旧标签已回收</label
            >
            <label class="checkbox"
              ><input type="checkbox" required v-model="request.intact" />原包装完整，清单一致</label
            >
          </template>
          <label
            >申请原因<textarea
              required
              v-model.trim="request.reason"
              maxlength="240"
              placeholder="记录损坏或遗失情况"
            ></textarea>
          </label>
          <p>审批后保留原有商品或包装身份，追溯和权益历史不变，不重复扣减额度。</p>
          <button class="pprimary" :disabled="busy">提交审批</button>
        </form>
        <p v-if="progress" class="pcallout" role="status">{{ progress }}</p>
        <p v-if="problem" class="perror" role="alert">{{ problem }}</p>
      </div>
    </dialog>
  </div>
</template>
<style>
.pprint {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 14px;
  color: var(--ink);
}
.pprint .ptools,
.pprint .ptabs,
.pprint .pactions,
.pprint .ppager,
.pprint .psearch,
.pprint .ptop {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.pprint .ptools {
  margin: 12px 0 18px;
}
.pprint .ptools input[type='search'],
.pprint .ptools select {
  max-width: 250px;
  width: 100%;
  font-size: 13px;
  padding: 10px 12px;
}
.pprint .pspacer {
  flex: 1;
}
.pprint .ptabs {
  border-radius: 12px;
  background: var(--side);
  padding: 4px;
  gap: 1px;
}
.pprint .ptabs button {
  font-size: 13px;
  color: var(--muted);
  padding: 7px 12px;
  border-radius: 9px;
}
.pprint .ptabs .pactive {
  color: var(--ink);
  background: var(--paper);
  box-shadow:
    0 1px 3px #0001,
    0 0 1px #0002;
  font-weight: 600;
}
.pprint .pprimary,
.pprint .pprimary:hover {
  background: var(--ink);
  color: var(--paper);
}
.pprint .pprimary:hover {
  opacity: 0.86;
}
.pprint .poutline {
  border: 1px solid var(--edge);
}
.pprint .pempty {
  text-align: center;
  padding: 64px 20px;
  border: 1px dashed var(--edge);
  border-radius: 18px;
}
.pprint .pempty svg {
  width: 32px;
  height: 32px;
  color: var(--muted);
  margin: 0 auto 14px;
}
.pprint .pempty h3 {
  font-size: 15px;
}
.pprint .pempty p {
  margin-top: 6px;
  font-size: 13px;
  color: var(--muted);
}
.pprint .plist {
  border-block: 1px solid var(--line);
}
.pprint .pentry {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  text-align: left;
  border-radius: 0;
  padding: 17px 10px;
  flex-wrap: wrap;
  min-width: 0;
}
.pprint .pentry + .pentry,
.pprint .psingle + .psingle {
  border-top: 1px solid var(--line);
}
.pprint .pentry > svg,
.pprint .psingle > svg {
  color: var(--muted);
  width: 16px;
}
.pprint .picon {
  display: grid;
  place-content: center;
  width: 40px;
  height: 40px;
  color: var(--ink);
  background: var(--side);
  border-radius: 11px;
  border: 1px solid var(--line);
  flex: none;
}
.pprint .pmajor {
  flex: 1.5 1 175px;
  min-width: 0;
}
.pprint .pfield {
  font-size: 13px;
  flex: 1 1 130px;
  min-width: 0;
}
.pprint small {
  color: var(--muted);
  line-height: 1.6;
  font-size: 12px;
  margin: 2px 0;
}
.pprint .ptag {
  display: inline-block;
  border-radius: 7px;
  padding: 3px 7px;
  font-size: 12px;
  line-height: 1.35;
  color: var(--muted);
  background: var(--hover);
  font-weight: 500;
}
.pprint .pACTIVE,
.pprint .pDELIVERED,
.pprint .pAPPROVED {
  background: var(--green);
  color: var(--good);
}
.pprint .pREADY,
.pprint .pWAITING,
.pprint .pFAILED {
  background: var(--tint);
  color: var(--warn);
}
.pprint .pperror,
.pprint .pdanger {
  color: var(--red);
}
.pprint .pperror {
  margin: 12px 0;
}
.pprint .pduo {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.pprint .pduo label {
  min-width: 0;
}
.pprint fieldset {
  border: 0;
  padding: 0;
  min-width: 0;
  margin: 0;
}
.pprint .ppager {
  justify-content: center;
  margin: 16px 0;
  font-size: 13px;
}
.pprint .psearch {
  flex-wrap: nowrap;
  max-width: 100%;
  gap: 2px;
}
.pprint .psearch input {
  min-width: 0;
}
.pprint .pbalance {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 26px;
  padding: 14px 16px;
  border-radius: 14px;
  background: var(--side);
  margin-bottom: 20px;
}
.pprint .pbalance > div {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  font-size: 13px;
}
.pprint .pbalance b {
  font-size: 17px;
}
.pprint .pbalance small {
  margin-left: 5px;
}
.pprint .psheet {
  width: min(500px, 100%);
  overflow-y: auto;
}
.pprint .psheet form {
  height: auto;
  display: block;
}
.pprint .psheet p {
  margin: 0 0 16px;
}
.pprint .psheet h3 {
  font-size: 15px;
  margin: 24px 0 10px;
}
.pprint .psheet form > button,
.pprint .psheet form fieldset > button {
  margin-top: 16px;
}
.pprint .ptop {
  position: sticky;
  top: 0;
  z-index: 3;
  justify-content: space-between;
  padding: 14px 20px;
  border-bottom: 1px solid var(--line);
  background: var(--paper);
}
.pprint .pcontent {
  padding: 22px;
}
.pprint .psheet textarea {
  resize: vertical;
  font: inherit;
  font-weight: 400;
  color: var(--ink);
  background: var(--paper);
  min-height: 80px;
  padding: 12px;
  border-radius: 10px;
  border: 1px solid var(--edge);
}
.pprint .psheet dl {
  display: grid;
  grid-template-columns: 100px 1fr;
  gap: 14px 0;
  margin-bottom: 24px;
}
.pprint .psheet dt {
  color: var(--muted);
}
.pprint .psheet dd {
  margin: 0;
}
.pprint .pcallout {
  border-radius: 12px;
  padding: 14px 16px;
  margin: 12px 0 18px;
  background: var(--side);
  font-size: 13px;
}
.pprint .pcallout p,
.pprint .pcallout .ptools {
  margin: 0 0 5px;
}
.pprint .psingle {
  text-align: left;
  width: 100%;
  padding: 11px 4px;
  border-radius: 0;
}
.pprint .pevent {
  margin: 9px 0 16px;
  border-left: 2px solid var(--edge);
  padding-left: 12px;
  font-size: 13px;
}
.pprint .pcenter {
  text-align: center;
}
.pprint .pcenter img {
  display: block;
  margin: 20px auto;
  border-radius: 12px;
}
.pprint .psheet progress {
  accent-color: var(--good);
  width: 100%;
}
@media (max-width: 720px) {
  .pprint .pentry {
    align-items: flex-start;
    position: relative;
    gap: 8px;
    padding: 14px 4px;
  }
  .pprint .pmajor {
    flex: 1 1 calc(100% - 60px);
  }
  .pprint .pentry > svg {
    display: none;
  }
  .pprint .pentry .pfield {
    flex: 1 1 115px;
  }
  .pprint .pentry:has(.picon) .pfield:first-of-type {
    margin-left: 48px;
  }
  .pprint .ptools:has(.ptabs) .pspacer {
    display: none;
  }
  .pprint .ptabs {
    width: 100%;
  }
  .pprint .ptabs button {
    flex: 1;
    justify-content: center;
  }
  .pprint .psearch {
    flex: 1;
  }
  .pprint .ptools .psearch input[type='search'] {
    max-width: none;
  }
  .pprint .pcontent {
    padding: 16px;
  }
  .pprint .psingle small {
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
}
</style>
