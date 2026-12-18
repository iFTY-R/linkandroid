import {BrowserWindow, ipcMain, screen, type IpcMainEvent, type IpcMainInvokeEvent, type Rectangle} from 'electron'
import {handleWidth, toolbarHtml, toolbarWidth} from '../../src/lib/mirrorToolbarView'
import type {MirrorToolbarOptions} from '../../src/types/Device'
import {t} from '../lib/i18n'

const header = 42
const grip = 9

type DesktopPanel = {
    win: BrowserWindow
    offline: boolean
    toolbar: string
    toolbarWidth: number
}

/** 桌面宿主通过固定链接提交操作，所有导航由主进程拦截，不向页面开放 Node 或 IPC。 */
function sidebarPage(title: string) {
    const label = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    return (
        'data:text/html;charset=utf-8,' +
        encodeURIComponent(`<!doctype html><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
        <title>${label}</title>
        <style>
            body{margin:0;background:#15181e;color:#e3e8ef;font:14px "Microsoft YaHei",sans-serif;user-select:none}
            header{display:flex;align-items:center;gap:10px;padding:0 14px;height:${header}px;background:#272d37}
            header span{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
            header a,main a{color:#9acaff;text-decoration:none}
            header a:hover,main a:hover{text-decoration:underline}
            aside{position:fixed;left:0;width:${grip}px;top:0;bottom:0;background:#363e4c;cursor:ew-resize}
            body:focus-within aside,aside:hover{background:#478cdc}
            #tools{position:fixed;top:${header}px;right:0;height:calc(100% - ${header}px)}
            main{margin-top:35vh;text-align:center}
        </style>
        <aside title="${t('device.windowMode.drag')}"></aside>
        <header><span>${label}</span><a href="https://mirror.invalid/detach">${t('device.windowMode.exitDesktop')}</a></header>
        <div id="tools"></div>
        <main hidden>${t('device.windowMode.offline')}<p><a href="https://mirror.invalid/retry">${t('device.windowMode.retry')}</a></p></main>`)
    )
}

/** 原生子窗的坐标相对客户区，以物理像素计。只在桌面宿主进行 DIP 换算。 */
function childRect({win, toolbarWidth}: DesktopPanel) {
    const bounds = win.getContentBounds()
    const scale = screen.getDisplayMatching(bounds).scaleFactor
    const x = Math.round(grip * scale)
    const y = Math.round(header * scale)
    // 按左右边界分别取整，避免小数缩放下原生窗口多占工具栏一个像素。
    const right = Math.round((bounds.width - toolbarWidth) * scale)
    return {x, y, width: right - x, height: Math.round(bounds.height * scale) - y}
}

function nativeHost(win: BrowserWindow, rect: Rectangle) {
    const handle = win.getNativeWindowHandle()
    const host = handle.length === 8 ? handle.readBigUInt64LE().toString() : handle.readUInt32LE().toString()
    return {host, hostPid: process.pid, rect}
}

/** 主窗口拥有所有宿主。以镜像会话区分侧栏，防止旧窗口的关闭事件释放新会话。 */
export function bindMirrorHosts(main: BrowserWindow) {
    const panels = new Map<string, DesktopPanel>()

    function trusted(event: IpcMainInvokeEvent | IpcMainEvent, id: string) {
        return (
            !main.isDestroyed() &&
            event.sender === main.webContents &&
            event.senderFrame === main.webContents.mainFrame &&
            typeof id === 'string' &&
            id.length > 0 &&
            process.platform === 'win32'
        )
    }

    function validate(event: IpcMainInvokeEvent, id: string) {
        if (!trusted(event, id)) throw new Error('无效的镜像宿主请求')
    }

    function release(id: string) {
        const win = panels.get(id)?.win
        panels.delete(id)
        if (win && !win.isDestroyed()) win.destroy()
    }

    function notify(id: string, action: 'resize' | 'detach' | 'retry' | 'lost', rect?: Rectangle) {
        if (!main.isDestroyed() && !main.webContents.isDestroyed()) {
            main.webContents.send('mirrorHost:event', id, action, rect)
        }
    }

    // 只替换工具栏节点。重载宿主页会影响嵌入的原生窗口和当前键盘焦点。
    async function updateToolbar(event: IpcMainEvent, id: string, options: MirrorToolbarOptions | null) {
        if (!trusted(event, id)) return
        const panel = panels.get(id)
        if (!panel || panel.offline || panel.win.isDestroyed()) return
        if (
            options !== null && (
                typeof options?.collapsed !== 'boolean' ||
                typeof options.recording !== 'boolean' ||
                !options.labels ||
                Object.values(options.labels).some((label) => typeof label !== 'string')
            )
        ) return
        const html = options ? toolbarHtml({...options, left: false, embedded: true, nativeActions: false}) : ''
        if (html === panel.toolbar) return
        panel.toolbar = html
        try {
            await panel.win.webContents.executeJavaScript(
                `document.getElementById('tools').innerHTML = ${JSON.stringify(html)}; void 0`,
            )
        } catch {
            // 页面在异步更新期间可能已销毁。仍在线时允许下次推送重新渲染。
            if (panel.toolbar === html) panel.toolbar = ''
            return
        }
        if (panels.get(id) !== panel || panel.offline || panel.toolbar !== html) return
        const width = options ? (options.collapsed ? handleWidth : toolbarWidth) : 0
        if (panel.toolbarWidth === width) return
        panel.toolbarWidth = width
        if (!panel.win.isMinimized()) notify(id, 'resize', childRect(panel))
    }
    ipcMain.on('mirrorHost:toolbar', updateToolbar)

    // 拔出显示器和改变 DPI 时，按当前工作区重新贴边并通知子窗换算坐标。
    function reflow() {
        for (const [id, panel] of Array.from(panels)) {
            const {win} = panel
            if (win.isDestroyed() || win.isMinimized()) continue
            const bounds = win.getBounds()
            const area = screen.getDisplayMatching(bounds).workArea
            const min = Math.min(240, area.width)
            const max = Math.max(min, Math.floor(area.width * 0.65))
            const width = Math.min(max, Math.max(min, bounds.width))
            win.setMinimumSize(min, 0)
            win.setMaximumSize(max, area.height)
            win.setBounds({x: area.x + area.width - width, y: area.y, width, height: area.height})
            notify(id, 'resize', childRect(panel))
        }
    }
    screen.on('display-removed', reflow)
    screen.on('display-metrics-changed', reflow)

    ipcMain.handle(
        'mirrorHost:open',
        async (event, mode: 'merged' | 'desktop', id: string, title: string, bounds?: Rectangle) => {
            validate(event, id)
            if (
                bounds &&
                (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger) ||
                    bounds.width <= 0 ||
                    bounds.height <= 0)
            )
                throw new Error('镜像区域无效')
            if (mode === 'merged' && bounds) return nativeHost(main, bounds)
            if (mode !== 'desktop' || panels.has(id)) throw new Error('无法创建镜像宿主')

            const origin = bounds ? screen.screenToDipRect(null, bounds) : main.getBounds()
            const area = screen.getDisplayMatching(origin).workArea
            const minWidth = Math.min(240, area.width)
            const maxWidth = Math.max(minWidth, Math.floor(area.width * 0.65))
            const width = Math.min(maxWidth, Math.max(minWidth, bounds ? origin.width + grip : 380))
            const win = new BrowserWindow({
                x: area.x + area.width - width,
                y: area.y,
                width,
                height: area.height,
                minWidth,
                maxWidth,
                frame: false,
                show: false,
                movable: false,
                maximizable: false,
                fullscreenable: false,
                autoHideMenuBar: true,
                webPreferences: {sandbox: true, contextIsolation: true, nodeIntegration: false},
            })
            const panel = {win, offline: false, toolbar: '', toolbarWidth: 0}
            panels.set(id, panel)
            const active = () => panels.get(id) === panel
            win.on('will-resize', (event, _, details) => {
                if (details.edge !== 'left') event.preventDefault()
            })
            win.on('restore', reflow)
            win.on('resize', () => {
                if (active() && !win.isMinimized()) notify(id, 'resize', childRect(panel))
            })
            win.webContents.on('will-navigate', (event) => {
                event.preventDefault()
                if (!active() || main.isDestroyed() || main.webContents.isDestroyed()) return
                const {url} = event
                if (url === 'https://mirror.invalid/detach') win.close()
                if (panel.offline && url === 'https://mirror.invalid/retry') notify(id, 'retry')
                // 使用本次模板实际生成的固定动作链接作白名单，折叠时只允许展开。
                const action = /^https:\/\/mirror\.invalid\/tool\/([a-z_]+)$/.exec(url)?.[1]
                if (action && !panel.offline && panel.toolbar.includes(`href="${url}"`)) {
                    main.webContents.send('mirrorToolbar:action', id, action)
                }
            })
            win.webContents.setWindowOpenHandler(() => ({action: 'deny'}))
            win.on('close', (event) => {
                // 等待原生子窗解除父子关系，直接销毁父 HWND 会连带关闭镜像。
                if (!active()) return
                event.preventDefault()
                notify(id, 'detach')
            })
            win.once('closed', () => {
                if (!active()) return
                panels.delete(id)
                notify(id, 'lost')
            })
            try {
                await win.loadURL(sidebarPage(title))
                if (!active()) throw new Error('桌面镜像已关闭')
                win.show()
                return nativeHost(win, childRect(panel))
            } catch (error) {
                if (active()) release(id)
                throw error
            }
        },
    )
    ipcMain.handle('mirrorHost:offline', async (event, id: string) => {
        validate(event, id)
        const panel = panels.get(id)
        if (!panel) return
        panel.offline = true
        panel.toolbar = ''
        panel.toolbarWidth = 0
        await panel.win.webContents.executeJavaScript(
            "document.getElementById('tools').replaceChildren(); document.querySelector('main').hidden = false",
        )
    })
    ipcMain.handle('mirrorHost:release', (event, id: string) => {
        validate(event, id)
        release(id)
    })
    const releaseAll = () => {
        for (const id of Array.from(panels.keys())) release(id)
    }
    main.webContents.on('render-process-gone', releaseAll)
    main.webContents.on('did-start-navigation', (event) => {
        if (event.isMainFrame && !event.isSameDocument) releaseAll()
    })
    main.once('closed', () => {
        screen.off('display-removed', reflow)
        screen.off('display-metrics-changed', reflow)
        ipcMain.off('mirrorHost:toolbar', updateToolbar)
        releaseAll()
        for (const action of ['open', 'release', 'offline']) ipcMain.removeHandler('mirrorHost:' + action)
    })
}
