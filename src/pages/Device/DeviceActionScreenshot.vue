<script setup lang="ts">
import {computed, ref, watch} from 'vue'
import {mainScreenActions} from '../../lib/devicePanel'
import {useDeviceStore} from '../../store/modules/device'
import {DeviceRecord, EnumDeviceStatus} from '../../types/Device'
import DeviceMenu from './DeviceMenu.vue'

const props = defineProps<{device: DeviceRecord; controls?: boolean; labeled?: boolean}>()
const emit = defineEmits<{used: []}>()
const deviceStore = useDeviceStore()
// 同一连接的相机、菜单和快捷键共享忙态，重连后立即允许新截图。
const capturing = computed(() => !!props.device.runtime?.connection?.capturing)
const visible = ref(false)
watch([() => props.device.id, () => props.device.status], () => {
    visible.value = false
})

function execute(action: string) {
    if (props.device.status !== EnumDeviceStatus.CONNECTED || (capturing.value && action.startsWith('screenshot_')))
        return
    visible.value = false
    void deviceStore.panelAction(props.device, action)
    emit('used')
}

// 自定义隐藏了主屏按钮后，右键入口仍可在独立操作面板选择命令。
defineExpose({
    capture: () => execute('screenshot_edit'),
    showControls: () => {
        visible.value = true
    },
})
</script>

<template>
    <a-tooltip v-if="!controls" :content="$t('device.captureEdit')">
        <a-button :aria-label="$t('device.captureEdit')" :loading="capturing" @click="execute('screenshot_edit')">
            <template #icon>
                <i-mdi-camera class="text-[18px] text-gray-400" />
            </template>
            <span v-if="labeled" class="truncate">{{ $t('device.layout.shot') }}</span>
        </a-button>
    </a-tooltip>
    <DeviceMenu v-else-if="device.status === EnumDeviceStatus.CONNECTED" trigger="click">
        <a-button :aria-label="$t('device.mainScreenActions')" :title="$t('device.mainScreenActions')">
            <template #icon>
                <i-lucide-gamepad-2 class="text-[18px] text-gray-400" />
            </template>
            <span v-if="labeled" class="truncate">{{ $t('device.mainScreenActions') }}</span>
        </a-button>
        <template #content>
            <div class="max-h-[min(52vh,24rem)] overflow-y-auto">
                <template v-for="(label, action) in mainScreenActions" :key="action">
                    <a-divider v-if="action === 'volume_down' || action === 'screenshot'" class="!my-1" />
                    <a-doption :disabled="capturing && action.startsWith('screenshot_')" @click="execute(action)">
                        {{ $t(label) }}
                    </a-doption>
                </template>
            </div>
        </template>
    </DeviceMenu>
    <a-modal v-if="controls" v-model:visible="visible" width="min(500px,95vw)" :footer="false" title-align="start">
        <template #title>{{ $t('device.mainScreenActions') }} · {{ device.name || device.id }}</template>
        <div class="grid grid-cols-2 gap-2">
            <a-button
                v-for="(label, action) in mainScreenActions"
                :key="action"
                :disabled="capturing && action.startsWith('screenshot_')"
                @click="execute(action)"
            >
                {{ $t(label) }}
            </a-button>
        </div>
    </a-modal>
</template>
<style scoped></style>
