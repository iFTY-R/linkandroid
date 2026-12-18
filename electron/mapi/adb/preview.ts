import type DeviceClient from '@devicefarmer/adbkit/dist/src/adb/DeviceClient'
import type Sync from '@devicefarmer/adbkit/dist/src/adb/sync'

const maxPreviewBytes = 32 * 1024 * 1024

/** 每次预览独占一个同步连接，取消时一并结束元数据查询或正在读取的文件流。 */
export async function previewFile(device: Pick<DeviceClient, 'syncService'>, path: string, signal: AbortSignal) {
    signal.throwIfAborted()
    let connection: Sync | undefined
    let transfer: ReturnType<Sync['pull']> | undefined
    const read = async () => {
        const sync = await device.syncService()
        // 建连晚于取消时，外层 finally 已执行，需在这里关闭迟到的连接。
        if (signal.aborted) {
            sync.end()
            signal.throwIfAborted()
        }
        connection = sync
        const stat = await sync.stat(path)
        signal.throwIfAborted()
        if (!stat.isFile()) throw new Error('FilePreviewNotRegular')
        if (stat.size > maxPreviewBytes) throw new Error('FilePreviewTooLarge')

        // 按声明长度分配一次。旧版 STAT 只提供低 32 位，实际读取时仍要校验上限。
        const bytes = new Uint8Array(stat.size)
        let offset = 0
        const stream = sync.pull(path)
        transfer = stream
        for await (const chunk of stream) {
            signal.throwIfAborted()
            const next = offset + chunk.length
            if (next > maxPreviewBytes) throw new Error('FilePreviewTooLarge')
            if (next > bytes.length) throw new Error('FilePreviewSizeMismatch')
            bytes.set(chunk, offset)
            offset = next
        }
        if (offset !== bytes.length) throw new Error('FilePreviewSizeMismatch')
        return {bytes}
    }

    const cancelled = Promise.withResolvers<never>()
    const abort = () => cancelled.reject(signal.reason)
    signal.addEventListener('abort', abort, {once: true})
    try {
        return await Promise.race([read(), cancelled.promise])
    } finally {
        signal.removeEventListener('abort', abort)
        if (transfer && !transfer.readableEnded) {
            transfer.cancel()
            transfer.destroy()
        }
        connection?.end()
    }
}
