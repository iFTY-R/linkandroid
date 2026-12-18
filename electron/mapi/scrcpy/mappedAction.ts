import {randomInt} from 'node:crypto'
import {
    DEFAULT_RADIUS,
    FPS_DEFAULT,
    FPS_MAX,
    FPS_MIN,
    MAX_RADIUS,
    MIN_RADIUS,
    isDirectional,
    needsRelease,
    type DirectionRole,
    type ShortcutAction,
    type ShortcutItem,
} from '../../lib/shortcutProfiles'
import adb from '../adb/render'

/** Android 的 input 使用旋转后的逻辑坐标。部分 ROM 缺少 cur 字段，改读截图 PNG 的 IHDR。 */
async function screenSize(serial: string, active: () => boolean) {
    const displays = await adb.shell(serial, 'dumpsys window displays').catch(() => '')
    if (!active()) return
    const primary = displays.split(/(?=\bmDisplayId=\d+\b)/).find((part) => /^mDisplayId=0\b/.test(part))
    const size = primary?.match(/\bcur=(\d+)x(\d+)\b/)
    if (size && +size[1] && +size[2]) return {width: Number(size[1]), height: Number(size[2])}
    const header = Buffer.from((await adb.screencap(serial)).slice(0, 32), 'base64')
    return {width: header.readUInt32BE(16), height: header.readUInt32BE(20)}
}

function pixel(value: number, extent: number, offset = 0) {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error('ProfileInvalid')
    const point = Math.min(extent - 1, Math.round(value * extent))
    return Math.max(0, Math.min(extent - 1, point + offset))
}

function integer(value: number, min: number, max: number) {
    if (!Number.isInteger(value) || value < min || value > max) throw new Error('ProfileInvalid')
    return value
}

type Stick = {directions: Set<DirectionRole>; full: boolean}
type MouseMotion = {dx: number; dy: number; clientWidth: number; clientHeight: number}

/** 对向按键相抵，斜向按单位向量换算，使触点始终落在预览的圆形区域内。 */
function stickPoint(action: ShortcutAction, stick: Stick, width: number, height: number) {
    const radius = action.radius ?? DEFAULT_RADIUS
    if (!Number.isFinite(radius) || radius < MIN_RADIUS || radius > MAX_RADIUS) throw new Error('ProfileInvalid')
    const {directions, full} = stick
    const dx = Number(directions.has('right')) - Number(directions.has('left'))
    const dy = Number(directions.has('down')) - Number(directions.has('up'))
    const distance = radius * Math.min(width, height) * (full ? 1 : 0.5)
    const scale = distance / (Math.hypot(dx, dy) || 1)
    const x = pixel(action.x ?? 0.5, width, Math.round(dx * scale))
    const y = pixel(action.y ?? 0.5, height, Math.round(dy * scale))
    return `${x} ${y}`
}

type Press = {
    id: string
    released: boolean
    drag: boolean
    stick?: Stick
    offset?: MouseMotion
    fps?: MouseMotion
}

// 同一设备切换窗口时，后一个触点必须等前一个 UP 完成，避免旧 UP 抬起新触点。
const touches = new Map<string, {cancel: () => void; done: Promise<void>}>()

/** 两种客户端共用主屏按住动作，普通客户端也通过这里执行单次动作。 */
export function createMappedAction(
    serial: string,
    panel: (action: string) => void,
    text: (value: string) => Promise<boolean>,
    isCurrent: () => boolean,
    onIdle?: () => void,
) {
    let sequence = 0
    let press: Press | undefined
    let wake: (() => void) | undefined
    // 全程键可先于方向按下，也可在两段连续的摇杆操作之间一直按住。
    const fullGroups = new Set<string>()
    function cancelPress() {
        sequence++
        press = undefined
        wake?.()
        wake = undefined
    }

    function cancel() {
        fullGroups.clear()
        cancelPress()
    }

    function up(id: string) {
        if (!press || press.id !== id) return
        press.released = true
        wake?.()
    }

    function move(id: string, dx: number, dy: number, clientWidth: number, clientHeight: number) {
        if (!press?.drag || press.id !== id || press.released) return
        if (![dx, dy, clientWidth, clientHeight].every(Number.isFinite) || clientWidth <= 0 || clientHeight <= 0) return
        // MOVE 请求在途时只保留最新的绝对偏移，避免松键后回放积压的轨迹。
        press.offset = {dx, dy, clientWidth, clientHeight}
        wake?.()
    }

    /** FPS 事件是相对增量。查询屏幕尺寸或发送 MOVE 期间累加为一个待处理位移。 */
    function fpsMove(dx: number, dy: number, clientWidth: number, clientHeight: number) {
        const motion = press?.fps
        if (!motion || ![dx, dy, clientWidth, clientHeight].every(Number.isFinite)) return
        if (clientWidth < 1 || clientHeight < 1 || (!dx && !dy)) return
        motion.dx += dx
        motion.dy += dy
        motion.clientWidth = clientWidth
        motion.clientHeight = clientHeight
        wake?.()
    }

    function wait(ms: number) {
        return new Promise<void>((resolve) => {
            const timer = setTimeout(finish, ms)
            function finish() {
                clearTimeout(timer)
                wake = undefined
                resolve()
            }
            wake = finish
        })
    }

    /** 按画面等比缩放换算位移。内存中保留亚像素量，只在发给手机时取整。 */
    async function lookAround(
        action: ShortcutAction,
        motion: MouseMotion,
        width: number,
        height: number,
        active: () => boolean,
    ) {
        const speed = integer(action.fpsSpeed ?? FPS_DEFAULT, FPS_MIN, FPS_MAX) / FPS_DEFAULT
        const ratio = integer(action.fpsRatio ?? FPS_DEFAULT, FPS_MIN, FPS_MAX) / FPS_DEFAULT
        const originX = pixel(action.x ?? 0.5, width)
        const originY = pixel(action.y ?? 0.5, height)
        let x = originX
        let y = originY
        while (active()) {
            let point = `${x} ${y}`
            try {
                await adb.shell(serial, `input motionevent DOWN ${point}`)
                while (active()) {
                    if (!motion.dx && !motion.dy) {
                        await wait(250)
                        continue
                    }
                    // 投屏黑边不计入画面，纵横倍率只影响纵向位移。
                    const scale = Math.min(motion.clientWidth / width, motion.clientHeight / height)
                    const dx = motion.dx * speed / scale
                    const dy = motion.dy * speed * ratio / scale
                    motion.dx = motion.dy = 0
                    x = Math.max(0, Math.min(width - 1, x + dx))
                    y = Math.max(0, Math.min(height - 1, y + dy))
                    const next = `${Math.round(x)} ${Math.round(y)}`
                    if (next !== point) {
                        point = next
                        await adb.shell(serial, `input motionevent MOVE ${point}`)
                    }
                    const edgeX = dx !== 0 && (x === 0 || x === width - 1)
                    const edgeY = dy !== 0 && (y === 0 || y === height - 1)
                    if (!edgeX && !edgeY) continue
                    // 到边界抬起重建触点，避免回拖视角。锚点本身位于同一边时换到该轴中点。
                    x = edgeX && x === originX ? Math.floor(width / 2) : originX
                    y = edgeY && y === originY ? Math.floor(height / 2) : originY
                    break
                }
            } finally {
                await adb.shell(serial, `input motionevent UP ${point}`)
            }
        }
    }

    async function execute(item: ShortcutItem, current: number, held?: Press) {
        const active = () => current === sequence && isCurrent()
        const action = item.action
        switch (action.type) {
            case 'panel':
                if (action.buttonId) panel(action.buttonId)
                return
            case 'text':
                if (action.text) await text(action.text)
                return
            case 'app':
                if (typeof action.package === 'string' && /^[\w.]+$/.test(action.package)) {
                    await adb.shell(serial, `monkey -p ${action.package} -c android.intent.category.LAUNCHER 1`)
                }
                return
        }

        const size = await screenSize(serial, active)
        if (!active() || !size?.width || !size.height) return
        const {width, height} = size
        if (held?.fps) return lookAround(action, held.fps, width, height, active)
        const radius = action.type === 'tap' ? integer(action.jitter ?? 0, 0, 20) : 0
        const dx = radius ? randomInt(-radius, radius + 1) : 0
        const limitY = Math.floor(Math.sqrt(radius * radius - dx * dx))
        const dy = limitY ? randomInt(-limitY, limitY + 1) : 0
        const x = pixel(action.x ?? 0.5, width, dx)
        const y = pixel(action.y ?? 0.5, height, dy)
        if (held?.stick) {
            const stick = held.stick
            const center = `${x} ${y}`
            // 方向键直接按下目标方位，摇杆从中心起步。按键交错时只合成当前方向。
            const initial = stickPoint(action, stick, width, height)
            let point = action.type === 'direction' ? initial : center
            let moved = action.type === 'direction'
            try {
                await adb.shell(serial, `input motionevent DOWN ${point}`)
                // 快速松开仍要完成一次摇杆移动，已有移动时跳过排队中的旧方向并直接回中。
                while (active() && (!held.released || !moved)) {
                    const next = stickPoint(action, stick, width, height)
                    if (next !== point) {
                        point = next
                        moved = true
                        await adb.shell(serial, `input motionevent MOVE ${point}`)
                        continue
                    }
                    if (held.released) break
                    await wait(250)
                }
            } finally {
                // 即使回中因断线失败，也要尝试抬起，旧触点清理完成后才能开始下一次按压。
                try {
                    if (point !== center) await adb.shell(serial, `input motionevent MOVE ${center}`)
                } finally {
                    await adb.shell(serial, `input motionevent UP ${center}`)
                }
            }
            return
        }
        if (held && action.type !== 'multiTap') {
            // 查询尺寸期间已正常松键，仍保留一次点按。取消或失焦由上方 active 拦截。
            if (held.released && !held.offset) {
                await adb.shell(serial, `input tap ${x} ${y}`)
                return
            }
            let point = `${x} ${y}`
            try {
                await adb.shell(serial, `input motionevent DOWN ${point}`)
                while (active()) {
                    const offset = held.offset
                    if (!offset) {
                        if (held.released) break
                        await wait(250)
                        continue
                    }
                    held.offset = undefined
                    // 投屏按比例缩放，窗口黑边不参与位移换算。
                    const scale = Math.min(offset.clientWidth / width, offset.clientHeight / height)
                    const nextX = Math.max(0, Math.min(width - 1, x + Math.round(offset.dx / scale)))
                    const nextY = Math.max(0, Math.min(height - 1, y + Math.round(offset.dy / scale)))
                    const next = `${nextX} ${nextY}`
                    if (next === point) continue
                    point = next
                    await adb.shell(serial, `input motionevent MOVE ${point}`)
                }
            } finally {
                // DOWN/MOVE 可能已被设备接收后才断线，即使请求报错也尝试抬起。
                await adb.shell(serial, `input motionevent UP ${point}`)
            }
            return
        }
        // 已发送的 swipe 由 Android 自行收尾，取消只阻止尚未发出的指令。
        if (action.type === 'longPress') {
            const duration = integer(action.duration ?? 800, 200, 10000)
            await adb.shell(serial, `input swipe ${x} ${y} ${x} ${y} ${duration}`)
            return
        }
        if (action.type === 'swipe') {
            const x2 = pixel(action.x2 ?? 0.5, width)
            const y2 = pixel(action.y2 ?? 0.2, height)
            if (x === x2 && y === y2) return
            const duration = integer(action.duration ?? 300, 80, 5000)
            await adb.shell(serial, `input swipe ${x} ${y} ${x2} ${y2} ${duration}`)
            return
        }
        if (action.type !== 'tap' && action.type !== 'multiTap') return
        const multiple = action.type === 'multiTap'
        let times = 1
        if (multiple) times = held ? Infinity : integer(action.times ?? 2, 1, 20)
        const interval = multiple ? integer(action.interval ?? 120, 40, 5000) : 0
        for (let i = 0; i < times && active(); i++) {
            await adb.shell(serial, `input tap ${x} ${y}`)
            if (!active() || held?.released || i + 1 === times) return
            await wait(interval)
            if (held?.released) return
        }
    }

    async function start(item: ShortcutItem, held?: Press) {
        if (!isCurrent() || item.enabled === false || (item.deviceId && item.deviceId !== serial)) return
        cancelPress()
        const current = sequence
        press = held
        const previous = touches.get(serial)
        if (previous && previous.cancel !== cancel) previous.cancel()
        // 面板、输入和应用启动无需等待 Android 完成长按或滑动。
        if (['panel', 'text', 'app'].includes(item.action.type)) {
            try {
                await execute(item, current)
            } finally {
                if (current === sequence) onIdle?.()
            }
            return
        }
        const done = (async () => {
            if (previous) await previous.done.catch(() => {})
            if (current === sequence && isCurrent()) await execute(item, current, held)
        })()
        touches.set(serial, {cancel, done})
        try {
            await done
        } finally {
            if (current === sequence) press = undefined
            if (touches.get(serial)?.done === done) touches.delete(serial)
            // 仅当前动作有权恢复视角。组内方向变化和过期 UP 都不能抢占后续触点。
            if (current === sequence && !held?.fps) onIdle?.()
        }
    }

    async function down(id: string, item: ShortcutItem) {
        if (press?.id === id && !press.released) return
        if (!needsRelease(item.action) || isDirectional(item.action.type)) return
        await start(item, {id, released: false, drag: item.action.type === 'drag'})
    }

    /** 同组方向键共享一个触点。最后一键松开前保留方向，短按也能完成一次有效移动。 */
    async function direction(groupId: string, item: ShortcutItem, role: DirectionRole, pressed: boolean) {
        const {type} = item.action
        if (!isDirectional(type) || !isCurrent() || item.enabled === false || (item.deviceId && item.deviceId !== serial))
            return
        const stick = press?.id === groupId && !press.released ? press.stick : undefined
        if (role === 'full') {
            if (type !== 'halfJoystick') return
            if (pressed) fullGroups.add(groupId)
            else fullGroups.delete(groupId)
            if (stick) {
                stick.full = pressed
                wake?.()
            }
            return
        }
        if (!stick) {
            if (!pressed) return
            const full = type !== 'halfJoystick' || fullGroups.has(groupId)
            return start(item, {
                id: groupId,
                released: false,
                drag: false,
                stick: {directions: new Set([role]), full},
            })
        }
        if (stick.directions.has(role) === pressed) return
        if (pressed) stick.directions.add(role)
        else if (stick.directions.size === 1) return up(groupId)
        else stick.directions.delete(role)
        wake?.()
    }

    /** 与普通按压共用设备触点队列。取消时丢弃旧视角的增量，等待 UP 完成后再开始下一次操作。 */
    async function fpsStart(item: ShortcutItem) {
        if (item.action.type !== 'fps') return
        await start(item, {
            id: 'fps',
            released: false,
            drag: false,
            fps: {dx: 0, dy: 0, clientWidth: 0, clientHeight: 0},
        })
    }

    return {run: (item: ShortcutItem) => start(item), cancel, down, up, move, direction, fpsStart, fpsMove}
}
