import {createHash, randomBytes, randomInt} from 'node:crypto'
import {resolveAdbBin} from '../../lib/env'
import {canonicalKeys, SHORTCUT_CONFIG_KEY} from '../../lib/shortcutKeys'
import {pickForDevice, supportsShortcutMessage, type ShortcutItem, type ShortcutLayers} from '../../lib/shortcutProfiles'
import {readProfiles} from './profiles'
import {Apps} from '../app'
import {ConfigMain} from '../config/main'
import {Log} from '../log/main'

export type {ShortcutActionType, ShortcutAction, ShortcutItem} from '../../lib/shortcutProfiles'

export type ShortcutRunner = {
    bindings?: Map<string, ShortcutItem>
    send: (deviceId: string, message: object) => void
    panel: (deviceId: string, buttonId: string) => void
}

export {SHORTCUT_CONFIG_KEY}

const genId = () => randomBytes(4).toString('hex')

const loadLayers = async (): Promise<ShortcutLayers> => {
    const items = await ConfigMain.get(SHORTCUT_CONFIG_KEY, [])
    const ordinary: ShortcutItem[] = Array.isArray(items) ? items : []
    // 方案损坏时普通键仍可用。编辑页直接读取原文件并报告错误，避免以空文件覆盖。
    try {
        const state = readProfiles()
        const active = new Set(state.active.map((entry) => entry.profileId))
        const ids = new Set(ordinary.map((item) => item?.id))
        const overlay: ShortcutItem[] = []
        for (const profile of state.profiles) {
            if (!active.has(profile.id)) continue
            for (const item of profile.items) {
                // 保持旧协议的 8 位 ID。编辑动作或切换方案后，旧窗口送来的 ID 无法命中新动作。
                const seed = JSON.stringify([profile.id, item])
                let attempt = 0
                let id: string
                do {
                    id = createHash('sha256')
                        .update(seed + attempt++)
                        .digest('hex')
                        .slice(0, 8)
                } while (ids.has(id))
                ids.add(id)
                overlay.push({...item, id, keys: canonicalKeys(item.keys)})
            }
        }
        return {ordinary, mapping: overlay}
    } catch (error) {
        Log.error('ShortcutProfiles.load', String(error))
        return {ordinary, mapping: []}
    }
}

export const loadItems = async (): Promise<ShortcutItem[]> => {
    const {mapping, ordinary} = await loadLayers()
    return [...mapping, ...ordinary]
}

export const buildMessage = (items: ShortcutItem[], deviceId: string) => {
    return {
        type: 'shortcuts',
        data: {
            items: pickForDevice(items, deviceId)
                .filter(supportsShortcutMessage)
                .map((item) => ({id: item.id, keys: canonicalKeys(item.keys)})),
        },
    }
}

// 现有镜像协议的定时动作共用触点 0。每个窗口单独持有一条轨迹，切方案时补发最后一次抬起。
const touches = new WeakMap<ShortcutRunner, () => void>()

export function releaseShortcut(runner: ShortcutRunner) {
    touches.get(runner)?.()
}

const sendTouch = (
    runner: ShortcutRunner,
    deviceId: string,
    action: 'down' | 'up' | 'move',
    x: number,
    y: number,
    width: number,
    height: number,
) => {
    const type = action === 'down' ? 'touch_down' : action === 'up' ? 'touch_up' : 'touch_move'
    runner.send(deviceId, {
        type,
        id: genId(),
        data: {
            pointer_id: '0',
            x: Math.max(0, Math.min(width - 1, Math.round(x * width))),
            y: Math.max(0, Math.min(height - 1, Math.round(y * height))),
            pressure: 1,
            width,
            height,
        },
    })
}

const launchApp = async (deviceId: string, pkg: string) => {
    if (!pkg) {
        return
    }
    const bin = resolveAdbBin()
    const controller = await Apps.spawnShell(
        [bin, '-s', deviceId, 'shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1'],
        {shell: false},
    )
    await controller.result()
}

export const handleShortcut = async (
    deviceId: string,
    shortcutId: string,
    size: {width: number; height: number},
    runner: ShortcutRunner,
) => {
    const item = runner.bindings
        ? runner.bindings.get(shortcutId)
        : pickForDevice(await loadItems(), deviceId).find((one) => one.id === shortcutId)
    if (!item) {
        Log.info(`Shortcut ${shortcutId} not found or disabled`)
        return
    }

    const action = item.action
    const width = size.width || 0
    const height = size.height || 0
    Log.info(`Shortcut triggered: ${shortcutId} (${item.keys}) type=${action.type}`)

    if (action.type === 'panel') {
        if (action.buttonId) {
            runner.panel(deviceId, action.buttonId)
        }
        return
    }

    if (action.type === 'text') {
        if (action.text) {
            runner.send(deviceId, {
                type: 'text',
                id: genId(),
                data: {text: action.text},
            })
        }
        return
    }

    if (action.type === 'app') {
        if (action.package) {
            await launchApp(deviceId, action.package)
        }
        return
    }

    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
        Log.info(`Shortcut ${shortcutId} skipped: unknown device size`)
        return
    }

    let x = action.x ?? 0.5
    let y = action.y ?? 0.5
    // 在帧像素空间内只采样一次，正常抬起和被抢占时均复用按下坐标。
    const radius = action.jitter ?? 0
    if (action.type === 'tap' && Number.isInteger(radius) && radius > 0 && radius <= 20) {
        const dx = randomInt(-radius, radius + 1)
        const limitY = Math.floor(Math.sqrt(radius * radius - dx * dx))
        const dy = randomInt(-limitY, limitY + 1)
        x = (Math.min(width - 1, Math.round(x * width)) + dx) / width
        y = (Math.min(height - 1, Math.round(y * height)) + dy) / height
    }

    releaseShortcut(runner)
    let point: {x: number; y: number} | undefined
    let wake: (() => void) | undefined
    const release = () => {
        if (touches.get(runner) !== release) return
        touches.delete(runner)
        wake?.()
        if (point) sendTouch(runner, deviceId, 'up', point.x, point.y, width, height)
    }
    touches.set(runner, release)
    const wait = async (ms: number) => {
        await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, ms)
            wake = () => {
                clearTimeout(timer)
                resolve()
            }
        })
        return touches.get(runner) === release
    }
    try {
        if (action.type === 'swipe') {
            const x2 = action.x2 ?? 0.5
            const y2 = action.y2 ?? 0.2
            const duration = Math.max(80, Math.min(5000, action.duration || 300))
            point = {x, y}
            sendTouch(runner, deviceId, 'down', x, y, width, height)
            for (let step = 1; step <= 12; step++) {
                if (!(await wait(duration / 12))) return
                point = {x: x + (x2 - x) * (step / 12), y: y + (y2 - y) * (step / 12)}
                sendTouch(runner, deviceId, 'move', point.x, point.y, width, height)
            }
            return
        }
        if (!['tap', 'longPress', 'multiTap'].includes(action.type)) return
        const multiple = action.type === 'multiTap'
        const times = multiple ? Math.max(1, Math.min(20, action.times || 2)) : 1
        const duration = action.type === 'longPress' ? Math.max(200, action.duration || 800) : multiple ? 50 : 60
        for (let i = 0; i < times; i++) {
            if (i && !(await wait(Math.max(40, action.interval || 120)))) return
            point = {x, y}
            sendTouch(runner, deviceId, 'down', x, y, width, height)
            if (!(await wait(duration))) return
            point = undefined
            sendTouch(runner, deviceId, 'up', x, y, width, height)
        }
    } finally {
        release()
    }
}

export default {
    loadLayers,
    loadItems,
    buildMessage,
    handleShortcut,
    releaseShortcut,
    SHORTCUT_CONFIG_KEY,
}
