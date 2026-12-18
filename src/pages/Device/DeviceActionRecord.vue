<script setup lang="ts">
import {DeviceRecord} from '../../types/Device'
import {recordingSessions, showDeviceRecording} from '../../lib/deviceRecording'
import {computed, nextTick, onBeforeUnmount, onMounted} from 'vue'
import {testActionSet, testActionUnset} from '../../utils/test'

const props = defineProps<{
    device: DeviceRecord
    labeled?: boolean
}>()
const emit = defineEmits<{used: []}>()
const status = computed(() => recordingSessions.get(props.device.id)?.status?.())
function open() {
    if (showDeviceRecording(props.device)) emit('used')
}
defineExpose({open})

onMounted(() => {
    testActionSet('device.record.show', () => {
        showDeviceRecording(props.device)
    })
    testActionSet('device.record.fill', async (data: any) => {
        const session = showDeviceRecording(props.device)
        await nextTick()
        session?.fill?.(data)
    })
})

onBeforeUnmount(() => {
    testActionUnset('device.record.show')
    testActionUnset('device.record.fill')
})
</script>

<template>
    <a-tooltip :content="$t('device.record')">
        <a-button :aria-label="$t('device.record')" :loading="status === 'converting'" @click="open">
            <template #icon>
                <i-mdi-video class="text-[18px]" :class="status === 'recording' ? 'text-red-500' : 'text-gray-400'" />
            </template>
            <span v-if="labeled" class="truncate">{{ $t('device.layout.capture') }}</span>
        </a-button>
    </a-tooltip>
</template>

<style scoped></style>
