import fs from 'node:fs'
import path from 'node:path'
import {resolveAdbBin} from '../../lib/env'
import {TimeUtil} from '../../lib/util'
import {Apps} from '../app'
import {FileIndex} from '../file'
import {Log} from '../log'
import {spawnRecorder} from '../scrcpy/spawn'

// Android screenrecord stops a single clip at 180 seconds by default; pin the
// value so the UI can tell the user the real limit instead of ending silently
export const SCREENRECORD_TIME_LIMIT = 180

export type RecordMode = 'screenrecord' | 'scrcpy'

export type RecordController = {
    mode: RecordMode
    stop: () => void
    devicePath: string | null
    localPath: string | null
    timeLimit: number
    errorMessage: string | null
    stopRequested: boolean
    limitReached: boolean
}

export type RecordOption = {
    // Directory used by the scrcpy recorder for its local file
    localDir?: string | null
    progress?: (type: 'error' | 'success' | 'restart', data: any) => void
}

// Some ROMs (HarmonyOS among them) ship without the AOSP screenrecord binary,
// so the result is cached per device to avoid probing again on every recording
const screenrecordSupport = new Map<string, boolean>()

const adbShell = async (args: string[]): Promise<string> => {
    const adbPath = resolveAdbBin()
    const controller = await Apps.spawnShell([adbPath, ...args], {
        shell: false,
    })
    return await controller.result()
}

const hasScreenrecord = async (deviceId: string): Promise<boolean> => {
    const cached = screenrecordSupport.get(deviceId)
    if (undefined !== cached) {
        return cached
    }
    let supported = true
    try {
        const output = await adbShell(['-s', deviceId, 'shell', 'ls', '/system/bin/screenrecord'])
        supported = !/No such file|not found|inaccessible/i.test(output)
    } catch (error: any) {
        const message = String(error?.message || error)
        // "No such file / not found" means the binary is gone: use the fallback
        supported = !/No such file|not found|inaccessible/i.test(message)
        if (!supported) {
            Log.info('Record.screenrecordUnsupported', {deviceId})
        }
    }
    screenrecordSupport.set(deviceId, supported)
    return supported
}

const getDisplaySize = async (deviceId: string): Promise<{width: number; height: number} | null> => {
    try {
        const stdout = await adbShell(['-s', deviceId, 'shell', 'wm', 'size'])
        const match = stdout.toString().match(/Physical size:\s*(\d+)x(\d+)/)
        if (match) {
            return {width: parseInt(match[1]), height: parseInt(match[2])}
        }
    } catch (error: any) {
        console.warn('screenrecord.getDisplaySize.error', error.message)
    }
    return null
}

const createController = (): RecordController => ({
    mode: 'screenrecord',
    stop: () => {},
    devicePath: null,
    localPath: null,
    timeLimit: SCREENRECORD_TIME_LIMIT,
    errorMessage: null,
    stopRequested: false,
    limitReached: false,
})

const deleteDeviceFile = async (deviceId: string, devicePath: string | null) => {
    if (!devicePath) return
    try {
        await adbShell(['-s', deviceId, 'shell', 'rm', '-f', devicePath])
    } catch (error: any) {
        // Best effort only: a leftover clip on the phone must not break recording
        Log.info('Record.cleanup.error', {devicePath, error: String(error?.message || error)})
    }
}

const recordWithScrcpy = async (
    deviceId: string,
    controller: RecordController,
    option: RecordOption,
): Promise<RecordController> => {
    const dir = option.localDir || (await FileIndex.tempDir('record'))
    const localPath = path.join(dir, 'record.mkv')
    // 防止旧文件在启动失败时被误报为本次录制结果。
    fs.rmSync(localPath, {force: true})
    controller.mode = 'scrcpy'
    controller.devicePath = null
    controller.localPath = localPath
    controller.errorMessage = null
    controller.limitReached = false
    const startTimeInMs = Date.now()
    let limitTimer: ReturnType<typeof setTimeout> | null = null
    let finished = false
    const finish = (type: 'success' | 'error', message?: string) => {
        if (finished) return
        finished = true
        if (limitTimer) {
            clearTimeout(limitTimer)
            limitTimer = null
        }
        // 退出前 MKV 可能一直为 0 字节，等录制器收尾后再检查。
        let file: fs.Stats | undefined
        try {
            file = fs.statSync(localPath, {throwIfNoEntry: false})
        } catch (error) {
            // 临时占用等读取错误不能证明文件为空，保留来源供重试。
            option.progress?.('error', {message: String(error), localPath})
            return
        }
        if (!file?.isFile() || file.size === 0) {
            if (file?.isFile()) {
                try {
                    fs.unlinkSync(localPath)
                } catch (error) {
                    Log.info('Record.cleanup.error', String(error))
                }
            }
            option.progress?.('error', {message, empty: true})
            return
        }
        if (type === 'error' && !controller.stopRequested) {
            option.progress?.('error', {message, localPath})
            return
        }
        if (!controller.stopRequested) {
            const elapsedSeconds = Math.round((Date.now() - startTimeInMs) / 1000)
            controller.limitReached = elapsedSeconds >= SCREENRECORD_TIME_LIMIT - 2
        }
        option.progress?.('success', {limitReached: controller.limitReached})
    }
    // 回退启动过程中用户仍可能按下停止，待进程就绪后只转发一次。
    controller.stop = () => {
        controller.stopRequested = true
    }
    const processControl = await spawnRecorder(
        [
            '--serial',
            deviceId,
            // No window/audio: this process only records (a window would otherwise
            // pop up because playback is not the only reason scrcpy opens one)
            '--no-window',
            '--no-audio',
            '--video-bit-rate',
            '4M',
            '--record-format',
            'mkv',
            `--record=${localPath}`,
        ],
        (message) => finish('error', message),
        () => finish('success'),
    )
    let stopped = false
    controller.stop = () => {
        if (finished || stopped) return
        stopped = true
        controller.stopRequested = true
        if (limitTimer) {
            clearTimeout(limitTimer)
            limitTimer = null
        }
        processControl.stop()
    }
    if (finished) return controller
    if (controller.stopRequested) {
        controller.stop()
        return controller
    }
    // scrcpy records without any device side limit, so the clip length is enforced here
    limitTimer = setTimeout(() => {
        controller.limitReached = true
        controller.stop()
    }, SCREENRECORD_TIME_LIMIT * 1000)
    return controller
}

const recordWithScreenrecord = async (
    deviceId: string,
    controller: RecordController,
    option: RecordOption,
    onUnavailable: (message: string) => void,
): Promise<RecordController> => {
    controller.mode = 'screenrecord'
    controller.devicePath = '/sdcard/LinkAndroid_screenshot_' + TimeUtil.timestampInMs() + '.mp4'
    controller.localPath = null

    const screenrecordArgs = ['-s', deviceId, 'shell', 'screenrecord']

    // Query device display size and pass explicit --size for encoder compatibility
    const displaySize = await getDisplaySize(deviceId)
    if (displaySize) {
        // Ensure even dimensions (required by most encoders)
        const w = displaySize.width % 2 === 0 ? displaySize.width : displaySize.width - 1
        const h = displaySize.height % 2 === 0 ? displaySize.height : displaySize.height - 1
        screenrecordArgs.push('--size', `${w}x${h}`)
    }

    // Explicit bit-rate for better encoder compatibility (4Mbps default)
    screenrecordArgs.push('--bit-rate', '4000000')

    // Explicit time limit so the recording length is known and can be reported
    screenrecordArgs.push('--time-limit', String(SCREENRECORD_TIME_LIMIT))

    screenrecordArgs.push(controller.devicePath)

    const adbPath = resolveAdbBin()
    const startTimeInMs = Date.now()
    let finished = false
    // 停止可能先于手机创建文件。只在设备确认文件不存在或为空时停止重试，
    // 断线、权限变化等不确定情况仍由原有拉取流程处理。
    const finishStopped = async () => {
        const file = controller.devicePath
        if (file && Date.now() - startTimeInMs < 3000) {
            // 使用本次内部生成的固定文件名。让设备端用明确的结果标记区分空片段与命令失败。
            const probe = `if [ -s "${file}" ]; then echo ready; elif [ -r /sdcard ] && [ -x /sdcard ]; then echo empty; fi`
            const result = await adbShell(['-s', deviceId, 'shell', probe]).catch(() => '')
            if (result.trim() === 'empty') {
                await deleteDeviceFile(deviceId, file)
                option.progress?.('error', {empty: true})
                return
            }
        }
        option.progress?.('success', {limitReached: false})
    }
    const shellControl = await Apps.spawnShell([adbPath, ...screenrecordArgs], {
        shell: false,
        successExitCodes: [0],
        stderr: (data: string) => {
            controller.errorMessage = data.trim().slice(-1000)
        },
        success: () => {
            if (finished) return
            finished = true
            if (controller.stopRequested) return void finishStopped()
            // Stopped by the device itself (time limit hit) instead of the user
            const elapsedSeconds = Math.round((Date.now() - startTimeInMs) / 1000)
            controller.limitReached = elapsedSeconds >= SCREENRECORD_TIME_LIMIT - 2
            option.progress?.('success', {limitReached: controller.limitReached})
        },
        error: (err) => {
            if (finished) return
            finished = true
            const message = controller.errorMessage || err
            if (controller.stopRequested) {
                // 主动结束 adb 可能返回非零，后续拉取和转码会验证片段。
                void finishStopped()
            } else if (Date.now() - startTimeInMs < 3000 && !/offline|disconnected|device .*not found|closed/i.test(message)) {
                Log.info('Record.screenrecordFailed', {deviceId, message})
                onUnavailable(message)
            } else {
                // 已开始的片段保留在手机上，避免回退时丢失录制内容。
                option.progress?.('error', {message, devicePath: controller.devicePath})
            }
        },
    })
    controller.stop = () => {
        if (controller.stopRequested) return
        controller.stopRequested = true
        if (!finished) shellControl.stop()
    }
    return controller
}

const screenrecord = async (deviceId: string, option: RecordOption = {}): Promise<RecordController> => {
    const controller = createController()
    const fallback = async (message: string) => {
        if ('scrcpy' === controller.mode) {
            option.progress?.('error', {message})
            return
        }
        await deleteDeviceFile(deviceId, controller.devicePath)
        if (controller.stopRequested) {
            // 用户在清理设备文件时已停止，取消尚未启动的回退录制。
            option.progress?.('error', {empty: true})
            return
        }
        try {
            const starting = recordWithScrcpy(deviceId, controller, option)
            option.progress?.('restart', {mode: 'scrcpy', localPath: controller.localPath, message})
            await starting
        } catch (error: any) {
            option.progress?.('error', {message: String(error?.message || error), empty: true})
        }
    }

    if (await hasScreenrecord(deviceId)) {
        await recordWithScreenrecord(deviceId, controller, option, (message) => {
            fallback(message).then()
        })
        return controller
    }

    await recordWithScrcpy(deviceId, controller, option)
    return controller
}

export default {
    SCREENRECORD_TIME_LIMIT,
    screenrecord,
}
