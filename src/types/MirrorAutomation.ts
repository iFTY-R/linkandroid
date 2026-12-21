/** 来自 la.observation 的单次前台控件快照，索引只在这次采集内有效。 */
export interface ScreenSnapshot {
    package: string
    controls: Array<{
        text: string
        description: string
        resourceId: string
        bounds: string
        clickable: boolean
        signal: string
    }>
    total: number
    capturedAt: number
}

export type ScreenSelection = {capturedAt: number; indices: number[]}
export const maxSelectedControls = 8

/** 工作区只传递编辑数据和试跑事件。设备和投屏身份由主窗绑定。 */
export type AutomationCommand =
    | {type: 'ready' | 'close' | 'stop' | 'list' | 'inspect'}
    | {type: 'resize'; width: number}
    | {type: 'load'; id: number}
    | {type: 'generate'; prompt: string; code: string; selection?: ScreenSelection}
    | {type: 'save'; name: string; code: string}
    | {type: 'run'; code: string}

export type AutomationEvent =
    | {type: 'init'; device: string; serial: string}
    | {type: 'screen'; snapshot: ScreenSnapshot}
    | {type: 'list'; tasks: Array<{id: number; name: string}>}
    | {type: 'loaded'; name: string; code: string}
    | {type: 'generated'; code: string}
    | {type: 'saved'; name: string}
    | {type: 'error'; action: AutomationCommand['type']; message: string}
    | {type: 'log'; level: 'info' | 'error'; message: string}
    | {type: 'status'; status: 'preparing' | 'running' | 'stopping' | 'stopped' | 'success' | 'failed'}

export interface AutomationBridge {
    send(command: AutomationCommand): void
    subscribe(listener: (event: AutomationEvent) => void): () => void
}

/** 主窗按窗口实例隔离消息。null 表示原生侧窗已销毁。 */
export type AutomationListener = (id: string, instance: number, command: AutomationCommand | null) => void
