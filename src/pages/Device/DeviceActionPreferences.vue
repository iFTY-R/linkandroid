<script setup lang="ts">
import {ref} from 'vue'
import {actionLabels, defaultActions, type QuickAction} from './deviceActions'

const props = defineProps<{actions: QuickAction[]}>()
const emit = defineEmits<{save: [actions: QuickAction[]]}>()
const visible = ref(false)
const order = ref<QuickAction[]>([])
const enabled = ref<QuickAction[]>([])

function open() {
    enabled.value = [...props.actions]
    order.value = [...props.actions, ...defaultActions.filter((key) => !props.actions.includes(key))]
    visible.value = true
}

function move(index: number, direction: number) {
    const [key] = order.value.splice(index, 1)
    order.value.splice(index + direction, 0, key)
}

function restoreDefaults() {
    enabled.value = [...defaultActions]
    order.value = [...defaultActions]
}

function save() {
    emit(
        'save',
        order.value.filter((key) => enabled.value.includes(key)),
    )
    visible.value = false
}
</script>

<template>
    <a-button :title="$t('device.layout.tools')" :aria-label="$t('device.layout.tools')" @click="open">
        <template #icon><i-lucide-sliders-horizontal /></template>
    </a-button>
    <a-modal v-model:visible="visible" :width="400" :title="$t('device.layout.tools')" :footer="false">
        <div class="mb-3 text-xs text-[var(--color-text-2)]">{{ $t('device.layout.hidden') }}</div>
        <div v-for="(key, i) in order" :key="key" class="flex items-center gap-2 py-1">
            <label class="flex flex-1 cursor-pointer items-center gap-2">
                <input
                    v-model="enabled"
                    type="checkbox"
                    :value="key"
                    :disabled="enabled.length === 1 && enabled.includes(key)"
                    class="h-4 w-4 accent-[var(--color-primary)]"
                />
                {{ $t(actionLabels[key]) }}
            </label>
            <a-button
                size="small"
                :aria-label="$t('device.layout.up') + ' ' + $t(actionLabels[key])"
                :disabled="!i"
                @click="move(i, -1)"
            >
                <template #icon><i-lucide-arrow-up /></template>
            </a-button>
            <a-button
                size="small"
                :aria-label="$t('device.layout.down') + ' ' + $t(actionLabels[key])"
                :disabled="i === order.length - 1"
                @click="move(i, 1)"
            >
                <template #icon><i-lucide-arrow-down /></template>
            </a-button>
        </div>
        <div class="mt-5 flex items-center gap-2">
            <a-button type="text" @click="restoreDefaults">{{ $t('common.restoreDefault') }}</a-button>
            <span class="flex-1"></span>
            <a-button @click="visible = false">{{ $t('common.cancel') }}</a-button>
            <a-button type="primary" @click="save">{{ $t('common.save') }}</a-button>
        </div>
    </a-modal>
</template>
