<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Plus, Save, Trash2, Move, Copy, Printer, Download, X, FileImage } from '@lucide/vue'
import { api, can, notify, type Row } from './api'
import { elements, defaultLayout, grid, piece, produce, type LabelField, type Layout } from './printRender'

const props = defineProps<{ templates: Row[] }>()
const emit = defineEmits<{ reload: [] }>()
const form = ref(defaultLayout()),
  name = ref('标准产品标签'),
  chosen = ref(0),
  layoutId = ref(0),
  version = ref(0)
const surface = ref<HTMLElement>(),
  message = ref(''),
  busy = ref(false),
  dragIndex = ref<number>()
const metrics = computed(() => grid(form.value)),
  field = computed(() => form.value.parts[chosen.value])
const canEdit = computed(() => can('print.write'))
const sample = {
  kind: 'UNIT',
  name: '白栀香氛蜡烛',
  sku: 'SY-001',
  serial: 'SAMPLE-0001',
  batchNo: 'B-2026-01',
  producedOn: '2026-01-06',
  token: 'SAMPLE-DO-NOT-USE',
  site: 'https://example.invalid',
}
let loaded = false
watch(
  () => props.templates,
  (list) => {
    if (!loaded && list.length && !layoutId.value) {
      load(list[0].id)
      loaded = true
    }
  },
  { immediate: true },
)
function load(id: number) {
  const t = props.templates.find((v) => v.id === id)
  form.value = t ? JSON.parse(t.layout) : defaultLayout()
  name.value = t?.name || '标准产品标签'
  chosen.value = 0
  layoutId.value = t?.id || 0
  version.value = t?.version || 0
  message.value = ''
}
const round = (x: number) => Math.round(x * 10) / 10
function fit(pos?: number) {
  form.value.parts.forEach((p, i) => {
    if (pos !== undefined && i !== pos) return
    const min = p.type === 'qr' ? 16 : 1
    p.w = Math.min(Math.max(min, p.w), form.value.width)
    p.h = Math.min(Math.max(min, p.h), form.value.height)
    if (p.type === 'qr') p.h = p.w = Math.min(p.h, p.w)
    p.x = round(Math.min(Math.max(0, p.x), form.value.width - p.w))
    p.y = round(Math.min(Math.max(0, p.y), form.value.height - p.h))
  })
}
function add(type: LabelField) {
  if (type === 'qr' || form.value.parts.length >= 20) return
  const h = type === 'barcode' ? 10 : type === 'logo' ? 12 : 4
  form.value.parts.push({
    type,
    x: 4,
    y: form.value.height - h - 1,
    w: type === 'logo' ? 12 : type === 'barcode' ? 42 : 28,
    h,
    ...(type === 'text' ? { text: '品牌名称' } : {}),
  })
  chosen.value = form.value.parts.length - 1
  fit(chosen.value)
}
function remove() {
  if (field.value.type === 'qr') return
  form.value.parts.splice(chosen.value, 1)
  chosen.value = 0
}
let pointer = { x: 0, y: 0, left: 0, top: 0 }
function begin(e: PointerEvent, index: number) {
  if (!canEdit.value || e.button !== 0) return
  chosen.value = index
  dragIndex.value = index
  pointer = { x: e.clientX, y: e.clientY, left: field.value.x, top: field.value.y }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}
function move(e: PointerEvent, index: number) {
  if (dragIndex.value !== index || !surface.value) return
  const box = surface.value.getBoundingClientRect()
  field.value.x = round(pointer.left + ((e.clientX - pointer.x) / box.width) * form.value.width)
  field.value.y = round(pointer.top + ((e.clientY - pointer.y) / box.height) * form.value.height)
  fit(index)
}
function nudge(e: KeyboardEvent, index: number) {
  if (!canEdit.value) return
  chosen.value = index
  const dx = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  const dy = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
  if (dx || dy) {
    e.preventDefault()
    field.value.x += dx * (e.shiftKey ? 5 : 0.5)
    field.value.y += dy * (e.shiftKey ? 5 : 0.5)
    fit(index)
  }
}
async function logo(e: Event) {
  const el = e.target as HTMLInputElement
  const file = el.files?.[0],
    target = field.value
  if (!file) return
  el.value = ''
  try {
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 5 * 1024 * 1024)
      throw Error('请选择不超过 5 MB 的 PNG 或 JPEG')
    const bm = await createImageBitmap(file)
    const c = document.createElement('canvas'),
      f = Math.min(1, 180 / Math.max(bm.width, bm.height))
    c.width = Math.max(1, Math.round(bm.width * f))
    c.height = Math.max(1, Math.round(bm.height * f))
    c.getContext('2d')!.drawImage(bm, 0, 0, c.width, c.height)
    target.image = c.toDataURL('image/png')
    if (target.image.length > 58000) {
      const ctx = c.getContext('2d')!
      ctx.globalCompositeOperation = 'destination-over'
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, c.width, c.height)
      target.image = c.toDataURL('image/jpeg', 0.86)
    }
    bm.close()
  } catch (error) {
    message.value = (error as Error).message
  }
}
function validate() {
  const l = form.value
  if (!name.value.trim()) throw Error('请填写模板名称')
  if (l.width < 20 || l.width > 200 || l.height < 20 || l.height > 250 || !metrics.value.total)
    throw Error('请检查标签尺寸和页边距')
  const q = l.parts.find((p) => p.type === 'qr')!
  if (
    l.parts.some((p) => p !== q && p.x < q.x + q.w && p.x + p.w > q.x && p.y < q.y + q.h && p.y + p.h > q.y)
  )
    throw Error('组件与二维码重叠，请移开后继续')
  if (l.parts.some((p) => p.type === 'logo' && !p.image)) throw Error('请上传品牌图标，或移除空图标')
}
async function act(fn: () => Promise<void>) {
  if (busy.value) return
  message.value = ''
  busy.value = true
  try {
    await fn()
  } catch (e) {
    message.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
function save() {
  act(async () => {
    validate()
    const res = await api('/v2/print/templates', 'POST', {
      id: layoutId.value || null,
      version: version.value || null,
      name: name.value,
      layout: form.value,
    })
    layoutId.value = res.id
    version.value++
    loaded = true
    emit('reload')
    notify('标签模板已保存')
  })
}
function erase() {
  if (!confirm('删除此模板？历史工单仍保留原有版式。')) return
  act(async () => {
    await api('/v2/print/templates/' + layoutId.value, 'DELETE')
    load(0)
    emit('reload')
    notify('模板已删除')
  })
}
function sampleFile(format: 'PDF' | 'PRINT') {
  act(async () => {
    validate()
    await produce([sample], form.value, format, '试印样张', () => {})
  })
}
function svg(p: Layout['parts'][number]) {
  return (
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
        p.w +
        'mm" height="' +
        p.h +
        'mm" viewBox="0 0 ' +
        p.w +
        ' ' +
        p.h +
        '">' +
        piece(p, sample) +
        '</svg>',
    )
  )
}
</script>
<template>
  <div class="pdesign">
    <div class="ptools">
      <select
        aria-label="选择模板"
        :value="layoutId"
        @change="load(Number(($event.target as HTMLSelectElement).value))"
      >
        <option value="0">新建标签</option>
        <option v-for="t in templates" :key="t.id" :value="t.id">{{ t.name }} · V{{ t.version }}</option>
      </select>
      <button v-if="canEdit" @click="load(0)"><Plus />新建</button>
      <button
        v-if="canEdit && layoutId"
        @click="() => { layoutId = version = 0; name = name.slice(0, 74) + ' 副本' }"
      >
        <Copy />另存
      </button>
      <span class="pspacer" />
      <button @click="sampleFile('PDF')" :disabled="busy"><Download />样张 PDF</button>
      <button @click="sampleFile('PRINT')" :disabled="busy"><Printer />试印</button>
      <button v-if="canEdit" class="pprimary" :disabled="busy" @click="save"><Save />保存模板</button>
    </div>
    <p v-if="message" class="perror">{{ message }}</p>
    <div class="maker">
      <div class="board-column">
        <div class="pcaption">标签画布 <small>样张不用于正式出货</small></div>
        <div class="desk">
          <div
            class="board"
            ref="surface"
            :style="{
              aspectRatio: form.width + '/' + form.height,
              width: 'min(100%, ' + (420 * form.width) / form.height + 'px)',
            }"
          >
            <button
              v-for="(p, i) in form.parts"
              :key="i"
              :title="elements[p.type]"
              type="button"
              :class="{ selected: i === chosen }"
              :style="{
                left: (p.x / form.width) * 100 + '%',
                top: (p.y / form.height) * 100 + '%',
                width: (p.w / form.width) * 100 + '%',
                height: (p.h / form.height) * 100 + '%',
              }"
              @pointerdown="begin($event, i)"
              @pointermove="move($event, i)"
              @lostpointercapture="dragIndex = undefined"
              @keydown="nudge($event, i)"
              @click="chosen = i"
            >
              <img
                v-if="p.type !== 'logo' || p.image"
                :src="svg(p)"
                :alt="elements[p.type]"
                draggable="false"
              />
              <FileImage v-else />
            </button>
          </div>
        </div>
        <div class="pcaption">
          <span>{{ form.width }} × {{ form.height }} mm</span
          ><small>{{
            form.paper === 'A4' ? 'A4 · ' + metrics.cols + ' 列 × ' + metrics.rows + ' 行' : '卷纸 · 一页一标'
          }}</small>
        </div>
        <div v-if="canEdit" class="palette">
          <button
            v-for="(text, type) in elements"
            :key="type"
            v-show="type !== 'qr'"
            :disabled="form.parts.length >= 20"
            @click="add(type)"
          >
            <Plus />{{ text }}
          </button>
        </div>
        <small v-if="canEdit"
          ><Move /> 拖动组件调整位置，方向键可微调。内码与刮层验证码按相同序列号单独排版。</small
        >
      </div>
      <fieldset :disabled="!canEdit">
        <label>模板名称<input maxlength="80" v-model.trim="name" /></label>
        <label
          >打印纸张<select v-model="form.paper">
            <option value="A4">A4 不干胶</option>
            <option value="ROLL">卷筒标签纸</option>
          </select></label
        >
        <div class="pduo">
          <label
            >宽度 mm<input v-model.number="form.width" min="20" max="200" type="number" @change="fit()"
          /></label>
          <label
            >高度 mm<input v-model.number="form.height" min="20" max="250" type="number" @change="fit()"
          /></label>
          <template v-if="form.paper === 'A4'">
            <label>页边距 mm<input v-model.number="form.margin" min="0" max="35" type="number" /></label>
            <label>间距 mm<input v-model.number="form.gap" min="0" max="20" type="number" /></label>
          </template>
        </div>
        <hr />
        <div class="pcaption">
          <strong>{{ elements[field.type] }}</strong
          ><button v-if="field.type !== 'qr'" @click="remove" title="移除组件"><X /></button>
        </div>
        <label v-if="field.type === 'text'">文字<input v-model="field.text" maxlength="120" /></label>
        <label v-if="field.type === 'logo'"
          >品牌图标<input type="file" accept="image/png,image/jpeg" @change="logo"
        /></label>
        <div class="pduo">
          <label
            >横坐标<input type="number" min="0" step="0.5" v-model.number="field.x" @change="fit(chosen)"
          /></label>
          <label
            >纵坐标<input type="number" min="0" step="0.5" v-model.number="field.y" @change="fit(chosen)"
          /></label>
          <label
            >宽度<input
              type="number"
              min="1"
              step="0.5"
              v-model.number="field.w"
              @change="() => { field.type === 'qr' && (field.h = field.w); fit(chosen) }"
          /></label>
          <label v-if="field.type !== 'qr'"
            >高度<input type="number" min="1" step="0.5" v-model.number="field.h" @change="fit(chosen)"
          /></label>
        </div>
        <button v-if="layoutId" class="pdanger" @click="erase"><Trash2 />删除模板</button>
      </fieldset>
    </div>
  </div>
</template>
<style scoped>
.maker {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 235px;
  gap: 24px;
  margin-top: 20px;
}
.maker fieldset {
  border: 1px solid var(--line);
  padding: 16px;
  border-radius: 16px;
  margin: 0;
  min-width: 0;
}
.maker fieldset label {
  font-size: 13px;
  margin: 0 0 12px;
}
.maker fieldset input,
.maker fieldset select {
  padding: 8px;
}
.maker fieldset hr {
  margin: 8px 0;
}
.pcaption {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  padding: 9px 0;
}
.desk {
  min-height: 320px;
  display: flex;
  justify-content: center;
  align-items: center;
  background-color: var(--side);
  background-image: radial-gradient(var(--edge) 1px, transparent 1px);
  background-size: 16px 16px;
  padding: 36px 22px;
  border: 1px solid var(--line);
  border-radius: 16px;
}
.board {
  background: white;
  position: relative;
  box-shadow: 0 4px 16px #0001;
  border-radius: 3px;
}
.board button {
  touch-action: none;
  cursor: move;
  user-select: none;
  border-radius: 0;
  padding: 0;
  position: absolute;
  justify-content: center;
  outline: 1px dashed transparent;
  color: #333;
}
.board button.selected,
.board button:hover {
  outline: 1px solid #329b85;
  background: transparent;
  z-index: 2;
}
.board button.selected:after {
  content: '';
  position: absolute;
  bottom: -3px;
  right: -3px;
  background: #329b85;
  width: 6px;
  height: 6px;
  border-radius: 1px;
}
.board img {
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.palette {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 15px 0;
}
.palette button {
  font-size: 13px;
  border: 1px solid var(--line);
  padding: 6px 10px;
}
.palette svg,
small svg {
  vertical-align: middle;
  width: 14px;
  height: 14px;
}
@media (max-width: 980px) {
  .maker {
    grid-template-columns: 1fr;
  }
  .maker fieldset {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  .maker fieldset hr,
  .maker fieldset .pcaption {
    grid-column: 1/-1;
  }
}
@media (max-width: 500px) {
  .maker fieldset {
    display: block;
  }
  .desk {
    min-height: 185px;
    padding: 20px 12px;
  }
}
</style>
