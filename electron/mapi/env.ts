import electron, {BrowserWindow} from 'electron'
import {Log} from './log'

export const AppEnv = {
    isInit: false,
    appRoot: null as string,
    appData: null as string,
    userData: null as string,
    dataRoot: null as string,
    // 默认数据根目录与是否为默认目录（非默认时前端提示用户实际存储位置）
    dataRootDefault: null as string,
    dataRootIsDefault: true,
}

export const AppRuntime = {
    fileHubRoot: null as string,
    splashWindow: null as BrowserWindow | null,
    mainWindow: null as BrowserWindow,
    windows: {} as Record<string, BrowserWindow>,
}

/** 启动期间从托盘、悬浮球或第二个实例唤起应用时，只激活当前的启动窗口。 */
export function showMainWindow() {
    const target = AppRuntime.splashWindow ?? AppRuntime.mainWindow
    if (!target || target.isDestroyed()) return
    if (target.isMinimized()) target.restore()
    target.show()
    target.focus()
}

export const waitAppEnvReady = async () => {
    while (!AppEnv.isInit) {
        await new Promise((resolve) => {
            setTimeout(resolve, 1000)
        })
    }
}

export const callHandleFromMainOrRender = async (name: string, ...args) => {
    if (electron.ipcRenderer) {
        return electron.ipcRenderer.invoke(name, ...args)
    } else {
        // @ts-ignore
        const func = electron.ipcMain._invokeHandlers.get(name)
        if (func) {
            return func(...args)
        } else {
            Log.error(`No handler found for ${name}`)
            return null
        }
    }
}
