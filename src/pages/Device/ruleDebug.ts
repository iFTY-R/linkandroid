import type {ShellController} from '../../types/Device'
import type {AutomationEvent, RuleDebugControl, RuleDebugUpdate, RuleDebugRequest} from '../../types/MirrorAutomation'
import {createRuleChannel, ruleErrors, stepLabel} from './ruleMonitor'

export const debugRuleCode = [
    'import json, os, la',
    'from la.mirror_rules import debug_rule',
    'request = json.loads(os.environ.pop("LINKANDROID_RULE_DEBUG"))',
    'debug_rule(la.device(), request["draft"], request["mode"], request.get("index"))',
].join('\n')

const outcomes = {yes: '满足', no: '未满足', unknown: '无法判断'}
const evidence = /^MR:(condition|sample):(\d+):(yes|no|unknown)(?::(\d+))?$/
const actionSignal = /^MR:(ready|step):([0-7])$/

/** Python 在每个动作前等待对应序号的许可。暂停和单步只改变下一次许可，避免重放已执行的动作。 */
export function createRuleDebugger(
    request: RuleDebugRequest, mirror: ShellController | undefined,
    send: (event: AutomationEvent) => void, abort: (message: string) => void,
) {
    const {draft, mode, requestId} = request
    const checkOnly = mode === 'condition' || mode === 'check'
    const actions = mode === 'action' ? [draft.actions[request.index]] : draft.actions
    const needsAudio = !checkOnly && actions.some(action => action.type === 'mute')
    let pause = mode === 'step'
    let waiting = false
    let executing = false
    let next = mode === 'action' ? request.index : 0
    let writer: ShellController['send'] | undefined
    let missed = false
    let confirmed = 0
    let lastResult = ''
    const channel = createRuleChannel('ruleProgress', mirror, needsAudio, send, abort, sample)

    function progress(update: RuleDebugUpdate) {
        send({type: 'debugProgress', requestId, ...update})
    }

    function release() {
        if (!waiting || !writer) return
        waiting = false
        executing = true
        channel.renew()
        progress({stage: 'executing', index: next, message: '正在执行动作 ' + (next + 1)})
        try {
            writer('go:' + next + '\n')
        } catch {
            abort('无法继续执行，请检查调试进程')
        }
    }

    function control(command: RuleDebugControl) {
        if (command.requestId !== requestId || channel.completed() || checkOnly || mode === 'action') return
        if (command.operation === 'pause') {
            if (pause) return
            pause = true
            progress({stage: 'pausing', message: '将在下一动作前暂停'})
            return
        }
        if (!waiting || command.index !== next || !['next', 'continue'].includes(command.operation)) return
        pause = command.operation === 'next'
        release()
    }

    function sample(line: string) {
        if (Object.hasOwn(ruleErrors, line)) return abort(ruleErrors[line as keyof typeof ruleErrors])
        if (line === 'MR:left') return abort('目标应用未在前台或已经离开，请打开目标应用后重试')
        if (line === 'MR:miss') {
            missed = true
            return channel.complete()
        }
        if (line === 'MR:done') {
            const expected = mode === 'action' ? request.index + 1 : draft.actions.length
            if (checkOnly ? confirmed !== 1 : next !== expected || executing) return abort('调试步骤未完成')
            return channel.complete()
        }
        const match = evidence.exec(line)
        const signal = actionSignal.exec(line)
        if (match) {
            const index = Number(match[2])
            const result = match[3] as keyof typeof outcomes
            if (match[1] === 'condition') {
                const condition = draft.conditions[index]
                if (!condition || match[4] === undefined) return abort('检查结果与草稿条件不一致')
                const count = result === 'unknown' ? '控件树为空' :
                    (condition.operator === 'absent' ? '排除值出现 ' : '匹配 ') + match[4] + ' 处'
                progress({stage: 'condition', index, result, message: '条件 ' + (index + 1) + ' · ' + outcomes[result] + ' · ' + count})
            } else {
                confirmed = result === 'yes' ? index : 0
                lastResult = result
                const label = checkOnly ? '本次检查' : '连续确认 ' + index + '/' + draft.confirmations
                progress({stage: 'sample', index, result, message: label + ' · ' + outcomes[result]})
            }
        } else if (signal) {
            const index = Number(signal[2])
            if (index !== next || !draft.actions[index] || checkOnly || waiting ||
                (mode !== 'action' && confirmed !== draft.confirmations)) return abort('调试顺序与当前草稿不一致')
            if (signal[1] === 'ready') {
                if (executing) return abort('动作尚未完成')
                waiting = true
                if (pause) {
                    channel.renew(true)
                    return progress({stage: 'paused', index, message: '已暂停 · 下一步为动作 ' + (index + 1)})
                }
                return release()
            }
            if (!executing) return abort('调试步骤缺少执行确认')
            executing = false
            next++
            progress({stage: 'completed', index, message: '动作 ' + (index + 1) + ' · ' + stepLabel(draft.actions[index])})
        } else if (line === 'MR:muted') {
            channel.audio?.update(true)
        } else if (line !== 'MR:watching') return
        channel.renew()
    }

    return {
        ...channel,
        control,
        // 某些运行环境会在控制器返回前送达第一批输出。
        attach(sendLine: ShellController['send']) {
            writer = sendLine
            if (!pause) release()
        },
        finish(failure: string, stopped: boolean) {
            const index = executing || waiting ? next : undefined
            if (failure) {
                const prefix = index === undefined ? '' : '动作 ' + (index + 1) + ' · '
                progress({stage: 'failed', index, message: prefix + failure})
            } else if (stopped) {
                progress({stage: 'stopped', index, message: '已停止调试'})
            } else if (missed) {
                // 暂停期间条件可能失效，复核未通过时同时清除首行的执行中状态。
                progress({stage: 'miss', index, message: lastResult === 'unknown' ? '界面证据不足，本轮结束' : '条件未满足，本轮结束'})
            } else {
                progress({stage: 'done', message: checkOnly ? '条件检查通过' : '本轮试跑完成'})
            }
        },
    }
}
