import {contextBridge, ipcRenderer} from 'electron'
import type {AutomationBridge, AutomationEvent} from '../../src/types/MirrorAutomation'

/** 仅暴露当前工作区协议，隐藏 IPC 事件对象、通道名和设备选择能力。 */
const bridge: AutomationBridge = {
    send(command) {
        ipcRenderer.send('automation:command', command)
    },
    subscribe(listener) {
        const receive = (_: Electron.IpcRendererEvent, event: AutomationEvent) => listener(event)
        ipcRenderer.on('automation:event', receive)
        return () => ipcRenderer.removeListener('automation:event', receive)
    },
}
contextBridge.exposeInMainWorld('automation', bridge)
