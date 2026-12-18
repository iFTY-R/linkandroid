import {app, BrowserWindow, ipcMain, nativeImage, screen, type IpcMainEvent, type Rectangle} from 'electron'
import {logoPath} from '../config/icon'
import {t} from '../config/lang'
import {WindowConfig} from '../config/window'
import {ConfigMain} from '../mapi/config/main'
import Log from '../mapi/log/main'

const {initWidth, initHeight, minWidth, minHeight} = WindowConfig

/** 坐标按工作区的全局 DIP 计算，副屏可能位于主屏左侧或上方。 */
function fitBounds(rect: Rectangle, area: Rectangle) {
    const width = Math.min(area.width, Math.max(minWidth, rect.width))
    const height = Math.min(area.height, Math.max(minHeight, rect.height))
    const x = Math.max(area.x, Math.min(rect.x, area.x + area.width - width))
    const y = Math.max(area.y, Math.min(rect.y, area.y + area.height - height))
    return {x, y, width, height}
}

function sameBounds(a: Rectangle, b: Rectangle) {
    return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

/** Windows 在分数缩放下会对无边框窗口向外取整。按实测偏差修正一次，避免循环调整。 */
function applyBounds(main: BrowserWindow, target: Rectangle) {
    if (sameBounds(main.getBounds(), target)) return
    main.setBounds(target)
    const actual = main.getBounds()
    if (process.platform === 'win32' && !sameBounds(actual, target)) {
        const [minWidth, minHeight] = main.getMinimumSize()
        main.setBounds({
            x: target.x * 2 - actual.x,
            y: target.y * 2 - actual.y,
            width: Math.max(minWidth, target.width * 2 - actual.width),
            height: Math.max(minHeight, target.height * 2 - actual.height),
        })
    }
}

function validRect(rect: Rectangle) {
    return (
        rect &&
        [rect.x, rect.y, rect.width, rect.height].every((n) => Number.isInteger(n) && Math.abs(n) < 1000000) &&
        rect.width > 0 &&
        rect.height > 0
    )
}

/** 创建窗口时直接采用已校正的普通态尺寸，避免首次显示后再跳到副屏。 */
export function desktopWindowOptions(settings: Record<string, any>) {
    const rect = settings.desktopRect
    const restore = settings.desktopRemember === true && validRect(rect)
    const area = (restore ? screen.getDisplayMatching(rect) : screen.getPrimaryDisplay()).workArea
    return {
        minWidth: Math.min(minWidth, area.width),
        minHeight: Math.min(minHeight, area.height),
        ...(restore
            ? fitBounds(rect, area)
            : {
                  center: true,
                  width: Math.min(initWidth, area.width),
                  height: Math.min(initHeight, area.height),
              }),
    }
}

function desktopWidget(bounds: Rectangle, content: string) {
    const win = new BrowserWindow({
        ...bounds,
        show: false,
        frame: false,
        transparent: true,
        resizable: false,
        focusable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        hasShadow: false,
        fullscreenable: false,
        webPreferences: {sandbox: true, contextIsolation: true, nodeIntegration: false},
    })
    const html = `<!doctype html><meta charset="utf-8"><style>
        body{margin:0;display:grid;place-items:center;height:100vh;user-select:none;overflow:hidden}
    </style>${content}`
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch((error) => {
        if (!win.isDestroyed()) {
            Log.error('DesktopWidget', error)
            win.destroy()
        }
    })
    return win
}

/** 独立于主窗的悬浮入口，按下时记住抓取点，移动时使用全局光标位置。 */
function floatingIcon(main: BrowserWindow) {
    const area = screen.getDisplayMatching(main.getBounds()).workArea
    const logo = nativeImage.createFromPath(logoPath).resize({width: 48}).toDataURL()
    const title = t('setting.desktopFloatTip').replace(/"/g, '&quot;')
    const widget = desktopWidget(
        {x: area.x + area.width - 84, y: area.y + Math.floor((area.height - 88) / 2), width: 60, height: 88},
        `<img draggable="false" width="48" src="${logo}" title="${title}" alt="LinkAndroid"
          style="cursor:move;box-shadow:0 2px 5px #0004;border-radius:14px;background:white;padding:2px">`,
    )
    widget.once('ready-to-show', () => widget.showInactive())
    let grab: Electron.Point | undefined
    widget.webContents.on('before-mouse-event', (_, mouse) => {
        if (mouse.type === 'mouseDown' && mouse.button === 'left') {
            if (mouse.clickCount === 2) {
                grab = undefined
                if (process.platform === 'darwin') app.dock.show()
                if (main.isMinimized()) main.restore()
                main.show()
                main.focus()
            } else {
                grab = {x: mouse.x, y: mouse.y}
            }
        } else if (mouse.type === 'mouseUp') {
            grab = undefined
        } else if (grab && mouse.type === 'mouseMove') {
            const cursor = screen.getCursorScreenPoint()
            const work = screen.getDisplayNearestPoint(cursor).workArea
            widget.setPosition(
                Math.max(work.x, Math.min(work.x + work.width - 60, cursor.x - grab.x)),
                Math.max(work.y, Math.min(work.y + work.height - 88, cursor.y - grab.y)),
            )
        }
    })
    return widget
}

/** 仅在左右外沿收起。窗口跨过相邻显示器时，保留正常跨屏拖动。 */
function edgeTab(rect: Rectangle) {
    const display = screen.getDisplayMatching(rect)
    const area = display.workArea
    const left = rect.x <= area.x + 12
    if (!left && rect.x + rect.width < area.x + area.width - 12) return
    if (rect.width >= area.width) return
    const boundary = display.bounds.x + (left ? 0 : display.bounds.width)
    const neighbor = screen
        .getAllDisplays()
        .some(
            ({id, bounds}) =>
                id !== display.id &&
                bounds.y < rect.y + rect.height &&
                bounds.y + bounds.height > rect.y &&
                (left
                    ? bounds.x < boundary && bounds.x + bounds.width >= boundary
                    : bounds.x <= boundary && bounds.x + bounds.width > boundary),
        )
    if (neighbor) return
    const normal = fitBounds(rect, area)
    const x = left ? area.x : area.x + area.width - 32
    const y = normal.y + Math.floor((normal.height - 80) / 2)
    return {x, y, width: 32, height: 80}
}

/** 收起只隐藏主窗，触边、托盘和悬浮图标共用主窗 show 事件复位。 */
function watchEdge(main: BrowserWindow) {
    let tab: BrowserWindow | undefined
    let outsideSince = 0
    let armed = false
    const reset = () => {
        armed = false
        outsideSince = 0
        tab?.hide()
    }
    const moved = () => {
        armed = true
        outsideSince = 0
    }
    main.on('move', moved)
    main.on('resize', moved)
    main.on('show', reset)
    main.on('restore', reset)
    const timer = setInterval(() => {
        if (!main.isVisible() || main.isMaximized() || main.isFullScreen() || main.isMinimized() || !main.isEnabled()) {
            outsideSince = 0
            return
        }
        const rect = main.getBounds()
        const {x, y} = screen.getCursorScreenPoint()
        if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) {
            moved()
            return
        }
        if (!armed) return
        if (!outsideSince) outsideSince = Date.now()
        if (Date.now() - outsideSince < 500) return
        armed = false
        const bounds = edgeTab(rect)
        if (!bounds) return
        // 拖过外沿也能从可见区域展开，保留原本就处于工作区内的坐标。
        applyBounds(main, fitBounds(rect, screen.getDisplayMatching(rect).workArea))
        if (!tab) {
            const handle = desktopWidget(
                bounds,
                '<div style="width:100%;height:100%;background:#165dff;border-radius:6px;cursor:pointer"></div>',
            )
            tab = handle
            handle.webContents.on('before-mouse-event', (_, mouse) => {
                if (handle.isVisible() && ['mouseEnter', 'mouseMove', 'mouseDown'].includes(mouse.type)) main.show()
            })
            handle.on('closed', () => {
                if (tab && !main.isDestroyed() && !main.isVisible()) main.show()
                tab = undefined
            })
        }
        tab.setBounds(bounds)
        tab.showInactive()
        main.hide()
    }, 100)
    return () => {
        clearInterval(timer)
        main.off('move', moved)
        main.off('resize', moved)
        main.off('show', reset)
        main.off('restore', reset)
        if (tab?.isVisible() && !main.isDestroyed()) main.show()
        const handle = tab
        tab = undefined
        handle?.destroy()
    }
}

export function bindDesktopWindow(main: BrowserWindow, settings: Record<string, any>) {
    let icon: BrowserWindow | undefined
    let stopEdge: (() => void) | undefined
    let saveTimer: ReturnType<typeof setTimeout>
    let remember = settings.desktopRemember === true
    if (remember && validRect(settings.desktopRect)) {
        const area = screen.getDisplayMatching(settings.desktopRect).workArea
        applyBounds(main, fitBounds(settings.desktopRect, area))
    }
    // 仅回写用户改过的几何，避免系统取整误差随启动次数累积。
    let previous = main.getNormalBounds()
    let opacity: unknown = settings.desktopOpacity
    const applyOpacity = (value: unknown) => {
        if (process.platform !== 'linux') {
            const percent =
                typeof value === 'number' && Number.isFinite(value)
                    ? Math.max(30, Math.min(Math.round(value), 100))
                    : 100
            main.setOpacity(percent / 100)
        }
    }
    const preview = (event: IpcMainEvent, value: number | null) => {
        if (event.sender === main.webContents) applyOpacity(value ?? opacity)
    }
    const setIcon = (enabled: boolean) => {
        if (!enabled) icon?.destroy()
        else if (!icon) {
            icon = floatingIcon(main)
            icon.on('closed', () => {
                icon = undefined
            })
        }
    }
    const setEdge = (enabled: boolean) => {
        stopEdge?.()
        stopEdge = enabled ? watchEdge(main) : undefined
    }
    // 退出前同步触发配置写入，最大化、全屏或最小化时仍读取普通态几何。
    const saveRect = (force = false) => {
        clearTimeout(saveTimer)
        if (!remember || main.isDestroyed()) return
        const rect = main.getNormalBounds()
        if (!validRect(rect)) return
        if (!force && sameBounds(rect, previous)) return
        ConfigMain.set('desktopRect', rect)
            .then(() => {
                previous = rect
            })
            .catch((error) => Log.error('DesktopRect', error))
    }
    const scheduleSave = () => {
        if (!remember) return
        clearTimeout(saveTimer)
        saveTimer = setTimeout(saveRect, 350)
    }
    const change = (key: string, value: unknown) => {
        if (key === 'desktopTop') main.setAlwaysOnTop(value === true)
        if (key === 'desktopFloat') setIcon(value === true)
        if (key === 'desktopEdge') setEdge(value === true)
        if (key === 'desktopOpacity') {
            opacity = value
            applyOpacity(value)
        }
        if (key === 'desktopRemember') {
            remember = value === true
            saveRect(true)
        }
    }
    const adjustBounds = () => {
        const rect = main.getBounds()
        const area = screen.getDisplayMatching(rect).workArea
        main.setMinimumSize(Math.min(minWidth, area.width), Math.min(minHeight, area.height))
        applyBounds(main, fitBounds(rect, area))
    }
    // 显示器变化时，若主窗正处于特殊状态，等回到普通态再校正。
    let pendingAdjustment = false
    const adjust = () => {
        if (stopEdge) setEdge(true)
        if (icon) {
            setIcon(false)
            setIcon(true)
        }
        pendingAdjustment = main.isMaximized() || main.isFullScreen() || main.isMinimized()
        if (!pendingAdjustment) adjustBounds()
    }
    const onRestore = () => {
        if (pendingAdjustment) adjust()
    }
    main.on('restore', onRestore)
    main.on('unmaximize', onRestore)
    main.on('leave-full-screen', onRestore)
    applyOpacity(opacity)
    if (settings.desktopTop === true) main.setAlwaysOnTop(true)
    setIcon(settings.desktopFloat === true)
    setEdge(settings.desktopEdge === true)
    const unsubscribe = ConfigMain.onChange(change)
    ipcMain.on('config:previewDesktopOpacity', preview)
    main.on('move', scheduleSave)
    main.on('resize', scheduleSave)
    main.on('close', () => saveRect())
    screen.on('display-added', adjust)
    screen.on('display-removed', adjust)
    screen.on('display-metrics-changed', adjust)
    main.once('closed', () => {
        clearTimeout(saveTimer)
        unsubscribe()
        ipcMain.off('config:previewDesktopOpacity', preview)
        screen.off('display-added', adjust)
        screen.off('display-removed', adjust)
        screen.off('display-metrics-changed', adjust)
        stopEdge?.()
        icon?.destroy()
    })
}
