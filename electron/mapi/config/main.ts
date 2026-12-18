import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {AppEnv} from '../env'
import fs from 'node:fs'
import {ipcMain} from 'electron'
import {Events} from '../event/main'

let data = null
let dataEnv = {}

const userDataRoot = () => {
    return path.join(AppEnv.userData, 'config.json')
}

const dataRoot = () => {
    return path.join(AppEnv.dataRoot, 'config.json')
}

const filePath = () => {
    return dataRoot()
}

const loadPath = () => {
    if (fs.existsSync(dataRoot())) {
        return dataRoot()
    }
    if (fs.existsSync(userDataRoot())) {
        return userDataRoot()
    }
    return dataRoot()
}

const load = () => {
    try {
        const p = loadPath()
        let json = fs.readFileSync(p).toString()
        json = JSON.parse(json)
        data = json || {}
        if (p !== dataRoot()) {
            save()
        }
    } catch (e) {
        data = {}
    }
}

const loadIfNeed = () => {
    if (data === null) {
        load()
    }
}

const save = (snapshot = data) => {
    const p = filePath()
    const dir = path.dirname(p)
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, {recursive: true})
    }
    // 在同一目录写完再替换，避免磁盘写满时截断已有配置。
    const temp = p + '.' + randomUUID() + '.tmp'
    try {
        fs.writeFileSync(temp, JSON.stringify(snapshot, null, 4), {flag: 'wx'})
        fs.renameSync(temp, p)
    } catch (error) {
        fs.rmSync(temp, {force: true})
        throw error
    }
}

const all = async () => {
    loadIfNeed()
    return data
}

const get = async (key: string, defaultValue: any = null) => {
    loadIfNeed()
    if (!(key in data)) {
        await set(key, defaultValue)
    }
    return data[key]
}

const listeners = new Set<(key: string, value: unknown) => void>()

/** 仅在配置成功写入后通知主进程窗口，关闭时取消订阅。 */
const onChange = (listener: (key: string, value: unknown) => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

const set = async (key: string, value: any) => {
    loadIfNeed()
    // 保存失败时，后续下载仍需读到上一次成功保存的目录。
    save({...data, [key]: value})
    data[key] = value
    listeners.forEach((listener) => listener(key, value))
}

const allEnv = async () => {
    return dataEnv
}

const getEnv = async (key: string, defaultValue: any = null) => {
    if (!(key in dataEnv)) {
        dataEnv[key] = defaultValue
    }
    return dataEnv[key]
}

const setEnv = async (key: string, value: any) => {
    dataEnv[key] = value
}

ipcMain.handle('config:all', async (_) => {
    return await all()
})
ipcMain.handle('config:get', async (_, key: string, defaultValue: any = null) => {
    return await get(key, defaultValue)
})
ipcMain.handle('config:set', async (_, key: string, value: any) => {
    const res = await set(key, value)
    Events.broadcast('ConfigChange', {key, value})
    return res
})

ipcMain.handle('config:allEnv', async (_) => {
    return await allEnv()
})

ipcMain.handle('config:getEnv', async (_, key: string, defaultValue: any = null) => {
    return await getEnv(key, defaultValue)
})

ipcMain.handle('config:setEnv', async (_, key: string, value: any) => {
    const res = await setEnv(key, value)
    Events.broadcast('ConfigEnvChange', {key, value})
    return res
})

export const ConfigMain = {
    onChange,
    all,
    get,
    set,
    allEnv,
    getEnv,
    setEnv,
}

export default ConfigMain
