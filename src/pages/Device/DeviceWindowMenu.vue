<script setup lang="ts">
import {computed} from 'vue'
import {useDeviceStore} from '../../store/modules/device'
import type {DeviceRecord, MirrorWindowAction} from '../../types/Device'
import {EnumDeviceType} from '../../types/Device'
import {isIPWithPort} from '../../lib/linkandroid'
import type {ConnectionRequest} from '../../lib/connectionIssue'
import DeviceActionWifiOn from './DeviceActionWifiOn.vue'
import DeviceActionWifiOff from './DeviceActionWifiOff.vue'
import DeviceMenu from './DeviceMenu.vue'
import {useSettingStore} from '../../store/modules/setting'
import {toolbarEnabled} from './useMirrorToolbar'

const props = defineProps<{device: DeviceRecord}>()
const emit = defineEmits<{'connection-request': [request: ConnectionRequest]}>()
const deviceStore = useDeviceStore()
// 仅标记原生窗口已经确认的布局。首次打开或快速切换时不预判结果。
const mode = computed(() => props.device.runtime?.windowMode)
const pending = computed(() => props.device.runtime?.windowModePending)
const preference = useSettingStore().configGet('Device.panelShow', 'yes')
const toolbarOpen = computed(() => toolbarEnabled(props.device, preference.value) &&
    !props.device.runtime?.mirrorController?.toolbarCollapsed)
function toggleToolbar() {
    const controller = props.device.runtime?.mirrorController
    if (!controller?.setToolbar) return
    controller.toolbarVisible = !toolbarOpen.value
    controller.toolbarCollapsed = false
}
const actions: MirrorWindowAction[] = [
    'normal',
    'merged',
    'desktop',
    'left',
    'right',
    'fullscreen',
    'exitFullscreen',
    'recover',
]
</script>

<template>
    <div class="absolute top-2 right-2 inline-flex" @click.stop>
        <DeviceMenu trigger="click" position="br">
            <a-button
                class="!w-8 !h-8 !p-0 shadow"
                :title="$t(pending ? 'device.windowMode.busy' : 'device.windowMode.title')"
                :aria-busy="pending || undefined"
                :aria-label="$t('device.windowMode.title')"
                aria-haspopup="menu"
            >
                <template #icon>
                    <i-lucide-loader v-if="pending" class="animate-spin" aria-hidden="true" />
                    <i-lucide-panels-top-left v-else aria-hidden="true" />
                </template>
            </a-button>
            <template #content>
                <a-doption
                    v-for="action in actions"
                    :key="action"
                    :disabled="pending || (action === 'exitFullscreen' && mode !== 'fullscreen')"
                    :aria-current="action === mode || undefined"
                    @click="deviceStore.changeMirrorWindow(device, action)"
                >
                    <template #icon><i-lucide-check v-if="action === mode" aria-hidden="true" /></template>
                    {{ $t('device.windowMode.' + action) }}
                </a-doption>
                <a-doption
                    v-if="device.runtime?.mirrorController?.setToolbar"
                    :disabled="pending || mode === 'fullscreen'"
                    @click="toggleToolbar"
                >
                    {{ $t(toolbarOpen ? 'panel.hideToolbar' : 'panel.showToolbar') }}
                </a-doption>
                <DeviceActionWifiOn
                    v-if="device.type === EnumDeviceType.USB"
                    :device="device"
                    @connect="emit('connection-request', {device: $event, mode: 'switchUsb', sourceId: device.id})"
                />
                <DeviceActionWifiOff v-else-if="isIPWithPort(device.id)" :device="device" />
            </template>
        </DeviceMenu>
    </div>
</template>
