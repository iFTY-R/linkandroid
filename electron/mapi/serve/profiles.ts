import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {canonicalKeys} from '../../lib/shortcutKeys'
import {
    bindingKeys,
    directionRoles,
    FPS_MAX,
    FPS_MIN,
    isDirectional,
    isFpsAction,
    MAX_RADIUS,
    MIN_RADIUS,
    type ProfileChange,
    type ProfileState,
    type ShortcutAction,
    type ShortcutProfile,
} from '../../lib/shortcutProfiles'
import {AppEnv} from '../env'
import {Events} from '../event/main'
import {Log} from '../log/main'

const filePath = () => path.join(AppEnv.dataRoot, 'shortcut-profiles.json')
const present = (value: unknown): value is string => typeof value === 'string' && !!value.trim()
const ratio = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1
const within = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max

/** 读取磁盘和处理 IPC 时使用同一校验。旧动作缺省参数与快捷键执行器保持一致。 */
function validAction(action: ShortcutAction) {
    if (!action) return false
    if (action.hold !== undefined && (typeof action.hold !== 'boolean' || !['tap', 'multiTap'].includes(action.type)))
        return false
    if (action.type === 'panel') return present(action.buttonId)
    if (action.type === 'text') return typeof action.text === 'string' && !!action.text
    if (action.type === 'app') return typeof action.package === 'string' && /^[\w.]+$/.test(action.package)
    const {x = 0.5, y = 0.5, x2 = 0.5, y2 = 0.2} = action
    if (!ratio(x) || !ratio(y)) return false
    if (isFpsAction(action.type)) {
        if (!ratio(action.x) || !ratio(action.y)) return false
        if (action.type !== 'fps') return true
        return (
            (action.fpsCrosshair === undefined || typeof action.fpsCrosshair === 'boolean') &&
            (action.fpsIme === undefined || typeof action.fpsIme === 'boolean') &&
            (action.fpsSpeed === undefined || within(action.fpsSpeed, FPS_MIN, FPS_MAX)) &&
            (action.fpsRatio === undefined || within(action.fpsRatio, FPS_MIN, FPS_MAX))
        )
    }
    if (isDirectional(action.type)) {
        const {radius} = action
        return ratio(action.x) && ratio(action.y) && Number.isFinite(radius) && radius >= MIN_RADIUS && radius <= MAX_RADIUS
    }
    switch (action.type) {
        case 'drag':
            return ratio(action.x) && ratio(action.y)
        case 'tap':
            return action.jitter === undefined || within(action.jitter, 0, 20)
        case 'longPress':
            return within(action.duration ?? 800, 200, 10000)
        case 'multiTap':
            return within(action.times ?? 2, 1, 20) && within(action.interval ?? 120, 40, 5000)
        case 'swipe':
            return ratio(x2) && ratio(y2) && (x !== x2 || y !== y2) && within(action.duration ?? 300, 80, 5000)
        default:
            return false
    }
}

function validate(state: ProfileState) {
    if (
        state?.version !== 1 ||
        !Number.isSafeInteger(state.revision) ||
        state.revision < 0 ||
        !Array.isArray(state.profiles) ||
        !Array.isArray(state.active)
    )
        throw new Error('ProfileInvalid')
    const owners = new Map<string, string>()
    const names = new Set<string>()
    for (const profile of state.profiles) {
        if (
            !present(profile?.id) ||
            owners.has(profile.id) ||
            !present(profile.deviceId) ||
            !present(profile.name) ||
            !Array.isArray(profile.items)
        ) {
            throw new Error('ProfileInvalid')
        }
        owners.set(profile.id, profile.deviceId)
        const identity = JSON.stringify([profile.deviceId, profile.name.trim().toLowerCase()])
        if (names.has(identity)) throw new Error('ProfileDuplicate')
        names.add(identity)
        const ids = new Set<string>()
        const keys = new Set<string>()
        let fps: ShortcutAction | undefined
        for (const item of profile.items) {
            if (
                !item ||
                (item.extraKeys !== undefined && !Array.isArray(item.extraKeys)) ||
                !present(item.id) ||
                ids.has(item.id) ||
                item.deviceId !== profile.deviceId ||
                (item.enabled !== undefined && typeof item.enabled !== 'boolean') ||
                !validAction(item.action) ||
                (isDirectional(item.action.type) && bindingKeys(item).length !== directionRoles(item.action.type).length)
            ) {
                throw new Error('ProfileInvalid')
            }
            if (isFpsAction(item.action.type)) {
                if (item.extraKeys?.length) throw new Error('ProfileInvalid')
                const mouse = item.keys === 'MouseLeft' || item.keys === 'MouseRight'
                if (item.action.type === 'fpsMouseTap' && !mouse) throw new Error('ProfileInvalid')
                if (item.action.type === 'fps') {
                    // 方案内包括停用条目，避免重新启用时出现两个视角控制。
                    if (fps || mouse) throw new Error('ProfileInvalid')
                    fps = item.action
                }
            }
            ids.add(item.id)
            for (const key of bindingKeys(item).map(canonicalKeys)) {
                if (!key || keys.has(key)) throw new Error('ProfileInvalid')
                keys.add(key)
            }
        }
        if (fps && (keys.has('Escape') || (fps.fpsIme !== false && keys.has('Enter')))) {
            throw new Error('ProfileInvalid')
        }
    }
    const devices = new Set<string>()
    for (const row of state.active) {
        if (!present(row?.deviceId) || devices.has(row.deviceId) || owners.get(row.profileId) !== row.deviceId) {
            throw new Error('ProfileInvalid')
        }
        devices.add(row.deviceId)
    }
}

export function readProfiles(): ProfileState {
    let text: string
    try {
        text = fs.readFileSync(filePath(), 'utf8')
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
            return {version: 1, revision: 0, profiles: [], active: []}
        throw error
    }
    let state: ProfileState
    try {
        state = JSON.parse(text)
    } catch {
        throw new Error('ProfileInvalid')
    }
    validate(state)
    return state
}

function writeProfiles(state: ProfileState) {
    validate(state)
    const file = filePath()
    const temp = file + '.' + randomUUID() + '.tmp'
    fs.mkdirSync(path.dirname(file), {recursive: true})
    try {
        fs.writeFileSync(temp, JSON.stringify(state, null, 2), {flag: 'wx'})
        fs.renameSync(temp, file)
    } finally {
        fs.rmSync(temp, {force: true})
    }
}

function notify(state: ProfileState) {
    try {
        Events.broadcast('ShortcutProfilesChange', {revision: state.revision})
    } catch (error) {
        Log.error('ShortcutProfiles.notify', String(error))
    }
}

function activeProfile(state: ProfileState, deviceId: string) {
    const id = state.active.find((entry) => entry.deviceId === deviceId)?.profileId
    return state.profiles.find((profile) => profile.id === id && profile.deviceId === deviceId)
}

function saveProfile(state: ProfileState, profile: ShortcutProfile) {
    if (!present(profile?.name) || !Array.isArray(profile.items) || typeof profile.id !== 'string')
        throw new Error('ProfileInvalid')
    const next = {
        ...profile,
        name: profile.name.trim(),
        items: profile.items.map((item) => ({...item, deviceId: profile.deviceId})),
    }
    if (!profile.id) {
        next.id = randomUUID()
        state.profiles.push(next)
    } else {
        const index = state.profiles.findIndex(
            (entry) => entry.id === profile.id && entry.deviceId === profile.deviceId,
        )
        if (index < 0) throw new Error('ProfileConflict')
        state.profiles[index] = next
    }
    return next
}

let migrating = false

/** 同步读、核对修订、原子替换之间没有 await，两个窗口提交同一修订时只有一个成功。 */
export function changeProfiles(revision: number, change: ProfileChange) {
    if (migrating) throw new Error('ProfileConflict')
    const state = readProfiles()
    if (state.revision !== revision) throw new Error('ProfileConflict')
    let target = ''
    switch (change.type) {
        case 'save': {
            const profile = saveProfile(state, change.profile)
            if (activeProfile(state, profile.deviceId)?.id === profile.id) target = profile.deviceId
            break
        }
        case 'delete': {
            const index = state.profiles.findIndex((entry) => entry.id === change.id)
            if (index < 0) throw new Error('ProfileConflict')
            const [removed] = state.profiles.splice(index, 1)
            if (state.active.some((entry) => entry.profileId === removed.id)) {
                target = removed.deviceId
                state.active = state.active.filter((entry) => entry.profileId !== removed.id)
            }
            break
        }
        case 'activate':
            if (!present(change.deviceId) || typeof change.id !== 'string') throw new Error('ProfileInvalid')
            target = change.deviceId
            state.active = state.active.filter((entry) => entry.deviceId !== target)
            if (change.id) state.active.push({deviceId: target, profileId: change.id})
            break
        case 'retry':
            if (!present(change.deviceId)) throw new Error('ProfileInvalid')
            return {state, target: change.deviceId}
        default:
            throw new Error('ProfileInvalid')
    }
    state.revision++
    writeProfiles(state)
    notify(state)
    return {state, target}
}

/** 无线端口迁移和任务库共用提交边界。数据库提交失败时恢复原文件，期间拒绝覆盖。 */
export async function commitWithProfiles(oldId: string, newId: string, commit: () => Promise<unknown>) {
    if (migrating) throw new Error('ProfileConflict')
    const state = readProfiles()
    if (state.profiles.some((p) => p.deviceId === newId)) throw new Error('DeviceAddressConflict')
    const bound = state.profiles.filter((p) => p.deviceId === oldId)
    migrating = true
    try {
        if (!bound.length) return await commit()
        const before = JSON.stringify(state)
        for (const profile of bound) {
            profile.deviceId = newId
            for (const item of profile.items) item.deviceId = newId
        }
        for (const entry of state.active) {
            if (entry.deviceId === oldId) entry.deviceId = newId
        }
        state.revision++
        writeProfiles(state)
        try {
            await commit()
        } catch (error) {
            writeProfiles(JSON.parse(before))
            throw error
        }
        notify(state)
    } finally {
        migrating = false
    }
}
