type ScrcpyCapabilities = {
    shortcuts: ReturnType<typeof parseClientShortcuts>
    linkAndroid: boolean
    panel: boolean
    audioSource: boolean
    hardwareDecode: boolean
    screenOffTimeout: boolean
}
let probe: Promise<ScrcpyCapabilities | null> | undefined

/** 限制帮助命令的等待时间，探测异常时仍允许按客户端默认参数投屏。 */
async function inspectClient(): Promise<ScrcpyCapabilities> {
    // scrcpy 的帮助文本使用 UTF-8，避免在 Windows 渲染进程的管道回调里动态加载 CP936 编码表。
    const controller = await window.$mapi.scrcpy.spawnShell(['--help'], {outputEncoding: 'utf8'})
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
                reject(new Error('ScrcpyHelpTimeout'))
                controller.stop()
            }, 5000)
        })
        const help: string = await Promise.race([controller.result(), timeout])
        if (!help.trim()) throw new Error('Empty scrcpy help')
        return {
            shortcuts: parseClientShortcuts(help),
            linkAndroid: help.includes('--linkandroid-server'),
            panel: help.includes('--linkandroid-server') && help.includes('--linkandroid-panel-show'),
            audioSource: help.includes('--audio-source'),
            hardwareDecode: /(?:^|\s)--hwdec(?:=|\s|$)/.test(help),
            screenOffTimeout: /(?:^|\s)--screen-off-timeout(?:=|\s|$)/.test(help),
        }
    } finally {
        clearTimeout(timer)
    }
}

/** 多台设备、设置页和预览共用同一次客户端探测。探测失败后允许重试。 */
export function scrcpyCapabilities() {
    if (!probe) {
        probe = inspectClient().catch(() => {
            probe = undefined
            return null
        })
    }
    return probe
}

/** 从本机客户端的独立快捷键段落取键与动作，保留扩展版本的额外条目和多行描述。 */
export function parseClientShortcuts(help: string) {
    const lines = help.replace(/\r/g, '')
    const section = lines.match(/^Shortcuts:[ \t]*\n([\s\S]*?)(?=^\S|(?![\s\S]))/im)?.[1] ?? ''
    const entries: Array<{keys: string[]; description: string}> = []
    for (const block of section.split(/\n[ \t]*\n/)) {
        const keys: string[] = []
        const description: string[] = []
        for (const line of block.split('\n')) {
            if (/^    \S/.test(line)) keys.push(line.trim())
            else if (/^        \S/.test(line)) description.push(line.trim())
        }
        if (keys.length && description.length) entries.push({keys, description: description.join(' ')})
    }
    const modifier = lines.match(/^\s*--shortcut-mod[^\n]*\n(?:[ \t]+[^\n]*\n)*?[ \t]*Default is "([^"]+)"/im)?.[1]
    const version = lines.match(/^scrcpy\s+(\S+)/im)?.[1]
    return {entries, modifier, version}
}

export {shortcutModifier} from '../../electron/lib/shortcutKeys'

export const hardwareDecodeKey = 'Device.hardwareDecode'

/** 只让无线主屏接管手机的休眠计时，避免应用虚拟屏退出时提前还原主屏的设置。 */
export function appendWifiStayAwake(
    args: string[],
    wirelessMain: boolean,
    enabled: unknown,
    capabilities: ScrcpyCapabilities | null,
) {
    if (!wirelessMain || enabled !== true || !capabilities?.screenOffTimeout) return
    // 息屏、只读和关闭清理等模式下，尊重自定义行为并避免写入无法自动还原的计时。
    const conflicts = /^--(?:screen-off-timeout|stay-awake|turn-screen-off|no-cleanup|no-control|no-video|new-display|otg)(?:=|$)/
    const incompatible = args.some((arg, index) => {
        if (conflicts.test(arg)) return true
        // 短选项可组合，例如 -fn 表示全屏只读。
        if (/^-[defhNtvx]*[nSw]/.test(arg)) return true
        const [key, value = args[index + 1]] = arg.split('=', 2)
        if (key === '--video-source') return value !== 'display'
        if (key === '--display-id') return value !== '0'
        return false
    })
    // scrcpy 以有符号 32 位毫秒保存超时时间，退出时由手机端清理进程恢复原值。
    if (!incompatible) args.push('--screen-off-timeout=2147483')
}

/** 显式解码参数优先。禁用视频播放或使用 V4L2 时不追加硬解参数。 */
export function canSetDecoder(args: string[]) {
    return !args.some((arg) =>
        /^(?:-N|--hwdec|--no-video|--no-video-playback|--no-playback|--no-window|--no-display|--otg|--v4l2-sink)(?:=|$)/.test(
            arg,
        ),
    )
}
