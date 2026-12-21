<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch} from 'vue'
import PageHeader from '../components/PageHeader.vue'
import {t} from '../lang'
import {Dialog} from '../lib/dialog'
import {GlobalEvent} from '../lib/event'
import {deviceDisplayStatus, type ConnectionRequest} from '../lib/connectionIssue'
import {enumerationIssue, localServiceIssue, startupIssue} from '../lib/connectionDiagnostics'
import {mapError} from '../lib/error'
import {isIPWithPort, parseDisplayOverride, parseIPPort} from '../lib/linkandroid'
import {useDeviceStore} from '../store/modules/device'
import {activeTransfers} from '../store/modules/transfers'
import {DeviceRecord, EnumDeviceStatus, EnumDeviceType} from '../types/Device'
import {testActionSet, testActionUnset} from '../utils/test'
import DeviceAdbShellDialog from './Device/DeviceAdbShellDialog.vue'
import DeviceCameraDialog from './Device/DeviceCameraDialog.vue'
import DeviceMirrorAppDialog from './Device/DeviceMirrorAppDialog.vue'
import DeviceMirrorTutorial from './Device/DeviceMirrorTutorial.vue'
import DeviceConnectWifiDialog from './Device/DeviceConnectWifiDialog.vue'
import DeviceMumuDialog from './Device/DeviceMumuDialog.vue'
import {failed as discoveryFailed, refreshKnownDevices} from './Device/discovery/knownDevices'
import DeviceDefaultSettingDialog from './Device/DeviceDefaultSettingDialog.vue'
import DeviceEmpty from './Device/DeviceEmpty.vue'
import DeviceFileManagerDialog from './Device/DeviceFileManagerDialog.vue'
import DeviceBackupDialog from './Device/DeviceBackupDialog.vue'
import DeviceTransferDialog from './Device/DeviceTransferDialog.vue'
import DeviceFilterEmpty from './Device/DeviceFilterEmpty.vue'
import DeviceGroupSelectDialog from './Device/DeviceGroupSelectDialog.vue'
import DeviceGroupSettingDialog from './Device/DeviceGroupSettingDialog.vue'
import DeviceMirrorDiagnoseDialog from './Device/DeviceMirrorDiagnoseDialog.vue'
import {StorageUtil} from '../lib/storage'
import {useDeviceOrder} from './Device/useDeviceOrder'
import {readActions, type QuickAction} from './Device/deviceActions'
import DeviceActionPreferences from './Device/DeviceActionPreferences.vue'
import DeviceItem from './Device/DeviceItem.vue'
import DeviceMenu from './Device/DeviceMenu.vue'
import DevicePairingCodeDialog from './Device/DevicePairingCodeDialog.vue'
import DeviceSettingDialog from './Device/DeviceSettingDialog.vue'
import DeviceShellDialog from './Device/DeviceShellDialog.vue'
import DeviceWirelessPairingDialog from './Device/DeviceWirelessPairingDialog.vue'

/**
 * 仅在第一次打开时挂载弹窗，随后复用至设备页卸载。自动化注册表需要在进入页面时发现子组件动作。
 * 同一轮渲染内连续打开同一弹窗时仅处理最新请求，离开页面后已清空的模板引用不会再触发操作。
 */
function useDeviceDialog<T extends object, Args extends unknown[]>(
    _component: new (...args: never[]) => T,
    show: (dialog: T, ...args: Args) => unknown,
) {
    const instance = shallowRef<T | null>(null)
    const requested = ref(Boolean(window.__test))
    let generation = 0

    async function open(...args: Args) {
        const current = ++generation
        if (!instance.value) {
            requested.value = true
            await nextTick()
        }
        if (current === generation && instance.value) return show(instance.value, ...args)
    }

    return {instance, requested, open}
}

const cameraDialog = useDeviceDialog(DeviceCameraDialog, (dialog, device: DeviceRecord) => dialog.show(device))
const mirrorAppDialog = useDeviceDialog(DeviceMirrorAppDialog, (dialog, device: DeviceRecord) => dialog.show(device))
const settingDialog = useDeviceDialog(DeviceSettingDialog, (dialog, device: DeviceRecord) => dialog.show(device))
const fileManagerDialog = useDeviceDialog(DeviceFileManagerDialog, (dialog, device: DeviceRecord, source?: string) =>
    dialog.toggleDialog(true, source === undefined ? device : {device, source}),
)
const backupDialog = useDeviceDialog(DeviceBackupDialog, (dialog, device?: DeviceRecord, source?: string) =>
    dialog.toggleDialog(true, device && {device, source}),
)
const transferDialog = useDeviceDialog(DeviceTransferDialog, (dialog) => dialog.toggleDialog(true))
const waitingTransfer = computed(() => activeTransfers.value.some((batch) => batch.state === 'waiting'))
const shellDialog = useDeviceDialog(DeviceShellDialog, (dialog) => dialog.show())
const adbShellDialog = useDeviceDialog(DeviceAdbShellDialog, (dialog, device: DeviceRecord) => dialog.show(device))
const connectWifiDialog = useDeviceDialog(DeviceConnectWifiDialog, (dialog, request?: ConnectionRequest) =>
    dialog.toggleDialog(true, request),
)
const wirelessPairingDialog = useDeviceDialog(DeviceWirelessPairingDialog, (dialog) => dialog.show())
const mumuInstalled = ref(false)
const mumuDialog = useDeviceDialog(DeviceMumuDialog, (dialog) => dialog.toggleDialog(true))
const pairingCodeDialog = useDeviceDialog(DevicePairingCodeDialog, (dialog) => dialog.toggleDialog(true))
const defaultSettingDialog = useDeviceDialog(DeviceDefaultSettingDialog, (dialog) => dialog.show())
const groupSettingDialog = useDeviceDialog(DeviceGroupSettingDialog, (dialog) => dialog.show())
const groupSelectDialog = useDeviceDialog(DeviceGroupSelectDialog, (dialog, id: string) => dialog.show(id))
const mirrorDiagnoseDialog = useDeviceDialog(DeviceMirrorDiagnoseDialog, (dialog) => dialog.toggleDialog(true))

const deviceStore = useDeviceStore()

const {ordered, mode, changeMode, isPinned, togglePin, markUsed, move} = useDeviceOrder(computed(() => deviceStore.records))
type View = 'cards' | 'list'
const view = ref<View>('cards')
const actions = ref<QuickAction[]>(readActions(null))
try {
    if (StorageUtil.get('Device.view', 'cards') === 'list') view.value = 'list'
    actions.value = readActions(StorageUtil.getArray('Device.quickActions'))
} catch {
    Dialog.tipError(t('device.layout.readFailed'))
}

// 以完整设备库为准，搜索命中一台时保留网格，避免操作目标跳位。
const layout = computed(() => view.value === 'cards' && deviceStore.records.length === 1 ? 'single' : view.value)
function savePreferences(nextView: View, nextActions?: QuickAction[]) {
    try {
        if (nextActions) {
            StorageUtil.set('Device.quickActions', nextActions)
            actions.value = nextActions
        } else {
            StorageUtil.set('Device.view', nextView)
            view.value = nextView
        }
    } catch {
        Dialog.tipError(t('device.layout.saveFailed'))
    }
}

const dragSource = ref('')
const dragTarget = ref('')
function startDrag(event: DragEvent, id: string) {
    if (!event.dataTransfer) return
    event.dataTransfer.setData('application/x-linkandroid-device', id)
    event.dataTransfer.effectAllowed = 'move'
    dragSource.value = id
}
function endDrag() {
    dragSource.value = ''
    dragTarget.value = ''
}

// 捕获阶段仅处理本页手柄。资源管理器拖入的文件继续交给预览区上传。
function receiveDrag(event: DragEvent, id: string) {
    const transfer = event.dataTransfer
    if (!dragSource.value || !transfer?.types.includes('application/x-linkandroid-device')) return
    event.preventDefault()
    event.stopPropagation()
    transfer.dropEffect = 'move'
    dragTarget.value = id
    if (event.type === 'drop') {
        move(dragSource.value, id)
        endDrag()
    }
}
function moveVisible(index: number, delta: number) {
    const target = filterRecords.value[index + delta]
    if (target) move(filterRecords.value[index].id, target.id)
}

const connectingId = ref('')
const connectionWarning = computed(() => startupIssue.value || localServiceIssue.value || enumerationIssue.value)

function requestAuthorization(device: DeviceRecord, handled: () => void) {
    if (!deviceStore.records.includes(device)) return
    // 投屏调用方在事件返回时同步判定是否需要兜底提示，不能等弹窗首次挂载完成再认领。
    handled()
    void connectWifiDialog.open({device, mode: 'mirror'})
}

const searchKeywords = ref('')
const filterStatus = ref<string>('')
const filterGroupId = ref<string>('')
const loading = ref(false)

const selectedDeviceIds = ref<Set<string>>(new Set())
const batchActionType = ref<string>('')

const selectedCount = computed(() => selectedDeviceIds.value.size)

// 搜索和分组筛选保留勾选，移除设备、改地址或合并重复线路时清理失效目标。
watch(
    () => deviceStore.records.map((record) => record.id),
    (ids) => {
        const current = new Set(ids)
        for (const id of selectedDeviceIds.value) {
            if (!current.has(id)) selectedDeviceIds.value.delete(id)
        }
    },
)

/** 页头摘要：总数 + 已连接数，替代原来只有标题的空头部 */
const deviceSummary = computed(() => {
    const total = deviceStore.records.length
    if (total === 0) return ''
    const online = deviceStore.records.filter((r) => r.status === EnumDeviceStatus.CONNECTED).length
    return t('device.summary', {total, online})
})

const toggleSelect = (deviceId: string) => {
    const newSet = new Set(selectedDeviceIds.value)
    if (newSet.has(deviceId)) {
        newSet.delete(deviceId)
    } else {
        newSet.add(deviceId)
    }
    selectedDeviceIds.value = newSet
}

const doClearSelection = () => {
    selectedDeviceIds.value = new Set()
}

const doSelectAll = () => {
    if (isAllVisibleSelected.value) {
        const newSet = new Set(selectedDeviceIds.value)
        filterRecords.value.forEach((r) => newSet.delete(r.id))
        selectedDeviceIds.value = newSet
    } else {
        const newSet = new Set(selectedDeviceIds.value)
        filterRecords.value.forEach((r) => newSet.add(r.id))
        selectedDeviceIds.value = newSet
    }
}

type BatchTarget = {device: DeviceRecord; id: string; connectedId?: string}

/** 单卡投屏按钮是开关，批量启动只处理尚未投屏的设备。 */
const runBatchTarget = async (target: BatchTarget, action: string, path: string | null) => {
    const {device, id} = target
    if (device.id !== id || !deviceStore.records.includes(device)) return false
    if (action === 'connect') {
        if (device.type !== EnumDeviceType.WIFI || !isIPWithPort(id) || device.status !== EnumDeviceStatus.DISCONNECTED) return false
        const {ip, port} = parseIPPort(id)
        target.connectedId = await window.$mapi.adb.connect(ip, port)
        return true
    }
    if (device.status !== EnumDeviceStatus.CONNECTED) return false
    if (path) await window.$mapi.adb.install(id, path)
    else if (!deviceStore.isMirroring(device)) await deviceStore.doMirror(device)
    return true
}

const runBatch = async (targets: BatchTarget[], action: string, path: string | null) => {
    const completed: BatchTarget[] = []
    const failures: string[] = []
    for (const target of targets) {
        try {
            if (await runBatchTarget(target, action, path)) completed.push(target)
        } catch (error) {
            failures.push(`${target.id} · ${mapError(error)}`)
        }
    }
    if (action === 'install') {
        const skipped = targets.length - completed.length - failures.length
        if (!failures.length && !skipped) return Dialog.tipSuccess(t('device.installSuccess'))
        const summary = t('device.batchInstallResult', {success: completed.length, failed: failures.length, skipped})
        return Dialog.tipError([summary, ...failures].join(' · '))
    }
    if (action === 'connect') {
        // 连接命令返回后重新枚举，拒绝授权或已移除的设备不能计入成功数。
        await deviceStore.refresh()
        const connected = new Set(completed.map((target) => target.connectedId))
        const count = deviceStore.records.filter((record) =>
            record.status === EnumDeviceStatus.CONNECTED &&
            (connected.has(record.id) || record.wirelessRoutes?.some((route) => connected.has(route.id))),
        ).length
        if (count) Dialog.tipSuccess(t('device.batchConnectSuccess', {count}))
        else failures.unshift(t('device.batchConnectFailed'))
    }
    if (failures.length) Dialog.tipError(failures.join(' · '))
}

/** 提交时固定目标，文件选择器关闭后仍逐台核对记录和连接状态。 */
const doBatchAction = async (action: string) => {
    if (batchActionType.value || !['install', 'mirror', 'connect'].includes(action)) return
    const targets = deviceStore.records
        .filter((device) => selectedDeviceIds.value.has(device.id))
        .map((device) => ({device, id: device.id}))
    if (!targets.length) return
    batchActionType.value = action
    let loadingTip: ReturnType<typeof Dialog.loadingOn> | undefined
    try {
        const path = action === 'install' ? await window.$mapi.file.openFile() : null
        if (action === 'install' && !path) return
        if (action !== 'mirror') loadingTip = Dialog.loadingOn(t(path ? 'device.installing' : 'device.connecting'))
        await runBatch(targets, action, path)
    } catch (error) {
        Dialog.tipError(mapError(error))
    } finally {
        loadingTip?.close()
        batchActionType.value = ''
    }
}
const filterRecords = computed(() => {
    const keywords = searchKeywords.value.trim().toLowerCase()
    return ordered.value.filter((r) => {
        if (filterStatus.value && deviceDisplayStatus(r) !== filterStatus.value) {
            return false
        }
        // Group filter
        if (filterGroupId.value) {
            const group = deviceStore.groups.find((g) => g.id === filterGroupId.value)
            if (!group || !deviceStore.inGroup(group, r)) {
                return false
            }
        }
        return [r.name, r.id, r.raw?.model].some((value) => value?.toLowerCase().includes(keywords))
    })
})

// 全选只影响当前筛选结果，批量操作仍覆盖所有勾选的设备。
const visibleSelectionCount = computed(() =>
    filterRecords.value.filter((device) => selectedDeviceIds.value.has(device.id)).length,
)
const hiddenSelectionCount = computed(() => selectedCount.value - visibleSelectionCount.value)
const isAllVisibleSelected = computed(
    () => visibleSelectionCount.value > 0 && visibleSelectionCount.value === filterRecords.value.length,
)
const hasFilters = computed(() => !!(filterGroupId.value || filterStatus.value || searchKeywords.value.trim()))

// 只取消被筛选隐藏的勾选，不把可见但未选中的设备加入批量任务。
const clearHiddenSelection = () => {
    const visible = filterRecords.value.filter((record) => selectedDeviceIds.value.has(record.id))
    selectedDeviceIds.value = new Set(visible.map((record) => record.id))
}

const resetFilters = () => {
    filterStatus.value = ''
    filterGroupId.value = ''
    searchKeywords.value = ''
}

function onPaired(id: string) {
    deviceStore.restoreConnection(id)
    void doRefresh()
}

// 入口默认隐藏，安装后手动刷新即可重新检测。慢查询不能覆盖新一轮的结果。
let installationCheck = 0
async function checkMumuInstallation() {
    if (!window.$mapi.app.isPlatform('win')) return
    const request = ++installationCheck
    const installed = await window.$mapi.adb.isMumuInstalled().catch(() => false)
    if (request === installationCheck) mumuInstalled.value = installed
}

const doRefresh = async () => {
    if (loading.value) return
    void checkMumuInstallation()
    loading.value = true
    const loadingTip = Dialog.loadingOn(t('device.refreshing'))
    try {
        await deviceStore.refresh()
        // 先等待枚举增删设备，发现任务才能使用最新的记录和别名。
        await refreshKnownDevices()
        if (discoveryFailed.value) Dialog.tipError(t('discovery.failed'))
        else Dialog.tipSuccess(t('device.refreshSuccess'))
    } catch (e) {
        Dialog.tipError(mapError(e))
    } finally {
        loading.value = false
        loadingTip.close()
    }
}

onMounted(() => {
    void checkMumuInstallation()
    GlobalEvent.on('mirrorAuthorization', requestAuthorization)
    testActionSet('device.refresh', () => doRefresh())
    testActionSet('device.filterByGroup', (groupId: string) => {
        filterGroupId.value = groupId || ''
    })
    testActionSet('device.filterByStatus', (status: string) => {
        filterStatus.value = status || ''
    })
    testActionSet('device.toggleSelect', (deviceId: string) => toggleSelect(deviceId))
    testActionSet('device.selectAll', () => doSelectAll())
    testActionSet('device.clearSelection', () => doClearSelection())
    testActionSet('device.batchAction', (action: string) => doBatchAction(action))
    testActionSet('device.getSelectedCount', () => selectedDeviceIds.value.size)
    testActionSet('device.selectionState', () => ({
        count: selectedCount.value,
        visible: filterRecords.value.length,
        barVisible: selectedCount.value > 0,
    }))
    testActionSet('device.mirrorArgs', async (deviceId: string) => {
        const device = deviceStore.records.find((r) => r.id === deviceId)
        if (!device) return null
        return await deviceStore.buildMirrorArgs(device)
    })
    testActionSet('device.mirror.toggle', async (deviceId: string) => {
        const device = deviceStore.records.find((r) => r.id === deviceId)
        if (!device) return false
        await deviceStore.doMirror(device)
        return true
    })
    testActionSet('device.mirror.state', (deviceId: string) => {
        const device = deviceStore.records.find((r) => r.id === deviceId)
        if (!device) return null
        const runtime = deviceStore.runtimeOf(device)
        return {mirroring: deviceStore.isMirroring(device), appMirrors: runtime.appMirrors.map((m) => m.package)}
    })
    testActionSet('device.mirror.stopAll', (deviceId: string) => {
        const device = deviceStore.records.find((r) => r.id === deviceId)
        if (!device) return false
        deviceStore.stopAllMirrors(device)
        return true
    })
    testActionSet('device.shouldAutoMirror', async (deviceId: string) => {
        const device = deviceStore.records.find((r) => r.id === deviceId)
        if (!device) return false
        return await deviceStore.shouldAutoMirror(device)
    })
    testActionSet('device.displayOverrideFormat', (data: any) => {
        return parseDisplayOverride(data?.wmSize, data?.wmDensity)
    })
    testActionSet('device.mirrorAppArgs', async (data: any) => {
        const device = deviceStore.records.find((r) => r.id === data?.deviceId)
        if (!device) return null
        device.setting = Object.assign({}, device.setting, {
            appDisplaySize: data?.appDisplaySize || '',
            appDisplayDpi: data?.appDisplayDpi || '',
        })
        return await deviceStore.buildMirrorArgs(device, {appPackage: data?.appPackage})
    })
})

onBeforeUnmount(() => {
    installationCheck++
    GlobalEvent.off('mirrorAuthorization', requestAuthorization)
    testActionUnset('device.refresh')
    testActionUnset('device.filterByGroup')
    testActionUnset('device.filterByStatus')
    testActionUnset('device.toggleSelect')
    testActionUnset('device.selectAll')
    testActionUnset('device.clearSelection')
    testActionUnset('device.batchAction')
    testActionUnset('device.getSelectedCount')
    testActionUnset('device.selectionState')
    testActionUnset('device.mirrorArgs')
    testActionUnset('device.mirror.toggle')
    testActionUnset('device.mirror.state')
    testActionUnset('device.mirror.stopAll')
    testActionUnset('device.shouldAutoMirror')
    testActionUnset('device.displayOverrideFormat')
    testActionUnset('device.mirrorAppArgs')
})
</script>

<template>
    <div
        class="pb-device-container min-h-[calc(100vh-4rem)] relative select-none [&_button:focus-visible]:outline [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-[var(--color-primary)]"
        :class="{'has-records': deviceStore.records.length > 0}"
    >
        <PageHeader
            :title="$t('device.title')"
            :subtitle="deviceSummary"
            class="bg-white dark:bg-[var(--color-background)]"
        >
            <template #icon>
                <i-lucide-smartphone />
            </template>
            <template #actions>
                <a-button :loading="loading" :aria-label="$t('common.refresh')" :title="$t('common.refresh')" @click="doRefresh">
                    <template #icon><icon-refresh /></template>
                    <span class="hidden lg:inline">{{ $t('common.refresh') }}</span>
                </a-button>
                <a-button
                    @click="backupDialog.open()"
                    :title="$t('device.backup.title')"
                    :aria-label="$t('device.backup.title')"
                >
                    <template #icon><i-lucide-archive /></template>
                    <span class="hidden lg:inline">{{ $t('device.backup.title') }}</span>
                </a-button>
                <a-button
                    @click="transferDialog.open()"
                    :title="$t('device.transfer.title')"
                    :aria-label="$t('device.transfer.title')"
                    :type="waitingTransfer ? 'primary' : 'secondary'"
                >
                    <template #icon><i-lucide-arrow-down-up /></template>
                    <span class="hidden lg:inline">{{ $t('device.transfer.title') }}</span>
                    <span v-if="activeTransfers.length">{{ activeTransfers.length }}</span>
                </a-button>
                <DeviceMenu trigger="hover">
                    <a-button type="primary">
                        <template #icon>
                            <i-lucide-link />
                        </template>
                        {{ $t('device.connect') }}
                        <i-lucide-chevron-down aria-hidden="true" class="ml-1" />
                    </a-button>
                    <template #content>
                        <a-doption @click="connectWifiDialog.open()">
                            <template #icon>
                                <i-lucide-link />
                            </template>
                            {{ $t('device.connectNetwork') }}
                        </a-doption>
                        <a-doption v-if="mumuInstalled" @click="mumuDialog.open()">
                            <template #icon><i-lucide-gamepad-2 /></template>
                            {{ $t('mumu.title') }}
                        </a-doption>
                        <a-doption @click="wirelessPairingDialog.open()">
                            <template #icon>
                                <i-lucide-qr-code />
                            </template>
                            {{ $t('device.wirelessPairing') }}
                        </a-doption>
                        <a-doption @click="pairingCodeDialog.open()">
                            <template #icon>
                                <i-lucide-shield />
                            </template>
                            {{ $t('device.pairingCodePairing') }}
                        </a-doption>
                    </template>
                </DeviceMenu>
                <DeviceMenu trigger="hover">
                    <a-button :aria-label="$t('device.moreActions')" :title="$t('device.moreActions')">
                        <template #icon>
                            <i-lucide-ellipsis />
                        </template>
                    </a-button>
                    <template #content>
                        <a-doption @click="groupSettingDialog.open()">
                            <template #icon>
                                <i-lucide-folder-cog />
                            </template>
                            {{ $t('device.groupSettings') }}
                        </a-doption>
                        <a-doption @click="shellDialog.open()">
                            <template #icon>
                                <i-lucide-terminal />
                            </template>
                            {{ $t('device.commandLineTool') }}
                        </a-doption>
                        <a-doption @click="mirrorDiagnoseDialog.open()">
                            <template #icon>
                                <i-lucide-stethoscope />
                            </template>
                            {{ $t('device.diagnose') }}
                        </a-doption>
                        <a-doption @click="defaultSettingDialog.open()">
                            <template #icon>
                                <i-lucide-sliders-horizontal />
                            </template>
                            {{ $t('device.defaultSettings') }}
                        </a-doption>
                    </template>
                </DeviceMenu>
            </template>
        </PageHeader>
        <div class="px-6 pb-6">
            <div v-if="deviceStore.records.length" class="mb-4 flex flex-wrap items-center gap-2">
                <div class="flex flex-1 flex-wrap items-center gap-2">
                    <a-button
                        :title="isAllVisibleSelected ? $t('common.deselectAll') : $t('common.selectAll')"
                        role="checkbox"
                        :aria-checked="isAllVisibleSelected ? 'true' : visibleSelectionCount ? 'mixed' : 'false'"
                        :disabled="filterRecords.length === 0"
                        @click="doSelectAll"
                        :aria-label="isAllVisibleSelected ? $t('common.deselectAll') : $t('common.selectAll')"
                    >
                        <template #icon>
                            <i-lucide-check-square v-if="isAllVisibleSelected" />
                            <i-lucide-minus-square v-else-if="visibleSelectionCount" />
                            <i-lucide-square v-else />
                        </template>
                    </a-button>
                    <a-select v-model="filterStatus" :placeholder="$t('device.allStatus')" class="!w-28" allow-clear>
                        <a-option value="">{{ $t('device.allStatus') }}</a-option>
                        <a-option :value="EnumDeviceStatus.CONNECTED">{{ $t('device.statusConnected') }}</a-option>
                        <a-option value="unauthorized">{{ $t('device.awaitingApproval') }}</a-option>
                        <a-option :value="EnumDeviceStatus.WAIT_CONNECTING">{{
                            $t('device.statusConnecting')
                        }}</a-option>
                        <a-option :value="EnumDeviceStatus.DISCONNECTED">{{
                            $t('device.statusDisconnected')
                        }}</a-option>
                    </a-select>
                    <a-select v-model="filterGroupId" :placeholder="$t('device.groupFilter')" class="!w-32" allow-clear>
                        <a-option value="">{{ $t('device.groupFilter') }}</a-option>
                        <a-option v-for="g in deviceStore.groups" :key="g.id" :value="g.id">{{ g.name }}</a-option>
                    </a-select>
                    <a-input-search
                        v-model="searchKeywords"
                        :placeholder="$t('device.searchHint')"
                        :aria-label="$t('device.searchHint')"
                        @keydown.esc.stop="searchKeywords = ''"
                        class="!w-auto flex-1 min-w-36 max-w-64"
                        allow-clear
                    />
                    <a-button
                        v-if="hasFilters && filterRecords.length"
                        :aria-label="$t('device.resetFilters')"
                        :title="$t('device.resetFilters')"
                        @click="resetFilters"
                    >
                        <template #icon><i-lucide-filter-x /></template>
                    </a-button>
                </div>
                <div v-if="selectedCount" class="pb-selection-bar ml-auto flex flex-wrap items-center gap-2">
                    <span class="text-sm font-medium" role="status">
                        {{ $t('device.batchSelected', {count: selectedCount}) }}
                    </span>
                    <button
                        v-if="hiddenSelectionCount"
                        type="button"
                        class="rounded px-2 py-1 text-xs text-amber-800 bg-amber-50 dark:text-amber-200 dark:bg-amber-950"
                        @click="clearHiddenSelection"
                    >
                        {{ $t('device.batchHidden', {count: hiddenSelectionCount}) }}
                    </button>
                    <a-button class="!px-2" @click="doClearSelection">
                        {{ $t('device.cancelSelection') }}
                    </a-button>
                    <DeviceMenu @select="doBatchAction">
                        <a-button type="primary" :loading="!!batchActionType" :disabled="!!batchActionType">
                            <template #icon>
                                <i-lucide-layers />
                            </template>
                            {{ $t('device.batchOperation', {count: selectedCount}) }}
                        </a-button>
                        <template #content>
                            <a-doption value="install">
                                <template #icon>
                                    <i-lucide-package />
                                </template>
                                {{ $t('device.installApp') }}
                            </a-doption>
                            <a-doption value="mirror">
                                <template #icon>
                                    <i-lucide-monitor />
                                </template>
                                {{ $t('device.mirrorToComputer') }}
                            </a-doption>
                            <a-doption value="connect">
                                <template #icon>
                                    <i-lucide-link />
                                </template>
                                {{ $t('device.batchConnect') }}
                            </a-doption>
                        </template>
                    </DeviceMenu>
                </div>
                <div v-else class="ml-auto flex items-center gap-2">
                    <a-select v-if="deviceStore.records.length > 1" class="!w-28" :model-value="mode"
                        :aria-label="$t('device.order.title')" :title="$t('device.order.title')" @change="changeMode">
                        <a-option v-for="sort in ['default', 'manual', 'recent']" :key="sort" :value="sort">
                            {{ $t('device.order.' + sort) }}
                        </a-option>
                    </a-select>
                    <a-button-group role="group" :aria-label="$t('device.layout.settings')">
                        <a-button v-for="item in (['cards', 'list'] as const)" :key="item"
                            :type="view === item ? 'primary' : 'secondary'" :aria-pressed="view === item"
                            :aria-label="$t('device.layout.' + item)" :title="$t('device.layout.' + item)"
                            @click="savePreferences(item)">
                            <template #icon>
                                <i-lucide-layout-grid v-if="item === 'cards'" />
                                <i-lucide-list v-else />
                            </template>
                        </a-button>
                    </a-button-group>
                    <DeviceActionPreferences :actions="actions" @save="savePreferences(view, $event)" />
                </div>
            </div>
            <DeviceMirrorTutorial :online="deviceStore.records.some(record => record.status === EnumDeviceStatus.CONNECTED)" />
            <div
                v-if="connectionWarning"
                role="alert"
                class="my-3 flex flex-wrap items-center gap-3 rounded-lg bg-orange-50 p-3 text-sm text-orange-800 dark:bg-orange-950 dark:text-orange-200"
            >
                <div class="min-w-48 flex-1">
                    <div>{{ $t('hostIssue.' + connectionWarning.issue) }}</div>
                    <div class="select-text break-all text-xs">{{ connectionWarning.detail }}</div>
                </div>
                <a-button size="small" @click="mirrorDiagnoseDialog.open()">
                    {{ $t(connectionWarning.issue === 'permission' ? 'hostIssue.repair' : 'device.diagnose') }}
                </a-button>
            </div>
            <DeviceEmpty
                v-if="!deviceStore.records.length"
                @pair="wirelessPairingDialog.open()"
                @connect="connectWifiDialog.open()"
            />
            <div v-else-if="!filterRecords.length" class="text-center">
                <DeviceFilterEmpty />
                <a-button @click="resetFilters">{{ $t('device.resetFilters') }}</a-button>
            </div>
            <div v-else class="pb-device-grid grid gap-3"
                :class="layout === 'cards' ? 'grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))]' : 'grid-cols-1'">
                <div v-for="(r, index) in filterRecords" :key="r.id" class="min-w-0 rounded-xl"
                    :class="{'ring-2 ring-[var(--color-primary)]': dragTarget === r.id && dragSource !== r.id}"
                    @dragover.capture="receiveDrag($event, r.id)"
                    @drop.capture="receiveDrag($event, r.id)"
                    @dragend="endDrag">
                    <DeviceItem
                        :record="r"
                        :actions="actions"
                        :layout="layout"
                        :pinned="isPinned(r.id)"
                        :sortable="filterRecords.length > 1"
                        :connecting="connectingId === r.id && r.status !== EnumDeviceStatus.CONNECTED"
                        @drag-device="startDrag($event, r.id)"
                        @move="moveVisible(index, $event)"
                        @pin="togglePin(r.id)"
                        @used="markUsed(r.id)"
                        :selected="selectedDeviceIds.has(r.id)"
                        @toggle="toggleSelect(r.id)"
                        @file-manager="fileManagerDialog.open(r)"
                        @setting="settingDialog.open(r)"
                        @adb-shell="adbShellDialog.open(r)"
                        @camera="cameraDialog.open(r)"
                        @mirror-app="mirrorAppDialog.open(r)"
                        @group-select="groupSelectDialog.open(r.id)"
                        @connection-request="connectWifiDialog.open($event)"
                    />
                </div>
            </div>
        </div>
    </div>
    <DeviceConnectWifiDialog
        v-if="connectWifiDialog.requested.value"
        :ref="connectWifiDialog.instance"
        @connecting="connectingId = $event"
        @update="doRefresh"
        @diagnose="mirrorDiagnoseDialog.open()"
    />
    <DeviceMumuDialog
        v-if="mumuDialog.requested.value"
        :ref="mumuDialog.instance"
        @connected="onPaired"
    />
    <DeviceWirelessPairingDialog
        v-if="wirelessPairingDialog.requested.value"
        :ref="wirelessPairingDialog.instance"
        @update="onPaired"
        @manual="pairingCodeDialog.open()"
    />
    <DevicePairingCodeDialog v-if="pairingCodeDialog.requested.value" :ref="pairingCodeDialog.instance" @update="onPaired" />
    <DeviceCameraDialog v-if="cameraDialog.requested.value" :ref="cameraDialog.instance" />
    <DeviceMirrorAppDialog v-if="mirrorAppDialog.requested.value" :ref="mirrorAppDialog.instance" />
    <DeviceSettingDialog v-if="settingDialog.requested.value" :ref="settingDialog.instance" />
    <DeviceFileManagerDialog
        v-if="fileManagerDialog.requested.value"
        :ref="fileManagerDialog.instance"
        @transfers="transferDialog.open()"
        @backup="backupDialog.open"
    />
    <DeviceBackupDialog v-if="backupDialog.requested.value" :ref="backupDialog.instance" @browse="fileManagerDialog.open" />
    <DeviceTransferDialog v-if="transferDialog.requested.value" :ref="transferDialog.instance" />
    <DeviceAdbShellDialog v-if="adbShellDialog.requested.value" :ref="adbShellDialog.instance" />
    <DeviceShellDialog v-if="shellDialog.requested.value" :ref="shellDialog.instance" />
    <DeviceDefaultSettingDialog v-if="defaultSettingDialog.requested.value" :ref="defaultSettingDialog.instance" />
    <DeviceGroupSettingDialog v-if="groupSettingDialog.requested.value" :ref="groupSettingDialog.instance" />
    <DeviceGroupSelectDialog v-if="groupSelectDialog.requested.value" :ref="groupSelectDialog.instance" />
    <DeviceMirrorDiagnoseDialog v-if="mirrorDiagnoseDialog.requested.value" :ref="mirrorDiagnoseDialog.instance" />
</template>

<style scoped lang="less">
[data-theme='dark'] {
    .pb-device-container {
        background-color: var(--color-background);

        .pb-header {
            background-color: var(--color-background);
        }
    }
}
</style>
