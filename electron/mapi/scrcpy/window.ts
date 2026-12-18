import {ipcRenderer} from 'electron'
import {spawn} from 'node:child_process'
import {join} from 'node:path'
import type {MirrorHostMode, MirrorRect as Rect, MirrorWindowAction, MirrorWindowMode} from '../../../src/types/Device'
import {decodeScreenshot} from '../app/lib/screenshot'
import {windowScript} from './windowNative'

type Placement = {rect: Rect; frame: number; host?: string; hostPid?: number}
type Host = {host: string; hostPid: number; rect: Rect}
type Snapshot = Placement & {
    handle: string
    work: Rect
    screen: Rect
    png?: string
    minimized: boolean
    maximized: boolean
    restored?: Rect
}

const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

// 缩放感知不同的窗口跨进程换算时，两条边分别取整，实际尺寸可能相差一两个物理像素。
const matchesPlacement = (actual: Rect, target: Rect) =>
    Math.abs(actual.x - target.x) <= 2 &&
    Math.abs(actual.y - target.y) <= 2 &&
    Math.abs(actual.width - target.width) <= 2 &&
    Math.abs(actual.height - target.height) <= 2

/** 工作区和窗口都使用 Win32 物理像素，副屏原点可以为负。 */
function fit(rect: Rect, work: Rect, mode: MirrorWindowMode, center = false): Rect {
    const docked = mode === 'left' || mode === 'right'
    const maxWidth = docked ? work.width / 2 : work.width
    const scale = Math.min(maxWidth / rect.width, work.height / rect.height, docked ? Infinity : 1)
    const width = Math.max(1, Math.round(rect.width * scale))
    const height = Math.max(1, Math.round(rect.height * scale))
    const dx = work.width - width
    const dy = work.height - height
    let x = Math.max(work.x, Math.min(rect.x, work.x + dx))
    let y = Math.max(work.y, Math.min(rect.y, work.y + dy))
    if (center || docked) {
        x = work.x + Math.floor(dx / 2)
        y = work.y + Math.floor(dy / 2)
    }
    if (mode === 'left') x = work.x
    if (mode === 'right') x = work.x + dx
    return {x, y, width, height}
}

/** 同一会话串行请求，空闲后释放辅助进程。重启辅助进程仍须匹配原句柄。 */
function openChannel(pid: number, started: number) {
    const executable = join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
    )
    const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-Command', windowScript], {
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
    })
    let closed = false
    const chunks: string[] = []
    let length = 0
    let limit = 4096
    let timer: ReturnType<typeof setTimeout>
    let pending: {resolve: (value: Snapshot) => void; reject: (error: Error) => void} | undefined
    const close = () => {
        if (closed) return
        closed = true
        clearTimeout(timer)
        pending?.reject(new Error('failed'))
        pending = undefined
        child.kill()
    }
    child.once('error', close)
    child.once('exit', close)
    child.stdin.on('error', close)
    child.stdout.on('error', close)
    child.stdout.on('data', (data) => {
        length += data.length
        if (length > limit || !pending) return close()
        chunks.push(data.toString())
        if (!data.includes(10)) return
        try {
            const result = JSON.parse(chunks.join(''))
            chunks.length = 0
            length = 0
            if (result.error) pending.reject(new Error(result.error))
            else if (result.handle && result.rect && result.work && result.screen) pending.resolve(result)
            else return close()
            pending = undefined
            clearTimeout(timer)
            timer = setTimeout(close, 15000)
        } catch {
            close()
        }
    })
    const request = (handle?: string, placement?: Placement, capture = false) =>
        new Promise<Snapshot>((resolve, reject) => {
            if (closed || pending) return reject(new Error('failed'))
            clearTimeout(timer)
            timer = setTimeout(close, 8000)
            pending = {resolve, reject}
            // 仅截图请求允许传输大块数据。16M 像素 RGB 转成 PNG 再编码为 base64。
            limit = capture ? 70 * 1024 * 1024 : 4096
            child.stdin.write(JSON.stringify({pid, started, handle, capture, ...placement}) + '\n')
        })
    return {request, close, isClosed: () => closed}
}

/** 虚拟屏没有可靠的 ADB 物理显示标识。按进程及句柄取图，失败时禁止回退至主屏。 */
export function createMirrorCapture(pid: number, started: number, isRunning: () => boolean) {
    let channel: ReturnType<typeof openChannel> | undefined
    let handle: string | undefined
    let disposed = false
    return {
        async captureFrame() {
            if (disposed || !isRunning()) throw new Error('unavailable')
            if (!channel || channel.isClosed()) channel = openChannel(pid, started)
            const result = await channel.request(handle, undefined, true)
            if (disposed || !isRunning() || !result.png || (handle && handle !== result.handle)) {
                throw new Error('unavailable')
            }
            handle = result.handle
            decodeScreenshot(result.png)
            return result.png
        },
        dispose() {
            disposed = true
            channel?.close()
        },
    }
}

/** 仅绑定本次直接启动的主投屏。显示器变化和手动操作共用一条队列。 */
export function createMirrorWindow(
    pid: number,
    started: number,
    isRunning: () => boolean,
    mirrorId?: string,
    title = 'LinkAndroid',
) {
    let channel: ReturnType<typeof openChannel> | undefined
    let disposed = false
    let handle: string | undefined
    let mode: MirrorWindowMode = 'normal'
    let normal: Placement | undefined
    let attached: Host | undefined
    let previous: {mode: MirrorWindowMode; rect: Rect; work: Rect} | undefined
    let queue = Promise.resolve()

    const request = async (placement?: Placement) => {
        if (disposed || !isRunning()) throw new Error('unavailable')
        if (!channel || channel.isClosed()) channel = openChannel(pid, started)
        const result = await channel.request(handle, placement)
        if (disposed || !isRunning() || (handle && result.handle !== handle)) throw new Error('unavailable')
        handle = result.handle
        return result
    }

    // 首次显示通常晚于子进程启动。绑定后句柄失效时禁止自动选择同进程的其他窗口。
    const locate = async () => {
        for (let attempt = 0; ; attempt++) {
            try {
                return await request()
            } catch (error) {
                if (
                    handle ||
                    disposed ||
                    !isRunning() ||
                    attempt >= 20 ||
                    !(error instanceof Error) ||
                    error.message !== 'unavailable'
                ) {
                    throw error
                }
                await new Promise((resolve) => setTimeout(resolve, 250))
            }
        }
    }

    const releaseDesktop = () => ipcRenderer.invoke('mirrorHost:release', mirrorId).catch(() => {})

    // 只有回读的父窗、边框、位置和尺寸全部匹配，才允许释放旧宿主。
    const move = async (target: Placement, current: Snapshot) => {
        try {
            const actual = await request(target)
            if (
                actual.host !== target.host ||
                actual.frame !== target.frame ||
                actual.minimized ||
                actual.maximized ||
                !matchesPlacement(actual.rect, target.rect)
            )
                throw new Error('failed')
        } catch (error) {
            if (!disposed && isRunning()) {
                await request({
                    host: current.host,
                    hostPid: attached?.hostPid,
                    rect: current.restored || current.rect,
                    frame: current.frame,
                }).catch(() => {})
            }
            throw error
        }
    }

    const apply = async (action: MirrorWindowAction | 'reflow', area?: Rect): Promise<MirrorWindowMode> => {
        if (disposed || !isRunning()) throw new Error('unavailable')
        const automatic = action === 'reflow'
        if (action === 'exitFullscreen' && mode !== 'fullscreen') return mode
        if (automatic && attached) return mode
        const current = await locate()
        if (automatic && (current.minimized || current.maximized)) return mode

        const {work, screen, frame} = current
        const bounds = current.restored || current.rect
        const original = normal || {rect: bounds, frame}
        if (action === 'merged' || action === 'desktop') {
            if (mode === action) return mode
            if (!mirrorId || (action === 'merged' && !area)) throw new Error('unavailable')
            const origin = attached ? original.rect : bounds
            const host: Host = await ipcRenderer.invoke(
                'mirrorHost:open',
                action,
                mirrorId,
                title,
                action === 'merged' ? area : origin,
            )
            try {
                await move({...host, frame: 0}, current)
            } catch (error) {
                if (action === 'desktop') await releaseDesktop()
                throw error
            }
            if (mode === 'desktop') await releaseDesktop()
            attached = host
            normal = original
            previous = undefined
            mode = action
            return mode
        }
        let next = mode
        if (action === 'exitFullscreen') next = previous?.mode || 'normal'
        else if (action === 'recover') next = 'normal'
        else if (action !== 'reflow') next = action

        let rect = screen
        if (action === 'exitFullscreen' && previous && sameRect(previous.work, work)) {
            rect = fit(previous.rect, work, 'normal')
        } else if (next !== 'fullscreen') {
            const source = attached || next === 'normal' || mode === 'fullscreen' ? original.rect : bounds
            rect = fit(source, work, next, action === 'recover')
        }
        const target = {host: '0', rect, frame: next === 'fullscreen' ? 0 : original.frame}
        if (
            attached ||
            current.minimized ||
            current.maximized ||
            target.frame !== frame ||
            !sameRect(rect, current.rect)
        ) {
            await move(target, current)
        }
        if (next === 'fullscreen' && mode !== 'fullscreen') {
            // 全屏期间释放了旧宿主，退出时恢复独立窗口。
            previous = attached ? {mode: 'normal', rect: original.rect, work} : {mode, rect: bounds, work}
        }
        if (mode === 'desktop') await releaseDesktop()
        attached = undefined
        if (next !== 'fullscreen') previous = undefined
        normal = next === 'normal' ? undefined : original
        mode = next
        return mode
    }

    const enqueue = <T>(operation: () => Promise<T>) => {
        const result = queue.then(operation)
        queue = result.then(
            () => {},
            () => {},
        )
        return result
    }
    const reflow = () => {
        void enqueue(() => apply('reflow')).catch(() => {})
    }
    window['__page'].onBroadcast('MirrorDisplayChange', reflow)
    return {
        setWindowMode: (action: MirrorWindowAction, area?: Rect) => enqueue(() => apply(action, area)),
        resizeMirrorHost: (expected: MirrorHostMode, rect: Rect) =>
            enqueue(async () => {
                if (!attached || mode !== expected || sameRect(attached.rect, rect)) return
                const actual = await request({...attached, rect, frame: 0})
                if (actual.host !== attached.host || !matchesPlacement(actual.rect, rect)) throw new Error('failed')
                attached.rect = rect
            }),
        dispose: () => {
            disposed = true
            channel?.close()
            window['__page'].offBroadcast('MirrorDisplayChange', reflow)
        },
    }
}
