<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, ref, watch} from 'vue'
import {t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {mapError} from '../../lib/error'
import {handleModalKeydown, useModalFocus} from '../../lib/modalFocus'
import {formatBytes} from '../../lib/updater'
import {useDeviceStore} from '../../store/modules/device'
import {
    backupRules,
    backupHistory,
    backupJobs,
    deleteRule,
    restoreBackup,
    retryCleanup,
    saveRule,
    startBackup,
    stopBackup,
} from '../../store/modules/backups'
import {EnumDeviceStatus, type DeviceRecord} from '../../types/Device'
import type {BackupRule, BackupRun, BackupVersion} from '../../types/Backup'

type Draft = Pick<BackupRule, 'source' | 'target' | 'retention' | 'enabled' | 'mode'> & {id?: string; revision?: number}
const emit = defineEmits<{browse: [device: DeviceRecord, source: string]}>()
const devices = useDeviceStore()
const visible = ref(false)
const deviceId = ref('')
const selectedId = ref('')
const draft = ref<Draft>()
const pending = ref(false)
const launchFailed = ref(false)
const editor = ref<HTMLElement>()
const deviceSelect = ref<HTMLSelectElement>()
const focusFirst = () => editor.value?.querySelector<HTMLElement>('input:enabled')?.focus()
const restoreFocus = useModalFocus(visible, () => (draft.value ? focusFirst() : deviceSelect.value?.focus()))
const retention = ['single', 'day', 'week', 'month', 'year'] as const

// 删除设备记录后，同一台电脑上保留的规则仍可用于离线恢复。
const deviceOptions = computed(() => {
    const labels = new Map<string, string>()
    for (const record of devices.records) {
        if (record.raw?.seedConnected) continue
        const status =
            record.status === EnumDeviceStatus.CONNECTED ? 'device.statusConnected' : 'device.statusDisconnected'
        labels.set(record.id, [record.name, record.id, t(status)].filter(Boolean).join(' · '))
    }
    for (const rule of backupRules.value) {
        if (!labels.has(rule.deviceId))
            labels.set(rule.deviceId, rule.deviceId + ' · ' + t('device.statusDisconnected'))
    }
    return Array.from(labels, ([id, name]) => ({id, name}))
})
const device = computed(() => devices.records.find((item) => item.id === deviceId.value && !item.raw?.seedConnected))
const online = computed(() => device.value?.status === EnumDeviceStatus.CONNECTED)
const rules = computed(() => backupRules.value.filter((rule) => rule.deviceId === deviceId.value))
const active = computed(() => rules.value.find((rule) => rule.id === selectedId.value) ?? rules.value[0])
const job = computed(() => active.value && backupJobs[active.value.id])
const history = computed(() => backupHistory.value.filter((item) => item.ruleId === active.value?.id))
const retry = computed(() => ['failed', 'interrupted'].includes(history.value[0]?.state))
const enabled = computed(() => rules.value.filter((rule) => rule.enabled))
// 清理重试只针对已经提交的版本。即使后续有其他运行记录，仍优先保留旧版本的清理入口。
const pendingRuns = computed(() => {
    const byRule = new Map<string, BackupRun>()
    for (const run of backupHistory.value) {
        if (run.state === 'pending' || run.pending) byRule.set(run.ruleId, run)
    }
    return byRule
})

function pendingCleanup(rule: BackupRule) {
    if (rule.mode !== 'move') return
    if (active.value?.id === rule.id) {
        const version = versions.value.find((item) => item.pending)
        if (version) return version
    }
    return pendingRuns.value.get(rule.id)
}

function moveProgress(item: BackupVersion | BackupRun) {
    return t('device.backup.moveProgress', {
        removed: item.removed ?? 0,
        changed: item.changed ?? 0,
        pending: item.pending ?? 0,
    })
}

function latestProgress(rule: BackupRule) {
    const item =
        pendingCleanup(rule) ?? backupHistory.value.find((run) => run.ruleId === rule.id && run.removed != null)
    return item ? moveProgress(item) : ''
}

const canStart = (rule: BackupRule) =>
    online.value && !pendingCleanup(rule) && (!backupJobs[rule.id] || backupJobs[rule.id]?.state === 'countdown')
const canStop = (rule: BackupRule) => {
    const state = backupJobs[rule.id]?.state
    return !!state && state !== 'restore' && state !== 'stopped' && state !== 'commit'
}
const when = (time: number) => new Date(time).toLocaleString()

// 已提交的历史由主窗统一维护，打开规则列表时无需逐个访问离线磁盘。
const lastSuccess = computed(() => {
    const times = new Map<string, number>()
    for (const run of backupHistory.value) {
        if (run.state !== 'success') continue
        const time = run.endedAt ?? run.startedAt
        times.set(run.ruleId, Math.max(times.get(run.ruleId) ?? 0, time))
    }
    return times
})

function successLabel(rule: BackupRule) {
    const time = lastSuccess.value.get(rule.id)
    if (time != null) return when(time)
    // 兼容仅存版本清单的旧数据。移动任务仍有待清理原件时，保留上一次完整成功时间。
    if (rule.id === active.value?.id) {
        const version = versions.value.find((item) => !item.pending)
        if (version) return when(version.startedAt)
        if (loading.value || versionsError.value) return t('common.unknown')
    }
    return t('device.backup.never')
}

function ruleState(rule: BackupRule) {
    const task = backupJobs[rule.id]
    if (task) return task.state
    if (pendingCleanup(rule)) return 'pending'
    if (!rule.enabled) return 'disabled'
    return backupHistory.value.find((run) => run.ruleId === rule.id)?.state ?? 'never'
}

function status(rule: BackupRule) {
    const state = ruleState(rule)
    const remaining = state === 'countdown' ? ' ' + backupJobs[rule.id]?.seconds + 's' : ''
    return t('device.backup.' + state) + remaining
}

function startAll() {
    for (const rule of enabled.value.filter(canStart)) startBackup(rule.id)
}

function stopAll() {
    for (const rule of rules.value.filter(canStop)) stopBackup(rule.id)
}

// 点击其他规则、取消编辑和重新打开都会使之前的目录选择、确认和错误提示失效。
let generation = 0
function selectRule(id = '') {
    generation++
    pending.value = false
    draft.value = undefined
    selectedId.value = id
}

function edit(rule?: BackupRule, source = '') {
    generation++
    draft.value = rule
        ? {...rule, mode: rule.mode ?? 'copy'}
        : {source, target: '', enabled: true, retention: 'single', mode: 'copy'}
    nextTick(focusFirst)
}

function toggleDialog(open: boolean, payload?: {device?: DeviceRecord; source?: string}) {
    selectRule()
    launchFailed.value = false
    deviceId.value = open
        ? (payload?.device?.id ?? backupRules.value[0]?.deviceId ?? deviceOptions.value[0]?.id ?? '')
        : ''
    visible.value = open
    if (open && payload?.source) edit(undefined, payload.source)
}
onBeforeUnmount(() => generation++)

function browse(rule: BackupRule) {
    const phone = device.value
    if (!phone || !online.value) return
    toggleDialog(false)
    emit('browse', phone, rule.source)
}

const space = ref<number>()
const spaceError = ref('')
const versions = ref<BackupVersion[]>([])
const cleanup = computed(() => active.value && pendingCleanup(active.value))
const versionsError = ref('')
const loading = ref(false)
const refresh = ref(0)
const target = computed(() => draft.value?.target ?? active.value?.target)
// 任务结束后重读清单和空间。编辑中的目标可独立查询，不能借用旧规则的版本。
watch([visible, target, active, () => !!job.value, refresh, () => !!draft.value], async (_, __, onCleanup) => {
    let expired = false
    onCleanup(() => {
        expired = true
    })
    space.value = undefined
    spaceError.value = ''
    versions.value = []
    versionsError.value = ''
    loading.value = false
    if (!visible.value || !target.value) return
    const api = window.$mapi.file.backup
    api.space(target.value)
        .then((bytes) => {
            if (!expired) space.value = bytes
        })
        .catch((error) => {
            if (!expired) spaceError.value = mapError(error)
        })
    if (draft.value || !active.value) return
    loading.value = true
    try {
        const list = await api.versions({...active.value})
        if (!expired) versions.value = list
    } catch (error) {
        if (!expired) versionsError.value = mapError(error)
    } finally {
        if (!expired) loading.value = false
    }
})

async function perform(action: (current: () => boolean) => Promise<void>) {
    if (pending.value) return
    const request = generation
    const current = () => request === generation && visible.value
    pending.value = true
    try {
        await action(current)
    } catch (error) {
        if (current()) Dialog.tipError(mapError(error))
    } finally {
        if (current()) pending.value = false
    }
}

function chooseTarget() {
    return perform(async (current) => {
        const path = await window.$mapi.file.openDirectory()
        if (current() && path && draft.value) draft.value.target = path
    })
}

// 规则已经落盘，登录启动是单独的系统设置。只记住跳过或经回读确认的结果，失败可重试。
async function checkLaunch(current: () => boolean) {
    const {app, config} = window.$mapi
    const key = 'backupLaunchPromptHandled'
    try {
        if ((await config.get(key, false)) || !current()) return
        let launched = await app.getAutoLaunch()
        if (!current()) return
        if (!launched) {
            const allow = await Dialog.confirm(t('device.backup.launchPrompt'), null, null, t('device.backup.skip'))
            if (!current()) return
            if (allow) {
                await app.setAutoLaunch(true)
                launched = await app.getAutoLaunch()
                if (!launched) throw new Error('AutoLaunch')
            }
        }
        if (!current()) return
        await config.set(key, true)
        if (current() && launched) Dialog.tipSuccess(t('device.backup.launchOn'))
        if (current()) launchFailed.value = false
    } catch {
        if (current()) launchFailed.value = true
    }
}

function save() {
    const phone = device.value
    if (!phone || !draft.value) return
    const value = {...draft.value}
    return perform(async (current) => {
        if (value.mode === 'move') {
            const source = [phone.name, phone.id, value.source].filter(Boolean).join(' · ')
            const allowed = await Dialog.confirm(
                t('device.backup.moveConfirm', {source}),
                t('device.backup.move'),
                t('common.save'),
            )
            if (!current() || !allowed) return
        }
        const wasEnabled = rules.value.find((item) => item.id === value.id)?.enabled
        const previousIds = new Set(rules.value.map((item) => item.id))
        await saveRule(phone, value)
        if (!current()) return
        selectedId.value = value.id ?? rules.value.find((item) => !previousIds.has(item.id))?.id ?? ''
        draft.value = undefined
        Dialog.tipSuccess(t('common.saveSuccess'))
        if (value.enabled && !wasEnabled) await checkLaunch(current)
    })
}

function remove(rule: BackupRule) {
    return perform(async (current) => {
        if (!(await Dialog.confirm(t('device.backup.remove', {source: rule.source}))) || !current()) return
        await deleteRule(rule.id)
        if (current()) selectRule()
    })
}

function openLocal(rule: BackupRule) {
    return perform(async () => {
        const result: unknown = await window.$mapi.app.openPath(rule.target + '/.linkandroid-backup/' + rule.id)
        if (result) throw result
    })
}

function restore(rule: BackupRule, runId: string) {
    return perform(async (current) => {
        const path = await window.$mapi.file.openDirectory()
        if (!current() || !path) return
        const output = await restoreBackup(rule.id, runId, path)
        if (current()) Dialog.tipSuccess(t('device.backup.restored', {path: output}))
    })
}

defineExpose({toggleDialog})
</script>

<template>
    <a-modal
        :visible="visible"
        width="min(960px, 95vw)"
        modal-class="modal-independent-scroll device-backup"
        title-align="start"
        :footer="false"
        :mask-closable="!draft"
        @cancel="toggleDialog(false)"
        @keydown="handleModalKeydown"
        @close="restoreFocus"
    >
        <template #title>{{ $t('device.backup.title') }}</template>
        <div v-if="visible" class="backup-center flex flex-col gap-3">
            <div class="flex flex-wrap items-center gap-2">
                <select
                    ref="deviceSelect"
                    v-model="deviceId"
                    class="min-w-0 flex-1"
                    :aria-label="$t('device.selectDevices')"
                    :disabled="pending || !!draft"
                    @change="selectRule()"
                >
                    <option v-for="item in deviceOptions" :key="item.id" :value="item.id">{{ item.name }}</option>
                </select>
                <template v-if="!draft">
                    <a-button :disabled="pending || !enabled.some(canStart)" @click="startAll">{{
                        $t('device.backup.startAll')
                    }}</a-button>
                    <a-button :disabled="!rules.some(canStop)" @click="stopAll">{{
                        $t('device.backup.stopAll')
                    }}</a-button>
                    <a-button type="primary" :disabled="pending || !online" @click="edit()">{{
                        $t('device.backup.add')
                    }}</a-button>
                </template>
            </div>
            <div v-if="!deviceId">{{ $t('device.backup.noDevice') }}</div>
            <div v-else-if="!online" role="status">
                {{
                    $t(
                        device?.runtime?.adbState === 'unauthorized'
                            ? 'device.backup.unauthorized'
                            : 'device.backup.offline',
                    )
                }}
            </div>
            <div v-else-if="rules.length && !enabled.length && !draft">{{ $t('device.backup.allDisabled') }}</div>
            <div v-if="launchFailed" role="alert" class="flex flex-wrap items-center gap-2">
                {{ $t('device.backup.launchFailed') }}
                <a-button size="small" :disabled="pending" @click="perform(checkLaunch)">{{
                    $t('device.backup.retry')
                }}</a-button>
            </div>
            <div v-if="draft" ref="editor" class="mx-auto w-full max-w-xl overflow-auto">
                <fieldset :disabled="pending" class="m-0 flex min-w-0 flex-col gap-3 border-0 p-1">
                    <label>
                        {{ $t('device.backup.source') }}
                        <input
                            v-model="draft.source"
                            class="mt-1 w-full"
                            :disabled="!!draft.id"
                            placeholder="/sdcard/DCIM"
                        />
                    </label>
                    <div>
                        <label for="backup-target">{{ $t('device.backup.target') }}</label>
                        <div class="mt-1 flex gap-2">
                            <input
                                id="backup-target"
                                class="min-w-0 flex-1"
                                :value="draft.target"
                                readonly
                                :title="draft.target"
                            />
                            <a-button v-if="!draft.id" @click="chooseTarget">{{ $t('common.selectPath') }}</a-button>
                        </div>
                        <div v-if="space != null" class="text-xs">
                            {{ $t('device.backup.space', {size: formatBytes(space)}) }}
                        </div>
                        <div v-if="spaceError" role="alert">{{ spaceError }}</div>
                    </div>
                    <label class="flex items-center gap-2">
                        <input type="checkbox" v-model="draft.enabled" />{{ $t('device.backup.enabled') }}
                    </label>
                    <label>
                        {{ $t('device.backup.mode') }}
                        <select v-model="draft.mode" class="ml-2" :disabled="!!draft.id">
                            <option value="copy">{{ $t('device.backup.copy') }}</option>
                            <option value="move">{{ $t('device.backup.move') }}</option>
                        </select>
                    </label>
                    <div v-if="draft.mode === 'move'" class="move-hint rounded p-3 text-xs leading-relaxed">
                        {{ $t('device.backup.moveHint') }}
                    </div>
                    <template v-else>
                        <label>
                            {{ $t('device.backup.retention') }}
                            <select v-model="draft.retention" class="ml-2">
                                <option v-for="period in retention" :key="period" :value="period">
                                    {{ $t('device.backup.' + period) }}
                                </option>
                            </select>
                        </label>
                        <div class="text-xs opacity-75">{{ $t('device.backup.retentionHint') }}</div>
                    </template>
                    <div class="flex justify-end gap-2">
                        <a-button @click="selectRule(selectedId)">{{ $t('common.cancel') }}</a-button>
                        <a-button
                            type="primary"
                            :loading="pending"
                            :disabled="!draft.source || !draft.target || (!draft.id && !online)"
                            @click="save"
                            >{{ $t('common.save') }}</a-button
                        >
                    </div>
                </fieldset>
            </div>
            <div v-else-if="active" class="details flex min-h-0 flex-1 gap-4">
                <div class="rules overflow-auto p-1">
                    <button
                        v-for="rule in rules"
                        :key="rule.id"
                        type="button"
                        class="block w-full rounded p-3 text-left"
                        :aria-pressed="rule.id === active.id"
                        :disabled="pending"
                        @click="selectRule(rule.id)"
                    >
                        <strong class="block truncate" :title="rule.source">{{ rule.source }}</strong>
                        <span class="block truncate text-xs opacity-75" :title="rule.target">{{ rule.target }}</span>
                        <span class="mt-1 flex flex-wrap justify-between gap-1 text-xs">
                            <span v-if="rule.mode === 'move'">
                                {{ $t('device.backup.move') }} · {{ $t('device.backup.keepAll') }}
                            </span>
                            <span v-else
                                >{{ $t('device.backup.copy') }} · {{ $t('device.backup.' + rule.retention) }}</span
                            >
                            <span class="inline-flex items-center gap-1">
                                <i-lucide-check-circle v-if="ruleState(rule) === 'success'" class="text-green-600" aria-hidden="true" />
                                <i-lucide-alert-circle
                                    v-else-if="['failed', 'interrupted', 'pending'].includes(ruleState(rule))"
                                    class="text-orange-600"
                                    aria-hidden="true"
                                />
                                <i-lucide-minus-circle v-else-if="['disabled', 'cancelled'].includes(ruleState(rule))" aria-hidden="true" />
                                <i-lucide-clock v-else aria-hidden="true" />
                                {{ status(rule) }}
                            </span>
                        </span>
                        <span class="mt-1 block text-xs">
                            {{ $t('device.backup.lastSuccess') }} · {{ successLabel(rule) }}
                        </span>
                        <span v-if="rule.mode === 'move'" class="block text-xs">{{ latestProgress(rule) }}</span>
                    </button>
                </div>
                <section :key="active.id" class="min-w-0 flex-1 overflow-auto break-all p-1" tabindex="0">
                    <div class="flex flex-wrap items-center gap-2">
                        <strong class="mr-auto" role="status"
                            >{{ status(active) }} {{ job?.bytes != null ? formatBytes(job.bytes) : '' }}</strong
                        >
                        <a-button
                            v-if="!cleanup && (!job || job.state === 'countdown')"
                            type="primary"
                            size="small"
                            :disabled="pending || !canStart(active)"
                            @click="startBackup(active.id)"
                        >
                            {{ $t(retry && !job ? 'device.backup.retry' : 'device.backup.runNow') }}
                        </a-button>
                        <a-button v-if="canStop(active)" size="small" @click="stopBackup(active.id)">{{
                            $t('common.cancel')
                        }}</a-button>
                        <a-button size="small" :disabled="pending || !device || !!cleanup" @click="edit(active)">{{
                            $t('common.edit')
                        }}</a-button>
                        <a-button
                            size="small"
                            status="danger"
                            :disabled="pending || !!cleanup || job?.state === 'restore'"
                            @click="remove(active)"
                            >{{ $t('common.delete') }}</a-button
                        >
                    </div>
                    <div
                        v-if="cleanup && !job"
                        class="move-hint mt-2 flex flex-wrap items-center gap-2 rounded p-2 text-xs"
                        role="status"
                    >
                        <span>{{ $t('device.backup.movePending') }}</span>
                        <a-button
                            size="small"
                            :disabled="pending || !online"
                            @click="retryCleanup(active.id, cleanup.runId)"
                        >
                            {{ $t('device.backup.retryCleanup') }}
                        </a-button>
                    </div>
                    <div class="my-3 select-text text-xs leading-relaxed">
                        <div>{{ $t('device.backup.source') }} · {{ active.source }}</div>
                        <div>{{ $t('device.backup.target') }} · {{ active.target }}</div>
                        <div v-if="space != null">{{ $t('device.backup.space', {size: formatBytes(space)}) }}</div>
                        <div v-if="spaceError" role="alert">{{ spaceError }}</div>
                        <div>
                            {{ $t('device.backup.lastSuccess') }} · {{ successLabel(active) }}
                        </div>
                    </div>
                    <div class="flex flex-wrap gap-2">
                        <a-button size="small" :disabled="pending || !online" @click="browse(active)">{{
                            $t('device.backup.openPhone')
                        }}</a-button>
                        <a-button size="small" :disabled="pending || !versions.length" @click="openLocal(active)">{{
                            $t('device.backup.openLocal')
                        }}</a-button>
                    </div>
                    <div class="mb-2 mt-5 flex items-center gap-2">
                        <strong>{{ $t('device.backup.versions') }}</strong>
                        <a-button size="mini" :disabled="loading" @click="refresh++">{{
                            $t('common.refresh')
                        }}</a-button>
                    </div>
                    <div v-if="loading">{{ $t('common.loading') }}</div>
                    <div v-else-if="versionsError" role="alert">{{ versionsError }}</div>
                    <div v-else-if="!versions.length" class="text-xs">{{ $t('device.backup.noVersions') }}</div>
                    <div
                        v-for="version in versions"
                        :key="version.runId"
                        class="row flex flex-wrap items-center gap-2 py-2 text-xs"
                    >
                        <div class="mr-auto">
                            {{ $t('device.backup.' + (active.mode ?? 'copy')) }} · {{ when(version.startedAt) }} ·
                            {{ $t('device.backup.items', {count: version.count}) }}
                            <div v-if="active.mode === 'move'">{{ moveProgress(version) }}</div>
                        </div>
                        <a-button size="mini" :disabled="pending || !!job" @click="restore(active, version.runId)">{{
                            $t('device.backup.restoreTo')
                        }}</a-button>
                    </div>
                    <strong class="mb-2 mt-5 block">{{ $t('device.backup.history') }}</strong>
                    <div v-if="!history.length" class="text-xs">{{ $t('device.backup.never') }}</div>
                    <div v-for="run in history" :key="run.runId" class="row py-2 text-xs">
                        <div>
                            {{ when(run.startedAt) }} · {{ $t('device.backup.' + run.trigger) }} ·
                            {{ $t('device.backup.' + run.state) }}
                        </div>
                        <div>
                            {{
                                $t('device.backup.summary', {
                                    copied: run.copied,
                                    skipped: run.skipped,
                                    failed: run.failed,
                                })
                            }}
                        </div>
                        <div v-if="active.mode === 'move'">{{ moveProgress(run) }}</div>
                        <div v-if="run.error" class="select-text" role="alert">{{ mapError(run.error) }}</div>
                    </div>
                </section>
            </div>
            <a-empty v-else-if="deviceId" class="m-auto" :description="$t('device.backup.empty')" />
        </div>
    </a-modal>
</template>

<style scoped>
.backup-center {
    height: min(68vh, 100vh - 130px);
    overflow: auto;
}
select,
input:not([type='checkbox']) {
    min-height: 32px;
    padding: 0 10px;
    background: var(--color-fill-2);
    color: var(--color-text-1);
    border: 1px solid var(--color-border-2);
    border-radius: var(--border-radius-small);
}
option {
    background: var(--color-bg-2);
}
.rules {
    width: 32%;
}
.rules button:hover {
    background: var(--color-fill-2);
}
.rules [aria-pressed='true'] {
    background: var(--color-primary-light-1);
    box-shadow: inset 3px 0 rgb(var(--primary-6));
}
.row {
    border-top: 1px solid var(--color-border-2);
}
.move-hint {
    background: var(--color-warning-light-1);
}
[role='alert'] {
    color: rgb(var(--danger-6));
    overflow-wrap: anywhere;
}
@media (max-width: 680px) {
    .details {
        flex-direction: column;
        gap: 0.5rem;
    }
    .rules {
        display: flex;
        width: 100%;
        flex-shrink: 0;
    }
    .rules button {
        flex: 0 0 min(80%, 14rem);
        min-width: 0;
    }
    .backup-center > div > select {
        flex: 1 1 100%;
    }
}
</style>
