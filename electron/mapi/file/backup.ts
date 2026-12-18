import {createHash, randomUUID} from 'node:crypto'
import {constants, createReadStream, promises as fs} from 'node:fs'
import path from 'node:path'
import type {BackupEntry, BackupRule, BackupVersion} from '../../../src/types/Backup'

type CleanupResult = 'removed' | 'missing' | 'changed'
type StoredEntry = BackupEntry & {cleanup?: 'pending' | CleanupResult}
type Manifest = BackupVersion & {rule: BackupRule; files: StoredEntry[]}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const digest = /^[0-9a-f]{64}$/

function checkId(id: string) {
    if (!uuid.test(id)) throw new Error('BackupInvalidPath')
}

async function inspect(file: string) {
    return fs.lstat(file).catch((error) => {
        if (error.code !== 'ENOENT') throw error
        return null
    })
}

/** 逐层检查，禁止已有链接或目录联接把后续创建操作引向其他位置。 */
async function directory(base: string, create = false) {
    if (!path.isAbsolute(base)) throw new Error('BackupInvalidPath')
    const full = path.resolve(base)
    let current = path.parse(full).root
    for (const part of full.slice(current.length).split(path.sep).filter(Boolean)) {
        current = path.join(current, part)
        let stat = await inspect(current)
        if (!stat && create) {
            await fs.mkdir(current).catch((error) => {
                if (error.code !== 'EEXIST') throw error
            })
            stat = await inspect(current)
        }
        if (!stat?.isDirectory() || stat.isSymbolicLink()) throw new Error('BackupInvalidPath')
    }
    return full
}

async function regular(file: string) {
    const stat = await inspect(file)
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('BackupInvalidPath')
    return stat
}

async function storage(rule: BackupRule) {
    checkId(rule.id)
    const base = await directory(rule.target)
    const root = await directory(path.join(base, '.linkandroid-backup', rule.id), true)
    const objects = await directory(path.join(root, 'objects'), true)
    return {root, objects, index: path.join(root, 'versions.json')}
}

/** 手机端相对路径只在恢复时展开。提交前即拒绝无法安全还原的路径和大小写冲突。 */
function validate(files: BackupEntry[]) {
    const unique = new Map<string, BackupEntry>()
    const entries = new Map<string, string>()
    const paths = new Set<string>()
    for (const file of files) {
        const parts = file.path.split('/')
        let relative = ''
        for (const part of parts) {
            if (
                !part ||
                /[<>:"\\|?*\x00-\x1f]|[. ]$/.test(part) ||
                /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part)
            ) {
                throw new Error('BackupInvalidPath')
            }
            relative = relative ? relative + '/' + part : part
            const key = relative.normalize().toLowerCase()
            const name = relative === file.path && !file.directory ? relative : relative + '/'
            if (entries.has(key) && entries.get(key) !== name) throw new Error('BackupInvalidPath')
            entries.set(key, name)
        }
        if (paths.has(relative)) throw new Error('BackupInvalidPath')
        paths.add(relative)
        if (!Number.isSafeInteger(file.size) || file.size < 0 || !Number.isFinite(file.mtime))
            throw new Error('BackupInvalidManifest')
        if (file.directory) {
            if (file.hash !== '') throw new Error('BackupInvalidManifest')
            continue
        }
        const previous = unique.get(file.hash)
        if (!digest.test(file.hash) || (previous && previous.size !== file.size))
            throw new Error('BackupInvalidManifest')
        if (!previous) unique.set(file.hash, file)
    }
    return unique
}

function bucket(rule: BackupRule, startedAt: number) {
    if (rule.retention === 'single') return 'single'
    const calendar = new Intl.DateTimeFormat('en-CA', {
        timeZone: rule.timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    })
    const parts = Object.fromEntries(calendar.formatToParts(startedAt).map((item) => [item.type, item.value]))
    const {year, month, day} = parts
    if (rule.retention === 'year') return year
    if (rule.retention === 'month') return `${year}-${month}`
    if (rule.retention === 'day') return `${year}-${month}-${day}`
    if (rule.retention !== 'week') throw new Error('BackupInvalidManifest')
    // ISO 周归属本周四所在的年份。用 UTC 日期计算天数以避开夏令时。
    const date = new Date(Date.UTC(+year, +month - 1, +day))
    date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7))
    const weekYear = date.getUTCFullYear()
    const week = Math.floor((date.getTime() - Date.UTC(weekYear, 0, 1)) / 604800000) + 1
    return `${weekYear}-W${String(week).padStart(2, '0')}`
}

/** 同一摘要可能对应多个源路径，清理状态始终按路径单独记录。 */
function moveProgress(files: StoredEntry[]) {
    const counts = {pending: 0, changed: 0, removed: 0}
    for (const file of files) {
        if (file.directory) continue
        const version = /^\d+:(\d+):(-?\d+):-?\d+$/.exec(file.version ?? '')
        if (!version || Number(version[1]) !== file.size || Number(version[2]) * 1000 !== file.mtime)
            throw new Error('BackupInvalidManifest')
        if (file.cleanup === 'pending') counts.pending++
        else if (file.cleanup === 'changed') counts.changed++
        else if (file.cleanup === 'removed' || file.cleanup === 'missing') counts.removed++
        else throw new Error('BackupInvalidManifest')
    }
    return counts
}

async function readIndex(index: string, rule: BackupRule): Promise<Manifest[]> {
    if (!(await regular(index))) return []
    const versions: Manifest[] = JSON.parse(await fs.readFile(index, 'utf8'))
    if (!Array.isArray(versions)) throw new Error('BackupInvalidManifest')
    for (const item of versions) {
        checkId(item.runId)
        if (
            item.rule.id !== rule.id ||
            item.rule.serial !== rule.serial ||
            item.rule.source !== rule.source ||
            (item.rule.mode ?? 'copy') !== (rule.mode ?? 'copy') ||
            item.bucket !== bucket(item.rule, item.startedAt)
        )
            throw new Error('BackupInvalidManifest')
        validate(item.files)
        if (rule.mode === 'move') {
            if (item.rule.deviceId !== rule.deviceId || item.rule.target !== rule.target || !rule.serial)
                throw new Error('BackupInvalidManifest')
            Object.assign(item, moveProgress(item.files))
        }
    }
    return versions
}

async function verified(file: string, entry: Pick<BackupEntry, 'hash' | 'size'>) {
    const stat = await regular(file)
    if (!stat || stat.size !== entry.size) return false
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(file)) hash.update(chunk)
    return hash.digest('hex') === entry.hash
}

async function space(target: string) {
    const {bavail, bsize} = await fs.statfs(await directory(target))
    return bavail * bsize
}

async function prepare(rule: BackupRule, runId: string, files: BackupEntry[]) {
    checkId(runId)
    const unique = validate(files)
    const {root, objects, index} = await storage(rule)
    await readIndex(index, rule)
    const stage = path.join(root, runId)
    const needed: Array<{path: string; target: string}> = []
    let bytes = 0
    for (const entry of unique.values()) {
        if (await verified(path.join(objects, entry.hash), entry)) continue
        bytes += entry.size
        needed.push({path: entry.path, target: path.join(stage, entry.hash)})
    }
    if (bytes > (await space(root))) throw new Error('BackupNotEnoughSpace')
    await fs.mkdir(stage)
    return needed
}

/** 清单使用同目录原子替换，写入失败时上次完整版本仍可读取。 */
async function publish(index: string, versions: Manifest[]) {
    const temp = index + '.' + randomUUID()
    const handle = await fs.open(temp, 'wx')
    try {
        try {
            await handle.writeFile(JSON.stringify(versions))
            await handle.sync()
        } finally {
            await handle.close()
        }
        await fs.rename(temp, index)
    } catch (error) {
        await fs.unlink(temp)
        throw error
    }
}

async function finish(rule: BackupRule, runId: string, startedAt: number, files: BackupEntry[], commit: boolean) {
    checkId(runId)
    const unique = validate(files)
    const {root, objects, index} = await storage(rule)
    const previous = await readIndex(index, rule)
    const stage = path.join(root, runId)
    if (await inspect(stage)) await directory(stage)
    let complete = true
    for (const entry of unique.values()) {
        const blob = path.join(objects, entry.hash)
        const temp = path.join(stage, entry.hash)
        if (await regular(temp)) {
            if (await verified(temp, entry)) {
                await regular(blob)
                await fs.rename(temp, blob)
                continue
            }
            await fs.unlink(temp)
        }
        if (!(await verified(blob, entry))) complete = false
    }
    // 仅删除空的本轮目录。中断后留下的未知文件由用户自行核对。
    await fs.rmdir(stage).catch((error) => {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY') throw error
    })
    if (!commit) return
    if (!complete) throw new Error('BackupVerificationFailed')
    const group = bucket(rule, startedAt)
    const count = files.filter((file) => !file.directory).length
    if (rule.mode === 'move') {
        if (!count || !rule.serial || previous.some((item) => item.runId === runId))
            throw new Error('BackupInvalidManifest')
        if (previous.some((item) => item.pending)) throw new Error('BackupPendingCleanup')
        const records: StoredEntry[] = files.map((entry) => (entry.directory ? entry : {...entry, cleanup: 'pending'}))
        moveProgress(records)
        // 包括失败重试复用的缓存。全部数据刷盘后再一次性发布清单和待清理状态。
        for (const hash of unique.keys()) {
            const handle = await fs.open(path.join(objects, hash), 'r+')
            try {
                await handle.sync()
            } finally {
                await handle.close()
            }
        }
        await publish(index, [{rule, files: records, runId, startedAt, bucket: group, count}, ...previous])
        return
    }
    const next = [
        {rule, files, runId, startedAt, bucket: group, count},
        ...previous.filter((item) => item.bucket !== group && item.runId !== runId),
    ]
    await publish(index, next)
    // 仅回收被本次替换的版本曾经引用的对象，其他版本及中断缓存不参与目录扫描。
    const retained = new Set(next.flatMap((item) => item.files.map((entry) => entry.hash)))
    for (const version of previous) {
        if (next.includes(version)) continue
        for (const entry of version.files) {
            if (entry.directory || retained.has(entry.hash)) continue
            const file = path.join(objects, entry.hash)
            try {
                if (await verified(file, entry)) await fs.unlink(file)
            } catch (error) {
                console.warn('Backup cleanup failed', error)
            }
        }
    }
}

async function versions(rule: BackupRule): Promise<BackupVersion[]> {
    const {index} = await storage(rule)
    return (await readIndex(index, rule)).map(({runId, startedAt, bucket, count, pending, removed, changed}) => ({
        runId,
        startedAt,
        bucket,
        count,
        ...(rule.mode === 'move' ? {pending, removed, changed} : {}),
    }))
}

async function moveVersion(rule: BackupRule, runId: string) {
    checkId(runId)
    if (rule.mode !== 'move') throw new Error('BackupInvalidManifest')
    const {objects, index} = await storage(rule)
    const history = await readIndex(index, rule)
    const version = history.find((item) => item.runId === runId)
    if (!version) throw new Error('BackupVersionNotFound')
    return {objects, index, history, version}
}

async function pending(rule: BackupRule, runId: string): Promise<BackupEntry[]> {
    const {version} = await moveVersion(rule, runId)
    return version.files
        .filter((entry) => !entry.directory && entry.cleanup === 'pending')
        .map(({cleanup, ...entry}) => entry)
}

function sourceRecord(version: Manifest, entry: BackupEntry) {
    const saved = version.files.find((file) => file.path === entry.path)
    if (
        !saved ||
        saved.directory ||
        entry.directory ||
        saved.version !== entry.version ||
        saved.hash !== entry.hash ||
        saved.size !== entry.size ||
        saved.mtime !== entry.mtime
    )
        throw new Error('BackupInvalidManifest')
    return saved
}

/** 每次处理手机原件前重读持久化清单及对应副本，避免依赖上次校验结果。 */
async function verifySourceCopy(rule: BackupRule, runId: string, entry: BackupEntry) {
    const {version, objects} = await moveVersion(rule, runId)
    const saved = sourceRecord(version, entry)
    if (saved.cleanup !== 'pending' || !(await verified(path.join(objects, saved.hash), saved)))
        throw new Error('BackupVerificationFailed')
}

async function markCleaned(rule: BackupRule, runId: string, entry: BackupEntry, result: CleanupResult) {
    if (!['removed', 'missing', 'changed'].includes(result)) throw new Error('BackupInvalidManifest')
    const {version, index, history} = await moveVersion(rule, runId)
    const saved = sourceRecord(version, entry)
    if (saved.cleanup !== 'pending') return
    saved.cleanup = result
    Object.assign(version, moveProgress(version.files))
    await publish(index, history)
}

/** 意外退出后只接收本轮目录下与文件名摘要相符的完整对象。保留未识别的残留供核对。 */
async function recover(rule: BackupRule, runId: string) {
    checkId(runId)
    const {root, objects, index} = await storage(rule)
    const committed = (await readIndex(index, rule)).some((version) => version.runId === runId)
    const stage = path.join(root, runId)
    if (committed || !(await inspect(stage))) return committed
    await directory(stage)
    for (const hash of await fs.readdir(stage)) {
        if (!digest.test(hash)) continue
        const file = path.join(stage, hash)
        const stat = await regular(file)
        if (!stat || !(await verified(file, {hash, size: stat.size}))) continue
        const target = path.join(objects, hash)
        await regular(target)
        await fs.rename(file, target)
    }
    await fs.rmdir(stage).catch((error) => {
        if (error.code !== 'ENOTEMPTY' && error.code !== 'ENOENT') throw error
    })
    return false
}

async function restore(rule: BackupRule, runId: string, destination: string) {
    checkId(runId)
    const {index, objects} = await storage(rule)
    const version = (await readIndex(index, rule)).find((item) => item.runId === runId)
    if (!version) throw new Error('BackupVersionNotFound')
    const bytes = version.files.reduce((sum, entry) => sum + (entry.directory ? 0 : entry.size), 0)
    if (bytes > (await space(destination))) throw new Error('BackupNotEnoughSpace')
    // 先检查全部对象，再创建恢复目录，避免已知损坏的版本留下半份恢复结果。
    for (const entry of validate(version.files).values()) {
        if (!(await verified(path.join(objects, entry.hash), entry))) throw new Error('BackupVerificationFailed')
    }
    const output = await fs.mkdtemp(path.join(destination, `LinkAndroid-${runId}-`))
    for (const entry of version.files) {
        const file = path.join(output, entry.path)
        await directory(entry.directory ? file : path.dirname(file), true)
        if (entry.directory) continue
        const source = path.join(objects, entry.hash)
        await regular(source)
        await fs.copyFile(source, file, constants.COPYFILE_EXCL)
        if (!(await verified(file, entry))) throw new Error('BackupVerificationFailed')
        await fs.utimes(file, new Date(), new Date(entry.mtime))
    }
    return output
}

export const backup = {space, prepare, finish, versions, restore, recover, pending, verifySourceCopy, markCleaned}
