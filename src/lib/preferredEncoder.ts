export type VideoEncoder = {
    codec: string
    name: string
}

/** 单独按 ADB 序列号持久化，避免多台手机同时保存时互相覆盖。 */
export const encoderKey = (deviceId: string) => 'Device.preferredEncoder.' + deviceId

/** 复用一次设备端查询，音频只需知道支持的格式，视频设置还要按完整名称匹配。 */
function parseEncoders(output: string) {
    const video = new Map<string, VideoEncoder>()
    const audio = new Set<string>()
    for (const line of output.split(/\r?\n/)) {
        const audioCodec = line.match(/(?:^|\s)--audio-codec=(\w+)(?=\s|$)/)?.[1]
        if (audioCodec) audio.add(audioCodec)
        const codec = line.match(/(?:^|\s)--video-codec=(h264|h265|av1|vp8|vp9)(?=\s|$)/)?.[1]
        const name = line.match(/(?:^|\s)--video-encoder=['"]?([A-Za-z0-9_.:+/-]+)['"]?(?=\s|$)/)?.[1]
        if (codec && name) video.set(codec + ':' + name, {codec, name})
    }
    return {video, audio}
}

/** 将等待时间限制在一次枚举内。切换设备或离开设置时停止旧查询。 */
async function listEncoders(deviceId: string, signal?: AbortSignal) {
    const controller = await window.$mapi.scrcpy.spawnShell(['--serial', deviceId, '--list-encoders'], {
        outputEncoding: 'utf8',
    })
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

export async function listVideoEncoders(deviceId: string, signal?: AbortSignal) {
    return (await listEncoders(deviceId, signal)).video
}

/** 本机模拟器可能缺少默认 Opus 编码器。主屏和应用投屏都需要检查音频，视频偏好仅用于主屏。 */
export async function appendMirrorEncoders(
    deviceId: string,
    args: string[],
    preferredVideo: unknown,
): Promise<void> {
    const local = /^(?:(?:127\.0\.0\.1|localhost):\d+|emulator-\d+)$/i.test(deviceId)
    const checkAudio = local && !args.some((arg) =>
        /^--(?:no-audio|audio-codec|audio-encoder|audio-codec-options|otg)(?:=|$)/.test(arg),
    )
    const checkVideo = typeof preferredVideo === 'string' && preferredVideo && !args.some((arg) =>
        /^(?:--video-encoder|--encoder|--video-codec|--codec|--no-video|--otg)(?:=|$)/.test(arg),
    )
    if (!checkVideo && !checkAudio) return
    try {
        const {video, audio} = await listEncoders(deviceId)
        const encoder = checkVideo && video.get(preferredVideo)
        if (encoder) args.push('--video-codec=' + encoder.codec, '--video-encoder=' + encoder.name)
        if (checkAudio && !audio.has('opus') && audio.has('aac')) args.push('--audio-codec=aac')
    } catch {
        // 无法列出编码器时由 scrcpy 自动选择，避免额外探测阻断正常的投屏。
    }
}
