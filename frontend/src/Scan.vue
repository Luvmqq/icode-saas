<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ShieldAlert, Search, PackageCheck } from '@lucide/vue'
import { type Row, api } from './api'
import { template, status } from './design'
import Phone from './Phone.vue'
import FlowScan from './flowScan.vue'
const route = useRoute(),
  router = useRouter()
const token = String(route.params.token || ''),
  inner = route.params.mode === 'i'
const error = ref(''),
  warning = ref(''),
  busy = ref(false),
  data = ref<Row>(),
  region = ref(''),
  label = ref('')
let holder = ''
function identity() {
  const key = 'pi-consumer'
  let id = localStorage.getItem(key)
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(24)), (n) => n.toString(16).padStart(2, '0')).join(
      '',
    )
    localStorage.setItem(key, id)
  }
  return id
}
function check() {
  const path = label.value.trim().split(/[?#]/)[0].replace(/\/+$/, '').split('/')
  const key = path.at(-1)
  if (key) router.push((path.at(-2) === 'i' ? '/i/' : '/s/') + encodeURIComponent(key))
}
async function load() {
  if (!token || busy.value) return
  busy.value = true
  error.value = ''
  try {
    try {
      holder = identity()
    } catch {
      holder = ''
    }
    data.value = await api<Row>('/v2/public/scan', 'POST', {
      token,
      inner,
      holder: holder || null,
      region: region.value,
    })
    document.title = data.value.recall ? '产品召回公告' : data.value.name || '产品查询'
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
async function claim(offer: Row, scratch: string) {
  if (busy.value) return
  if (!holder) {
    warning.value = '请允许浏览器保存本站数据后再领券。'
    return
  }
  busy.value = true
  warning.value = ''
  try {
    const r = await api('/v2/public/claim', 'POST', { token, inner, holder, scratch, campaign: offer.id })
    offer.voucher = r.voucher
    offer.status = 'CLAIMED'
  } catch (e) {
    warning.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
onMounted(load)
</script>
<template>
  <div class="scan-page">
    <div class="scan-shell">
      <form class="scan-box" @submit.prevent="check" v-if="!token">
        <PackageCheck />
        <h2>查询产品</h2>
        <p>输入产品标签上的编号，或扫描单品二维码。</p>
        <FlowScan v-model="label" preserve-link placeholder="输入标签编号或扫码链接" /><button
          class="primary"
          :disabled="!label.trim()"
        >
          <Search />查询产品
        </button>
      </form>
      <div class="scan-box" v-else-if="error">
        <ShieldAlert />
        <h2>无法确认该标签</h2>
        <p>{{ error }}</p>
        <button @click="load">重新查询</button>
      </div>
      <div class="scan-box" v-else-if="!data">正在查询产品…</div>
      <div class="scan-box recall" v-else-if="data.recall" role="alert">
        <ShieldAlert />
        <h2>产品召回公告</h2>
        <p>{{ data.recall.notice }}</p>
        <b>联系厂家　{{ data.recall.contact }}</b>
      </div>
      <div class="scan-box" v-else-if="data.status === 'LEGACY'">
        <PackageCheck />
        <h2>{{ data.name }}</h2>
        <p>{{ data.company }} · {{ data.sku }}</p>
        <p>基础产品编号　{{ token }}</p>
      </div>
      <div class="scan-box" v-else-if="data.status !== 'ACTIVE'">
        <ShieldAlert />
        <h2>{{ status[data.status] || '标签已失效' }}</h2>
        <p>如有疑问，请联系购买门店或厂家。</p>
      </div>
      <template v-else>
        <Phone
          :design="data.design || template()"
          :data="data"
          :inner="inner"
          :busy="busy"
          :warning="warning"
          @claim="claim"
        />
        <details class="more">
          <summary>补充购买地区</summary>
          <form @submit.prevent="load">
            <p>地区用于核对销售区域，填写后会再次查询。</p>
            <input v-model.trim="region" placeholder="省、市、区（选填）" maxlength="80" /><button
              class="outline"
              :disabled="busy"
            >
              更新查询
            </button>
          </form>
        </details>
      </template>
      <RouterLink to="/check" v-if="token">查询其他产品</RouterLink>
    </div>
  </div>
</template>
<style scoped>
.scan-page {
  min-height: 100dvh;
  background: var(--side);
  padding: 1px 0 28px;
}
.scan-shell {
  margin: auto;
  max-width: 500px;
  background: var(--paper);
  border-radius: 16px;
}
.scan-box,
.more form {
  display: grid;
  gap: 16px;
  padding: 30px 22px;
}
.scan-box > svg {
  width: 38px;
  height: 38px;
  color: var(--good);
}
.recall,
.recall > svg {
  color: var(--red);
}
.scan-shell > a,
.more {
  justify-content: center;
  color: var(--muted);
  font-size: 13px;
  padding: 15px;
  text-align: center;
}
.scan-box p {
  overflow-wrap: anywhere;
}
.more form {
  padding: 16px 6px;
}
.scan-box p,
.more p {
  line-height: 1.8;
}
</style>
