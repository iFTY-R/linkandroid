export type VideoEncoder = {
    codec: string
    name: string
}

/** 单独按 ADB 序列号持久化，避免多台手机同时保存时互相覆盖。 */
export const encoderKey = (deviceId: string) => 'Device.preferredEncoder.' + deviceId

/** 从 scrcpy 输出的命令片段同时获取编码格式与名称，忽略音频、日志和重复项。 */
function parseEncoders(output: string) {
    const encoders = new Map<string, VideoEncoder>()
    for (const line of output.split(/\r?\n/)) {
        const codec = line.match(/(?:^|\s)--video-codec=(h264|h265|av1|vp8|vp9)(?=\s|$)/)?.[1]
        const name = line.match(/(?:^|\s)--video-encoder=['"]?([A-Za-z0-9_.:+/-]+)['"]?(?=\s|$)/)?.[1]
        if (codec && name) encoders.set(codec + ':' + name, {codec, name})
    }
    return encoders
}

/** 将等待时间限制在一次枚举内。切换设备或离开设置时停止旧查询。 */
export async function listVideoEncoders(deviceId: string, signal?: AbortSignal) {
    const controller = await window.$mapi.scrcpy.spawnShell(['--serial', deviceId, '--list-encoders'])
    let timer: ReturnType<typeof setTimeout> | undefined
    let cancel: () => void
    const interrupted = new Promise<never>((_, reject) => {
        cancel = () => {
            reject(new Error('EncoderListInterrupted'))
            controller.stop()
        }
        if (signal?.aborted) {
            cancel()
            return
        }
        signal?.addEventListener('abort', cancel)
        timer = setTimeout(cancel, 8000)
    })
    try {
        const output: string = await Promise.race([controller.result(), interrupted])
        return parseEncoders(output)
    } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel!)
    }
}

/** 旧设备、系统升级和无线地址复用可能让原首选失效，启动前用本次设备结果校验。 */
export async function appendPreferredEncoder(
    deviceId: string,
    args: string[],
    config: Record<string, unknown>,
): Promise<void> {
    if (args.some((arg) => /^(?:--video-encoder|--encoder|--video-codec|--codec|--no-video|--otg)(?:=|$)/.test(arg)))
        return
    try {
        const selected = config[encoderKey(deviceId)]
        if (!selected || typeof selected !== 'string') return
        const encoder = (await listVideoEncoders(deviceId)).get(selected)
        if (encoder) args.push('--video-codec=' + encoder.codec, '--video-encoder=' + encoder.name)
    } catch {
        // 无法列出编码器时由 scrcpy 自动选择，避免额外探测阻断正常的投屏。
    }
}
