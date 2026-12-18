<script setup lang="ts">
import {computed} from 'vue'
import {t} from '../../lang'
import {switchingDevices, wirelessFailure} from './discovery/wirelessFailure'
import {Dialog} from '../../lib/dialog'
import {mapError} from '../../lib/error'
import {DeviceRecord, EnumDeviceStatus, EnumDeviceType} from '../../types/Device'

const props = defineProps<{
    device: DeviceRecord
}>()
const emit = defineEmits<{connect: [device: DeviceRecord]}>()
const switching = computed(() => switchingDevices.has(props.device.id))
const doWifiOn = async () => {
    if (switching.value) return
    if (props.device.status !== EnumDeviceStatus.CONNECTED) {
        Dialog.tipError(t('device.wifi.noUsb'))
        return
    }
    const original = props.device
    const id = original.id
    const connection = original.runtime?.connection
    switchingDevices.add(id)
    const loadingTip = Dialog.loadingOn(t('device.addingAsNetworkDevice'))
    try {
        const host = await window.$mapi.adb.getDeviceIP(id)
        if (!host) {
            Dialog.tipError(t('device.noNetworkAddress') + ' · ' + wirelessFailure(id, 'usb'))
            return
        }
        if (props.device !== original || original.id !== id || original.runtime?.connection !== connection ||
            original.status !== EnumDeviceStatus.CONNECTED) {
            Dialog.tipError(wirelessFailure(id, 'usb'))
            return
        }
        const port = await window.$mapi.adb.tcpip(id, 5555)
        // 切换调试方式可能令 USB 暂时下线，后续只检查刚取得的无线地址。
        if (props.device !== original || original.id !== id) return
        const target = `${host}:${port}`
        emit('connect', {
            id: target,
            name: props.device.name,
            type: EnumDeviceType.WIFI,
            raw: {id: target, model: props.device.raw?.model},
        })
    } catch (error) {
        Dialog.tipError(mapError(error) + ' · ' + wirelessFailure(id, 'usb'))
    } finally {
        switchingDevices.delete(id)
        loadingTip.close()
    }
}
</script>

<template>
    <a-doption :disabled="switching" :title="$t('device.wifi.usb')" @click="doWifiOn">
        <template #icon>
            <i-lucide-wifi />
        </template>
        {{ $t('device.addAsNetworkDevice') }}
    </a-doption>
</template>

<style scoped></style>
