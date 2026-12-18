import {ipcRenderer} from 'electron'

const all = async () => {
    return ipcRenderer.invoke('config:all')
}

const get = async (key: string, defaultValue: any = null) => {
    return ipcRenderer.invoke('config:get', key, defaultValue)
}

const set = async (key: string, value: any) => {
    return ipcRenderer.invoke('config:set', key, value)
}

// 滑块预览只更新当前主窗，松手后再通过 set 持久化。
const previewDesktopOpacity = (value: number | null) => {
    ipcRenderer.send('config:previewDesktopOpacity', value)
}

const allEnv = async () => {
    return ipcRenderer.invoke('config:allEnv')
}

const getEnv = async (key: string, defaultValue: any = null) => {
    return ipcRenderer.invoke('config:getEnv', key, defaultValue)
}

const setEnv = async (key: string, value: any) => {
    return ipcRenderer.invoke('config:setEnv', key, value)
}

export default {
    all,
    get,
    set,
    previewDesktopOpacity,
    allEnv,
    getEnv,
    setEnv,
}
