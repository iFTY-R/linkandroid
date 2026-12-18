<script setup lang="ts">
import {DeviceRecord, EnumDeviceStatus} from '../../types/Device'
import {Dialog} from '../../lib/dialog'
import {t} from '../../lang'

const props = defineProps<{
    device: DeviceRecord
}>()
const emit = defineEmits<{connect: []}>()
const doConnect = () => {
    if (props.device.status !== EnumDeviceStatus.DISCONNECTED) {
        Dialog.tipError(t('device.statusAbnormal'))
        return
    }
    // 由设备页持有连接过程，菜单收起或卡片重排后仍可针对原地址重试。
    emit('connect')
}
</script>

<template>
    <a-doption @click="doConnect">
        <template #icon>
            <i-lucide-plug />
        </template>
        {{ $t('device.connect') }}
    </a-doption>
</template>

<style scoped></style>
