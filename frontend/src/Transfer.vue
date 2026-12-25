<script setup lang="ts">
import { ref, computed } from 'vue'
import { X, ArrowRightLeft } from '@lucide/vue'
import { api, me, type Row } from './api'

const panel = ref<HTMLDialogElement>()
const options = ref<Row[]>([]),
  member = ref<number>(),
  password = ref(''),
  confirmed = ref(false)
const busy = ref(false),
  loading = ref(false),
  error = ref('')
const chosen = computed(() => options.value.find((u) => u.id === member.value))
async function open() {
  member.value = undefined
  password.value = error.value = ''
  options.value = []
  confirmed.value = false
  loading.value = true
  panel.value?.showModal()
  try {
    const users = await api<Row[]>('/members')
    options.value = users.filter((u) => u.active && ['VIEWER', 'EDITOR'].includes(u.role))
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
  }
}
function close() {
  if (busy.value) return
  password.value = ''
  panel.value?.close()
}
async function transfer() {
  if (busy.value || !chosen.value || !confirmed.value) return
  busy.value = true
  error.value = ''
  try {
    await api('/v2/activation/transfer', 'POST', {
      member: member.value,
      password: password.value,
      confirmed: confirmed.value,
    })
    window.location.replace('/app/home')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
    password.value = ''
  }
}
</script>
<template>
  <button class="outline" @click="open" :disabled="loading"><ArrowRightLeft />交接管理员</button>
  <Teleport to="body">
    <dialog ref="panel" aria-label="交接管理员" @cancel.prevent="close">
      <form @submit.prevent="transfer">
        <div class="sheet-head line">
          <h2>交接管理员</h2>
          <button class="icon" type="button" :disabled="busy" aria-label="关闭" @click="close"><X /></button>
        </div>
        <div class="body">
          <p class="muted">{{ me?.tenant }} · 当前管理员 {{ me?.username }}</p>
          <p v-if="loading">正在读取员工名单…</p>
          <p v-else-if="!options.length && !error">暂无可接任的员工。请先添加或启用一名普通员工。</p>
          <template v-else-if="options.length">
            <label
              >接任员工
              <select v-model="member" required :disabled="busy" @change="confirmed = false">
                <option :value="undefined" disabled>选择已启用员工</option>
                <option v-for="u in options" :key="u.id" :value="u.id">
                  {{ u.name }} · {{ u.username }}
                </option>
              </select>
            </label>
            <p class="tip">
              交接后，对方获得本企业管理员权限，您的账号转为只读员工。双方原角色授权将移除，管理员和员工席位总数保持不变。
            </p>
            <label
              >当前管理员密码<input
                v-model="password"
                type="password"
                autocomplete="current-password"
                required
                maxlength="60"
                :disabled="busy"
            /></label>
            <label class="checkbox confirm"
              ><input
                type="checkbox"
                v-model="confirmed"
                :disabled="busy || !chosen"
                required
              />我确认将管理权限交给 {{ chosen?.username || '所选员工' }}，并退出管理员身份。</label
            >
          </template>
          <p class="failure" v-if="error" role="alert">{{ error }}</p>
        </div>
        <div class="sheet-foot">
          <button type="button" class="outline" @click="close" :disabled="busy">取消</button>
          <button class="primary" :disabled="busy || !chosen || !confirmed || !password">
            {{ busy ? '交接中…' : '确认交接' }}
          </button>
        </div>
      </form>
    </dialog>
  </Teleport>
</template>
<style scoped>
.sheet-head {
  justify-content: space-between;
}
.tip {
  padding: 12px;
  border-radius: 12px;
  color: var(--warn);
  background: var(--tint);
}
.confirm {
  margin-top: 18px;
}
.confirm input {
  flex: none;
}
.failure {
  color: var(--red);
}
</style>
