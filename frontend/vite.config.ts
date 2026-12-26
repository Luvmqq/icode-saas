import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
export default defineConfig({
  plugins: [vue()],
  define: {
    'import.meta.env.VITE_LOCAL_DEMO_DEFAULT': JSON.stringify(
      process.env.VITE_DEMO_USERS === 'true' || process.env.VITE_DEMO_USERS === undefined ? 'iCode2026!' : '',
    ),
  },
  server: { proxy: { '/api': process.env.DEV_API_ORIGIN || 'http://127.0.0.1:18080' } },
})
