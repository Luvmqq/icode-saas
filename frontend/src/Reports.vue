<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Download,
  RefreshCw,
  Pencil,
  Plus,
  Save,
  Trash2,
  GripVertical,
  Maximize,
  Minimize,
  X,
  Search,
  Copy,
  RotateCcw,
  FileSpreadsheet,
} from '@lucide/vue'
import { api, me, can, notify, type Row } from './api'
import ReportsChart from './reportsChart.vue'

const props = defineProps<{ page: string }>()
const base = '/v2/reports'
const tableHeaders = ['时间（北京）', '编号', '对象', '分类', '地区', '数值', '说明']
const facetName: Record<string, string> = { line: '趋势', bar: '分类', map: '区域分布', pie: '构成' }
const types: Record<string, string> = {
  number: '指标卡',
  line: '趋势线',
  bar: '柱状图',
  pie: '构成占比',
  map: '区域分布',
}
interface Tile {
  metric: string
  chart: string
  width: number
  height: number
}
interface Topic {
  key: string
  title: string
  unit: string
  cached: boolean
}
const topics = ref<Topic[]>([]),
  boards = ref<Row[]>([]),
  board = ref<Row>({}),
  tiles = ref<Tile[]>([])
const busy = ref(false),
  progress = ref(''),
  error = ref(''),
  clock = ref<Row>({}),
  result = ref<Row>({}),
  summary = ref<Row>({})
const editing = ref(false),
  drilled = ref(false),
  full = ref(false),
  host = ref<HTMLElement>(),
  refresh = ref(60)
const facet = ref('line'),
  days = ref(30),
  current = ref(0),
  selectedSource = ref(''),
  dragging = ref(-1),
  over = ref(-1)
const filter = ref({ topic: '', from: '', to: '', search: '', category: '', area: '', offset: 0 })
const savedQuery = ref<Row>({})
const pendingFilter = computed(
  () =>
    !!result.value.topic &&
    (['from', 'to', 'search'] as const).some((k) => filter.value[k] !== (savedQuery.value[k] || '')),
)
let disposed = false
const mode = computed(() => props.page === 'dashboard' && !drilled.value)
const currentTopic = computed(() => topics.value.find((v) => v.key === filter.value.topic))
const values = computed(() =>
  facet.value === 'line'
    ? result.value.days
    : facet.value === 'bar' || facet.value === 'pie'
      ? result.value.categories
      : result.value.areas,
)
const num = (v: any) =>
  typeof v === 'number' ? v.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) : '—'
const subtitle = computed(() => (result.value.topic === 'efficiency' ? '平均耗时' : '合计'))
const rate = computed(() =>
  result.value.count
    ? (((result.value.categories?.['已核销'] || 0) * 100) / result.value.count).toFixed(1) + '%'
    : '—',
)
const own = computed(() => !board.value.id || board.value.ownerId === me.value?.id)
const visibleBoards = computed(() => boards.value.filter((b) => b.tiles?.length))
const mk = (metric: string, chart: string, width = 1): Tile => ({ metric, chart, width, height: 1 })
const title = (key: string) => topics.value.find((v) => v.key === key)?.title || '未授权指标'
const unit = (key: string) => topics.value.find((v) => v.key === key)?.unit || ''
const cached = (key: string) => !!topics.value.find((v) => v.key === key)?.cached
const ticket = ref(0)
function defaults() {
  const presets: Record<string, Tile[]> = {
    PLATFORM: [
      mk('tenants', 'number'),
      mk('orders', 'number'),
      mk('cash', 'number'),
      mk('usage', 'bar', 2),
      mk('plans', 'pie'),
      mk('refund', 'line'),
      mk('seats', 'bar', 2),
    ],
    MAKER: [
      mk('print', 'number'),
      mk('scans', 'number'),
      mk('redeemed', 'number'),
      mk('scans', 'map', 2),
      mk('coupons', 'line'),
      mk('stock', 'bar'),
      mk('output', 'line', 2),
    ],
    DEALER: [
      mk('stock', 'number'),
      mk('receiving', 'number'),
      mk('pending', 'number'),
      mk('input', 'line', 2),
      mk('output', 'bar'),
      mk('stock', 'map', 2),
      mk('returns', 'line'),
    ],
    STORE: [
      mk('stock', 'number'),
      mk('sales', 'number'),
      mk('store', 'number'),
      mk('input', 'line', 2),
      mk('stock', 'bar'),
      mk('store', 'line', 2),
      mk('returns', 'bar'),
    ],
  }
  const kind = me.value?.kind || 'MAKER'
  const tiles = (presets[kind] || presets.MAKER).filter((t) => topics.value.some((e) => e.key === t.metric))
  return tiles.length ? tiles : topics.value.slice(0, 6).map((t) => mk(t.key, t.cached ? 'line' : 'bar'))
}
function chartData(t: Tile) {
  const m = summary.value[t.metric]
  if (!m) return {}
  if (t.chart === 'pie') return m.categories ?? m.areas
  if (t.chart === 'map') return m.areas
  if (t.chart === 'bar') return m.categories ?? m.days
  return m.days
}
function selectBoard(id: number) {
  const b = visibleBoards.value.find((v) => v.id === id)
  current.value = b?.id || 0
  board.value = b ? { ...b } : { name: '经营概览', shared: false }
  tiles.value = b ? b.tiles.map((t: Tile) => ({ ...t })) : defaults()
  editing.value = false
}
let timer: number | undefined
function stop() {
  window.clearTimeout(timer)
}
function nextRefresh() {
  stop()
  if (!disposed && mode.value && refresh.value > 0 && !editing.value)
    timer = window.setTimeout(() => loadBoard(false), refresh.value * 1000)
}
async function action(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  progress.value = ''
  try {
    await fn()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
    progress.value = ''
  }
}
async function catalog() {
  const data = await api(base + '/catalog')
  topics.value = data.topics
  clock.value = data.clock
  if (!topics.value.some((t) => t.key === selectedSource.value))
    selectedSource.value = topics.value[0]?.key || ''
}
async function hydrateBoard(reset = false) {
  const old = current.value
  const [list, data] = await Promise.all([
    api<Row[]>(base + '/boards'),
    api(base + '/summary?days=' + days.value),
  ])
  if (!mode.value) return
  boards.value = list
  summary.value = data.data
  clock.value = data.clock
  if (!editing.value) selectBoard(reset ? 0 : old)
}
async function loadBoard(reset = false) {
  if (busy.value) {
    nextRefresh()
    return
  }
  await action(async () => {
    try {
      await catalog()
      await hydrateBoard(reset)
    } catch (e) {
      summary.value = {}
      topics.value = []
      boards.value = []
      tiles.value = []
      throw e
    }
  })
  nextRefresh()
}
function resetFilter(topic: string) {
  filter.value = { topic, from: '', to: '', search: '', category: '', area: '', offset: 0 }
}
async function query(offset = 0) {
  const f = filter.value
  const request = { ...f, offset, from: f.from || null, to: f.to || null }
  const seq = ++ticket.value
  result.value = {}
  if (!f.topic) return
  const next = await api(base + '/query', 'POST', request)
  if (seq !== ticket.value) return
  result.value = next
  savedQuery.value = request
  filter.value.offset = offset
  if (next.clock) clock.value = next.clock
}
function runQuery(offset = 0) {
  action(() => query(offset))
}
function filterBy(k: string) {
  if (!k || busy.value || pendingFilter.value) return
  if (facet.value === 'line') {
    filter.value.from = k
    filter.value.to = k
  } else if (facet.value === 'bar' || facet.value === 'pie') filter.value.category = k
  else filter.value.area = k
  runQuery()
}
function chooseTopic() {
  resetFilter(filter.value.topic)
  facet.value = currentTopic.value?.cached ? 'line' : 'bar'
  runQuery()
}
function quickRange(n: number) {
  const day = (i: number) => new Date(Date.now() + 8 * 3600 * 1000 - i * 86400000).toISOString().slice(0, 10)
  filter.value.from = n ? day(n - 1) : ''
  filter.value.to = n ? day(0) : ''
  runQuery()
}
function clearPart(key: 'area' | 'category') {
  filter.value[key] = ''
  runQuery()
}
function openDetail(t: Tile, point?: string) {
  if (editing.value || busy.value) return
  stop()
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  full.value = false
  drilled.value = true
  resetFilter(t.metric)
  const m = summary.value[t.metric]
  if (cached(t.metric)) {
    const today = Date.now() + 8 * 3600 * 1000
    filter.value.to = new Date(today).toISOString().slice(0, 10)
    filter.value.from = new Date(today - (days.value - 1) * 86400000).toISOString().slice(0, 10)
  }
  facet.value = cached(t.metric) ? 'line' : 'bar'
  if (point) {
    if (t.chart === 'map' || (t.chart === 'pie' && !m.categories)) {
      filter.value.area = point
      facet.value = 'map'
    } else if ((t.chart === 'pie' || t.chart === 'bar') && m.categories) {
      filter.value.category = point
      facet.value = 'bar'
    } else {
      filter.value.from = point
      filter.value.to = point
    }
  }
  runQuery()
}
function returnBoard() {
  drilled.value = false
  loadBoard()
}
function download(kind: string) {
  if (pendingFilter.value) return
  action(async () => {
    progress.value = '核对下载权限'
    const { id } = await api(base + '/downloads', 'POST', { kind, filter: savedQuery.value })
    const data = await api(base + '/downloads/' + id, 'POST')
    progress.value = '生成文件'
    const { exportSheet, exportPdf } = await import('./reportsExport')
    if (kind === 'XLSX') await exportSheet(data)
    else await exportPdf(data, (s) => (progress.value = s))
    notify('已导出 ' + data.count + ' 行')
  })
}
function edit(copy = false) {
  stop()
  if (copy) {
    board.value = { name: String(board.value.name).slice(0, 66) + ' 副本', shared: false }
    current.value = 0
  }
  editing.value = true
}
function save() {
  action(async () => {
    const b = board.value
    const result = await api(base + '/boards', 'POST', {
      id: b.id || null,
      version: b.version || null,
      name: b.name,
      shared: b.shared,
      tiles: tiles.value,
    })
    editing.value = false
    current.value = result.id
    await hydrateBoard()
    nextRefresh()
    notify(b.shared ? '已发布大屏' : '已保存私人布局')
  })
}
function removeBoard() {
  if (!window.confirm('确认删除大屏布局？不会删除业务记录。')) return
  action(async () => {
    await api(base + '/boards/' + current.value, 'DELETE')
    editing.value = false
    await hydrateBoard(true)
    nextRefresh()
  })
}
function move(from: number, to: number) {
  if (
    !editing.value ||
    from < 0 ||
    from >= tiles.value.length ||
    to === from ||
    to < 0 ||
    to >= tiles.value.length
  )
    return
  const part = tiles.value.splice(from, 1)[0]
  tiles.value.splice(to, 0, part)
}
function drop(i: number) {
  move(dragging.value, i)
  dragging.value = -1
  over.value = -1
}
function toggle() {
  if (document.fullscreenElement) document.exitFullscreen()
  else if (full.value) full.value = false
  else if (host.value?.requestFullscreen)
    host.value.requestFullscreen().catch(() => {
      full.value = true
    })
  else full.value = true
}
function changed() {
  full.value = document.fullscreenElement === host.value
}
function rebuild() {
  action(async () => {
    await api(base + '/rebuild', 'POST')
    clock.value.requested = true
    notify('已提交全量重算，下次后台汇总后可重新核对')
  })
}
document.addEventListener('fullscreenchange', changed)
watch(
  () => props.page,
  async () => {
    ticket.value++
    stop()
    editing.value = false
    drilled.value = false
    full.value = false
    result.value = {}
    topics.value = []
    error.value = ''
    summary.value = {}
    busy.value = false
    if (props.page === 'dashboard') {
      await loadBoard(true)
      return
    }
    await action(async () => {
      await catalog()
      const wanted =
        me.value?.duty === 'FINANCE'
          ? 'cash'
          : (
              { PLATFORM: 'tenants', MAKER: 'print', DEALER: 'stock', STORE: 'stock' } as Record<
                string,
                string
              >
            )[me.value?.kind || '']
      resetFilter(topics.value.find((t) => t.key === wanted)?.key || topics.value[0]?.key || '')
      facet.value = currentTopic.value?.cached ? 'line' : 'bar'
      await query()
    })
  },
  { immediate: true },
)
watch(refresh, nextRefresh)
onUnmounted(() => {
  disposed = true
  ticket.value++
  stop()
  document.removeEventListener('fullscreenchange', changed)
})
</script>

<template>
  <div class="rpt" ref="host" :class="{ rwide: full }">
    <div class="rmsg" v-if="error" role="alert">{{ error }}</div>
    <p v-if="progress" role="status">{{ progress }}</p>
    <p v-if="!topics.length" class="rhint">{{ busy ? '正在获取报表…' : '当前账号暂无可查看的报表。' }}</p>
    <template v-if="mode">
      <div class="rbar" v-if="!editing">
        <select
          aria-label="大屏布局"
          :disabled="busy"
          :value="current"
          @change="selectBoard(Number(($event.target as HTMLSelectElement).value))"
        >
          <option :value="0">经营概览</option>
          <option v-for="b in visibleBoards" :key="b.id" :value="b.id">
            {{ b.name }} · {{ b.shared ? '已发布' : '私人' }}
          </option>
        </select>
        <select :disabled="busy" aria-label="汇总天数" v-model.number="days" @change="loadBoard()">
          <option v-for="v in [7, 30, 90, 365]" :key="v" :value="v">近 {{ v }} 天</option>
        </select>
        <span class="rgrow" />
        <select aria-label="自动刷新" v-model.number="refresh">
          <option value="0">手动刷新</option>
          <option v-for="time in [30, 60, 300]" :key="time" :value="time">{{ time }} 秒刷新</option>
        </select>
        <button title="刷新大屏" aria-label="刷新大屏" :disabled="busy" @click="loadBoard()">
          <RefreshCw />
        </button>
        <button v-if="can('report.design') && own" class="routline" :disabled="busy" @click="edit()">
          <Pencil />{{ current ? '编辑布局' : '自定义大屏' }}
        </button>
        <button v-if="can('report.design') && current" :disabled="busy" @click="edit(true)">
          <Copy />复制
        </button>
        <button :title="full ? '退出全屏' : '全屏展示'" @click="toggle">
          <Minimize v-if="full" /><Maximize v-else />
        </button>
      </div>
      <template v-else>
        <div class="rbar">
          <input maxlength="72" v-model.trim="board.name" aria-label="大屏名称" placeholder="输入大屏名称" />
          <select v-model="selectedSource" aria-label="新增指标">
            <option v-for="t in topics" :key="t.key" :value="t.key">{{ t.title }}</option>
          </select>
          <button
            class="routline"
            :disabled="!selectedSource || tiles.length >= 16"
            @click="tiles.push(mk(selectedSource, 'bar'))"
          >
            <Plus />添加图表
          </button>
          <span class="rgrow" />
          <label class="checkbox"><input type="checkbox" v-model="board.shared" />发布至本工作空间</label>
          <button class="rmain" :disabled="busy || !board.name || !tiles.length" @click="save">
            <Save />保存
          </button>
          <button
            @click="
              () => {
                selectBoard(current)
                nextRefresh()
              }
            "
            :disabled="busy"
          >
            取消
          </button>
          <button v-if="current" @click="removeBoard" :disabled="busy" aria-label="删除大屏">
            <Trash2 />
          </button>
        </div>
        <small class="rhint"
          >拖动卡片排序，调整图表类型和网格尺寸。布局共享后，数据按查看人的当前权限加载。</small
        >
      </template>
      <div class="rclock">
        <span v-if="clock.synced"><CircleCheck />日汇总更新于 {{ clock.synced }}</span>
        <span v-else>后台正在准备汇总</span>
        <span>期间指标按近 {{ days }} 天统计，当前状态按实时记录查询。</span>
      </div>
      <div class="rgrid">
        <article
          v-for="(tile, i) in tiles"
          :key="i + '-' + tile.metric + '-' + tile.chart"
          class="rtile"
          :class="['rw' + tile.width, 'rh' + tile.height, { rdrag: over === i && editing }]"
          :draggable="editing"
          @dragstart="dragging = i"
          @dragover.prevent="over = i"
          @drop.prevent="drop(i)"
          @dragend="over = dragging = -1"
        >
          <div class="rhead">
            <GripVertical v-if="editing" /><strong>{{ title(tile.metric) }}</strong>
            <span class="rgrow" />
            <span v-if="!editing" class="rperiod">{{
              cached(tile.metric) ? '近 ' + days + ' 天' : '当前状态'
            }}</span>
            <button v-if="editing" @click="tiles.splice(i, 1)" title="移除图表"><X /></button>
            <button v-else @click="openDetail(tile)" title="查看明细"><ChevronRight /></button>
          </div>
          <div class="redits" v-if="editing">
            <select v-model="tile.metric" aria-label="指标">
              <option v-for="t in topics" :key="t.key" :value="t.key">{{ t.title }}</option>
            </select>
            <select v-model="tile.chart" aria-label="组件类型">
              <option v-for="(v, k) in types" :key="k" :value="k">{{ v }}</option>
            </select>
            <select v-model.number="tile.width" aria-label="宽度">
              <option v-for="n in [1, 2, 3]" :key="n" :value="n">宽 {{ n }} 列</option>
            </select>
            <select v-model.number="tile.height" aria-label="高度">
              <option v-for="n in [1, 2]" :key="n" :value="n">高 {{ n }} 行</option>
            </select>
            <button :disabled="i === 0" title="前移" @click="move(i, i - 1)"><ChevronLeft /></button>
            <button :disabled="i === tiles.length - 1" title="后移" @click="move(i, i + 1)">
              <ChevronRight />
            </button>
          </div>
          <div v-if="!summary[tile.metric]" class="rhint">暂无可用数据</div>
          <template v-else>
            <div class="rtotal" :class="{ rlarge: tile.chart === 'number' }">
              <button :disabled="editing" @click="openDetail(tile)">
                {{ num(summary[tile.metric].total) }} <span>{{ unit(tile.metric) }}</span>
              </button>
            </div>
            <ReportsChart
              v-if="tile.chart !== 'number'"
              :values="chartData(tile)"
              :kind="tile.chart"
              :unit="unit(tile.metric)"
              :dark="full"
              @pick="openDetail(tile, $event)"
            />
          </template>
        </article>
      </div>
    </template>
    <template v-else-if="topics.length">
      <div class="rbar">
        <button v-if="drilled" @click="returnBoard"><ArrowLeft />返回大屏</button>
        <select aria-label="报表类型" v-model="filter.topic" @change="chooseTopic" :disabled="busy">
          <option v-for="t in topics" :key="t.key" :value="t.key">{{ t.title }}</option>
        </select>
        <div class="rtabs">
          <button v-for="n in [0, 7, 30, 90]" :key="n" @click="quickRange(n)" :disabled="busy">
            {{ n ? '近 ' + n + ' 天' : '全部' }}
          </button>
        </div>
        <span class="rgrow" />
        <button
          class="routline"
          v-if="can('report.export')"
          :disabled="busy || pendingFilter || !result.count"
          @click="download('XLSX')"
        >
          <FileSpreadsheet />Excel
        </button>
        <button
          class="routline"
          v-if="can('report.export')"
          :disabled="busy || pendingFilter || !result.count"
          @click="download('PDF')"
        >
          <Download />PDF
        </button>
      </div>
      <form class="rbar" @submit.prevent="runQuery()">
        <input type="date" aria-label="起始日期" v-model="filter.from" :max="filter.to || undefined" />
        <span>至</span>
        <input type="date" aria-label="截止日期" v-model="filter.to" :min="filter.from || undefined" />
        <input
          type="search"
          v-model.trim="filter.search"
          maxlength="100"
          placeholder="名称、编号、批次或地区"
          aria-label="搜索记录"
        />
        <button class="rmain" :disabled="busy"><Search />查询</button>
        <button type="button" @click="chooseTopic" :disabled="busy"><RotateCcw />重置</button>
      </form>
      <p class="rhint" role="status" v-if="pendingFilter">
        筛选条件已更改，请点击查询更新明细后再翻页或导出。
      </p>
      <div class="rbar" v-if="filter.area || filter.category">
        <button class="routline" v-if="filter.area" @click="clearPart('area')">{{ filter.area }}<X /></button>
        <button class="routline" v-if="filter.category" @click="clearPart('category')">
          {{ filter.category }}<X />
        </button>
      </div>
      <template v-if="result.topic">
        <div class="rtile rpanel">
          <div class="rbar">
            <div class="rstat">
              <small>{{ result.title }} · {{ subtitle }}</small
              ><strong
                >{{ num(result.total) }} <i>{{ result.unit }}</i></strong
              >
            </div>
            <div v-if="result.topic === 'scans'" class="rstat">
              <small>被扫单品</small><strong>{{ num(result.distinct || 0) }} <i>件</i></strong>
            </div>
            <div v-else-if="result.topic === 'coupons'" class="rstat">
              <small>所选券核销率</small><strong>{{ rate }}</strong>
            </div>
            <div v-if="result.rollup !== undefined" class="rstat">
              <small>日汇总</small
              ><strong
                >{{ num(result.rollup) }} <i>{{ result.unit }}</i></strong
              >
            </div>
            <span class="rgrow" />
            <div class="rtabs">
              <button
                v-for="(v, k) in facetName"
                :class="{ ractive: facet === k }"
                :key="k"
                @click="facet = k"
              >
                {{ v }}
              </button>
            </div>
          </div>
          <ReportsChart :kind="facet" :values="values || {}" :unit="result.unit" @pick="filterBy" />
          <div class="rclock">
            <span>点击图表下钻，当前 {{ result.count }} 条明细</span>
            <span v-if="result.rollup !== undefined"
              >{{ result.consistent ? '汇总与明细一致' : '汇总与当前明细有差异' }} ·
              {{ result.clock?.synced || '等待汇总' }}</span
            >
            <span class="rgrow" />
            <button v-if="me?.owner" :disabled="busy || !!clock.requested" @click="rebuild">
              <RefreshCw />{{ clock.requested ? '重算排队中' : '全量重算' }}
            </button>
          </div>
        </div>
        <div v-if="result.rows.length" class="rtable">
          <table>
            <thead>
              <tr>
                <th v-for="h in tableHeaders" :key="h">{{ h }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, k) in result.rows" :key="k">
                <td>{{ row.time }}</td>
                <td>{{ row.ref }}</td>
                <td>{{ row.subject }}</td>
                <td>
                  <button
                    v-if="row.category"
                    :disabled="busy || pendingFilter"
                    @click="
                      () => {
                        filter.category = row.category
                        runQuery()
                      }
                    "
                  >
                    {{ row.category }}
                  </button>
                </td>
                <td>
                  <button
                    v-if="row.area"
                    :disabled="busy || pendingFilter"
                    @click="
                      () => {
                        filter.area = row.area
                        runQuery()
                      }
                    "
                  >
                    {{ row.area }}
                  </button>
                </td>
                <td>{{ num(row.value) }} {{ result.unit }}</td>
                <td>{{ row.note }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="rbar rpages" v-if="result.count > 40">
          <button
            :disabled="busy || pendingFilter || filter.offset === 0"
            @click="runQuery(filter.offset - 40)"
          >
            <ChevronLeft />上一页
          </button>
          <span>{{ filter.offset / 40 + 1 }} / {{ Math.ceil(result.count / 40) }}</span>
          <button
            :disabled="busy || pendingFilter || filter.offset + 40 >= result.count"
            @click="runQuery(filter.offset + 40)"
          >
            下一页<ChevronRight />
          </button>
        </div>
      </template>
    </template>
  </div>
</template>
<style scoped>
.rpt {
  min-width: 0;
  color: var(--ink);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.rpt button {
  font-size: 13px;
  gap: 6px;
  white-space: nowrap;
}
.rwide {
  position: fixed;
  inset: 0;
  z-index: 90;
  width: 100%;
  height: 100%;
  padding: 28px;
  overflow: auto;
  background: #0e151e;
  color-scheme: dark;
  --ink: #f2f8ff;
  --paper: #17212e;
  --side: #101923;
  --line: #2a384b;
  --edge: #405269;
  --muted: #a3b4ca;
  --hover: #29384b;
  --good: #43d6ae;
}
.rbar,
.rhead,
.rtabs,
.rclock,
.redits {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.rbar {
  margin-bottom: 14px;
}
.rpt .rbar input:not([type='checkbox']),
.rpt .rbar select,
.rpt .redits select {
  font-size: 13px;
  padding: 9px 10px;
  width: auto;
  max-width: 100%;
  font-weight: 450;
}
.rpt .rbar input[type='search'] {
  min-width: 160px;
  flex: 1;
  max-width: 320px;
}
.rpt .rbar label {
  margin: 0;
}
.rgrow {
  flex: 1;
}
.rpt .rmain,
.rpt .rmain:hover {
  background: var(--ink);
  color: var(--paper);
}
.rpt .routline {
  border: 1px solid var(--edge);
}
.rpt .rmain:hover {
  opacity: 0.85;
}
.rpt .rmsg {
  color: var(--red);
  margin: 0 0 14px;
}
.rpt .rhint,
.rpt .rperiod,
.rpt .rclock {
  color: var(--muted);
  font-size: 12px;
}
.rperiod {
  white-space: nowrap;
}
.rclock {
  margin: 12px 0 14px;
  gap: 12px;
}
.rclock span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.rclock svg {
  color: var(--good);
  width: 14px;
  height: 14px;
}
.rgrid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  align-items: stretch;
}
.rtile {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 126px;
  background: var(--paper);
  border-radius: 17px;
  padding: 17px;
  border: 1px solid var(--line);
  box-shadow: var(--shadow);
}
.rtile[draggable='true'] {
  cursor: grab;
}
.rtile.rdrag {
  box-shadow: inset 0 0 0 2px var(--good);
}
.rtile.rw2 {
  grid-column: span 2;
}
.rtile.rw3 {
  grid-column: span 3;
}
.rtile.rh2 {
  grid-row: span 2;
  min-height: 420px;
}
.rhead {
  flex-wrap: nowrap;
  gap: 4px;
}
.rhead strong {
  font-size: 14px;
  font-weight: 560;
}
.rhead button,
.redits button {
  padding: 4px 5px;
  color: var(--muted);
}
.redits {
  gap: 5px;
  margin: 10px 0 3px;
}
.rpt .redits select {
  padding: 6px;
  border-radius: 8px;
  font-size: 12px;
  flex: auto;
  max-width: 145px;
}
.rtotal button {
  font-size: 24px;
  font-weight: 580;
  padding: 0;
  margin: 10px 0;
  border-radius: 0;
  letter-spacing: -0.5px;
}
.rtotal button span {
  font-size: 12px;
  color: var(--muted);
  font-weight: 400;
}
.rtotal button:hover {
  background: transparent;
  color: var(--good);
}
.rtotal.rlarge button {
  font-size: 32px;
  margin: 14px 0 0;
}
.rtabs {
  padding: 3px;
  gap: 2px;
  background: var(--side);
  border: 1px solid var(--line);
  border-radius: 10px;
}
.rtabs button {
  padding: 5px 9px;
  font-size: 12px;
  color: var(--muted);
  border-radius: 7px;
}
.rtabs .ractive {
  box-shadow: 0 1px 3px #0001;
  background: var(--paper);
  color: var(--ink);
  font-weight: 550;
}
.rpanel {
  min-height: 370px;
  margin: 20px 0;
  padding: 20px 22px;
}
.rpanel .rbar {
  gap: 20px;
}
.rpanel .rclock {
  margin: 5px 0 0;
}
.rstat {
  min-width: 100px;
}
.rstat strong {
  font-size: 23px;
  letter-spacing: -0.45px;
  font-weight: 580;
}
.rstat i {
  font-size: 12px;
  font-weight: 400;
  font-style: normal;
  color: var(--muted);
}
.rtable {
  max-width: 100%;
  overflow: auto;
}
.rtable table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}
.rtable th,
.rtable td {
  white-space: nowrap;
  padding: 12px 9px;
  border-bottom: 1px solid var(--line);
}
.rtable td:last-child {
  white-space: normal;
  min-width: 120px;
}
.rtable th {
  font-weight: 480;
  color: var(--muted);
  background: var(--side);
}
.rtable td button {
  margin: -5px;
  padding: 5px 7px;
  color: var(--good);
}
.rpages {
  justify-content: center;
  margin-top: 12px;
}
@media (max-width: 1080px) {
  .rgrid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .rtile.rw3 {
    grid-column: span 2;
  }
}
@media (max-width: 680px) {
  .rgrid {
    display: flex;
    flex-direction: column;
  }
  .rgrid .rtile:has(.report-plot) {
    min-height: 260px;
  }
  .rgrid .rtile.rh2 {
    min-height: 400px;
  }
  .rwide {
    padding: 14px;
  }
  .rbar {
    gap: 6px;
  }
  .rbar .rgrow {
    display: none;
  }
  .rpanel {
    padding: 14px;
    min-height: 420px;
  }
  .rpt .rbar input[type='date'] {
    max-width: 45%;
    padding: 8px 5px;
  }
  .rpt .rbar input[type='search'] {
    min-width: 130px;
  }
  .rtabs button {
    font-size: 11px;
    padding: 6px;
  }
  .rpanel .rbar {
    gap: 8px;
  }
}
</style>
