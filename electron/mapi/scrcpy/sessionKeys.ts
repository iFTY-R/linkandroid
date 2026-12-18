import {canonicalKeys, SHORTCUT_CONFIG_KEY} from '../../lib/shortcutKeys'
import {
    activeProfile,
    bindingKeys,
    directionRoles,
    isFpsAction,
    needsRelease,
    sessionShortcuts,
    supportsShortcutMessage,
    type MirrorControls,
    type ShortcutItem,
    type ShortcutLayers,
} from '../../lib/shortcutProfiles'
import config from '../config/render'
import serve from '../serve/render'
import {createMappedAction} from './mappedAction'
import {watchMirrorKeys} from './mirrorKeys'

/** 主屏按当前设备的有效绑定注册热键，扩展客户端只补充旧协议无法表达的键位。 */
export function createSessionKeys(
    serial: string,
    pid: number,
    started: number,
    panel: (action: string) => void,
    sendText: (value: string) => Promise<boolean>,
    current: () => boolean,
    extended = false,
) {
    let controls = {shortcuts: true, mapping: true}
    let layers: ShortcutLayers = {ordinary: [], mapping: []}
    let stop: (() => void) | undefined
    let revision = 0
    let disposed = false

    function bind(next: MirrorControls) {
        if (disposed || !current()) return false
        const items = sessionShortcuts(layers, serial, next).flatMap((item, group) => {
            // 扩展客户端只接收可单次触发的首个组合键。附加键各自有独立的按压状态。
            const first = extended && supportsShortcutMessage(item) ? 1 : 0
            // 同一方向组的多个物理按键共享一个触点。先分配角色再过滤被覆盖的空槽。
            const roles = directionRoles(item.action.type)
            return bindingKeys(item).map((keys, index) => ({
                ...item, keys, group: 'direction:' + group, role: roles[index],
            })).slice(first).filter((entry) => entry.keys)
        })
        const mapping = items.map(({keys, action}, index) => ({
            id: String(index),
            keys,
            pasteFiles: canonicalKeys(keys) === 'Ctrl+V' && action.buttonId === 'clipboard_paste',
            hold: needsRelease(action),
            drag: action.type === 'drag',
            fpsOnly: action.type === 'fpsMouseTap' || action.type === 'fpsReloadTap',
        }))
        const controller = items.find((item) => item.action.type === 'fps')
        const fps = controller && {
            crosshair: controller.action.fpsCrosshair === true,
            ime: controller.action.fpsIme !== false,
        }
        const previous = stop
        const valid = () => !disposed && stop === close && current()
        const runner = createMappedAction(serial, panel, sendText, valid, resumeView)
        let active = false
        let paused = false
        let generation = 0
        let taps: ShortcutItem[] = []
        let sending: Promise<boolean> | undefined

        // 一个设备仅有一个活动触点。普通按压、摇杆和点按结束后再从视角起点按下。
        function resumeView() {
            if (!controller || !active || paused || taps.length || !valid()) return
            const request = ++generation
            void runner.fpsStart(controller).catch(() => {
                if (request === generation && valid()) toggle(false)
            })
        }

        function reset() {
            generation++
            taps = []
            sending = undefined
            runner.cancel()
        }

        function toggle(enabled: boolean) {
            reset()
            active = enabled
            paused = false
            release?.setFps(enabled)
            resumeView()
        }

        // 同一批快速点击依次执行。失焦、重新绑定或进入输入框时丢弃还没执行的点击。
        async function tap(item: ShortcutItem) {
            const {type, x, y} = item.action
            if (type === 'fpsSwitchTap') {
                active = !active
                release?.setFps(active)
            } else if (!active) return
            // 重载同时更新 Windows 端的采样原点，避免把点按期间的光标偏移带入下一帧。
            if (type === 'fpsReloadTap') release?.setFps(true)
            const queue = taps
            queue.push({...item, action: {type: 'tap', x, y}})
            if (queue.length > 1) return
            generation++
            while (queue.length && queue === taps && valid()) {
                await runner.run(queue[0]).catch(() => {})
                queue.shift()
            }
            if (queue === taps) resumeView()
        }

        async function submitInput(encoded: string) {
            const request = generation
            sending = sendText(Buffer.from(encoded, 'base64').toString('utf8')).catch(() => false)
            const sent = await sending
            if (!valid() || request !== generation) return
            sending = undefined
            release?.inputResult(sent)
        }

        async function finishInput() {
            const request = generation
            // 手机仍在粘贴时按下视角触点会移走输入焦点。
            await sending
            if (!valid() || request !== generation) return
            sending = undefined
            paused = false
            resumeView()
        }

        function dispatch(event: string) {
            if (!valid()) return
            if (event === 'blur') {
                active = paused = false
                return reset()
            }
            if (event === 'clipboard_paste') return panel(event)
            const [phase, id, dx, dy, width, height] = event.split(':')
            if (phase === 'fps' && active) {
                if (id === 'pause') {
                    paused = true
                    return reset()
                }
                if (id === 'text' && paused && !sending) return void submitInput(dx)
                if (id === 'resume' && paused) return void finishInput()
                if (id === 'move' && !paused) runner.fpsMove(Number(dx), Number(dy), Number(width), Number(height))
                return
            }
            const item = items[Number(id)]
            if (!item) return
            if (item.action.type === 'fps') return toggle(!active)
            if (paused) return
            if (isFpsAction(item.action.type)) return void tap(item)
            // 新的普通触点接管设备时，旧点击队列不能在其按住期间重新启动视角。
            if (taps.length && (phase === 'mapping' || (phase === 'down' && item.role !== 'full'))) taps = []
            if (item.role && (phase === 'down' || phase === 'up')) {
                return void runner.direction(item.group, item, item.role, phase === 'down').catch(() => {})
            }
            switch (phase) {
                case 'mapping':
                    return void runner.run(item).catch(() => {})
                case 'down':
                    return void runner.down(id, item).catch(() => {})
                case 'up':
                    return runner.up(id)
                case 'move':
                    return runner.move(id, Number(dx), Number(dy), Number(width), Number(height))
            }
        }
        const release: ReturnType<typeof watchMirrorKeys> | undefined = items.length
            ? watchMirrorKeys(pid, started, dispatch, false, {shortcuts: false, mapping, fps})
            : undefined
        function close() {
            reset()
            release?.()
        }
        stop = close
        previous?.()
        controls = next
        return true
    }

    async function reload() {
        const request = ++revision
        const [ordinary, state] = await Promise.all([
            config.get(SHORTCUT_CONFIG_KEY, []).catch(() => layers.ordinary),
            serve.shortcutProfiles().catch(() => undefined),
        ])
        if (disposed || request !== revision || !current()) return
        const mapping = state ? activeProfile(state, serial)?.items || [] : []
        layers = {ordinary: Array.isArray(ordinary) ? ordinary : [], mapping}
        bind(controls)
    }
    const changed = ({key}: {key: string}) => {
        if (key === SHORTCUT_CONFIG_KEY) void reload()
    }
    window['__page'].onBroadcast('ConfigChange', changed)
    window['__page'].onBroadcast('ShortcutProfilesChange', reload)
    void reload()
    return {
        set: bind,
        dispose() {
            disposed = true
            stop?.()
            window['__page'].offBroadcast('ConfigChange', changed)
            window['__page'].offBroadcast('ShortcutProfilesChange', reload)
        },
    }
}
