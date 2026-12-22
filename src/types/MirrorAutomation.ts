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

/** 规则仅描述匹配与动作。设备身份由主窗绑定，规则不能指定连接或传入脚本。 */
interface RuleBase {
    id: string
    name: string
    autoStart: boolean
}

export interface HongguoRule extends RuleBase {
    template: 'hongguo'
    autoResume: boolean
}

export type ControlField = 'text' | 'description' | 'resourceId'

/** 选取器专用的本地快照。counts 统计完整控件树，preview 为内存 JPEG 的 base64 内容。 */
export interface RuleScreen extends ScreenSnapshot {
    activity: string
    width: number
    height: number
    preview: string
    controls: Array<ScreenSnapshot['controls'][number] & {counts: Record<ControlField, number>}>
}

export type RuleCondition = {
    field: ControlField | 'activity'
    operator: 'equals' | 'contains' | 'absent'
    value: string
}
export type RuleAction =
    | {type: 'log'; message: string}
    | {type: 'click'; field: ControlField; value: string}
    | {type: 'swipe'; direction: 'up' | 'down' | 'left' | 'right'}
    | {type: 'wait'; ms: number}
    | {type: 'mute'}

/** 进入目标应用后采样。once 首次命中后结束，match 在条件重新成立时触发，interval 按间隔复查。 */
export interface CustomMirrorRule extends RuleBase {
    template: 'custom'
    version: 1
    package: string
    trigger: {type: 'once' | 'match'} | {type: 'interval'; seconds: number}
    confirmations: number
    mode: 'all' | 'any'
    conditions: RuleCondition[]
    actions: RuleAction[]
}

export type MirrorRule = HongguoRule | CustomMirrorRule

/** 请求标识仅在本次侧窗中有效，放弃后可以立即重新生成。 */
export type GenerateRuleCommand = {
    type: 'generateRule'
    requestId: string
    prompt: string
    draft: CustomMirrorRule
    selection?: ScreenSelection
}

export type RuleReply = {type: 'ruleGenerated'; requestId: string} & (
    | {rule: CustomMirrorRule}
    | {error: string}
)

/** 试跑只使用本次草稿。单项索引从零起，跨窗口的继续指令同时核对轮次和步骤。 */
export type RuleDebugScope = {mode: 'condition' | 'action'; index: number} | {mode: 'check' | 'step' | 'run'; index?: never}
export type RuleDebugRequest = {
    type: 'debugRule'
    requestId: string
    draft: CustomMirrorRule
} & RuleDebugScope

export type RuleDebugControl = {
    type: 'debugControl'
    requestId: string
    operation: 'pause' | 'next' | 'continue'
    index?: number
}

export type RuleDebugUpdate = {message: string} & (
    | {stage: 'condition' | 'sample'; index: number; result: 'yes' | 'no' | 'unknown'}
    | {stage: 'paused' | 'executing' | 'completed'; index: number}
    | {stage: 'pausing' | 'miss' | 'done' | 'failed' | 'stopped'; index?: number}
)
export type RuleDebugProgress = {type: 'debugProgress'; requestId: string} & RuleDebugUpdate

export type AdAudioEvent = 'muted' | 'restored' | 'already' | 'manual' | 'timeout' | 'missing' | 'failed'
export interface AdAudioSession {
    update: (ad: boolean) => void
    close: () => Promise<boolean>
}

/** 工作区只传递编辑数据和试跑事件。设备和投屏身份由主窗绑定。 */
export type AutomationCommand =
    | RuleDebugRequest
    | RuleDebugControl
    | GenerateRuleCommand
    | {type: 'ready' | 'close' | 'stop' | 'list'}
    | {type: 'inspect'; purpose?: 'rule'}
    | {type: 'hongguo'; autoResume?: boolean}
    | {type: 'rules'}
    | {type: 'saveRule'; rule: MirrorRule}
    | {type: 'removeRule' | 'startRule'; id: string}
    | {type: 'resize'; width: number}
    | {type: 'load'; id: number}
    | {type: 'generate'; prompt: string; code: string; selection?: ScreenSelection}
    | {type: 'save'; name: string; code: string}
    | {type: 'run'; code: string}

export type AutomationEvent =
    | RuleDebugProgress
    | RuleReply
    | {type: 'init'; device: string; serial: string}
    | {type: 'hongguo'; message: string; muted: boolean}
    | {type: 'ruleProgress'; message: string; muted: boolean}
    | {type: 'rules'; rules: MirrorRule[]; saved?: boolean; unavailable?: string}
    | {type: 'ruleStarted'; rule: MirrorRule}
    | {type: 'screen'; snapshot: ScreenSnapshot}
    | {type: 'ruleScreen'; snapshot: RuleScreen}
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
