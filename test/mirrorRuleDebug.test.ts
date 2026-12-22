import assert from 'node:assert/strict'
import {test} from 'node:test'
import {debugProblem} from '../src/lib/mirrorRuleSchema'
import {createRuleDebugger} from '../src/pages/Device/ruleDebug'
import type {AutomationEvent, CustomMirrorRule, RuleDebugRequest, RuleDebugScope} from '../src/types/MirrorAutomation'

const draft: CustomMirrorRule = {
    version: 1, template: 'custom', name: '验证调试', id: '', autoStart: false, package: 'com.example.player',
    trigger: {type: 'match'}, confirmations: 2, mode: 'all',
    conditions: [{field: 'text', operator: 'equals', value: '播放'}],
    actions: [{type: 'log', message: '开始'}, {type: 'wait', ms: 1500}, {type: 'click', field: 'text', value: '播放'}],
}

function request(scope: RuleDebugScope): RuleDebugRequest {
    return {type: 'debugRule', requestId: 'current', draft, ...scope}
}

function harness(scope: RuleDebugScope) {
    const commands: string[] = []
    const errors: string[] = []
    const events: AutomationEvent[] = []
    const debug = createRuleDebugger(request(scope), undefined, event => events.push(event), error => errors.push(error))
    const attach = () => debug.attach(line => commands.push(line))
    const stages = () => events.filter(event => event.type === 'debugProgress').map(event => event.stage)
    return {debug, attach, stages, events, commands, errors}
}

const confirmed = 'MR:sample:1:yes\nMR:sample:2:yes\nMR:ready:0\n'

test('调试范围与草稿对应，越界、缺失索引、整轮携带索引均拒绝', () => {
    assert.equal(debugProblem(request({mode: 'action', index: 2})), '')
    assert.ok(debugProblem(request({mode: 'action', index: 3})))
    assert.ok(debugProblem(request({mode: 'condition', index: -1})))
    for (const scope of [{mode: 'action'}, {mode: 'run', index: 0}, {mode: 'other'}]) {
        assert.ok(debugProblem(request(scope as RuleDebugScope)))
    }
})

test('跨块读取证据，上一轮、错误步骤与重复的下一步均不能放行动作', async t => {
    const {debug, attach, stages, commands, errors} = harness({mode: 'step'})
    t.after(async () => { await debug.close() })
    attach()
    debug.stdout('MR:cond')
    debug.stdout('ition:0:yes:1\r\n' + confirmed)
    assert.deepEqual(stages(), ['condition', 'sample', 'sample', 'paused'])
    const next = {type: 'debugControl', operation: 'next', index: 0, requestId: 'current'} as const
    debug.control({...next, requestId: 'old'})
    debug.control({...next, index: 1})
    assert.deepEqual(commands, [])
    debug.control(next)
    debug.control(next)
    debug.stdout('MR:step:0\nMR:ready:1\n')
    debug.control(next)
    assert.deepEqual(commands, ['go:0\n'])
    debug.control({...next, index: 1, operation: 'continue'})
    debug.stdout('MR:step:1\nMR:ready:2\nMR:step:2\nMR:done\n')
    assert.deepEqual(commands, ['go:0\n', 'go:1\n', 'go:2\n'])
    assert.ok(debug.completed())
    assert.deepEqual(errors, [])
})

test('首批信号早于控制器返回时，暂停在下一项生效，失败回执定位具体动作', async t => {
    const {debug, attach, commands, errors, events, stages} = harness({mode: 'run'})
    t.after(async () => { await debug.close() })
    debug.stdout(confirmed)
    assert.deepEqual(commands, [])
    attach()
    debug.control({type: 'debugControl', operation: 'pause', requestId: 'current'})
    debug.stdout('MR:step:0\nMR:ready:1\n')
    assert.deepEqual(commands, ['go:0\n'])
    assert.equal(stages().at(-1), 'paused')
    debug.control({type: 'debugControl', operation: 'continue', index: 1, requestId: 'current'})
    debug.stdout('MR:error:target\n')
    debug.finish(errors[0], false)
    assert.equal(stages().at(-1), 'failed')
    assert.match(JSON.stringify(events.at(-1)), /动作 2 · /)
})

test('检查遇到空树只报告证据，首步复核失效时清除执行状态', () => {
    const check = harness({mode: 'check'})
    check.attach()
    check.debug.stdout('MR:condition:0:unknown:0\nMR:sample:1:unknown\nMR:miss\n')
    check.debug.finish('', false)
    assert.deepEqual(check.commands, [])
    assert.deepEqual(check.stages(), ['condition', 'sample', 'miss'])
    assert.match(JSON.stringify(check.events), /控件树为空/)
    const run = harness({mode: 'run'})
    run.attach()
    run.debug.stdout(confirmed + 'MR:condition:0:no:0\nMR:sample:2:no\nMR:miss\n')
    run.debug.finish('', false)
    assert.deepEqual(run.commands, ['go:0\n'])
    assert.deepEqual(run.events.at(-1), {
        type: 'debugProgress', requestId: 'current', stage: 'miss', index: 0, message: '条件未满足，本轮结束',
    })
})

test('单独执行只放行指定行，条件检查拒绝执行信号', async t => {
    const action = harness({mode: 'action', index: 2})
    action.attach()
    action.debug.stdout('MR:ready:2\nMR:step:2\nMR:done\n')
    assert.deepEqual(action.commands, ['go:2\n'])
    assert.ok(action.debug.completed())
    const check = harness({mode: 'condition', index: 0})
    t.after(async () => { await check.debug.close() })
    check.attach()
    check.debug.stdout(confirmed)
    assert.deepEqual(check.commands, [])
    assert.equal(check.errors.length, 1)
})

test('等待下一步使用两分钟保护，放行后恢复普通超时', async t => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const paused = harness({mode: 'step'})
    paused.debug.stdout(confirmed)
    t.mock.timers.tick(119999)
    assert.deepEqual(paused.errors, [])
    t.mock.timers.tick(1)
    assert.match(paused.errors[0], /暂停超过/)
    await paused.debug.close()
    const running = harness({mode: 'step'})
    running.attach()
    running.debug.stdout(confirmed)
    running.debug.control({type: 'debugControl', requestId: 'current', operation: 'next', index: 0})
    t.mock.timers.tick(20000)
    assert.match(running.errors[0], /读取应用界面超时/)
    await running.debug.close()
})
