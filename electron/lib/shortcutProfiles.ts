import {canonicalKeys} from './shortcutKeys'

export type DirectionType = 'direction' | 'joystick' | 'halfJoystick'
export type FpsActionType = 'fps' | 'fpsMouseTap' | 'fpsSwitchTap' | 'fpsReloadTap'
export type ShortcutActionType =
    | 'tap' | 'longPress' | 'multiTap' | 'drag' | 'swipe' | 'panel' | 'text' | 'app'
    | DirectionType | FpsActionType
export type DirectionRole = 'up' | 'left' | 'down' | 'right' | 'full'

// 速率和纵横比存储为整数档位，10 表示 1.00 倍。
export const FPS_MIN = 1
export const FPS_MAX = 30
export const FPS_DEFAULT = 10

export function isFpsAction(type: ShortcutActionType): type is FpsActionType {
    return type === 'fps' || type === 'fpsMouseTap' || type === 'fpsSwitchTap' || type === 'fpsReloadTap'
}

// 半径相对设备画面短边，横竖屏及不同预览尺寸下保持圆形。
export const MIN_RADIUS = 0.02
export const MAX_RADIUS = 0.45
export const DEFAULT_RADIUS = 0.12

export function isDirectional(type: ShortcutActionType): type is DirectionType {
    return type === 'direction' || type === 'joystick' || type === 'halfJoystick'
}

// 复用 keys + extraKeys，固定槽位对应 WASD，半程摇杆最后一位是全程键。
const directions: readonly DirectionRole[] = ['up', 'left', 'down', 'right']
const halfDirections: readonly DirectionRole[] = [...directions, 'full']
export function directionRoles(type: ShortcutActionType): readonly DirectionRole[] {
    if (!isDirectional(type)) return []
    return type === 'halfJoystick' ? halfDirections : directions
}

export type ShortcutAction = {
    type: ShortcutActionType
    x?: number // 0~1，相对屏幕宽度的比例
    y?: number // 0~1，相对屏幕高度的比例
    fpsCrosshair?: boolean
    fpsIme?: boolean
    fpsSpeed?: number
    fpsRatio?: number // 纵向相对横向的倍率档位
    radius?: number // 方向键和摇杆的全程半径
    x2?: number // 滑动终点
    y2?: number
    jitter?: number // 单次点按在当前视频帧内的最大随机偏移（像素）
    duration?: number // 长按 / 滑动时长（毫秒）
    hold?: boolean // 点按、连点按实际持键时间执行，旧配置缺省为定时模式
    times?: number // 连点次数
    interval?: number // 连点间隔（毫秒）
    buttonId?: string // 面板按钮 id
    text?: string
    package?: string
}

export type ShortcutItem = {
    id: string
    keys: string
    extraKeys?: string[] // 普通动作的其余触发键，或方向动作的其余固定槽位
    action: ShortcutAction
    enabled?: boolean
    deviceId?: string // 空 = 对所有设备生效
}

/** 仅属于当前投屏进程。普通快捷键包含预设动作，映射层来自设备当前激活方案。 */
export type MirrorControls = {shortcuts: boolean; mapping: boolean}
export type ShortcutLayers = {ordinary: ShortcutItem[]; mapping: ShortcutItem[]}

export type ShortcutProfile = {
    id: string
    deviceId: string
    name: string
    items: ShortcutItem[]
}

export type ProfileState = {
    version: 1
    revision: number
    profiles: ShortcutProfile[]
    active: Array<{deviceId: string; profileId: string}>
}

/** 只取当前设备明确激活的方案，面板预览与普通客户端共用。 */
export function activeProfile(state: ProfileState, deviceId: string) {
    const id = state.active.find((item) => item.deviceId === deviceId)?.profileId
    return state.profiles.find((profile) => profile.id === id && profile.deviceId === deviceId)
}

export type ProfileChange =
    | {type: 'save'; profile: ShortcutProfile}
    | {type: 'delete'; id: string}
    | {type: 'activate'; deviceId: string; id: string}
    | {type: 'retry'; deviceId: string}

export type ProfileResult = {
    state: ProfileState
    delivery: 'idle' | 'sent' | 'failed' | 'unchanged'
}

/** 编辑器保留空槽以提示继续录入，分发时逐键校验。 */
export function bindingKeys(item: Pick<ShortcutItem, 'keys' | 'extraKeys'>): string[] {
    return [item.keys, ...(Array.isArray(item.extraKeys) ? item.extraKeys : [])]
}

export function copyShortcut(item: ShortcutItem): ShortcutItem {
    const copy = {...item, action: {...item.action}}
    if (item.extraKeys) copy.extraKeys = [...item.extraKeys]
    return copy
}

export function needsRelease(action: ShortcutAction) {
    return isDirectional(action.type) || action.type === 'drag' || (action.hold === true && (action.type === 'tap' || action.type === 'multiTap'))
}

/** 旧协议每个动作只下发一个组合键，其余键位和依赖松开的动作由 Windows 主屏监听。 */
export function supportsShortcutMessage(item: ShortcutItem) {
    return !isFpsAction(item.action.type) && !needsRelease(item.action) && canonicalKeys(item.keys).includes('+')
}

/** 先逐键决定归属，再保留每个动作的一行。只覆盖部分按键时，其余键仍然生效。 */
export function pickForDevice(items: ShortcutItem[], deviceId: string): ShortcutItem[] {
    const picked = new Map<string, ShortcutItem>()
    for (const item of items) {
        if (!item?.id || !item.action || item.enabled === false || (item.deviceId && item.deviceId !== deviceId))
            continue
        const keys = bindingKeys(item).map(canonicalKeys)
        // 普通配置也可能来自旧文件，拒绝角色缺失或重复的方向组。
        if (isDirectional(item.action.type) && (
            keys.length !== directionRoles(item.action.type).length || keys.includes('') || new Set(keys).size !== keys.length
        )) continue
        for (const key of keys) {
            if (!key) continue
            const existing = picked.get(key)
            if (!existing || (!existing.deviceId && item.deviceId)) picked.set(key, item)
        }
    }

    const result: ShortcutItem[] = []
    for (const item of new Set(picked.values())) {
        const keys = bindingKeys(item)
        const effective = [...new Set(keys.map(canonicalKeys).filter((key) => key && picked.get(key) === item))]
        // 完整命中时保留草稿条目引用，供画面双击重置核对归属。
        if (effective.length === keys.length) result.push(item)
        else if (isDirectional(item.action.type)) {
            // 另一层覆盖其中一个方向后保留空槽，防止左、下、右和全程键向前错位。
            const slots = keys.map((key) => picked.get(canonicalKeys(key)) === item ? key : '')
            result.push({...item, keys: slots[0], extraKeys: slots.slice(1)})
        } else result.push({...item, keys: effective[0], extraKeys: effective.slice(1)})
    }
    return result
}

const mirrorDefaults = [
    {keys: 'Ctrl+[', buttonId: 'screenshot_copy', id: 'ca710001'},
    {keys: 'Ctrl+]', buttonId: 'record_toggle', id: 'ca710002'},
    {keys: 'Ctrl+V', buttonId: 'clipboard_paste', id: 'ca710003'},
    {keys: 'Ctrl+Shift+M', buttonId: 'mirror_audio', id: 'ca710004'},
]

/** 扩展客户端只下发一份生效快照。已配置的组合键（包括主动禁用的项）优先，预设不写回用户方案。 */
export function mirrorShortcuts(items: ShortcutItem[], deviceId: string): ShortcutItem[] {
    const result = pickForDevice(items, deviceId)
    const configured = items.filter((item) => item && (!item.deviceId || item.deviceId === deviceId))
    const usedKeys = new Set(configured.flatMap(bindingKeys).map(canonicalKeys))
    const usedIds = new Set(configured.map((item) => item.id))
    for (const {keys, buttonId, id} of mirrorDefaults) {
        if (usedKeys.has(keys) || usedIds.has(id)) continue
        result.push({keys, id, action: {type: 'panel', buttonId}})
    }
    return result
}

/** 分层筛选必须早于同键去重，关闭方案后才能恢复被它覆盖的普通键和预设键。 */
export function sessionShortcuts(
    layers: ShortcutLayers,
    deviceId: string,
    controls: MirrorControls = {shortcuts: true, mapping: true},
) {
    const profile = controls.mapping ? layers.mapping : []
    // 停用或删除视角控制后，关联点按不再占用普通按键，扩展端与本地端采用同一优先级。
    const hasController = profile.some((item) => item.action.type === 'fps' && item.enabled !== false && item.deviceId === deviceId)
    const mapping = hasController ? profile : profile.filter((item) => !isFpsAction(item.action.type))
    if (!controls.shortcuts) return pickForDevice(mapping, deviceId)
    const ordinary = layers.ordinary.filter((item) => !isFpsAction(item?.action?.type))
    return mirrorShortcuts([...mapping, ...ordinary], deviceId)
}
