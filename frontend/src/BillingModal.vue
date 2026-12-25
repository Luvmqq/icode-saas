<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { X } from '@lucide/vue'
defineProps<{ title: string; busy?: boolean; wide?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const box = ref<HTMLDialogElement>()
onMounted(() => box.value?.showModal())
</script>
<template>
  <Teleport to="body">
    <dialog
      ref="box"
      class="billing bill-dialog"
      :class="{ wide }"
      :aria-label="title"
      @cancel.prevent="!busy && emit('close')"
    >
      <div class="bi-split dialog-top">
        <h2>{{ title }}</h2>
        <button class="icon" aria-label="关闭" :disabled="busy" @click="emit('close')"><X /></button>
      </div>
      <div class="dialog-body"><slot /></div>
    </dialog>
  </Teleport>
</template>
