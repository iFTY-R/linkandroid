import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {pipeline} from 'node:stream/promises'
import type DeviceClient from '@devicefarmer/adbkit/dist/src/adb/DeviceClient'
import type Stats from '@devicefarmer/adbkit/dist/src/adb/sync/stats'

export type TransferOptions = {
    signal?: AbortSignal
    progress?: ((stats: {bytesTransferred: number; percent: number | null; totalBytes?: number}) => void) | null
    confirmReplace?: (path: string) => Promise<boolean>
}

export type TransferResult = {
    devicePath: string
    localPath: string
    skipped?: boolean
    bytesTransferred?: number
}

export function reportProgress(
    options: TransferOptions | null | undefined,
    bytesTransferred: number,
    totalBytes?: number,
) {
    if (options?.signal?.aborted || !options?.progress) return
    const percent =
        totalBytes && totalBytes > 0 ? Math.min(100, Math.round((bytesTransferred / totalBytes) * 100)) : null
    options.progress({bytesTransferred, percent, totalBytes})
}

/** 元数据和询问覆盖可能迟迟没有结果。取消时立即退出，迟到的连接仍由创建方关闭。 */
export async function cancellable<T>(signal: AbortSignal | undefined, run: () => PromiseLike<T>) {
    signal?.throwIfAborted()
    if (!signal) return await run()
    const cancelled = Promise.withResolvers<never>()
    const abort = () => cancelled.reject(signal.reason)
    signal.addEventListener('abort', abort, {once: true})
    try {
        return await Promise.race([run(), cancelled.promise])
    } finally {
        signal.removeEventListener('abort', abort)
    }
}

/** 传输中断时需要能主动关闭底层 ADB 连接，单独销毁数据流可能不会触发 end。 */
export function openTransfer(device: Pick<DeviceClient, 'syncService'>, signal?: AbortSignal) {
    return cancellable(signal, async () => {
        const sync = await device.syncService()
        if (signal?.aborted) {
            sync.end()
            signal.throwIfAborted()
        }
        return sync
    })
}

/** 记录已确认的目标版本。等待手机数据期间目标变化时，需要重新确认。 */
async function targetVersion(target: string) {
    const stat = await fs.promises.lstat(target, {bigint: true}).catch((error) => {
        if (error.code !== 'ENOENT') throw error
        return null
    })
    if (!stat) return null
    if (!stat.isFile()) throw new Error(`FileAlreadyExists: ${target}`)
    return `${stat.dev}:${stat.ino}:${stat.size}:${stat.ctimeNs}:${stat.mtimeNs}`
}

/** 下载到同目录独占临时文件，确认写端关闭、长度匹配后再发布。 */
export async function downloadFile(
    device: Pick<DeviceClient, 'stat' | 'pull' | 'syncService'>,
    devicePath: string,
    localPath: string,
    options?: TransferOptions | null,
): Promise<TransferResult> {
    const result = {devicePath, localPath}
    const confirm = options?.confirmReplace
    const signal = options?.signal
    signal?.throwIfAborted()
    let approved = await targetVersion(localPath)
    if (approved && confirm && !(await cancellable(signal, () => confirm(localPath)))) return {...result, skipped: true}

    // 部分设备允许读取但无法 stat。未知长度仍需等待整个写入流程完成。
    const stat = await cancellable<Stats | null>(signal, () => device.stat(devicePath).catch(() => null))
    let size = stat?.size
    const temporary = path.join(path.dirname(localPath), `.linkandroid-${randomUUID()}.part`)
    const handle = await fs.promises.open(temporary, 'wx')
    let committed = false
    try {
        const sync = signal ? await openTransfer(device, signal) : null
        let bytesTransferred: number
        try {
            signal?.throwIfAborted()
            const transfer = sync ? sync.pull(devicePath) : await device.pull(devicePath)
            transfer.on('progress', (stats: {bytesTransferred: number}) => {
                reportProgress(options, stats.bytesTransferred, size)
            })
            const writer = handle.createWriteStream()
            try {
                await pipeline(transfer, writer, {signal})
            } catch (error) {
                transfer.cancel?.()
                throw error
            }
            bytesTransferred = writer.bytesWritten
        } finally {
            sync?.end()
        }
        await handle.close()
        signal?.throwIfAborted()
        // 旧版 STAT 只传递 32 位长度。大文件在提交前再向支持 STA2 的设备取完整长度。
        if (bytesTransferred > 0xffffffff && size != null) {
            const sync = await openTransfer(device, signal)
            try {
                size = (await cancellable<Stats>(signal, () => sync.sta2(devicePath))).size
            } finally {
                sync.end()
            }
        }
        if (size != null && size >= 0 && bytesTransferred !== size) {
            throw new Error(`DownloadSizeMismatch: ${bytesTransferred}/${size}`)
        }

        // 同名目标可能在选择目录、询问覆盖或下载期间由另一批任务创建。
        let current = await targetVersion(localPath)
        while (current && current !== approved && confirm) {
            if (!(await cancellable(signal, () => confirm(localPath)))) return {...result, skipped: true}
            approved = current
            current = await targetVersion(localPath)
        }
        signal?.throwIfAborted()
        await fs.promises.rename(temporary, localPath)
        committed = true
        return {...result, bytesTransferred}
    } finally {
        if (!committed) {
            try {
                await handle.close()
            } finally {
                await fs.promises.rm(temporary, {force: true}).catch((cause) => {
                    throw new Error(`TransferCleanupFailed: ${temporary}`, {cause})
                })
            }
        }
    }
}
