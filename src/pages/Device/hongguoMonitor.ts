import type {ShellController} from '../../types/Device'
import {createRuleChannel} from './ruleMonitor'
import type {AutomationEvent} from '../../types/MirrorAutomation'

// 仅内置监听入口可以驱动音频。用户脚本和 AI 草稿的标准输出始终只写日志。
export function hongguoCode(autoResume = false, waitForApp = false) {
    const options = [autoResume === true ? ', auto_resume=True' : '', waitForApp ? ', wait_for_app=True' : '']
    return [
        'import la',
        'from la.observation import watch_hongguo',
        'watch_hongguo(la.device()' + options.join('') + ')',
    ].join('\n')
}

const resumeMessages = {
    'HG:resume:checking': '已看到上滑续看提示，正在复核',
    'HG:resume:swiped': '已上滑一次，正在确认是否回到剧集',
    'HG:resume:returned': '已确认返回剧集',
    'HG:resume:pending': '尚未确认返回剧集，请手动检查，本段不再上滑',
}

const evidence = {
    countdown: '广告倒计时',
    playing: '广告播放提示',
    activity: '视频广告页',
    footer: '画面识别到广告操作区',
    controls: '广告标记与上滑续看控件',
    unavailable: '画面识别不可用，请检查 Windows 简体中文 OCR',
    episode: '剧集控件',
    unknown: '缺少明确播放线索',
    empty: '画面没有可读文字',
}

/** 仅处理当前投屏的固定状态码。未知画面既不触发静音，也不为已有静音续期。 */
export function createHongguoMonitor(
    mirror: ShellController | undefined,
    send: (event: AutomationEvent) => void,
    abort: (message: string) => void,
) {
    let inAd = false
    let lastSample = ''
    let received = false
    const channel = createRuleChannel('hongguo', mirror, true, send, abort, sample)
    const {renew, report} = channel
    report('正在确认红果短剧前台状态')

    function sample(line: string) {
        if (line === 'HG:wait:foreground') {
            renew()
            return report('等待在手机上打开红果短剧')
        }
        if (line === 'HG:left:package') {
            if (!received) abort('请先在投屏设备上打开红果短剧，再开启广告静音')
            else channel.complete('已离开红果短剧，结束监听')
            return
        }
        if (line === 'HG:error:read') return abort('读取红果界面失败，请检查设备连接后重试')
        if (Object.hasOwn(resumeMessages, line)) {
            report(resumeMessages[line as keyof typeof resumeMessages])
            return
        }
        const match = /^HG:(ad|wait|clear):(countdown|playing|activity|footer|controls|unavailable|episode|unknown|empty)$/.exec(line)
        if (!match) return
        received = true
        renew()
        const state = match[1]
        const changed = state !== lastSample
        lastSample = state
        const reason = match[2] as keyof typeof evidence
        if (state === 'ad' && ['countdown', 'playing', 'activity', 'footer', 'controls'].includes(reason)) {
            // 持续发送心跳，界面日志只记录状态变化。
            if (!inAd) report('确认广告 · ' + evidence[reason])
            inAd = true
            channel.audio?.update(true)
        } else if (state === 'clear' && reason === 'episode') {
            if (changed) report('连续识别到剧集控件')
            if (inAd) channel.audio?.update(false)
            inAd = false
        } else if (state === 'wait') {
            const uncertain = ['empty', 'unknown', 'unavailable'].includes(reason)
            report((uncertain ? '' : '等待复核 · ') + evidence[reason])
        }
    }

    return channel
}
