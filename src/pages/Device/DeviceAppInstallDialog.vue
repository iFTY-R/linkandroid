<script setup lang="ts">
import {ref} from 'vue'
import {t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {DeviceRecord, EnumDeviceStatus} from '../../types/Device'

const visible = ref(false)

const show = async (d: DeviceRecord) => {
    if (d.status !== EnumDeviceStatus.CONNECTED) {
        Dialog.tipError(t('device.notConnected'))
        return
    }
    const deviceId = d.id
    try {
        const path = await window.$mapi.file.openFile()
        if (!path) return
        const loadingTip = Dialog.loadingOn(t('device.installing'))
        try {
            await window.$mapi.adb.install(deviceId, path)
            Dialog.tipSuccess(t('device.installSuccess'))
        } finally {
            loadingTip.close()
        }
    } catch (err) {
        Dialog.tipError(t('device.installFailed') + ':' + err)
    }
}
defineExpose({
    show,
})
</script>

<template>
    <a-modal v-model:visible="visible" width="min(640px, 95vw)" title-align="start">
        <template #title>
            {{ $t('device.installApp') }}
        </template>
        <template #footer>
            <div></div>
        </template>
        <div>
            <div class="px-2 h-48 bg-gray-100"></div>
        </div>
    </a-modal>
</template>
