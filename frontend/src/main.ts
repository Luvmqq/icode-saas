import { visible, prefix, start } from './menu'
import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import { api, me, type User } from './api'
import App from './App.vue'
import Login from './Login.vue'
import Workspace from './Workspace.vue'
import './style.css'
import './commercial.css'
const router = createRouter({
  history: createWebHistory(),
  scrollBehavior(to, from) {
    if (from.path === '/login' || to.path === '/login') return { top: 0, left: 0 }
    return false
  },
  routes: [
    { path: '/login', component: Login },
    { path: '/:side(platform|app)/:page', component: Workspace },
    { path: '/:mode(s|i)/:token', component: () => import('./Scan.vue'), meta: { public: true } },
    { path: '/activate', component: () => import('./Activation.vue'), meta: { public: true } },
    { path: '/check', component: () => import('./Scan.vue'), meta: { public: true } },
    { path: '/:any(.*)*', redirect: '/login' },
  ],
})
router.beforeEach(async (to) => {
  if (to.meta.public) return true
  if (!me.value || to.path !== '/login') {
    try {
      me.value = await api<User>('/auth/me')
    } catch {
      me.value = undefined
      if (to.path !== '/login') return '/login'
      return
    }
  }
  const user = me.value
  if (to.path.startsWith(prefix(user)) && visible().some((e) => e.key === to.params.page)) return true
  return start(user)
})
document.documentElement.classList.toggle('dark', localStorage.getItem('theme') === 'dark')
createApp(App).use(router).mount('#app')
