import {randomBytes, timingSafeEqual} from 'node:crypto'
import {ipcMain} from 'electron'
import {WebSocket, WebSocketServer} from 'ws'
import {t} from '../../config/lang'
import {Apps} from '../app'
import type {MirrorControls, ProfileChange, ProfileResult, ShortcutLayers} from '../../lib/shortcutProfiles'
import {sessionShortcuts, supportsShortcutMessage} from '../../lib/shortcutProfiles'
import {changeProfiles, readProfiles} from './profiles'
import {Log} from '../log/main'
import shortcuts from './shortcuts'
import type {ShortcutRunner} from './shortcuts'

// 生成 8 位十六进制随机 id（协议要求）
const genId = () => randomBytes(4).toString('hex')

const WS_BIND_HOST = '127.0.0.1'
const ALLOWED_CLIENT_TYPES = ['Render', 'DeviceManage', 'DeviceMirror']

let wss: WebSocketServer | null = null
let wsPort: number = 10667
let wsToken = ''
const clients: Map<string, Set<WebSocket>> = new Map()
const deviceStates: Map<string, any> = new Map()
// 每个设备的随动状态
const deviceFollowMode: Map<string, boolean> = new Map()
// 置顶只影响触发操作的窗口。随动和手机屏幕状态由同一设备的窗口共享。
const windowTopMode = new WeakMap<WebSocket, boolean>()
// 扩展协议支持重新下发按钮列表。按窗口收起，保留一个恢复按钮。
const compactPanels = new WeakSet<WebSocket>()
// 同一台设备可同时投屏多个应用，操作来源以连接握手为准。
const mirrorIds = new WeakMap<WebSocket, string>()
// 焦点通知可能先于 WebSocket 握手到达。每次启动的 mirrorId 唯一，按设备再次校验归属。
const blurredMirrors = new Map<string, string>()
// 每个设备的屏幕开关状态（true=亮屏，false=息屏）
const deviceScreenOn: Map<string, boolean> = new Map()

// 生成面板配置（根据设备随动状态和置顶状态动态生成）
const getPanelConfig = (deviceId: string, ws: WebSocket) => {
    if (compactPanels.has(ws)) {
        return {
            type: 'panel',
            data: {buttons: [{id: 'panel_expand', icon: 'v-plus', title: t('panel.expand')}]},
        }
    }
    const isFollowMode = deviceFollowMode.get(deviceId) || false
    const isTopMode = windowTopMode.get(ws) || false
    const isScreenOn = deviceScreenOn.get(deviceId)
    // 默认 true（亮屏），除非显式设为 false
    const screenState = isScreenOn !== undefined ? isScreenOn : true
    return {
        type: 'panel',
        data: {
            buttons: [
                {id: 'home', icon: 'home', title: t('panel.home')},
                {id: 'back', icon: 'back', title: t('panel.back')},
                {id: 'recent', icon: 'task', title: t('panel.recent')},
                {id: 'volume_up', icon: 'v-plus', title: t('panel.volumeUp')},
                {id: 'volume_down', icon: 'v-minus', title: t('panel.volumeDown')},
                {id: 'screenshot', icon: 'screenshot', title: t('panel.screenshot')},
                {id: 'rotate', icon: 'rotate', title: t('panel.rotate')},
                {
                    id: 'screen_power',
                    icon: screenState ? 'screen-on' : 'screen-off',
                    title: t('panel.screenPower'),
                },
                {id: 'follow', icon: isFollowMode ? 'follow_active' : 'follow', title: t('panel.follow')},
                {id: 'toggle_top', icon: isTopMode ? 'top_active' : 'top', title: t('panel.toggleTop')},
                {id: 'panel_collapse', icon: 'v-minus', title: t('panel.collapse')},
                {id: 'close', icon: 'quit', title: t('panel.close')},
            ],
        },
    }
}

const safeEqual = (a: string, b: string): boolean => {
    const bufferA = Buffer.from(a || '', 'utf8')
    const bufferB = Buffer.from(b || '', 'utf8')
    if (!bufferA.length || bufferA.length !== bufferB.length) {
        return false
    }
    return timingSafeEqual(bufferA, bufferB)
}

const isAllowedHost = (req: any): boolean => {
    const host = String(req?.headers?.host || '')
        .trim()
        .toLowerCase()
    if (!host) {
        return false
    }
    const hostname = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]
    return ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
}

const isAllowedOrigin = (origin: any): boolean => {
    if (!origin) {
        return true
    }
    const value = String(origin).trim()
    if (!value || value === 'null' || value.startsWith('file://')) {
        return true
    }
    try {
        const parsed = new URL(value)
        if (!['http:', 'https:'].includes(parsed.protocol)) {
            return false
        }
        return ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
    } catch {
        return false
    }
}

const extractRequestToken = (req: any, url: URL): string => {
    const queryToken = url.searchParams.get('token') || ''
    if (queryToken) {
        return queryToken
    }
    const authorization = String(req?.headers?.authorization || '')
    const matched = authorization.match(/^Bearer\s+(.+)$/i)
    return matched ? matched[1].trim() : ''
}

const verifyClient = (info: any, callback: (result: boolean, code?: number, message?: string) => void) => {
    const req = info?.req
    if (!isAllowedHost(req) || !isAllowedOrigin(req?.headers?.origin)) {
        callback(false, 403, 'Forbidden')
        return
    }
    let url: URL
    try {
        url = new URL(req?.url || '', `ws://${WS_BIND_HOST}:${wsPort}`)
    } catch {
        callback(false, 400, 'Bad Request')
        return
    }
    const token = extractRequestToken(req, url)
    if (!wsToken || !safeEqual(token, wsToken)) {
        callback(false, 401, 'Unauthorized')
        return
    }
    callback(true)
}

let starting: Promise<number> | undefined
// 诊断重试与启动可并发。只有系统确认监听后才把端口交给投屏进程。
const start = (): Promise<number> => {
    if (!starting) starting = startServer().finally(() => { starting = undefined })
    return starting
}

const startServer = async (): Promise<number> => {
    if (wss) {
        Log.info('WebSocket server already running on port ' + wsPort)
        return wsPort
    }

    try {
        wsToken = randomBytes(32).toString('hex')
        wsPort = await Apps.availablePort(10667, 'websocket-server', 60)
        wss = new WebSocketServer({
            host: WS_BIND_HOST,
            port: wsPort,
            verifyClient: verifyClient as any,
        })

        wss.on('connection', (ws: WebSocket, req) => {
            const url = new URL(req.url || '', `ws://${WS_BIND_HOST}:${wsPort}`)
            const clientType = url.searchParams.get('type') || 'Unknown'
            const deviceId = url.searchParams.get('deviceId') || ''
            if (!ALLOWED_CLIENT_TYPES.includes(clientType)) {
                Log.error(`WebSocket client rejected: invalid type=${clientType}`)
                ws.close(1008, 'Invalid client type')
                return
            }

            // 存储客户端信息到ws对象上，用于随动功能
            ;(ws as any)._clientType = clientType
            ;(ws as any)._deviceId = deviceId
            if (clientType === 'DeviceMirror') mirrorIds.set(ws, url.searchParams.get('mirrorId') || '')

            Log.info(`WebSocket client connected: type=${clientType}, deviceId=${deviceId}`)

            if (!clients.has(clientType)) {
                clients.set(clientType, new Set())
            }
            clients.get(clientType)!.add(ws)

            if (clientType === 'Render') {
                deviceStates.forEach((state, deviceId) => {
                    ws.send(
                        JSON.stringify({
                            type: 'DeviceStatus',
                            id: deviceId,
                            status: state.connected ? 'connected' : 'disconnected',
                        }),
                    )
                })
                Log.info(`Sent all device states to Render client`)
            }

            if (clientType === 'DeviceManage' && deviceId) {
                deviceStates.set(deviceId, {connected: true})
                broadcast('Render', {
                    type: 'DeviceConnect',
                    id: deviceId,
                })
                Log.info(`Device connected: ${deviceId}`)
            }

            ws.on('message', (message: Buffer) => {
                // Log.info(`Received message from ${clientType} (${deviceId}): ` + message.toString());
                try {
                    const data = JSON.parse(message.toString())
                    if (clientType === 'DeviceManage') {
                        if (data.type === 'preview') {
                            broadcast('Render', {
                                type: 'DevicePreview',
                                deviceId,
                                data: data.data,
                            })
                        } else {
                            Log.info(`${clientType}.msg.${deviceId}`, data)
                        }
                    } else if (clientType === 'DeviceMirror') {
                        if (data.type === 'preview') {
                            // 投屏进程也负责发送设备卡片预览图（投屏期间不再单独启动预览进程）
                            broadcast('Render', {
                                type: 'DevicePreview',
                                deviceId,
                                data: data.data,
                            })
                        } else if (data.type === 'ready') {
                            ws.send(JSON.stringify(getPanelConfig(deviceId, ws)))
                            Log.info(`Sent panel config to DeviceMirror: deviceId=${deviceId}`)
                            // 投屏窗口就绪后下发当前设备的自定义快捷键
                            sendShortcuts(deviceId, ws).catch((error) => {
                                Log.error(`Failed to send shortcuts: ${error.message}`)
                            })
                            // 查询设备实际屏幕状态，确保图标与真实状态一致
                            ws.send(
                                JSON.stringify({
                                    type: 'screen_power',
                                    id: genId(),
                                    data: {action: 'query'},
                                }),
                            )
                        } else if (data.type === 'screen_power' && data.data?.action === 'query') {
                            // screen_power query 回复，更新屏幕状态
                            const isOn = data.data?.state?.on
                            if (isOn !== undefined) {
                                deviceScreenOn.set(deviceId, isOn)
                                Log.info(`Screen state updated for ${deviceId}: ${isOn ? 'on' : 'off'}`)
                                refreshPanels(deviceId)
                            }
                        } else if (data.type === 'panel_button_click') {
                            const buttonId = data.data?.id
                            if (buttonId) {
                                handlePanelButton(deviceId, buttonId, ws)
                            }
                        } else if (data.type === 'shortcut') {
                            if (blurredMirrors.get(mirrorIds.get(ws) || '') === deviceId) return
                            // 投屏窗口内命中用户配置的快捷键
                            const shortcutId = data.data?.id
                            const runner = shortcutRunners.get(ws)
                            if (shortcutId && runner) {
                                shortcuts
                                    .handleShortcut(
                                        deviceId,
                                        shortcutId,
                                        {
                                            width: Number(data.data?.width) || 0,
                                            height: Number(data.data?.height) || 0,
                                        },
                                        runner,
                                    )
                                    .catch((error) => {
                                        Log.error(`Shortcut ${shortcutId} failed: ${error.message}`)
                                    })
                            }
                        } else if (isDeviceEvent(data.type)) {
                            const isFollowMode = deviceFollowMode.get(deviceId) || false
                            if (isFollowMode) {
                                handleFollowMode(deviceId, data)
                            }
                        } else {
                            Log.info(`${clientType}.msg.${deviceId}`, data)
                        }
                    }
                } catch (error) {
                    Log.error(`Failed to process message from ${clientType} (${deviceId}): ` + error.message)
                }
            })

            ws.on('close', () => {
                clients.get(clientType)?.delete(ws)
                clearShortcuts(ws)
                Log.info(`WebSocket client disconnected: type=${clientType}, id=${deviceId}`)
                if (clientType === 'DeviceManage') {
                    deviceStates.delete(deviceId)
                    broadcast('Render', {
                        type: 'DeviceDisconnect',
                        id: deviceId,
                    })
                }
                // 主屏与应用窗口可以独立关闭，最后一个窗口退出后再移除共享状态。
                if (clientType === 'DeviceMirror' && deviceId && !deviceMirrors(deviceId).length) {
                    deviceFollowMode.delete(deviceId)
                    deviceScreenOn.delete(deviceId)
                }
            })

            ws.on('error', (error) => {
                Log.error('WebSocket client error: ' + error.message)
            })
        })

        wss.on('error', (error) => {
            Log.error('WebSocket server error: ' + error.message)
        })

        const server = wss
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject)
            server.once('listening', () => {
                server.off('error', reject)
                resolve()
            })
        })
        Log.info(`WebSocket server started on port ${wsPort}`)
        return wsPort
    } catch (error) {
        wss = null
        wsToken = ''
        Log.error('Failed to start WebSocket server: ' + error.message)
        throw error
    }
}

const broadcast = (clientType: string, message: object) => {
    const clientSet = clients.get(clientType)
    if (clientSet) {
        const messageStr = JSON.stringify(message)
        clientSet.forEach((ws) => {
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(messageStr)
            }
        })
    }
}

const isOpenMirror = (ws: WebSocket) => ws.readyState === WebSocket.OPEN && clients.get('DeviceMirror')?.has(ws)

const deviceMirrors = (deviceId: string) =>
    Array.from(clients.get('DeviceMirror') || []).filter(
        (ws) => (ws as any)._deviceId === deviceId && ws.readyState === WebSocket.OPEN,
    )

const refreshPanels = (deviceId: string) => {
    for (const ws of deviceMirrors(deviceId)) {
        ws.send(JSON.stringify(getPanelConfig(deviceId, ws)))
    }
}

/** 按绝对状态设置显示屏，跟随设备即使原有状态不同也无需按电源键。 */
const setScreenPower = (ws: WebSocket, deviceId: string, on: boolean) => {
    ws.send(JSON.stringify({type: 'screen_power', id: genId(), data: {action: on ? 'on' : 'off'}}))
    deviceScreenOn.set(deviceId, on)
    refreshPanels(deviceId)
}

// 处理面板按钮动作：投屏窗口点击与快捷键触发共用同一套逻辑
const handlePanelButton = (deviceId: string, buttonId: string, ws: WebSocket) => {
    if (!isOpenMirror(ws)) return
    if (buttonId === 'panel_collapse' || buttonId === 'panel_expand') {
        if (buttonId === 'panel_collapse') compactPanels.add(ws)
        else compactPanels.delete(ws)
        ws.send(JSON.stringify(getPanelConfig(deviceId, ws)))
    } else if (buttonId === 'follow') {
        const currentState = deviceFollowMode.get(deviceId) || false
        deviceFollowMode.set(deviceId, !currentState)
        Log.info(`FollowMode toggled for ${deviceId}: ${!currentState}`)
        refreshPanels(deviceId)
    } else if (buttonId === 'toggle_top') {
        const currentState = windowTopMode.get(ws) || false
        const newState = !currentState
        windowTopMode.set(ws, newState)
        Log.info(`TopMode toggled for ${deviceId}: ${newState}`)
        ws.send(
            JSON.stringify({
                type: 'top',
                data: {
                    enable: newState,
                },
            }),
        )
        ws.send(JSON.stringify(getPanelConfig(deviceId, ws)))
    } else if (buttonId === 'screen_power') {
        const currentState = deviceScreenOn.get(deviceId)
        const newState = currentState !== undefined ? !currentState : false
        setScreenPower(ws, deviceId, newState)
        Log.info(`Screen power toggled for ${deviceId}: ${newState ? 'on' : 'off'}`)
        if (deviceFollowMode.get(deviceId)) {
            for (const target of followTargets(deviceId)) {
                try {
                    setScreenPower(target.ws, target.deviceId, newState)
                } catch (error) {
                    const detail = error instanceof Error ? error.message : String(error)
                    Log.error(`FollowMode: Failed to set screen power for ${target.deviceId}: ${detail}`)
                }
            }
        }
    } else if (buttonId === 'rotate') {
        Log.info(`Rotate device requested for ${deviceId}`)
        // 旋转手机屏幕方向（scrcpy ROTATE_DEVICE 控制消息）
        ws.send(
            JSON.stringify({
                type: 'rotate',
                id: genId(),
            }),
        )
        const isFollowMode = deviceFollowMode.get(deviceId) || false
        if (isFollowMode) {
            broadcastRotateToOtherDevices(deviceId)
        }
    } else if (buttonId === 'close') {
        endShortcuts(ws)
        ws.send(
            JSON.stringify({
                type: 'quit',
            }),
        )
    } else {
        // 渲染端会实际执行一次 ADB 按键，多窗口同时接收会重复执行。
        const renderer = Array.from(clients.get('Render') || []).find((client) => client.readyState === WebSocket.OPEN)
        if (!renderer) return
        const data = {id: buttonId, mirrorId: mirrorIds.get(ws)}
        renderer.send(JSON.stringify({type: 'DevicePanelButtonClick', deviceId, data}))
        handlePanelButtonFollowMode(deviceId, buttonId)
    }
}

// 每个窗口只执行最后一次下发的动作快照。切换前先抬起旧触点，再使旧定时回调失效。
const shortcutRunners = new WeakMap<WebSocket, ShortcutRunner>()
const shortcutRequests = new WeakMap<WebSocket, symbol>()
const quitting = new WeakSet<WebSocket>()
// WebSocket 重连时会更换实例，按会话保存已成功下发的开关，进程退出时清理。
const mirrorControls = new Map<string, MirrorControls>()
const sessionKey = (deviceId: string, mirrorId: string) => JSON.stringify([deviceId, mirrorId])

function endShortcuts(ws: WebSocket) {
    quitting.add(ws)
    clearShortcuts(ws)
}

const releaseTouches = (ws: WebSocket) => {
    const previous = shortcutRunners.get(ws)
    if (!previous) return
    try {
        shortcuts.releaseShortcut(previous)
    } catch (error) {
        Log.error('Shortcut.release', String(error))
    }
}

const clearShortcuts = (ws: WebSocket) => {
    shortcutRequests.delete(ws)
    releaseTouches(ws)
    shortcutRunners.delete(ws)
}

async function deliverShortcuts(ws: WebSocket, layers: ShortcutLayers, request: symbol, controls?: MirrorControls) {
    if (!isOpenMirror(ws)) throw new Error('MirrorDisconnected')
    if (shortcutRequests.get(ws) !== request) return false
    const deviceId = (ws as any)._deviceId
    const key = sessionKey(deviceId, mirrorIds.get(ws) || '')
    // 先合并覆盖关系，再选择扩展协议能表达的绑定，避免被覆盖的旧键重复触发。
    const picked = sessionShortcuts(layers, deviceId, controls || mirrorControls.get(key)).filter(supportsShortcutMessage)
    const runner: ShortcutRunner = {
        bindings: new Map(picked.map((item) => [item.id, item])),
        send: (_deviceId, message) => {
            if (isOpenMirror(ws) && shortcutRunners.get(ws) === runner) ws.send(JSON.stringify(message))
        },
        panel: (id, buttonId) => handlePanelButton(id, buttonId, ws),
    }
    await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('ShortcutSendTimeout')), 5000)
        try {
            ws.send(JSON.stringify(shortcuts.buildMessage(picked, deviceId)), (error) => {
                clearTimeout(timer)
                if (error) reject(error)
                else resolve()
            })
        } catch (error) {
            clearTimeout(timer)
            reject(error)
        }
    })
    if (!isOpenMirror(ws)) throw new Error('MirrorDisconnected')
    if (shortcutRequests.get(ws) !== request) return false
    shortcutRunners.set(ws, runner)
    if (controls) mirrorControls.set(key, controls)
    return true
}

async function sendShortcuts(target?: string, only?: WebSocket) {
    const candidates = only ? [only] : Array.from(clients.get('DeviceMirror') || [])
    const windows = candidates.filter(
        (ws) => !quitting.has(ws) && isOpenMirror(ws) && (!target || (ws as any)._deviceId === target),
    )
    if (!windows.length) return false
    // 配置读取和发送回调都可能乱序。一次全量刷新只让被后续请求覆盖的窗口退出。
    const request = Symbol()
    for (const ws of windows) {
        clearShortcuts(ws)
        shortcutRequests.set(ws, request)
    }
    const layers = await shortcuts.loadLayers()
    const results = await Promise.allSettled(windows.map((ws) => deliverShortcuts(ws, layers, request)))
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
    if (target && results.some((result) => result.status === 'fulfilled' && !result.value))
        throw new Error('ShortcutSendSuperseded')
    return true
}

// 向指定设备的 DeviceManage 客户端发送消息
const broadcastToDevice = (deviceId: string, message: object) => {
    const clientSet = clients.get('DeviceManage')
    if (clientSet) {
        const messageStr = JSON.stringify(message)
        clientSet.forEach((ws) => {
            const clientDeviceId = (ws as any)._deviceId
            if (clientDeviceId === deviceId && ws.readyState === WebSocket.OPEN) {
                ws.send(messageStr)
                Log.info(`Message sent to DeviceManage:${deviceId}`, message)
            }
        })
    }
}

// 判断是否为设备操作事件
const isDeviceEvent = (eventType: string): boolean => {
    const deviceEventTypes = [
        'key', // 按键事件
        'text', // 文本输入事件
        'touch_down', // 触摸按下
        'touch_move', // 触摸移动
        'touch_up', // 触摸抬起
        'scroll_h', // 水平滚动
        'scroll_v', // 垂直滚动
    ]
    return deviceEventTypes.includes(eventType)
}

// 电源键会切换锁屏状态，仅在来源设备执行。亮灭屏另走绝对状态控制消息。
const panelKeyCodes = new Map<string, number>([
    ['home', 3],
    ['back', 4],
    ['recent', 187],
    ['volume_up', 24],
    ['volume_down', 25],
    ['volume_mute', 164],
    ['notification', 83],
    ['screenshot', 120],
])

// 随动目标：其它设备的预览进程或投屏进程（投屏期间预览进程已停止）；
// 同一设备可能同时有主投屏与应用投屏多个连接，每台设备只下发一次，避免手机上执行两次
const followTargets = (sourceDeviceId: string): Array<{ws: WebSocket; deviceId: string; type: string}> => {
    const targets: Array<{ws: WebSocket; deviceId: string; type: string}> = []
    const seen = new Set<string>()
    wss?.clients.forEach((client) => {
        const ws = client as any
        const clientDeviceId = ws._deviceId
        const clientType = ws._clientType
        if (clientType !== 'DeviceManage' && clientType !== 'DeviceMirror') {
            return
        }
        if (!clientDeviceId || clientDeviceId === sourceDeviceId || seen.has(clientDeviceId)) {
            return
        }
        if (client.readyState !== WebSocket.OPEN) {
            return
        }
        seen.add(clientDeviceId)
        targets.push({ws: client, deviceId: clientDeviceId, type: clientType})
    })
    return targets
}

// 处理面板按钮的随动模式 - 将按钮操作转换为key事件并广播
const handlePanelButtonFollowMode = (sourceDeviceId: string, buttonId: string) => {
    if (!sourceDeviceId || !deviceFollowMode.get(sourceDeviceId) || !deviceMirrors(sourceDeviceId).length) return
    const keyCode = panelKeyCodes.get(buttonId)
    if (!keyCode) {
        Log.info(`FollowMode: Unknown button ${buttonId}, skip broadcasting`)
        return
    }

    // 构造按键按下事件
    const keyDownEvent = {
        type: 'key',
        data: {
            action: 'down',
            keycode: keyCode,
            repeat: 0,
            metastate: 0,
        },
    }

    // 构造按键抬起事件
    const keyUpEvent = {
        type: 'key',
        data: {
            action: 'up',
            keycode: keyCode,
            repeat: 0,
            metastate: 0,
        },
    }

    Log.info(`FollowMode: Broadcasting panel button from ${sourceDeviceId}`, buttonId)
    const targets = followTargets(sourceDeviceId)
    for (const target of targets) {
        try {
            // 发送按下和抬起两个事件
            target.ws.send(JSON.stringify(keyDownEvent))
            target.ws.send(JSON.stringify(keyUpEvent))
            Log.info(`FollowMode: Panel button sent to ${target.type}:${target.deviceId} ${buttonId}->${keyCode}`)
        } catch (error) {
            Log.error(`FollowMode: Failed to send panel button to ${target.deviceId}: ${error.message}`)
        }
    }
    const targetCount = targets.length

    if (targetCount === 0) {
        Log.info(`FollowMode: No target devices to forward panel button (source: ${sourceDeviceId})`)
    }
}

// 处理旋转按钮的随动模式 - 旋转无法用按键码表达，直接转发 rotate 控制消息
const broadcastRotateToOtherDevices = (sourceDeviceId: string) => {
    const rotateEvent = {
        type: 'rotate',
        id: genId(),
    }

    Log.info(`FollowMode: Broadcasting rotate from ${sourceDeviceId}`)
    const targets = followTargets(sourceDeviceId)
    for (const target of targets) {
        try {
            target.ws.send(JSON.stringify(rotateEvent))
            Log.info(`FollowMode: Rotate sent to ${target.type}:${target.deviceId}`)
        } catch (error) {
            Log.error(`FollowMode: Failed to send rotate to ${target.deviceId}: ${error.message}`)
        }
    }
    const targetCount = targets.length

    if (targetCount === 0) {
        Log.info(`FollowMode: No target devices to forward rotate (source: ${sourceDeviceId})`)
    }
}

// 处理随动模式 - 在main进程中直接转发事件给其他设备，不经过Render进程
const handleFollowMode = (sourceDeviceId: string, eventData: any) => {
    Log.info(`FollowMode: Broadcasting event from ${sourceDeviceId}`, eventData.type)
    const targets = followTargets(sourceDeviceId)
    for (const target of targets) {
        try {
            target.ws.send(JSON.stringify(eventData))
            Log.info(`FollowMode: Event sent to ${target.type}:${target.deviceId} ${JSON.stringify(eventData)}`)
        } catch (error) {
            Log.error(`FollowMode: Failed to send event to ${target.deviceId}: ${error.message}`)
        }
    }
    const targetCount = targets.length

    if (targetCount === 0) {
        Log.info(`FollowMode: No target devices to forward (source: ${sourceDeviceId})`)
    }
}

const stop = () => {
    blurredMirrors.clear()
    mirrorControls.clear()
    if (wss) {
        // 先给所有DeviceManage和DeviceMirror发送quit命令
        const quitMessage = JSON.stringify({type: 'quit'})
        clients.forEach((clientSet, clientType) => {
            if (clientType === 'DeviceManage' || clientType === 'DeviceMirror') {
                clientSet.forEach((ws) => {
                    if (clientType === 'DeviceMirror') endShortcuts(ws)
                    if (ws.readyState === WebSocket.OPEN) {
                        try {
                            ws.send(quitMessage)
                            Log.info(`Sent quit command to ${clientType}`)
                        } catch (error: any) {
                            Log.error(`Failed to send quit command to ${clientType}: ${error.message}`)
                        }
                    }
                })
            }
        })

        // 等待一小段时间确保消息发送完成
        const currentWss = wss
        setTimeout(() => {
            clients.forEach((clientSet) => {
                clientSet.forEach((ws) => {
                    ws.close()
                })
            })
            clients.clear()
            currentWss.close()
            wss = null
            Log.info('WebSocket server stopped')
        }, 100)
    }
}

const getPort = (): number => {
    return wsPort
}

const getAddress = (): string => {
    return `ws://${WS_BIND_HOST}:${wsPort}`
}

const getToken = (): string => {
    return wsToken
}

ipcMain.handle('serve:start', async () => {
    return await start()
})

ipcMain.handle('serve:stop', async () => {
    return stop()
})

ipcMain.handle('serve:getPort', async () => {
    return getPort()
})

ipcMain.handle('serve:getAddress', async () => {
    if (!wss || starting) await start()
    return getAddress()
})

// 失焦立即中断长按、滑动和连点，保留当前方案供再次获焦使用。监听结束时清理会话记录。
ipcMain.on('serve:mirrorFocus', (_, deviceId: string, mirrorId: string, focused: boolean | null) => {
    if (!deviceId || !mirrorId || (focused !== null && typeof focused !== 'boolean')) return
    const owner = blurredMirrors.get(mirrorId)
    if (owner && owner !== deviceId) return
    if (focused === false) blurredMirrors.set(mirrorId, deviceId)
    else blurredMirrors.delete(mirrorId)
    if (!focused) {
        for (const ws of deviceMirrors(deviceId)) {
            if (mirrorIds.get(ws) === mirrorId) releaseTouches(ws)
        }
    }
})

const activeMirrors = (deviceId: string, mirrorId: string) =>
    deviceMirrors(deviceId).filter((ws) => mirrorIds.get(ws) === mirrorId && !quitting.has(ws))

/** 会话开关和配置刷新共用请求序号。仅在写入成功后提交，迟到的失败不能覆盖新请求。 */
async function setMirrorControls(deviceId: string, mirrorId: string, controls: MirrorControls | null) {
    if (!deviceId || !mirrorId) return false
    const targets = activeMirrors(deviceId, mirrorId)
    if (controls === null) {
        mirrorControls.delete(sessionKey(deviceId, mirrorId))
        targets.forEach(endShortcuts)
        return true
    }
    if (targets.length !== 1 || typeof controls?.shortcuts !== 'boolean' || typeof controls.mapping !== 'boolean') {
        return false
    }
    const ws = targets[0]
    const request = Symbol()
    shortcutRequests.set(ws, request)
    let layers: ShortcutLayers | undefined
    try {
        layers = await shortcuts.loadLayers()
        if (shortcutRequests.get(ws) !== request || !isOpenMirror(ws)) return false
        releaseTouches(ws)
        shortcutRunners.delete(ws)
        return await deliverShortcuts(ws, layers, request, controls)
    } catch (error) {
        Log.error('MirrorControls.send', String(error))
        // 发送失败时客户端可能已收到新键位，重新下发最后一份已确认的开关组合。
        if (layers && shortcutRequests.get(ws) === request && isOpenMirror(ws)) {
            await deliverShortcuts(ws, layers, request).catch((reason) =>
                Log.error('MirrorControls.restore', String(reason)),
            )
        }
        return false
    }
}

ipcMain.handle('serve:setMirrorControls', (_, deviceId: string, mirrorId: string, controls: MirrorControls | null) =>
    setMirrorControls(deviceId, mirrorId, controls),
)

// 文本交回发起粘贴的镜像。只允许唯一匹配，避免断线或重连期间输入到其他屏幕。
ipcMain.handle('serve:pasteText', (_, deviceId: string, mirrorId: string, text: string) => {
    if (!mirrorId || !text) return false
    const targets = activeMirrors(deviceId, mirrorId)
    if (targets.length !== 1) return false
    targets[0].send(JSON.stringify({type: 'text', id: genId(), data: {text}}))
    return true
})

ipcMain.handle('serve:getToken', async () => {
    return getToken()
})

// 主窗已经执行了来源设备的 ADB 按键，此处只派发给跟随设备。
ipcMain.handle('serve:followPanel', (_event, deviceId: string, buttonId: string) => {
    handlePanelButtonFollowMode(deviceId, buttonId)
})

// 快捷键配置改动后，把最新配置推给已打开的投屏窗口
ipcMain.handle('serve:shortcutProfiles', () => readProfiles())

// 文件提交成功后，即使连接不可用也返回新修订号。重试只下发，不重复落盘。
ipcMain.handle(
    'serve:saveShortcutProfiles',
    async (_, revision: number, change: ProfileChange): Promise<ProfileResult> => {
        const {state, target} = changeProfiles(revision, change)
        if (!target) return {state, delivery: 'unchanged'}
        try {
            const sent = await sendShortcuts(target)
            return {state, delivery: sent ? 'sent' : 'idle'}
        } catch (error) {
            Log.error('ShortcutProfiles.send', String(error))
            return {state, delivery: 'failed'}
        }
    },
)

ipcMain.handle('serve:shortcutsSync', async () => {
    await sendShortcuts()
    return true
})

export default {
    start,
    stop,
    getPort,
    getAddress,
    getToken,
    broadcast,
}
