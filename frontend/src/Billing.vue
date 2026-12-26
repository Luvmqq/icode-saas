<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Download, RefreshCw, FileCheck2, Plus } from '@lucide/vue'
import { can, type Row } from './api'
import { benefits, state, channels, money, count, cents, get, post, timestamp, download } from './billing'
import BillingModal from './BillingModal.vue'
import BillingStore from './BillingStore.vue'
import BillingDetail from './BillingDetail.vue'
import './billing.css'

const props = defineProps<{ page: string }>()
const route = useRoute()
const mode = computed(() => props.page.replace(/^billing-/, ''))
const sales = computed(() => mode.value === 'sales'),
  finance = computed(() => mode.value === 'finance')
const view = computed(() => (sales.value ? 'sales' : finance.value ? 'finance' : 'enterprise'))
const stage = ref<Row>(),
  loading = ref(false),
  problem = ref(''),
  detail = ref<number>(),
  renewal = ref<Row>()
const tab = ref('orders'),
  keyword = ref(''),
  status = ref(''),
  offset = ref(0),
  saleOpen = ref(false)
const statement = ref(false),
  text = ref(''),
  outcome = ref<Row[]>([]),
  error = ref(''),
  comparing = ref(false)
const resources = ['UNIT', 'LOGISTICS']
let generation = 0
async function reload() {
  const current = ++generation
  loading.value = true
  problem.value = ''
  try {
    const response = await get('/' + mode.value)
    if (current === generation) stage.value = mode.value === 'catalog' ? { offers: response } : response
  } catch (e) {
    if (current === generation) problem.value = (e as Error).message
  } finally {
    if (current === generation) loading.value = false
  }
}
watch(
  mode,
  () => {
    stage.value = detail.value = renewal.value = undefined
    saleOpen.value = statement.value = false
    keyword.value = status.value = ''
    tab.value = mode.value === 'assets' ? 'grants' : 'orders'
    reload()
  },
  { immediate: true },
)
watch(tab, () => {
  keyword.value = status.value = ''
})
watch([tab, status, keyword, stage], () => {
  offset.value = 0
})
function ordered(id: number) {
  saleOpen.value = false
  renewal.value = undefined
  detail.value = id
  reload()
}
async function renew(g: Row) {
  try {
    renewal.value = { grant: g, shop: await get('/shop') }
  } catch (e) {
    problem.value = (e as Error).message
  }
}
const orderStates: Record<string, string> = {
  PENDING: '待付款',
  REVIEW: '待审核',
  PAID: '已付款',
  REFUNDING: '退款中',
  REFUNDED: '已退款',
  CANCELLED: '已取消',
  extra: '异常收款',
  invoice: '需开票',
  refund: '有退款待处理',
  reviewRefund: '退款待审批',
  processRefund: '退款待办理',
}
const filters = computed<Record<string, string>>(() => {
  if (tab.value === 'movements') return { UNIT: '单品', LOGISTICS: '物流码' }
  if (tab.value === 'grants') return { ACTIVE: '生效中', FUTURE: '未生效', EXPIRED: '已到期', VOID: '已撤回' }
  if (tab.value === 'receipts')
    return {
      APPLIED: '已入账',
      EXCESS: '异常收款',
      RETURNING: '待退回',
      REFUNDED: '已退款',
      matched: '已核对',
      unmatched: '未核对',
    }
  return orderStates
})
watch(() => route.query.task, (task) => {
  if (typeof task === 'string' && Object.hasOwn(orderStates, task) && tab.value === 'orders') status.value = task
}, { immediate: true })
const results = computed<Row[]>(() =>
  (stage.value?.[tab.value] || []).filter((r: Row) => {
    const key = keyword.value.trim().toLowerCase()
    if (
      key &&
      ![r.orderNo, r.company, r.contractNo, r.items, r.label, r.ref, r.tradeNo]
        .join(' ')
        .toLowerCase()
        .includes(key)
    )
      return false
    switch (status.value) {
      case '':
        return true
      case 'extra':
        return !!r.hasExcess
      case 'invoice':
        return r.invoiceStatus === 'REQUESTED' && !r.refundStatus
      case 'reviewRefund':
        return r.refundStatus === 'REVIEW'
      case 'processRefund':
        return r.refundStatus === 'PROCESSING'
      case 'refund':
        return !!r.refundStatus
      case 'matched':
        return !!r.matchedAt
      case 'unmatched':
        return !r.matchedAt
      default:
        return r.status === status.value || r.resource === status.value
    }
  }),
)
const pageSize = 15,
  rows = computed(() => results.value.slice(offset.value, offset.value + pageSize))
async function reconcile() {
  if (comparing.value) return
  comparing.value = true
  error.value = ''
  outcome.value = []
  try {
    const rows = text.value
      .trim()
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line, index) => {
        const [channel, tradeNo, value, extra] = line
          .split(/[,，\t]/)
          .map((v) => v.trim().replace(/^"|"$/g, ''))
        if (extra !== undefined || !Object.hasOwn(channels, channel) || !tradeNo || !value)
          throw Error('请检查第 ' + (index + 1) + ' 行的渠道、流水号和金额')
        return { channel, tradeNo, amountCents: cents(value) }
      })
    if (!rows.length || rows.length > 500) throw Error('一次请提交 1 至 500 行')
    outcome.value = await post<Row[]>('/finance/reconcile', { rows })
    reload()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    comparing.value = false
  }
}
async function importFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  if (file.size > 102400) {
    error.value = '请拆分为小于 100 KB 的文件'
    return
  }
  text.value = await file.text()
  outcome.value = []
  error.value = ''
}
function exportResults() {
  if (tab.value === 'orders')
    download('商业订单', [
      ['订单号', '企业', '合同号', '商品', '创建时间', '渠道', '应付金额（元）', '状态', '到账时间'],
      ...results.value.map((r) => [
        r.orderNo,
        r.company,
        r.contractNo,
        r.items,
        timestamp(r.createdAt),
        channels[r.channel],
        (r.totalCents / 100).toFixed(2),
        state[r.status],
        timestamp(r.paidAt),
      ]),
    ])
  if (tab.value === 'receipts')
    download('收款明细', [
      ['渠道', '流水号', '金额（元）', '订单号', '企业', '收款时间', '核对时间', '状态'],
      ...results.value.map((r) => [
        r.channel,
        r.tradeNo,
        (r.amountCents / 100).toFixed(2),
        r.orderNo,
        r.company,
        timestamp(r.createdAt),
        timestamp(r.matchedAt),
        state[r.status],
      ]),
    ])
  if (tab.value === 'movements')
    download('最近额度流水', [
      ['时间', '资源', '业务编号', '动作', '入账变动', '预占变动', '消耗变动', '结余'],
      ...results.value.map((r) => [
        timestamp(r.createdAt),
        state[r.resource],
        r.orderNo || r.ref,
        state[r.action],
        r.creditDelta,
        r.heldDelta,
        r.spentDelta,
        r.available,
      ]),
    ])
}
function exportDiff() {
  download('对账结果', [
    ['渠道', '流水号', '账单金额（元）', '系统金额（元）', '结果'],
    ...outcome.value.map((r) => [r.channel, r.tradeNo, r.amountCents / 100, r.systemCents / 100, r.result]),
  ])
}
function closeSale() {
  saleOpen.value = false
  tab.value = 'orders'
}
</script>

<template>
  <div class="billing bi-flow">
    <div v-if="problem" class="bi-error bi-split" role="alert">
      {{ problem }}<button class="outline" @click="reload">重试</button>
    </div>
    <div v-if="!stage && loading" class="bi-muted">正在加载…</div>
    <template v-if="stage">
      <BillingStore
        v-if="mode === 'catalog' || mode === 'shop' || saleOpen"
        :data="stage"
        :mode="mode"
        @ordered="ordered"
        @reload="reload"
      />
      <div v-if="saleOpen" class="bi-end"><button class="outline" @click="closeSale">返回订单</button></div>
      <template v-if="mode !== 'catalog' && mode !== 'shop' && !saleOpen">
        <template v-if="mode === 'assets'">
          <div class="bi-cards">
            <div v-for="key in resources" :key="key" class="bi-card">
              <div class="bi-split">
                <b>{{ state[key] }}可用</b><span class="bi-tag">永久额度</span>
              </div>
              <strong class="bi-figure">{{ count(stage.balances[key].available) }}</strong>
              <div class="bi-bar">
                <i
                  :style="{
                    width: (100 * stage.balances[key].spent) / (stage.balances[key].credited || 1) + '%',
                  }"
                />
              </div>
              <div class="bi-split bi-dim">
                <span>已用 {{ count(stage.balances[key].spent) }}</span
                ><span>预占 {{ count(stage.balances[key].held) }}</span
                ><span>总计 {{ count(stage.balances[key].credited) }}</span>
              </div>
              <p v-if="stage.balances[key].blocked" class="bi-alert">
                需有效套餐才能使用 {{ count(stage.balances[key].blocked) }} 份余额
              </p>
            </div>
            <div class="bi-card">
              <strong>增购席位</strong>
              <strong class="bi-figure">{{ count(stage.bonus.admins + stage.bonus.employees) }}</strong>
              <p>管理员 {{ stage.bonus.admins }} · 普通员工 {{ stage.bonus.employees }}</p>
              <p class="bi-dim">在原套餐基础上叠加，按有效期计算。</p>
            </div>
          </div>
          <div class="bi-group">
            <button
              v-for="(name, key) in { grants: '订阅权益', movements: '额度流水' }"
              :key="key"
              :class="tab === key ? 'primary' : 'outline'"
              @click="tab = key"
            >
              {{ name }}
            </button>
          </div>
          <div v-if="tab === 'movements'" class="bi-dim">
            显示最近 250 条变动。结余为扣除预占和消耗后的余额，含暂需有效套餐的部分。
          </div>
        </template>
        <div v-if="finance" class="bi-split">
          <div class="bi-group">
            <button
              v-for="(name, key) in { orders: '订单与售后', receipts: '收款流水' }"
              :key="key"
              :class="tab === key ? 'primary' : 'outline'"
              @click="tab = key"
            >
              {{ name }}
            </button>
          </div>
          <button
            class="outline"
            @click="() => { statement = true; error = ''; text = ''; outcome = [] }"
          >
            <FileCheck2 />核对账单
          </button>
        </div>
        <div v-if="stage.sandbox" class="bi-alert">当前为支付演示环境，不会产生真实交易。</div>
        <div class="bi-split">
          <div class="bi-group">
            <input
              v-model="keyword"
              class="bi-search"
              aria-label="搜索"
              :placeholder="mode === 'assets' ? '商品或业务编号' : tab === 'receipts' ? '企业或流水号' : '企业、订单或合同'"
              :title="mode === 'assets' ? '按商品、订单或业务编号搜索' : '按企业、订单、合同或流水号搜索'"
            />
            <select v-model="status" aria-label="状态筛选" class="bi-select">
              <option value="">全部{{ tab === 'movements' ? '资源' : '状态' }}</option>
              <option v-for="(label, key) in filters" :value="key" :key="key">{{ label }}</option>
            </select>
          </div>
          <div class="bi-group">
            <button v-if="sales" class="primary" @click="saleOpen = true"><Plus />代下单</button>
            <button
              v-if="tab !== 'grants'"
              class="outline"
              :disabled="!results.length"
              @click="exportResults"
            >
              <Download />导出
            </button>
            <button class="icon" :disabled="loading" aria-label="刷新" @click="reload"><RefreshCw /></button>
          </div>
        </div>
        <div v-if="!rows.length" class="bi-empty">
          {{ status || keyword ? '未找到匹配记录' : '暂无记录' }}
        </div>
        <div v-else-if="tab === 'grants'" class="bi-box">
          <div v-for="g in rows" :key="g.id" class="bi-item bi-split">
            <div>
              <b>{{ g.label }}</b> <span class="bi-tag">{{ state[g.status] }}</span>
              <p class="bi-margin">{{ benefits(g) }}</p>
              <p class="bi-dim">
                {{ timestamp(g.startsAt) }} 至 {{ g.endsAt ? timestamp(g.endsAt) : '永久' }}
                {{ g.orderNo ? ' · ' + g.orderNo : '' }}
              </p>
            </div>
            <button
              v-if="g.endsAt && g.status !== 'VOID' && g.active && can('billing.write')"
              class="outline"
              @click="renew(g)"
            >
              续费
            </button>
          </div>
        </div>
        <div v-else class="bi-table">
          <table v-if="tab === 'orders'" class="bi-orders">
            <thead>
              <tr>
                <th>订单及商品</th>
                <th>支付方式</th>
                <th>金额</th>
                <th>订单状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="o in rows" :key="o.id">
                <td>
                  <b>{{ o.items }}</b>
                  <div v-if="finance || sales">{{ o.company }}</div>
                  <div class="bi-dim bi-order-no">{{ o.orderNo }} · {{ timestamp(o.createdAt) }}</div>
                  <div v-if="o.contractNo" class="bi-dim">合同 {{ o.contractNo }}</div>
                </td>
                <td>{{ channels[o.channel] }}</td>
                <td>
                  <b>{{ money(o.totalCents) }}</b>
                </td>
                <td>
                  <span class="bi-tag" :class="{ 'bi-green': o.status === 'PAID' }">{{
                    state[o.status]
                  }}</span>
                  <div v-if="o.refundStatus" class="bi-dim">退款 · {{ state[o.refundStatus] }}</div>
                  <div v-if="o.invoiceStatus" class="bi-dim">发票 · {{ state[o.invoiceStatus] }}</div>
                  <div v-if="o.hasExcess" class="bi-warn">异常收款</div>
                </td>
                <td>
                  <button class="outline" @click="detail = o.id">
                    {{
                      !finance && !sales && o.status === 'PENDING' && can('billing.write')
                        ? '去付款'
                        : finance
                          ? '查看处理'
                          : '详情'
                    }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          <table v-else-if="tab === 'receipts'" class="bi-receipts">
            <thead>
              <tr>
                <th>银行或商户流水</th>
                <th>实际收款</th>
                <th>状态</th>
                <th>核对时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in rows" :key="r.id">
                <td>
                  <b>{{ r.tradeNo }}</b> · {{ channels[r.channel] }}
                  <p>{{ r.company }}</p>
                  <p class="bi-dim">{{ timestamp(r.createdAt) }}</p>
                </td>
                <td>{{ money(r.amountCents) }}</td>
                <td>{{ state[r.status] }}</td>
                <td>{{ timestamp(r.matchedAt) }}</td>
                <td><button class="outline" @click="detail = r.orderId">订单</button></td>
              </tr>
            </tbody>
          </table>
          <table v-else class="bi-movements">
            <thead>
              <tr>
                <th>时间与业务编号</th>
                <th>资源</th>
                <th>动作</th>
                <th>入账变动</th>
                <th>预占变动</th>
                <th>消耗变动</th>
                <th>结余</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="m in rows" :key="m.id">
                <td>
                  {{ timestamp(m.createdAt) }}
                  <p class="bi-dim">{{ m.orderNo || m.ref }}</p>
                </td>
                <td>{{ state[m.resource] }}</td>
                <td>{{ state[m.action] }}</td>
                <td>{{ count(m.creditDelta) }}</td>
                <td>{{ count(m.heldDelta) }}</td>
                <td>{{ count(m.spentDelta) }}</td>
                <td>
                  <b>{{ count(m.available) }}</b>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="results.length" class="bi-split">
          <small>第 {{ offset + 1 }} 至 {{ offset + rows.length }} 条，共 {{ results.length }} 条</small>
          <div v-if="results.length > pageSize" class="bi-group">
            <button class="outline" :disabled="!offset" @click="offset -= pageSize">上一页</button>
            <button
              class="outline"
              :disabled="offset + pageSize >= results.length"
              @click="offset += pageSize"
            >
              下一页
            </button>
          </div>
        </div>
      </template>
    </template>
    <BillingDetail v-if="detail" :id="detail" :view="view" @close="detail = undefined" @changed="reload" />
    <BillingStore
      v-if="renewal"
      :data="renewal.shop"
      mode="shop"
      :renewal="renewal.grant"
      @ordered="ordered"
      @reload="renewal = undefined"
    />
    <BillingModal v-if="statement" title="核对账单" :busy="comparing" @close="statement = false" wide>
      <form class="bi-flow" @submit.prevent="reconcile">
        <p class="bi-dim">
          每行按渠道、流水号、金额（元）排列，使用逗号或制表符分隔，不含表头。渠道支持 BANK、WECHAT 和
          ALIPAY。相符流水会自动标记为已核对。
        </p>
        <input type="file" accept=".csv,.txt" aria-label="导入对账文件" @change="importFile" />
        <textarea
          v-model="text"
          aria-label="对账明细"
          rows="4"
          placeholder="BANK,TX2026120101,1280.00"
          required
          @input="outcome = []"
        />
        <p v-if="error" role="alert" class="bi-error">{{ error }}</p>
        <div class="bi-end">
          <button v-if="outcome.length" type="button" class="outline" @click="exportDiff">
            <Download />导出结果</button
          ><button class="primary" :disabled="comparing">核对账单</button>
        </div>
        <div v-if="outcome.length" class="bi-table">
          <table>
            <thead>
              <tr>
                <th>流水号</th>
                <th>账单金额</th>
                <th>系统金额</th>
                <th>结果</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(r, i) in outcome" :key="i">
                <td>{{ r.tradeNo }}</td>
                <td>{{ money(r.amountCents) }}</td>
                <td>{{ money(r.systemCents) }}</td>
                <td :class="{ 'bi-warn': r.result !== '相符' }">{{ r.result }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </form>
    </BillingModal>
  </div>
</template>
