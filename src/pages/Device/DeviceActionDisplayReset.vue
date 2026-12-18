<script setup lang="ts">
import {t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {mapError} from '../../lib/error'
import {parseDisplayOverride} from '../../lib/linkandroid'
import {DeviceRecord, EnumDeviceStatus} from '../../types/Device'

const props = defineProps<{
    device: DeviceRecord
    isCurrentDevice: (device: DeviceRecord) => boolean
}>()

// 菜单收起会卸载选项，因此用所属设备卡片的生命周期校验目标。
const doReset = async () => {
    const device = props.device
    const id = device.id
    const isCurrent = () => props.isCurrentDevice(device) && device.id === id
    const canReset = () => isCurrent() && device.status === EnumDeviceStatus.CONNECTED
    if (!canReset()) {
        Dialog.tipError(t('device.notConnected'))
        return
    }
    try {
        const wmSize = await $mapi.adb.shell(id, 'wm size')
        if (!canReset()) return
        const wmDensity = await $mapi.adb.shell(id, 'wm density')
        if (!canReset()) return
        const {overridden, detail} = parseDisplayOverride(wmSize, wmDensity)
        if (!overridden) {
            Dialog.tipSuccess(t('device.displayResetNone'))
            return
        }
        if (!(await Dialog.confirm(t('device.displayResetConfirm', {id, detail})))) return
        if (!canReset()) return
        await $mapi.adb.shell(id, 'wm size reset')
        if (!canReset()) return
        await $mapi.adb.shell(id, 'wm density reset')
        if (canReset()) Dialog.tipSuccess(t('device.displayResetSuccess'))
    } catch (error) {
        if (isCurrent()) Dialog.tipError(mapError(error))
    }
}
</script>

<template>
    <a-doption @click="doReset">
        <template #icon>
            <i-lucide-monitor-check />
        </template>
        {{ $t('device.displayReset') }}
    </a-doption>
</template>
