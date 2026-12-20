<script setup lang="ts">
import {computed, onUnmounted, ref} from 'vue'
import InputInlineEditor from '../../components/common/InputInlineEditor.vue'
import {t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {mirrorControlsDialog} from '../../lib/mirrorControls'
import {pasteToDevice, uploadFolder} from '../../lib/deviceClipboard'
import {adbTransport, deviceDisplayStatus, type ConnectionRequest} from '../../lib/connectionIssue'
import {mapError} from '../../lib/error'
import {isIPWithPort, parseIPPort} from '../../lib/linkandroid'
import {useDeviceStore} from '../../store/modules/device'
import {useSettingStore} from '../../store/modules/setting'
import {backupJobs, backupRules} from '../../store/modules/backups'
import {activeTransfers, enqueueUploads} from '../../store/modules/transfers'
import {DeviceRecord, EnumDeviceStatus, EnumDeviceType} from '../../types/Device'
import DeviceActionConnect from './DeviceActionConnect.vue'
import DeviceActionDisconnect from './DeviceActionDisconnect.vue'
import DeviceActionDisplayReset from './DeviceActionDisplayReset.vue'
import DeviceActionMirrorApp from './DeviceActionMirrorApp.vue'
import DeviceActionMirrorCamera from './DeviceActionMirrorCamera.vue'
import DeviceActionMirrorOTG from './DeviceActionMirrorOTG.vue'
import DeviceActionWifiOff from './DeviceActionWifiOff.vue'
import DeviceActionWifiOn from './DeviceActionWifiOn.vue'
import DeviceStatus from './DeviceStatus.vue'
import DeviceType from './DeviceType.vue'
import DeviceMenu from './DeviceMenu.vue'
import {useDevicePreview} from '../../lib/devicePreview'
import {recordingSessions} from '../../lib/deviceRecording'
import {actionLabels, defaultActions, type QuickAction} from './deviceActions'
import DeviceQuickActions from './DeviceQuickActions.vue'
import DeviceInfo from './DeviceInfo.vue'
import DeviceWindowMenu from './DeviceWindowMenu.vue'

const props = defineProps<{
    record: DeviceRecord
    selected?: boolean
    layout: 'cards' | 'list' | 'single'
    actions: QuickAction[]
    pinned: boolean
    sortable: boolean
    connecting: boolean
}>()

const emit = defineEmits<{
    (e: 'used'): void
    (e: 'pin'): void
    (e: 'move', delta: number): void
    (e: 'drag-device', event: DragEvent): void
    (e: 'toggle'): void
    (e: 'setting'): void
    (e: 'file-manager'): void
    (e: 'adbShell'): void
    (e: 'camera'): void
    (e: 'mirror-app'): void
    (e: 'group-select'): void
    (e: 'connection-request', request: ConnectionRequest): void
}>()

const quick = ref<InstanceType<typeof DeviceQuickActions>>()
const deviceStore = useDeviceStore()
const previewTarget = useDevicePreview(() => props.record)
const previewEnabled = computed(() => props.record.runtime?.previewImage === 'yes')
const previewSaving = ref(false)
const updatedTime = computed(() => {
    const time = props.record.runtime?.previewUpdatedAt
    return time ? new Date(time).toLocaleTimeString([], {hour12: false}) : ''
})
const recording = computed(() => {
    const session = recordingSessions.get(props.record.id)
    if (session?.device === props.record) return session.status?.()
})

async function togglePreview() {
    if (previewSaving.value || !isConnected.value) return
    previewSaving.value = true
    try {
        await deviceStore.updateSetting(props.record.id, {previewImage: previewEnabled.value ? 'no' : 'yes'})
    } catch (error) {
        Dialog.tipError(mapError(error))
    } finally {
        previewSaving.value = false
    }
}

const deviceIP = computed(() => {
    if (!isIPWithPort(props.record.id)) return ''
    const parsed = parseIPPort(props.record.id)
    return parsed.ip
})

const deviceGroups = computed(() => {
    return deviceStore.groups.filter((g) => deviceStore.inGroup(g, props.record))
})

const groupNames = computed(() => deviceGroups.value.map((group) => group.name).join(', ') || t('device.ungrouped'))
const isConnected = computed(() => props.record.status === EnumDeviceStatus.CONNECTED)
const isConnecting = computed(() => props.connecting || props.record.status === EnumDeviceStatus.WAIT_CONNECTING)
const unauthorized = computed(() => deviceDisplayStatus(props.record) === 'unauthorized')

const mirroring = computed(() => isConnected.value && deviceStore.isMirroring(props.record))
// 未授权和无权限时先解决手机端授权，避免反复向同一地址发起连接。
const canReconnect = computed(
    () =>
        !isConnecting.value &&
        props.record.status === EnumDeviceStatus.DISCONNECTED &&
        props.record.type === EnumDeviceType.WIFI &&
        isIPWithPort(props.record.id) &&
        !['no', 'unauthorized'].includes(props.record.runtime?.adbState),
)

/** Only a connected device with preview enabled shows a live frame; stale frames are never shown. */
const hasPreview = computed(
    () => isConnected.value && !!props.record.screenshot && props.record.runtime?.previewImage === 'yes',
)

const previewHint = computed(() => {
    if (unauthorized.value) return t('device.waitingAuthorization')
    if (isConnecting.value) return t('device.statusConnecting')
    if (props.record.runtime?.adbState === 'no') return t('device.connectionState.permission')
    if (!isConnected.value) return t('device.previewOffline')
    if (props.record.runtime?.mirrorStarting) return t('device.layout.starting')
    if (props.record.runtime?.previewError) return props.record.runtime.previewError
    return t(props.record.runtime?.previewImage === 'yes' ? 'device.previewPending' : 'device.previewOff')
})

const doPreviewClick = () => {
    if (isConnected.value && !mirroring.value && !props.record.runtime?.mirrorStarting) quick.value?.run('mirror')
}

let disposed = false
onUnmounted(() => {
    disposed = true
})

const isCurrentDevice = (device: DeviceRecord) =>
    !disposed && props.record === device && deviceStore.records.includes(device)

const installDroppedApk = useSettingStore().configGet('installDroppedApk', false)
const dropTargetId = ref('')
const canUpload = computed(() => isConnected.value && !props.record.raw?.seedConnected && isCurrentDevice(props.record))

const shortcutsEnabled = computed(() => props.record.runtime?.mirrorController?.controls?.shortcuts !== false)
const pastePreview = () => {
    if (!shortcutsEnabled.value) return
    const device = props.record
    return pasteToDevice(device, () => canUpload.value && isCurrentDevice(device))
}

/** 限定在预览自身，避免影响卡片上的文本编辑和其他控件。 */
const onPreviewKey = (event: KeyboardEvent) => {
    if (!shortcutsEnabled.value) return
    if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.ctrlKey || event.metaKey)
    )
        return
    if (!['KeyV', 'BracketLeft', 'BracketRight'].includes(event.code)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat || !canUpload.value) return
    if (event.code === 'KeyV') void pastePreview()
    else void deviceStore.panelAction(props.record, event.code === 'BracketLeft' ? 'screenshot_copy' : 'record_toggle')
}

const onPreviewDragOver = (event: DragEvent) => {
    const transfer = event.dataTransfer
    if (!transfer) return
    const allowed = canUpload.value && transfer.types.includes('Files')
    transfer.dropEffect = allowed ? 'copy' : 'none'
    dropTargetId.value = allowed ? props.record.id : ''
}

const onPreviewDragLeave = (event: DragEvent) => {
    // 跨过卡片内的图片和文字时仍在同一个投放区。
    if (event.relatedTarget instanceof Node && (event.currentTarget as HTMLElement).contains(event.relatedTarget))
        return
    dropTargetId.value = ''
}

const onPreviewDrop = (event: DragEvent) => {
    const device = props.record
    const targetId = dropTargetId.value
    dropTargetId.value = ''
    const files = event.dataTransfer?.files
    if (!files?.length) return
    if (!canUpload.value || (targetId && targetId !== device.id)) {
        Dialog.tipError(t(device.raw?.seedConnected ? 'device.seedDeviceUnsupported' : 'device.notConnected'))
        return
    }
    try {
        // 在 drop 事件内读取本地路径，避免异步等待后丢失 File 或改投到另一台设备。
        const paths = Array.from(files, (file) => window.$mapi.file.pathForFile(file))
        if (paths.some((path) => !path)) {
            Dialog.tipError(t('device.dropLocalFilesOnly'))
            return
        }
        // 入队时锁定偏好，后续切换开关只影响新批次。
        enqueueUploads(device, uploadFolder, paths, installDroppedApk.value === true)
        emit('used')
    } catch (error) {
        Dialog.tipError(mapError(error))
    }
}

const deleting = ref(false)

async function doDelete(device: DeviceRecord) {
    if (deleting.value || isConnecting.value) return
    const {id, status} = device
    const connection = device.runtime?.connection
    const transport = adbTransport(device.raw)
    // 确认期间掉线、换机或开始新任务时，旧授权失效。
    const canRemove = () => {
        if (!isCurrentDevice(device) || device.id !== id || device.status !== status || isConnecting.value ||
            device.runtime?.connection !== connection || adbTransport(device.raw) !== transport) {
            throw new Error(t('device.deleteChanged'))
        }
        if (deviceStore.isMirroring(device) || device.runtime?.cameraController || device.runtime?.mirrorStarting ||
            device.runtime?.appMirrors?.length || recordingSessions.has(id) ||
            activeTransfers.value.some((batch) => batch.deviceId === id) ||
            backupRules.value.some((rule) => rule.deviceId === id && backupJobs[rule.id])) {
            throw new Error(t('device.deleteBusy'))
        }
    }
    deleting.value = true
    try {
        canRemove()
        const label = device.name && device.name !== id ? device.name + ' · ' + id : id
        const message = t('device.deleteConfirm', {id: label}) + (device.runtime?.adbState ? t('device.deleteOnline') : '')
        if (!(await Dialog.confirm(message, t('device.delete'), t('common.delete')))) return
        const loading = Dialog.loadingOn(t('device.deleting'))
        try {
            await deviceStore.delete(device, canRemove)
            Dialog.tipSuccess(t('device.deleteSuccess'))
        } finally {
            loading.close()
        }
    } catch (e) {
        Dialog.tipError(mapError(e))
    } finally {
        deleting.value = false
    }
}

const onEditName = async (device: DeviceRecord, name: string) => {
    try {
        await deviceStore.edit(device, {name})
        Dialog.tipSuccess(t('device.editSuccess'))
    } catch (e) {
        Dialog.tipError(mapError(e))
    }
}
</script>

<template>
    <a-dropdown trigger="contextMenu" align-point position="bl" :popup-max-height="false">
        <div
            :data-layout="layout"
            :data-online="isConnected"
            class="device-card cursor-pointer rounded-xl border border-solid bg-[var(--color-bg-2)] px-2.5 pt-2 pb-1 transition-shadow hover:shadow-md"
            :class="
                selected
                    ? 'border-[var(--color-primary)] ring-2 ring-[rgb(var(--primary-2))] dark:ring-[rgb(var(--primary-8))]'
                    : 'border-[var(--color-border)]'
            "
            @click="emit('toggle')"
        >
            <div class="identity min-w-0">
                <div class="group flex items-center gap-1 h-6">
                    <button
                        v-if="sortable"
                        type="button"
                        draggable="true"
                        class="drag-handle -ml-1 flex h-6 w-5 shrink-0 cursor-grab items-center justify-center rounded text-[var(--color-text-3)] hover:bg-[var(--color-fill-2)]"
                        :title="$t('device.layout.manual')"
                        :aria-label="$t('device.order.drag') + ' · ' + (record.name || record.id)"
                        @dragstart="emit('drag-device', $event)"
                        @click.stop
                        @keydown.up.prevent="emit('move', -1)"
                        @keydown.left.prevent="emit('move', -1)"
                        @keydown.down.prevent="emit('move', 1)"
                        @keydown.right.prevent="emit('move', 1)"
                    >
                        <i-lucide-grip-vertical />
                    </button>
                    <button
                        type="button"
                        role="checkbox"
                        :aria-checked="!!selected"
                        :aria-label="$t('device.selectCard', {name: record.name || record.id})"
                        class="flex shrink-0 rounded p-1 -ml-1 focus-visible:outline"
                        @click.stop="emit('toggle')"
                    >
                        <i-lucide-check-square v-if="selected" class="text-[var(--color-primary)] w-3.5 h-3.5" />
                        <i-lucide-square v-else class="text-[var(--color-text-3)] w-3.5 h-3.5" />
                    </button>
                    <div class="flex-1 flex items-center gap-1 min-w-0">
                        <span :title="record.name || record.id" class="truncate text-sm font-semibold leading-6">
                            {{ record.name || record.id }}
                        </span>
                        <div
                            class="flex-shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
                            @click.stop
                        >
                            <InputInlineEditor :value="record.name" @change="onEditName(record, $event)">
                                <button
                                    type="button"
                                    :aria-label="$t('common.edit') + ' ' + (record.name || record.id)"
                                    class="text-[var(--color-text-2)]"
                                >
                                    <i-lucide-pencil />
                                </button>
                            </InputInlineEditor>
                        </div>
                    </div>
                    <button
                        v-if="pinned"
                        type="button"
                        class="text-[var(--color-primary)]"
                        :aria-label="$t('device.order.unpin')"
                        :title="$t('device.order.unpin')"
                        @click.stop="emit('pin')"
                    >
                        <i-lucide-pin />
                    </button>
                    <DeviceStatus
                        :status="connecting ? EnumDeviceStatus.WAIT_CONNECTING : record.status"
                        :unauthorized="unauthorized"
                    />
                </div>
                <div class="flex h-5 items-center gap-2 text-xs text-[var(--color-text-2)]">
                    <DeviceType :type="record.type" />
                    <span v-if="record.name" class="truncate select-text cursor-text" :title="record.id" @click.stop>
                        {{ deviceIP || record.id }}
                    </span>
                </div>
            </div>
            <div class="preview-panel min-w-0" @click.stop>
                <div
                    ref="previewTarget"
                    :data-mirror-preview="canUpload && mirroring ? '' : undefined"
                    :tabindex="mirroring ? 0 : -1"
                    @keydown.self="onPreviewKey"
                    @paste.self.stop.prevent="pastePreview"
                    @dragover.stop.prevent="onPreviewDragOver"
                    @dragleave.stop="onPreviewDragLeave"
                    @drop.stop.prevent="onPreviewDrop"
                    class="preview-stage relative bg-[var(--color-fill-2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-primary)] rounded-lg flex items-center justify-center"
                    :class="isConnected && !mirroring ? 'cursor-pointer' : 'cursor-default'"
                    :title="isConnected && !mirroring ? $t('device.mirrorToComputer') : previewHint"
                >
                    <img
                        v-if="hasPreview"
                        :src="record.screenshot as string"
                        draggable="false"
                        class="absolute inset-0 h-full w-full object-contain p-1"
                        :alt="$t('device.preview.screenshotAlt')"
                    />
                    <div
                        v-else
                        class="preview-placeholder flex w-full flex-col items-center gap-2 px-2 text-center text-xs leading-5 text-[var(--color-text-2)]"
                    >
                        <i-lucide-loader
                            v-if="
                                (isConnecting && !unauthorized) ||
                                record.runtime?.previewLoading ||
                                record.runtime?.mirrorStarting
                            "
                            class="animate-spin text-2xl"
                            aria-hidden="true"
                        />
                        <i-mdi-cast v-else-if="isConnected" class="text-3xl" aria-hidden="true" />
                        <i-mdi-cellphone-off v-else class="text-3xl" aria-hidden="true" />
                        <span class="preview-hint break-words">{{ previewHint }}</span>
                        <span
                            v-if="isConnected && !mirroring && !record.runtime?.mirrorStarting"
                            class="preview-launch font-medium text-[var(--color-text-page-nav-active)]"
                        >
                            {{ $t('device.mirrorToComputer') }}
                        </span>
                        <a-button
                            v-if="canReconnect"
                            size="small"
                            type="primary"
                            @click.stop="emit('connection-request', {device: record, mode: 'reconnect'})"
                        >
                            {{ $t('device.reconnect') }}
                        </a-button>
                        <a-button
                            v-if="unauthorized"
                            size="small"
                            type="primary"
                            @click.stop="emit('connection-request', {device: record, mode: 'mirror'})"
                        >
                            {{ $t('authorize.mirror') }}
                        </a-button>
                        <a-button
                            v-if="!isConnected && (!isConnecting || unauthorized)"
                            size="small"
                            @click.stop="emit('connection-request', {device: record, mode: 'help'})"
                        >
                            {{ $t('device.help.title') }}
                        </a-button>
                    </div>
                    <!-- 独立的投屏按钮让键盘和鼠标走同一条路径。浮层控制按钮在其上方独立接收点击。 -->
                    <button
                        v-if="isConnected && !mirroring"
                        type="button"
                        :disabled="record.runtime?.mirrorStarting"
                        class="absolute inset-0 rounded-lg hover:bg-black/5"
                        :data-mirror-preview="canUpload ? '' : undefined"
                        @keydown="onPreviewKey"
                        @paste.stop.prevent="pastePreview"
                        :aria-label="$t('device.mirrorToComputer') + ' · ' + (record.name || record.id)"
                        @click.stop="doPreviewClick"
                    ></button>
                    <a-button
                        v-if="isConnected && record.runtime?.mirrorController?.audioArgs"
                        class="!absolute top-2 left-2 !w-8 !h-8 !p-0 shadow"
                        :title="$t('device.audio.title')"
                        :aria-label="$t('device.audio.title')"
                        @click.stop="
                            deviceStore.panelAction(
                                record,
                                'mirror_audio',
                                'card',
                                record.runtime.mirrorController.mirrorId,
                            )
                        "
                    >
                        <template #icon><i-lucide-volume-2 /></template>
                    </a-button>
                    <a-button
                        v-if="isConnected && record.runtime?.mirrorController?.controls"
                        class="!absolute top-2 left-1/2 -translate-x-1/2 !w-8 !h-8 !p-0 shadow"
                        :title="$t('device.control.title')"
                        :aria-label="$t('device.control.title')"
                        @click.stop="mirrorControlsDialog?.toggleDialog(true, record)"
                    >
                        <template #icon><i-lucide-keyboard /></template>
                    </a-button>
                    <DeviceWindowMenu
                        v-if="isConnected && record.runtime?.mirrorController?.setWindowMode"
                        :device="record"
                        @connection-request="emit('connection-request', $event)"
                    />
                    <div
                        v-if="canUpload && dropTargetId === record.id"
                        class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-blue-400 bg-blue-950/85 p-2 text-center text-sm text-white"
                    >
                        <i-lucide-upload class="text-2xl" aria-hidden="true" />
                        <span class="break-all">{{ $t('device.dropUploads', {folder: uploadFolder}) }}</span>
                    </div>
                </div>
                <div
                    v-if="isConnected"
                    class="preview-tools flex items-center justify-center gap-1 text-xs text-[var(--color-text-2)]"
                >
                    <span
                        v-if="updatedTime && previewEnabled"
                        class="truncate tabular-nums"
                        :title="$t('device.layout.last', {time: updatedTime})"
                    >
                        {{ layout === 'single' ? $t('device.layout.last', {time: updatedTime}) : updatedTime }}
                    </span>
                    <a-button
                        v-if="previewEnabled"
                        size="mini"
                        type="text"
                        :loading="record.runtime?.previewLoading"
                        :aria-label="$t('device.layout.preview')"
                        :title="$t('device.layout.preview')"
                        @click="deviceStore.refreshPreview(record)"
                    >
                        <template #icon><icon-refresh /></template>
                    </a-button>
                    <a-button
                        size="mini"
                        type="text"
                        :loading="previewSaving"
                        :aria-pressed="previewEnabled"
                        :aria-label="$t(previewEnabled ? 'device.layout.disable' : 'device.layout.enable')"
                        :title="$t(previewEnabled ? 'device.layout.disable' : 'device.layout.enable')"
                        @click="togglePreview"
                    >
                        <template #icon><i-lucide-eye-off v-if="previewEnabled" /><i-lucide-eye v-else /></template>
                        <span v-if="!previewEnabled || layout === 'single'">{{
                            $t(previewEnabled ? 'device.layout.disable' : 'device.layout.enable')
                        }}</span>
                    </a-button>
                </div>
            </div>
            <div
                class="activity flex flex-wrap items-center gap-x-2 text-xs"
                role="status"
                :aria-label="$t('device.layout.status')"
                @click.stop
            >
                <span v-if="record.runtime?.mirrorStarting && hasPreview">{{ $t('device.layout.starting') }}</span>
                <span v-else-if="mirroring" class="text-[var(--color-text-page-nav-active)]">{{
                    $t('device.mirroring')
                }}</span>
                <button
                    v-else-if="isConnected && record.runtime?.mirrorError"
                    type="button"
                    class="truncate text-[rgb(var(--danger-6))]"
                    :title="record.runtime.mirrorError"
                    @click="doPreviewClick"
                >
                    {{ $t('device.layout.failed') }} · {{ $t('device.layout.retry') }}
                </button>
                <span v-if="recording === 'recording'" class="text-[rgb(var(--danger-6))]"
                    >● {{ $t('device.layout.recording') }}</span
                >
                <span v-else-if="recording === 'converting'">{{ $t('device.recordProcessing') }}</span>
                <span v-else-if="recording === 'fail'" class="text-[rgb(var(--danger-6))]">{{
                    $t('device.layout.recordFailed')
                }}</span>
            </div>
            <div v-show="isConnected" class="actions" @click.stop>
                <DeviceQuickActions
                    ref="quick"
                    :device="record"
                    :actions="actions"
                    :labeled="layout === 'single'"
                    @used="emit('used')"
                    @files="emit('file-manager')"
                />
            </div>
            <DeviceInfo v-if="layout === 'single'" class="details" :device="record" />
            <div class="device-footer flex h-8 min-w-0 items-center gap-2 text-xs text-[var(--color-text-2)]">
                <button
                    type="button"
                    :aria-label="$t('device.groupSelectTitle') + ' · ' + groupNames"
                    :title="groupNames"
                    class="flex min-w-0 items-center gap-1 rounded py-1 hover:text-[var(--color-text-page-nav-active)]"
                    @click.stop="emit('group-select')"
                >
                    <i-mdi-folder-outline class="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span class="truncate">{{ deviceGroups[0]?.name || $t('device.ungrouped') }}</span>
                    <span v-if="deviceGroups.length > 1" class="shrink-0">+{{ deviceGroups.length - 1 }}</span>
                </button>
                <div class="ml-auto flex shrink-0 items-center gap-1" @click.stop>
                    <DeviceInfo v-if="layout !== 'single'" :device="record" compact />
                    <a-button v-else type="text" size="small" @click="emit('setting')">
                        <template #icon><i-lucide-settings /></template>{{ $t('device.settings') }}
                    </a-button>
                    <a-tooltip :content="$t('device.moreActions')">
                        <DeviceMenu trigger="hover">
                            <a-button type="text" class="!h-7 !w-8 !p-0" :aria-label="$t('device.moreActions')">
                                <template #icon>
                                    <i-lucide-ellipsis class="text-[18px] text-gray-400" />
                                </template>
                            </a-button>
                            <template #content>
                                <DeviceActionDisconnect
                                    v-if="
                                        isIPWithPort(record.id) &&
                                        record.status === EnumDeviceStatus.CONNECTED
                                    "
                                    :device="record"
                                />
                                <DeviceActionConnect
                                    v-if="
                                        isIPWithPort(record.id) &&
                                        record.status === EnumDeviceStatus.DISCONNECTED
                                    "
                                    :device="record"
                                    @connect="emit('connection-request', {device: record, mode: 'reconnect'})"
                                />
                                <DeviceActionWifiOn
                                    v-if="record.type === EnumDeviceType.USB"
                                    :device="record"
                                    @connect="
                                        emit('connection-request', {
                                            device: $event,
                                            mode: 'switchUsb',
                                            sourceId: record.id,
                                        })
                                    "
                                />
                                <DeviceActionWifiOff v-if="isIPWithPort(record.id)" :device="record" />
                                <DeviceActionMirrorApp :device="record" @mirror-app="emit('mirror-app')" />
                                <DeviceActionMirrorCamera :device="record" @camera="emit('camera')" />
                                <DeviceActionMirrorOTG v-if="record.type === EnumDeviceType.USB" :device="record" />
                                <a-doption v-if="canUpload" @click="pastePreview">
                                    <template #icon><i-lucide-clipboard-paste /></template>
                                    {{ $t('device.pasteFiles') }}
                                </a-doption>
                                <a-doption @click="emit('adbShell')">
                                    <template #icon>
                                        <i-lucide-terminal />
                                    </template>
                                    {{ $t('device.commandLine') }}
                                </a-doption>
                                <a-doption @click="emit('pin')">
                                    <template #icon>
                                        <i-lucide-pin />
                                    </template>
                                    {{ $t(pinned ? 'device.order.unpin' : 'device.order.pin') }}
                                </a-doption>
                                <DeviceActionDisplayReset :device="record" :is-current-device="isCurrentDevice" />
                                <a-doption @click="emit('setting')">
                                    <template #icon>
                                        <i-lucide-settings />
                                    </template>
                                    {{ $t('device.settings') }}
                                </a-doption>
                                <a-doption
                                    :disabled="isConnecting || deleting"
                                    class="!text-[rgb(var(--danger-6))]"
                                    @click="doDelete(record)"
                                >
                                    <template #icon>
                                        <i-lucide-trash-2 />
                                    </template>
                                    {{ $t('device.delete') }}
                                </a-doption>
                            </template>
                        </DeviceMenu>
                    </a-tooltip>
                </div>
            </div>
        </div>
        <template #content>
            <div class="device-context-menu max-h-[min(75vh,25rem)] overflow-y-auto">
                <template v-if="isConnected">
                    <a-doption
                        v-for="action in defaultActions"
                        :key="action"
                        :disabled="action === 'mirror' && record.runtime?.mirrorStarting"
                        @click="quick?.run(action)"
                    >
                        <template #icon>
                            <i-mdi-stop-circle v-if="action === 'mirror' && mirroring" />
                            <i-mdi-cast v-else-if="action === 'mirror'" />
                            <i-mdi-android v-else-if="action === 'apps'" />
                            <i-mdi-folder v-else-if="action === 'files'" />
                            <i-mdi-camera v-else-if="action === 'screenshot'" />
                            <i-lucide-gamepad-2 v-else-if="action === 'controls'" />
                            <i-mdi-video v-else-if="action === 'record'" :class="{'text-red-500': recording === 'recording'}" />
                        </template>
                        {{ $t(action === 'mirror' && mirroring ? 'device.stopMainMirror' : actionLabels[action]) }}
                    </a-doption>
                    <a-doption @click="quick?.install()">
                        <template #icon><i-lucide-package-plus /></template>
                        {{ $t('device.installApp') }}
                    </a-doption>
                    <a-divider class="!my-1" />
                </template>
                <a-doption
                    v-else-if="canReconnect"
                    @click="emit('connection-request', {device: record, mode: 'reconnect'})"
                >
                    <template #icon><i-lucide-plug /></template>
                    {{ $t('device.reconnect') }}
                </a-doption>
                <a-doption
                    v-else-if="unauthorized"
                    @click="emit('connection-request', {device: record, mode: 'mirror'})"
                >
                    <template #icon><i-lucide-shield /></template>
                    {{ $t('authorize.mirror') }}
                </a-doption>
                <a-doption @click="emit('pin')">
                    <template #icon><i-lucide-pin-off v-if="pinned" /><i-lucide-pin v-else /></template>
                    {{ $t(pinned ? 'device.order.unpin' : 'device.order.pin') }}
                </a-doption>
                <a-doption @click="emit('group-select')">
                    <template #icon><i-mdi-folder-outline /></template>
                    {{ $t('device.groupSelectTitle') }}
                </a-doption>
                <a-doption @click="emit('setting')">
                    <template #icon><i-lucide-settings /></template>
                    {{ $t('device.settings') }}
                </a-doption>
                <a-divider class="!my-1" />
                <a-doption :disabled="isConnecting || deleting" class="!text-[rgb(var(--danger-6))]" @click="doDelete(record)">
                    <template #icon><i-lucide-trash-2 /></template>
                    {{ $t('device.delete') }}
                </a-doption>
            </div>
        </template>
    </a-dropdown>
</template>

<style scoped lang="less">
.device-card {
    display: grid;
    grid-template-areas: 'identity identity' 'preview actions' 'activity activity' 'footer footer';
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: 8px;
}
.device-context-menu :deep(.arco-dropdown-option) {
    min-width: 168px;
    line-height: 30px;
    height: 30px;
}
.device-context-menu :deep(.arco-dropdown-option-icon) {
    flex: 0 0 16px;
    justify-content: center;
    font-size: 16px;
}
.identity {
    grid-area: identity;
}
.preview-panel {
    grid-area: preview;
}
.actions {
    grid-area: actions;
}
.details {
    grid-area: details;
}
.device-footer {
    grid-area: footer;
}
.activity {
    grid-area: activity;
    min-width: 0;
    line-height: 24px;
}
.preview-tools {
    height: 30px;
}
.device-quick {
    display: flex;
    gap: 8px;
}

[data-layout='cards'] {
    position: relative;
    .activity {
        position: absolute;
        grid-area: auto;
        bottom: 72px;
        left: 18px;
        max-width: calc(100% - 80px);
        border-radius: 5px;
        padding-inline: 6px;
        background: var(--color-bg-2);
    }
    .activity:not(:has(> *)) {
        display: none;
    }
    .identity {
        margin-bottom: 8px;
    }
    .preview-stage {
        height: 226px;
    }
    .device-quick {
        flex-direction: column;
    }
    &[data-online='false'] {
        .preview-panel {
            grid-column: 1 / -1;
        }
        .preview-stage {
            height: 256px;
        }
    }
}

[data-layout='single'] {
    padding: 20px;
    column-gap: 24px;
    grid-template-areas: 'preview identity' 'preview activity' 'preview actions' 'preview details' 'preview footer';
    grid-template-columns: minmax(0, 1fr) minmax(320px, 40%);
    grid-template-rows: auto auto auto 1fr auto;
    .identity .font-semibold {
        font-size: 17px;
    }
    .identity {
        padding-block: 4px;
    }
    .preview-stage {
        height: clamp(350px, calc(100vh - 286px), 740px);
    }
    .preview-tools {
        margin-top: 6px;
    }
    .device-quick {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .actions,
    .details {
        margin-top: 14px;
    }
    .details,
    .device-footer {
        border-top: 1px solid var(--color-border);
        padding-top: 10px;
    }
    .device-footer {
        margin-top: 12px;
        height: 40px;
    }
}

[data-layout='list'] {
    padding: 10px 14px;
    grid-template-areas: 'identity preview actions footer' 'activity preview actions footer';
    grid-template-columns: minmax(180px, 1fr) 132px 236px minmax(120px, 19%);
    align-items: center;
    column-gap: 14px;
    .preview-stage {
        height: 50px;
    }
    .preview-placeholder {
        gap: 2px;
        flex-direction: row;
        justify-content: center;
    }
    .preview-placeholder svg {
        font-size: 18px;
    }
    .preview-launch,
    .preview-tools span.truncate {
        display: none;
    }
    .device-quick {
        flex-wrap: wrap;
        gap: 4px;
    }
    .actions {
        min-width: 0;
    }
    &[data-online='false'] {
        .preview-panel {
            grid-column: 2 / 4;
        }
        .preview-placeholder {
            flex-wrap: wrap;
            gap: 6px;
        }
        .preview-stage {
            height: auto;
            min-height: 64px;
            padding: 4px;
        }
    }
}
@media (max-width: 1030px) {
    [data-layout='list'] {
        grid-template-areas: 'identity preview actions' 'activity preview actions' 'footer preview actions';
        grid-template-columns: minmax(160px, 1fr) 132px minmax(120px, 236px);
        &[data-online='false'] .preview-panel {
            grid-column: 2 / 4;
        }
    }
}
@media (max-width: 800px) {
    [data-layout='single'],
    [data-layout='list'] {
        grid-template-columns: minmax(0, 1fr);
        grid-template-areas: 'identity' 'activity' 'preview' 'actions' 'details' 'footer';
        .preview-panel {
            grid-column: 1 !important;
        }
    }
}
</style>
