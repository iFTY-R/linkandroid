import {ipcRenderer} from 'electron'
import type {MirrorHostListener} from '../../../src/types/Device'
import type {AutomationEvent, AutomationListener} from '../../../src/types/MirrorAutomation'
import adb from '../adb/render'
import {Log} from '../log'
import {CameraInfo, parseCameraList} from './cameraParse'
import {getBinPath, getResources, spawnShell} from './spawn'
import serve from '../serve/render'
import type {ShellController} from '../../../src/types/Device'
import {createMirrorText} from './mirrorText'
import {createSessionKeys} from './sessionKeys'
import {watchMirrorKeys} from './mirrorKeys'
import {createMirrorCapture, createMirrorWindow} from './window'
import {createToolbar} from './toolbar'
import {startAdAudio} from './adAudio'
import type {AdAudioSession} from '../../../src/types/MirrorAutomation'
import {shortcutModifier} from '../../lib/shortcutKeys'

export type ScrcpyApp = {
    id: string
    name: string
    system: boolean
}

// Parse `scrcpy --list-apps` output, whose lines look like:
//   ` * Google Play 商店          com.android.vending`  (* = system app)
//   ` - 微信                      com.tencent.mm`
// App names longer than the 30-chars column wrap, and the package name is
// printed alone on the following line.
const parseAppList = (output: string): ScrcpyApp[] => {
    const apps: ScrcpyApp[] = []
    // 兼容 adb / 终端可能带回车（\r\n）的输出
    const lines = output.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
        const matched = lines[i].match(/^ ([*-]) (.+)$/)
        if (!matched) continue
        const system = '*' === matched[1]
        const content = matched[2]
        const tail = content.match(/^(.*)\s+(\S+)$/)
        let name = content
        let id = ''
        if (tail) {
            name = tail[1].trim()
            id = tail[2]
        } else {
            const wrapped = (lines[i + 1] || '').match(/^\s+(\S+)$/)
            if (!wrapped) continue
            name = content.trim()
            id = wrapped[1]
        }
        if (!id) continue
        apps.push({id, name, system})
    }
    return apps
}

// scrcpy 通过服务端 PackageManager 枚举「可启动应用」，部分 ROM（如澎湃 3.0 / Android 16）
// 会限制应用列表权限导致枚举为空，此时退回 adb 通道获取带桌面的应用
const listAppsByAdb = async (serial: string): Promise<ScrcpyApp[]> => {
    const output = await adb.shell(
        serial,
        'cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER',
    )
    const ids: string[] = []
    for (const line of output.split(/\r?\n/)) {
        const matched = line.trim().match(/^([A-Za-z0-9_.]+)\/[^\s]*$/)
        if (matched && !ids.includes(matched[1])) {
            ids.push(matched[1])
        }
    }
    if (!ids.length) return []
    const systemOutput = await adb.shell(serial, 'pm list packages -s')
    const systemPackages = systemOutput
        .split(/\r?\n/)
        .map((line) => line.trim().replace(/^package:/, ''))
        .filter(Boolean)
    // adb 通道拿不到应用名称，使用包名兜底（图标仍按包名自动获取）
    return ids.sort().map((id) => ({id, name: id, system: systemPackages.includes(id)}))
}

const listApps = async (serial: string): Promise<ScrcpyApp[]> => {
    let output = ''
    let scrcpyError: unknown = null
    try {
        const controller = await spawnShell(['--serial', serial, '--list-apps'])
        output = await controller.result()
        const apps = parseAppList(output)
        if (apps.length) return apps
    } catch (error) {
        scrcpyError = error
        output = String(error)
    }
    try {
        const fallback = await listAppsByAdb(serial)
        if (fallback.length) return fallback
    } catch (error) {
        Log.info('Scrcpy.listApps.fallback.error', error)
    }
    if (scrcpyError) throw scrcpyError
    // 两条通道都拿不到应用时抛出原始信息，界面上展示出来便于定位原因
    const tail = output
        .split(/\r?\n/)
        .filter((line) => line.trim())
        .slice(-12)
        .join('\n')
    throw new Error(`MirrorAppListEmpty\n${tail}`)
}

// List the cameras declared by the device. The scrcpy server prints the list
// on stderr and exits, so we parse the combined output; a hung server must not
// leave the camera dialog spinning forever, hence the explicit timeout.
const listCameras = async (serial: string, option?: {timeoutMs?: number}): Promise<CameraInfo[]> => {
    const timeoutMs = option?.timeoutMs || 12000
    let controller: {stop: () => void; result: () => Promise<string>} | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    try {
        controller = await spawnShell(['--serial', serial, '--list-camera-sizes'])
        const timeout = new Promise<string>((_, reject) => {
            timer = setTimeout(() => {
                try {
                    controller?.stop()
                } catch {}
                reject(new Error('CameraListTimeout'))
            }, timeoutMs)
        })
        let output = ''
        try {
            output = await Promise.race([controller.result(), timeout])
        } catch (error) {
            const text = String(error)
            if (text.includes('CameraListTimeout')) {
                throw new Error('CameraListTimeout')
            }
            // A non-zero exit still prints the camera list (e.g. access denied)
            output = text
        }
        const cameras = parseCameraList(output)
        Log.info('Scrcpy.listCameras', {
            serial,
            count: cameras.length,
        })
        return cameras
    } finally {
        if (timer) {
            clearTimeout(timer)
        }
    }
}

const mirror = async (
    serial: string,
    option: {
        mainScreen?: boolean
        mirrorId?: string
        onQuickAction?: (action: string) => void
        title?: string
        args?: string[]
        stdout?: (data: string, process: any) => void
        stderr?: (data: string, process: any) => void
        success?: (process: any) => void
        error?: (msg: string, exitCode: number, process: any) => void
        env?: Record<string, any>
        maxLogLines?: number
        successExitCodes?: number[]
    },
) => {
    option = Object.assign(
        {
            env: {},
            args: [],
            maxLogLines: 0,
        },
        option,
    )
    const extra = option.args || []
    const args = ['--serial', serial, '--window-title', option.title || 'LinkAndroid', ...extra]
    const input: Pick<ShellController,
        'setMirrorControls' | 'sendMirrorText' | 'pasteMirrorText' | 'setToolbar' | 'invokeToolbar' | 'startAdAudio'
    > = {}
    let toolbar: ReturnType<typeof createToolbar> | undefined
    let adAudio: AdAudioSession | undefined
    let disposed = false
    let stopInput: (() => void) | undefined
    let stopKeys: (() => void) | undefined
    let layout: {dispose: () => void} | undefined
    const dispose = () => {
        if (disposed) return
        disposed = true
        void adAudio?.close()
        toolbar?.dispose()
        stopInput?.()
        stopKeys?.()
        layout?.dispose()
    }
    const controller = await spawnShell(args, {
        // scrcpy 输出 UTF-8，避免在 Windows 管道回调中延迟加载本地编码表时丢失投屏日志。
        outputEncoding: 'utf8',
        stdout: option.stdout,
        stderr: option.stderr,
        success: (child) => {
            dispose()
            option.success?.(child)
        },
        error: (message, code, child) => {
            dispose()
            option.error?.(message, code, child)
        },
        env: option.env,
        maxLogLines: option.maxLogLines,
        successExitCodes: option.successExitCodes,
    })
    const stop = () => {
        dispose()
        controller.stop()
    }
    // 仅有输入权限的 Windows 主屏启用本地键鼠映射。
    if (
        process.platform === 'win32' &&
        controller.pid &&
        controller.isRunning() &&
        option.onQuickAction &&
        !extra.some((arg) => /^(--no-window|--no-playback|--no-video-playback|--no-display)(?:=|$)/.test(arg))
    ) {
        const extended = extra.some((arg) => /^--linkandroid-server(?:=|$)/.test(arg))
        const mirrorId = option.mirrorId
        const current = () => !disposed && controller.isRunning()
        // 短选项可以组合。遇到取值参数即停止匹配，避免将文件名中的 n 当作只读。
        const disabled = extra.some((arg, index) =>
            /^-[defhtvwxS]*[nN]|^--(?:no-control|no-video|otg)(?:=|$)/.test(arg) ||
            arg === '--video-source=camera' || (arg === '--video-source' && extra[index + 1] === 'camera'),
        )
        const primary = option.mainScreen && mirrorId && !disabled && !extra.some((arg, index) =>
            /^--(?:new-display|start-app)(?:=|$)/.test(arg) ||
            (arg.startsWith('--display-id=') && arg !== '--display-id=0') ||
            (arg === '--display-id' && extra[index + 1] !== '0'),
        )
        // 已启用扩展面板时避免双栏。应用虚拟屏仅开放独立取帧。
        const virtual = !option.mainScreen && extra.some((arg) => /^--new-display(?:=|$)/.test(arg))
        const nativePanel = extra.some((arg) => /^--linkandroid-panel-show(?:=|$)/.test(arg))
        if (mirrorId && (primary || virtual) && !nativePanel && !disabled) {
            toolbar = createToolbar(controller.pid, controller.started, mirrorId, shortcutModifier(extra))
            input.setToolbar = toolbar.setToolbar
            if (primary) {
                input.invokeToolbar = toolbar.invokeToolbar
                const pid = controller.pid
                input.startAdAudio = (notify) => {
                    if (!current() || adAudio) throw new Error('当前投屏音频不可用或正在恢复')
                    const session = startAdAudio(pid, controller.started, notify)
                    adAudio = session
                    return {
                        update: session.update,
                        async close() {
                            const restored = await session.close()
                            if (adAudio === session) adAudio = undefined
                            return restored
                        },
                    }
                }
            }
        }
        if (primary && mirrorId) {
            const text = createMirrorText(serial, current)
            input.sendMirrorText = text.send
            stopInput = text.dispose
            const keys = createSessionKeys(
                serial, controller.pid, controller.started, option.onQuickAction, text.send, current, extended,
            )
            stopKeys = keys.dispose
            if (extended) {
                input.setMirrorControls = async (controls) => {
                    // 扩展端下发成功后再切本地绑定。失败时两端继续使用上次成功的开关。
                    if (!current() || !(await serve.setMirrorControls(serial, mirrorId, controls))) return false
                    return keys.set(controls)
                }
                stopInput = () => {
                    text.dispose()
                    void serve.setMirrorControls(serial, mirrorId, null).catch(() => {})
                }
            } else {
                input.pasteMirrorText = text.send
                input.setMirrorControls = async (controls) => keys.set(controls)
            }
        } else if (!extended) {
            stopKeys = watchMirrorKeys(controller.pid, controller.started, (action) => {
                if (action !== 'blur') option.onQuickAction?.(action)
            })
        }
        if (extended && mirrorId) {
            const focus = (action: string) => {
                const active = action === 'end' ? null : action === 'focus'
                ipcRenderer.send('serve:mirrorFocus', serial, option.mirrorId, active)
            }
            const stopMapping = stopKeys
            const stopFocus = watchMirrorKeys(controller.pid, controller.started, focus, true)
            stopKeys = () => {
                stopMapping?.()
                stopFocus()
            }
        }
    }
    if (
        process.platform === 'win32' &&
        controller.pid &&
        controller.isRunning() &&
        extra.some((arg) => /^--new-display(?:=|$)/.test(arg))
    ) {
        const session = createMirrorCapture(controller.pid, controller.started, controller.isRunning)
        layout = session
        return {
            ...controller,
            setToolbar: input.setToolbar,
            captureFrame: session.captureFrame,
            stop,
        }
    }
    // 原生全屏由 SDL 自己维护，外部修改边框无法同步它的全屏状态。
    const nativeOnly = extra.some(
        (arg, index) =>
            /^(?:-f|--fullscreen|--otg|--no-window|--no-video-playback|--no-playback|--new-display|--start-app)(?:=|$)/.test(
                arg,
            ) ||
            arg === '--video-source=camera' ||
            (arg === '--video-source' && extra[index + 1] === 'camera'),
    )
    if (
        process.platform !== 'win32' ||
        !option.mainScreen ||
        nativeOnly ||
        !controller.pid ||
        !controller.isRunning()
    ) {
        return {...controller, ...input, stop}
    }
    const session = createMirrorWindow(controller.pid, controller.started, controller.isRunning, option.mirrorId, option.title || serial)
    layout = session
    return {
        ...controller,
        ...input,
        setWindowMode: session.setWindowMode,
        resizeMirrorHost: session.resizeMirrorHost,
        stop,
    }
}

export default {
    onAutomation(listener: AutomationListener) {
        const callback = (_: Electron.IpcRendererEvent, ...args: Parameters<AutomationListener>) => listener(...args)
        ipcRenderer.on('mirrorAutomation:command', callback)
        return () => ipcRenderer.removeListener('mirrorAutomation:command', callback)
    },
    automationEvent(id: string, instance: number, event: AutomationEvent) {
        ipcRenderer.send('mirrorAutomation:event', id, instance, event)
    },
    onToolbarAction(listener: (id: string, action: string) => void) {
        const callback = (_: Electron.IpcRendererEvent, id: string, action: string) => listener(id, action)
        ipcRenderer.on('mirrorToolbar:action', callback)
        return () => ipcRenderer.removeListener('mirrorToolbar:action', callback)
    },
    onHostEvent(listener: MirrorHostListener) {
        const callback = (_event: Electron.IpcRendererEvent, ...args: Parameters<MirrorHostListener>) => listener(...args)
        ipcRenderer.on('mirrorHost:event', callback)
        return () => ipcRenderer.removeListener('mirrorHost:event', callback)
    },
    releaseHost: (id: string) => ipcRenderer.invoke('mirrorHost:release', id),
    offlineHost: (id: string) => ipcRenderer.invoke('mirrorHost:offline', id),
    getBinPath,
    getResources,
    spawnShell,
    listApps,
    listCameras,
    mirror,
}
