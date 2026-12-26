<script setup lang="ts">
import { start } from './menu'
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { api, roles, me, type User } from './api'
import Logo from './Logo.vue'
import { Eye, EyeOff, ArrowRight, ChevronDown } from '@lucide/vue'
const router = useRouter()
const localDemo = import.meta.env.VITE_DEMO_USERS !== 'false'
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
  password.value = localDemo ? 'iCode2026!' : ''
  error.value = ''
}
document.title = '登录 · iCode'
async function login() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await api('/auth/login', 'POST', new URLSearchParams({ username: user.value, password: password.value }))
    me.value = await api<User>('/auth/me')
    await router.replace(start(me.value))
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="login">
    <Logo />
    <form @submit.prevent="login">
      <h1>登录 iCode</h1>
      <p class="sub">使用平台或企业账号进入工作空间</p>
      <label
        >账号<input required autofocus autocomplete="username" v-model.trim="user" placeholder="输入账号"
      /></label>
      <label
        >密码<span class="pass"
          ><input
            required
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
      <details v-if="localDemo" open class="demos">
        <summary>选择演示账号<ChevronDown /></summary>
        <div>
          <button
            type="button"
            v-for="[name, role, company] in demos"
            :key="name"
            @click="fill(name)"
            :class="{ picked: user === name }"
          >
            {{ company }} · {{ roles[role] || role }}
          </button>
        </div>
      </details>
    </form>
    <footer><RouterLink to="/check">查询产品编号</RouterLink></footer>
  </div>
</template>
