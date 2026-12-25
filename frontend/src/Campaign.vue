<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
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
async function load() {
  if (redeem) {
    info.value.history = await api(path + '/redemptions')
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
    } else {
      await api(path + '/campaigns', 'POST', form.value)
      form.value = blank()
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
        <div class="pi-list" v-for="c in info.campaigns" :key="c.id">
          <div>
            <b>{{ c.name }}　{{ c.offer }}</b>
            <small>{{ c.product }} · {{ c.batch_id ? '批次 #' + c.batch_id : '全部批次' }}</small>
            <small>{{ c.starts_on }} 至 {{ c.ends_on }} 发放</small>
            <small>领券 {{ c.claimed }}　核销 {{ c.redeemed }}　使用截止 {{ c.expires_on }}</small>
          </div>
          <button v-if="can('marketing.write')" class="outline" @click="toggle(c)" :disabled="busy">
            {{ c.active ? '暂停发放' : '恢复发放' }}
          </button>
        </div>
        <p class="pi-hint" v-if="!info.campaigns.length">暂无活动</p>
      </div>
    </div>
    <div class="pi-card">
      <h3>{{ redeem ? '到店核销记录' : '领券与核销记录' }}</h3>
      <div class="pi-scroll">
        <table v-if="info.history.length">
          <thead>
            <tr>
              <th>券编号</th>
              <th>活动</th>
              <th>{{ redeem ? '优惠内容' : '单品序号' }}</th>
              <th v-if="!redeem">领取时间</th>
              <th>核销时间</th>
              <th>{{ redeem ? '核销员' : '门店编号' }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in info.history" :key="r.id">
              <td>#{{ r.id }}</td>
              <td>{{ r.name }}</td>
              <td>{{ redeem ? r.offer : r.serial }}</td>
              <td v-if="!redeem">{{ r.created_at?.replace('T', ' ') }}</td>
              <td>{{ r.used_at?.replace('T', ' ') || '未使用' }}</td>
              <td>{{ redeem ? r.operator_name : r.store_id || '—' }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else class="pi-hint">暂无记录</p>
      </div>
    </div>
  </div>
</template>
<style scoped>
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
