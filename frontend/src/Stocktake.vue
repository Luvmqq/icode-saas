<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  ArrowLeft,
  Check,
  ClipboardCheck,
  ListChecks,
  Plus,
  RefreshCw,
  ScanLine,
  Search,
  ShieldCheck,
} from '@lucide/vue'
import { api, can, notify, type Row } from './api'
import Scan from './flowScan.vue'
import Grid from './flowTable.vue'

defineProps<{ page: string }>()
const base = '/v2/flow/stocktakes'
const busy = ref(false),
  error = ref('')
const options = ref<Row[]>([]),
  records = ref<Row[]>([])
const detail = ref<Row>()
const site = ref(0),
  maker = ref(0),
  note = ref(''),
  reason = ref(''),
  codes = ref('')
const filter = ref(''),
  q = ref(''),
  after = ref(0),
  selected = ref<number[]>([])
const reviewed = ref(false),
  mode = ref<'LOST' | 'FOUND'>('FOUND')
const statuses: Record<string, string> = {
  OPEN: '盘点中',
  REVIEW: '待复核',
  CLOSED: '已结案',
  CANCELLED: '已取消',
  EXPECTED: '未核对',
  MATCHED: '相符',
  HOLD: '隔离待查',
  LOST: '已盘亏',
  FOUND: '已找回',
}
const current = computed(() => detail.value)
const writable = computed(() => options.value.filter((o) => o.writable))
const warehouses = computed(() => [...new Map(writable.value.map((w) => [w.warehouse_id, w])).values()])
const makers = computed(() => writable.value.filter((o) => o.warehouse_id === site.value))
const wholeWarehouse = computed(() => makers.value[0]?.wholeWarehouse)
function selectMaker() {
  maker.value = wholeWarehouse.value ? 0 : makers.value[0]?.maker_id || 0
}
const quantity = computed(() =>
  makers.value
    .filter((m) => !maker.value || m.maker_id === maker.value)
    .reduce((n, m) => n + Number(m.qty), 0),
)
const canReview = computed(
  () =>
    current.value?.approve &&
    ['REVIEW', 'CLOSED'].includes(current.value.state) &&
    Number(current.value.held) + Number(current.value.lost) > 0,
)
const holds = computed(
  () => current.value?.lines.filter((x: Row) => x.state === 'HOLD').map((x: Row) => x.item_id) || [],
)
function date(v?: string) {
  return v?.slice(0, 16).replace('T', ' ') || '—'
}
function reset() {
  codes.value = reason.value = q.value = filter.value = ''
  after.value = 0
  selected.value = []
  reviewed.value = false
  mode.value = 'FOUND'
}
async function run(task: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await task()
  } catch (e: any) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
function list() {
  return run(async () => {
    const data = await api(base)
    detail.value = undefined
    options.value = data.options
    records.value = data.records
    if (!warehouses.value.some((w) => w.warehouse_id === site.value))
      site.value = warehouses.value[0]?.warehouse_id || 0
    if (!makers.value.some((m) => m.maker_id === maker.value)) selectMaker()
    reset()
  })
}
async function read(id: number) {
  detail.value = await api(
    base +
      '/' +
      id +
      '?' +
      new URLSearchParams({ q: q.value, state: filter.value, after: String(after.value) }),
  )
  selected.value = []
  reviewed.value = false
}
function open(id: number) {
  run(async () => {
    reset()
    await read(id)
  })
}
function start() {
  run(async () => {
    const data = await api(base, 'POST', { warehouseId: site.value, makerId: maker.value, note: note.value })
    note.value = ''
    reset()
    await read(data.id)
  })
}
function search(cursor = 0) {
  run(async () => {
    after.value = cursor
    await read(current.value!.id)
  })
}
function post(action: string) {
  const c = current.value!
  let body: Row
  const reasonText = reason.value.trim()
  switch (action) {
    case 'scan':
      body = { codes: codes.value }
      break
    case 'review':
      body = { action: mode.value, codes: codes.value, items: selected.value, reason: reasonText }
      if (
        !window.confirm(
          mode.value === 'FOUND'
            ? '核实单品标签后，找回的商品将恢复可售。确认继续？'
            : '确认将所选 ' + selected.value.length + ' 件隔离商品登记为盘亏并解除包装关联？',
        )
      )
        return
      break
    case 'cancel':
      if (!window.confirm('取消本次盘点并保留操作记录？')) return
      body = { reason: reasonText, missing: c.waiting }
      break
    default:
      if (
        !window.confirm(
          c.waiting
            ? '确认将 ' + c.waiting + ' 件未核对商品隔离待查？隔离期间无法销售和发货。'
            : '本次盘点数量一致，确认结案？',
        )
      )
        return
      body = { reason: reasonText, missing: c.waiting }
  }
  run(async () => {
    const r = await api(base + '/' + c.id + '/' + action, 'POST', body)
    notify(
      action === 'scan'
        ? '新增核对 ' + r.count + ' 件' + (r.repeated ? '，重复 ' + r.repeated + ' 件' : '')
        : action === 'review'
          ? '已复核 ' + r.count + ' 件'
          : action === 'cancel'
            ? '盘点已取消'
            : r.isolated
              ? '已隔离 ' + r.isolated + ' 件'
              : '盘点已结案',
    )
    reset()
    if (action === 'submit' && r.isolated) filter.value = 'HOLD'
    await read(c.id)
  })
}
function switchMode(target: 'LOST' | 'FOUND') {
  mode.value = target
  filter.value = target === 'LOST' ? 'HOLD' : ''
  codes.value = q.value = reason.value = ''
  search()
}
onMounted(list)
</script>
<template>
  <div class="ct pi-stack" :aria-busy="busy">
    <div class="error" role="alert" v-if="error">{{ error }}</div>
    <template v-if="!current">
      <form v-if="can('flow.write') && warehouses.length" class="pi-card" @submit.prevent="start">
        <h3><ClipboardCheck /> 新建盘点</h3>
        <div class="fields">
          <label
            >仓库<select v-model.number="site" @change="selectMaker">
              <option v-for="w in warehouses" :key="w.warehouse_id" :value="w.warehouse_id">
                {{ w.warehouse }}
              </option>
            </select></label
          >
          <label
            >厂家<select v-model.number="maker">
              <option v-if="wholeWarehouse" :value="0">全仓厂家</option>
              <option v-for="m in makers" :key="m.maker_id" :value="m.maker_id">
                {{ m.manufacturer }} · {{ m.qty }} 件
              </option>
            </select></label
          >
          <label>盘点备注<input v-model.trim="note" maxlength="200" placeholder="如 月末例行盘点" /></label>
        </div>
        <div class="pi-row">
          <button type="submit" class="primary" :disabled="busy || !quantity"><Plus />发起盘点</button>
          <span>预计 {{ quantity }} 件，按发起时的在库清单核对。盘点期间请暂停相关商品流转。</span>
        </div>
      </form>
      <p class="pi-hint" v-else-if="!busy && can('flow.write')">
        当前权限范围内没有可盘点库存。请先完成商品入库。
      </p>
      <div class="pi-row">
        <h3>盘点记录</h3>
        <button class="secondary" @click="list" :disabled="busy"><RefreshCw />刷新</button>
      </div>
      <Grid
        :rows="records"
        :columns="{
          id: '盘点单',
          warehouse: '仓库',
          manufacturer: '厂家',
          matched: '相符 / 账面',
          held: '待复核',
          lost: '已盘亏',
          state: '状态',
          created_at: '发起时间',
        }"
        empty="还没有盘点记录"
      >
        <template #cell="{ item, column, value }">
          <span v-if="column === 'state'" class="tag" :class="{ warn: value === 'REVIEW' }">{{
            statuses[value]
          }}</span>
          <span v-else-if="column === 'id'">#{{ value }} · {{ item.operator_name }}</span>
          <span v-else-if="column === 'matched'">{{ value }} / {{ item.total }}</span>
          <span v-else-if="column === 'created_at'">{{ date(value) }}</span>
          <span v-else>{{ value ?? '全仓' }}</span>
        </template>
        <template #tools="{ item }"
          ><button @click="open(item.id)" :disabled="busy">
            {{ item.state === 'OPEN' ? '继续盘点' : item.state === 'REVIEW' ? '查看差异' : '查看' }}
          </button></template
        >
      </Grid>
    </template>
    <template v-else>
      <div class="pi-row">
        <button @click="list" class="secondary" :disabled="busy"><ArrowLeft />记录</button>
        <h3>盘点 #{{ current.id }} · {{ current.warehouse }}</h3>
        <span class="tag" :class="{ warn: current.state === 'REVIEW' }">{{ statuses[current.state] }}</span>
        <button @click="search(after)" class="secondary" :disabled="busy"><RefreshCw />刷新</button>
      </div>
      <div class="ct-totals pi-card">
        <div><small>账面</small>{{ current.total }}</div>
        <div><small>已核对</small>{{ current.matched }}</div>
        <div><small>未核对</small>{{ current.waiting }}</div>
        <div><small>隔离待查</small>{{ current.held }}</div>
        <div><small>已盘亏</small>{{ current.lost }}</div>
        <div><small>已找回</small>{{ current.found }}</div>
        <progress :max="current.total" :value="current.total - current.waiting - current.held"></progress>
        <small
          >{{ current.manufacturer || '全仓厂家' }} · {{ current.operator_name }} ·
          {{ date(current.created_at) }}</small
        >
      </div>
      <div v-if="current.state === 'OPEN' && current.write" class="pi-grid">
        <form @submit.prevent="post('scan')" class="pi-card">
          <h3><ScanLine /> 扫码核对</h3>
          <Scan v-model="codes" multiple placeholder="单品码、箱码或托盘码，每行一个" />
          <p class="pi-hint">整箱整托一次核对，重复扫描不重复计数。单厂盘点请分厂扫描。</p>
          <button type="submit" class="primary" :disabled="busy || !codes.trim()"><Check />核对标签</button>
        </form>
        <div class="pi-card">
          <h3><ListChecks /> 确认实盘结果</h3>
          <label
            >处理说明<input v-model="reason" maxlength="200" placeholder="填写核对结果、差异原因或取消原因"
          /></label>
          <label class="checkbox"
            ><input v-model="reviewed" type="checkbox" />{{
              current.waiting
                ? '已核对实物，确认将 ' + current.waiting + ' 件未核对商品隔离'
                : '已核对全部实物，确认无差异'
            }}</label
          >
          <div class="pi-row">
            <button class="primary" :disabled="busy || !reason.trim() || !reviewed" @click="post('submit')">
              提交盘点
            </button>
            <button class="secondary" :disabled="busy || !reason.trim()" @click="post('cancel')">
              取消盘点
            </button>
          </div>
        </div>
      </div>
      <div v-if="canReview" class="pi-card">
        <div class="pi-row">
          <h3><ShieldCheck /> 差异复核</h3>
          <button
            :class="mode === 'FOUND' ? 'primary' : 'secondary'"
            @click="switchMode('FOUND')"
            :disabled="busy"
          >
            找回恢复
          </button>
          <button
            v-if="current.held"
            :class="mode === 'LOST' ? 'primary' : 'secondary'"
            @click="switchMode('LOST')"
            :disabled="busy"
          >
            确认盘亏
          </button>
        </div>
        <p class="pi-hint">
          {{
            mode === 'FOUND'
              ? '扫描已找回的单品标签。隔离或盘亏商品通过复核后恢复可售。'
              : '请在下方勾选已核实短缺的单品。确认后解除包装关联并记录盘亏。'
          }}
        </p>
        <label v-if="mode === 'FOUND'">找回单品<Scan v-model="codes" multiple /></label>
        <div class="pi-row">
          <input v-model="reason" aria-label="复核意见" maxlength="200" placeholder="填写复核意见" />
          <button
            class="primary"
            @click="post('review')"
            :disabled="busy || !reason.trim() || (mode === 'FOUND' ? !codes.trim() : !selected.length)"
          >
            {{ mode === 'FOUND' ? '核验并恢复' : '批准盘亏 ' + selected.length + ' 件' }}
          </button>
        </div>
      </div>
      <form class="pi-row" @submit.prevent="search()">
        <h3>盘点明细</h3>
        <select v-model="filter" @change="search()" aria-label="明细状态">
          <option value="">全部状态</option>
          <option
            v-for="state in ['EXPECTED', 'MATCHED', 'HOLD', 'LOST', 'FOUND']"
            :key="state"
            :value="state"
          >
            {{ statuses[state] }}
          </option>
        </select>
        <input v-model.trim="q" type="search" aria-label="盘点查询" placeholder="单品码、序号或批号" />
        <button type="submit" class="secondary" :disabled="busy"><Search />查询</button>
        <button
          type="button"
          v-if="canReview && mode === 'LOST' && holds.length"
          class="secondary"
          @click="selected = selected.length === holds.length ? [] : holds"
        >
          {{ selected.length === holds.length ? '取消全选' : '全选本页待查' }}
        </button>
      </form>
      <Grid
        :rows="current.lines"
        :columns="{
          name: '商品',
          manufacturer: '厂家',
          batch_no: '生产批号',
          state: '核对状态',
          scanner: '盘点人员',
          reviewer: '复核人员',
        }"
        empty="没有符合条件的明细"
      >
        <template #cell="{ item, column, value }">
          <span v-if="column === 'state'" class="tag" :class="{ warn: ['HOLD', 'LOST'].includes(value) }">{{
            statuses[value]
          }}</span>
          <span v-else
            >{{ value || '—' }}
            <small v-if="column === 'name'">{{ item.serial }}</small>
            <small v-else-if="column === 'scanner' && value">{{ date(item.scanned_at) }}</small>
            <small v-else-if="column === 'reviewer' && value"
              >{{ date(item.reviewed_at) }} · {{ item.result }}</small
            >
          </span>
        </template>
        <template #tools="{ item }" v-if="canReview && mode === 'LOST'"
          ><label class="checkbox" v-if="item.state === 'HOLD'"
            ><input type="checkbox" v-model="selected" :value="item.item_id" />选择</label
          ></template
        >
      </Grid>
      <div class="pi-row" v-if="after || current.next">
        <button class="secondary" v-if="after" @click="search()">返回首页</button>
        <button class="secondary" v-if="current.next" @click="search(current.next)">下一页</button>
      </div>
      <details class="pi-card">
        <summary>盘点与审批日志</summary>
        <div class="pi-list" v-for="entry in current.log" :key="entry.id">
          <div>
            {{ entry.action }}<span v-if="entry.quantity"> · {{ entry.quantity }} 件</span
            ><small v-if="entry.note">{{ entry.note }}</small>
          </div>
          <small>{{ entry.name }} · {{ date(entry.created_at) }}</small>
        </div>
      </details>
    </template>
  </div>
</template>
<style scoped>
.ct h3 {
  font-size: 16px;
  font-weight: 600;
  display: flex;
  gap: 8px;
  align-items: center;
  margin: 0;
}
.ct .pi-row > h3 {
  flex: 1;
  margin: 0;
  min-width: fit-content;
}
.ct .pi-row > span:not(.tag),
.ct small {
  font-size: 13px;
  color: var(--muted);
}
.ct small {
  display: block;
  max-width: 310px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.fields {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.ct .tag {
  display: inline-flex;
  align-items: center;
  background: var(--green);
  color: var(--good);
  font-size: 12px;
  border-radius: 99px;
  padding: 3px 9px;
}
.ct .tag.warn {
  background: var(--tint);
  color: var(--warn);
}
.ct-totals {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 12px;
  font-size: 24px;
  font-weight: 550;
}
.ct-totals small {
  font-weight: 400;
}
.ct-totals > small,
.ct-totals > progress {
  grid-column: 1/-1;
  max-width: none;
}
.ct-totals progress {
  accent-color: var(--good);
  width: 100%;
  height: 7px;
}
.ct .pi-card .checkbox {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0 16px;
}
.ct .pi-card :deep(.scanField textarea) {
  width: 100%;
}
.ct .checkbox input {
  width: 15px;
  flex: none;
}
.ct .pi-card .pi-row + label {
  margin-top: 12px;
}
.ct :deep(.cell-actions label) {
  margin: 0;
}
.ct button {
  white-space: nowrap;
}
.ct .pi-card > h3 {
  margin: 0 0 16px;
}
@media (max-width: 720px) {
  .fields {
    grid-template-columns: 1fr;
    gap: 0;
  }
  .ct-totals {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    font-size: 22px;
  }
  .ct .pi-row > input,
  .ct .pi-row > select,
  .ct .pi-row > h3 {
    flex-basis: 100%;
  }
  .ct .pi-card {
    padding: 16px;
  }
}
</style>
