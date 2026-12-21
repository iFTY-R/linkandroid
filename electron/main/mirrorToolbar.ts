import {BrowserWindow, ipcMain, screen, type IpcMainEvent, type Rectangle} from 'electron'
import type {MirrorToolbarOptions as ToolbarOptions} from '../../src/types/Device'
import {handleLength, handleWidth, toolbarHtml, toolbarWidth} from '../../src/lib/mirrorToolbarView'
import {openMirrorAutomation} from './mirrorAutomation'
import type {AutomationEvent} from '../../src/types/MirrorAutomation'

/** 以可见部分为中心。收展优先共用同一条边，避免贴近屏幕边缘时把手跳到另一侧。 */
function placement(rect: Rectangle, options: ToolbarOptions) {
    const mirror = screen.screenToDipRect(null, rect)
    const area = screen.getDisplayMatching(mirror).workArea
    const top = Math.max(area.y, mirror.y)
    const left = Math.max(area.x, mirror.x)
    const right = mirror.x + mirror.width
    const bottom = mirror.y + mirror.height
    const endX = area.x + area.width
    const endY = area.y + area.height
    const width = Math.min(endX, right) - left
    const height = Math.min(endY, bottom) - top
    if (height <= 0 || width <= 0) return

    const {collapsed, nativeActions} = options
    const thickness = collapsed ? handleWidth : toolbarWidth
    const length = collapsed ? handleLength : nativeActions ? 600 : 80
    // 17 个按钮至少各占 24 DIP，五组各有 8 DIP 间距。
    const canDockBelow = endY - bottom >= toolbarWidth
    const canDockAbove = mirror.y - area.y >= toolbarWidth
    const canDockRight = endX - right >= toolbarWidth
    const canDockLeft = mirror.x - area.x >= toolbarWidth
    if (width >= (nativeActions ? 448 : 80) && (mirror.width > mirror.height || !(canDockRight || canDockLeft))
        && (canDockBelow || canDockAbove)) {
        const span = Math.min(length, width)
        const x = left + Math.floor((width - span) / 2)
        const y = canDockBelow ? bottom : mirror.y - thickness
        return {bounds: {x, y, width: span, height: thickness}, left: !canDockBelow, horizontal: true}
    }
    if (!(canDockRight || canDockLeft)) return
    const span = Math.min(length, height)
    const x = canDockRight ? right : mirror.x - thickness
    const y = top + Math.floor((height - span) / 2)
    return {bounds: {x, y, width: thickness, height: span}, left: !canDockRight, horizontal: false}
}

function toolbarPage(options: ToolbarOptions, left: boolean, horizontal: boolean) {
    const body = toolbarHtml({...options, left, horizontal, embedded: false})
    const page = `<!doctype html><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
        <style>html,body{height:100%;margin:0;overflow:hidden;background:transparent;user-select:none}</style>
        ${body}`
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(page)
}

/** 每个独立投屏有自己的工具窗。主窗可以最小化，工具窗只随所属投屏的前台状态显隐。 */
export function bindMirrorToolbar(main: BrowserWindow) {
    type Panel = {
        win: BrowserWindow
        rect: Rectangle | null
        options: ToolbarOptions
        bounds: Rectangle
        key: string
        revision: number
        ready: boolean
        automation?: ReturnType<typeof openMirrorAutomation>
    }
    const panels = new Map<string, Panel>()
    const owner = main.webContents

    function release(id: string) {
        const panel = panels.get(id)
        panels.delete(id)
        panel?.automation?.destroy()
        if (panel && !panel.win.isDestroyed()) panel.win.destroy()
    }

    function open(id: string, bounds: Rectangle, options: ToolbarOptions): Panel {
        const win = new BrowserWindow({
            ...bounds,
            transparent: true,
            backgroundColor: '#00000000',
            frame: false,
            thickFrame: false,
            show: false,
            focusable: false,
            alwaysOnTop: true,
            skipTaskbar: true,
            resizable: false,
            movable: false,
            hasShadow: false,
            fullscreenable: false,
            webPreferences: {sandbox: true, contextIsolation: true, nodeIntegration: false},
        })
        const panel: Panel = {win, rect: null, bounds, options, key: '', revision: 0, ready: false}
        panels.set(id, panel)
        // 工具页没有脚本或设备标识。只认本窗可见的固定动作，过期窗口不能转发点击。
        win.webContents.setWindowOpenHandler(() => ({action: 'deny'}))
        win.webContents.on('will-navigate', (event) => {
            event.preventDefault()
            if (panels.get(id) !== panel || !panel.ready || !panel.rect || !win.isVisible() || owner.isDestroyed()) return
            const action = /^https:\/\/mirror\.invalid\/tool\/([a-z_]+)$/.exec(event.url)?.[1]
            if (action && panel.options.labels[action] && panel.options.collapsed === (action === 'expand')) {
                if (action === 'automation' && panel.options.nativeActions) {
                    panel.automation ??= openMirrorAutomation(owner, id, () => { panel.automation = undefined })
                    panel.automation.toggle(panel.rect, panel.bounds)
                    return
                }
                owner.send('mirrorToolbar:action', id, action)
            }
        })
        win.once('closed', () => {
            if (panels.get(id) === panel) release(id)
        })
        return panel
    }

    function position(id: string, rect: Rectangle | null, options: ToolbarOptions) {
        let panel = panels.get(id)
        const target = rect && placement(rect, options)
        if (!target) {
            if (panel) {
                panel.rect = rect
                panel.options = options
                panel.automation?.position(null)
                panel.win.hide()
            }
            return
        }
        const {bounds, left, horizontal} = target
        panel ??= open(id, bounds, options)
        const previous = panel.bounds
        panel.rect = rect
        panel.options = options
        panel.bounds = bounds
        panel.automation?.position(rect, bounds)
        const {win} = panel
        // 分数缩放下 setPosition 会把取整后的尺寸反复换算，拖动越远窗口越大。
        // 用原始 DIP 尺寸定位，Windows 最小窗宽溢出的透明部分只在尺寸变化时裁剪。
        const resized = bounds.width !== previous.width || bounds.height !== previous.height
        if (resized || bounds.x !== previous.x || bounds.y !== previous.y) win.setBounds(bounds)
        if (resized || !panel.key) {
            win.setShape(options.collapsed ? [{x: 0, y: 0, width: bounds.width, height: bounds.height}] : [])
        }

        // 移动只更新位置。内容重载可能与切屏、收起或退出交错，仅最新就绪页可显示。
        const key = JSON.stringify([left, horizontal, options])
        function show() {
            if (win.isVisible()) return
            win.showInactive()
            // 前台窗口刚被提升时，恢复工具窗的层级且保留投屏输入焦点。
            win.moveTop()
        }
        if (key === panel.key) {
            if (panel.ready) show()
            return
        }
        panel.key = key
        panel.ready = false
        const revision = ++panel.revision
        const current = () => panels.get(id) === panel && panel.revision === revision
        win.loadURL(toolbarPage(options, left, horizontal)).then(() => {
            if (!current()) return
            panel.ready = true
            if (panel.rect && placement(panel.rect, panel.options)) show()
        }).catch(() => {
            if (current()) release(id)
        })
    }

    function update(event: IpcMainEvent, id: string, rect: Rectangle | null, options: ToolbarOptions | null) {
        if (event.sender !== owner || event.senderFrame !== owner.mainFrame || typeof id !== 'string' || !id) return
        if (!options) return release(id)
        if (
            typeof options.collapsed !== 'boolean' ||
            typeof options.recording !== 'boolean' ||
            typeof options.nativeActions !== 'boolean' ||
            !options.labels ||
            Object.values(options.labels).some((label) => typeof label !== 'string')
        ) return
        if (rect && (![rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) || rect.width <= 0 || rect.height <= 0)) return
        position(id, rect, options)
    }

    function reflow() {
        for (const [id, panel] of Array.from(panels)) {
            if (panel.rect) position(id, panel.rect, panel.options)
        }
    }

    function releaseAll() {
        for (const id of Array.from(panels.keys())) release(id)
    }
    function automationEvent(event: IpcMainEvent, id: string, instance: number, data: AutomationEvent) {
        if (event.sender === owner && event.senderFrame === owner.mainFrame) {
            panels.get(id)?.automation?.send(instance, data)
        }
    }
    ipcMain.on('mirrorAutomation:event', automationEvent)
    ipcMain.on('mirrorToolbar:update', update)
    screen.on('display-metrics-changed', reflow)
    screen.on('display-removed', reflow)
    owner.on('render-process-gone', releaseAll)
    owner.on('did-start-navigation', (event) => {
        if (event.isMainFrame && !event.isSameDocument) releaseAll()
    })
    main.once('closed', () => {
        ipcMain.off('mirrorToolbar:update', update)
        ipcMain.off('mirrorAutomation:event', automationEvent)
        screen.off('display-metrics-changed', reflow)
        screen.off('display-removed', reflow)
        releaseAll()
    })
}
