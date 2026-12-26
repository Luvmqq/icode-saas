<script setup lang="ts">
import { start } from './menu'
import { ref, computed, onMounted, nextTick } from 'vue'
import DemoPicker from './DemoPicker.vue'
import { useRoute, useRouter } from 'vue-router'
import { api, roles, me, type User } from './api'
import Logo from './Logo.vue'
import { Eye, EyeOff, ArrowRight, ChevronDown } from '@lucide/vue'
const router = useRouter()
const route = useRoute()
const demoMode = import.meta.env.VITE_DEMO_USERS
const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
const localDemo = loopback && demoMode !== 'false' && demoMode !== 'select'
const accounts = ref<string[]>([])
const loading = ref(demoMode !== 'false')
const manual = ref(false)
const pending = ref('')
const picker = computed(() => accounts.value.length > 0 && !manual.value)
const secretInput = ref<HTMLInputElement>()
const user = ref(''),
  password = ref(''),
  show = ref(false),
  busy = ref(false),
  error = ref('')
const demos = [
  ['platform', 'PLATFORM', 'PI'],
  ['admin', 'ADMIN', '松屿'],
  ['editor', 'EDITOR', '松屿'],
  ['viewer', 'VIEWER', '松屿'],
  ['admin_b', 'ADMIN', '云川'],
  ['owner', '平台所有者', 'PI'],
  ['support', '支持专员', 'PI'],
  ['printer', '印刷专员', '松屿'],
  ['sales', '销售专员', 'PI'],
  ['finance', '财务专员', 'PI'],
  ['keeper', '仓管甲', '远川'],
  ['keeper_b', '仓管乙', '远川'],
  ['dealer', '经销商', '远川'],
  ['shop1', '门店', '湖滨一店'],
  ['shop2', '门店', '云栖二店'],
]
function fill(name: string) {
  user.value = name
  password.value = localDemo ? import.meta.env.VITE_LOCAL_DEMO_DEFAULT : ''
  show.value = false
  if (!password.value) secretInput.value?.focus()
  error.value = ''
}
onMounted(async () => {
  if (!loading.value) return
  try {
    accounts.value = await api<string[]>('/auth/demo')
  } catch {
    error.value = '未能加载演示角色，请刷新页面重试'
  } finally {
    loading.value = false
  }
  const selected = route.query.demo
  if (typeof selected === 'string' && demos.some(([n]) => n === selected)) {
    if (accounts.value.includes(selected)) {
      await nextTick()
      document.querySelector<HTMLButtonElement>('[data-demo="' + selected + '"]')?.focus()
    } else if (localDemo) fill(selected)
  }
})
function switchMode() {
  manual.value = !manual.value
  user.value = password.value = error.value = ''
  show.value = false
}
document.title = '登录 · iCode'
async function login(demo = '') {
  if (busy.value) return
  pending.value = demo
  busy.value = true
  error.value = ''
  try {
    if (demo) await api('/auth/demo', 'POST', { username: demo })
    else
      await api(
        '/auth/login',
        'POST',
        new URLSearchParams({ username: user.value, password: password.value }),
      )
    me.value = await api<User>('/auth/me')
    await router.replace(start(me.value))
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
    pending.value = ''
  }
}
</script>
<template>
  <div class="login">
    <Logo />
    <p v-if="loading" class="sub" role="status">正在加载…</p>
    <div v-else-if="picker" class="demo-entry">
      <h1>选择演示角色</h1>
      <p class="sub">点击角色直接进入工作空间</p>
      <DemoPicker :accounts="accounts" :busy="busy" :pending="pending" @pick="login" />
      <p class="error" role="alert" v-if="error">{{ error }}</p>
      <p class="demo-notice">演示数据由访客共享，请勿填写真实个人信息。</p>
    </div>
    <form v-else @submit.prevent="login()">
      <h1>登录 iCode</h1>
      <p class="sub">使用平台或企业账号进入工作空间</p>
      <label
        >账号<input required autofocus autocomplete="username" v-model.trim="user" placeholder="输入账号"
      /></label>
      <label
        >密码<span class="pass"
          ><input
            required
            ref="secretInput"
            v-model="password"
            autocomplete="current-password"
            :type="show ? 'text' : 'password'"
            placeholder="输入密码"
          />
          <button
            type="button"
            class="icon"
            @click="show = !show"
            :aria-label="show ? '隐藏密码' : '显示密码'"
          >
            <component :is="show ? EyeOff : Eye" />
          </button> </span
      ></label>
      <p class="error" role="alert" v-if="error">{{ error }}</p>
      <button class="primary submit" :disabled="busy">{{ busy ? '登录中…' : '继续' }}<ArrowRight /></button>
      <details v-if="localDemo && !accounts.length" open class="demos">
        <summary>选择演示账号<ChevronDown /></summary>
        <div>
          <button
            type="button"
            v-for="[name, role, company] in demos"
            :key="name"
            @click="fill(name)"
            :aria-pressed="user === name"
            :class="{ picked: user === name }"
          >
            {{ company }} · {{ roles[role] || role }}
          </button>
        </div>
      </details>
    </form>
    <footer>
      <button v-if="accounts.length" type="button" :disabled="busy" @click="switchMode">
        {{ picker ? '使用账号密码登录' : '返回演示角色' }}
      </button>
      <RouterLink to="/check">查询产品编号</RouterLink>
    </footer>
  </div>
</template>
<style scoped>
.demo-entry {
  width: min(100%, 920px);
  margin: 0 auto;
}
.demo-notice {
  text-align: center;
  margin: 20px 0 0;
  font-size: 13px;
  color: var(--muted);
}
footer {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 22px;
  font-size: 14px;
}
footer button {
  font-size: inherit;
  color: inherit;
  padding: 8px 0;
}
footer button:hover {
  color: var(--ink);
  text-decoration: underline;
}
@media (max-width: 719px) {
  .login:has(.demo-entry) {
    gap: 16px;
    padding: 16px;
  }
  .demo-entry .sub {
    margin: 4px 0 18px;
  }
  .demo-notice {
    margin-top: 14px;
    font-size: 12px;
  }
}
.demos .picked {
  box-shadow: inset 0 0 0 1px currentColor;
}
</style>
