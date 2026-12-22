import {BrowserWindow, screen, type Rectangle, type WebContents} from 'electron'
import {join} from 'node:path'
import {MAIN_DIST, rendererLoadPath} from '../lib/env-main'
import type {AutomationCommand, AutomationEvent} from '../../src/types/MirrorAutomation'
import {debugProblem, ruleProblem} from '../../src/lib/mirrorRuleSchema'

/** 在工作区内优先靠右，空间不足时换边或缩窄。横排快捷栏不占侧向宽度。 */
export function automationBounds(mirror: Rectangle, bar: Rectangle, area: Rectangle, preferred: number): Rectangle {
    const end = area.x + area.width
    const right = Math.max(mirror.x + mirror.width, bar.x + bar.width)
    const left = Math.min(mirror.x, bar.x)
    const rightSpace = end - right
    const leftSpace = left - area.x
    const onRight = rightSpace >= preferred || (leftSpace < preferred && rightSpace >= leftSpace)
    const room = onRight ? rightSpace : leftSpace
    const width = Math.min(area.width, preferred, Math.max(320, room))
    const height = Math.min(area.height, Math.max(400, mirror.height))
    const y = Math.max(area.y, Math.min(mirror.y, area.y + area.height - height))
    // 两侧都放不下时允许局部覆盖画面，保留快捷栏和收起按钮。
    let x = onRight ? right : left - width
    if (room < width && bar.x >= mirror.x + mirror.width && onRight) x = bar.x - width
    if (room < width && bar.x + bar.width <= mirror.x && !onRight) x = bar.x + bar.width
    return {x: Math.max(area.x, Math.min(x, end - width)), y, width, height}
}

/** 一个侧窗只绑定一个投屏。收起时保留编辑器和试跑，销毁时通知主窗停止。 */
export function openMirrorAutomation(owner: WebContents, id: string, closed: () => void) {
    const win = new BrowserWindow({
        frame: false,
        thickFrame: false,
        show: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        movable: false,
        fullscreenable: false,
        backgroundColor: '#1f242e',
        webPreferences: {
            preload: join(MAIN_DIST, 'automation/automation.cjs'),
            sandbox: true, contextIsolation: true, nodeIntegration: false,
        },
    })
    const contents = win.webContents
    const instance = contents.id
    let ready = false
    let expanded = false
    let preferred = 380
    let anchor: {rect: Rectangle; bar: Rectangle} | undefined
    let previous: Rectangle | undefined

    function layout() {
        if (!expanded || !anchor || !ready) {
            if (win.isVisible()) win.hide()
            return
        }
        const mirror = screen.screenToDipRect(null, anchor.rect)
        const area = screen.getDisplayMatching(mirror).workArea
        const bounds = automationBounds(mirror, anchor.bar, area, preferred)
        if (!previous || bounds.x !== previous.x || bounds.y !== previous.y ||
            bounds.width !== previous.width || bounds.height !== previous.height) {
            win.setBounds(bounds)
            previous = bounds
        }
        if (!win.isVisible()) win.showInactive()
    }

    function position(rect: Rectangle | null, bar?: Rectangle) {
        anchor = rect && bar ? {rect, bar} : undefined
        layout()
    }

    function destroy() {
        if (!win.isDestroyed()) win.destroy()
    }

    // 主窗负责运行。侧窗没有通用 IPC 接口，无法指定目标设备或跨窗发送命令。
    contents.setWindowOpenHandler(() => ({action: 'deny'}))
    contents.on('will-navigate', (event) => event.preventDefault())
    contents.ipc.on('automation:command', (event, command: AutomationCommand) => {
        if (event.senderFrame !== contents.mainFrame || owner.isDestroyed() || !command) return
        if (command.type === 'ready') {
            ready = true
            layout()
        } else if (command.type === 'close') {
            expanded = false
            return layout()
        } else if (command.type === 'resize') {
            preferred = command.width === 540 ? 540 : 380
            return layout()
        } else if (!ready || !expanded || !win.isVisible()) return
        if (!['ready', 'list', 'load', 'generate', 'run', 'stop', 'save', 'inspect', 'hongguo',
            'rules', 'saveRule', 'removeRule', 'startRule', 'generateRule', 'debugRule', 'debugControl'].includes(command.type)) return
        if (command.type === 'debugRule') {
            const message = debugProblem(command)
            if (message) {
                contents.send('automation:event', {type: 'debugProgress', requestId: command.requestId, stage: 'failed', message})
                return
            }
        }
        if (command.type === 'debugControl' && (typeof command.requestId !== 'string' ||
            !['pause', 'next', 'continue'].includes(command.operation))) return
        if (command.type === 'generateRule') {
            const {requestId, prompt, draft} = command
            if (typeof requestId !== 'string' || !requestId || requestId.length > 80) return
            let error = ''
            if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000) error = '请填写 1 至 4000 字的规则需求'
            else if (draft?.template !== 'custom') error = 'AI 编辑仅支持自定义规则'
            else error = ruleProblem(draft, 'generate')
            if (error) {
                contents.send('automation:event', {type: 'ruleGenerated', requestId, error})
                return
            }
        }
        if ((command.type === 'removeRule' || command.type === 'startRule') && typeof command.id !== 'string') return
        if (command.type === 'saveRule') {
            const message = ruleProblem(command.rule)
            if (message) {
                contents.send('automation:event', {type: 'error', action: 'saveRule', message})
                return
            }
        }
        if (command.type === 'load' && !Number.isSafeInteger(command.id)) return
        if (command.type === 'inspect' && command.purpose !== undefined && command.purpose !== 'rule') return
        if (command.type === 'hongguo' && command.autoResume !== undefined && typeof command.autoResume !== 'boolean') return
        if ((command.type === 'run' || command.type === 'save' || command.type === 'generate') &&
            typeof command.code !== 'string') return
        if (command.type === 'generate' && typeof command.prompt !== 'string') return
        if (command.type === 'save' && typeof command.name !== 'string') return
        owner.send('mirrorAutomation:command', id, instance, command)
    })
    contents.on('render-process-gone', destroy)
    contents.on('did-fail-load', (_, code, _description, _url, mainFrame) => {
        if (mainFrame && code !== -3) destroy()
    })
    win.once('closed', () => {
        closed()
        if (!owner.isDestroyed()) {
            owner.send('mirrorToolbar:companion', id, 0)
            owner.send('mirrorAutomation:command', id, instance, null)
        }
    })
    // Windows HWND 的有效值在低 32 位，绑定后允许输入焦点停在侧窗。
    owner.send('mirrorToolbar:companion', id, win.getNativeWindowHandle().readUInt32LE())
    rendererLoadPath(win, 'page/automation.html')
    return {
        position, destroy,
        toggle(rect: Rectangle, bar: Rectangle) {
            expanded = !expanded
            position(rect, bar)
        },
        send(target: number, data: AutomationEvent) {
            if (target === instance && !contents.isDestroyed()) contents.send('automation:event', data)
        },
    }
}
