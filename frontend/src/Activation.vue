<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { Copy, ArrowRight, X } from '@lucide/vue'
import { api, type Row } from './api'
import Logo from './Logo.vue'

const props = defineProps<{ invite?: Row }>()
const emit = defineEmits<{ close: [] }>()
const panel = ref<HTMLDialogElement>()
const address = ref<HTMLInputElement>()
const link = computed(() => location.origin + '/activate#' + props.invite?.token)
const copied = ref('')
const pass = ref(''),
  repeat = ref(''),
  error = ref(''),
  sending = ref(false)
const complete = ref<Row>()
const token = ref('')
// A replacement link can open in the same tab without Vue remounting the activation form.
function receiveLink() {
  if (props.invite || location.pathname !== '/activate' || !location.hash) return
  token.value = location.hash.slice(1)
  history.replaceState({ ...history.state, current: location.pathname }, '', location.pathname)
  complete.value = undefined
  pass.value = repeat.value = error.value = ''
}
const valid = computed(() => /^[a-zA-Z0-9_-]{43}$/.test(token.value))
receiveLink()
onMounted(() => {
  if (props.invite) panel.value?.showModal()
  else window.addEventListener('hashchange', receiveLink)
})
onUnmounted(() => window.removeEventListener('hashchange', receiveLink))

async function copy() {
  try {
    await navigator.clipboard.writeText(link.value)
    copied.value = '激活链接已复制'
  } catch {
    address.value?.select()
    copied.value = '请复制选中的完整链接'
  }
}
async function activate() {
  if (sending.value) return
  if (pass.value !== repeat.value) {
    error.value = '两次输入的密码不一致'
    return
  }
  if (new TextEncoder().encode(pass.value).length > 72) {
    error.value = '密码过长，请减少中文或特殊字符'
    return
  }
  const submitted = token.value
  sending.value = true
  error.value = ''
  try {
    const result = await api('/v2/public/activate', 'POST', { token: submitted, password: pass.value })
    if (token.value !== submitted) return
    complete.value = result
    token.value = pass.value = repeat.value = ''
  } catch (e) {
    if (token.value === submitted) error.value = (e as Error).message
  } finally {
    sending.value = false
  }
}
</script>
<template>
  <Teleport v-if="invite" to="body">
    <dialog ref="panel" aria-label="管理员激活链接" @cancel.prevent="emit('close')">
      <form @submit.prevent="emit('close')">
        <div class="sheet-head line">
          <h2>管理员激活链接</h2>
          <button class="icon" type="button" aria-label="关闭" @click="emit('close')"><X /></button>
        </div>
        <div class="body">
          <h3>{{ invite.username }}</h3>
          <p>请核对接收人身份，私下将链接交给这家企业的首位管理员。对方设置密码后即可使用上述账号登录。</p>
          <p class="muted">
            有效至 {{ new Date(invite.expiresAt).toLocaleString('zh-CN', { hour12: false }) }}，仅可使用一次。
          </p>
          <label>一次性链接<input ref="address" readonly :value="link" @focus="address?.select()" /></label>
          <p class="muted">关闭后无法再次查看原链接。重新生成会立即使旧链接失效。</p>
          <p v-if="copied" role="status" class="activation-ok">{{ copied }}</p>
        </div>
        <div class="sheet-foot">
          <button type="submit" class="outline">完成</button>
          <button type="button" class="primary" @click="copy"><Copy />复制激活链接</button>
        </div>
      </form>
    </dialog>
  </Teleport>
  <div v-else class="login activation-login">
    <Logo />
    <form @submit.prevent="activate">
      <template v-if="complete">
        <h1>管理员账号已激活</h1>
        <p class="sub">{{ complete.tenant }} · 登录账号 {{ complete.username }}</p>
        <a class="primary" href="/login">前往登录<ArrowRight /></a>
      </template>
      <template v-else-if="!valid">
        <h1>激活链接不完整</h1>
        <p class="sub">请从原消息重新打开完整链接，或联系平台重新生成。</p>
        <a class="outline" href="/login">返回登录</a>
      </template>
      <template v-else>
        <h1>设置管理员密码</h1>
        <p class="sub">激活后使用企业管理员账号和新密码登录。</p>
        <label
          >新密码<input
            v-model="pass"
            type="password"
            autocomplete="new-password"
            placeholder="10 至 60 个字符"
            minlength="10"
            maxlength="60"
            required
        /></label>
        <label
          >确认密码<input
            v-model="repeat"
            type="password"
            autocomplete="new-password"
            placeholder="再次输入新密码"
            minlength="10"
            maxlength="60"
            required
        /></label>
        <p v-if="error" role="alert" class="activation-error">{{ error }}</p>
        <button class="primary submit" :disabled="sending">
          {{ sending ? '正在激活…' : '激活账号' }}<ArrowRight />
        </button>
      </template>
    </form>
    <div />
  </div>
</template>
<style scoped>
.activation-login label + label,
.activation-error {
  margin-top: 16px;
}
.activation-login a {
  justify-content: center;
}
.activation-error {
  color: var(--red);
}
.activation-ok {
  color: var(--good);
}
.sheet-head {
  justify-content: space-between;
}
</style>
