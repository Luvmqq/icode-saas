<script setup lang="ts">
import { beijing } from './api'
import { ref, computed, onMounted, watch } from 'vue'
import { api, type Row, notify, can } from './api'
import { BadgeCheck } from '@lucide/vue'
import FlowScan from './flowScan.vue'
const { page } = defineProps<{ page: string }>(),
  redeem = page === 'redeem',
  path = '/v2/marketing'
const info = ref<Row>({ products: [], batches: [], campaigns: [], stores: [], history: [] }),
  code = ref(''),
  err = ref(''),
  busy = ref(false),
  result = ref<Row>()
const date = (days: number) => new Date(Date.now() + 8 * 3600000 + days * 86400000).toISOString().slice(0, 10)
const blank = (): Row => ({
  name: '',
  offer: '',
  product: null,
  batch: null,
  starts: date(0),
  ends: date(30),
  expires: date(60),
  stores: [],
})
const form = ref(blank()),
  eligible = computed<Row[]>(() => info.value.products.filter((p: Row) => p.mode !== 'SINGLE')),
  batches = computed(() => info.value.batches.filter((b: Row) => b.product_id === form.value.product))
const point = ref(''),
  savedPoint = ref<string>()
const storeName = (id: number | string) =>
  info.value.stores.find((s: Row) => String(s.id) === String(id))?.name
const batchNo = (id: number) => info.value.batches.find((b: Row) => b.id === id)?.batch_no || '#' + id
const keyword = ref(''),
  phase = ref(''),
  historyKey = ref(''),
  listPage = ref(0),
  historyPage = ref(0)
const states = ['发放中', '待开始', '已暂停', '已截止', '已过期']
function stage(c: Row) {
  const now = date(0)
  if (c.expires_on < now) return '已过期'
  if (c.ends_on < now) return '已截止'
  if (!c.active) return '已暂停'
  return c.starts_on > now ? '待开始' : '发放中'
}
function matches(key: string, values: (string | number)[]) {
  return !key || values.join(' ').toLowerCase().includes(key.trim().toLowerCase())
}
const campaigns = computed<Row[]>(() =>
  info.value.campaigns.filter(
    (c: Row) =>
      (!phase.value || stage(c) === phase.value) &&
      matches(keyword.value, [c.name, c.offer, c.product, c.batch_id ? batchNo(c.batch_id) : '全部批次']),
  ),
)
const records = computed<Row[]>(() =>
  info.value.history.filter((r: Row) =>
    matches(historyKey.value, [
      r.name,
      r.id,
      r.serial,
      r.operator_name,
      r.offer,
      r.store_id ? storeName(r.store_id) : '',
    ]),
  ),
)
watch([phase, keyword], () => (listPage.value = 0))
watch(historyKey, () => (historyPage.value = 0))
watch(
  campaigns,
  () => (listPage.value = Math.max(0, Math.min(listPage.value, Math.ceil(campaigns.value.length / 5) - 1))),
)
function updatePoint(clear = false) {
  run(async () => {
    const res = await api(path + '/redemption-point', 'PUT', { publicName: clear ? '' : point.value.trim() })
    savedPoint.value = point.value = res.publicName
    notify(point.value ? '兑换点信息已公开' : '兑换点信息已撤下')
  })
}
async function load() {
  if (redeem) {
    info.value.history = await api(path + '/redemptions')
    if (can('org.manage') && savedPoint.value === undefined) {
      const res = await api(path + '/redemption-point')
      savedPoint.value = point.value = res.publicName
    }
    return
  }
  info.value = await api(path)
  form.value.product ??= eligible.value[0]?.id
}
async function run(job: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  err.value = ''
  result.value = undefined
  try {
    await job()
  } catch (e) {
    err.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
function submit() {
  run(async () => {
    if (redeem) {
      result.value = await api(path + '/redeem', 'POST', { code: code.value })
      code.value = ''
      historyKey.value = ''
      historyPage.value = 0
    } else {
      await api(path + '/campaigns', 'POST', form.value)
      form.value = blank()
      keyword.value = phase.value = ''
      listPage.value = 0
      notify('活动已创建')
    }
    await load()
  })
}
function toggle(c: Row) {
  run(async () => {
    await api(path + '/campaigns/' + c.id + '/toggle', 'POST')
    await load()
  })
}
onMounted(() => run(load))
</script>
<template>
  <div class="pi-stack">
    <div class="error" v-if="err" role="alert">{{ err }}</div>
    <form class="pi-card" @submit.prevent="submit" v-if="redeem">
      <h3>核销优惠券</h3>
      <div class="pi-row">
        <FlowScan v-model="code" placeholder="扫描或输入券码" /><button
          class="primary"
          :disabled="busy || !code.trim()"
        >
          确认核销
        </button>
      </div>
      <p v-if="result" role="status" class="pi-row success">
        <BadgeCheck />核销成功　{{ result.name }} · {{ result.offer }}　#{{ result.id }}
      </p>
    </form>
    <div class="pi-grid" v-else>
      <form v-if="can('marketing.write')" class="pi-card" @submit.prevent="submit">
        <h3>创建活动</h3>
        <label>活动名称<input required v-model.trim="form.name" maxlength="80" /></label>
        <label
          >优惠内容<input
            required
            v-model.trim="form.offer"
            maxlength="160"
            placeholder="如满 100 元减 20 元"
        /></label>
        <label
          >适用商品<select required v-model="form.product" @change="form.batch = null">
            <option v-for="p in eligible" :key="p.id" :value="p.id">{{ p.name }} · {{ p.sku }}</option>
          </select></label
        >
        <label
          >生产批次<select v-model="form.batch">
            <option :value="null">全部批次</option>
            <option v-for="b in batches" :key="b.id" :value="b.id">{{ b.batch_no }}</option>
          </select></label
        >
        <div class="dates">
          <label>开始领取<input type="date" v-model="form.starts" required /></label
          ><label>领取截止<input type="date" :min="form.starts" v-model="form.ends" required /></label
          ><label>使用截止<input type="date" :min="form.ends" v-model="form.expires" required /></label>
        </div>
        <b>核销门店</b>
        <div class="pi-row">
          <label v-for="s in info.stores" :key="s.id" class="checkbox"
            ><input type="checkbox" :value="s.id" v-model="form.stores" />{{ s.name }}</label
          >
        </div>
        <p class="pi-hint" v-if="!info.stores.length">请先在渠道合作中建立门店关系。</p>
        <p class="pi-hint" v-if="!eligible.length">请添加双码或刮层商品。</p>
        <button class="primary" :disabled="busy || !form.stores.length || !form.product">创建并启用</button>
      </form>
      <div class="pi-card">
        <h3>活动列表</h3>
        <div class="pi-row">
          <input type="search" aria-label="搜索活动" placeholder="活动、商品或批次" v-model="keyword" />
          <select aria-label="活动状态" v-model="phase">
            <option value="">全部状态</option>
            <option v-for="s in states" :key="s">{{ s }}</option>
          </select>
        </div>
        <div class="pi-list" v-for="c in campaigns.slice(listPage * 5, listPage * 5 + 5)" :key="c.id">
          <div>
            <b>{{ c.name }}</b>
            <span class="state" :class="{ active: stage(c) === '发放中' }">{{ stage(c) }}</span>
            <div>{{ c.offer }}</div>
            <small>{{ c.product }} · {{ c.batch_id ? '批次 ' + batchNo(c.batch_id) : '全部批次' }}</small>
            <small
              >适用门店　{{
                String(c.stores || '')
                  .split(',')
                  .map(storeName)
                  .filter(Boolean)
                  .join('、') || '暂无可核销门店'
              }}</small
            >
            <small>{{ c.starts_on }} 至 {{ c.ends_on }} 发放</small>
            <small>领券 {{ c.claimed }}　核销 {{ c.redeemed }}　使用截止 {{ c.expires_on }}</small>
          </div>
          <button
            v-if="can('marketing.write') && c.ends_on >= date(0)"
            class="outline"
            @click="toggle(c)"
            :disabled="busy"
          >
            {{ c.active ? '暂停发放' : '恢复发放' }}
          </button>
        </div>
        <p class="pi-hint" v-if="!campaigns.length">
          {{ info.campaigns.length ? '没有匹配的活动' : '暂无活动' }}
        </p>
        <div v-if="campaigns.length > 5" class="pi-row pagination">
          <button :disabled="!listPage" @click="listPage--">上一页</button>
          <small>{{ listPage + 1 }} / {{ Math.ceil(campaigns.length / 5) }}</small>
          <button :disabled="(listPage + 1) * 5 >= campaigns.length" @click="listPage++">下一页</button>
        </div>
      </div>
    </div>
    <form
      v-if="redeem && can('org.manage') && savedPoint !== undefined"
      class="pi-card"
      @submit.prevent="updatePoint()"
    >
      <h3>公开兑换点</h3>
      <label
        >门店名称、地区与兑换位置
        <input v-model="point" maxlength="90" placeholder="例：南京 · 湖滨店一层服务台" />
      </label>
      <p class="pi-hint">仅此处填写的内容会显示在消费者的优惠券页面。请勿填写个人联系方式。</p>
      <div class="pi-row">
        <button class="primary" :disabled="busy || !point.trim() || point.trim() === savedPoint">
          {{ savedPoint ? '更新展示信息' : '公开展示' }}
        </button>
        <button v-if="savedPoint" type="button" class="outline" :disabled="busy" @click="updatePoint(true)">
          撤下展示
        </button>
      </div>
    </form>
    <div class="pi-card">
      <div class="pi-row">
        <h3>{{ redeem ? '到店核销记录' : '领券与核销记录' }}</h3>
        <input
          type="search"
          aria-label="搜索记录"
          :placeholder="redeem ? '券编号、活动或核销员' : '券编号、活动、序列号或门店'"
          v-model="historyKey"
        />
      </div>
      <small v-if="info.history.length === 300">显示最近 300 条记录</small>
      <div class="pi-scroll">
        <table v-if="records.length">
          <thead>
            <tr>
              <th>券编号</th>
              <th>活动</th>
              <th>{{ redeem ? '优惠内容' : '单品序号' }}</th>
              <th v-if="!redeem">领取时间</th>
              <th>核销时间</th>
              <th>{{ redeem ? '核销员' : '核销门店' }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in records.slice(historyPage * 15, historyPage * 15 + 15)" :key="r.id">
              <td>#{{ r.id }}</td>
              <td>{{ r.name }}</td>
              <td>{{ redeem ? r.offer : r.serial }}</td>
              <td v-if="!redeem">{{ beijing(r.created_at) }}</td>
              <td>{{ r.used_at ? beijing(r.used_at) : '未使用' }}</td>
              <td>
                {{ redeem ? r.operator_name : r.store_id ? storeName(r.store_id) || '合作已结束' : '—' }}
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else class="pi-hint">{{ busy ? '正在读取记录…' : '暂无记录' }}</p>
      </div>
      <div v-if="records.length > 15" class="pi-row pagination">
        <button :disabled="!historyPage" @click="historyPage--">上一页</button>
        <small>{{ historyPage + 1 }} / {{ Math.ceil(records.length / 15) }}</small>
        <button :disabled="(historyPage + 1) * 15 >= records.length" @click="historyPage++">下一页</button>
      </div>
    </div>
  </div>
</template>
<style scoped>
.pagination {
  justify-content: center;
  margin-top: 12px;
}
.pi-row select[aria-label='活动状态'] {
  max-width: 118px;
}
.state {
  background: var(--side);
  color: var(--muted);
  padding: 2px 7px;
  border-radius: 8px;
  font-size: 12px;
  white-space: nowrap;
}
.state.active {
  color: var(--good);
  background: color-mix(in srgb, var(--good) 8%, transparent);
}
.success {
  color: var(--good);
  margin-top: 16px;
}
.dates {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
  gap: 10px;
}
.dates label {
  min-width: 0;
}
form .primary {
  margin: 14px 0;
}
</style>
