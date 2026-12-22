import type {ControlField, CustomMirrorRule, RuleScreen} from '../types/MirrorAutomation'
import {validText} from './mirrorRuleSchema'

export type PickTarget = {kind: 'condition' | 'click'; index?: number}
export type PickMode = PickTarget['kind'] | 'both'
export type PickField = ControlField | 'activity'
export const pickFields: ControlField[] = ['text', 'description', 'resourceId']
export const fieldLabels = {text: '文字', description: '控件描述', resourceId: '资源 ID', activity: '页面 Activity'}
export const snapshotLifetime = 120000

/** 选中框与执行器共用 Android 物理屏的坐标约束。画面只负责选取，不记录点击坐标。 */
export function controlRect(screen: RuleScreen, index: number) {
    const bounds = screen.controls[index]?.bounds
    const match = bounds && /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(bounds)
    if (!match) return
    const [, left, top, right, bottom] = match.map(Number)
    if (left >= right || right > screen.width || top >= bottom || bottom > screen.height) return
    return {left, top, width: right - left, height: bottom - top}
}

/** 触点可能同时命中父容器和子节点，优先选中面积最小的节点。 */
export function hitControl(screen: RuleScreen, x: number, y: number) {
    let best = -1
    let area = Infinity
    screen.controls.forEach((_, index) => {
        const rect = controlRect(screen, index)
        if (!rect || x < rect.left || x >= rect.left + rect.width ||
            y < rect.top || y >= rect.top + rect.height) return
        if (rect.width * rect.height < area) {
            best = index
            area = rect.width * rect.height
        }
    })
    return best
}

/** 检查所选字段是否能从本次快照安全地构造指定动作。重复值可用于判断，点击要求唯一。 */
export function fieldProblem(screen: RuleScreen, index: number, field: PickField, mode: PickMode) {
    if (field === 'activity') {
        if (mode !== 'condition') return '页面只能用作判断条件'
        return validText(screen.activity) ? '' : '页面名为空或超过 120 字'
    }
    const control = screen.controls[index]
    if (!control?.[field]) return '请选择有值的字段'
    if (!validText(control[field])) return '请选择 120 字以内的单行字段'
    if (mode === 'condition') return ''
    if (control.counts[field] !== 1) return '该值无法唯一定位，请换用其他字段'
    if (!controlRect(screen, index)) return '控件区域无效，请重读或改选控件'
    return ''
}

/** 仅在用户确认后替换指定位置或追加到末尾。组合操作先核验两个上限，整份草稿一次更新。 */
export function pickRuleControl(
    draft: CustomMirrorRule, screen: RuleScreen, target: PickTarget,
    mode: PickMode, index: number, field: PickField,
): CustomMirrorRule {
    if (Date.now() - screen.capturedAt >= snapshotLifetime) throw new Error('画面已过期，请重新读取')
    if (draft.package && draft.package !== screen.package) throw new Error('当前应用与规则目标不符，请切换应用后重读')
    const problem = fieldProblem(screen, index, field, mode)
    if (problem) throw new Error(problem)
    const row = target.index
    if (row !== undefined && mode !== target.kind) throw new Error('请重新选择要替换的项目')
    const conditions = [...draft.conditions]
    const actions = [...draft.actions]
    const value = field === 'activity' ? screen.activity : screen.controls[index][field]
    if (mode !== 'click') {
        if (row === undefined && conditions.length >= 8) throw new Error('最多添加 8 个条件')
        if (row !== undefined && !conditions[row]) throw new Error('找不到原条件，请重新选择')
        const operator = row === undefined ? 'equals' : conditions[row].operator
        conditions[row ?? conditions.length] = {field, operator, value}
    }
    if (mode !== 'condition' && field !== 'activity') {
        if (row === undefined && actions.length >= 8) throw new Error('最多添加 8 个动作')
        if (row !== undefined && actions[row]?.type !== 'click') throw new Error('找不到原点击动作，请重新选择')
        actions[row ?? actions.length] = {type: 'click', field, value}
    }
    return {...draft, package: screen.package, conditions, actions}
}
