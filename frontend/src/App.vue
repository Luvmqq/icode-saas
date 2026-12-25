<script setup lang="ts">
import { alertText } from './api'
import { CircleCheck as CheckCircle2 } from '@lucide/vue'
</script>
<template>
  <RouterView :key="$route.path" />
  <Transition
    ><div v-if="alertText" class="toast" role="status">
      <CheckCircle2 :size="17" />{{ alertText }}
    </div></Transition
  >
</template>
