import {t} from '../lang'

// 忽略启动参数、正常枚举和音频编码日志，以最后一条明确的视频错误为准。
function videoStage(message: string) {
    for (const line of message.split(/\r?\n/).reverse()) {
        if (/\baudio\b/i.test(line)) continue
        if (!/error|fail|exception|could not|cannot|unable|not found|unknown|invalid|unsupported|err=-38/i.test(line))
            continue
        if (/decoder|decoding|decode video|hwdec|renderer|create texture/i.test(line)) return 'playback'
        if (/encoder|encoding|encode video|MediaCodec|err=-38/i.test(line)) return 'encoder'
    }
}

/** 手机离线优先提示重连。虚拟屏独立设置尺寸，只有主屏会读取首选编码器。 */
export function mirrorFailureHint(message: string, mainScreen: boolean): string {
    if (
        /device (?:offline|disconnected|not found)|could not find any adb device|no devices\/emulators found/i.test(
            message,
        )
    )
        return t('videoHelp.connection')
    const stage = videoStage(message)
    if (stage === 'encoder') return t(mainScreen ? 'videoHelp.encoder' : 'videoHelp.virtual')
    if (stage === 'playback') return t('videoHelp.playback')
    return ''
}

/** 按当前阶段提供恢复步骤，避免拉取、转码及导出错误被当成手机编码器故障。 */
export function recordingFailureHint(
    stage: 'start' | 'record' | 'pull' | 'convert' | 'export',
    error: unknown,
): string {
    if (stage === 'start' || stage === 'record') {
        const message = error instanceof Error ? error.message : String(error)
        if (videoStage(message) === 'encoder') return t('videoHelp.recordEncoder')
    }
    return t('videoHelp.' + stage)
}
