import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import { api, me, type User } from './api'
import App from './App.vue'
import Login from './Login.vue'
import Workspace from './Workspace.vue'
import './style.css'
const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', component: Login },
    { path: '/platform/:page(tenants|plans)', component: Workspace },
    { path: '/app/:page(products|members|subscription)', component: Workspace },
    { path: '/:any(.*)*', redirect: '/login' },
  ],
})
router.beforeEach(async (to) => {
  if (!me.value) {
    try {
      me.value = await api<User>('/auth/me')
    } catch {
      if (to.path !== '/login') return '/login'
      return
    }
  }
  if (me.value.role === 'PLATFORM') return to.path.startsWith('/platform/') ? true : '/platform/tenants'
  if (to.path === '/app/products' || (me.value.role === 'ADMIN' && to.path.startsWith('/app/'))) return true
  return '/app/products'
})
document.documentElement.classList.toggle('dark', localStorage.getItem('theme') === 'dark')
createApp(App).use(router).mount('#app')
