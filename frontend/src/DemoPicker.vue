<script setup lang="ts">
import { computed } from 'vue'
import { ChevronRight, Factory, Layers, LoaderCircle, Store } from '@lucide/vue'

const props = defineProps<{ accounts: string[]; busy: boolean; pending: string }>()
const emit = defineEmits<{ pick: [username: string] }>()

const groups = [
  {
    title: '平台管理',
    icon: Layers,
    roles: [
      ['owner', '平台所有者'],
      ['platform', '平台运营员'],
      ['sales', '销售专员'],
      ['finance', '财务专员'],
      ['support', '支持专员'],
    ],
  },
  {
    title: '生产厂家',
    icon: Factory,
    roles: [
      ['admin', '松屿 · 管理员'],
      ['editor', '松屿 · 业务员工'],
      ['viewer', '松屿 · 只读员工'],
      ['printer', '松屿 · 印刷专员'],
      ['admin_b', '云川 · 管理员'],
    ],
  },
  {
    title: '经销商与门店',
    icon: Store,
    roles: [
      ['dealer', '远川 · 经销商'],
      ['keeper', '远川 · 仓管甲'],
      ['keeper_b', '远川 · 仓管乙'],
      ['shop1', '门店 · 湖滨一店'],
      ['shop2', '门店 · 云栖二店'],
    ],
  },
] as const

const available = computed(() => {
  const allowed = new Set(props.accounts)
  return groups
    .map((group) => ({ ...group, roles: group.roles.filter(([name]) => allowed.has(name)) }))
    .filter((group) => group.roles.length)
})
</script>

<template>
  <div v-if="available.length" class="demo-picker" :aria-busy="busy">
    <section v-for="group in available" :key="group.title" :aria-label="group.title">
      <h2><component :is="group.icon" aria-hidden="true" />{{ group.title }}</h2>
      <div class="choices">
        <button
          v-for="[name, label] in group.roles"
          :key="name"
          type="button"
          :data-demo="name"
          :disabled="busy"
          :aria-busy="busy && pending === name"
          @click="emit('pick', name)"
        >
          <span
            >{{ label }}<small>{{ busy && pending === name ? '正在进入…' : name }}</small></span
          >
          <LoaderCircle v-if="busy && pending === name" class="spinner" aria-hidden="true" />
          <ChevronRight v-else aria-hidden="true" />
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.demo-picker {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 205px), 1fr));
  gap: 16px;
  width: 100%;
  text-align: left;
}
section {
  margin: 0;
  width: 100%;
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: var(--paper);
}
h2 {
  display: flex;
  align-items: center;
  gap: 9px;
  margin: 0 10px 5px;
  padding: 10px 2px 14px;
  border-bottom: 1px solid var(--line);
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}
.choices {
  display: grid;
  gap: 2px;
}
button {
  justify-content: space-between;
  padding: 10px 12px;
  min-height: 56px;
  gap: 4px;
  text-align: left;
  font-weight: 500;
  color: var(--ink);
}
small {
  display: block;
  margin-top: 1px;
  font-size: 12px;
  line-height: 1.4;
  font-weight: 400;
  color: var(--muted);
}
button svg {
  width: 16px;
  height: 16px;
  color: var(--muted);
  transition: transform 150ms ease;
}
button:enabled:is(:hover, :focus-visible),
button[aria-busy='true'] {
  background: var(--hover);
  opacity: 1;
}
button:enabled:is(:hover, :focus-visible) svg {
  color: var(--ink);
  transform: translateX(2px);
}
.spinner {
  animation: spin 900ms linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(1turn);
  }
}
@media (max-width: 719px) {
  .demo-picker {
    grid-template-columns: 1fr;
    gap: 16px;
  }
  section {
    padding: 0;
    border: 0;
  }
  h2 {
    margin: 0 0 7px;
    padding: 0 3px;
    border: 0;
    font-size: 14px;
  }
  .choices {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
  button {
    min-height: 48px;
    padding: 6px 9px;
    background: var(--side);
    font-size: 13px;
  }
  button:first-child:nth-last-child(odd) {
    grid-column: 1 / -1;
  }
}
@media (prefers-reduced-motion: reduce) {
  button svg {
    animation: none;
    transition: none;
    transform: none !important;
  }
}
</style>
