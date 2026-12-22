import type {MirrorRule} from '../types/MirrorAutomation'
import {ruleProblem} from './mirrorRuleSchema'

const configKey = 'MirrorAutomation.rules'
type RuleSet = {revision: string; rules: MirrorRule[]}
type Catalog = Record<string, RuleSet>

// 两个投屏可能在同一时刻保存。主窗口串行执行读改写，配置落盘后才发布新版本。
let queued = Promise.resolve()
const running = new Map<string, {id: string; active: () => boolean; released: Promise<void>}>()

function serially<T>(operation: () => Promise<T>) {
    const result = queued.then(operation)
    queued = result.then(() => {}, () => {})
    return result
}

// 快速重投时旧窗口可能已经销毁，但 Windows 仍在恢复声音。只等待已退出会话的清理回执。
async function waitForPrevious(owner: string) {
    const previous = running.get(owner)
    if (previous && !previous.active()) await previous.released
}

function reserve(owner: string, id: string, active: () => boolean) {
    if (running.has(owner)) throw new Error('这台设备已在其他投屏中监听')
    let finish: () => void
    const released = new Promise<void>(resolve => { finish = resolve })
    running.set(owner, {id, active, released})
    return () => {
        running.delete(owner)
        finish()
    }
}

async function catalog(): Promise<Catalog> {
    const data = await window.$mapi.config.get(configKey, {})
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('无法读取自动化规则配置')
    return data
}

function readSet(data: Catalog, key: string): RuleSet {
    if (!Object.hasOwn(data, key)) return {revision: '', rules: []}
    const saved = data[key]
    if (!saved || typeof saved.revision !== 'string' || !Array.isArray(saved.rules) ||
        !saved.rules.every((rule) => !ruleProblem(rule) && rule.id) ||
        new Set(saved.rules.map(rule => rule.id)).size !== saved.rules.length ||
        saved.rules.filter(rule => rule.autoStart).length > 1) {
        throw new Error('设备规则配置异常，请检查本地配置后重新加载')
    }
    return saved
}

/** 通过设备身份找回规则。换端口可复用，同一地址换机时不能继承。 */
export function createMirrorRules(serial: string, active: () => boolean) {
    let key = ''
    let revision = ''

    async function identity() {
        const adb = window.$mapi.adb
        const physical = await adb.backupSerial(serial).catch(() => null)
        if (physical && active()) return 'device:' + physical
        // MuMu 部分镜像的序列号为空。仅在读属性成功且为本地线路时，复核管理器的唯一在线实例。
        if (physical === '' && active() && /^(?:(?:127\.0\.0\.1|localhost):|emulator-)\d+$/.test(serial)) {
            const instances = await adb.mumuInstances([serial])
            const matched = instances?.filter(vm => vm.onlineId === serial && vm.state === 'running')
            if (matched?.length === 1 && /^[1-9]\d*$/.test(matched[0].created) && active()) {
                return 'mumu:' + matched[0].index + ':' + matched[0].created
            }
        }
        throw new Error('无法核实当前设备身份，请重新连接后刷新规则')
    }

    async function load() {
        const verified = await identity()
        return serially(async () => {
            const saved = readSet(await catalog(), verified)
            key = verified
            revision = saved.revision
            return saved.rules
        })
    }

    // 查设备在队列外执行，避免某台设备离线拖住其他投屏。版本核对与占用必须在同一队列中。
    async function checked<T>(operation: (data: Catalog, rules: MirrorRule[]) => T | Promise<T>) {
        const verified = await identity()
        return serially(async () => {
            const data = await catalog()
            if (!active() || verified !== key) throw new Error('设备已切换，请刷新规则')
            const saved = readSet(data, key)
            if (saved.revision !== revision) throw new Error('规则已在其他窗口更新，请刷新后重试')
            return operation(data, saved.rules)
        })
    }

    function edit(change: (rules: MirrorRule[]) => MirrorRule[]) {
        return checked(async (data, original) => {
            const rules = change(original)
            // 替换自动项也会修改旧规则，运行中的规则不能被另一条连接覆盖或删除。
            const locked = original.find(rule => rule.id === running.get(key)?.id)
            if (locked && !rules.includes(locked)) throw new Error('请先停止正在运行的规则')
            const next = {revision: crypto.randomUUID(), rules}
            if (!active()) throw new Error('投屏已结束')
            await window.$mapi.config.set(configKey, {...data, [key]: next})
            revision = next.revision
            return rules
        })
    }

    function save(draft: MirrorRule) {
        return edit((rules) => {
            const problem = ruleProblem(draft)
            if (problem) throw new Error(problem)
            const {id, autoStart} = draft
            const name = draft.name.trim()
            if (rules.some(rule => rule.id !== id && rule.name === name)) throw new Error('当前设备已有同名规则')
            if (id && !rules.some(rule => rule.id === id && rule.template === draft.template)) {
                throw new Error('规则已删除或模板已改变，请刷新')
            }
            const next: MirrorRule = {...draft, id: id || crypto.randomUUID(), name}
            // 替换自动启动项和保存新配置必须在同一次写入完成。
            const updated = rules.map(rule => {
                if (rule.id === id) return next
                return autoStart && rule.autoStart ? {...rule, autoStart: false} : rule
            })
            if (!id) updated.push(next)
            return updated
        })
    }

    function remove(id: string) {
        return edit((rules) => {
            if (!rules.some(rule => rule.id === id)) throw new Error('规则已删除，请刷新')
            return rules.filter(rule => rule.id !== id)
        })
    }

    /** 保存的规则从宿主重新读取，设备同时通过 USB 与无线投屏时只允许一个运行者。 */
    async function acquire(id: string) {
        await waitForPrevious(key)
        return checked((_, rules) => {
            const rule = rules.find(item => item.id === id)
            if (!rule) throw new Error('找不到规则，请刷新后重试')
            return {rule, release: reserve(key, id, active)}
        })
    }

    // 临时监听也参与同机互斥。设备没有可用序列号时，只允许本次连接使用临时入口。
    async function acquireTemporary() {
        const owner = await identity().catch(() => key || 'connection:' + serial)
        await waitForPrevious(owner)
        if (!active()) throw new Error('投屏已结束')
        return reserve(owner, '', active)
    }

    // 草稿可能尚无 ID，调试仍必须核对当前设备和列表版本，并与正式监听共用占用记录。
    async function acquireDebug() {
        await waitForPrevious(key)
        return checked(() => reserve(key, '', active))
    }

    return {load, save, remove, acquire, acquireTemporary, acquireDebug}
}
