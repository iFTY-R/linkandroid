<script setup lang="ts">
import {computed} from 'vue'
import {t} from '../../lang'
import {switchingDevices, wirelessFailure} from './discovery/wirelessFailure'
import {Dialog} from '../../lib/dialog'
import {mapError} from '../../lib/error'
import {parseIPPort} from '../../lib/linkandroid'
import {sleep} from '../../lib/util'
import {useDeviceStore} from '../../store/modules/device'
import {DeviceRecord, EnumDeviceStatus} from '../../types/Device'

const props = defineProps<{
    device: DeviceRecord
}>()
const switching = computed(() => switchingDevices.has(props.device.id))
const doWifiOff = async () => {
    if (switching.value) return
    const device = props.device
    const {id, tailscaleNodeId} = device
    const connection = device.runtime?.connection
    const store = useDeviceStore()
    const sameDevice = () => props.device === device && device.id === id && store.records.includes(device)
    if (device.status !== EnumDeviceStatus.CONNECTED) {
        Dialog.tipError(wirelessFailure(id, 'wifi'))
        return
    }
    switchingDevices.add(id)
    let switched = false
    const loadingTip = Dialog.loadingOn(t('device.closingNetworkPort'))
    try {
        // 暂停自动重连，避免切回 USB 的间隙又连上原端口。
        if (tailscaleNodeId) await store.edit(device, {tailscaleNodeId: undefined})
        if (!sameDevice() || device.runtime?.connection !== connection) throw new Error(t('device.addressChanged'))
        await window.$mapi.adb.usb(id)
        switched = true
        if (sameDevice() && device.runtime?.connection === connection && device.status === EnumDeviceStatus.CONNECTED) {
            const {ip, port} = parseIPPort(id)
            await window.$mapi.adb.disconnect(ip, port)
        }
        await sleep(1000)
        Dialog.tipSuccess(t('device.closeNetworkPortSuccess'))
    } catch (error) {
        // 仅在切换指令失败且用户没有另选重连节点时恢复原设置。
        if (!switched && tailscaleNodeId && sameDevice() && !device.tailscaleNodeId) {
            await store.edit(device, {tailscaleNodeId}).catch(() => Dialog.tipError(t('device.tailSaveError')))
        }
        Dialog.tipError(mapError(error) + ' · ' + wirelessFailure(id, 'wifi'))
    } finally {
        switchingDevices.delete(id)
        loadingTip.close()
    }
}
</script>

<template>
    <a-doption :disabled="switching" @click="doWifiOff">
        <template #icon>
            <i-lucide-wifi-off />
        </template>
        {{ $t('device.closeNetworkPort') }}
    </a-doption>
</template>

<style scoped></style>
