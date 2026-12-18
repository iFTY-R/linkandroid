<script setup lang="ts">
import {ref} from 'vue'
import {keysFromEvent} from '../../../../electron/lib/shortcutKeys'
import {keyLabel} from '../../../lib/shortcutLabels'

defineProps<{modelValue: string}>()
const emit = defineEmits<{ 'update:modelValue': [key: string] }>()
const recording = ref(false)
const field = ref<{focus: () => void}>()
defineExpose({focus: () => field.value?.focus()})

function onKeydown(event: KeyboardEvent) {
    if (event.repeat || event.isComposing) return
    const keys = keysFromEvent(event)
    if (!keys) return
    if (keys !== 'Escape') emit('update:modelValue', keys)
    const input = event.target as HTMLInputElement
    input.blur()
}

// 鼠标录入区与键盘框分开，点击输入框取得焦点时不会误绑定左键。
function onMouse(event: MouseEvent) {
    if (event.button === 0) emit('update:modelValue', 'MouseLeft')
    if (event.button === 2) emit('update:modelValue', 'MouseRight')
}
</script>

<template>
    <div class="flex min-w-0 flex-1 items-center gap-2">
        <a-input
            ref="field"
            readonly
            :model-value="recording ? '' : keyLabel(modelValue)"
            :placeholder="recording ? $t('setting.shortcut.recordingPlaceholder') : $t('setting.shortcut.keyPlaceholder')"
            @focus="recording = true"
            @blur="recording = false"
            @keydown.prevent.stop="onKeydown"
        />
        <a-button @mousedown.stop="onMouse" @contextmenu.prevent.stop>
            {{ $t('setting.shortcut.mouseRecord') }}
        </a-button>
    </div>
</template>
