<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { Download, RefreshCw } from '@lucide/vue'
import { QrcodeSvg } from 'qrcode.vue'
import { can, type Row } from './api'
import {
  get,
  post,
  channels,
  money,
  cents,
  state,
  period,
  benefits,
  fileUpload,
  timestamp,
  payRoot,
} from './billing'
import BillingModal from './BillingModal.vue'

const props = defineProps<{ id: number; view: string }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const base = '/orders/' + props.id,
  finance = '/finance/' + props.id
const own = props.view === 'enterprise' && can('billing.write'),
  accountant = props.view === 'finance',
  sales = props.view === 'sales'
const data = ref<Row>(),
  busy = ref(false),
  status = ref(''),
  error = ref(''),
  payCode = ref('')
const action = ref(''),
  params = ref<Row>({}),
  attachment = ref<File>(),
  selected = ref<Row>({})
const names: Record<string, string> = {
  cancel: '取消订单',
  wire: '提交汇款凭证',
  reject: '退回凭证',
  invoice: '申请电子发票',
  issue: '上传电子发票',
  reverse: '登记冲红',
  receipt: '登记银行到账',
  refund: '申请整单退款',
  extra: '退回异常款项',
  approve: '同意退款并撤回权益',
  deny: '驳回退款',
  pay: '提交原路退款',
  record: '登记银行退款',
  simulate: '确认模拟付款',
}
const explain: Record<string, string> = {
  cancel: '取消后订单不能继续支付。若已转账，请等待财务确认。',
  receipt: '请以银行实收为准。金额不符、重复到账和已取消订单的来款进入异常收款，不发放权益。',
  refund: '审核通过后撤回整单权益。已消耗或预占本单额度时不能原单退款。',
  approve: '审批通过后立即收回本单全部权益，仍须执行退款并核对退款结果。',
  extra: '原订单保持不变。确认后请在退款记录中办理原路退回。',
  pay: '请核对原交易流水与退款金额。提交后可再次查询结果。',
  record: '请在银行实际退款后登记该笔退款的唯一流水号。',
  reverse: '仅在税务系统完成冲红后登记，原发票留档。',
  simulate: '此操作仅用于演示。不会通过支付平台扣款。',
}
const needsNote = computed(() =>
  ['wire', 'reject', 'reverse', 'extra', 'approve', 'deny', 'refund'].includes(action.value),
)
function choose(kind: string, row: Row = {}) {
  action.value = kind
  selected.value = row
  attachment.value = undefined
  params.value = { amount: (data.value!.totalCents / 100).toFixed(2), note: '', title: data.value!.company }
  status.value = error.value = ''
}
async function refresh() {
  data.value = await get(base + '?view=' + props.view)
  if (data.value?.status !== 'PENDING') payCode.value = ''
}
async function run(what = 'refresh') {
  if (busy.value) return
  busy.value = true
  error.value = status.value = ''
  const x = params.value,
    r = selected.value
  const path = '/finance/refunds/' + r.id
  try {
    let msg = '已更新订单'
    switch (what) {
      case 'refresh':
        await refresh()
        return
      case 'online':
        payCode.value = (await post(base + '/pay')).code
        return
      case 'query':
        await post(base + '/query')
        msg = '已同步支付结果'
        break
      case 'simulate':
        await post(base + '/simulate')
        msg = '模拟付款已完成'
        break
      case 'cancel':
        await post((sales ? '/sales/' + props.id : base) + '/cancel')
        break
      case 'wire':
        await fileUpload(base + '/wire', 'note', x.note, attachment.value)
        msg = '已提交财务审核'
        break
      case 'reject':
        await post(finance + '/reject', { note: x.note })
        break
      case 'invoice':
        await post(base + '/invoice', { title: x.title, taxpayer: x.taxpayer, email: x.email })
        break
      case 'issue':
        await fileUpload(finance + '/invoice', 'invoiceNo', x.invoiceNo, attachment.value)
        break
      case 'reverse':
        await post(finance + '/reverse', { note: x.note })
        break
      case 'receipt': {
        const outcome = await post(finance + '/receipt', {
          tradeNo: x.tradeNo,
          amountCents: cents(x.amount),
          note: x.note,
        })
        msg = outcome.status === 'APPLIED' ? '到账已确认' : '流水状态 · ' + state[outcome.status]
        break
      }
      case 'refund':
        await post(base + '/refund', { note: x.note })
        break
      case 'extra':
        await post('/finance/receipts/' + r.id + '/return', { note: x.note })
        break
      case 'approve':
      case 'deny':
        await post(path + '/review', { approve: what === 'approve', note: x.note })
        break
      case 'pay':
      case 'record':
      case 'check': {
        const outcome = await post(path + '/pay', { resultRef: x.resultRef, query: what === 'check' })
        msg = outcome.status === 'DONE' ? '已确认退款完成' : '支付平台处理中，请稍后查询'
        break
      }
      default:
        return
    }
    action.value = ''
    status.value = msg
    emit('changed')
    await refresh()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
function checkRefund(row: Row) {
  selected.value = row
  run('check')
}
function attach(e: Event) {
  attachment.value = (e.target as HTMLInputElement).files?.[0]
}
onMounted(() => run())
</script>
<template>
  <BillingModal title="订单详情" :busy="busy" @close="emit('close')" wide>
    <div v-if="error && !action" role="alert" class="bi-error">{{ error }}</div>
    <div v-if="status" role="status" class="bi-ok">{{ status }}</div>
    <div v-if="data" class="bi-flow">
      <div class="bi-split">
        <div>
          <div class="bi-dim">
            {{ data.company }} · {{ data.source === 'SALES' ? '销售代办' : '企业下单' }}
          </div>
          <strong class="bi-price">{{ money(data.totalCents) }}</strong>
          <span class="bi-tag">{{ state[data.status] }}</span>
        </div>
        <button class="outline" :disabled="busy" @click="run()"><RefreshCw />刷新状态</button>
      </div>
      <div class="bi-muted">
        <div>{{ data.orderNo }} · {{ channels[data.channel] }} · {{ timestamp(data.createdAt) }}</div>
        <div v-if="data.contractNo">
          合同 {{ data.contractNo }} · {{ data.startDate ? data.startDate + ' 起生效' : '到账生效' }}
        </div>
        <div v-if="data.paidAt">到账时间 {{ timestamp(data.paidAt) }}</div>
      </div>
      <div class="bi-box">
        <div v-for="line in data.lines" :key="line.name" class="bi-split bi-item">
          <div>
            <strong>{{ line.name }} · {{ period(line) }}{{ line.renewId ? ' · 续费' : '' }}</strong>
            <p class="bi-dim">{{ benefits(line) }}</p>
          </div>
          <strong>{{ money(line.priceCents) }} × {{ line.qty }}</strong>
        </div>
      </div>
      <div v-if="data.status === 'PENDING' && (own || sales)" class="bi-flow">
        <p v-if="sales" class="bi-dim">企业可在「我的订单」核对合同商品并付款。</p>
        <p v-else-if="data.channel === 'BANK'" class="bi-muted">
          {{ data.bank }}<br />汇款附言请填写订单号。转账完成后上传银行凭证。
        </p>
        <p v-else-if="data.sandbox" class="bi-alert">支付演示环境，不产生真实资金往来。</p>
        <div v-if="payCode" class="bi-code">
          <QrcodeSvg :value="payCode" :size="184" />
          <p>使用{{ channels[data.channel] }}扫码 · {{ money(data.totalCents) }}</p>
        </div>
        <div class="bi-group">
          <template v-if="own">
            <button v-if="data.channel === 'BANK'" class="primary" @click="choose('wire')">
              上传汇款凭证
            </button>
            <button v-else-if="data.sandbox" class="primary" @click="choose('simulate')">
              模拟{{ channels[data.channel] }}付款
            </button>
            <template v-else>
              <button class="primary" :disabled="busy" @click="run('online')">获取付款码</button>
              <button class="outline" :disabled="busy" @click="run('query')">查询支付结果</button>
            </template>
          </template>
          <button class="outline" @click="choose('cancel')">取消订单</button>
        </div>
      </div>
      <template v-if="!sales">
        <div v-if="data.files.length" class="bi-group">
          <a
            v-for="file in data.files"
            :key="file.id"
            class="outline"
            :href="'/api' + payRoot + base + '/files/' + file.id + '?view=' + view"
            ><Download />{{ file.purpose === 'WIRE' ? '汇款凭证' : '发票存档' }} ·
            {{ timestamp(file.createdAt) }}</a
          >
        </div>
        <div v-if="accountant" class="bi-group">
          <button class="outline" @click="choose('receipt')">登记银行到账</button>
          <button v-if="data.status === 'REVIEW'" class="outline" @click="choose('reject')">退回凭证</button>
        </div>
        <div v-if="data.receipts.length" class="bi-section">
          <h3>收款记录</h3>
          <div v-for="r in data.receipts" :key="r.id" class="bi-item bi-split">
            <div>
              <b>{{ money(r.amountCents) }}</b> · {{ channels[r.channel] }} · {{ state[r.status] }}
              <p class="bi-dim">
                {{ r.tradeNo }} · {{ timestamp(r.createdAt) }} {{ r.matchedAt ? ' · 已核对' : '' }}
              </p>
            </div>
            <button v-if="accountant && r.status === 'EXCESS'" class="outline" @click="choose('extra', r)">
              退回异常款项
            </button>
          </div>
        </div>
        <div v-if="data.invoices.length" class="bi-section">
          <h3>发票 · {{ state[data.invoiceStatus] }}</h3>
          <div v-for="i in data.invoices" :key="i.title" class="bi-item bi-split">
            <div>
              {{ i.title }} · {{ i.taxpayer }}
              <p class="bi-dim">{{ i.email }} {{ i.invoiceNo ? ' · 票号 ' + i.invoiceNo : '' }}</p>
            </div>
            <button
              v-if="accountant && i.status === 'REQUESTED' && !data.refundStatus"
              class="outline"
              @click="choose('issue')"
            >
              上传发票
            </button>
            <button v-if="accountant && i.status === 'ISSUED'" class="outline" @click="choose('reverse')">
              登记冲红
            </button>
          </div>
        </div>
        <div v-if="data.refunds.length" class="bi-section">
          <h3>退款记录</h3>
          <div v-for="r in data.refunds" :key="r.id" class="bi-item bi-split">
            <div>
              <b>{{ money(r.amountCents) }}</b> · {{ state[r.status] }} · {{ r.reason }}
              <p class="bi-dim">
                原流水 {{ r.tradeNo }} {{ r.resultRef ? ' · 退款流水 ' + r.resultRef : '' }}
              </p>
            </div>
            <div v-if="accountant && r.status === 'REVIEW'" class="bi-group">
              <button class="outline" @click="choose('deny', r)">驳回</button
              ><button class="primary" @click="choose('approve', r)">同意退款</button>
            </div>
            <div v-if="accountant && r.status === 'PROCESSING'" class="bi-group">
              <button v-if="r.channel === 'BANK'" class="outline" @click="choose('record', r)">
                登记退款
              </button>
              <template v-else>
                <button class="outline" :disabled="busy" @click="checkRefund(r)">查询结果</button>
                <button class="primary" @click="choose('pay', r)">
                  {{ data.sandbox ? '模拟退款' : '原路退款' }}
                </button>
              </template>
            </div>
          </div>
        </div>
        <div v-if="own && data.status === 'PAID' && !data.refundStatus" class="bi-group">
          <button v-if="!data.invoiceStatus" class="outline" @click="choose('invoice')">申请发票</button>
          <button class="outline" @click="choose('refund')">申请退款</button>
        </div>
        <details class="bi-section" :open="accountant">
          <summary>操作记录 · {{ data.history.length }}</summary>
          <div v-for="(h, i) in data.history" :key="i" class="bi-item">
            {{ h.action }}<span class="bi-dim"> · {{ h.actor }} · {{ timestamp(h.createdAt) }}</span>
            <p v-if="h.note" class="bi-dim">{{ h.note }}</p>
          </div>
        </details>
      </template>
    </div>
    <div v-else-if="busy" class="bi-muted">正在读取订单…</div>
    <BillingModal
      v-if="action"
      :title="names[action]"
      :busy="busy"
      @close="() => { action = ''; error = '' }"
    >
      <form class="bi-flow" @submit.prevent="run(action)">
        <div class="bi-muted">
          {{ data?.company }} · {{ money(selected.amountCents || data?.totalCents) }}<br />{{
            selected.tradeNo || data?.orderNo
          }}
        </div>
        <p v-if="explain[action]" class="bi-alert">{{ explain[action] }}</p>
        <template v-if="action === 'receipt'">
          <label
            >实收金额（元）<input v-model="params.amount" type="number" min="0.01" step=".01" required
          /></label>
          <label
            >银行流水号<input v-model.trim="params.tradeNo" minlength="4" maxlength="96" required
          /></label>
          <label>备注<input v-model.trim="params.note" maxlength="180" /></label>
        </template>
        <template v-if="action === 'invoice'">
          <label>发票抬头<input v-model.trim="params.title" maxlength="120" required /></label>
          <label
            >纳税人识别号<input v-model.trim="params.taxpayer" minlength="8" maxlength="40" required
          /></label>
          <label>接收邮箱<input v-model.trim="params.email" type="email" maxlength="160" required /></label>
        </template>
        <label v-if="action === 'record'"
          >银行退款流水号<input v-model.trim="params.resultRef" minlength="4" maxlength="90" required
        /></label>
        <label v-if="action === 'issue'"
          >发票号码<input v-model.trim="params.invoiceNo" minlength="4" maxlength="60" required
        /></label>
        <label v-if="needsNote"
          >{{ action === 'wire' ? '付款单位及转账附言' : '处理说明'
          }}<textarea v-model.trim="params.note" rows="3" maxlength="180" required />
        </label>
        <label v-if="['wire', 'issue'].includes(action)"
          >附件（{{ action === 'issue' ? 'PDF' : 'PDF、JPG 或 PNG' }}，不超过 2 MB）
          <input
            type="file"
            :accept="action === 'issue' ? '.pdf' : '.pdf,.jpg,.jpeg,.png'"
            required
            @change="attach"
          />
        </label>
        <p v-if="error" role="alert" class="bi-error">{{ error }}</p>
        <div class="bi-end">
          <button
            type="button"
            class="outline"
            :disabled="busy"
            @click="() => { action = ''; error = '' }"
          >
            返回</button
          ><button class="primary" :disabled="busy">{{ names[action] }}</button>
        </div>
      </form>
    </BillingModal>
  </BillingModal>
</template>
