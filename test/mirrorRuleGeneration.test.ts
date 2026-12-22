import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildRuleRequest, parseRuleProposal} from '../src/lib/mirrorRuleGeneration'
import {ruleProblem} from '../src/lib/mirrorRuleSchema'
import type {CustomMirrorRule} from '../src/types/MirrorAutomation'

const fields = {
    name: '继续播放',
    package: 'com.example.player',
    trigger: {type: 'once'},
    confirmations: 2,
    mode: 'all',
    conditions: [{field: 'text', operator: 'equals', value: '继续播放'}],
    actions: [{type: 'wait', ms: 1000}, {type: 'click', field: 'text', value: '继续播放'}],
} satisfies Pick<CustomMirrorRule, 'name' | 'package' | 'trigger' | 'confirmations' | 'mode' | 'conditions' | 'actions'>

const draft: CustomMirrorRule = {...fields, id: 'local-only', autoStart: true, template: 'custom', version: 1}

test('请求包含当前草稿和勾选上下文，设备规则标识与重投选择保留在本地', () => {
    const {prompt} = buildRuleRequest('把等待改成两秒', draft, '\n所选控件示例')
    assert.match(prompt, /把等待改成两秒/)
    assert.match(prompt, /所选控件示例/)
    assert.ok(prompt.includes(JSON.stringify(fields)))
    assert.doesNotMatch(prompt, /local-only|autoStart|template|version/)
})

test('仅生成前允许空包名，采纳前要求完整目标', () => {
    const empty = {...draft, id: '', package: '', autoStart: false}
    assert.equal(ruleProblem(empty, 'generate'), '')
    assert.match(ruleProblem(empty), /包名/)
    assert.throws(() => parseRuleProposal(JSON.stringify({...fields, package: ''}), empty), /包名/)
    assert.deepEqual(parseRuleProposal(JSON.stringify(fields), empty), {...empty, package: fields.package})
})

test('修改建议支持单个 JSON 代码块，保留身份与重投设置，原草稿可随时放弃修改', () => {
    const modified = {...fields, actions: [{type: 'wait', ms: 2000}, fields.actions[1]]}
    const proposal = parseRuleProposal('```json\n' + JSON.stringify(modified) + '\n```', draft)
    assert.deepEqual(proposal, {...draft, ...modified})
    assert.deepEqual(draft.actions[0], {type: 'wait', ms: 1000})
    assert.notEqual(proposal.conditions, draft.conditions)
})

test('拒绝越权字段、非法动作、非法触发组合和损坏的条件', () => {
    for (const change of [
        {id: 'other'}, {autoStart: false}, {template: 'hongguo'}, {version: 2}, {code: 'print(1)'},
        {actions: [{type: 'mute'}]}, {actions: [{type: 'click', field: 'activity', value: 'Launcher'}]},
        {actions: [{type: 'wait', ms: 500}]}, {trigger: {type: 'interval', seconds: 1}},
        {conditions: [null]}, {conditions: undefined}, {actions: [{type: 'shell'}]},
    ]) {
        assert.throws(() => parseRuleProposal(JSON.stringify({...fields, ...change}), draft))
    }
})

test('拒绝脚本和混杂文本，无法表达的需求返回解释', () => {
    for (const invalid of ['', 'import la', 'null', '[]', '说明\n' + JSON.stringify(fields)]) {
        assert.throws(() => parseRuleProposal(invalid, draft))
    }
    assert.throws(() => parseRuleProposal('{"error":"请提供目标应用包名"}', draft), /请提供目标应用包名/)
})
