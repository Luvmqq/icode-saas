<script setup lang="ts">
import { computed } from 'vue'
import { labels, type Subscription } from './api'
import { ChevronDown } from '@lucide/vue'
const props = defineProps<{ sub: Subscription }>()
const rows = computed(() =>
  ['QR_CODE', 'EMPLOYEE_SEAT', 'ADMIN_SEAT'].map((r) => props.sub.quotas.find((q) => q.resource === r)!),
)
</script>
<template>
  <div class="quota">
    <div class="line head">
      <b>{{ sub.planName }}</b
      ><span class="muted">当前订阅</span>
    </div>
    <div class="qrow" v-for="q in rows" :key="q.resource">
      <div class="line">
        <div class="row">
          {{ labels[q.resource] }}
          <span v-if="q.over" class="tag warn">超出 {{ q.over }}</span>
          <span v-else class="muted">{{ q.remaining ? '剩余 ' + q.remaining : '已满' }}</span>
        </div>
        <span
          ><b>{{ q.used }}</b> / {{ q.cap }} {{ q.resource === 'QR_CODE' ? '个' : '席' }}</span
        >
      </div>
      <div class="track">
        <i
          :class="{ over: q.over }"
          :style="{ width: (q.cap ? Math.min(100, (q.used / q.cap) * 100) : q.used ? 100 : 0) + '%' }"
        ></i>
      </div>
      <details v-if="q.over" open class="hint">
        <summary>如何恢复新增{{ labels[q.resource] }}？ <ChevronDown /></summary>
        <p>
          现有{{ labels[q.resource] }}仍然有效。可联系平台将额度提高到 {{ q.used + 1 }} 或以上<span
            v-if="q.cap > 0"
            >，或{{ q.resource === 'QR_CODE' ? '作废' : '停用' }} {{ q.over + 1 }} 个不再使用的{{
              labels[q.resource]
            }}</span
          >，即可新增 1 {{ q.resource === 'QR_CODE' ? '个' : '席' }}。
        </p>
      </details>
    </div>
  </div>
</template>
