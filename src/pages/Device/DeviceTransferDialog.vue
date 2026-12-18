<script setup lang="ts">
import {computed, nextTick, ref} from 'vue'
import {t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {mapError} from '../../lib/error'
import {handleModalKeydown, useModalFocus} from '../../lib/modalFocus'
import {formatBytes, formatSpeed} from '../../lib/updater'
import {useDeviceStore} from '../../store/modules/device'
import {EnumDeviceStatus} from '../../types/Device'
import {
    transferBatches,
    isActive,
    cancelBatch,
    retryBatch,
    removeBatch,
    removeTransferItem,
    resolveConflict,
    type TransferBatch,
    type TransferItem,
} from '../../store/modules/transfers'

const visible = ref(false)
const selectedId = ref('')
const list = ref<HTMLElement>()
const active = computed(
    () => transferBatches.value.find((batch) => batch.id === selectedId.value) ?? transferBatches.value[0],
)
const focusSelection = () => list.value?.querySelector<HTMLElement>('[aria-pressed="true"], [data-empty]')?.focus()
const restoreFocus = useModalFocus(visible, focusSelection)

// 新批次进入队首时保留当前查看的任务。重新打开时优先展示等待用户处理的冲突。
function toggleDialog(open: boolean) {
    if (open && !visible.value) {
        const pending = transferBatches.value.find((batch) => batch.state === 'waiting')
        selectedId.value = pending?.id ?? transferBatches.value[0]?.id ?? ''
    }
    visible.value = open
}

const finished = computed(() => active.value && !isActive(active.value))
const opening = ref(false)

/** 仅对单文件上传展示打开操作，始终使用该批次的设备与手机目标路径。 */
async function openOnPhone(batch: TransferBatch) {
    if (opening.value) return
    const device = useDeviceStore().records.find((record) => record.id === batch.deviceId)
    if (device?.status !== EnumDeviceStatus.CONNECTED || device.raw?.seedConnected) {
        Dialog.tipError(t('device.notConnected'))
        return
    }
    opening.value = true
    try {
        await window.$mapi.adb.openUploadedFile(batch.deviceId, batch.items[0].target)
    } catch (error) {
        Dialog.tipError(mapError(error))
    } finally {
        opening.value = false
    }
}

// 总大小未知时仅展示已传字节。目录参与结果计数，避免把创建目录当作传输了文件内容。
function summarize(batch: TransferBatch) {
    const result = {success: 0, failed: 0, skipped: 0, total: batch.items.length}
    const installs = {installed: 0, installFailed: 0, installSkipped: 0}
    let installing = ''
    let bytes = 0
    let totalBytes = 0
    let known = true
    for (const item of batch.items) {
        if (item.state === 'success' || item.state === 'failed' || item.state === 'skipped') result[item.state]++
        if (item.installation === 'installing') installing = item.target.slice(item.target.lastIndexOf('/') + 1)
        else if (item.installation) installs[item.installation]++
        if (item.isDirectory) continue
        bytes += item.bytes
        if (item.total == null) known = false
        else totalBytes += item.total
    }
    return {result, installs, installing, bytes, totalBytes: known ? totalBytes : undefined}
}

const summary = computed(() => active.value && summarize(active.value))

function progress(bytes: number, total?: number) {
    return total == null ? formatBytes(bytes) : formatBytes(bytes) + ' / ' + formatBytes(total)
}

function removalLabel(item: TransferItem) {
    const pending = item.state === 'running' || item.state === 'waiting' || item.state === 'queued'
    return t(pending ? 'device.transfer.stopItem' : 'device.transfer.removeItem', {name: item.source})
}

async function remove(batch: TransferBatch) {
    removeBatch(batch)
    selectedId.value = transferBatches.value[0]?.id ?? ''
    await nextTick()
    focusSelection()
}

defineExpose({toggleDialog})
</script>

<template>
    <a-modal
        v-model:visible="visible"
        width="min(960px, 95vw)"
        modal-class="modal-independent-scroll device-transfers"
        title-align="start"
        :footer="false"
        @keydown="handleModalKeydown"
        @close="restoreFocus"
    >
        <template #title>{{ $t('device.transfer.title') }}</template>
        <div v-if="visible" ref="list" class="transfer-center">
            <div v-if="!active || !summary" class="m-auto flex flex-col items-center gap-4">
                <a-empty :description="$t('device.transfer.empty')" />
                <button type="button" data-empty class="rounded px-3 py-1" @click="toggleDialog(false)">
                    {{ $t('common.close') }}
                </button>
            </div>
            <template v-else>
                <div class="batches">
                    <button
                        v-for="batch in transferBatches"
                        :key="batch.id"
                        type="button"
                        :aria-pressed="batch.id === active.id"
                        class="block w-full rounded p-3 text-left"
                        @click="selectedId = batch.id"
                    >
                        <span class="flex flex-wrap items-center justify-between gap-1">
                            <span class="flex items-center gap-1 font-medium">
                                <i-lucide-download v-if="batch.direction === 'download'" />
                                <i-lucide-upload v-else />
                                {{ $t(batch.backup ? 'device.backup.title' : 'device.transfer.' + batch.direction) }}
                            </span>
                            <span class="text-xs" :data-state="batch.state">{{
                                $t('device.transfer.' + batch.state)
                            }}</span>
                        </span>
                        <span class="mt-1 block truncate text-xs" :title="batch.deviceId">{{ batch.deviceId }}</span>
                        <span class="block truncate text-xs opacity-75" :title="batch.items[0]?.source">{{
                            batch.items[0]?.source
                        }}</span>
                    </button>
                </div>
                <section :key="active.id" tabindex="0" class="min-w-0 flex-1 overflow-auto px-1">
                    <div class="flex flex-wrap items-center gap-2">
                        <strong class="mr-auto break-all"
                            >{{ $t(active.backup ? 'device.backup.title' : 'device.transfer.' + active.direction) }} ·
                            {{ active.deviceId }}</strong
                        >
                        <template v-if="finished">
                            <a-button
                                v-if="
                                    active.singleUpload &&
                                    !active.items[0]?.isDirectory &&
                                    summary.result.total === 1 &&
                                    summary.result.success
                                "
                                size="small"
                                :loading="opening"
                                @click="openOnPhone(active)"
                            >
                                {{ $t('device.transfer.openOnPhone') }}
                            </a-button>
                            <a-button
                                v-if="summary.result.failed && !active.backup"
                                size="small"
                                type="primary"
                                @click="retryBatch(active)"
                            >
                                {{ $t('device.transfer.retry') }}
                            </a-button>
                            <a-button size="small" @click="remove(active)">{{ $t('device.transfer.remove') }}</a-button>
                        </template>
                        <a-button
                            v-else
                            size="small"
                            :disabled="active.state === 'cancelling'"
                            @click="cancelBatch(active)"
                        >
                            {{ $t('device.transfer.cancel') }}
                        </a-button>
                    </div>
                    <div class="my-1 select-text break-all text-xs">{{ active.folder }}</div>
                    <div class="flex flex-wrap gap-x-3 text-xs">
                        <span :data-state="active.state" role="status">{{
                            $t('device.transfer.' + active.state)
                        }}</span>
                        <span>{{ $t('device.transfer.summary', summary.result) }}</span>
                        <span v-if="summary.installing" class="break-all" role="status">{{
                            $t('device.transfer.installing', {name: summary.installing})
                        }}</span>
                        <span
                            v-if="
                                summary.installs.installed ||
                                summary.installs.installFailed ||
                                summary.installs.installSkipped
                            "
                        >
                            {{ $t('device.transfer.installSummary', summary.installs) }}
                        </span>
                        <span>{{ progress(summary.bytes, summary.totalBytes) }}</span>
                        <span v-if="active.state === 'running' && active.speed > 0">{{
                            formatSpeed(active.speed)
                        }}</span>
                    </div>
                    <a-progress
                        v-if="summary.totalBytes"
                        :percent="Math.min(finished ? 1 : 0.99, summary.bytes / summary.totalBytes)"
                        :show-text="false"
                        size="small"
                    />
                    <div
                        v-if="active.state === 'waiting' && active.conflict"
                        :key="active.conflict.path"
                        class="conflict my-2 rounded p-3"
                    >
                        <div role="alert" class="break-all">
                            {{
                                $t(
                                    active.conflict.directory
                                        ? 'device.transfer.directoryConflict'
                                        : 'device.transfer.conflict',
                                )
                            }}
                            {{ active.conflict.path }}
                        </div>
                        <div class="mt-2 flex flex-wrap gap-2">
                            <a-button size="small" @click="resolveConflict(active, false)">{{
                                $t('device.skipFile')
                            }}</a-button>
                            <a-button size="small" status="warning" @click="resolveConflict(active, true)">{{
                                $t(active.conflict.directory ? 'device.fileMerge' : 'device.replaceFile')
                            }}</a-button>
                            <a-button size="small" @click="resolveConflict(active, false, true)">{{
                                $t('device.transfer.skipAll')
                            }}</a-button>
                            <a-button size="small" status="warning" @click="resolveConflict(active, true, true)">{{
                                $t(active.conflict.directory ? 'device.fileMergeAll' : 'device.transfer.replaceAll')
                            }}</a-button>
                        </div>
                    </div>
                    <ul class="m-0 mt-3 list-none p-0 text-xs">
                        <li v-for="item in active.items" :key="item.id" class="transfer-item py-3">
                            <div class="flex flex-wrap items-center gap-x-3">
                                <span class="mr-auto flex items-center gap-1" :data-state="item.state">
                                    <i-lucide-folder v-if="item.isDirectory" />
                                    <i-lucide-file v-else />
                                    {{ $t('device.transfer.' + item.state) }}
                                </span>
                                <span v-if="item.attempt > 1">{{
                                    $t('device.transfer.attempt', {count: item.attempt})
                                }}</span>
                                <span v-if="item.empty">{{ $t('device.transfer.emptyFolder') }}</span>
                                <span v-if="!item.isDirectory">{{ progress(item.bytes, item.total) }}</span>
                                <a-button
                                    v-if="!active.backup"
                                    size="mini"
                                    type="text"
                                    :disabled="
                                        active.state === 'cancelling' ||
                                        item.state === 'cancelling' ||
                                        item.installation === 'installing'
                                    "
                                    :aria-label="removalLabel(item)"
                                    :title="removalLabel(item)"
                                    @click="removeTransferItem(active, item)"
                                >
                                    <template #icon><i-lucide-x /></template>
                                </a-button>
                            </div>
                            <div class="mt-1 select-text break-all leading-relaxed">
                                <div class="opacity-75">{{ item.source }}</div>
                                <div>→ {{ item.target }}</div>
                                <div v-if="item.error" data-state="failed">{{ item.error }}</div>
                                <div
                                    v-if="item.installation && item.installation !== 'installing'"
                                    :data-state="item.installation"
                                >
                                    {{ $t('device.transfer.' + item.installation) }} {{ item.installError }}
                                </div>
                            </div>
                            <a-progress
                                v-if="item.state === 'running' && item.total"
                                :percent="Math.min(0.99, item.bytes / item.total)"
                                size="small"
                                :show-text="false"
                            />
                        </li>
                    </ul>
                </section>
            </template>
        </div>
    </a-modal>
</template>

<style scoped>
.transfer-center {
    display: flex;
    gap: 1rem;
    height: min(68vh, 100vh - 130px);
}
.batches {
    width: 28%;
    overflow: auto;
    padding: 2px;
}
.batches button:hover {
    background: var(--color-fill-2);
}
.batches [aria-pressed='true'] {
    background: var(--color-primary-light-1);
    box-shadow: inset 3px 0 rgb(var(--primary-6));
}
.transfer-item {
    border-top: 1px solid var(--color-border-2);
}
.conflict {
    background: var(--color-warning-light-1);
}
[data-state='failed'],
[data-state='installFailed'] {
    color: rgb(var(--danger-6));
}
[data-state='partial'],
[data-state='installSkipped'],
[data-state='waiting'] {
    color: rgb(var(--warning-7));
}
[data-state='success'],
[data-state='installed'] {
    color: rgb(var(--success-7));
}
@media (max-width: 680px) {
    .transfer-center {
        flex-direction: column;
        gap: 0.5rem;
    }
    .batches {
        display: flex;
        width: 100%;
        flex-shrink: 0;
    }
    .batches button {
        flex: 0 0 min(80%, 14rem);
    }
}
</style>
