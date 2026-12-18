import {ipcRenderer} from 'electron'
import type {MirrorControls, ProfileChange, ProfileResult, ProfileState} from '../../lib/shortcutProfiles'

const start = async (): Promise<number> => {
    return await ipcRenderer.invoke('serve:start')
}

const stop = async () => {
    return await ipcRenderer.invoke('serve:stop')
}

const getPort = async (): Promise<number> => {
    return await ipcRenderer.invoke('serve:getPort')
}

const getAddress = async (): Promise<string> => {
    return await ipcRenderer.invoke('serve:getAddress')
}

const getToken = async (): Promise<string> => {
    return await ipcRenderer.invoke('serve:getToken')
}

const shortcutsSync = async (): Promise<boolean> => {
    return await ipcRenderer.invoke('serve:shortcutsSync')
}

const followPanel = async (deviceId: string, buttonId: string): Promise<void> => {
    await ipcRenderer.invoke('serve:followPanel', deviceId, buttonId)
}

export default {
    start,
    stop,
    getPort,
    getAddress,
    getToken,
    shortcutsSync,
    setMirrorControls: (deviceId: string, mirrorId: string, controls: MirrorControls | null): Promise<boolean> =>
        ipcRenderer.invoke('serve:setMirrorControls', deviceId, mirrorId, controls),
    shortcutProfiles: (): Promise<ProfileState> => ipcRenderer.invoke('serve:shortcutProfiles'),
    saveShortcutProfiles: (revision: number, change: ProfileChange): Promise<ProfileResult> =>
        ipcRenderer.invoke('serve:saveShortcutProfiles', revision, change),
    followPanel,
    pasteText: (deviceId: string, mirrorId: string, text: string): Promise<boolean> =>
        ipcRenderer.invoke('serve:pasteText', deviceId, mirrorId, text),
}
