import fs from 'node:fs'
import {posix} from 'node:path'
import {randomUUID} from 'node:crypto'
import type DeviceClient from '@devicefarmer/adbkit/dist/src/adb/DeviceClient'
import type PushTransfer from '@devicefarmer/adbkit/dist/src/adb/sync/pushtransfer'
import type Stats from '@devicefarmer/adbkit/dist/src/adb/sync/stats'
import type Sync from '@devicefarmer/adbkit/dist/src/adb/sync'
import {cancellable, openTransfer, reportProgress, type TransferOptions, type TransferResult} from './download'
import {deviceFileError} from './fileError'

type UploadDevice = Pick<DeviceClient, 'push' | 'syncService'>
type Shell = (command: string) => Promise<string>

/** 设备端路径按单个字面参数传递，保留空格与单引号。 */
export const quoteDevicePath = (value: string) => `'${value.replace(/'/g, "'\\''")}'`
const versionCommand = (target: string) => `stat -c '%i:%s:%Y:%Z' ${target}`

/** 暂存文件和目标位于同一目录。旧文件保留至提交，不能预先扣除其占用空间。 */
async function checkUploadSpace(shell: Shell, folder: string, size: number) {
    const path = quoteDevicePath(folder)
    const output = await shell(`df -kP ${path} 2>/dev/null || df -k ${path} 2>/dev/null`)
    // 仅识别 KiB 表格的可用列。旧系统缺少 df 或输出格式不同时由实际写入判断。
    const row = output.match(/^\S+\s+\d+\s+\d+\s+(-?\d+)\s+\d+%\s+/m)
    if (row && Math.max(0, Number(row[1])) * 1024 < size) throw new Error('UploadNoSpace')
}

/** 同名目录和符号链接不能作为替换目标。设备端 stat 记录 inode、大小及修改时间。 */
async function targetVersion(shell: Shell, target: string) {
    const output = await shell(
        `if [ -L ${target} ]; then echo invalid; elif [ -f ${target} ]; then ${versionCommand(target)}; ` +
            `elif [ ! -e ${target} ]; then echo missing; else echo invalid; fi`,
    )
    const result = output.trim()
    if (result === 'missing') return null
    if (!/^\d+:\d+:-?\d+:-?\d+$/.test(result)) throw new Error(deviceFileError(result) ?? 'UploadInvalidTarget')
    return result
}

async function waitForPush(transfer: PushTransfer, size: number | undefined, options?: TransferOptions | null) {
    let bytes = 0
    const progress = (stats: {bytesTransferred: number}) => {
        bytes = stats.bytesTransferred
        reportProgress(options, bytes, size)
    }
    transfer.on('progress', progress)
    const done = new Promise<void>((resolve, reject) => {
        transfer.on('error', reject)
        transfer.once('end', resolve)
    })
    try {
        await cancellable(options?.signal, () => done)
        return bytes
    } catch (error) {
        transfer.cancel()
        throw error
    } finally {
        transfer.off('progress', progress)
    }
}

/** 使用单独的同步会话，取消时销毁本地读取流，并结束当前手机连接。 */
async function sendTemporary(sync: Sync, localPath: string, temporary: string, size: number, options: TransferOptions) {
    try {
        options.signal?.throwIfAborted()
        const source = fs.createReadStream(localPath)
        try {
            const transfer = sync.push(source, temporary)
            await waitForPush(transfer, size, options)
        } finally {
            source.destroy()
        }
        const stat = await cancellable<Stats>(options.signal, () =>
            size > 0xffffffff ? sync.sta2(temporary) : sync.stat(temporary),
        )
        if (!stat.isFile() || stat.size !== size) throw new Error('UploadSizeMismatch')
    } finally {
        sync.end()
    }
}

export async function uploadFile(
    device: UploadDevice,
    localPath: string,
    devicePath: string,
    shell: Shell,
    options?: TransferOptions | null,
): Promise<TransferResult> {
    const result = {localPath, devicePath}
    const signal = options?.signal
    const confirm = options?.confirmReplace
    // 兼容直接 push 的旧调用者和特殊设备路径。
    if (!options || (!signal && !confirm)) {
        const stat = await fs.promises.stat(localPath).catch(() => null)
        const transfer = await device.push(localPath, devicePath)
        const bytesTransferred = await waitForPush(transfer, stat?.size, options)
        return {...result, bytesTransferred}
    }
    signal?.throwIfAborted()
    if (
        !devicePath.startsWith('/') ||
        devicePath.endsWith('/') ||
        /[\0\r\n]/.test(devicePath) ||
        devicePath.split('/').some((part) => part === '.' || part === '..')
    ) {
        throw new Error('UploadInvalidTarget')
    }
    const source = await fs.promises.stat(localPath)
    if (!source.isFile()) throw new Error('UploadSourceChanged')
    const target = quoteDevicePath(devicePath)
    const version = () => cancellable(signal, () => targetVersion(shell, target))
    let approved = await version()
    if (approved && confirm && !(await cancellable(signal, () => confirm(devicePath))))
        return {...result, skipped: true}

    const folder = posix.dirname(devicePath)
    await cancellable(signal, () => checkUploadSpace(shell, folder, source.size))
    const temporary = posix.join(folder, `.linkandroid-${randomUUID()}.part`)
    const temp = quoteDevicePath(temporary)
    signal?.throwIfAborted()
    const sync = await openTransfer(device, signal)
    let committed = false
    let failure: unknown
    try {
        await sendTemporary(sync, localPath, temporary, source.size, options)
        let current = await version()
        while (current && current !== approved && confirm) {
            if (!(await cancellable(signal, () => confirm(devicePath)))) return {...result, skipped: true}
            approved = current
            current = await version()
        }
        const latest = await fs.promises.stat(localPath)
        if (latest.size !== source.size || latest.mtimeMs !== source.mtimeMs || latest.ino !== source.ino) {
            throw new Error('UploadSourceChanged')
        }
        // 最后一次检查之后只等待提交结果，避免已成功替换却向用户报告取消。
        signal?.throwIfAborted()
        const unchanged = current
            ? `[ -f ${target} ] && [ "$(${versionCommand(target)})" = '${current}' ]`
            : `[ ! -e ${target} ]`
        const reply = await shell(`[ ! -L ${target} ] && ${unchanged} && mv -f ${temp} ${target} && echo committed`)
        if (reply.trim() !== 'committed') throw new Error(deviceFileError(reply) ?? 'UploadCommitFailed')
        committed = true
        return {...result, bytesTransferred: source.size}
    } catch (error) {
        // 预检后其他进程仍可能写满存储，实际写入失败也要归类。
        const code = deviceFileError(error)
        failure = code ? new Error(code, {cause: error}) : error
        throw failure
    } finally {
        if (!committed) {
            const removed = await shell(`rm -f ${temp} && echo removed`).catch(() => '')
            if (removed.trim() !== 'removed') {
                // 清理错误和原始失败原因同时展示，便于定位并手动清理残留文件。
                const reason = failure instanceof Error ? failure.message : failure
                const cleanup = `TransferCleanupFailed: ${temporary}`
                throw new Error(reason ? `${reason}\n${cleanup}` : cleanup, {cause: failure})
            }
        }
    }
}
