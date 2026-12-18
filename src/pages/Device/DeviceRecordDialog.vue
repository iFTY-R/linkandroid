<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, watch} from 'vue'
import {t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {TimeUtil} from '../../lib/util'
import {EnumDeviceStatus} from '../../types/Device'
import {recordingSessions, type RecordingSession} from '../../lib/deviceRecording'
import {recordingFailureHint} from '../../lib/videoFailure'

const {session} = defineProps<{session: RecordingSession}>()
const device = session.device
const connection = device.runtime?.connection
const connected = computed(
    () => device.id === session.id && device.status === EnumDeviceStatus.CONNECTED && device.runtime?.connection === connection,
)
const visible = ref(true)
const saving = ref(false)
type RecordController = Awaited<ReturnType<typeof $mapi.adb.screenrecord>>
let recordController: RecordController | null = null

// 每次打开独立保存设备号和来源，旧回调不能借用新录屏的路径。
const createRecord = (deviceId: string) => ({
    deviceId,
    status: 'idle' as 'idle' | 'recording' | 'converting' | 'done' | 'fail',
    format: 'mp4' as 'mp4' | 'gif',
    devicePath: '',
    localTempDir: '',
    localSourcePath: '',
    resultPath: {mp4: '', gif: ''},
    startTimeInMs: 0,
    endTimeInMs: 0,
    duration: 0,
    timeLimit: 180,
    limitReached: false,
    gifParam: {fps: 10},
    errorMessage: '',
    fallbackUsed: false,
    stopRequested: false,
    interrupted: false,
    savedPath: '',
    canRetry: false,
    noFrames: false,
})
type Recording = ReturnType<typeof createRecord>
const recordData = ref(createRecord(device.id))
const recordTime = computed(() => TimeUtil.secondsToTime(recordData.value.duration))
const recordTimeLimit = computed(() => TimeUtil.secondsToTime(recordData.value.timeLimit))
const isCurrent = (record: Recording) => visible.value && recordData.value === record

const failRecord = (record: Recording, error: unknown, stage: Parameters<typeof recordingFailureHint>[0]) => {
    record.status = 'fail'
    const message = error instanceof Error ? error.message : String(error || t('device.recordFailed'))
    record.errorMessage = recordingFailureHint(stage, error) + ' ' + message
}

// 首帧前停止时清掉预登记路径，避免对空文件反复重试或提供另存入口。
const noFrames = (record: Recording) => {
    record.noFrames = true
    record.localSourcePath = ''
    record.devicePath = ''
    record.canRetry = false
    record.errorMessage = t('device.recordNoFrames')
    record.status = 'fail'
}

const doRecordStart = async () => {
    const record = recordData.value
    if (!isCurrent(record) || record.status !== 'idle') return
    if (!connected.value) return failRecord(record, t('device.notConnected'), 'start')
    record.status = 'recording'
    record.startTimeInMs = Date.now()
    try {
        record.localTempDir = await $mapi.file.tempDir()
        if (!isCurrent(record)) return
        if (record.stopRequested) return noFrames(record)
        if (!connected.value) return failRecord(record, t('device.notConnected'), 'start')
        // 短片可能在启动 Promise 返回前就结束，取到控制器的来源信息后再处理。
        let completed = false
        const controller = await $mapi.adb.screenrecord(record.deviceId, {
            localDir: record.localTempDir,
            progress: (type, data) => {
                if (!isCurrent(record) || record.status !== 'recording' || completed) return
                if (type === 'success') {
                    completed = true
                    record.limitReached = !!data?.limitReached
                    if (!record.limitReached && !record.stopRequested) record.interrupted = true
                    if (record.limitReached) {
                        $mapi.app.toast(t('device.recordLimitReached', {time: recordTimeLimit.value}))
                    }
                    if (recordController) void doRecordProcess(record)
                } else if (type === 'restart') {
                    // 返回的控制器可能仍保留手机路径，以重启事件中的本地文件为准。
                    record.devicePath = ''
                    record.localSourcePath = data?.localPath || ''
                    record.fallbackUsed = true
                    record.startTimeInMs = Date.now()
                    record.duration = 0
                } else if (type === 'error') {
                    // 启动时登记的临时路径可能没有收到首帧，空文件无法用于转码重试。
                    if (data?.empty) {
                        if (record.stopRequested && !record.interrupted) return noFrames(record)
                        record.localSourcePath = ''
                        record.devicePath = ''
                        failRecord(record, data.message || t('device.recordNoFrames'), 'record')
                        return
                    }
                    record.localSourcePath ||= data?.localPath || ''
                    record.devicePath ||= data?.devicePath || ''
                    record.interrupted = true
                    record.canRetry = !!(record.localSourcePath || (record.devicePath && connected.value))
                    failRecord(record, data?.message, 'record')
                }
            },
        })
        if (!isCurrent(record)) {
            controller.stop?.()
            return
        }
        if (record.status !== 'recording') return
        recordController = controller
        record.timeLimit = controller.timeLimit || record.timeLimit
        if (controller.mode === 'scrcpy') {
            record.localSourcePath ||= controller.localPath || ''
            record.fallbackUsed = true
        } else if (!record.fallbackUsed) {
            record.devicePath = controller.devicePath || ''
        }
        if (completed) await doRecordProcess(record)
        else if (record.stopRequested) controller.stop?.()
    } catch (error) {
        if (isCurrent(record)) failRecord(record, error, 'start')
    }
}

const doRecordStop = () => {
    if (recordData.value.status !== 'recording' || recordData.value.stopRequested) return
    recordData.value.stopRequested = true
    recordController?.stop?.()
}

// 连接更换后只处理本地副本，防止旧录制对重连后的手机执行拉取或删除。
watch(connected, (online) => {
    if (online) return
    const record = recordData.value
    if (!record.localSourcePath) record.canRetry = false
    if (record.status === 'recording') {
        record.interrupted = true
        doRecordStop()
    }
}, {flush: 'sync'})

const checkRecordingFile = async (path: string) => {
    const stat = await $mapi.file.stat(path)
    if (stat.isDirectory || stat.size <= 0) throw new Error(t('error.responseEmpty'))
}

const doRecordProcess = async (record: Recording) => {
    if (!isCurrent(record) || (record.status !== 'recording' && !record.canRetry)) return
    record.status = 'converting'
    record.errorMessage = ''
    record.canRetry = false
    let stage: 'pull' | 'convert' = record.localSourcePath ? 'convert' : 'pull'
    try {
        // 手机拉取完成后才使用本地文件。转码重试直接读取已保留的副本。
        if (!record.localSourcePath) {
            if (!connected.value) throw new Error(t('device.notConnected'))
            if (record.fallbackUsed || !record.devicePath) throw new Error(t('error.fileNotFound'))
            const path = record.localTempDir + '/record.mp4'
            await $mapi.adb.filePull(record.deviceId, record.devicePath, path)
            if (!isCurrent(record)) return
            // 某些 ROM 在设备端录制尚未开始时也允许拉取一个空文件。
            const source = await $mapi.file.stat(path)
            if (!isCurrent(record)) return
            if (!source.isDirectory && source.size === 0) {
                await $mapi.file.deletes(path)
                if (isCurrent(record) && connected.value) {
                    await $mapi.adb.fileDelete(record.deviceId, record.devicePath).catch(() => {})
                }
                if (isCurrent(record)) noFrames(record)
                return
            }
            if (source.isDirectory) throw new Error(t('error.responseEmpty'))
            record.localSourcePath = path
        } else {
            await checkRecordingFile(record.localSourcePath)
        }
        if (!isCurrent(record)) return
        stage = 'convert'
        const resultPath = record.localTempDir + '/result.' + record.format
        const codec =
            record.format === 'gif' ? ['-vf', `fps=${record.gifParam.fps}`, '-c:v', 'gif'] : ['-vcodec', 'libx264']
        // 重试时仅覆盖本次独立临时目录中的转码残片。
        const options = {successExitCodes: [0], shell: false}
        // 只有容器头、没有实际视频帧的短片必须报错，避免把空结果交给另存。
        const args = ['-y', '-abort_on', 'empty_output', '-i', record.localSourcePath, ...codec, resultPath]
        await $mapi.app.spawnBinary('ffmpeg', args, options)
        await checkRecordingFile(resultPath)
        if (!isCurrent(record)) return
        record.resultPath[record.format] = resultPath
    } catch (error) {
        if (!isCurrent(record)) return
        record.canRetry = !!(record.localSourcePath || (record.devicePath && connected.value))
        failRecord(record, error, stage)
        return
    }

    // 删除手机源是最后一步，清理异常不应阻止导出已完成的文件。
    if (record.devicePath && connected.value) {
        try {
            await $mapi.adb.fileDelete(record.deviceId, record.devicePath)
            record.devicePath = ''
        } catch (error) {
            record.errorMessage = t('device.fileDeletePartial', {success: 0, failed: 1})
            console.warn('record.device.cleanup.fail', error)
        }
    }
    if (isCurrent(record)) record.status = 'done'
}

const doRecordDownload = async () => {
    const record = recordData.value
    if (!isCurrent(record) || record.status !== 'done' || saving.value) return
    saving.value = true
    try {
        let path = await $mapi.file.openSave({
            defaultPath: t('device.record') + '_' + TimeUtil.datetimeString() + '.' + record.format,
        })
        if (!path || !isCurrent(record)) return
        if (!path.toLowerCase().endsWith('.' + record.format)) path += '.' + record.format
        await $mapi.file.copy(record.resultPath[record.format], path, {overwrite: true, atomicReplace: true})
        if (isCurrent(record)) {
            record.savedPath = path
            Dialog.tipSuccess(t('msg.fileSavedTo', {path}))
        }
    } catch (error) {
        if (isCurrent(record)) Dialog.tipError(recordingFailureHint('export', error) + ' ' + String(error))
    } finally {
        saving.value = false
    }
}

const doClose = async () => {
    const record = recordData.value
    if (saving.value || ['recording', 'converting'].includes(record.status)) return
    visible.value = false
    if (recordingSessions.get(session.id) === session) recordingSessions.delete(session.id)
    recordController = null
    // 转码失败时此目录保存可恢复的 MP4 或 MKV，关闭弹窗仍需保留。
    if (record.localTempDir && !(record.status === 'fail' && record.localSourcePath)) {
        try {
            await $mapi.file.deletes(record.localTempDir)
        } catch (error) {
            console.warn('record.close.cleanup.fail', error)
        }
    }
}

let durationRefreshTimer: any = null
onMounted(() => {
    durationRefreshTimer = setInterval(() => {
        if (recordData.value.status === 'recording') {
            recordData.value.endTimeInMs = Date.now()
            recordData.value.duration = Math.floor(
                (recordData.value.endTimeInMs - recordData.value.startTimeInMs) / 1000,
            )
        }
    }, 1000)
})
onBeforeUnmount(() => {
    delete session.status
    delete session.toggle
    delete session.fill
    visible.value = false
    if (recordData.value.status === 'recording') doRecordStop()
    recordController = null
    clearInterval(durationRefreshTimer)
})

session.fill = (data) => {
    visible.value = true
    Object.assign(recordData.value, data || {})
}

// 工具栏按真实录制进度更新，避免通过弹窗是否打开猜测录制状态。
session.status = () => recordData.value.status
session.toggle = async () => {
    if (recordData.value.status === 'idle') await doRecordStart()
    else {
        doRecordStop()
        // 外部镜像再次触发时显示转码结果，允许在同一窗口重试或另存。
        await window.$mapi.app.windowOpen('main')
    }
}
</script>

<template>
    <a-modal
        v-model:visible="visible"
        width="min(640px, 95vw)"
        :closable="false"
        :mask-closable="false"
        :footer="false"
        :esc-to-close="false"
        title-align="start"
    >
        <template #title>
            <div class="flex items-center">
                <div class="mr-2">
                    {{ $t('device.record') }} · {{ session.id }}
                </div>
            </div>
        </template>
        <div>
            <div class="px-2 relative">
                <a-form v-if="recordData.status === 'idle'" :model="recordData" layout="vertical">
                    <a-form-item>
                        <a-radio-group v-model="recordData.format" type="button">
                            <a-radio value="mp4">{{ $t('device.recordFormatMp4') }}</a-radio>
                            <a-radio value="gif">{{ $t('device.recordFormatGif') }}</a-radio>
                        </a-radio-group>
                    </a-form-item>
                    <a-form-item v-if="recordData.format === 'gif'">
                        <a-input-number v-model="recordData.gifParam.fps" :min="1" :max="30" :step="1">
                            <template #prefix>
                                {{ $t('device.recordFps') }}
                            </template>
                            <template #append>
                                {{ $t('device.recordFpsUnit') }}
                            </template>
                        </a-input-number>
                    </a-form-item>
                    <a-form-item>
                        <div class="text-xs leading-5 text-[var(--color-text-2)]">
                            <div>{{ $t('device.recordLimitTip', {time: recordTimeLimit}) }}</div>
                            <div aria-live="polite">
                                {{ $t(recordData.format === 'gif' ? 'device.audio.gif' : 'device.audio.mp4') }}
                            </div>
                        </div>
                    </a-form-item>
                    <a-form-item>
                        <a-button type="primary" class="mr-1" @click="doRecordStart">
                            <template #icon>
                                <i-mdi-video class="text-white" />
                            </template>
                            {{ $t('device.startRecord') }}
                        </a-button>
                        <a-button @click="doClose" class="mr-1">
                            {{ $t('common.close') }}
                        </a-button>
                    </a-form-item>
                </a-form>
                <a-form v-else :model="recordData" layout="vertical">
                    <div
                        v-if="recordData.status !== 'fail' && (recordData.devicePath || recordData.fallbackUsed)"
                        class="mb-2 text-xs text-[var(--color-text-2)]"
                    >
                        {{ $t(recordData.fallbackUsed ? 'device.audio.fallback' : 'device.audio.screenrecord') }}
                    </div>
                    <a-form-item>
                        <div class="flex">
                            <div class="mr-2">
                                <a-tag color="orange" size="large" v-if="recordData.status === 'recording'">
                                    {{ $t('device.recording') }}
                                </a-tag>
                                <a-tag color="red" size="large" v-else-if="recordData.status === 'converting'">
                                    {{ $t('device.recordProcessing') }}
                                </a-tag>
                                <a-tag size="large" v-else-if="recordData.noFrames">
                                    {{ $t('device.recordNotSaved') }}
                                </a-tag>
                                <a-tag color="red" size="large" v-else-if="recordData.status === 'fail'">
                                    {{ $t('device.recordFailed') }}
                                </a-tag>
                                <a-tag color="green" size="large" v-else-if="recordData.status === 'done'">
                                    {{ $t('device.recordSuccess') }}
                                </a-tag>
                            </div>
                            <div class="mr-2">
                                <a-tag size="large">
                                    {{ $t('device.recordFormat') }}
                                    {{ recordData.format.toUpperCase() }}
                                </a-tag>
                            </div>
                            <div class="mr-2">
                                <a-tag v-if="recordData.status === 'recording'" size="large">
                                    {{ $t('device.recorded', {time: recordTime}) }}
                                </a-tag>
                                <a-tag v-else-if="recordData.status === 'converting'" size="large">
                                    {{ $t('device.recordDuration', {time: recordTime}) }}
                                </a-tag>
                                <a-tag v-else-if="recordData.status === 'done'" size="large">
                                    {{ $t('device.recordDuration', {time: recordTime}) }}
                                </a-tag>
                                <a-tag v-else-if="recordData.status === 'fail'" size="large">
                                    {{ $t('device.recordDuration', {time: recordTime}) }}
                                </a-tag>
                            </div>
                            <div class="mr-2">
                                <a-typography-text v-if="recordData.limitReached" type="warning" class="text-xs">
                                    {{ $t('device.recordLimitReached', {time: recordTimeLimit}) }}
                                </a-typography-text>
                                <a-typography-text v-if="recordData.fallbackUsed" type="secondary" class="text-xs ml-2">
                                    {{ $t('device.recordFallback') }}
                                </a-typography-text>
                            </div>
                            <div class="flex-grow">&nbsp;</div>
                        </div>
                    </a-form-item>
                    <div v-if="recordData.interrupted" class="mb-2 text-orange-500" role="alert">
                        {{ $t('device.recordInterrupted') }}
                    </div>
                    <div v-if="recordData.status === 'done'" class="mb-2 break-all select-text" role="status">
                        {{ recordData.savedPath ? $t('msg.fileSavedTo', {path: recordData.savedPath}) : $t('device.recordPendingSave') }}
                    </div>
                    <a-form-item v-if="recordData.errorMessage">
                        <div class="text-xs break-all select-text max-h-32 overflow-auto">
                            <a-typography-text :type="recordData.status === 'fail' ? 'danger' : 'warning'">
                                {{ recordData.errorMessage }}
                            </a-typography-text>
                            <div v-if="recordData.status === 'fail' && recordData.localSourcePath">
                                {{ recordData.localSourcePath }}
                            </div>
                            <div v-else-if="recordData.devicePath">
                                {{ recordData.deviceId }} · {{ recordData.devicePath }}
                            </div>
                        </div>
                    </a-form-item>
                    <a-form-item>
                        <a-button
                            v-if="recordData.status === 'recording'"
                            :disabled="recordData.stopRequested"
                            type="primary"
                            class="mr-1"
                            @click="doRecordStop"
                        >
                            <template #icon>
                                <i-mdi-stop-circle class="text-white" />
                            </template>
                            {{ $t(recordData.stopRequested ? 'device.recordStopping' : 'device.stopRecord') }}
                        </a-button>
                        <a-button
                            v-if="recordData.status === 'fail' && recordData.canRetry"
                            type="primary"
                            class="mr-1"
                            @click="doRecordProcess(recordData)"
                        >
                            {{ recordData.localSourcePath ? $t('device.regenerate') : $t('common.download') }}
                        </a-button>
                        <a-button
                            v-if="['converting', 'done'].includes(recordData.status)"
                            :disabled="recordData.status !== 'done'"
                            :loading="saving"
                            type="primary"
                            class="mr-1"
                            @click="doRecordDownload"
                        >
                            <template #icon>
                                <i-lucide-chevron-down />
                            </template>
                            {{ $t('device.downloadRecorded') }}
                        </a-button>
                        <a-button
                            @click="doClose"
                            :disabled="saving || ['recording', 'converting'].includes(recordData.status)"
                            class="mr-1"
                        >
                            {{ $t('common.close') }}
                        </a-button>
                    </a-form-item>
                </a-form>
            </div>
        </div>
    </a-modal>
</template>
