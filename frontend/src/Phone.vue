<script setup lang="ts">
import { ref } from 'vue'
import { QrcodeSvg } from 'qrcode.vue'
import { TicketPercent, ScanLine, BadgeCheck, MapPin, Package, ChevronRight } from '@lucide/vue'
import { couponStates } from './design'
import type { Row } from './api'
import { notify } from './api'
defineProps<{
  design: Row
  data: Row
  inner?: boolean
  editor?: boolean
  preview?: boolean
  picked?: number
  busy?: boolean
  warning?: string
}>()
const emit = defineEmits<{ claim: [coupon: Row, scratch: string]; pick: [index: number] }>()
const scratch = ref('')
const fields: Record<string, string[][]> = {
  product: [
    ['sku', '产品编号'],
    ['spec', '规格'],
    ['ingredients', '成分或材质'],
    ['description', '产品介绍'],
  ],
  batch: [
    ['batch_no', '生产批号'],
    ['produced_on', '生产日期'],
    ['expires_on', '有效期至'],
    ['origin', '产地'],
  ],
  quality: [
    ['materials', '原料来源'],
    ['quality', '质检结果'],
  ],
}
function saveCoupon(code: string) {
  const svg = document.getElementById('voucher-' + code)
  if (!svg) return
  const a = document.createElement('a')
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }),
  )
  a.href = url
  a.download = '优惠券-' + code + '.svg'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 500)
}
async function copy(code: string) {
  try {
    await navigator.clipboard.writeText(code)
    notify('券码已复制')
  } catch {
    notify('请长按券码复制')
  }
}
</script>
<template>
  <div class="phone" :style="{ '--accent': design.color, '--round': design.radius + 'px' }">
    <div class="phone-brand">
      <b>{{ data.brand || data.company }}</b
      ><span><BadgeCheck /> 标签已登记</span>
    </div>
    <div class="phone-cards">
      <article
        v-for="(c, index) in design.cards"
        :key="index"
        :data-index="index"
        :class="[c.type, { editing: editor, chosen: editor && index === picked }]"
        @click="emit('pick', index)"
        v-show="
          editor ||
          (c.type === 'benefit'
            ? data.offers?.length
            : c.type === 'contact'
              ? data.hotline || c.text
              : c.type === 'journey'
                ? data.history?.length
                : c.type === 'quality'
                  ? data.quality || data.materials
                  : true)
        "
      >
        <span class="grab" v-if="editor">⠿</span>
        <template v-if="c.type === 'hero'">
          <img v-if="c.image" :src="c.image" alt="产品主图" />
          <div class="hero-content">
            <div class="art" v-if="!c.image"><Package /></div>
            <small>{{ data.sku || data.brand || data.company }}</small>
            <h2>{{ c.title || data.name }}</h2>
            <p>{{ c.text || data.spec }}</p>
          </div>
        </template>
        <template v-else>
          <h3 v-if="c.title">
            <TicketPercent v-if="c.type === 'benefit'" /><MapPin v-if="c.type === 'journey'" />{{ c.title }}
          </h3>
          <img v-if="c.image" :src="c.image" :alt="c.title" />
          <p v-if="c.text">{{ c.text }}</p>
          <small v-if="editor && ['image', 'text'].includes(c.type) && !c.text && !c.image"
            >点击设置{{ c.type === 'image' ? '图片' : '正文' }}</small
          >
          <template v-if="fields[c.type]">
            <template v-for="[key, title] in fields[c.type]" :key="key"
              ><div class="pair" v-if="data[key]">
                <span>{{ title }}</span
                ><b>{{ data[key] }}</b>
              </div></template
            >
          </template>
          <template v-if="c.type === 'journey'"
            ><div class="moment" v-for="(step, i) in data.history" :key="i">
              <i />{{ step.event }} <small>{{ step.time?.slice(0, 10) }}</small>
            </div></template
          >
          <template v-if="c.type === 'benefit'">
            <div v-for="o in data.offers" :key="o.id" class="offer">
              <strong>{{ o.offer }}</strong>
              <small>{{ o.name }} · 有效至 {{ o.expires_on }}</small>
              <div class="points" v-if="Array.isArray(o.stores) && o.stores.length">
                <small><MapPin /> 适用门店</small>
                <span v-for="name in o.stores" :key="name">{{ name }}</span>
                <small>结账前请向店员出示优惠券二维码。</small>
              </div>
              <small v-else-if="o.availableStores === 0">暂无可核销门店，请联系厂家。</small>
              <small v-else>兑换前请向购买门店确认参与活动的网点。</small>
              <template v-if="o.voucher">
                <QrcodeSvg
                  class="voucher"
                  xmlns="http://www.w3.org/2000/svg"
                  :id="'voucher-' + o.voucher"
                  :value="o.voucher"
                  :size="192"
                  :margin="4"
                />
                <p class="serial">{{ o.voucher }}</p>
                <div class="pi-row">
                  <button @click="saveCoupon(o.voucher)">保存券码</button
                  ><button @click="copy(o.voucher)">复制</button>
                </div>
                <small>到店出示此码核销，请妥善保管。</small>
              </template>
              <p v-else-if="o.status !== 'OPEN'">{{ couponStates[o.status] }}</p>
              <div v-else-if="!inner && data.mode === 'INNER' && !editor" class="tip">
                <ScanLine /> 扫描包装内的二维码领取
              </div>
              <template v-else>
                <input
                  v-if="data.mode === 'SCRATCH'"
                  :disabled="preview"
                  v-model.trim="scratch"
                  placeholder="输入刮层验证码"
                  aria-label="刮层验证码"
                  maxlength="48"
                />
                <button
                  :disabled="preview || busy || (data.mode === 'SCRATCH' && !scratch)"
                  @click="emit('claim', o, scratch)"
                >
                  {{ preview ? '预览中，无法领券' : '立即领取' }} <ChevronRight />
                </button>
              </template>
            </div>
            <small v-if="editor && !data.offers?.length">有适用活动时显示优惠券</small>
            <p role="alert" v-if="warning">{{ warning }}</p>
          </template>
          <p v-if="c.type === 'contact'">{{ data.company }}　{{ data.hotline }}</p>
        </template>
      </article>
    </div>
    <div v-if="!editor" class="scan-note"><ScanLine /> 外码累计查询 {{ data.scans }} 次</div>
  </div>
</template>
<style scoped>
.phone {
  font-size: 14px;
  background: color-mix(in srgb, var(--accent) 5%, white);
  padding: 0 15px 24px;
  color: #1d2524;
  color-scheme: light;
  overflow-wrap: anywhere;
}
.phone-brand,
.phone-brand span,
.pair,
.moment,
h3,
.scan-note,
.tip {
  display: flex;
  align-items: center;
  gap: 7px;
}
.phone-brand,
.pair {
  justify-content: space-between;
}
.phone-brand {
  padding: 21px 5px 16px;
  color: var(--accent);
  font-size: 16px;
}
.phone-brand span,
.scan-note {
  font-size: 12px;
}
.phone-cards {
  display: grid;
  gap: 12px;
}
.phone article {
  position: relative;
  border-radius: var(--round);
  background: white;
  padding: 19px;
  overflow: hidden;
}
.phone .editing {
  cursor: pointer;
}
.editing:hover,
.chosen {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.grab {
  position: absolute;
  right: 2px;
  top: 2px;
  background: #fffe;
  color: #334;
  padding: 0 5px;
  z-index: 2;
  border-radius: 7px;
  font-size: 20px;
  cursor: grab;
  touch-action: none;
}
.phone .hero {
  background: var(--accent);
  color: white;
  padding: 0;
}
.hero-content {
  isolation: isolate;
  padding: 26px 22px;
  position: relative;
}
.hero h2 {
  font-size: 26px;
  margin: 16px 0 2px;
  line-height: 1.4;
  max-width: 84%;
}
.hero small,
.hero p {
  color: #fffd;
}
.art {
  position: absolute;
  right: -25px;
  bottom: -45px;
  width: 174px;
  height: 174px;
  display: grid;
  place-items: center;
  transform: rotate(16deg);
  border-radius: 50%;
  box-shadow:
    0 0 0 18px #ffffff14,
    0 0 0 40px #ffffff09;
  color: #ffffff50;
  z-index: -1;
}
.art svg {
  width: 120px;
  height: 120px;
  stroke-width: 0.7;
}
.phone img {
  width: 100%;
  display: block;
}
h3 {
  font-size: 16px;
  margin-bottom: 11px;
}
small,
.pair span,
.scan-note {
  color: #69716e;
}
.pair span {
  flex: none;
}
.pair {
  padding: 6px 0;
  font-size: 13px;
}
.pair b {
  text-align: right;
  font-weight: 500;
}
.moment {
  padding: 7px 0;
}
.moment small {
  margin-left: auto;
}
.moment i {
  width: 8px;
  height: 8px;
  background: var(--accent);
  border-radius: 100%;
}
.offer + .offer {
  border-top: 1px dashed #ccc;
  margin-top: 16px;
  padding-top: 14px;
}
.offer strong {
  color: var(--accent);
  font-size: 20px;
}
.points {
  display: grid;
  gap: 5px;
  margin-top: 12px;
  padding: 12px;
  background: color-mix(in srgb, var(--accent) 5%, white);
  border-radius: min(var(--round), 12px);
  font-size: 13px;
}
.points small:first-child {
  display: flex;
  gap: 4px;
  align-items: center;
  color: var(--accent);
}
.points svg {
  width: 14px;
  height: 14px;
}
.offer p,
.tip,
.offer input,
.offer button {
  margin: 10px 0 6px;
}
.phone p {
  white-space: pre-line;
}
.offer input {
  background: #fff;
  color: #222;
  border-color: #ccc;
}
.offer button {
  background: var(--accent);
  color: #fff;
  border-radius: 30px;
  justify-content: center;
  flex: 1;
}
.offer > button {
  width: 100%;
}
.tip,
.scan-note {
  justify-content: center;
  padding: 10px 0 0;
}
.phone .voucher {
  display: block;
  margin: 12px auto 0;
  width: 192px;
  height: 192px;
}
.serial {
  text-align: center;
  user-select: all;
  letter-spacing: 1px;
}
.phone p[role='alert'] {
  color: #b51d1d;
}
</style>
