import {computed, effectScope, reactive, ref, watch} from 'vue'
import {Message} from '@arco-design/web-vue'
import {t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {mapError} from '../../lib/error'
import {EnumDeviceStatus, type DeviceRecord} from '../../types/Device'
import {useDeviceStore} from './device'

export type TransferState =
    'queued' | 'running' | 'waiting' | 'cancelling' | 'cancelled' | 'failed' | 'success' | 'skipped' | 'partial'
export type TransferItem = {
    id: string
    source: string
    target: string
    isDirectory: boolean
    state: TransferState
    attempt: number
    bytes: number
    total?: number
    empty?: boolean
    error?: string
    // 安装是上传成功后的独立阶段，失败时仍保留已上传的结果。
    installApk?: boolean
    installation?: 'installing' | 'installed' | 'installFailed' | 'installSkipped'
    installError?: string
    // 失败后仍可按原图重试，终态释放图像，避免历史记录长期占用内存。
    clipboardPng?: string
}
export type TransferBatch = {
    id: string
    deviceId: string
    folder: string
    direction: 'upload' | 'download'
    items: TransferItem[]
    state: TransferState
    attempt: number
    speed: number
    conflict?: {path: string; directory: boolean}
    backup?: boolean
    // 仅入队时为单文件的上传可在手机上打开，删除明细不能改变原始范围。
    singleUpload: boolean
}
type Entry = {name: string; isDirectory: boolean; sizeBytes?: number}
type Attempt = {
    controller: AbortController
    nextIndex: number
    stopping?: boolean
    removing?: TransferItem
    uploadedFiles: number
    uploadedFolders: number
    disconnected: boolean
    decide?: (replace: boolean) => void
    replaceAll?: boolean
    mergeAll?: boolean
    stopWatching: () => void
}

// 任务由主窗持有，页面卸载只移除订阅。每台手机按提交顺序串行，不同设备并行。
export const transferBatches = ref<TransferBatch[]>([])
const attempts = new Map<string, Attempt>()
const queues = new Map<string, TransferBatch[]>()
const localWrites = new Set<string>()
const transferScope = effectScope(true)
let sequence = 0
export const isActive = (batch: TransferBatch) => ['queued', 'running', 'waiting', 'cancelling'].includes(batch.state)
export const activeTransfers = computed(() => transferBatches.value.filter(isActive))
export const uploadCompleted = ref<{deviceId: string; folder: string}>()

function item(source: string, target: string, entry?: Entry): TransferItem {
    return {
        id: String(++sequence),
        source,
        target,
        isDirectory: !!entry?.isDirectory,
        bytes: 0,
        total: entry?.sizeBytes,
        state: 'queued',
        attempt: 0,
    }
}

function join(base: string, name: string) {
    return base.replace(/\/+$/, '') + '/' + name
}

const signature = (entry: TransferItem) => entry.clipboardPng || JSON.stringify([entry.source, entry.target])

function pendingPaths(deviceId: string, direction: TransferBatch['direction']) {
    const pending = new Set<string>()
    for (const batch of activeTransfers.value) {
        if (batch.direction === direction && batch.deviceId === deviceId) {
            for (const entry of batch.items) pending.add(signature(entry))
        }
    }
    return pending
}

function enqueue(
    device: DeviceRecord,
    folder: string,
    direction: TransferBatch['direction'],
    items: TransferItem[],
    backup = false,
) {
    if (device.status !== EnumDeviceStatus.CONNECTED || !useDeviceStore().records.includes(device)) {
        Dialog.tipError(t('device.notConnected'))
        return
    }
    if (device.raw?.seedConnected) {
        Dialog.tipError(t('device.seedDeviceUnsupported'))
        return
    }
    // 相同来源、目标的在途项只提交一次，仍允许本批新增的其他条目入队。
    const pending = pendingPaths(device.id, direction)
    const fresh = items.filter((entry) => {
        const key = signature(entry)
        if (pending.has(key)) return false
        pending.add(key)
        return true
    })
    if (!fresh.length || (backup && fresh.length !== items.length)) {
        Dialog.tipError(t('device.transfer.duplicate'))
        return
    }
    const batch = reactive<TransferBatch>({
        id: String(++sequence),
        deviceId: device.id,
        backup,
        direction,
        folder,
        state: 'queued',
        items: fresh,
        singleUpload: direction === 'upload' && fresh.length === 1,
        attempt: 0,
        speed: 0,
    })
    transferBatches.value.unshift(batch)
    schedule(batch, device)
    if (!backup) Dialog.tipSuccess(t('device.transfer.added', {count: fresh.length}))
    return batch
}

function uploadItem(source: string, folder: string, name: string, installApk: boolean, isDirectory = false) {
    const entry = item(source, join(folder, name), {name, isDirectory})
    // 子层按同一选择继承安装意图，实际安装仅在普通 APK 上传成功后进行。
    if (installApk) entry.installApk = true
    return entry
}

/** 入队时固定安装选择，排队期间的开关变化只影响下一批。 */
export function enqueueUploads(device: DeviceRecord, folder: string, paths: string[], installApk = false) {
    const windows = window.$mapi.app.isPlatform('win')
    const uploads = paths.filter(Boolean).map((path) => {
        const normalized = (windows ? path.replace(/\\/g, '/') : path).replace(/\/+$/, '')
        const name = normalized.split('/').pop() || ''
        return uploadItem(path, folder, name, installApk)
    })
    if (uploads.length) return enqueue(device, folder, 'upload', uploads)
}

export function enqueueClipboardImage(device: DeviceRecord, folder: string, png: string) {
    const name = `Clipboard_${Date.now()}.png`
    const entry = uploadItem(name, folder, name, false)
    entry.clipboardPng = png
    return enqueue(device, folder, 'upload', [entry])
}

export function enqueueDownloads(device: DeviceRecord, folder: string, local: string, entries: Entry[]) {
    if (!local || !entries.length) return
    return enqueue(
        device,
        folder,
        'download',
        entries.map((entry) => item(join(folder, entry.name), join(local, entry.name), entry)),
    )
}

/** 每个备份对象都有独立的暂存路径。必须等取消和流清理完成，规则才能回收暂存目录。 */
export async function transferBackup(
    device: DeviceRecord,
    folder: string,
    plan: Array<{path: string; target: string; size: number}>,
    signal: AbortSignal,
) {
    signal.throwIfAborted()
    const items = plan.map(({path, target, size}) =>
        item(join(folder, path), target, {name: path, sizeBytes: size, isDirectory: false}),
    )
    const batch = enqueue(device, folder, 'download', items, true)
    if (!batch) throw new Error(t('device.backup.failed'))
    const cancel = () => cancelBatch(batch)
    signal.addEventListener('abort', cancel)
    try {
        if (isActive(batch)) {
            await new Promise<void>((resolve) => {
                const unsubscribe = watch(
                    () => isActive(batch),
                    (active) => {
                        if (!active) {
                            unsubscribe()
                            resolve()
                        }
                    },
                )
            })
        }
        return batch
    } finally {
        signal.removeEventListener('abort', cancel)
    }
}

function schedule(batch: TransferBatch, device: DeviceRecord) {
    const id = batch.deviceId
    batch.attempt++
    batch.state = 'queued'
    const queue = queues.get(id) || []
    queues.set(id, queue)
    queue.push(batch)
    const connection = device.runtime?.connection
    const run: Attempt = {
        controller: new AbortController(),
        nextIndex: 0,
        uploadedFiles: 0,
        uploadedFolders: 0,
        disconnected: false,
        stopWatching: () => {},
    }
    attempts.set(batch.id, run)
    // 排队、等待覆盖及执行期间都绑定提交时的连接。重连后由用户显式重试失败项。
    const current = () =>
        device.status === EnumDeviceStatus.CONNECTED &&
        device.id === id &&
        device.runtime?.connection === connection &&
        useDeviceStore().records.includes(device)
    // 在页面作用域外订阅。等待同轮设备排序完成，避免把数组换位的中间态当作设备移除。
    run.stopWatching = transferScope.run(() =>
        watch(current, (online) => {
            if (!online) stop(batch, true)
        }),
    )!
    if (queue.length === 1) void drain(id, queue)
}

async function drain(id: string, queue: TransferBatch[]) {
    while (queue.length) {
        const batch = queue[0]
        const run = attempts.get(batch.id)!
        batch.state = 'running'
        try {
            // 目录枚举成功后才追加子项，重试不再展开成功的目录。
            while (!run.stopping && run.nextIndex < batch.items.length) {
                const entry = batch.items[run.nextIndex++]
                if (entry.state !== 'queued') continue
                await transfer(batch, entry, run)
                settleItem(batch, entry, run)
            }
        } finally {
            finish(batch, run)
            queue.shift()
        }
    }
    queues.delete(id)
}

/** 保留本次实际上传数量，独立于用户之后移除的成功记录。单项清理结束后再恢复派发。 */
function settleItem(batch: TransferBatch, entry: TransferItem, run: Attempt) {
    if (batch.direction === 'upload' && entry.state === 'success') {
        if (entry.isDirectory) run.uploadedFolders++
        else run.uploadedFiles++
    }
    if (run.removing !== entry) return
    // 提交已完成或清理失败时保留真实结果，避免掩盖设备端状态。
    if (entry.state === 'cancelled') dropItem(batch, entry, run)
    run.removing = undefined
    if (!run.stopping) run.controller = new AbortController()
}

function updateResult(batch: TransferBatch) {
    const states = new Set(batch.items.map((entry) => entry.state))
    const installIssues = batch.items.some(
        (entry) => entry.installation === 'installFailed' || entry.installation === 'installSkipped',
    )
    if (installIssues) batch.state = 'partial'
    else if (states.has('failed')) batch.state = states.size > 1 ? 'partial' : 'failed'
    else if (states.has('cancelled')) batch.state = 'cancelled'
    else batch.state = states.has('success') ? 'success' : 'skipped'
}

function finish(batch: TransferBatch, run: Attempt) {
    run.stopWatching()
    attempts.delete(batch.id)
    batch.speed = 0
    for (const entry of batch.items) {
        if (entry.state === 'queued' || entry.state === 'cancelling') interrupted(entry, run)
        if (entry.state !== 'failed') delete entry.clipboardPng
    }
    updateResult(batch)
    // 备份还需复核手机清单和本地摘要，最终结果由备份任务通知。
    if (batch.backup) return
    const upload = batch.direction === 'upload'
    if (upload && (run.uploadedFiles || run.uploadedFolders)) {
        uploadCompleted.value = {deviceId: batch.deviceId, folder: batch.folder}
    }
    if (!batch.items.length) return removeBatch(batch)
    const summary = t(upload ? 'device.transfer.uploaded' : 'device.transfer.finished', {
        id: batch.deviceId,
        direction: t('device.transfer.' + batch.direction),
        state: t('device.transfer.' + batch.state),
        files: run.uploadedFiles,
        folders: run.uploadedFolders,
        folder: batch.folder,
    })
    if (batch.state === 'partial' || batch.state === 'failed') Dialog.tipError(summary)
    else if (batch.state === 'success') Dialog.tipSuccess(summary)
    else if (upload) Message.info(summary)
}

function interrupted(entry: TransferItem, run: Attempt) {
    entry.state = run.disconnected ? 'failed' : 'cancelled'
    if (run.disconnected) entry.error = t('device.notConnected')
}

function stop(batch: TransferBatch, disconnected: boolean) {
    const run = attempts.get(batch.id)
    if (!run || run.stopping) return
    run.stopping = true
    run.disconnected = disconnected
    const queued = batch.state === 'queued'
    batch.state = 'cancelling'
    const current = batch.items.find((entry) => entry.state === 'running' || entry.state === 'waiting')
    if (current) current.state = 'cancelling'
    run.controller.abort()
    run.decide?.(false)
    if (queued) {
        const queue = queues.get(batch.deviceId)!
        queue.splice(queue.indexOf(batch), 1)
        finish(batch, run)
    }
}

export function cancelBatch(batch: TransferBatch) {
    stop(batch, false)
}

export function retryBatch(batch: TransferBatch) {
    if (batch.backup || isActive(batch) || !transferBatches.value.includes(batch)) return
    const failed = batch.items.filter((entry) => entry.state === 'failed')
    if (!failed.length) return
    const pending = pendingPaths(batch.deviceId, batch.direction)
    if (failed.some((entry) => pending.has(signature(entry)))) {
        Dialog.tipError(t('device.transfer.duplicate'))
        return
    }
    const device = useDeviceStore().records.find((record) => record.id === batch.deviceId)
    if (device?.status !== EnumDeviceStatus.CONNECTED || device.raw?.seedConnected) {
        Dialog.tipError(t('device.notConnected'))
        return
    }
    for (const entry of failed) {
        entry.state = 'queued'
        entry.error = undefined
        entry.bytes = 0
    }
    schedule(batch, device)
}

export function removeBatch(batch: TransferBatch) {
    const index = transferBatches.value.indexOf(batch)
    if (index >= 0 && !isActive(batch)) transferBatches.value.splice(index, 1)
}

/** 活动批次可以删除正在处理项之前的行，游标随之回退，避免漏传下一项。 */
function dropItem(batch: TransferBatch, entry: TransferItem, run?: Attempt) {
    const index = batch.items.indexOf(entry)
    if (index < 0) return
    batch.items.splice(index, 1)
    if (run && index < run.nextIndex) run.nextIndex--
}

/** 移除一项仅影响这条记录。已提交给系统的安装需等真实结果，备份明细由备份任务管理。 */
export function removeTransferItem(batch: TransferBatch, entry: TransferItem) {
    if (batch.backup || !transferBatches.value.includes(batch) || !batch.items.includes(entry)) return
    const run = attempts.get(batch.id)
    if (run?.stopping || entry.state === 'cancelling' || entry.installation === 'installing') return
    if (run && (entry.state === 'running' || entry.state === 'waiting')) {
        run.removing = entry
        entry.state = 'cancelling'
        batch.state = 'running'
        run.controller.abort()
        run.decide?.(false)
        return
    }
    dropItem(batch, entry, run)
    if (!batch.items.length) {
        if (run) stop(batch, false)
        else removeBatch(batch)
    } else if (!run) updateResult(batch)
}

/** 全是、全否仅应用于本次尝试内的冲突，重试或新批次需要重新确认。 */
export function resolveConflict(batch: TransferBatch, replace: boolean, all = false) {
    const run = attempts.get(batch.id)
    if (!run?.decide) return
    if (all) {
        if (batch.conflict?.directory) run.mergeAll = replace
        else run.replaceAll = replace
    }
    run.decide(replace)
}

/** 冲突决策跟随任务，关掉弹窗后仍可返回传输中心继续或取消。 */
function askConflict(batch: TransferBatch, entry: TransferItem, run: Attempt, path: string) {
    run.controller.signal.throwIfAborted()
    const choice = entry.isDirectory ? run.mergeAll : run.replaceAll
    if (choice !== undefined) return Promise.resolve(choice)
    batch.conflict = {path, directory: entry.isDirectory}
    batch.state = entry.state = 'waiting'
    batch.speed = 0
    Dialog.tipError(t('device.transfer.review'))
    return new Promise<boolean>((resolve) => {
        run.decide = (replace) => {
            run.decide = undefined
            batch.conflict = undefined
            if (!run.controller.signal.aborted) batch.state = entry.state = 'running'
            resolve(replace)
        }
    })
}

async function expand(batch: TransferBatch, entry: TransferItem, run: Attempt) {
    const {file, adb} = window.$mapi
    const {signal} = run.controller
    // 独占创建区分已存在目录和新目录。跳过整个分支时不读取或排队子项。
    try {
        await file.mkdir(entry.target, {isDataPath: false, exclusive: true})
    } catch (error) {
        if (!String(error).includes('FileAlreadyExists')) throw error
        const merge = await askConflict(batch, entry, run, entry.target)
        signal.throwIfAborted()
        if (!merge) {
            entry.state = 'skipped'
            return
        }
    }
    signal.throwIfAborted()
    if (!(await file.isDirectory(entry.target, {isDataPath: false}))) throw new Error('FileAlreadyExists')
    signal.throwIfAborted()
    const children: {name: string; type: string; sizeBytes?: number}[] = await adb.fileList(
        batch.deviceId,
        entry.source,
    )
    signal.throwIfAborted()
    const entries = children.map((child) =>
        item(join(entry.source, child.name), join(entry.target, child.name), {
            name: child.name,
            isDirectory: child.type === 'directory',
            sizeBytes: child.sizeBytes,
        }),
    )
    entry.empty = !entries.length
    for (const child of entries) batch.items.push(child)
    entry.state = 'success'
}

/** 上传每次只展开一个目录，确认合并后才排队子项。失败重试从失败节点继续。 */
async function expandUpload(batch: TransferBatch, entry: TransferItem, run: Attempt) {
    const {signal} = run.controller
    const {file, adb} = window.$mapi
    const children = await file.uploadSource(entry.source)
    signal.throwIfAborted()
    if (!children) {
        if (entry.isDirectory) throw new Error('UploadSourceChanged')
        return false
    }
    entry.isDirectory = true
    batch.singleUpload = false
    const status = await adb.createUploadFolder(batch.deviceId, entry.target)
    signal.throwIfAborted()
    if (status === 'exists') {
        const merge = await askConflict(batch, entry, run, entry.target)
        signal.throwIfAborted()
        if (!merge) {
            entry.state = 'skipped'
            return true
        }
        // 等待期间目标可能被替换为文件或链接，写入子项前再检查一次。
        await adb.createUploadFolder(batch.deviceId, entry.target)
        signal.throwIfAborted()
    }
    entry.empty = children.length === 0
    for (const child of children) {
        const source = join(entry.source, child.name)
        batch.items.push(uploadItem(source, entry.target, child.name, !!entry.installApk, child.isDirectory))
    }
    entry.state = 'success'
    return true
}

function transferError(error: unknown) {
    const reason = error instanceof Error ? error.message : String(error)
    const cleanup = reason.indexOf('\nTransferCleanupFailed:')
    if (cleanup > 0) return transferError(reason.slice(0, cleanup)) + ' · ' + transferError(reason.slice(cleanup + 1))
    if (reason.startsWith('TransferCleanupFailed'))
        return t('device.transfer.cleanup') + reason.slice('TransferCleanupFailed'.length)
    if (/^(Upload|Download)SizeMismatch/.test(reason)) return t('device.transfer.sizeMismatch')
    if (reason.startsWith('UploadInvalidTarget')) return t('device.transfer.invalidTarget')
    if (reason.startsWith('UploadSourceChanged')) return t('device.transfer.sourceChanged')
    if (reason.startsWith('UploadCommitFailed')) return t('device.transfer.commitFailed') + ' ' + reason
    return mapError(reason)
}

/** ADB 安装一旦提交便需等待真实结果，取消只会阻止后续项目。 */
async function installUploadedApk(batch: TransferBatch, entry: TransferItem, run: Attempt) {
    if (run.controller.signal.aborted) {
        entry.installation = 'installSkipped'
        if (run.disconnected) entry.installError = t('device.notConnected')
        return
    }
    batch.speed = 0
    entry.installation = 'installing'
    try {
        await window.$mapi.adb.install(batch.deviceId, entry.source)
        entry.installation = 'installed'
    } catch (error) {
        entry.installation = 'installFailed'
        entry.installError = transferError(error)
    }
}

async function transfer(batch: TransferBatch, entry: TransferItem, run: Attempt) {
    const {signal} = run.controller
    const download = batch.direction === 'download'
    const windows = window.$mapi.app.isPlatform('win')
    const target = windows ? entry.target.replace(/\\/g, '/').toLowerCase() : entry.target
    let locked = false
    let temporary = ''
    entry.attempt = batch.attempt
    entry.state = 'running'
    let start = performance.now()
    let previous = 0
    // 回调必须同时匹配尝试和条目，旧流迟到的进度不能回写重试后的同一记录。
    const progress = (stats: {bytesTransferred: number; totalBytes?: number}) => {
        if (attempts.get(batch.id) !== run || signal.aborted || entry.state !== 'running') return
        entry.bytes = stats.bytesTransferred
        if (stats.totalBytes != null) entry.total = stats.totalBytes
        const now = performance.now()
        if (now - start >= 250) {
            batch.speed = Math.max(0, ((entry.bytes - previous) * 1000) / (now - start))
            previous = entry.bytes
            start = now
        }
    }
    const options = {
        signal,
        progress,
        confirmReplace: (path: string) =>
            batch.backup ? Promise.resolve(false) : askConflict(batch, entry, run, path),
    }
    try {
        const name = entry.source.split('/').pop() || ''
        if (download) {
            // Android 名称在本机只代表一个路径段，Windows 保留名和非法分隔符单独报错。
            if (
                !name ||
                name === '.' ||
                name === '..' ||
                (!batch.backup &&
                    windows &&
                    (/[\\:*?"<>|]|[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)))
            )
                throw new Error(t('device.unsupportedName'))
            if (localWrites.has(target)) throw new Error(t('device.transfer.busy'))
            localWrites.add(target)
            locked = true
        }
        if (!download) {
            const targetName = entry.target.split('/').pop()
            if (!targetName || /[\0\r\n]/.test(targetName) || (windows && /^[a-z]:$/i.test(targetName))) {
                throw new Error('UploadInvalidTarget')
            }
            if (entry.clipboardPng) {
                // 仅在本次传输真正开始时落盘，排队时取消无需清理。
                temporary = await window.$mapi.file.temp('png', 'Clipboard')
                signal.throwIfAborted()
                await window.$mapi.app.saveScreenshot(temporary, entry.clipboardPng)
            } else if (await expandUpload(batch, entry, run)) return
            signal.throwIfAborted()
        } else if (entry.isDirectory) {
            await expand(batch, entry, run)
            return
        }
        const {adb} = window.$mapi
        const result = download
            ? await adb.filePull(batch.deviceId, entry.source, entry.target, options)
            : await adb.filePush(batch.deviceId, temporary || entry.source, entry.target, options)
        if (signal.aborted && result?.skipped) interrupted(entry, run)
        else {
            if (result?.bytesTransferred != null) entry.bytes = result.bytesTransferred
            entry.state = result?.skipped ? 'skipped' : 'success'
            if (entry.installApk && /\.apk$/i.test(entry.target) && entry.state === 'success')
                await installUploadedApk(batch, entry, run)
        }
    } catch (error) {
        if (signal.aborted && !String(error).includes('TransferCleanupFailed')) interrupted(entry, run)
        else {
            entry.state = 'failed'
            entry.error = transferError(error)
            if (
                /device (?:'.*?' )?(?:offline|not found)|DeviceNotConnected|no devices\/emulators found/i.test(
                    String(error),
                )
            )
                stop(batch, true)
        }
    } finally {
        if (locked) localWrites.delete(target)
        if (temporary) {
            try {
                await window.$mapi.file.deletes(temporary)
            } catch {
                // 手机端可能已写入成功，单独报告电脑上的清理失败，避免误重传。
                Dialog.tipError(t('device.transfer.cleanup') + ' · ' + temporary)
            }
        }
        batch.speed = 0
    }
}
