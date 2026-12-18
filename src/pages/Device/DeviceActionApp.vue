<script setup lang="ts">
import {DeviceRecord} from '../../types/Device'
import DeviceMenu from './DeviceMenu.vue'
import DeviceAppManagerDialog from './DeviceAppManagerDialog.vue'
import DeviceAppInstallDialog from './DeviceAppInstallDialog.vue'
import {onBeforeUnmount, onMounted, ref} from 'vue'
import {testActionSet, testActionUnset} from '../../utils/test'

const appManagerDialog = ref<InstanceType<typeof DeviceAppManagerDialog> | null>(null)
const appInstallDialog = ref<InstanceType<typeof DeviceAppInstallDialog> | null>(null)
const props = defineProps<{
    device: DeviceRecord
    labeled?: boolean
}>()
const emit = defineEmits<{used: []}>()

function manage() {
    appManagerDialog.value?.show(props.device)
    emit('used')
}

function install() {
    appInstallDialog.value?.show(props.device)
    emit('used')
}

defineExpose({manage, install})

onMounted(() => {
    testActionSet('device.appManager.show', () => appManagerDialog.value?.show(props.device))
    testActionSet('device.appInstall.show', () => appInstallDialog.value?.show(props.device))
})

onBeforeUnmount(() => {
    testActionUnset('device.appManager.show')
    testActionUnset('device.appInstall.show')
})
</script>

<template>
    <a-tooltip :content="$t('device.appManagement')">
        <DeviceMenu trigger="hover">
            <a-button :aria-label="$t('device.appManagement')">
                <template #icon>
                    <i-mdi-android class="text-[18px]" />
                </template>
                <span v-if="labeled" class="truncate">{{ $t('device.appManagement') }}</span>
            </a-button>
            <template #content>
                <a-doption @click="manage">{{ $t('device.manageApps') }}</a-doption>
                <a-doption @click="install">{{ $t('device.installApp') }}</a-doption>
            </template>
        </DeviceMenu>
    </a-tooltip>
    <DeviceAppManagerDialog ref="appManagerDialog" />
    <DeviceAppInstallDialog ref="appInstallDialog" />
</template>

<style scoped></style>
