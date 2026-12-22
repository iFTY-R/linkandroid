import type {RuleAction, RuleCondition} from '../types/MirrorAutomation'
import {fieldLabels} from './mirrorRulePicker'

const operators = {equals: '等于', contains: '包含', absent: '不存在此精确值'}
const directions = {up: '上滑', down: '下滑', left: '左滑', right: '右滑'}

/** AI 差异审阅和分步调试共享可读描述，按相同方式解释比较符与动作。 */
export function describeCondition({field, operator, value}: RuleCondition) {
    return fieldLabels[field] + ' ' + operators[operator] + '「' + value + '」'
}

export function describeAction(action: RuleAction) {
    switch (action.type) {
        case 'log': return '记录日志「' + action.message + '」'
        case 'wait': return '等待 ' + action.ms + ' 毫秒'
        case 'click': return '点击' + fieldLabels[action.field] + '等于「' + action.value + '」的唯一控件'
        case 'swipe': return directions[action.direction]
        case 'mute': return '投屏静音，条件解除后恢复'
    }
}
