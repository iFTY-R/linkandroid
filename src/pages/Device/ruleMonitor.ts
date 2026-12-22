import type {ShellController} from '../../types/Device'
import type {AdAudioEvent, AutomationEvent, CustomMirrorRule, RuleAction} from '../../types/MirrorAutomation'

// 固定入口从本进程环境中读取数据。包名、匹配值、日志等用户输入不拼接进命令行。
export const customRuleCode = [
    'import json, os, la',
    'from la.mirror_rules import run_rule',
    'rule = json.loads(os.environ.pop("LINKANDROID_MIRROR_RULE"))',
    'run_rule(la.device(), rule)',
].join('\n')

const audioMessages: Record<AdAudioEvent, string> = {
    muted: '当前投屏已静音',
    restored: '已恢复投屏声音',
    already: '投屏原已静音，保留原状态',
    manual: '已手动取消静音，本次命中暂停接管',
    timeout: '已达到保护时限，结束本次静音',
    missing: '找不到当前投屏的音频会话，请确认声音由电脑播放',
    failed: '投屏音频控制异常，请检查 Windows 音量合成器',
}

function openAudio(mirror: ShellController | undefined, notify: (event: AdAudioEvent) => void) {
    const disabled = mirror?.audioArgs?.some((arg) =>
        ['--no-audio', '--no-audio-playback', '--no-playback', '-N'].includes(arg) ||
        (arg.startsWith('--audio-source=') && !['--audio-source=output', '--audio-source=playback'].includes(arg)))
    if (!mirror?.startAdAudio || disabled) {
        throw new Error('请在设备设置中开启「投屏时转发声音」，选择「系统声音」或「应用播放声音」后重新投屏')
    }
    return mirror.startAdAudio(notify)
}

/** 内置模板和通用规则共用分行、心跳与声音恢复。普通脚本输出不会进入此通道。 */
export function createRuleChannel(
    type: 'hongguo' | 'ruleProgress',
    mirror: ShellController | undefined,
    needsAudio: boolean,
    send: (event: AutomationEvent) => void,
    abort: (message: string) => void,
    sample: (line: string) => void,
) {
    let muted = false
    let ended = false
    let partial = ''
    let previous = ''
    let timer: ReturnType<typeof setTimeout>
    let closing: Promise<boolean> | undefined
    function report(message: string) {
        if (message === previous) return
        previous = message
        send({type, message, muted})
    }

    const audio = needsAudio ? openAudio(mirror, event => {
        muted = event === 'muted' || event === 'already'
        const message = type === 'hongguo' && event === 'muted' ? '广告已确认，当前投屏已静音' : audioMessages[event]
        report(message)
        if (event === 'failed' || event === 'missing') abort(message)
    }) : undefined

    function renew(paused = false) {
        clearTimeout(timer)
        if (paused) timer = setTimeout(() => abort('分步调试暂停超过 2 分钟，请重新试跑'), 120000)
        else timer = setTimeout(() => abort('读取应用界面超时，请检查设备连接后重试'), 20000)
    }
    renew()

    function stdout(chunk: string) {
        const lines = (partial + chunk).split(/\r?\n/)
        partial = lines.pop()!.slice(-64)
        for (const line of lines) {
            if (closing || ended) break
            sample(line)
        }
    }

    function close() {
        clearTimeout(timer)
        closing ??= audio ? audio.close().catch(() => false) : Promise.resolve(true)
        return closing
    }

    function complete(message?: string) {
        ended = true
        if (message) report(message)
        void close()
    }

    return {stdout, close, completed: () => ended, complete, report, renew, audio}
}

const directions = {up: '上滑', down: '下滑', left: '左滑', right: '右滑'}

export function stepLabel(action: RuleAction) {
    switch (action.type) {
        case 'log': return action.message
        case 'click': return '已点击匹配控件'
        case 'swipe': return '已' + directions[action.direction]
        case 'wait': return '已等待 ' + action.ms + ' 毫秒'
        case 'mute': return '已请求投屏静音'
    }
}

export const ruleErrors = {
    'MR:error:config': '规则参数无效，请检查后重新保存',
    'MR:error:read': '读取应用界面失败，请检查设备连接',
    'MR:error:target': '页面已切换或无法定位唯一的有效控件，已停止规则',
    'MR:error:action': '执行设备动作失败，请检查设备连接及控制权限',
}

/** Python 只传固定状态与步骤序号，日志内容取自本次实际运行的配置。 */
export function createCustomMonitor(
    rule: CustomMirrorRule, mirror: ShellController | undefined,
    send: (event: AutomationEvent) => void, abort: (message: string) => void,
) {
    const needsAudio = rule.actions.some(action => action.type === 'mute')
    const channel = createRuleChannel('ruleProgress', mirror, needsAudio, send, abort, sample)
    channel.report('正在确认目标应用')
    function sample(line: string) {
        if (Object.hasOwn(ruleErrors, line)) return abort(ruleErrors[line as keyof typeof ruleErrors])
        const step = /^MR:step:([0-7])$/.exec(line)
        if (step) {
            const index = Number(step[1])
            const action = rule.actions[index]
            if (!action) return abort('运行步骤与当前规则不一致')
            channel.report('动作 ' + (index + 1) + ' · ' + stepLabel(action))
        } else {
            switch (line) {
                case 'MR:waiting': channel.report('等待打开 ' + rule.package); break
                case 'MR:watching': channel.report('正在监听目标应用'); break
                case 'MR:matched': channel.report('条件已满足，正在执行动作'); break
                case 'MR:muted': channel.audio?.update(true); break
                case 'MR:clear':
                    channel.audio?.update(false)
                    channel.report('条件已解除，等待下次触发')
                    break
                case 'MR:done': return channel.complete('本次规则执行完成')
                case 'MR:left': return channel.complete('已离开目标应用，规则结束')
                default: return
            }
        }
        channel.renew()
    }
    return channel
}
