<script setup lang="ts">
import type { Row } from './api'
import { Inbox } from '@lucide/vue'
defineProps<{ rows: Row[]; columns: Record<string, string>; empty?: string }>()
defineSlots<{
  cell(props: { item: Row; column: string; value: any }): any
  tools(props: { item: Row }): any
}>()
</script>
<template>
  <div class="records" v-if="rows.length">
    <table>
      <thead>
        <tr>
          <th v-for="(title, key) in columns" :key="key">{{ title }}</th>
          <th v-if="$slots.tools">操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(item, i) in rows" :key="i">
          <td v-for="(title, key) in columns" :key="key" :data-name="title">
            <slot name="cell" :item="item" :column="String(key)" :value="item[key]">{{
              item[key] ?? '—'
            }}</slot>
          </td>
          <td v-if="$slots.tools" class="cell-actions">
            <div><slot name="tools" :item="item" /></div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <div class="no-data" v-else><Inbox />{{ empty || '暂无记录' }}</div>
</template>
<style scoped>
.records {
  overflow-x: auto;
  width: 100%;
  border: 1px solid var(--line);
  border-radius: 15px;
}
table {
  border-collapse: collapse;
  text-align: left;
  width: 100%;
  font-size: 13px;
}
tr {
  border-bottom: 1px solid var(--line);
}
tr:last-child {
  border: 0;
}
tbody tr:hover {
  background: var(--side);
}
th,
td {
  padding: 13px;
  vertical-align: middle;
  white-space: nowrap;
}
th {
  font-weight: 500;
  color: var(--muted);
  font-size: 12px;
  background: var(--side);
}
td:last-child > div {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  justify-content: flex-end;
}
.cell-actions,
th:last-child {
  text-align: right;
}
.no-data {
  display: flex;
  gap: 9px;
  align-items: center;
  justify-content: center;
  border: 1px dashed var(--edge);
  color: var(--muted);
  padding: 38px 18px;
  border-radius: 16px;
}
@media (max-width: 680px) {
  .records {
    border: none;
    overflow: visible;
  }
  table,
  tbody,
  tr,
  td {
    display: block;
  }
  tr,
  tr:last-child {
    padding: 10px 14px;
    border: 1px solid var(--edge);
    border-radius: 14px;
    margin: 0 0 12px;
  }
  thead {
    display: none;
  }
  td {
    padding: 5px 0;
    white-space: normal;
    overflow-wrap: anywhere;
    display: grid;
    grid-template-columns: 84px minmax(0, 1fr);
    gap: 6px;
    align-items: center;
  }
  td[data-name]::before {
    content: attr(data-name);
    font-size: 12px;
    color: var(--muted);
  }
  .cell-actions {
    display: block;
    margin-top: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
  }
}
</style>
