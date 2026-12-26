<script setup lang="ts">
import { ref } from 'vue'
import { api, notify, can, me, type Row } from './api'
import { Download, Upload, X } from '@lucide/vue'
defineProps<{ rows: Row[] }>()
const emit = defineEmits<{ done: [] }>()
const dialog = ref<HTMLDialogElement>(),
  input = ref<HTMLInputElement>()
const preview = ref<{ name: string; sku: string }[]>([]),
  busy = ref(false),
  problem = ref('')
function open() {
  problem.value = ''
  preview.value = []
  if (input.value) input.value.value = ''
  dialog.value?.showModal()
}
function download(items: Row[], template = false) {
  const cell = (raw: string) => {
    const safe = /^\s*[=+\-@\t\r\n']/.test(raw) ? "'" + raw : raw
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  const data = ['产品名称,产品编号', ...items.map((r) => [cell(r.name), cell(r.sku)].join(','))].join('\r\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(['\ufeff', data], { type: 'text/csv;charset=utf-8' }))
  link.download = template ? '产品导入模板.csv' : '产品档案-' + items.length + '条.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}
// Two-column CSV, including quoted commas, quotes and newlines. Reject malformed input before submitting.
function parse(data: string) {
  const records: string[][] = []
  let line: string[] = [],
    part = '',
    quote = false,
    end = false
  const invalid = () => Error('第 ' + (records.length + 1) + ' 行 CSV 格式错误')
  for (let i = 0; i <= data.length; i++) {
    const c = data[i] ?? '\n'
    if (quote) {
      if (c !== '"') part += c
      else if (data[i + 1] === '"') {
        part += '"'
        i++
      } else {
        quote = false
        end = true
      }
    } else if (c === ',' || c === '\r' || c === '\n') {
      line.push(part.trim().replace(/^'(?=[=+\-@'])/, ''))
      part = ''
      end = false
      if (line.length > 2) throw invalid()
      if (c !== ',') {
        if (line.length !== 1 || line[0]) records.push(line)
        if (records.length > 501) throw Error('每次最多导入 500 条产品')
        line = []
        if (c === '\r' && data[i + 1] === '\n') i++
      }
    } else if (end) throw invalid()
    else if (c === '"') {
      if (part) throw invalid()
      quote = true
    } else part += c
  }
  if (quote) throw invalid()
  const header = records.shift()
  if (header?.length !== 2 || header[0] !== '产品名称' || header[1] !== '产品编号')
    throw Error('请使用模板中的两列，依次为产品名称、产品编号')
  if (!records.length) throw Error('文件没有产品记录')
  const used = new Set<string>()
  return records.map(([name, sku], i) => {
    if (!name || !sku || name.length > 90 || sku.length > 48)
      throw Error('第 ' + (i + 2) + ' 行需填写产品名称（最多 90 字）及产品编号（最多 48 字）')
    if (used.has(sku.toLowerCase())) throw Error('第 ' + (i + 2) + ' 行与前面的产品编号重复')
    used.add(sku.toLowerCase())
    return { name, sku }
  })
}
async function read() {
  const file = input.value?.files?.[0]
  preview.value = []
  problem.value = ''
  if (!file) return
  busy.value = true
  try {
    if (!file.name.toLowerCase().endsWith('.csv') || file.size > 1024 * 1024)
      throw Error('请选择不超过 1 MB 的 CSV 文件')
    const raw = await file.arrayBuffer()
    let data: string
    try {
      data = new TextDecoder('utf-8', { fatal: true }).decode(raw)
    } catch {
      throw Error('请将文件另存为 CSV UTF-8 后重试')
    }
    preview.value = parse(data)
  } catch (e) {
    problem.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
async function submit() {
  if (busy.value || !preview.value.length) return
  busy.value = true
  problem.value = ''
  try {
    const { imported } = await api('/products/import', 'POST', { rows: preview.value })
    dialog.value?.close()
    notify('已导入 ' + imported + ' 条产品')
    emit('done')
  } catch (e) {
    problem.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="product-files" v-if="can('product.write') || me?.role === 'ADMIN'">
    <button class="outline" v-if="can('product.write')" @click="open"><Upload :size="15" />导入产品</button>
    <button class="outline" v-if="me?.role === 'ADMIN'" :disabled="!rows.length" @click="download(rows)">
      <Download :size="15" />导出当前结果
    </button>
    <dialog ref="dialog" aria-labelledby="import-title" @cancel="busy && $event.preventDefault()">
      <form @submit.prevent="submit">
        <div class="line sheet-head">
          <h2 id="import-title">导入产品</h2>
          <button type="button" class="icon" aria-label="关闭导入" :disabled="busy" @click="dialog?.close()">
            <X />
          </button>
        </div>
        <div class="body">
          <button type="button" class="link" @click="download([], true)">下载 CSV 模板</button>
          <p>使用 UTF-8 编码，最多 500 条。仅新增产品，编号重复时整批取消。</p>
          <label
            >产品文件<input ref="input" type="file" accept=".csv" @change="read" :disabled="busy"
          /></label>
          <p v-if="preview.length">
            待导入 {{ preview.length }} 条，预览前 {{ Math.min(5, preview.length) }} 条
          </p>
          <div class="preview-row" v-for="row in preview.slice(0, 5)" :key="row.sku">
            <span>{{ row.name }}</span
            ><code>{{ row.sku }}</code>
          </div>
          <p class="error" role="alert" v-if="problem">{{ problem }}</p>
        </div>
        <div class="sheet-foot">
          <button type="button" class="outline" :disabled="busy" @click="dialog?.close()">取消</button>
          <button class="primary" :disabled="busy || !preview.length">确认导入</button>
        </div>
      </form>
    </dialog>
  </div>
</template>
<style scoped>
.product-files {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 16px 0 10px;
}
.preview-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  overflow-wrap: anywhere;
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
}
input[type='file'] {
  padding: 9px;
  height: auto;
}
</style>
