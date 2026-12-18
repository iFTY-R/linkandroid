<script setup lang="ts">
import {computed, onMounted, onUnmounted, ref} from 'vue'
import {
    enumerationIssue, findPortListener, finishStartupCheck, hostIssue, inspectAdb, isSamePath,
    localServiceIssue, resourceFailure, type Diagnostic,
} from '../../lib/connectionDiagnostics'
import {useDeviceStore} from '../../store/modules/device'
import {useRouter} from 'vue-router'
import {t} from '../../lang'
import {testActionSet, testActionUnset} from '../../utils/test'

const router = useRouter()
const symptoms = ['missing', 'black', 'lag', 'service']
const store = useDeviceStore()
let revision = 0
const permission = computed(() => items.value.some((item) => item.hint === t('hostIssue.permission')))
const visible = ref(false)

function openConnectionSettings() {
    toggleDialog(false)
    void router.push('/setting?section=connection')
}

const running = ref(false)

type DiagnoseStatus = 'waiting' | 'running' | 'success' | 'fail'

interface DiagnoseItem {
    key: string
    title: string
    status: DiagnoseStatus
    output: string
    hint: string
}

const mirrorItems = {client: 'scrcpyFile', server: 'scrcpyServer', font: 'scrcpyFont'} as const
const itemKeys = ['platform', 'adbFile', 'adbVersion', ...Object.values(mirrorItems), 'port5037', 'devices', 'service'] as const

const items = ref<DiagnoseItem[]>([])

const initItems = () => {
    items.value = itemKeys.map((key) => ({
        key,
        title: t(`device.diagnoseItem.${key}`),
        status: 'waiting',
        output: '',
        hint: '',
    }))
}

const runAdbVersion = async (adbPath: string): Promise<{ok: boolean; output: string; hint: string}> => {
    try {
        const controller = await window.$mapi.app.spawnShell([adbPath, 'version'], {
            env: {},
            shell: false,
            outputEncoding: window.$mapi.app.platformName() === 'win' ? 'cp936' : 'utf8',
        })
        const output = (await controller.result()).trim()
        if (/Android Debug Bridge/.test(output)) {
            return {ok: true, output, hint: ''}
        }
        return {ok: false, output, hint: t('device.diagnoseAdbVersionAbnormal')}
    } catch (e: any) {
        const message = String(e?.message ?? e ?? t('device.diagnoseAdbVersionFailed'))
        const codeMatch = message.match(/code\s*(\d+)/i)
        const exitCode = codeMatch?.[1] ?? ''
        let hint = ''
        if (exitCode === '3221226505' || /3221226505|0xC0000409/i.test(message)) {
            hint = t('device.diagnoseAdbExitHint')
        } else {
            hint = t('device.diagnoseAdbRunFailed', {code: exitCode || t('device.diagnoseUnknown'), message})
        }
        return {ok: false, output: message, hint}
    }
}

async function diagnose(request: number) {
    const current = () => visible.value && revision === request
    const setItem = (key: string, status: DiagnoseStatus, output: string, hint = '') => {
        if (!current()) return
        const item = items.value.find((row) => row.key === key)
        if (item) Object.assign(item, {status, output, hint})
    }
    let warning: Diagnostic | undefined
    function report(key: string, problem: Diagnostic) {
        warning ??= problem
        setItem(key, 'fail', problem.detail, t('hostIssue.' + problem.issue))
    }

    // 当前运行平台
    const platform = window.$mapi.app.platformName() ?? ''
    const platformText =
        platform === 'win'
            ? t('device.diagnosePlatform.win')
            : platform === 'osx'
              ? t('device.diagnosePlatform.osx')
              : platform === 'linux'
                ? t('device.diagnosePlatform.linux')
                : String(platform ?? '')
    setItem('platform', 'success', platformText)

    const adb = await inspectAdb()
    if (!current()) return
    const adbProblem = resourceFailure(adb)
    if (adbProblem) {
        report('adbFile', adbProblem)
        setItem('adbVersion', 'fail', t('device.diagnoseAdbPathEmpty'))
    } else {
        setItem('adbFile', 'success', adb.path + '\n' + t('device.diagnoseFileSize', {size: adb.size}))
        setItem('adbVersion', 'running', 'adb version ...')
        const result = await runAdbVersion(adb.path)
        if (!result.ok && hostIssue(result.output) !== 'service') {
            report('adbVersion', {issue: hostIssue(result.output), detail: result.output})
        } else {
            setItem('adbVersion', result.ok ? 'success' : 'fail', result.output, result.hint)
        }
    }
    if (!current()) return
    try {
        const resources = await window.$mapi.scrcpy.getResources()
        for (const name of Object.keys(mirrorItems) as (keyof typeof mirrorItems)[]) {
            const {path, size} = resources[name]
            const failure = resourceFailure(resources[name])
            if (failure) report(mirrorItems[name], failure)
            else setItem(mirrorItems[name], 'success', path + '\n' + t('device.diagnoseFileSize', {size}))
        }
    } catch (error) {
        for (const key of Object.values(mirrorItems)) report(key, {issue: hostIssue(error), detail: String(error)})
    }
    if (!current()) return

    // 先枚举再读取 5037 监听者，允许 adbkit 在枚举过程中启动自己的服务。
    setItem('devices', 'running', 'adb devices ...')
    try {
        const devices = (await window.$mapi.adb.devices()) || []
        if (!current()) return
        const output = devices.map((device: any) => device.id + '\t' + device.type).join('\n')
        const online = devices.filter((device: any) => device.type === 'device').length
        const message = (output || t('device.diagnoseDevicesNone')) + '\n' +
            t('device.diagnoseDevicesSummary', {online, total: devices.length})
        if (devices.some((device: any) => device.type === 'no')) {
            report('devices', {issue: 'permission', detail: message})
        } else {
            const waiting = devices.some((device: any) => device.type === 'unauthorized')
            setItem('devices', waiting ? 'fail' : 'success', message, waiting ? t('device.help.unauthorized') : '')
        }
    } catch (error) {
        report('devices', {issue: hostIssue(error), detail: String(error)})
    }
    if (!current()) return
    setItem('port5037', 'running', '')
    const {listener, raw} = await findPortListener(platform)
    if (!current()) return
    if (!listener) {
        setItem('port5037', 'fail', raw || t('device.diagnosePortEmpty'), t('device.diagnosePortNotRunning'))
    } else {
        const owner = 'PID ' + listener.pid + ' · ' + (listener.path || listener.name)
        if (!listener.path || !adb.path) setItem('port5037', 'fail', owner, t('hostIssue.unknownOwner'))
        else if (isSamePath(listener.path, adb.path)) setItem('port5037', 'success', t('device.diagnosePortOkOwner', {owner}))
        else report('port5037', {issue: 'external', detail: owner})
    }
    setItem('service', 'running', '')
    try {
        const address = await window.$mapi.serve.getAddress()
        if (!current()) return
        // 失败后的手动复检还要恢复首轮启动时未装上的监听器。
        if (enumerationIssue.value || localServiceIssue.value) await store.retryConnectionServices()
        if (!current()) return
        const tracker = enumerationIssue.value
        if (tracker) setItem('devices', 'fail', tracker.detail, t('hostIssue.' + tracker.issue))
        const issue = localServiceIssue.value
        if (issue) setItem('service', 'fail', issue.detail, t('hostIssue.' + issue.issue))
        else setItem('service', 'success', address)
    } catch (error) {
        if (current()) localServiceIssue.value = {issue: hostIssue(error), detail: String(error)}
        setItem('service', 'fail', String(error), t('hostIssue.' + hostIssue(error)))
    }
    if (current()) finishStartupCheck(warning)
}

async function runDiagnose() {
    if (!visible.value || running.value) return
    const request = ++revision
    running.value = true
    initItems()
    try {
        await diagnose(request)
    } catch (error) {
        if (request !== revision) return
        const item = items.value.find((entry) => entry.status === 'running' || entry.status === 'waiting')
        if (item) Object.assign(item, {status: 'fail', output: String(error), hint: t('hostIssue.' + hostIssue(error))})
    } finally {
        if (request === revision) running.value = false
    }
}

function toggleDialog(open: boolean) {
    revision++
    running.value = false
    visible.value = open
    items.value = []
    if (open) void runDiagnose()
}

const show = () => toggleDialog(true)
defineExpose({show, toggleDialog})

onMounted(() => {
    testActionSet('device.mirrorDiagnose.show', () => show())
    testActionSet('device.mirrorDiagnose.retry', () => runDiagnose())
})

onUnmounted(() => {
    toggleDialog(false)
    testActionUnset('device.mirrorDiagnose.show')
    testActionUnset('device.mirrorDiagnose.retry')
})
</script>

<template>
    <a-modal
        :visible="visible"
        @cancel="toggleDialog(false)"
        width="min(680px, 95vw)"
        :footer="false"
        title-align="start"
        :mask-closable="false"
    >
        <template #title>
            <div class="font-bold flex items-center gap-2">
                <i-lucide-stethoscope class="w-4 h-4" aria-hidden="true" />
                {{ $t('device.diagnoseTitle') }}
            </div>
        </template>
        <div style="height: calc(100vh - 15rem)">
            <div class="p-4 flex flex-col gap-3 h-full">
                <div class="flex-1 overflow-auto rounded-lg border border-solid border-gray-200 dark:border-gray-700">
                    <section class="p-3 border-b border-solid border-gray-100 dark:border-gray-800">
                        <h3 class="text-sm font-medium mb-2">{{ $t('videoHelp.symptoms') }}</h3>
                        <details v-for="symptom in symptoms" :key="symptom" class="text-sm py-1">
                            <summary class="cursor-pointer text-[rgb(var(--primary-6))]">
                                {{ $t('videoHelp.' + symptom) }}
                            </summary>
                            <p class="mt-1 leading-relaxed">{{ $t('videoHelp.' + symptom + 'Steps') }}</p>
                        </details>
                        <p class="text-xs text-gray-500 mt-2">{{ $t('videoHelp.retry') }}</p>
                    </section>
                    <div class="text-xs text-gray-500 px-3 pt-3">{{ $t('device.diagnoseHint') }}</div>
                    <div
                        v-for="item in items"
                        :key="item.key"
                        class="flex gap-3 p-3 border-b border-solid border-gray-100 dark:border-gray-800 last:border-b-0"
                    >
                        <div class="pt-1 flex-shrink-0">
                            <span
                                class="inline-block w-2.5 h-2.5 rounded-full"
                                :class="{
                                    'bg-gray-300 dark:bg-gray-600': item.status === 'waiting',
                                    'bg-blue-500 animate-pulse': item.status === 'running',
                                    'bg-green-500': item.status === 'success',
                                    'bg-red-500': item.status === 'fail',
                                }"
                            />
                        </div>
                        <div class="flex-1 min-w-0">
                            <div class="text-sm font-medium flex items-center gap-2">
                                {{ item.title }}
                                <span
                                    v-if="item.status !== 'waiting'"
                                    class="text-xs px-1.5 py-0.5 rounded"
                                    :class="{
                                        'bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300':
                                            item.status === 'running',
                                        'bg-green-100 dark:bg-green-800 text-green-700 dark:text-green-300':
                                            item.status === 'success',
                                        'bg-red-100 dark:bg-red-800 text-red-700 dark:text-red-300':
                                            item.status === 'fail',
                                    }"
                                >
                                    {{
                                        item.status === 'running'
                                            ? $t('device.diagnoseStatus.running')
                                            : item.status === 'success'
                                              ? $t('device.diagnoseStatus.success')
                                              : $t('device.diagnoseStatus.fail')
                                    }}
                                </span>
                            </div>
                            <pre class="text-xs text-gray-500 dark:text-gray-400 whitespace-pre-wrap break-all mt-1">{{
                                item.output || $t('device.diagnoseEmpty')
                            }}</pre>
                            <div
                                v-if="item.hint"
                                class="text-xs text-orange-600 dark:text-orange-400 mt-1 rounded bg-orange-50 dark:bg-orange-900/20 px-2 py-1"
                            >
                                {{ item.hint }}
                            </div>
                        </div>
                    </div>
                </div>
                <div v-if="permission" class="text-sm text-orange-700 dark:text-orange-200">
                    {{ $t('hostIssue.permission') }}
                </div>
                <div class="flex justify-end gap-2">
                    <a-button id="openConnectionSettings" @click="openConnectionSettings">
                        {{ $t('videoHelp.settings') }}
                    </a-button>
                    <a-button :loading="running" @click="runDiagnose()">
                        <template #icon>
                            <i-lucide-refresh-cw class="w-4 h-4" aria-hidden="true" />
                        </template>
                        {{ $t(permission ? 'hostIssue.verify' : 'device.diagnoseRetry') }}
                    </a-button>
                </div>
            </div>
        </div>
    </a-modal>
</template>
