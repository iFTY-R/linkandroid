import {cloneDeep} from 'lodash-es'
import {defineStore} from 'pinia'
import {computed, ComputedRef, nextTick, ref, toRaw} from 'vue'
import {SHORTCUT_CONFIG_KEY} from '../../../electron/lib/shortcutKeys'
import {t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {adbTransport, awaitingAuthorization, connectionIssue} from '../../lib/connectionIssue'
import {GlobalEvent} from '../../lib/event'
import {enumerationIssue, hostIssue, inspectStartup, localServiceIssue} from '../../lib/connectionDiagnostics'
import {pasteToDevice} from '../../lib/deviceClipboard'
import {runPanelAction} from '../../lib/devicePanel'
import {encodeDevicePreview} from '../../lib/devicePreviewFrame'
import {recordingSessions, toggleDeviceRecording} from '../../lib/deviceRecording'
import {mapError} from '../../lib/error'
import {mirrorFailureHint} from '../../lib/videoFailure'
import {clearMirrorHost, mergedHost, mergedRect, mirrorHosts, offlineMirrorHost} from '../../lib/mirrorHosts'
import {isAdbMdns, isIPWithPort, parseIPPort} from '../../lib/linkandroid'
import {createWirelessResolver, wirelessProfiles} from '../../lib/wirelessTransports'
import {audioOptions, audioSession, sessionAudioArgs} from '../../lib/mirrorAudio'
import {appendWifiStayAwake, canSetDecoder, hardwareDecodeKey, scrcpyCapabilities, shortcutModifier} from '../../lib/scrcpyCapabilities'
import {connectionQuality, maxSizes} from '../../lib/mirrorQuality'
import {appendMirrorEncoders, encoderKey} from '../../lib/preferredEncoder'
import {ShellUtil} from '../../lib/util'

import {
    AppMirror,
    DeviceGroup,
    DeviceRecord,
    DeviceRuntime,
    DeviceSetting,
    EnumDeviceStatus,
    EnumDeviceType,
    MirrorWindowAction,
    ShellController,
} from '../../types/Device'
import store from '../index'
import {useSettingStore} from './setting'

// scrcpy 退出码：0=正常结束，1=启动失败（没连上），2=运行中设备掉线
const SCRCPY_EXIT_DISCONNECTED = 2

// 预览进程（DeviceManage）连续启动失败的最大重试次数；超过后等下一次设备连接再试
const DEVICE_MANAGE_MAX_RETRY = 5
// 预览进程稳定运行多久后重置失败计数（避免每次 spawn 成功就清零导致 3 秒一轮的重试风暴）
const DEVICE_MANAGE_STABLE_MS = 30000
// 同一设备自动投屏的最小间隔，避免设备反复掉线/重连时不停拉起投屏窗口
const AUTO_MIRROR_MIN_INTERVAL = 10000

const getEmptySetting = () => {
    return JSON.parse(
        JSON.stringify({
            autoMirror: '',
            dimWhenMirror: '',
            alwaysTop: '',
            mirrorSound: '',
            previewImage: '',
            videoBitRate: '',
            maxFps: '',
            scrcpyArgs: '',
            panelShow: '',
            powerSaveBlock: '',
            windowBorderless: '',
            mirrorWindowMode: '',
        }),
    )
}

const deviceRuntime = ref<Map<string, DeviceRuntime>>(new Map())
const resolveWireless = createWirelessResolver()
const routeInUse = (id: string) =>
    hasActiveMirror(id) || !!deviceRuntime.value.get(id)?.cameraController || recordingSessions.has(id) || mirrorLaunchInFlight.has(id)
// 允许切换期间继续操作，只有最后一条请求可以结束忙态并提示错误。
const windowRequests = new WeakMap<ShellController, number>()
const setting = useSettingStore()
// 与默认设置弹窗保持一致，用户开启后才允许后台取图。
const previewImageDefault = setting.configGet('Device.previewImage', 'no')

// WebSocket 客户端管理
let ws: WebSocket | null = null
let wsReconnectTimer: ReturnType<typeof setTimeout> | null = null
let wsReconnectAttempts = 0
let tracking = false
const wsMaxReconnectAttempts = 10
const wsReconnectDelay = 3000

const deviceControllers = new Map<string, ShellController>()
// 预览进程在控制器返回前也可能被停止；同一设备只允许本轮回调收尾。
const previewSessions = new Map<string, symbol>()

// 用户主动停止的 DeviceManage（stop() 强杀进程会以非 0 退出码结束，需要与
// 意外失败区分开，避免触发自动重试）
const deviceManageStopped = new Set<string>()

// DeviceManage 启动串行队列：多台设备同时启动会并发抢占 adb reverse 端口导致
// 大部分启动失败，所以按固定间隔错峰串行启动
let deviceManageStartChain: Promise<void> = Promise.resolve()

// 自动投屏最近一次尝试时间（掉线重连时限频，避免反复弹窗、反复拉起窗口）
const autoMirrorLastAttempt = new Map<string, number>()
// 自动和手动共用启动标记，断开重连后旧任务不能清除新任务的标记。
const mirrorLaunchInFlight = new Map<string, {starting: boolean}>()
// 预览进程本次启动的时间，用于判断是否稳定运行后重置失败计数
const deviceManageStartedAt = new Map<string, number>()
// refresh 单飞：adb watch / WebSocket 会并发触发 refresh，多次并发会导致状态反复翻转
let refreshChain: Promise<void> | null = null
let refreshRequested = false
// 删除只作用于本地档案。记住本轮仍在 ADB 中的传输，等它下线、重连或用户主动添加后再建档。
let liveTransports = new Map<string, ReturnType<typeof adbTransport>>()
const removedTransports = new Map<string, ReturnType<typeof adbTransport>>()
// 切换地址或删除时先完成正在枚举的快照，再放行后续 watch 通知。
let networkChange: Promise<void> | null = null

// 每次上线最多尝试三次。设备重新连通或节点下线后重置计数。
const tailAttempts = new Map<string, number>()
let tailTimer: ReturnType<typeof setInterval> | undefined
let checkingTail = false

// 事件源不等待刷新结果，错误在此记录，手动刷新仍由页面显示错误。
const refreshFromEvent = () => {
    deviceStore()
        .refresh()
        .catch((error) => window.$mapi.log.error('Device.refresh', String(error)))
}

const shouldStartDeviceManage = (record: DeviceRecord) => {
    return !window.__TEST_MODE__ && !isSeedConnectedDevice(record)
}

// 控制器对应的进程是否仍在运行。旧控制器（或测试桩）没有 isRunning 时按仍在运行处理，
// 避免把正在投屏的进程误判成已退出
const isControllerRunning = (controller: ShellController | null | undefined): boolean => {
    if (!controller) {
        return false
    }
    const check = controller.isRunning
    return typeof check === 'function' ? check.call(controller) : true
}

const createDeviceStatus = (record: DeviceRecord): ComputedRef<EnumDeviceStatus> => {
    const id = record.id
    return computed(() => {
        return deviceRuntime.value?.get(id)?.status || EnumDeviceStatus.WAIT_CONNECTING
    })
}

// 保留默认设置的响应性。只有单台设备明确设置时才覆盖全局开关。
function createRuntime(record: DeviceRecord, previous?: DeviceRuntime): DeviceRuntime {
    const preference = record.setting?.previewImage
    return {
        status: EnumDeviceStatus.WAIT_CONNECTING,
        mirrorController: null,
        cameraController: null,
        appMirrors: [],
        ...previous,
        previewLoading: false,
        get previewImage() {
            return preference || previewImageDefault.value
        },
    }
}

const getDeviceRuntime = (record: DeviceRecord): ComputedRef<DeviceRuntime> => {
    const id = record.id
    return computed(() => {
        const value = deviceRuntime.value?.get(id)
        if (value) {
            return value
        }
        deviceRuntime.value?.set(id, createRuntime(record))
        return deviceRuntime.value?.get(id) as DeviceRuntime
    })
}

const updateDeviceRuntime = (record: DeviceRecord) => {
    const id = record.id
    const runtime = deviceRuntime.value?.get(id)
    if (!runtime) {
        return
    }
    deviceRuntime.value?.set(id, createRuntime(record, toRaw(runtime)))
}

const deleteDeviceRuntime = (record: DeviceRecord) => {
    deviceRuntime.value?.delete(record.id)
}

const isSeedConnectedDevice = (record: DeviceRecord) => {
    return record.raw?.seedConnected === true
}

// adb 列出的设备可能处于 offline / unauthorized / recovery 等不可用状态，只有就绪的设备能
// 正常操作（预览进程启动必然失败）。这里用黑名单而不是白名单：adbkit 的状态值会随版本增加，
// 白名单会把可用的新状态（如 emulator）误判成已断开。'no' 是 no permissions 行被空格拆分后的状态
const ADB_UNAVAILABLE_STATES = [
    'offline',
    'unauthorized',
    'recovery',
    'sideload',
    'bootloader',
    'host',
    'connecting',
    'unknown',
    'no',
]
const isAdbDeviceReady = (record: Pick<DeviceRecord, 'raw'>) => {
    const type = String(record.raw?.type || '')
        .trim()
        .toLowerCase()
    if (!type) {
        return true
    }
    return !ADB_UNAVAILABLE_STATES.includes(type)
}

/** 从托盘等入口发起投屏时，设备页可能已卸载。此时沿用原有授权提醒。 */
function showAuthorization(device: DeviceRecord) {
    let handled = false
    GlobalEvent.emit('mirrorAuthorization', device, () => {
        handled = true
    })
    if (!handled) Dialog.alertError(t('device.mirrorUnauthorized'))
}

// 连接 WebSocket
const connectWebSocket = async () => {
    try {
        const wsAddress = await $mapi.serve.getAddress()
        const token = await $mapi.serve.getToken()

        if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
            return
        }

        // 添加查询参数标识为 Render 客户端
        const wsUrl = `${wsAddress}/server?type=Render&token=${encodeURIComponent(token)}`
        ws = new WebSocket(wsUrl)

        ws.onopen = () => {
            console.log('WebSocket connected to server as Render client')
            wsReconnectAttempts = 0
            localServiceIssue.value = undefined
        }

        ws.onmessage = (event) => {
            // console.log('WebSocket message received:', event.data);
            try {
                const data = JSON.parse(event.data)

                if (data.type === 'DeviceConnect') {
                    console.log('Device connected:', data.deviceId)
                    refreshFromEvent()
                    return
                }

                if (data.type === 'DeviceDisconnect') {
                    console.log('Device disconnected:', data.deviceId)
                    refreshFromEvent()
                    return
                }

                if (data.type === 'DevicePreview') {
                    const {deviceId, data: previewData} = data
                    const device = deviceStore().records.find((r) => r.id === deviceId)
                    const runtime = deviceRuntime.value.get(deviceId)
                    if (device && runtime?.connection && runtime.previewImage === 'yes' && previewData) {
                        device.screenshot = previewData
                        runtime.previewUpdatedAt = Date.now()
                        runtime.previewError = ''
                    }
                    return
                }

                if (data.type === 'DevicePanelButtonClick') {
                    const store = deviceStore()
                    const device = store.records.find((item) => item.id === data.deviceId)
                    if (device) store.panelAction(device, data.data.id, 'native', data.data.mirrorId)
                    return
                }

                if (data.type === 'DeviceStatus') {
                    return
                }

                console.log('WebSocket message:', data)
            } catch (error) {
                console.error('WebSocket message parse error:', error)
            }
        }

        ws.onclose = () => {
            console.log('WebSocket disconnected, will retry...')
            ws = null

            // 自动重连
            if (wsReconnectAttempts < wsMaxReconnectAttempts) {
                wsReconnectAttempts++
                const delay = Math.min(wsReconnectDelay * wsReconnectAttempts, 30000) // 最长30秒
                console.log(
                    `WebSocket reconnecting in ${delay}ms (attempt ${wsReconnectAttempts}/${wsMaxReconnectAttempts})`,
                )
                wsReconnectTimer = setTimeout(() => {
                    connectWebSocket()
                }, delay)
            } else {
                console.error('WebSocket max reconnection attempts reached')
            }
        }

        ws.onerror = (error) => {
            localServiceIssue.value = {issue: 'unavailable', detail: wsAddress}
            console.error('WebSocket error:', error)
        }
    } catch (error) {
        localServiceIssue.value = {issue: hostIssue(error), detail: String(error)}
        console.error('Failed to connect WebSocket:', error)
    }
}

/** 诊断复检等到本地连接完成握手后再读取故障状态，启动阶段仍允许异步连接。 */
async function retryLocalService() {
    await connectWebSocket()
    const socket = ws
    if (!socket || socket.readyState !== WebSocket.CONNECTING) return
    await new Promise<void>((resolve) => {
        const finish = () => {
            clearTimeout(timeout)
            socket.removeEventListener('open', finish)
            socket.removeEventListener('close', finish)
            socket.removeEventListener('error', finish)
            resolve()
        }
        const timeout = setTimeout(finish, 5000)
        socket.addEventListener('open', finish)
        socket.addEventListener('close', finish)
        socket.addEventListener('error', finish)
    })
}

// 断开 WebSocket
const disconnectWebSocket = () => {
    if (wsReconnectTimer) {
        clearTimeout(wsReconnectTimer)
        wsReconnectTimer = null
    }
    if (ws) {
        ws.close()
        ws = null
    }
}

// startDeviceManage 串行排队执行：多台设备同时启动会并发抢占 adb reverse 端口，
// 导致大部分 DeviceManage 启动失败（scrcpy 报 "adb reverse returned with value 1"）。
// 通过链式队列 + 固定间隔错峰启动，并在失败后自动重试。
const startDeviceManage = async (deviceId: string) => {
    const task = deviceManageStartChain
        .catch(() => {})
        .then(() => new Promise<void>((resolve) => setTimeout(resolve, 400)))
        .then(async () => {
            await doStartDeviceManage(deviceId)
        })
    deviceManageStartChain = task
    await task
}

// DeviceManage 启动失败后自动重试（设备仍保持连接且未被主动停止时）。
// 采用指数退避：3s → 6s → 12s → ... 上限 60s；连续失败达到上限后停止，
// 等设备重新连接或投屏结束再恢复，避免每 3 秒 push 一次 scrcpy-server 的重试风暴。
const deviceManageRetryCount = new Map<string, number>()
// 取出并清除预览进程的启动时间，返回本次存活时长（毫秒）
const takeDeviceManageUptime = (deviceId: string): number => {
    const startedAt = deviceManageStartedAt.get(deviceId) || 0
    deviceManageStartedAt.delete(deviceId)
    return startedAt ? Date.now() - startedAt : 0
}
const hasActiveMirror = (deviceId: string) => {
    if (mirrorLaunchInFlight.get(deviceId)?.starting) {
        return true
    }
    const runtime = deviceRuntime.value?.get(deviceId)
    // 进程已经结束但运行态还没清掉时不算在投屏，否则预览进程永远起不来
    return !!runtime && (isControllerRunning(runtime.mirrorController) || (runtime.appMirrors?.length || 0) > 0)
}
// uptime：本次进程存活时长；稳定运行过一段时间才重置失败计数
const scheduleDeviceManageRetry = (deviceId: string, uptime: number = 0) => {
    // 投屏期间不需要预览进程（投屏进程自己发预览），也不再重试，避免两个编码器互抢
    if (hasActiveMirror(deviceId)) {
        return
    }
    if (uptime >= DEVICE_MANAGE_STABLE_MS) {
        deviceManageRetryCount.delete(deviceId)
    }
    const count = deviceManageRetryCount.get(deviceId) || 0
    if (count >= DEVICE_MANAGE_MAX_RETRY) {
        window.$mapi.log.error('DeviceManage retry limit reached', {deviceId, count})
        return
    }
    const delay = Math.min(3000 * Math.pow(2, count), 60000)
    deviceManageRetryCount.set(deviceId, count + 1)
    setTimeout(() => {
        if (!deviceManageStopped.has(deviceId)) {
            const device = deviceStore().records.find((r) => r.id === deviceId)
            if (device && device.status === EnumDeviceStatus.CONNECTED && !hasActiveMirror(deviceId)) {
                startDeviceManage(deviceId)
            }
        }
    }, delay)
}

// 投屏结束后恢复预览进程；同一设备同时只保留一个 scrcpy 进程
const restoreDeviceManage = (deviceId: string) => {
    const tryRestore = (attempt: number) => {
        const device = deviceStore().records.find((r) => r.id === deviceId)
        if (!device || device.status !== EnumDeviceStatus.CONNECTED || !shouldStartDeviceManage(device)) {
            return
        }
        if (deviceControllers.has(deviceId)) {
            return
        }
        if (hasActiveMirror(deviceId)) {
            // 可能正处于新一次投屏的启动窗口，稍后再确认
            if (attempt < 3) {
                setTimeout(() => tryRestore(attempt + 1), 800)
            }
            return
        }
        startDeviceManage(deviceId)
    }
    setTimeout(() => tryRestore(0), 1000)
}

// 启动 debug_manage（管理模式：预览+无视频音频播放）
const doStartDeviceManage = async (deviceId: string) => {
    // 预览排队期间可能已经断开、启动了投屏，或被另一个恢复请求抢先启动。
    const canStart = () =>
        deviceRuntime.value.get(deviceId)?.status === EnumDeviceStatus.CONNECTED && !hasActiveMirror(deviceId)
    if (!canStart() || previewSessions.has(deviceId)) return
    const session = Symbol()
    previewSessions.set(deviceId, session)
    const isCurrent = () => previewSessions.get(deviceId) === session
    deviceManageStopped.delete(deviceId)
    try {
        if (!(await scrcpyCapabilities())?.linkAndroid) {
            if (isCurrent()) previewSessions.delete(deviceId)
            return
        }
        const wsAddress = await $mapi.serve.getAddress()
        const token = await $mapi.serve.getToken()
        if (!isCurrent()) return
        if (!canStart()) {
            previewSessions.delete(deviceId)
            return
        }

        const wsUrl = `${wsAddress}/server?type=DeviceManage&deviceId=${deviceId}`
        const controller = await $mapi.scrcpy.spawnShell(
            [
                // "-V","debug",
                '--serial',
                deviceId,
                '--linkandroid-server',
                wsUrl,
                '--linkandroid-preview-interval',
                '1000',
                '--linkandroid-preview-ratio',
                '30',
                '--no-video-playback',
                '--no-audio-playback',
                '--linkandroid-skip-taskbar',
            ],
            {
                env: {
                    LINKANDROID_WS_TOKEN: token,
                },
                stdout: (data: string) => {
                    window.$mapi.log.info('Render.DeviceManage.stdout', {deviceId, data})
                },
                stderr: (data: string) => {
                    window.$mapi.log.info('Render.DeviceManage.stderr', {deviceId, data})
                },
                success: (process: any) => {
                    if (!isCurrent()) return
                    previewSessions.delete(deviceId)
                    // Windows 下 scrcpy 启动失败（adb reverse 冲突/连接失败）以
                    // exitCode=1 退出，App.spawnShell 会把它当作"成功"，这里手动
                    // 识别非 0 退出码并触发自动重试
                    const exitCode = process?.exitCode
                    const uptime = takeDeviceManageUptime(deviceId)
                    window.$mapi.log.info('Render.DeviceManage.success', {deviceId, exitCode, uptime})
                    deviceControllers.delete(deviceId)
                    if (exitCode !== 0 && exitCode !== null && exitCode !== undefined) {
                        window.$mapi.log.error('DeviceManage exited abnormally, will retry', {
                            deviceId,
                            exitCode,
                            uptime,
                        })
                        scheduleDeviceManageRetry(deviceId, uptime)
                    }
                },
                error: (msg: string, exitCode: number) => {
                    if (!isCurrent()) return
                    previewSessions.delete(deviceId)
                    const uptime = takeDeviceManageUptime(deviceId)
                    window.$mapi.log.error('Render.DeviceManage.error', {deviceId, msg, exitCode, uptime})
                    deviceControllers.delete(deviceId)
                    scheduleDeviceManageRetry(deviceId, uptime)
                },
            },
        )
        if (!isCurrent() || !canStart()) {
            if (isCurrent()) previewSessions.delete(deviceId)
            controller.stop()
            return
        }
        deviceControllers.set(deviceId, controller)
        // 记录本次启动时间：只有稳定运行一段时间后才重置失败计数，
        // 避免「spawn 成功 → 秒退 → 计数清零 → 3 秒后再试」的无限循环
        deviceManageStartedAt.set(deviceId, Date.now())
    } catch (error) {
        if (!isCurrent()) return
        previewSessions.delete(deviceId)
        window.$mapi.log.error('Failed to start debug_manage:', {deviceId, error})
        if (!deviceManageStopped.has(deviceId)) {
            scheduleDeviceManageRetry(deviceId)
        }
    }
}

const stopDeviceManage = async (deviceId: string) => {
    previewSessions.delete(deviceId)
    // 标记为主动停止，避免强杀进程后的非 0 退出码触发自动重试
    deviceManageStopped.add(deviceId)
    // 重置失败重试计数，避免后续重连后沿用旧的退避间隔
    deviceManageRetryCount.delete(deviceId)
    deviceManageStartedAt.delete(deviceId)
    const controller = deviceControllers.get(deviceId)
    if (controller) {
        try {
            controller.stop()
        } catch (error) {
            console.error('Failed to stop debug_manage:', deviceId, error)
        }
        deviceControllers.delete(deviceId)
    }
}

// 预览只保留在内存中，避免设备改名等操作把手机画面一并写入配置。
const savedRecords = (records: DeviceRecord[]) =>
    cloneDeep(records.map(({runtime, status, screenshot, ...record}) => record))

/** 同 IP 端口变更才延续自动化目标。项目迁移放在最后，前面的文件写入失败时可按原值恢复。 */
async function saveNetworkChange(oldId: string, newId: string, records: DeviceRecord[], groups: DeviceGroup[]) {
    const previous = await $mapi.storage.read('device', {})
    const sameHost = parseIPPort(oldId).ip === parseIPPort(newId).ip
    const saved = await $mapi.config.get(SHORTCUT_CONFIG_KEY, [])
    const shortcuts: Array<{deviceId?: string}> = Array.isArray(saved) ? saved : []
    if (shortcuts.some((item) => item.deviceId === newId)) throw new Error(t('device.addressConflict'))
    const moveKeys = sameHost && shortcuts.some((item) => item.deviceId === oldId)
    const rollback: Array<() => Promise<unknown>> = []
    try {
        rollback.push(() => $mapi.storage.write('device', previous))
        await $mapi.storage.write('device', {...previous, records: savedRecords(records), groups: cloneDeep(groups)})
        if (moveKeys) {
            const next = shortcuts.map((item) => (item.deviceId === oldId ? {...item, deviceId: newId} : item))
            rollback.push(() => $mapi.config.set(SHORTCUT_CONFIG_KEY, shortcuts))
            await $mapi.config.set(SHORTCUT_CONFIG_KEY, next)
        }
        if (sameHost) await $mapi.project.moveDeviceTargets(oldId, newId)
    } catch (error) {
        for (const restore of rollback.reverse()) {
            await restore().catch((reason) => window.$mapi.log.error('Device.restoreNetwork', String(reason)))
        }
        throw error
    }
    if (moveKeys) {
        await $mapi.serve
            .shortcutsSync()
            .catch((error) => window.$mapi.log.error('Device.shortcutsSync', String(error)))
    }
}

export const deviceStore = defineStore('device', {
    state: () => ({
        records: [] as DeviceRecord[],
        groups: [] as DeviceGroup[],
    }),
    actions: {
        async init() {
            await $mapi.storage.get('device', 'records', []).then((records) => {
                records.forEach((record: DeviceRecord) => {
                    record.status = createDeviceStatus(record)
                    record.runtime = getDeviceRuntime(record)
                    if (!isSeedConnectedDevice(record)) record.screenshot = null
                    record.setting = record.setting || getEmptySetting()
                })
                this.records = records
            })

            await this.loadGroups()

            // 首次连接与诊断共用资源和端口检查，失败后仍允许打开设备页复检。
            void inspectStartup()
            await connectWebSocket()
            await this.refresh().catch((error) => $mapi.log.error('Device.init', String(error)))
            if (!tailTimer) {
                tailTimer = setInterval(() => void this.reconnectTailscale(), 30000)
                void this.reconnectTailscale()
            }
            setTimeout(() => void this.startWatch(), 2000)
        },
        async reconnectTailscale() {
            if (checkingTail || networkChange) return
            const pending = this.records.filter((record) =>
                record.tailscaleNodeId && record.status === EnumDeviceStatus.DISCONNECTED && isIPWithPort(record.id),
            )
            if (!pending.length) return
            checkingTail = true
            try {
                const peers = await $mapi.adb.tailscaleDevices()
                for (const record of pending) {
                    const id = record.id
                    const node = record.tailscaleNodeId
                    const current = () => !networkChange && this.records.includes(record) && record.id === id &&
                        record.tailscaleNodeId === node && record.status === EnumDeviceStatus.DISCONNECTED
                    if (!node || !current() || record.runtime?.adbState === 'unauthorized') continue
                    const {ip, port} = parseIPPort(id)
                    if (!peers.some((peer) => peer.id === node && peer.ip === ip && peer.online)) {
                        tailAttempts.delete(id)
                        continue
                    }
                    const attempts = tailAttempts.get(id) || 0
                    if (attempts >= 3) continue
                    tailAttempts.set(id, attempts + 1)
                    try {
                        await $mapi.adb.connect(ip, port)
                    } catch {
                        // 以最新 ADB 枚举结果为准，避免晚到的连接成功被判为失败。
                    }
                    await this.refresh()
                    if (current() && attempts === 2) Dialog.tipError(t('device.tailRetryFailed', {address: id}))
                }
            } catch {
                // 本机 Tailscale 暂不可用时等待下一轮。
            } finally {
                checkingTail = false
            }
        },
        async startWatch() {
            if (tracking) return
            tracking = true
            try {
                await $mapi.adb.watch((event, data) => {
                    if (event === 'error' || event === 'end') {
                        tracking = false
                        enumerationIssue.value = {issue: hostIssue(data), detail: String(data || 'ADB tracker')}
                    } else refreshFromEvent()
                })
            } catch (error) {
                tracking = false
                enumerationIssue.value = {issue: hostIssue(error), detail: String(error)}
            }
        },
        async retryConnectionServices() {
            if (localServiceIssue.value) await retryLocalService()
            try {
                await this.refresh()
                await this.startWatch()
            } catch (error) {
                enumerationIssue.value = {issue: hostIssue(error), detail: String(error)}
            }
        },
        restoreConnection(id: string) {
            removedTransports.delete(id)
        },
        async connectedDevices(): Promise<DeviceRecord[]> {
            const res = await $mapi.adb.devices()
            const data: DeviceRecord[] = []
            liveTransports = new Map((res || []).map((row: DeviceRecord['raw']) => [row.id, adbTransport(row)]))
            for (const [id, transport] of removedTransports) {
                if (!liveTransports.has(id) || liveTransports.get(id) !== transport) removedTransports.delete(id)
            }
            for (const d of res || []) {
                if (removedTransports.has(d.id)) continue
                data.push({
                    id: d.id,
                    type: isIPWithPort(d.id) || isAdbMdns(d.id) ? EnumDeviceType.WIFI : EnumDeviceType.USB,
                    name: d.model?.replace(/^model:/, '') || d.id,
                    raw: d,
                    status: createDeviceStatus(d),
                    runtime: getDeviceRuntime(d),
                    screenshot: d.screenshot || null,
                    setting: getEmptySetting(),
                })
            }
            return data
        },
        // 枚举期间收到的授权或拔线通知可能比当前快照更新。合并成一次后续刷新，
        // 所有调用者都等到最新一轮结束，避免并发枚举乱序写回。
        async refresh() {
            if (networkChange) await networkChange.catch(() => {})
            refreshRequested = true
            if (refreshChain) return refreshChain
            const drain = async () => {
                try {
                    while (refreshRequested) {
                        refreshRequested = false
                        try {
                            await this.doRefresh()
                        } catch (error) {
                            if (!refreshRequested) throw error
                        }
                    }
                } finally {
                    refreshChain = null
                }
            }
            // 先登记本轮 Promise，枚举入口同步触发的 watch 也能复用它。
            refreshChain = Promise.resolve().then(drain)
            return refreshChain
        },
        async doRefresh() {
            let connectedDevices: DeviceRecord[] = []
            try {
                connectedDevices = await this.connectedDevices()
                enumerationIssue.value = connectedDevices.some((item) => item.raw.type === 'no')
                    ? {issue: 'permission', detail: 'ADB · no permissions'} : undefined
            } catch (e) {
                enumerationIssue.value = {issue: hostIssue(e), detail: String(e)}
                if (!this.records.some((record) => isSeedConnectedDevice(record))) {
                    throw e
                }
            }
            await resolveWireless(connectedDevices)
            // 刷新时先确定设备和线路归属，再创建运行态和持久化记录。所有页面共用 records。
            const {profiles, changed: identityChanged} = wirelessProfiles(this.records, connectedDevices, routeInUse)
            const current = new Set(this.records)
            const next = new Set(profiles)
            let changed = identityChanged || current.size !== next.size
            for (const record of this.records) {
                if (next.has(record)) continue
                this.stopAllMirrors(record)
                clearMirrorHost(record.id)
                stopDeviceManage(record.id)
                deleteDeviceRuntime(record)
                tailAttempts.delete(record.id)
                changed = true
            }
            for (const record of profiles) {
                if (current.has(record)) continue
                record.status = createDeviceStatus(record)
                record.runtime = getDeviceRuntime(record)
                record.setting ||= getEmptySetting()
                record.screenshot = null
                changed = true
            }
            if (changed) this.records = profiles
            // 设置已连接的设备状态
            // adb 会把 offline / unauthorized / recovery 等条目也列出来，这些设备无法正常使用
            //（预览进程必然启动失败），只把真正就绪的设备当作已连接，其余按已断开展示
            const discovered = new Map(connectedDevices.map((device) => [device.id, device]))
            for (const record of this.records) {
                const runtime = getDeviceRuntime(record)
                const live = discovered.get(record.id)
                // 授权状态只属于本轮枚举，拔线后立即清除，避免沿用旧配置里的状态。
                runtime.value.adbState = live?.raw.type
                if (live && !isSeedConnectedDevice(record)) {
                    if (record.type !== live.type) {
                        record.type = live.type
                        changed = true
                    }
                    // 修复旧版按错位列生成的默认名称，保留用户设置的别名。
                    const shiftedName = record.name === record.raw?.model && record.name?.startsWith('device:')
                    if (live.raw.model && (record.name === record.id || shiftedName)) {
                        record.name = live.name
                        changed = true
                    }
                    // 部分旧记录只有 id 和别名，首次发现时补齐原始设备信息。
                    record.raw ||= {id: record.id}
                    if (toRaw(record.raw) === live.raw) record.raw = {...record.raw}
                    // 设备授权前后的列数不同，合并前清理上一轮前移的传输编号。
                    for (const key of ['path', 'product', 'model', 'device', 'transportId']) {
                        if (/^transport_id:\d+$/.test(String(record.raw[key]))) delete record.raw[key]
                    }
                    Object.assign(record.raw, live.raw, {type: live.raw.type})
                }
                if ((live && isAdbDeviceReady(live)) || isSeedConnectedDevice(record)) {
                    tailAttempts.delete(record.id)
                    if (runtime.value.status !== EnumDeviceStatus.CONNECTED) {
                        runtime.value.connection = {capturing: false}
                        runtime.value.status = EnumDeviceStatus.CONNECTED
                        changed = true

                        // 自动启动 debug_manage
                        if (shouldStartDeviceManage(record)) {
                            // 设备重新连接后清除停止标记，允许自动重启
                            deviceManageStopped.delete(record.id)
                            startDeviceManage(record.id)
                        }

                        // 连接自动投屏
                        if (!awaitingAuthorization(record)) this.doAutoMirror(record).then()
                    }
                } else {
                    if (runtime.value.status !== EnumDeviceStatus.DISCONNECTED) {
                        runtime.value.connection = undefined
                        runtime.value.status = EnumDeviceStatus.DISCONNECTED
                        runtime.value.previewLoading = false
                        runtime.value.previewUpdatedAt = undefined
                        runtime.value.previewError = ''
                        record.screenshot = null
                        changed = true

                        // 设备已经不可用：投屏 / 应用投屏 / 摄像头进程不可能继续工作，
                        // 立即收尾并清空运行态，避免进程没退出或结束回调丢失时卡片一直显示「投屏中」
                        this.stopAllMirrors(record)

                        // 停止 debug_manage
                        stopDeviceManage(record.id)
                    }
                }
            }
            // 将已连接的设备排在前面。只有内容/状态真的变化时才重排：
            // 每次 refresh 都排序会让两台在线设备互相插到对方前面，界面不断换位（闪烁）。
            // 比较器也必须保持一致（两台都在线时返回 0），否则排序结果每次都会翻转。
            if (changed) {
                this.records.sort((a, b) => {
                    const aOnline = a.status === EnumDeviceStatus.CONNECTED
                    const bOnline = b.status === EnumDeviceStatus.CONNECTED
                    if (aOnline !== bOnline) {
                        return aOnline ? -1 : 1
                    }
                    if (a.id && b.id && a.id !== b.id) {
                        return a.id < b.id ? -1 : 1
                    }
                    return 0
                })
            }
            // 更新并保存
            if (changed) {
                await this.sync()
            }
        },
        async delete(device: DeviceRecord, validate: () => void) {
            if (networkChange) throw new Error(t('device.deleteChanged'))
            const remove = async () => {
                await refreshChain
                const previous = await $mapi.storage.read('device', {})
                validate()
                if (!this.records.includes(device)) throw new Error(t('device.deleteChanged'))
                const ids = new Set([device.id, ...(device.wirelessRoutes || []).map((route) => route.id)])
                const records = this.records.filter((record) => record !== device)
                const groups = this.groups.map((group) => ({
                    ...group,
                    deviceIds: group.deviceIds.filter((id) => !ids.has(id)),
                }))
                // 设备和分组同次落盘。失败时保留卡片和控制器，恢复存储层的内存缓存。
                try {
                    await $mapi.storage.write('device', {...previous, records: savedRecords(records), groups})
                } catch (error) {
                    await $mapi.storage.write('device', previous).catch((reason) => $mapi.log.error('Device.restore', String(reason)))
                    throw error
                }
                for (const id of ids) {
                    if (liveTransports.has(id)) removedTransports.set(id, liveTransports.get(id))
                    tailAttempts.delete(id)
                }
                this.stopAllMirrors(device)
                clearMirrorHost(device.id)
                stopDeviceManage(device.id)
                deleteDeviceRuntime(device)
                this.groups = groups
                this.records = records
            }
            networkChange = remove()
            try {
                await networkChange
            } finally {
                networkChange = null
            }
        },
        async edit(device: DeviceRecord, update: Partial<DeviceRecord>, sync: boolean = true) {
            const record = this.records.find((record) => record.id === device.id)
            if (!record) {
                return
            }
            Object.assign(record, update)
            if (sync) {
                await this.sync()
            }
        },
        async updateSetting(id: string, setting: Partial<DeviceSetting>) {
            const record = this.records.find((record) => record.id === id)
            if (!record) {
                return
            }
            const previous = record.setting
            const updated = Object.assign({}, previous, setting)
            record.setting = updated
            updateDeviceRuntime(record)
            try {
                await this.sync()
            } catch (error) {
                // 写入失败时仅撤回本次修改，保留后续设置窗口已经提交的新值。
                if (toRaw(record.setting) === updated && record.id === id && this.records.includes(record)) {
                    record.setting = previous
                    updateDeviceRuntime(record)
                }
                throw error
            }
        },
        async updateNetworkPort(device: DeviceRecord, host: string, port: number, settings?: Partial<DeviceSetting>) {
            if (device.type !== EnumDeviceType.WIFI || !isIPWithPort(device.id)) return
            const oldId = device.id
            const newId = `${host}:${port}`
            if (!isIPWithPort(newId)) throw new Error(t('device.addressInvalid'))
            if (networkChange || !this.records.includes(device)) throw new Error(t('device.addressChanged'))
            if (newId === oldId) {
                if (settings) await this.updateSetting(oldId, settings)
                return
            }

            const change = async () => {
                await refreshChain
                if (this.records.some((item) => item.id === newId || item.wirelessRoutes?.some((route) => route.id === newId))) {
                    throw new Error(t('device.addressConflict'))
                }
                if (!this.records.includes(device) || device.id !== oldId) throw new Error(t('device.addressChanged'))
                const old = parseIPPort(oldId)
                const wasOnline = device.status === EnumDeviceStatus.CONNECTED
                if (this.runtimeOf(device).adbState || wasOnline) {
                    await $mapi.adb.disconnect(old.ip, old.port)
                }
                if (!this.records.includes(device)) throw new Error(t('device.addressChanged'))
                this.stopAllMirrors(device)
                clearMirrorHost(oldId)
                await stopDeviceManage(oldId)
                const updated = {
                    id: newId,
                    tailscaleNodeId: undefined,
                    raw: {...device.raw, id: newId, type: undefined},
                    setting: {...device.setting, ...settings},
                    screenshot: null,
                }
                const groups = this.groups.map((group) => ({
                    ...group,
                    deviceIds: [...new Set(group.deviceIds.map((id) => (id === oldId ? newId : id)))],
                }))
                const records = this.records.map((item) => (item.id === oldId ? {...item, ...updated} : item))
                try {
                    await saveNetworkChange(oldId, newId, records, groups)
                } catch (error) {
                    // 落盘失败时恢复原连接，后续枚举按真实状态重建预览。
                    if (wasOnline) {
                        const runtime = this.runtimeOf(device)
                        runtime.connection = undefined
                        runtime.status = EnumDeviceStatus.DISCONNECTED
                        device.screenshot = null
                        await $mapi.adb
                            .connect(old.ip, old.port)
                            .catch((reason) => window.$mapi.log.error('Device.reconnectOriginal', String(reason)))
                    }
                    throw error
                }
                // 旧窗口仍可能回调，重新建立按地址取值的 computed，避免迁移控制器。
                deleteDeviceRuntime(device)
                Object.assign(device, updated)
                device.status = createDeviceStatus(device)
                device.runtime = getDeviceRuntime(device)
                this.groups = groups
                await $mapi.adb.connect(host, port)
            }
            networkChange = change()
            try {
                await networkChange
            } finally {
                networkChange = null
                // 连接失败也按实际枚举展示，保留新地址供用户重试。
                await this.refresh()
            }
        },
        async sync() {
            await $mapi.storage.set('device', 'records', savedRecords(this.records))
        },
        /** 官方客户端没有预览推送。只取主屏缩略图，断线或新推送到达后丢弃迟到的结果。 */
        async refreshPreview(device: DeviceRecord, visible: () => boolean = () => true): Promise<boolean> {
            const id = device.id
            const runtime = deviceRuntime.value.get(id)
            const connection = runtime?.connection
            if (!runtime || !connection || runtime.previewLoading || isSeedConnectedDevice(device)) return false
            const current = () =>
                visible() && device.id === id && this.records.includes(device) && deviceRuntime.value.get(id) === runtime &&
                runtime.connection === connection && runtime.status === EnumDeviceStatus.CONNECTED &&
                runtime.previewImage === 'yes'
            if (!current()) return false
            runtime.previewLoading = true
            const timestamp = runtime.previewUpdatedAt
            // 超时只会结束 Promise.race，底层 ADB 仍可能返回一张大图。
            let finished = false
            const needed = () => !finished && current() && timestamp === runtime.previewUpdatedAt
            let timer: ReturnType<typeof setTimeout> | undefined
            try {
                const timeout = new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(new Error('ProcessTimeout')), 10000)
                })
                const capture = $mapi.adb.screencap(id).then((png) => encodeDevicePreview(png, needed))
                const frame = await Promise.race([capture, timeout])
                if (!current()) return false
                if (timestamp !== runtime.previewUpdatedAt) return true
                if (!frame) return false
                device.screenshot = frame
                runtime.previewUpdatedAt = Date.now()
                runtime.previewError = ''
                return true
            } catch (error) {
                if (current() && timestamp === runtime.previewUpdatedAt) {
                    device.screenshot = null
                    runtime.previewUpdatedAt = undefined
                    runtime.previewError = String(error).includes('ProcessTimeout')
                        ? t('deviceTool.timeout')
                        : t('device.preview.screenshotNotAvailable')
                }
                return false
            } finally {
                finished = true
                clearTimeout(timer)
                if (runtime.connection === connection) runtime.previewLoading = false
            }
        },
        async doTop(index: number) {
            const record = this.records[index]
            this.records.splice(index, 1)
            this.records.unshift(record)
            await this.sync()
        },
        // 应用投屏：保存最后一次选择，并在独立虚拟屏中启动该应用（可与主投屏、其他应用同时投屏）
        async doMirrorApp(
            device: DeviceRecord,
            option: {appPackage: string; appName?: string; appDisplaySize?: string; appDisplayDpi?: string},
        ) {
            if (!option.appPackage) {
                throw new Error('AppPackageRequired')
            }
            const runtime = getDeviceRuntime(device)
            if (runtime.value.status !== EnumDeviceStatus.CONNECTED) {
                throw new Error('DeviceNotConnected')
            }
            if (runtime.value.appMirrors.some((m) => m.package === option.appPackage)) {
                throw new Error(t('device.mirrorAppExists'))
            }
            // 保存设置期间也允许停止。按条目身份区分同包名的不同启动请求。
            const deviceId = device.id
            const entry: AppMirror = {
                package: option.appPackage,
                name: option.appName || option.appPackage,
                controller: null,
            }
            runtime.value.appMirrors.push(entry)
            const isCurrent = () => deviceRuntime.value.get(deviceId)?.appMirrors.includes(entry)
            try {
                await this.updateSetting(deviceId, {
                    appPackage: option.appPackage,
                    appDisplaySize: option.appDisplaySize || '',
                    appDisplayDpi: option.appDisplayDpi || '',
                })
                if (!isCurrent()) return
                await this.startMirror(device, {appPackage: option.appPackage, entry})
            } catch (error) {
                if (!isCurrent()) return
                runtime.value.appMirrors = runtime.value.appMirrors.filter((m) => toRaw(m) !== entry)
                this.releaseMirrorPower(device)
                restoreDeviceManage(deviceId)
                throw error
            }
        },
        // 停止单个应用投屏（被投屏应用由投屏退出流程自动结束）
        stopAppMirror(device: DeviceRecord, appPackage: string) {
            const runtime = getDeviceRuntime(device).value
            const entry = runtime.appMirrors.find((m) => m.package === appPackage)
            if (!entry) {
                return
            }
            if (!entry.controller) {
                runtime.appMirrors = runtime.appMirrors.filter((m) => m.package !== appPackage)
                this.releaseMirrorPower(device)
                restoreDeviceManage(device.id)
                return
            }
            try {
                entry.controller.stop()
            } catch (e) {}
        },
        // 所有投屏都结束时才恢复电脑休眠行为
        releaseMirrorPower(_device: DeviceRecord) {
            // 主进程的休眠阻止器由所有设备共享。
            for (const runtime of deviceRuntime.value.values()) {
                if (runtime.mirrorController || runtime.appMirrors.length) return
            }
            $mapi.power.stop()
        },
        // 停止并清空该设备的全部投屏进程（主投屏 / 应用投屏 / 摄像头）
        stopAllMirrors(device: DeviceRecord) {
            mirrorLaunchInFlight.delete(device.id)
            const runtime = getDeviceRuntime(device).value
            runtime.mirrorStarting = false
            runtime.mirrorError = ''
            const hasAny = !!(runtime.mirrorController || runtime.cameraController || runtime.appMirrors?.length)
            if (!hasAny) {
                return
            }
            const controllers: (ShellController | null)[] = [
                runtime.mirrorController,
                runtime.cameraController,
                ...(runtime.appMirrors || []).map((m) => m.controller),
            ]
            offlineMirrorHost(device.id, runtime.mirrorController?.mirrorId)
            runtime.mirrorController = null
            runtime.windowMode = undefined
            runtime.windowModePending = false
            runtime.cameraController = null
            runtime.appMirrors = []
            controllers.forEach((controller) => {
                try {
                    controller?.stop()
                } catch (e) {}
            })
            this.releaseMirrorPower(device)
        },
        // 供界面判断是否真的在投屏：控制器还在但进程已经结束（结束回调丢失）的不算
        isMirroring(device: DeviceRecord): boolean {
            return isControllerRunning(getDeviceRuntime(device).value.mirrorController)
        },
        // 供组件读取设备运行态（含主投屏与应用投屏列表）
        runtimeOf(device: DeviceRecord): DeviceRuntime {
            return getDeviceRuntime(device).value
        },
        async panelAction(
            device: DeviceRecord,
            action: string,
            source: 'card' | 'native' = 'card',
            mirrorId?: string,
        ) {
            const id = device.id
            const connection = device.runtime?.connection
            // 原生客户端可能同时打开主屏和多个独立应用，按启动时生成的 ID 定位窗口。
            const findApp = () => device.runtime?.appMirrors.find((item) => item.controller?.mirrorId === mirrorId)
            const appMirror: AppMirror | undefined = mirrorId ? findApp() : undefined
            const lookup = () => toRaw(appMirror ? findApp()?.controller : device.runtime?.mirrorController)
            const controller = mirrorId ? lookup() : undefined
            if (mirrorId && controller?.mirrorId !== mirrorId) return
            const current = () =>
                (!mirrorId || (lookup() === controller && isControllerRunning(controller))) &&
                this.records.includes(device) &&
                device.id === id &&
                device.status === EnumDeviceStatus.CONNECTED &&
                device.runtime?.connection === connection
            if (!connection || !current()) {
                Dialog.tipError(t('device.notConnected'))
                return
            }
            try {
                if (action === 'mirror_audio') {
                    if (!controller?.audioArgs) return
                    if (source === 'native') await window.$mapi.app.windowOpen('main')
                    if (current()) audioSession.value = {device, controller}
                    return
                }
                const capture = ['screenshot_copy', 'screenshot_save', 'screenshot_edit'].includes(action)
                const ambiguous = source === 'native' && !mirrorId && device.runtime?.appMirrors.length
                if ((capture || action === 'record_toggle') && ambiguous) {
                    throw new Error(t('device.captureSelectMirror'))
                }
                if (action === 'record_toggle') {
                    if (appMirror) throw new Error(t('panel.recordMainOnly'))
                    await toggleDeviceRecording(device)
                    return
                }
                if (action === 'clipboard_paste') {
                    // 普通 Ctrl+V 仍由客户端处理。映射到粘贴动作的其他按键需要显式传递文字。
                    await pasteToDevice(device, current, async (text) => {
                        if (!mirrorId || !current()) return
                        const sent = controller?.pasteMirrorText
                            ? await controller.pasteMirrorText(text)
                            : await $mapi.serve.pasteText(id, mirrorId, text)
                        if (!sent) {
                            throw new Error(t('panel.pasteTargetUnavailable'))
                        }
                    })
                    return
                }
                if (capture && appMirror && !controller?.captureFrame) {
                    throw new Error(t('device.captureAppUnavailable'))
                }
                await runPanelAction(id, action, connection, current, source, controller?.captureFrame)
            } catch (error) {
                if (current()) Dialog.tipError(mapError(error))
            }
        },
        /** 布局切换沿用当前主屏控制器，断线或重新启动后丢弃旧会话的回执。 */
        async changeMirrorWindow(device: DeviceRecord, action: MirrorWindowAction) {
            const id = device.id
            const runtime = deviceRuntime.value.get(id)
            const controller = toRaw(runtime?.mirrorController)
            if (!runtime || !controller?.setWindowMode) return
            const connection = runtime.connection
            const current = () => {
                // 保存设备设置会重建运行态对象，按连接和进程身份找回最新对象。
                const live = deviceRuntime.value.get(id)
                if (
                    device.id === id &&
                    live?.status === EnumDeviceStatus.CONNECTED &&
                    live.connection === connection &&
                    toRaw(live.mirrorController) === controller &&
                    isControllerRunning(controller)
                ) {
                    return live
                }
            }
            if (!current()) return
            const previousHost = mirrorHosts.get(id)
            const embedding = action === 'merged' || action === 'desktop'
            if (embedding && (!controller.mirrorId || !controller.resizeMirrorHost)) return
            if (action === 'merged' && mergedHost.value && mergedHost.value.deviceId !== id) {
                Dialog.tipError(t('device.windowMode.occupied'))
                return
            }
            const request = (windowRequests.get(controller) || 0) + 1
            windowRequests.set(controller, request)
            runtime.windowModePending = true
            // 合并前占用唯一的主窗区域，下一帧取得实际布局。切换失败时恢复原宿主。
            const target = embedding && controller.mirrorId
                ? {deviceId: id, mirrorId: controller.mirrorId, mode: action, offline: false}
                : undefined
            if (target?.mode === 'merged') mirrorHosts.set(id, target)
            try {
                if (action === 'merged') await nextTick()
                if (!current()) return
                const mode = await controller.setWindowMode(action, action === 'merged' ? mergedRect() : undefined)
                const live = current()
                if (!live) {
                    if (mode === 'desktop' && controller.mirrorId) await $mapi.scrcpy.releaseHost(controller.mirrorId)
                    return
                }
                live.windowMode = mode
                if (previousHost?.offline && previousHost.mirrorId !== controller.mirrorId && previousHost.mode === 'desktop') {
                    void $mapi.scrcpy.releaseHost(previousHost.mirrorId).catch(() => {})
                }
                if (target) mirrorHosts.set(id, target)
                else if (mode !== 'merged' && mode !== 'desktop') mirrorHosts.delete(id)
            } catch (error) {
                if (target && mirrorHosts.get(id) === target) {
                    if (previousHost) mirrorHosts.set(id, previousHost)
                    else mirrorHosts.delete(id)
                }
                if (!current() || windowRequests.get(controller) !== request) return
                const unavailable = error instanceof Error && error.message === 'unavailable'
                Dialog.tipError(t(unavailable ? 'device.windowMode.unavailable' : 'device.windowMode.failed'))
            } finally {
                const live = current()
                if (live && windowRequests.get(controller) === request) live.windowModePending = false
            }
        },
        /** 旧进程退出后才启动主屏。切到其他连接、已手动重投或断开时，放弃原请求。 */
        async restartMainMirror(device: DeviceRecord, controller: ShellController) {
            const id = device.id
            const runtime = deviceRuntime.value.get(id)
            if (!runtime || toRaw(runtime.mirrorController) !== controller || !isControllerRunning(controller)) return
            const connection = runtime.connection
            controller.stop()
            // 主动终止在 Windows 上通常返回非零退出码，退出回调负责清理控制器。
            await controller.result().catch(() => undefined)
            const live = deviceRuntime.value.get(id)
            if (
                device.id === id &&
                this.records.includes(device) &&
                live?.connection === connection &&
                live?.status === EnumDeviceStatus.CONNECTED &&
                !live.mirrorController
            ) {
                await this.launchMainMirror(device, false)
            }
        },
        async doMirror(device: DeviceRecord) {
            const runtime = getDeviceRuntime(device)
            if (runtime.value.status !== EnumDeviceStatus.CONNECTED) {
                throw new Error('DeviceNotConnected')
            }
            const existing = runtime.value.mirrorController
            if (existing && isControllerRunning(existing)) {
                try {
                    existing.stop()
                    clearMirrorHost(device.id)
                } catch (e) {}
                return
            }
            // 进程已经结束（结束回调丢失 / 事件没送达）：先清掉残留状态再重新拉起，
            // 否则卡片会一直显示「投屏中」，点缩略图只提示「已经在投屏中」
            if (existing) {
                offlineMirrorHost(device.id, existing.mirrorId)
                runtime.value.mirrorController = null
                runtime.value.windowMode = undefined
                runtime.value.windowModePending = false
            }
            await this.launchMainMirror(device, false)
        },
        // 连接自动投屏的判定：单设备设置优先，未设置时回落全局默认
        async shouldAutoMirror(device: DeviceRecord): Promise<boolean> {
            return 'yes' === (await this.settingGet(device, 'autoMirror', 'no'))
        },
        // adb 当前是否真的能看到该设备（界面状态可能滞后于 adb，避免给已拔线的设备拉起进程）
        async deviceOnline(deviceId: string): Promise<boolean> {
            try {
                const list = await $mapi.adb.devices()
                return (list || []).some((d) => d.id === deviceId && isAdbDeviceReady({raw: d}))
            } catch (e) {
                return false
            }
        },
        // 设备连上后按设置自动启动一次主投屏（与手动点击投屏一致）
        async doAutoMirror(device: DeviceRecord) {
            if (window.__TEST_MODE__) {
                return
            }
            const deviceId = device.id
            if (mirrorLaunchInFlight.has(deviceId)) {
                return
            }
            // 进程已经结束但运行态没清掉时不算在投屏，否则自动投屏会被永久挡住
            const runtime = getDeviceRuntime(device).value
            if (isControllerRunning(runtime.mirrorController)) return
            runtime.mirrorController = null
            runtime.windowMode = undefined
            runtime.windowModePending = false
            // 掉线重连会连续触发 refresh，这里限频，避免反复拉起窗口、反复弹提示
            const lastAttempt = autoMirrorLastAttempt.get(deviceId) || 0
            if (Date.now() - lastAttempt < AUTO_MIRROR_MIN_INTERVAL) {
                return
            }
            autoMirrorLastAttempt.set(deviceId, Date.now())
            await this.launchMainMirror(device, true)
        },
        async launchMainMirror(device: DeviceRecord, automatic: boolean) {
            const deviceId = device.id
            if (mirrorLaunchInFlight.has(deviceId)) return
            // 自动投屏读取偏好时允许预览正常启动，避免设置为关闭时丢失排队中的预览。
            const launch = {starting: false, manual: !automatic}
            mirrorLaunchInFlight.set(deviceId, launch)
            const isCurrent = () => mirrorLaunchInFlight.get(deviceId) === launch
            try {
                if (automatic) {
                    if (!(await this.shouldAutoMirror(device)) || !isCurrent()) return
                    if (!(await this.deviceOnline(deviceId)) || !isCurrent()) return
                }
                const runtime = deviceRuntime.value.get(deviceId)
                if (
                    device.id !== deviceId ||
                    runtime?.status !== EnumDeviceStatus.CONNECTED ||
                    runtime.mirrorController
                ) {
                    return
                }
                launch.starting = true
                runtime.mirrorError = ''
                runtime.mirrorStarting = true
                await this.startMirror(device, {launch})
            } catch (error) {
                if (!isCurrent()) return
                getDeviceRuntime(device).value.mirrorError = mapError(error)
                if (!automatic && connectionIssue(error, 'connect') === 'unauthorized') {
                    showAuthorization(device)
                } else {
                    const reason = hostIssue(error)
                    if (reason === 'resource' || reason === 'permission') void inspectStartup()
                    Dialog.tipError(mapError(error))
                }
            } finally {
                if (isCurrent()) {
                    getDeviceRuntime(device).value.mirrorStarting = false
                    mirrorLaunchInFlight.delete(deviceId)
                }
            }
        },
        // 启动一个投屏进程（主投屏 / 应用投屏共用），返回进程控制器
        async startMirror(
            device: DeviceRecord,
            option: {appPackage?: string; entry?: AppMirror; launch?: {starting: boolean; manual: boolean}},
        ): Promise<ShellController | null> {
            const deviceId = device.id
            const loadingTip = Dialog.loadingOn(t('device.mirroring'))
            // 同一设备同时跑「预览 + 投屏」两个 scrcpy 会抢占手机硬件编码器
            //（实测 OPPO Android 10 报 MediaCodec Error 0xfffffff4，并把投屏连接一起拖断），
            // 所以投屏期间停掉预览进程，预览改由投屏进程自己发送
            const session: {controller: ShellController | null} = {controller: null}
            // 进程返回前检查启动标记，返回后按控制器或应用条目判断回调归属。
            const ownsSession = () => {
                const runtime = deviceRuntime.value.get(deviceId)
                if (!runtime || device.id !== deviceId) return false
                if (option.entry) return runtime.appMirrors.includes(option.entry)
                if (session.controller) return toRaw(runtime.mirrorController) === session.controller
                return !!option.launch && mirrorLaunchInFlight.get(deviceId) === option.launch
            }
            // 整个启动流程（含参数读取）都放在 try 里：任何一步抛异常也要关掉加载层、
            // 清掉启动标记、恢复预览进程，否则会留下关不掉的遮罩且预览进程永不恢复
            try {
                if (previewSessions.has(deviceId)) {
                    await stopDeviceManage(deviceId)
                    // 等预览进程真正退出、释放手机端编码器后再启动投屏进程
                    await new Promise((resolve) => setTimeout(resolve, 300))
                }
                // 本地文件页可能缺少 randomUUID，仍用 128 位随机值隔离投屏会话。
                const mirrorId = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),
                    (byte) => byte.toString(16).padStart(2, '0')).join('')
                const args = await this.buildMirrorArgs(device, option, mirrorId)
                const powerSaveBlock = await this.settingGet(device, 'powerSaveBlock', 'yes')

                const appPackage = option?.appPackage || ''
                const mainScreen = !option.entry && !appPackage
                // 自定义几何参数优先。启动偏好在暴露控制器之前读取，防止迟到的默认值覆盖手动选择。
                const customLayout = args.some((arg) =>
                    /^(?:--window-(?:x|y|width|height)|--fullscreen|-f)(?:=|$)/.test(arg),
                )
                const initialMode =
                    mainScreen && !customLayout && $mapi.app.isPlatform('win')
                        ? await this.settingGet(device, 'mirrorWindowMode', 'normal')
                        : 'normal'
                let appLaunched = false
                let active = true
                let stoppedByUser = false

                // 虚拟屏投屏时，应用在关闭投屏后需要结束，避免残留在手机侧
                const cleanupMirroredApp = async () => {
                    if (!appPackage || !appLaunched) return
                    try {
                        await $mapi.adb.shell(deviceId, `am force-stop ${appPackage}`)
                    } catch (e) {
                        $mapi.log.error('Mirror.appForceStop', e as any)
                    }
                }

                // 投屏结束：清理运行态、结束被投屏应用、无其他投屏时恢复电脑休眠与预览进程
                const onMirrorEnd = () => {
                    if (!active || !ownsSession()) return false
                    active = false
                    if (successTimer) clearTimeout(successTimer)
                    cleanupMirroredApp().then()
                    const current = getDeviceRuntime(device).value
                    if (option.entry) {
                        current.appMirrors = current.appMirrors.filter((m) => toRaw(m) !== option.entry)
                    } else {
                        offlineMirrorHost(deviceId, mirrorId)
                        current.mirrorController = null
                        current.windowMode = undefined
                        current.windowModePending = false
                    }
                    this.releaseMirrorPower(device)
                    restoreDeviceManage(deviceId)
                    return true
                }

                let successTimer: ReturnType<typeof setTimeout> | null = null
                let successShown = false
                let unauthorized = false
                const MAX_MIRROR_LOG_LINES = 200
                const logs: string[] = []
                const pushLog = (prefix: string, data: string) => {
                    logs.push(prefix + data)
                    if (logs.length > MAX_MIRROR_LOG_LINES) {
                        logs.splice(0, logs.length - MAX_MIRROR_LOG_LINES)
                    }
                }
                // 弹窗按纯文本渲染，完整命令与日志由 Mirror.error 记录。
                const showMirrorError = (msg: string) => {
                    if (unauthorized) {
                        if (mainScreen && option.launch?.manual) showAuthorization(device)
                        else Dialog.alertError(t('device.mirrorUnauthorized'))
                        return
                    }
                    const logText = logs.map((l) => l.replace(/^\[(stdout|stderr)\] /, '')).join('\n')
                    if (/adb push.*returned|failed to read stat response|protocol fault/i.test(logText)) {
                        Dialog.alertError(t('device.mirrorPushFailed'))
                        return
                    }
                    if (/Server connection failed/i.test(logText) && /file pushed/i.test(logText)) {
                        Dialog.alertError(t('device.mirrorServerFailed'))
                        return
                    }
                    const hint = mirrorFailureHint(logText + '\n' + msg, mainScreen)
                    Dialog.alertError(hint || logText.trim() || msg, t('device.mirrorFailed'))
                }
                const token = args.includes('--linkandroid-server') ? await $mapi.serve.getToken() : ''
                if (!ownsSession()) return null
                const controller = await $mapi.scrcpy.mirror(deviceId, {
                    mirrorId,
                    onQuickAction: (action: string) => {
                        if (ownsSession()) void this.panelAction(device, action, 'native', mirrorId)
                    },
                    mainScreen,
                    title: device.name as string,
                    args,
                    env: {
                        LINKANDROID_WS_TOKEN: token,
                    },
                    maxLogLines: MAX_MIRROR_LOG_LINES,
                    // scrcpy 5.0: 0=正常结束 / 1=启动失败 / 2=运行中设备掉线，
                    // 不能沿用 Windows 下把 1 也当成功的默认规则
                    successExitCodes: [0],
                    stdout: (data: string) => {
                        console.log('mirror.stdout', data)
                        $mapi.log.info('Mirror.stdout', data)
                        pushLog('[stdout] ', data)
                        if (/Starting app/i.test(data)) {
                            appLaunched = true
                        }
                        if (!successTimer) {
                            successTimer = setTimeout(() => {
                                if (active && !stoppedByUser && ownsSession()) {
                                    successShown = true
                                    Dialog.tipSuccess(t('device.mirrorSuccess'))
                                }
                            }, 2000)
                        }
                    },
                    stderr: (data: string) => {
                        console.log('mirror.stderr', data)
                        $mapi.log.error('Mirror.stderr', data)
                        pushLog('[stderr] ', data)
                        if (/Starting app/i.test(data)) {
                            appLaunched = true
                        }
                        if (/unauthorized/i.test(data)) {
                            unauthorized = true
                        }
                    },
                    success: () => {
                        console.log('mirror.success')
                        $mapi.log.info('Mirror.success', {successShown, stoppedByUser, logs})
                        onMirrorEnd()
                    },
                    error: (msg: string, exitCode: number) => {
                        console.log('mirror.error', {msg, exitCode})
                        $mapi.log.error('Mirror.error', {msg, exitCode, stoppedByUser, logs})
                        // 用户自己关窗口 / 点停止，不提示
                        if (!onMirrorEnd() || stoppedByUser) {
                            return
                        }
                        if (exitCode === SCRCPY_EXIT_DISCONNECTED) {
                            // 已经投上之后设备掉线：属于设备断开，不是投屏失败
                            if (mainScreen) getDeviceRuntime(device).value.mirrorError = t('device.mirrorDisconnected')
                            Dialog.tipError(t('device.mirrorDisconnected'))
                            return
                        }
                        if (mainScreen) {
                            getDeviceRuntime(device).value.mirrorError = unauthorized
                                ? t('device.mirrorUnauthorized')
                                : mirrorFailureHint(logs.join('\n') + '\n' + msg, true) || t('device.mirrorFailed')
                        }
                        showMirrorError(msg)
                    },
                })
                // 包一层 stop：用户主动停止（强杀会以非 0 退出码结束）时不弹错误
                const result: ShellController = {
                    ...controller,
                    mirrorId,
                    audioArgs: sessionAudioArgs(args),
                    shortcutModifier: shortcutModifier(args),
                    controls: controller.setMirrorControls
                        ? {ime: false, shortcuts: true, mapping: true, pending: false}
                        : undefined,
                    stop: () => {
                        stoppedByUser = true
                        controller.stop()
                    },
                }
                if (!active) return null
                if (!ownsSession()) {
                    result.stop()
                    return null
                }
                session.controller = result
                const runtime = getDeviceRuntime(device).value
                if (option.entry) {
                    const entry = runtime.appMirrors.find((m) => toRaw(m) === option.entry)
                    if (entry) entry.controller = result
                } else {
                    runtime.mirrorController = result
                    runtime.windowMode = undefined
                    runtime.windowModePending = false
                    const host = mirrorHosts.get(deviceId)
                    if (host?.offline && result.resizeMirrorHost) {
                        void this.changeMirrorWindow(device, host.mode)
                    } else if (
                        result.setWindowMode &&
                        (initialMode === 'left' || initialMode === 'right' || initialMode === 'fullscreen')
                    ) {
                        void this.changeMirrorWindow(device, initialMode)
                    }
                }
                // 根据用户设置决定是否阻止电脑休眠（失败不影响投屏）
                if (powerSaveBlock === 'yes') {
                    try {
                        $mapi.power.start('prevent-display-sleep')
                    } catch (error) {
                        $mapi.log.error('Mirror.powerSave', error as any)
                    }
                }
                return result
            } finally {
                loadingTip.close()
                if (!option.entry && !session.controller && ownsSession()) {
                    // 投屏进程没起来（如参数错误/找不到二进制），把被停掉的预览进程恢复回来
                    restoreDeviceManage(deviceId)
                }
            }
        },
        async buildMirrorArgs(device: DeviceRecord, option?: {appPackage?: string}, mirrorId?: string): Promise<string[]> {
            // 一次读取保留未设置与显式 8M 的区别，避免首次投屏把旧默认值写入新配置。
            const config = await $mapi.config.all()
            const wireless =
                device.type === EnumDeviceType.WIFI || isIPWithPort(device.id) || isAdbMdns(device.id)
            const quality = connectionQuality(
                wireless,
                config[wireless ? 'Device.wifiQuality' : 'Device.usbQuality'],
                config['Device.videoBitRate'],
            )
            let maxSize = option?.appPackage ? undefined : config['Device.maxSize']
            const setting = {
                dimWhenMirror: await this.settingGet(device, 'dimWhenMirror', 'no'),
                alwaysTop: await this.settingGet(device, 'alwaysTop', 'no'),
                mirrorSound: await this.settingGet(device, 'mirrorSound', 'no'),
                videoBitRate: device.setting?.videoBitRate || quality.rate,
                maxFps: await this.settingGet(device, 'maxFps', '60'),
                panelShow: await this.settingGet(device, 'panelShow', $mapi.app.isPlatform('win') ? 'yes' : 'no'),
                windowBorderless: await this.settingGet(device, 'windowBorderless', 'no'),
            }

            // 自定义参数：全局参数在前，单机参数在后（后者可覆盖前者，scrcpy 后值优先）
            const globalScrcpyArgs = await $mapi.config.get('Device.scrcpyArgs', '')
            const deviceScrcpyArgs = device.setting?.scrcpyArgs || ''
            const customArgs = [
                ...ShellUtil.parseArgs(String(globalScrcpyArgs || '')),
                ...ShellUtil.parseArgs(String(deviceScrcpyArgs || '')),
            ]

            const args: string[] = []
            if (
                !wireless &&
                device.type === EnumDeviceType.USB &&
                config['Device.usbStayAwake'] === true &&
                !customArgs.some((arg) => arg === '--stay-awake' || arg === '-w')
            ) {
                args.push('--stay-awake')
            }
            // 仅为中继主屏投屏调整默认值，保留单机设置和自定义参数。
            if (!option?.appPackage && device.id.startsWith('100.') && isIPWithPort(device.id)) {
                const {ip} = parseIPPort(device.id)
                const peers = await $mapi.adb.tailscaleDevices().catch(() => [])
                if (peers.some((peer) => peer.ip === ip && peer.online && peer.relayed)) {
                    if (
                        !device.setting?.videoBitRate &&
                        quality.inherited &&
                        (!config['Device.videoBitRate'] || quality.rate === '8M')
                    ) {
                        setting.videoBitRate = '512K'
                    }
                    if (!device.setting?.maxFps && setting.maxFps === '60') setting.maxFps = '15'
                    if (!customArgs.includes('--force-adb-forward')) args.push('--force-adb-forward')
                    if (!maxSize || maxSize === 'default') maxSize = '640'
                }
            }
            // 主屏限制长边，应用虚拟屏仍按自身分辨率启动。明确选择无限制时也跳过中继默认值。
            if (
                (maxSize === '640' || maxSizes.some((size) => size.value === maxSize)) &&
                !customArgs.some((arg) => /^--max-size(=|$)|^-m/.test(arg))
            ) {
                args.push('--max-size', maxSize)
            }
            if ('yes' === setting.alwaysTop) {
                args.push('--always-on-top')
            }
            if ('yes' === setting.windowBorderless) {
                args.push('--window-borderless')
            }
            const capabilities = await scrcpyCapabilities()
            const source = capabilities?.audioSource ? device.setting?.mirrorAudioSource || '' : ''
            args.push(...audioOptions(setting.mirrorSound !== 'no', source, customArgs))
            if (setting.videoBitRate && !customArgs.some((arg) => /^--video-bit-rate(=|$)|^-b/.test(arg))) {
                args.push('--video-bit-rate', setting.videoBitRate)
            }
            if (
                setting.maxFps &&
                setting.maxFps !== 'unlimited' &&
                !customArgs.some((arg) => /^--max-fps(=|$)/.test(arg))
            ) {
                args.push('--max-fps', setting.maxFps)
            }
            if (setting.dimWhenMirror === 'yes') {
                args.push('--turn-screen-off')
            }

            // 应用投屏：投屏内容为独立虚拟屏，不会修改手机的物理分辨率
            if (option?.appPackage) {
                const displaySize = String(device.setting?.appDisplaySize || '')
                const displayDpi = String(device.setting?.appDisplayDpi || '')
                // --new-display 的可选参数只能通过 `=` 传入（如 --new-display=720x1280/240）
                const displayArg = displaySize
                    ? `${displaySize}${displayDpi ? '/' + displayDpi : ''}`
                    : displayDpi
                      ? `/${displayDpi}`
                      : ''
                args.push(displayArg ? `--new-display=${displayArg}` : '--new-display')
                args.push(`--start-app=+${option.appPackage}`)
                // 输入法显示在投屏窗口，而不是手机主屏
                args.push('--display-ime-policy=local')
            }

            if (customArgs.length) {
                args.push(...customArgs)
            }

            await appendMirrorEncoders(device.id, args, option?.appPackage ? undefined : config[encoderKey(device.id)])

            appendWifiStayAwake(args, wireless && !option?.appPackage, config['Device.wifiStayAwake'], capabilities)
            // 官方客户端也可能支持硬解，解码能力与 LinkAndroid 扩展分别判断。
            if (capabilities?.hardwareDecode && canSetDecoder(customArgs)) {
                const enabled = await $mapi.config.get(hardwareDecodeKey, false)
                args.push(enabled === true ? '--hwdec=auto' : '--hwdec=disabled')
            }
            if (!capabilities?.linkAndroid) return args

            // 主投屏同时负责发送设备卡片预览图（投屏期间不再单独启动预览进程）
            if (!option?.appPackage) {
                args.push('--linkandroid-preview-interval', '1000', '--linkandroid-preview-ratio', '30')
            }

            // 添加 WebSocket 服务器和面板参数
            const wsAddress = await $mapi.serve.getAddress()
            const wsUrl = `${wsAddress}/server?type=DeviceMirror&deviceId=${device.id}`
            args.push('--linkandroid-server', mirrorId ? wsUrl + '&mirrorId=' + mirrorId : wsUrl)
            if (capabilities.panel && setting.panelShow === 'yes' && !args.includes('--linkandroid-panel-show')) {
                args.push('--linkandroid-panel-show')
            }
            return args
        },
        async settingGet(device: DeviceRecord, name: keyof DeviceSetting, defaultValue: string) {
            if (device.setting && name in device.setting) {
                if ('' !== device.setting[name] && undefined !== device.setting[name]) {
                    return device.setting[name]
                }
            }
            return await $mapi.config.get(`Device.${name}`, defaultValue)
        },
        // ─── Group management ──────────────────────────────────────────
        async loadGroups() {
            this.groups = await $mapi.storage.get('device', 'groups', [])
        },
        async syncGroups() {
            await $mapi.storage.set('device', 'groups', this.groups)
        },
        addGroup(name: string): string {
            const id = 'group_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8)
            this.groups.push({id, name, deviceIds: []})
            this.syncGroups()
            return id
        },
        updateGroup(id: string, update: Partial<DeviceGroup>) {
            const group = this.groups.find((g) => g.id === id)
            if (!group) return
            Object.assign(group, update)
            this.syncGroups()
        },
        deleteGroup(id: string) {
            const idx = this.groups.findIndex((g) => g.id === id)
            if (idx === -1) return
            this.groups.splice(idx, 1)
            this.syncGroups()
        },
        // 兼容按旧线路 ID 保存的分组。取消勾选时同步解除该设备所有已确认线路的关联。
        inGroup(group: DeviceGroup, device: DeviceRecord) {
            return group.deviceIds.includes(device.id) ||
                !!device.wirelessRoutes?.some((route) => group.deviceIds.includes(route.id))
        },
        async setDeviceGroups(deviceId: string, groupIds: string[]) {
            const device = this.records.find((record) => record.id === deviceId)
            if (!device) return
            const ids = new Set([deviceId, ...(device.wirelessRoutes || []).map((route) => route.id)])
            for (const group of this.groups) {
                const hasDevice = this.inGroup(group, device)
                const shouldHave = groupIds.includes(group.id)
                if (hasDevice && !shouldHave) {
                    group.deviceIds = group.deviceIds.filter((id) => !ids.has(id))
                } else if (!hasDevice && shouldHave) {
                    group.deviceIds.push(deviceId)
                }
            }
            await this.syncGroups()
        },
    },
})

const device = deviceStore(store)
device.init().then(() => {})

export const useDeviceStore = () => {
    return device
}
