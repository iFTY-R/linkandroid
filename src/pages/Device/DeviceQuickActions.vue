<script setup lang="ts">
import {computed, ref} from 'vue'
import {EnumDeviceStatus, type DeviceRecord} from '../../types/Device'
import DeviceActionApp from './DeviceActionApp.vue'
import DeviceActionMirror from './DeviceActionMirror.vue'
import DeviceActionRecord from './DeviceActionRecord.vue'
import DeviceActionScreenshot from './DeviceActionScreenshot.vue'
import {defaultActions, type QuickAction} from './deviceActions'

const props = defineProps<{device: DeviceRecord; actions: readonly QuickAction[]; labeled?: boolean}>()
const emit = defineEmits<{used: []; files: []}>()
const mirror = ref<InstanceType<typeof DeviceActionMirror>[]>([])
const apps = ref<InstanceType<typeof DeviceActionApp>[]>([])
const recorder = ref<InstanceType<typeof DeviceActionRecord>[]>([])
const screenshot = ref<InstanceType<typeof DeviceActionScreenshot>[]>([])
const controls = ref<InstanceType<typeof DeviceActionScreenshot>[]>([])
// 保持 DOM 与键盘 Tab 顺序一致，隐藏项放在末尾并复用原来的 keyed 组件。
const ordered = computed(() => [...props.actions, ...defaultActions.filter((key) => !props.actions.includes(key))])

/** 隐藏项仍挂载，以便预览、右键菜单和键盘操作共享已绑定到这台设备的实例。 */
function run(key: QuickAction) {
    if (props.device.status !== EnumDeviceStatus.CONNECTED) return
    switch (key) {
        case 'mirror':
            return mirror.value[0]?.toggle()
        case 'apps':
            return apps.value[0]?.manage()
        case 'record':
            return recorder.value[0]?.open()
        case 'screenshot':
            return screenshot.value[0]?.capture()
        case 'controls':
            return controls.value[0]?.showControls()
        case 'files':
            emit('files')
            emit('used')
    }
}

function install() {
    if (props.device.status === EnumDeviceStatus.CONNECTED) apps.value[0]?.install()
}

defineExpose({run, install})
</script>

<template>
    <div class="device-quick" :class="{'with-labels': labeled}" @click.stop>
        <div
            v-for="key in ordered"
            v-show="actions.includes(key)"
            :key="key"
            :data-quick-action="key"
            class="quick-item"
        >
            <DeviceActionMirror
                v-if="key === 'mirror'"
                ref="mirror"
                :device="device"
                :labeled="labeled"
                @used="emit('used')"
            />
            <DeviceActionApp
                v-else-if="key === 'apps'"
                ref="apps"
                :device="device"
                :labeled="labeled"
                @used="emit('used')"
            />
            <a-tooltip v-else-if="key === 'files'" :content="$t('device.fileManager')">
                <a-button :aria-label="$t('device.fileManager')" @click="run('files')">
                    <template #icon><i-mdi-folder class="text-[18px] text-gray-400" /></template>
                    <span v-if="labeled" class="truncate">{{ $t('device.fileManager') }}</span>
                </a-button>
            </a-tooltip>
            <DeviceActionScreenshot
                v-else-if="key === 'screenshot'"
                ref="screenshot"
                :device="device"
                :labeled="labeled"
                @used="emit('used')"
            />
            <DeviceActionScreenshot
                v-else-if="key === 'controls'"
                ref="controls"
                controls
                :device="device"
                :labeled="labeled"
                @used="emit('used')"
            />
            <DeviceActionRecord v-else ref="recorder" :device="device" :labeled="labeled" @used="emit('used')" />
        </div>
    </div>
</template>

<style scoped>
.quick-item {
    display: flex;
    width: 36px;
    height: 36px;
    min-width: 0;
}
.with-labels .quick-item {
    width: 100%;
    height: 40px;
}
.quick-item :deep(.inline-flex),
.quick-item :deep(.arco-btn) {
    width: 100%;
    height: 100%;
    min-width: 0;
}
.quick-item :deep(.arco-btn) {
    padding: 0;
}
.device-quick:not(.with-labels) :deep(.arco-btn-icon) {
    margin-right: 0;
}
.with-labels .quick-item :deep(.arco-btn) {
    padding: 0 8px;
}
</style>
