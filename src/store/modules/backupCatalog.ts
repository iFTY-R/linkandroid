import {computed, ref, type Ref} from 'vue'
import type {BackupRule, BackupRun} from '../../types/Backup'

type Catalog = {rules: BackupRule[]; history: BackupRun[]}

const filename = 'backup-catalog.json'
const dataPath = {isDataPath: true}
const catalog = ref<Catalog>({rules: [], history: []})
let loaded = false
let queue = Promise.resolve()

export const backupRules: Ref<BackupRule[]> = computed(() => catalog.value.rules)
export const backupHistory: Ref<BackupRun[]> = computed(() => catalog.value.history)

/** Android 目录区分大小写，Windows 磁盘和 UNC 目标统一分隔符、尾斜杠和大小写。 */
function binding(rule: BackupRule) {
    const source = rule.source.replace(/\/+/g, '/').replace(/\/$/, '') || '/'
    const windows = /^[a-z]:[\\/]|^[\\/]{2}/i.test(rule.target)
    const target = windows ? rule.target.replace(/\\/g, '/').toLowerCase() : rule.target
    return JSON.stringify([rule.serial, source, target.replace(/\/+/g, '/').replace(/\/$/, '')])
}

const nonempty = (value: unknown) => typeof value === 'string' && value.trim().length > 0
const count = (value: number) => Number.isSafeInteger(value) && value >= 0

function validate({rules, history}: Catalog) {
    if (!Array.isArray(rules) || !Array.isArray(history)) throw new Error('BackupCatalogInvalid')
    const revisions = new Map<string, number>()
    const bindings = new Set<string>()
    for (const rule of rules) {
        if (
            !rule ||
            ![rule.id, rule.deviceId, rule.serial, rule.source, rule.target, rule.timeZone].every(nonempty) ||
            !count(rule.revision) ||
            !rule.revision ||
            typeof rule.enabled !== 'boolean' ||
            (rule.mode !== undefined && rule.mode !== 'copy' && rule.mode !== 'move') ||
            !['single', 'day', 'week', 'month', 'year'].includes(rule.retention) ||
            revisions.has(rule.id)
        ) {
            throw new Error('BackupCatalogInvalid')
        }
        const key = binding(rule)
        if (bindings.has(key)) throw new Error('BackupDuplicate')
        revisions.set(rule.id, rule.revision)
        bindings.add(key)
    }
    const runs = new Set<string>()
    for (const run of history) {
        if (
            !run ||
            !nonempty(run.runId) ||
            runs.has(run.runId) ||
            !count(run.revision) ||
            !run.revision ||
            run.revision > (revisions.get(run.ruleId) || 0) ||
            !['manual', 'auto'].includes(run.trigger) ||
            !['running', 'success', 'interrupted', 'cancelled', 'failed', 'pending'].includes(run.state) ||
            [run.pending, run.changed, run.removed].some((value) => value !== undefined && !count(value)) ||
            ![run.startedAt, run.copied, run.skipped, run.failed].every(count) ||
            (run.endedAt !== undefined && !count(run.endedAt)) ||
            (run.error !== undefined && typeof run.error !== 'string')
        ) {
            throw new Error('BackupCatalogInvalid')
        }
        runs.add(run.runId)
    }
}

/** 两个列表随同一份快照一起发布，编辑草稿或运行进度不能原地修改已提交的数据。 */
function publish(next: Catalog) {
    for (const list of [next.rules, next.history]) {
        list.forEach(Object.freeze)
        Object.freeze(list)
    }
    catalog.value = next
}

/** 让下一个操作基于前一次成功提交的版本执行。单次失败只拒绝它自己的调用。 */
function enqueue(operation: () => Promise<void>) {
    const result = queue.then(operation)
    queue = result.catch(() => {})
    return result
}

/** 缺失文件表示首次启用。损坏或无法读取时禁止保存，保留原文件供恢复。 */
export function loadCatalog(): Promise<void> {
    return enqueue(async () => {
        loaded = false
        const text = await $mapi.file.read(filename, dataPath)
        try {
            const next: Catalog = text === null ? {rules: [], history: []} : JSON.parse(text)
            validate(next)
            next.history.sort((a, b) => b.startedAt - a.startedAt)
            publish(next)
            loaded = true
        } catch {
            throw new Error('BackupCatalogInvalid')
        }
    })
}

function save(change: (current: Catalog) => Catalog) {
    return enqueue(async () => {
        if (!loaded) throw new Error('BackupCatalogInvalid')
        const next = change(catalog.value)
        validate(next)
        const content = JSON.stringify(next)
        const temp = filename + '.' + crypto.randomUUID() + '.tmp'
        try {
            await $mapi.file.write(temp, content, dataPath)
            // 文件接口允许部分写入，回读完整内容后再替换正式文件。
            if ((await $mapi.file.read(temp, dataPath)) !== content) throw new Error('BackupCatalogInvalid')
            await $mapi.file.copy(temp, filename, {...dataPath, overwrite: true, atomicReplace: true})
            publish(next)
        } finally {
            await $mapi.file
                .deletes(temp, dataPath)
                .catch((error) => console.warn('Backup catalog cleanup failed', error))
        }
    })
}

/** 新建版本为 1，编辑必须基于队列执行时仍有效的上一版本。 */
export function putRule(rule: BackupRule): Promise<void> {
    const snapshot = {...rule}
    return save(({rules, history}) => {
        const index = rules.findIndex((item) => item.id === snapshot.id)
        if (snapshot.revision !== (rules[index]?.revision ?? 0) + 1) throw new Error('BackupRevisionConflict')
        if (index >= 0 && (rules[index].mode ?? 'copy') !== (snapshot.mode ?? 'copy'))
            throw new Error('BackupRevisionConflict')
        const updated = [...rules]
        if (index < 0) updated.push(snapshot)
        else updated[index] = snapshot
        return {rules: updated, history}
    })
}

/** 删除规则及其运行摘要，已提交的备份文件由独立的保留机制管理。 */
export function removeRule(id: string): Promise<void> {
    return save(({rules, history}) => ({
        rules: rules.filter((item) => item.id !== id),
        history: history.filter((item) => item.ruleId !== id),
    }))
}

/** 运行中的旧修订可以收尾，已删除规则的迟到结果不能重新写回历史。 */
export function putRun(run: BackupRun): Promise<void> {
    const snapshot = {...run}
    return save(({rules, history}) => {
        const existing = history.find((item) => item.runId === snapshot.runId)
        if (
            !rules.some((item) => item.id === snapshot.ruleId && item.revision >= snapshot.revision) ||
            (existing && (existing.ruleId !== snapshot.ruleId || existing.revision !== snapshot.revision))
        ) {
            throw new Error('BackupRevisionConflict')
        }
        const updated = [snapshot, ...history.filter((item) => item.runId !== snapshot.runId)]
        updated.sort((a, b) => b.startedAt - a.startedAt)
        return {rules, history: updated}
    })
}
