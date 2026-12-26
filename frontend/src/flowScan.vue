<script setup lang="ts">
import { ref, onBeforeUnmount } from 'vue'
import { Camera, X } from '@lucide/vue'
import { notify } from './api'
const props = defineProps<{
  modelValue: string
  multiple?: boolean
  placeholder?: string
  preserveLink?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const video = ref<HTMLVideoElement>()
const dialog = ref<HTMLDialogElement>()
let stop: (() => void) | undefined
function close() {
  stop?.()
  stop = undefined
  dialog.value?.close()
}
onBeforeUnmount(close)
function update(event: Event) {
  emit('update:modelValue', (event.target as HTMLInputElement).value)
}
async function scan() {
  if (!navigator.mediaDevices?.getUserMedia) {
    notify('请在 HTTPS 中使用摄像头，或直接输入标签码')
    return
  }
  dialog.value!.showModal()
  try {
    const { BrowserQRCodeReader } = await import('@zxing/browser')
    const reader = new BrowserQRCodeReader()
    const controls = await reader.decodeFromVideoDevice(undefined, video.value!, (result) => {
      if (!result || !dialog.value?.open) return
      const scanned = result.getText().trim().split(/[?#]/)[0].replace(/\/+$/, '')
      const code = props.preserveLink ? scanned : scanned.split('/').at(-1) || ''
      emit(
        'update:modelValue',
        props.multiple ? [props.modelValue.trim(), code].filter(Boolean).join('\n') : code,
      )
      close()
    })
    if (!dialog.value?.open) controls.stop()
    else stop = () => controls.stop()
  } catch {
    close()
    notify('无法启用摄像头，请检查浏览器授权或使用扫码枪输入')
  }
}
</script>
<template>
  <div class="scanField">
    <textarea
      v-if="multiple"
      :value="modelValue"
      rows="3"
      :placeholder="placeholder || '扫码或粘贴标签码，每行一个'"
      @input="update"
    ></textarea>
    <input v-else :value="modelValue" :placeholder="placeholder || '输入标签码或扫码链接'" @input="update" />
    <button type="button" title="相机扫码" aria-label="相机扫码" @click="scan"><Camera /></button>
    <Teleport to="body"
      ><dialog ref="dialog" @cancel="close">
        <div class="scanner">
          <div>
            <strong>将二维码置于取景框内</strong
            ><button type="button" @click="close" aria-label="关闭扫码"><X /></button>
          </div>
          <video ref="video" playsinline muted></video>
        </div></dialog
    ></Teleport>
  </div>
</template>
<style scoped>
.scanField {
  display: flex;
  position: relative;
  width: 100%;
  align-items: flex-start;
  gap: 6px;
}
.scanField input,
.scanField textarea {
  width: 100%;
  font: inherit;
  color: inherit;
  background: var(--paper);
  padding: 10px 42px 10px 12px;
  border: 1px solid var(--edge);
  border-radius: 10px;
  resize: vertical;
}
.scanField > button {
  position: absolute;
  right: 3px;
  top: 4px;
  padding: 9px;
}
.scanner {
  margin: auto;
  height: auto;
  max-height: 94dvh;
  padding: 16px;
  border-radius: 18px;
}
.scanner > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.scanner video {
  display: block;
  width: 100%;
  border-radius: 15px;
  background: black;
}
</style>
