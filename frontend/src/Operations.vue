<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { RefreshCw } from '@lucide/vue'
import { api, me, notify, type Row } from './api'
defineProps<{ page: string }>()
const url = '/v2/portal/operations'
const loaded = ref(false)
const state = ref<Row>({ minutes: 1440, notice: '' }),
  error = ref(''),
  busy = ref(false)
let lastNotice = '',
  lastMinutes = 1440
const labels: Row = {
  READY: '待交付',
  DELIVERED: '已交付',
  QUEUED: '排队中',
  PRINTING: '制码中',
  FAILED: '失败',
  CANCELLED: '已取消',
}
async function run(save = false) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (save) {
      const { notice, minutes } = state.value
      await api(url, 'PUT', { notice, minutes })
      notify('已更新平台设置')
    }
    const current = await api(url)
    const draftNotice = loaded.value && !save && state.value.notice !== lastNotice
    const draftMinutes = loaded.value && !save && state.value.minutes !== lastMinutes
    lastNotice = current.notice
    lastMinutes = current.minutes
    if (draftNotice) current.notice = state.value.notice
    if (draftMinutes) current.minutes = state.value.minutes
    state.value = current
    loaded.value = true
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
onMounted(() => run())
</script>
<template>
  <div class="pi-stack">
    <div v-if="error" class="error">{{ error }}</div>
    <div class="pi-grid">
      <div class="pi-card">
        <div class="pi-list">
          <h3>运行状态</h3>
          <button class="outline" :disabled="busy" @click="run()"><RefreshCw />刷新状态</button>
        </div>
        <div class="pi-list">
          <div>后台任务服务</div>
          <span class="tag" :class="{ ok: state.online }">{{ state.online ? '在线' : '等待心跳' }}</span>
        </div>
        <div class="pi-list">
          <div>最近心跳</div>
          {{ state.heartbeat || '—' }}
        </div>
        <div class="pi-list">
          <div>最近报表汇总</div>
          {{ state.sync_time || '—' }}
        </div>
        <div class="pi-list">
          <div>数据库迁移</div>
          {{ state.installed }} 个版本
        </div>
      </div>
      <form class="pi-card" @submit.prevent="run(true)">
        <h3>平台设置</h3>
        <label
          >工作台公告<input
            :disabled="!loaded || busy || me?.demoSession"
            v-model.trim="state.notice"
            maxlength="180"
            placeholder="留空关闭公告"
        /></label>
        <label
          >单次支持授权最长时间（分钟）<input
            :disabled="!loaded || busy || me?.demoSession"
            v-model.number="state.minutes"
            type="number"
            min="1"
            max="1440"
            required
        /></label>
        <button class="primary" :disabled="!loaded || busy || me?.demoSession">保存设置</button>
      </form>
    </div>
    <div class="pi-card">
      <h3>印刷工单汇总</h3>
      <div class="pi-scroll">
        <table>
          <thead>
            <tr>
              <th>状态</th>
              <th>工单数</th>
              <th>标签总量</th>
              <th>已制码</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in state.queue" :key="r.status">
              <td>{{ labels[r.status] || r.status }}</td>
              <td>{{ r.qty }}</td>
              <td>{{ r.labels }}</td>
              <td>{{ r.done }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
