<script setup lang="ts">
import { beijing } from './api'
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { ArrowDown, ArrowUp, Trash2, Smartphone, Plus } from '@lucide/vue'
import Sortable from 'sortablejs'
import { api, can, notify, type Row } from './api'
import { template, templates, widgets, block } from './design'
import Phone from './Phone.vue'
defineProps<{ page: string }>()
const path = '/v2/marketing',
  edit = can('marketing.write')
const info = ref<Row>({ products: [], batches: [], versions: [], campaigns: [] }),
  design = ref(template())
const picked = ref(0),
  card = computed(() => design.value.cards[picked.value])
const scope = ref('PRODUCT'),
  target = ref(''),
  error = ref(''),
  busy = ref(false),
  preview = ref(false),
  canvas = ref<HTMLDivElement>()
const scopes: Row = { BRAND: '品牌', PRODUCT: '产品', BATCH: '生产批次' }
const labels: Row = { LIVE: '使用中', HISTORY: '历史版本', DRAFT: '草稿' }
const options = computed<[string, string][]>(() => {
  const p: Row[] = info.value.products
  if (scope.value === 'BRAND')
    return [...new Set<string>(p.map((i) => i.brand).filter(Boolean))].map((b) => [b, b])
  if (scope.value === 'PRODUCT') return p.map((i) => [String(i.id), i.name + ' · ' + i.sku])
  return info.value.batches.map((i: Row) => [
    String(i.id),
    (p.find((r) => r.id === i.product_id)?.sku || '') + ' · ' + i.batch_no,
  ])
})
const versions = computed<Row[]>(() =>
  info.value.versions.filter((v: Row) => v.scope_type === scope.value && v.target === target.value),
)
const product = computed(
  () =>
    info.value.products.find((p: Row) =>
      scope.value === 'PRODUCT'
        ? String(p.id) === target.value
        : scope.value === 'BRAND'
          ? p.brand === target.value
          : info.value.batches.find((b: Row) => String(b.id) === target.value)?.product_id === p.id,
    ) || {},
)
const batch = computed(() => {
  const matches = info.value.batches.filter((b: Row) =>
    scope.value === 'BATCH' ? String(b.id) === target.value : b.product_id === product.value.id,
  )
  return matches.find((b: Row) => b.token) || matches[0] || {}
})
const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
const example = computed(() => ({
  ...product.value,
  ...batch.value,
  company: product.value.brand,
  offers: info.value.campaigns
    .filter(
      (c: Row) =>
        c.active &&
        c.starts_on <= today &&
        c.product_id === product.value.id &&
        (!c.batch_id || c.batch_id === batch.value.id),
    )
    .map((c: Row) => ({
      ...c,
      stores: info.value.stores
        .filter((s: Row) => String(c.stores).split(',').includes(String(s.id)))
        .map((s: Row) => s.publicName || '授权门店 #' + s.id),
      availableStores: info.value.stores.filter((s: Row) =>
        String(c.stores).split(',').includes(String(s.id)),
      ).length,
      status:
        c.expires_on < today
          ? 'EXPIRED'
          : c.ends_on < today ||
              !info.value.stores.some((s: Row) => String(c.stores).split(',').includes(String(s.id)))
            ? 'CLOSED'
            : 'OPEN',
    })),
  history: [{ event: '生产入库', time: batch.value.produced_on }],
}))
function move(from: number, to: number) {
  if (to < 0 || to >= design.value.cards.length) return
  const list = design.value.cards
  list.splice(to, 0, list.splice(from, 1)[0])
  picked.value = to
}
function choose(name: string) {
  design.value = template(name)
  picked.value = 0
}
function add(type: string) {
  design.value.cards.push(block(type))
  picked.value = design.value.cards.length - 1
  requestAnimationFrame(() => canvas.value?.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' }))
}
function drag(kind: string, event: DragEvent) {
  event.dataTransfer?.setData('application/x-icode', kind)
}
function drop(event: DragEvent) {
  const kind = event.dataTransfer?.getData('application/x-icode')
  if (!edit || preview.value || !kind || !Object.hasOwn(widgets, kind) || design.value.cards.length >= 18)
    return
  const index = Number(
    (event.target as HTMLElement).closest('[data-index]')?.getAttribute('data-index') ??
      design.value.cards.length,
  )
  design.value.cards.splice(index, 0, block(kind))
  picked.value = index
}
function remove() {
  design.value.cards.splice(picked.value, 1)
  picked.value = Math.max(0, picked.value - 1)
}
async function run(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await fn()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
async function load() {
  info.value = await api(path)
}
async function use(id: number) {
  design.value = await api(path + '/pages/' + id)
  picked.value = 0
}
function save(live = false) {
  run(async () => {
    const { id } = await api(path + '/pages', 'POST', {
      scope: scope.value,
      target: target.value,
      design: design.value,
    })
    if (live) await api(path + '/pages/' + id + '/publish', 'POST')
    await load()
    notify(live ? '已发布，原标签链接继续有效' : '草稿已保存')
  })
}
function activate(v: Row) {
  run(async () => {
    const withdraw = v.state === 'LIVE'
    await api(path + '/pages/' + v.id + (withdraw ? '/withdraw' : '/publish'), 'POST')
    await load()
    const live = versions.value.find((v) => v.state === 'LIVE')
    if (live) await use(live.id)
    notify(withdraw ? '已撤下该版本' : '已切换发布版本')
  })
}
function upload(e: Event) {
  const input = e.target as HTMLInputElement,
    f = input.files?.[0],
    dest = card.value
  if (!f) return
  input.value = ''
  if (f.size > 500000 || !['image/png', 'image/jpeg', 'image/webp'].includes(f.type)) {
    error.value = '图片支持 JPG、PNG 或 WebP，单张不超过 500 KB'
    return
  }
  error.value = ''
  const reader = new FileReader()
  reader.onload = () => (dest.image = String(reader.result))
  reader.readAsDataURL(f)
}
function selectScope() {
  const first = info.value.batches.find((b: Row) => b.token)
  const ready = info.value.products.find((p: Row) => p.id === first?.product_id)
  const candidate = scope.value === 'BRAND' ? ready?.brand : scope.value === 'PRODUCT' ? ready?.id : first?.id
  target.value = String(candidate || options.value[0]?.[0] || '')
  openTarget()
}
function openTarget() {
  choose('生活好物')
  const v = versions.value.find((i) => i.state === 'LIVE')
  if (v) run(() => use(v.id))
}
let sort: Sortable | undefined
onMounted(async () => {
  await run(load)
  selectScope()
  if (canvas.value && edit)
    sort = Sortable.create(canvas.value.querySelector('.phone-cards')!, {
      animation: 160,
      handle: '.grab',
      onEnd: (e) => {
        if (e.oldIndex === undefined || e.newIndex === undefined) return
        e.item.remove()
        e.from.insertBefore(e.item, e.from.children[e.oldIndex] || null)
        move(e.oldIndex, e.newIndex)
      },
    })
})
watch(preview, (v) => sort?.option('disabled', v))
onBeforeUnmount(() => sort?.destroy())
</script>
<template>
  <div class="pi-stack">
    <div class="error" role="alert" v-if="error">{{ error }}</div>
    <div class="pi-row">
      <select v-model="scope" :disabled="busy" aria-label="发布范围" @change="selectScope">
        <option v-for="(v, k) in scopes" :key="k" :value="k">{{ v }}</option>
      </select>
      <select v-model="target" :disabled="busy" aria-label="适用对象" @change="openTarget">
        <option v-for="[k, n] in options" :value="k" :key="k">{{ n }}</option>
      </select>
      <button class="outline" @click="preview = !preview">
        <Smartphone />{{ preview ? '返回编辑' : '手机预览' }}
      </button>
      <template v-if="edit"
        ><button class="outline" :disabled="busy || !target" @click="save()">保存草稿</button
        ><button class="primary" :disabled="busy || !target" @click="save(true)">发布页面</button></template
      >
    </div>
    <div v-if="!target" class="pi-hint">请先在产品与生产批次中填写对应资料。</div>
    <div class="studio" v-show="!!target">
      <div class="pi-stack">
        <div class="pi-card" v-if="edit && !preview">
          <h3>行业模板</h3>
          <div class="shelf">
            <button v-for="(_, name) in templates" :key="name" @click="choose(String(name))" :disabled="busy">
              <i :style="{ background: templates[name][0] }" />{{ name }}
            </button>
          </div>
          <h3>添加组件</h3>
          <div class="shelf">
            <button
              v-for="(name, key) in widgets"
              :key="key"
              draggable="true"
              @dragstart="drag(String(key), $event)"
              :disabled="design.cards.length >= 18"
              @click="add(String(key))"
            >
              <Plus />{{ name }}
            </button>
          </div>
          <p class="pi-hint">拖动组件右上角排序。删除质检或批次组件会隐藏对应资料。</p>
        </div>
        <div class="pi-card">
          <h3>版本记录</h3>
          <p class="pi-hint">批次页优先于产品页，其次使用品牌页。</p>
          <div v-for="v in versions" class="pi-list" :key="v.id">
            <div>
              #{{ v.id }} · {{ labels[v.state] }}<small>{{ beijing(v.created_at) }}</small>
            </div>
            <button :disabled="busy" @click="run(() => use(v.id))">载入</button
            ><button class="link" :disabled="busy" v-if="edit" @click="activate(v)">
              {{ v.state === 'LIVE' ? '撤下' : v.state === 'HISTORY' ? '回滚' : '发布' }}
            </button>
          </div>
          <small v-if="!versions.length">暂无保存记录</small>
          <a v-if="batch.token" target="_blank" rel="noopener" :href="'/s/' + batch.token"
            >打开已发布的扫码页 ↗</a
          >
        </div>
      </div>
      <div class="frame" ref="canvas" @dragover.prevent @drop.prevent="drop">
        <Phone
          preview
          :design="design"
          :picked="picked"
          :editor="edit && !preview"
          :data="example"
          @pick="picked = $event"
        />
      </div>
      <div v-if="edit && !preview" class="pi-stack">
        <div class="pi-card">
          <h3>页面样式</h3>
          <div class="pi-row">
            <input aria-label="品牌颜色" type="color" v-model="design.color" /><b>{{ design.color }}</b>
          </div>
          <label
            >卡片圆角　{{ design.radius }} px<input
              type="range"
              min="0"
              max="32"
              v-model.number="design.radius"
          /></label>
        </div>
        <div class="pi-card" v-if="card">
          <h3>{{ widgets[card.type] }} · 组件设置</h3>
          <label>标题<input v-model="card.title" maxlength="60" /></label
          ><label>正文<textarea rows="4" v-model="card.text" maxlength="500" /></label>
          <input
            style="display: none"
            ref="picture"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            @change="upload"
          />
          <div class="pi-row">
            <button class="outline" @click="($refs.picture as HTMLInputElement).click()">
              {{ card.image ? '更换图片' : '上传图片' }}
            </button>
            <button v-if="card.image" @click="card.image = ''">移除图片</button>
          </div>
          <small>JPG、PNG 或 WebP，单张不超过 500 KB</small>
          <div class="pi-row">
            <button aria-label="上移" :disabled="picked === 0" @click="move(picked, picked - 1)">
              <ArrowUp /></button
            ><button
              aria-label="下移"
              :disabled="picked === design.cards.length - 1"
              @click="move(picked, picked + 1)"
            >
              <ArrowDown />
            </button>
            <button class="danger" v-if="design.cards.length > 1" @click="remove"><Trash2 />删除</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
<style scoped>
.studio {
  display: grid;
  grid-template-columns: minmax(218px, 1fr) minmax(280px, 378px) minmax(218px, 1fr);
  align-items: start;
  gap: 20px;
}
.shelf {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(95px, 1fr));
  margin-bottom: 13px;
  gap: 5px;
}
.shelf button {
  background: var(--side);
  font-size: 13px;
  padding: 9px;
  gap: 5px;
}
.shelf button:hover {
  background: var(--hover);
}
.shelf i {
  width: 11px;
  height: 11px;
  border-radius: 50%;
}
.shelf svg {
  width: 14px;
}
.frame {
  background: white;
  max-height: 75dvh;
  border: 6px solid #232323;
  border-radius: 32px;
  overflow: auto;
  box-shadow: 0 12px 30px #0001;
  scrollbar-width: none;
  min-width: 0;
}
.studio input[type='color'] {
  height: 40px;
  padding: 3px;
}
.studio textarea {
  background: var(--paper);
  color: inherit;
  font: inherit;
  padding: 8px;
  border: 1px solid var(--edge);
  border-radius: 9px;
  resize: vertical;
}
.studio input[type='range'] {
  accent-color: var(--ink);
}
@media (max-width: 1150px) {
  .studio {
    grid-template-columns: 1fr 1fr;
  }
  .frame {
    grid-column: 2;
    grid-row: 1/3;
    position: sticky;
    top: 10px;
  }
}
@media (max-width: 650px) {
  .studio {
    display: flex;
    flex-direction: column;
  }
  .studio > div {
    width: 100%;
  }
  .frame {
    position: static;
    max-height: 62dvh;
  }
}
</style>
