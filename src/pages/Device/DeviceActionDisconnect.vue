<script setup lang="ts">
import {DeviceRecord, EnumDeviceStatus} from '../../types/Device'
import {Dialog} from '../../lib/dialog'
import {t} from '../../lang'
import {parseIPPort} from '../../lib/linkandroid'
import {useDeviceStore} from '../../store/modules/device'

const props = defineProps<{
    device: DeviceRecord
}>()
const doDisconnect = async () => {
    if (props.device.status !== EnumDeviceStatus.CONNECTED) {
        Dialog.tipError(t('device.notConnected'))
        return
    }
    const loadingTip = Dialog.loadingOn(t('device.disconnecting'))
    try {
        const {ip, port} = parseIPPort(props.device.id)
        if (props.device.tailscaleNodeId) await useDeviceStore().edit(props.device, {tailscaleNodeId: undefined})
        await window.$mapi.adb.disconnect(ip, port)
        Dialog.tipSuccess(t('device.disconnectSuccess'))
    } catch (e) {
        Dialog.tipError(t('device.disconnectFailed'))
    } finally {
        loadingTip.close()
    }
}
</script>

<template>
    <a-doption @click="doDisconnect">
        <template #icon>
            <i-lucide-unplug />
        </template>
        {{ $t('device.disconnect') }}
    </a-doption>
</template>

<style scoped></style>
