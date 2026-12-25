<script setup lang="ts">
import { computed, ref } from 'vue'
import { Plus, ShoppingBag, Minus, Trash2, Check } from '@lucide/vue'
import { api, type Row, notify } from './api'
import { kinds, modules, period, money, cents, benefits, channels, payRoot, post } from './billing'
import BillingModal from './BillingModal.vue'

const props = defineProps<{ data: Row; mode: string; renewal?: Row }>()
const emit = defineEmits<{ reload: []; ordered: [id: number] }>()
const catalogue = props.mode === 'catalog',
  sale = props.mode === 'sales',
  renew = !!props.renewal
const products = computed<Row[]>(() => props.data.offers)
const kind = ref(''),
  query = ref('')
const list = computed(() =>
  products.value.filter(
    (o) =>
      (!kind.value || o.kind === kind.value) &&
      [o.name, o.description, benefits(o)].join(' ').toLowerCase().includes(query.value.trim().toLowerCase()),
  ),
)
const edit = ref<Row>(),
  features = ref<string[]>([]),
  error = ref(''),
  busy = ref(false)
function editor(p?: Row) {
  edit.value = p
    ? { ...p, price: (p.priceCents / 100).toFixed(2) }
    : {
        kind: 'PERMANENT',
        active: true,
        version: 0,
        months: 0,
        admins: 0,
        employees: 0,
        units: 0,
        logistics: 0,
        description: '',
        name: '',
        requiresService: false,
      }
  features.value = p?.features ? p.features.split(',') : []
  error.value = ''
}
function changeKind() {
  const o = edit.value!
  o.units = o.logistics = o.admins = o.employees = 0
  o.requiresService = false
  o.months = o.kind === 'SUBSCRIPTION' ? 12 : 0
  features.value = []
}
async function save() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const { id, price, ...offer } = edit.value!
    offer.features = features.value.join(',')
    offer.priceCents = cents(price)
    if (!offer.units && !offer.logistics) offer.requiresService = false
    await api(payRoot + '/catalog' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', offer)
    edit.value = undefined
    notify(offer.active ? '商品已上架' : '商品已下架，历史订单不受影响')
    emit('reload')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

const cart = ref<Row[]>([]),
  show = ref(renew),
  stale = ref(false)
const channel = ref(sale ? 'BANK' : 'WECHAT')
const tenantId = ref<number>(),
  contract = ref(''),
  start = ref('')
function line(o: Row, qty: number, renewId?: number) {
  return { o, qty, renewId, price: (o.priceCents / 100).toFixed(2) }
}
if (renew) {
  const g = props.renewal!,
    p = products.value.find((o) => o.id === g.offerId)
  if (p && p.months) cart.value = [line(p, g.qty, g.id)]
  else error.value = '原商品已调整，请返回商城选择在售商品'
} else if (props.data.cart) {
  for (const item of props.data.cart.items) {
    const p = products.value.find((o) => o.id === item.offerId)
    if (!p || p.version !== item.version) stale.value = true
    if (p && p.version === item.version) cart.value.push(line(p, item.qty))
  }
}
const total = computed(() =>
  cart.value.reduce((sum, l) => sum + Math.round(Number(l.price) * 100) * l.qty, 0),
)
const has = (id: number) => cart.value.some((l) => l.o.id === id)
const items = () =>
  cart.value.map(({ o, qty, renewId, price }) => ({
    offerId: o.id,
    version: o.version,
    qty,
    renewId,
    priceCents: sale ? cents(price) : undefined,
  }))
async function updateCart(o: Row, remove = false) {
  if (busy.value) return
  const previous = cart.value
  if (remove) cart.value = previous.filter((l) => l.o.id !== o.id)
  else if (!has(o.id)) cart.value = [...previous, line(o, 1)]
  if (sale || renew) return
  busy.value = true
  error.value = ''
  try {
    await api(payRoot + '/cart', 'PUT', { items: items() })
  } catch (e) {
    error.value = (e as Error).message
    cart.value = previous
  } finally {
    busy.value = false
  }
}
async function adjust(l: Row, delta: number) {
  if (busy.value) return
  l.qty += delta
  await updateCart(l.o)
  if (error.value) l.qty -= delta
}
function openCart() {
  error.value = ''
  show.value = true
}
function closeCart() {
  error.value = ''
  show.value = false
  if (renew) emit('reload')
}
// A transport retry of the same checkout reuses its idempotency key.
let lastRequest = '',
  lastKey = ''
async function checkout() {
  if (busy.value || !cart.value.length) return
  busy.value = true
  error.value = ''
  try {
    const payload = {
      channel: channel.value,
      items: items(),
      ...(sale
        ? { tenantId: tenantId.value, contractNo: contract.value, startDate: start.value || null }
        : {}),
    }
    const signature = JSON.stringify(payload)
    if (signature !== lastRequest) {
      const bytes = crypto.getRandomValues(new Uint8Array(16))
      lastKey = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
      lastRequest = signature
    }
    const { id } = await post(sale ? '/sales' : '/orders', { requestId: lastKey, ...payload })
    lastRequest = ''
    show.value = false
    cart.value = []
    emit('ordered', id)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div v-if="!renew" class="bi-flow">
    <div class="bi-split">
      <div class="bi-group">
        <input v-model="query" class="bi-search" placeholder="搜索商品、功能" aria-label="搜索商品" />
        <select v-model="kind" class="bi-select" aria-label="商品类型">
          <option value="">全部类型</option>
          <option v-for="(label, key) in kinds" :key="key" :value="key">{{ label }}</option>
        </select>
      </div>
      <button v-if="catalogue" class="primary" @click="editor()"><Plus />新建商品</button>
      <button v-else class="primary" :disabled="busy" @click="openCart">
        <ShoppingBag />{{ sale ? '合同清单' : '购物车' }} · {{ cart.length
        }}<span v-if="cart.length">{{ money(total) }}</span>
      </button>
    </div>
    <p v-if="stale" class="bi-alert">部分商品已下架或调整，已从当前清单移除。请按最新权益和价格重新选择。</p>
    <p v-if="!catalogue" class="bi-dim">
      制码额度长期保留。功能与席位按商品有效期计算，购买后叠加至现有权益。
    </p>
    <p v-if="error && !show && !edit" class="bi-error" role="alert">{{ error }}</p>
    <div v-if="list.length" class="bi-cards">
      <div v-for="p in list" :key="p.id" class="bi-card">
        <div class="bi-split">
          <span class="bi-tag">{{ kinds[p.kind] }}</span>
          <span v-if="catalogue && !p.active" class="bi-dim">已下架</span>
          <span v-else class="bi-dim">{{ period(p) }}</span>
        </div>
        <h3>{{ p.name }}</h3>
        <p class="bi-dim">{{ p.description }}</p>
        <p class="bi-perks">{{ benefits(p) }}</p>
        <div class="bi-split">
          <strong class="bi-price">{{ money(p.priceCents) }}</strong>
          <button v-if="catalogue" class="outline" @click="editor(p)">编辑</button>
          <button v-else-if="has(p.id)" class="outline" @click="openCart"><Check />已选</button>
          <button v-else class="outline" :disabled="busy" @click="updateCart(p)">
            <Plus />{{ sale ? '选择' : '加入' }}
          </button>
        </div>
      </div>
    </div>
    <div v-else class="bi-empty">暂无符合条件的商品</div>
    <div v-if="cart.length" class="bi-end">
      <button class="primary" @click="openCart">核对清单 · {{ money(total) }}</button>
    </div>
  </div>
  <BillingModal
    v-if="edit"
    :title="edit.id ? '编辑商品' : '新建商品'"
    :busy="busy"
    @close="() => { edit = undefined; error = '' }"
  >
    <form class="bi-flow" @submit.prevent="save">
      <div class="bi-pair">
        <label
          >商品类型<select v-model="edit.kind" :disabled="!!edit.id" @change="changeKind">
            <option v-for="(label, key) in kinds" :key="key" :value="key">{{ label }}</option>
          </select></label
        >
        <label
          >价格（元）<input v-model="edit.price" type="number" step=".01" min=".01" max="1000000" required
        /></label>
      </div>
      <label>商品名称<input v-model.trim="edit.name" maxlength="90" required /></label>
      <label>商品说明<textarea v-model.trim="edit.description" rows="2" maxlength="360" /></label>
      <label v-if="['SUBSCRIPTION', 'SEAT', 'FEATURE'].includes(edit.kind)"
        >有效月数{{ edit.kind === 'SUBSCRIPTION' ? '' : ' · 填 0 表示永久' }}
        <input
          type="number"
          :min="edit.kind === 'SUBSCRIPTION' ? 1 : 0"
          max="120"
          v-model.number="edit.months"
          required
        />
      </label>
      <div v-if="!['SEAT', 'QUOTA'].includes(edit.kind)" class="bi-group">
        <label v-for="(title, key) in modules" :key="key" class="checkbox"
          ><input type="checkbox" v-model="features" :value="key" />{{ title }}</label
        >
      </div>
      <div v-if="!['FEATURE', 'QUOTA'].includes(edit.kind)" class="bi-pair">
        <label
          >管理员席位<input v-model.number="edit.admins" type="number" min="0" max="10000" required
        /></label>
        <label
          >员工席位<input v-model.number="edit.employees" type="number" min="0" max="10000" required
        /></label>
      </div>
      <template v-if="!['FEATURE', 'SEAT'].includes(edit.kind)">
        <div class="bi-pair">
          <label
            >单品件数<input v-model.number="edit.units" type="number" min="0" max="100000000" required
          /></label>
          <label
            >物流码数<input v-model.number="edit.logistics" type="number" min="0" max="100000000" required
          /></label>
        </div>
        <label v-if="edit.units || edit.logistics" class="checkbox"
          ><input v-model="edit.requiresService" type="checkbox" />制码时需持有有效的永久或周期套餐</label
        >
      </template>
      <label class="checkbox"><input v-model="edit.active" type="checkbox" />上架销售</label>
      <p class="bi-dim">修改仅影响后续新订单。已下单商品按下单时的价格和权益开通。</p>
      <p v-if="error" class="bi-error" role="alert">{{ error }}</p>
      <div class="bi-end">
        <button class="primary" :disabled="busy">{{ edit.active ? '保存并上架' : '保存并下架' }}</button>
      </div>
    </form>
  </BillingModal>
  <BillingModal
    v-if="show"
    :title="renew ? '确认续费' : sale ? '核对销售合同' : '确认订单'"
    :busy="busy"
    @close="closeCart"
    wide
  >
    <form class="bi-flow" @submit.prevent="checkout">
      <div v-if="!cart.length" class="bi-empty">尚未选择商品</div>
      <template v-else>
        <template v-if="sale">
          <label
            >签约企业<select v-model="tenantId" required>
              <option :value="undefined" disabled>选择企业</option>
              <option v-for="t in data.tenants" :key="t.id" :value="t.id">{{ t.name }} · {{ t.code }}</option>
            </select></label
          >
          <div class="bi-pair">
            <label>合同编号<input v-model.trim="contract" maxlength="100" required /></label>
            <label>约定开通日（留空即到账生效）<input v-model="start" type="date" /></label>
          </div>
        </template>
        <p v-if="renew" class="bi-muted">
          续费按当前在售配置计价，在同一商品最后一期权益到期后生效。若已到期则从到账时开始。
        </p>
        <div v-for="l in cart" :key="l.o.id" class="bi-item">
          <b>{{ l.o.name }}</b> · {{ period(l.o) }} · {{ money(l.o.priceCents) }}
          <p class="bi-dim">{{ benefits(l.o) }}</p>
          <div class="bi-split bi-margin">
            <div v-if="!renew && ['QUOTA', 'SEAT'].includes(l.o.kind)" class="bi-group">
              <button
                type="button"
                class="icon"
                :disabled="busy || l.qty === 1"
                aria-label="减少"
                @click="adjust(l, -1)"
              >
                <Minus />
              </button>
              {{ l.qty }}
              <button
                type="button"
                class="icon"
                :disabled="busy || l.qty === 100"
                aria-label="增加"
                @click="adjust(l, 1)"
              >
                <Plus />
              </button>
            </div>
            <span v-else>× {{ l.qty }}</span>
            <label v-if="sale"
              >协议单价（元）<input
                v-model="l.price"
                type="number"
                min=".01"
                step=".01"
                max="1000000"
                required
            /></label>
            <div class="bi-group">
              <b>{{ money(Math.round(Number(l.price) * 100) * l.qty) }}</b>
              <button
                v-if="!renew"
                type="button"
                class="icon"
                :disabled="busy"
                aria-label="移除"
                @click="updateCart(l.o, true)"
              >
                <Trash2 />
              </button>
            </div>
          </div>
        </div>
        <label
          >支付方式<select v-model="channel">
            <option v-for="(text, key) in channels" :key="key" :value="key">{{ text }}</option>
          </select></label
        >
        <p v-if="data.sandbox" class="bi-alert">支付演示环境，请勿真实转账。</p>
        <div class="bi-split">
          <strong class="bi-price">{{ money(total) }}</strong>
          <button class="primary" :disabled="busy">{{ sale ? '生成合同订单' : '提交订单' }}</button>
        </div>
      </template>
      <p v-if="error" class="bi-error" role="alert">{{ error }}</p>
    </form>
  </BillingModal>
</template>
