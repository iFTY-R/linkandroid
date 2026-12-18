import {effectScope, reactive, ref, watch} from 'vue'
import {t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {mapError} from '../../lib/error'
import type {BackupEntry, BackupJob, BackupRule, BackupRun, BackupVersion} from '../../types/Backup'
import {EnumDeviceStatus, EnumDeviceType, type DeviceRecord} from '../../types/Device'
import {backupHistory, backupRules, loadCatalog, putRule, putRun, removeRule} from './backupCatalog'
import {useDeviceStore} from './device'
import {transferBackup} from './transfers'

export {backupRules, backupHistory}
export const backupJobs = reactive<Record<string, BackupJob | undefined>>({})

type Draft = Pick<BackupRule, 'source' | 'target' | 'enabled' | 'retention' | 'mode'> & {id?: string; revision?: number}
type Session = {
    device: DeviceRecord
    connection: object
    rule: BackupRule
    controller: AbortController
    job: BackupJob
    disconnected: boolean
    proceed?: () => void
    done?: Promise<void>
}

const sessions = new Map<string, Session>()
const deleting = new Set<string>()
const seen = new Map<string, object>()
const scope = effectScope(true)
let initialization: Promise<void> | undefined

function getRule(id: string) {
    const rule = backupRules.value.find((item) => item.id === id)
    if (!rule) throw new Error('BackupRevisionConflict')
    return rule
}

function online(id: string) {
    return useDeviceStore().records.find(
        (device) =>
            device.id === id &&
            device.status === EnumDeviceStatus.CONNECTED &&
            device.runtime?.connection &&
            !device.raw?.seedConnected,
    )
}

// 旧设备记录可能把 mDNS 或 IPv6 连接归为 USB，备份仍需无线确认。
function isWireless(device: DeviceRecord) {
    return device.type === EnumDeviceType.WIFI || /:\d+$|\._adb-tls-connect\._tcp\.?$/i.test(device.id)
}

/** 无线地址可能分配给另一台手机，不能单凭 IP 复用备份。USB 可回退到 ADB 序列号。 */
async function identity(device: DeviceRecord, mode?: BackupRule['mode']) {
    const serial = await window.$mapi.adb.backupSerial(device.id)
    if (serial) return serial
    if (mode !== 'move' && device.type === EnumDeviceType.USB && !isWireless(device)) return device.id
    throw new Error(t('device.backup.identity'))
}

export async function saveRule(device: DeviceRecord, draft: Draft) {
    await initBackups()
    if (draft.id) {
        const rule = getRule(draft.id)
        if (rule.deviceId !== device.id || deleting.has(rule.id)) throw new Error('BackupRevisionConflict')
        if (hasPending(rule.id)) throw new Error(t('device.backup.movePending'))
        await putRule({
            ...rule,
            enabled: draft.enabled,
            retention: draft.retention,
            revision: (draft.revision ?? rule.revision) + 1,
        })
        return
    }

    const id = device.id
    const connection = device.runtime?.connection
    if (online(id) !== device) throw new Error('DeviceNotConnected')
    const source = draft.source.replace(/\/+/g, '/').replace(/\/$/, '') || '/'
    if (!draft.source.startsWith('/') || /[\0\r\n]|(^|\/)\.{1,2}(\/|$)/.test(source))
        throw new Error(t('device.backup.invalidSource'))
    if (draft.mode === 'move' && !validMoveSource(source)) throw new Error(t('device.backup.moveRoot'))
    const serial = await identity(device, draft.mode)
    await window.$mapi.adb.backupCheck(id, source)
    await window.$mapi.file.backup.space(draft.target)
    if (online(id) !== device || device.runtime.connection !== connection) throw new Error('DeviceNotConnected')
    await putRule({
        id: crypto.randomUUID(),
        deviceId: id,
        serial,
        mode: draft.mode ?? 'copy',
        source,
        target: draft.target,
        retention: draft.retention,
        enabled: draft.enabled,
        revision: 1,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
}

/** 删除先禁止新的调度，再等待在途下载、清单提交和历史写入结束。 */
export async function deleteRule(id: string) {
    if (deleting.has(id) || backupJobs[id]?.state === 'restore') throw new Error(t('device.backup.busy'))
    deleting.add(id)
    try {
        stopBackup(id)
        await sessions.get(id)?.done
        const rule = getRule(id)
        if (hasPending(id)) throw new Error(t('device.backup.movePending'))
        if (rule.mode === 'move' && (await window.$mapi.file.backup.versions(rule)).some((item) => item.pending))
            throw new Error(t('device.backup.movePending'))
        await removeRule(id)
        seen.delete(id)
    } finally {
        deleting.delete(id)
    }
}

export async function restoreBackup(id: string, runId: string, destination: string) {
    const rule = getRule(id)
    if (deleting.has(id) || backupJobs[id]) throw new Error(t('device.backup.busy'))
    backupJobs[id] = {state: 'restore'}
    try {
        return await window.$mapi.file.backup.restore(rule, runId, destination)
    } finally {
        delete backupJobs[id]
        reconcile()
    }
}

function current(session: Session) {
    return online(session.rule.deviceId) === session.device && session.device.runtime.connection === session.connection
}

function check(session: Session) {
    session.controller.signal.throwIfAborted()
    if (!current(session)) throw new Error('DeviceNotConnected')
}

async function verifyDevice(session: Session) {
    check(session)
    const serial = await identity(session.device, session.rule.mode)
    check(session)
    if (serial !== session.rule.serial) throw new Error(t('device.backup.identity'))
}

/** 提示由主窗托管。用户选择、定时到期和断开都经同一出口释放定时器。 */
async function prompt(session: Session, state: 'wireless' | 'countdown' | 'authorize') {
    if (getRule(session.rule.id).revision !== session.rule.revision) session.controller.abort()
    check(session)
    const {job, controller} = session
    job.state = state
    await new Promise<void>((resolve) => {
        const proceed = () => {
            clearInterval(timer)
            controller.signal.removeEventListener('abort', proceed)
            session.proceed = undefined
            resolve()
        }
        let timer: ReturnType<typeof setInterval> | undefined
        if (state === 'countdown') {
            job.seconds = 10
            timer = setInterval(() => {
                job.seconds = (job.seconds ?? 1) - 1
                if (!job.seconds) proceed()
            }, 1000)
        }
        session.proceed = proceed
        controller.signal.addEventListener('abort', proceed)
    })
    check(session)
}

function sameFiles(before: BackupEntry[], after: BackupEntry[]) {
    if (before.length !== after.length) return false
    const entries = new Map(before.map((entry) => [entry.path, entry]))
    return after.every((entry) => {
        const old = entries.get(entry.path)
        return (
            old &&
            old.directory === entry.directory &&
            old.size === entry.size &&
            old.mtime === entry.mtime &&
            old.version === entry.version &&
            old.hash === entry.hash
        )
    })
}

/** 移动须明确选择子目录，排除整个共享存储根及等效的挂载入口。 */
function validMoveSource(source: string) {
    return !/^\/(?:sdcard|storage(?:\/emulated(?:\/\d+)?|\/[^/]+)?|mnt\/sdcard)?$/.test(source)
}

async function copy(session: Session, run: BackupRun) {
    const {rule, job, device, controller} = session
    const {adb, file} = window.$mapi
    const wireless = isWireless(device)
    await verifyDevice(session)
    if (rule.mode === 'move') {
        if (!validMoveSource(rule.source)) throw new Error(t('device.backup.moveRoot'))
        if ((await file.backup.versions(rule)).some((version) => version.pending))
            throw new Error(t('device.backup.movePending'))
        check(session)
    }
    if (!wireless && run.trigger === 'auto') {
        await prompt(session, 'countdown')
        await verifyDevice(session)
    }
    job.state = 'scan'
    const scan = () => adb.backupScan(rule.deviceId, rule.source, controller.signal)
    const entries = await scan()
    check(session)
    if (rule.mode === 'move' && !entries.some((entry) => !entry.directory))
        throw new Error(t('device.backup.moveEmpty'))
    const needed = await file.backup.prepare(rule, run.runId, entries)
    let commit = false
    try {
        check(session)
        const sizes = new Map(entries.filter((entry) => !entry.directory).map((entry) => [entry.path, entry.size]))
        const plan = needed.map((item) => ({...item, size: sizes.get(item.path)!}))
        run.skipped = sizes.size - plan.length
        if (wireless) {
            job.bytes = plan.reduce((sum, item) => sum + item.size, 0)
            await prompt(session, 'wireless')
            if (run.trigger === 'auto') await prompt(session, 'countdown')
            await verifyDevice(session)
        }
        if (plan.length) {
            job.state = 'transfer'
            const batch = await transferBackup(device, rule.source, plan, controller.signal)
            run.copied = batch.items.filter((item) => item.state === 'success').length
            run.failed = batch.items.filter((item) => item.state === 'failed' || item.state === 'skipped').length
            if (batch.state === 'cancelled') controller.abort()
            check(session)
            if (batch.state !== 'success' || run.copied !== plan.length) {
                const failed = batch.items.find((item) => item.state !== 'success')
                throw new Error((failed?.source ?? rule.source) + ' · ' + (failed?.error ?? t('device.backup.failed')))
            }
        }
        // 两轮枚举间的新增、移除及同长度同时间的改写都会阻止发布。
        job.state = 'scan'
        const latest = await scan()
        await verifyDevice(session)
        if (!sameFiles(entries, latest)) throw new Error(t('device.backup.sourceChanged'))
        job.state = 'commit'
        commit = true
    } finally {
        // 失败或取消也核验已完成的对象。下次重新扫描，只补齐缺失或损坏的内容。
        await file.backup.finish(rule, run.runId, run.startedAt, entries, commit)
    }
}

function applyProgress(run: BackupRun, version: BackupVersion) {
    run.removed = version.removed ?? 0
    run.changed = version.changed ?? 0
    run.pending = version.pending ?? 0
    run.state = run.pending ? 'pending' : 'success'
}

/** 删除许可只对应当前连接及本次已提交清单。重试时从磁盘重取待清理项，禁止重新扫描后扩大范围。 */
async function cleanup(session: Session, run: BackupRun) {
    const {rule, job, controller} = session
    const {adb, file} = window.$mapi
    const {runId} = run
    run.state = 'pending'
    run.error = undefined
    try {
        if (!validMoveSource(rule.source)) throw new Error(t('device.backup.moveRoot'))
        const entries = await file.backup.pending(rule, runId)
        if (!entries.length) return
        job.pending = run.pending = entries.length
        job.state = 'cleanup'
        await putRun(run)
        await verifyDevice(session)
        await prompt(session, 'authorize')
        job.state = 'cleanup'
        for (const entry of entries) {
            await verifyDevice(session)
            await file.backup.verifySourceCopy(rule, runId, entry)
            check(session)
            const result = await adb.backupRemove(
                rule.deviceId,
                rule.serial,
                rule.source,
                entry,
                runId,
                controller.signal,
            )
            // 即使断线恰好发生在手机确认之后，也要先记录已知结果，再停止下一项。
            await file.backup.markCleaned(rule, runId, entry, result)
            job.pending = (job.pending ?? 1) - 1
        }
    } catch (error) {
        if (!controller.signal.aborted) run.error = mapError(error)
    } finally {
        const version = (await file.backup.versions(rule)).find((item) => item.runId === runId)
        if (version) applyProgress(run, version)
        else throw new Error('BackupVersionNotFound')
    }
}

async function execute(session: Session, trigger: BackupRun['trigger'], retry?: BackupRun) {
    const {rule} = session
    const run: BackupRun = retry
        ? {...retry}
        : {
              runId: crypto.randomUUID(),
              ruleId: rule.id,
              revision: rule.revision,
              trigger,
              startedAt: Date.now(),
              state: 'running',
              copied: 0,
              skipped: 0,
              failed: 0,
          }
    if (!retry) await putRun({...run})
    try {
        if (!retry) await copy(session, run)
        if (rule.mode === 'move') await cleanup(session, run)
        else run.state = 'success'
    } catch (error) {
        if (run.state === 'pending') run.error = mapError(error)
        else if (session.disconnected || !current(session)) run.state = 'interrupted'
        else if (session.controller.signal.aborted) run.state = 'cancelled'
        else run.state = 'failed'
        if (run.state === 'failed') run.error = mapError(error)
    }
    run.endedAt = Date.now()
    await putRun(run)
    return run
}

type BackupResult = {
    rule: BackupRule
    state: BackupRun['state']
    detail?: string
}

type BackupBatch = {
    deviceId: string
    results: Promise<BackupResult>[]
}

// 授权浮层和异常明细由主窗托管，关闭规则页后仍可核对失败目录及原因。
export const backupReports = ref<{id: string; summary: string; issues: BackupResult[]}[]>([])

async function notify(summary: string, status?: 'success' | 'error') {
    // 桌面提示使用 HTML 模板，设备标识只按文本显示。通知失败不能改变备份结果。
    const plain = summary.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    try {
        await window.$mapi.app.toast(plain, status ? {status, duration: 4000} : {duration: 4000})
    } catch {
        if (status === 'error') Dialog.tipError(summary)
        else Dialog.tipSuccess(summary)
    }
}

async function reportBatch(batch: BackupBatch) {
    const {deviceId, results} = batch
    void notify(t('device.backup.batchStarted', {deviceId, total: results.length}))
    const finished = await Promise.all(results)
    const issues = finished.filter((item) => item.state !== 'success' || item.detail)
    const summary = t('device.backup.batchFinished', {
        deviceId,
        total: finished.length,
        success: finished.filter((item) => item.state === 'success').length,
    })
    if (issues.length) backupReports.value.push({id: crypto.randomUUID(), summary, issues})
    const failed = issues.some((item) => ['failed', 'interrupted', 'pending'].includes(item.state))
    void notify(summary, failed ? 'error' : issues.length ? undefined : 'success')
}

// 同一次“全部开始”和一次上线调度都在当前同步调用中登记。下一轮重连和单独重试另起一批。
const launching = new Map<object, BackupBatch>()
function track(connection: object, deviceId: string, result: Promise<BackupResult>) {
    const existing = launching.get(connection)
    if (existing) {
        existing.results.push(result)
        return
    }
    const batch = {deviceId, results: [result]}
    launching.set(connection, batch)
    queueMicrotask(() => {
        launching.delete(connection)
        void reportBatch(batch)
    })
}

function launch(rule: BackupRule, device: DeviceRecord, trigger: BackupRun['trigger'], retry?: BackupRun) {
    const connection = device.runtime.connection
    seen.set(rule.id, connection)
    const job = reactive<BackupJob>({state: 'scan'})
    const session: Session = {
        rule: {...rule},
        device,
        connection,
        job,
        controller: new AbortController(),
        disconnected: false,
    }
    sessions.set(rule.id, session)
    backupJobs[rule.id] = job
    const result = execute(session, trigger, retry)
        .then((run): BackupResult => ({
            rule: session.rule,
            state: run.state,
            detail: run.changed && run.state === 'success' ? t('device.backup.moveChanged') : run.error,
        }))
        .catch((error): BackupResult => ({rule: session.rule, state: 'failed', detail: mapError(error)}))
    track(connection, rule.deviceId, result)
    session.done = result.then(() => {
        sessions.delete(rule.id)
        delete backupJobs[rule.id]
        // 若上一轮收尾时手机已经重连，此时再消费新的连接代次。
        reconcile()
    })
}

export function startBackup(id: string) {
    const rule = backupRules.value.find((item) => item.id === id)
    if (!rule || deleting.has(id)) return
    if (backupJobs[id]?.state === 'countdown') return sessions.get(id)?.proceed?.()
    if (backupJobs[id]) return Dialog.tipError(t('device.backup.busy'))
    if (hasPending(id)) return Dialog.tipError(t('device.backup.movePending'))
    const device = online(rule.deviceId)
    if (!device) return Dialog.tipError(t('device.notConnected'))
    launch(rule, device, 'manual')
}

function hasPending(id: string) {
    return backupHistory.value.some((run) => run.ruleId === id && run.state === 'pending')
}

export function retryCleanup(id: string, runId: string) {
    const rule = getRule(id)
    if (rule.mode !== 'move' || deleting.has(id) || backupJobs[id]) return
    const device = online(rule.deviceId)
    if (!device) return Dialog.tipError(t('device.notConnected'))
    const run = backupHistory.value.find((item) => item.runId === runId && item.ruleId === id)
    if (!run || (run.state !== 'pending' && run.state !== 'running'))
        return Dialog.tipError(t('device.backup.versionNotFound'))
    launch(rule, device, 'manual', run)
}

export function authorizeCleanup(id: string, job: BackupJob) {
    if (backupJobs[id] === job && job.state === 'authorize') sessions.get(id)?.proceed?.()
}

export function confirmWireless(id: string) {
    if (backupJobs[id]?.state === 'wireless') sessions.get(id)?.proceed?.()
}

export function stopBackup(id: string) {
    const session = sessions.get(id)
    if (!session || (session.job.state === 'commit' && session.rule.mode !== 'move')) return
    session.job.state = 'stopped'
    session.controller.abort()
}

function reconcile() {
    for (const rule of backupRules.value) {
        const active = sessions.get(rule.id)
        if (active) {
            if (!current(active)) {
                active.disconnected = true
                stopBackup(rule.id)
            } else if (
                rule.revision !== active.rule.revision &&
                ['countdown', 'wireless', 'authorize', 'cleanup'].includes(active.job.state)
            ) {
                stopBackup(rule.id)
            }
            continue
        }
        const device = online(rule.deviceId)
        if (!rule.enabled || !device || backupJobs[rule.id] || deleting.has(rule.id) || hasPending(rule.id)) continue
        if (seen.get(rule.id) !== device.runtime.connection) launch(rule, device, 'auto')
    }
}

/** 主窗只订阅一次。异常退出后以已发布清单为准，未发布的记录标记中断。 */
async function initialize() {
    await loadCatalog()
    for (const run of backupHistory.value.filter((item) => item.state === 'running' || item.state === 'pending')) {
        const rule = getRule(run.ruleId)
        const recovered = {...run}
        try {
            const api = window.$mapi.file.backup
            const committed = await api.recover(rule, run.runId)
            if (!committed && run.state === 'pending') throw new Error('BackupVersionNotFound')
            recovered.state = committed ? 'success' : 'interrupted'
            if (rule.mode === 'move' && committed) {
                const version = (await api.versions(rule)).find((v) => v.runId === run.runId)
                if (!version) throw new Error('BackupVersionNotFound')
                applyProgress(recovered, version)
                if (!recovered.pending) recovered.error = undefined
            }
        } catch (error) {
            Dialog.tipError(mapError(error))
            // 离线磁盘无法证明是否已提交，保留记录供下次启动重新核对。
            continue
        }
        await putRun({...recovered, endedAt: run.endedAt ?? Date.now()})
    }
    scope.run(() =>
        watch(
            () => [
                backupRules.value,
                useDeviceStore().records.map((d) => [d, d.id, d.status, d.runtime?.connection, d.raw?.seedConnected]),
            ],
            reconcile,
            {immediate: true},
        ),
    )
}

export function initBackups() {
    initialization ??= initialize().catch((error) => {
        initialization = undefined
        throw error
    })
    return initialization
}
