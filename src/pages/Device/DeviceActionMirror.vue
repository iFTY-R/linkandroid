<script setup lang="ts">
import {computed} from 'vue'
import {DeviceRecord} from '../../types/Device'
import {useDeviceStore} from '../../store/modules/device'
import {Dialog} from '../../lib/dialog'
import {mapError} from '../../lib/error'
import {t} from '../../lang'

const props = defineProps<{
    device: DeviceRecord
    labeled?: boolean
}>()
const emit = defineEmits<{used: []}>()

const deviceStore = useDeviceStore()
const starting = computed(() => !!props.device.runtime?.mirrorStarting)
const actionLabel = computed(() =>
    t(deviceStore.isMirroring(props.device) ? 'device.stopMainMirror' : 'device.mirrorToComputer'),
)

const doMirror = async () => {
    if (starting.value) return
    try {
        const device = props.device
        const stopping = deviceStore.isMirroring(device)
        await deviceStore.doMirror(device)
        if (device === props.device && (stopping || deviceStore.isMirroring(device))) emit('used')
    } catch (error) {
        Dialog.tipError(mapError(error))
    }
}
const start = () => {
    // 进程已经结束的残留控制器不算在投屏，会自动清掉并重新拉起
    if (deviceStore.isMirroring(props.device)) {
        Dialog.tipError(t('device.alreadyMirroring'))
        return
    }
    doMirror().then()
}
defineExpose({
    start,
    toggle: doMirror,
})
</script>

<template>
    <a-tooltip :content="actionLabel">
        <a-button
            :aria-label="actionLabel"
            :loading="starting"
            :type="labeled || deviceStore.isMirroring(device) ? 'primary' : undefined"
            @click="doMirror()"
        >
            <template #icon>
                <i-mdi-cast
                    class="text-[18px]"
                    :class="labeled || deviceStore.isMirroring(device) ? '' : 'text-gray-400'"
                />
            </template>
            <span v-if="labeled" class="truncate">{{ actionLabel }}</span>
        </a-button>
    </a-tooltip>
</template>

<style scoped></style>
