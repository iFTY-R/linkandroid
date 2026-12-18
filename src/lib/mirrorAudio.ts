import {shallowRef} from 'vue'
import {t} from '../lang'
import type {DeviceRecord, ShellController} from '../types/Device'

export const audioSources = ['output', 'playback', 'mic'] as const

/** 显式音源和复制参数优先。设置预览和启动过程使用相同的参数。 */
export function audioOptions(enabled: boolean, source: string, customArgs: string[]) {
    if (!enabled) return customArgs.includes('--no-audio') ? [] : ['--no-audio']
    if (customArgs.some((arg) => /^--(?:audio-source|no-audio|audio-dup)(?:=|$)/.test(arg))) return []
    return audioSources.some((value) => value === source) ? ['--audio-source=' + source] : []
}

// 归一化两种音源写法，只保留决定播放路径的参数。
export function sessionAudioArgs(args: string[]) {
    const options: string[] = []
    for (const [index, arg] of args.entries()) {
        if (arg === '--audio-source') options.push('--audio-source=' + (args[index + 1] || '?'))
        else if (/^(?:--audio-source=.*|--audio-dup|--no-audio|--no-audio-playback|--no-playback|-N)$/.test(arg))
            options.push(arg)
    }
    return options
}

export function audioRoute(args: string[]) {
    if (args.includes('--no-audio')) return t('device.audio.off')
    const mute = args.find((arg) => ['--no-audio-playback', '--no-playback', '-N'].includes(arg))
    if (mute) return t('device.audio.muted', {flag: mute})

    let source = ''
    const duplicate = args.includes('--audio-dup')
    for (const [index, arg] of args.entries()) {
        if (arg === '--audio-source') source = args[index + 1] || '?'
        if (arg.startsWith('--audio-source=')) source = arg.slice('--audio-source='.length) || '?'
    }
    if (duplicate && source && source !== 'playback') return t('device.audio.conflict')
    if (duplicate) return t('device.audio.duplicate')
    if (source === 'playback') return t('device.audio.playback')
    if (!source || source === 'output') return t('device.audio.output')
    if (source === 'mic' || source.startsWith('mic-')) return t('device.audio.mic')
    return t('device.audio.custom', {source})
}

// 以控制器固定弹窗来源。设备断开或重新投屏后，旧弹窗失效。
export const audioSession = shallowRef<{device: DeviceRecord; controller: ShellController}>()
