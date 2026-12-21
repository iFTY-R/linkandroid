import {ipcRenderer} from 'electron'
import type {MirrorRect, MirrorToolbarOptions, MirrorWindowMode} from '../../../src/types/Device'
import {trackToolbar} from './toolbarNative'

/** 每个镜像持有自己的跟随器。嵌入或关闭工具栏时释放，重新分离时再绑定同一进程。 */
export function createToolbar(pid: number, started: number, id: string, modifier?: string) {
    let tracker: ReturnType<typeof trackToolbar> | undefined
    let options: MirrorToolbarOptions | null = null
    let rect: MirrorRect | null = null
    let generation = 0
    let disposed = false
    let desktop = false

    // 只有所属投屏的编辑窗获得焦点时才延续跟随，其他设备或应用仍然触发隐藏。
    function companion(_: Electron.IpcRendererEvent, mirrorId: string, handle: number) {
        if (mirrorId === id) tracker?.setCompanion(handle)
    }

    function release() {
        if (!tracker) return
        generation++
        ipcRenderer.off('mirrorToolbar:companion', companion)
        tracker.dispose()
        tracker = undefined
        rect = null
        ipcRenderer.send('mirrorToolbar:update', id, null, null)
    }

    function setToolbar(next: MirrorToolbarOptions | null, mode?: MirrorWindowMode) {
        if (disposed) return
        options = next
        if (mode === 'desktop' || desktop) {
            desktop = mode === 'desktop'
            ipcRenderer.send('mirrorHost:toolbar', id, desktop ? next : null)
        }
        if (!next || desktop || mode === 'merged' || mode === 'fullscreen') {
            release()
            return
        }
        if (tracker) {
            ipcRenderer.send('mirrorToolbar:update', id, rect, options)
            return
        }
        const request = ++generation
        ipcRenderer.on('mirrorToolbar:companion', companion)
        tracker = trackToolbar(pid, started, (bounds) => {
            if (request !== generation || disposed) return
            rect = bounds
            ipcRenderer.send('mirrorToolbar:update', id, rect, options)
        }, modifier)
    }

    return {
        setToolbar,
        async invokeToolbar(action: string) {
            if (!rect || !options?.nativeActions || !options.labels[action] || !tracker) return false
            return tracker.invoke(action)
        },
        dispose() {
            disposed = true
            release()
        },
    }
}
