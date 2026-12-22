import assert from 'node:assert/strict'
import {test} from 'node:test'
import {hitControl, pickRuleControl, snapshotLifetime} from '../src/lib/mirrorRulePicker'
import {ruleProblem} from '../src/lib/mirrorRuleSchema'
import type {CustomMirrorRule, RuleScreen} from '../src/types/MirrorAutomation'

const draft: CustomMirrorRule = {
    id: 'rule-1', name: '继续播放', template: 'custom', version: 1, autoStart: true,
    package: '', trigger: {type: 'once'}, mode: 'all', confirmations: 2,
    conditions: [], actions: [{type: 'wait', ms: 1000}],
}

const screen: RuleScreen = {
    package: 'com.example.player', activity: '.Player', capturedAt: Date.now(),
    width: 500, height: 300, preview: '', total: 502,
    controls: [
        {
            text: '', description: '容器', resourceId: '', bounds: '[0,0][500,300]', clickable: false,
            signal: '', counts: {text: 0, description: 1, resourceId: 0},
        },
        {
            text: '继续播放', description: 'a'.repeat(121), resourceId: 'player:id/resume',
            bounds: '[50,100][250,200]', clickable: true, signal: '剧集控件',
            counts: {text: 2, description: 1, resourceId: 1},
        },
    ],
}

test('重叠控件选择最小有效矩形，边界以外无目标', () => {
    assert.equal(hitControl(screen, 50, 100), 1)
    assert.equal(hitControl(screen, 250, 199), 0)
    assert.equal(hitControl(screen, 500, 150), -1)
})

test('一次填入条件与点击，保留等待顺序与重投配置，草稿和快照相互独立', () => {
    const result = pickRuleControl(draft, screen, {kind: 'click'}, 'both', 1, 'resourceId')
    const selector = {field: 'resourceId', value: 'player:id/resume'}
    assert.deepEqual(result, {
        ...draft, package: screen.package, conditions: [{...selector, operator: 'equals'}],
        actions: [...draft.actions, {...selector, type: 'click'}],
    })
    assert.equal(ruleProblem(result), '')
    assert.equal(draft.conditions.length, 0)
    assert.equal(draft.actions.length, 1)
})

test('同名可用于条件，禁止以重名、截断字段或无效区域构造点击', () => {
    const target = {kind: 'condition'} as const
    const result = pickRuleControl(draft, screen, target, 'condition', 1, 'text')
    assert.equal(result.conditions[0].value, '继续播放')
    assert.throws(() => pickRuleControl(draft, screen, target, 'both', 1, 'text'), /唯一/)
    assert.throws(() => pickRuleControl(draft, screen, target, 'condition', 1, 'description'), /120/)
    const damaged = {...screen, controls: [{...screen.controls[1], bounds: '[0,0][501,300]'}]}
    assert.throws(() => pickRuleControl(draft, damaged, target, 'click', 0, 'resourceId'), /区域/)
})

test('覆盖时保留比较方式和动作位置，页面名只允许用于判断', () => {
    const first = pickRuleControl(draft, screen, {kind: 'condition'}, 'both', 1, 'resourceId')
    first.conditions[0].operator = 'contains'
    const page = pickRuleControl(first, screen, {kind: 'condition', index: 0}, 'condition', -1, 'activity')
    assert.deepEqual(page.conditions, [{field: 'activity', operator: 'contains', value: '.Player'}])
    const changed = pickRuleControl(page, screen, {kind: 'click', index: 1}, 'click', 0, 'description')
    assert.deepEqual(changed.actions, [draft.actions[0], {type: 'click', field: 'description', value: '容器'}])
    assert.throws(() => pickRuleControl(first, screen, {kind: 'click'}, 'click', -1, 'activity'), /判断/)
    assert.throws(() => pickRuleControl(first, screen, {kind: 'click', index: 0}, 'click', 1, 'resourceId'), /原点击/)
})

test('快照过期、目标包冲突或任一列表满时，组合填入整体失败', () => {
    const pick = (source: CustomMirrorRule, frame = screen) =>
        pickRuleControl(source, frame, {kind: 'condition'}, 'both', 1, 'resourceId')
    assert.throws(() => pick(draft, {...screen, capturedAt: Date.now() - snapshotLifetime}), /过期/)
    assert.throws(() => pick({...draft, package: 'com.other'}), /目标/)
    assert.throws(() => pick({...draft, actions: Array(8).fill(draft.actions[0])}), /8 个动作/)
    assert.throws(() => pick({...draft, conditions: Array(8).fill(pick(draft).conditions[0])}), /8 个条件/)
    assert.equal(draft.conditions.length, 0)
})
