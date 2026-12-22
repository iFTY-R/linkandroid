import type {MirrorRule, RuleAction, RuleDebugRequest} from '../types/MirrorAutomation'

const controlFields = ['text', 'description', 'resourceId']
const conditionFields = [...controlFields, 'activity']
const commonKeys = ['id', 'name', 'template', 'autoStart']

// 配置和窗口消息都可能来自旧版本。拒绝未知字段，避免将来读取新语义时悄悄丢失限制。
function onlyKeys(value: object, keys: string[]) {
    return !!value && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).every(key => keys.includes(key))
}

function inRange(value: number, min: number, max: number) {
    return Number.isInteger(value) && value >= min && value <= max
}

/** 调试入口只接受现有规则语法和明确的检查范围，拒绝把无效索引退化为整轮执行。 */
export function debugProblem(request: RuleDebugRequest): string {
    if (typeof request.requestId !== 'string' || !request.requestId || request.requestId.length > 80 ||
        request.draft?.template !== 'custom') return '请重新打开自定义规则调试'
    const problem = ruleProblem(request.draft)
    if (problem) return problem
    if (request.mode === 'condition' || request.mode === 'action') {
        const items = request.mode === 'condition' ? request.draft.conditions : request.draft.actions
        return inRange(request.index, 0, items.length - 1) ? '' : '请选择有效的调试项目'
    }
    return ['check', 'step', 'run'].includes(request.mode) && request.index === undefined ? '' : '无效的调试方式'
}

/** 选取器与表单共用长度及单行限制，防止截断后的预览值被用作精确定位。 */
export function validText(value: string, max = 120) {
    return typeof value === 'string' && !!value.trim() && value.length <= max && !/[\0\r\n]/.test(value)
}

function actionProblem(action: RuleAction) {
    switch (action?.type) {
        case 'click':
            if (!onlyKeys(action, ['type', 'field', 'value']) || !controlFields.includes(action.field) ||
                !validText(action.value)) return '请选择点击字段并填写要精确匹配的值'
            break
        case 'log':
            if (!onlyKeys(action, ['type', 'message']) || !validText(action.message)) return '请填写 1 至 120 字的日志内容'
            break
        case 'wait':
            if (!onlyKeys(action, ['type', 'ms']) || !inRange(action.ms, 100, 5000)) return '等待时间应为 100 至 5000 毫秒的整数'
            break
        case 'swipe':
            if (!onlyKeys(action, ['type', 'direction']) ||
                !['up', 'down', 'left', 'right'].includes(action.direction)) return '请选择滑动方向'
            break
        case 'mute':
            if (!onlyKeys(action, ['type'])) return '静音动作参数异常'
            break
        default:
            return '不支持的动作'
    }
    return ''
}

/** 生成前允许空包名，供模型根据用户要求补齐。模型返回和持久化时始终校验完整规则。 */
export function ruleProblem(rule: MirrorRule, stage: 'save' | 'generate' = 'save'): string {
    if (!rule || typeof rule.id !== 'string' || rule.id.length > 80 || typeof rule.autoStart !== 'boolean') {
        return '请检查规则标识和自动监听设置'
    }
    if (!validText(rule.name, 40)) return '请填写 1 至 40 字的规则名称'
    if (rule.template === 'hongguo') {
        return onlyKeys(rule, [...commonKeys, 'autoResume']) && typeof rule.autoResume === 'boolean'
            ? '' : '请检查红果模板选项'
    }
    if (rule.template !== 'custom' || rule.version !== 1 ||
        !onlyKeys(rule, [...commonKeys, 'version', 'package', 'trigger', 'confirmations', 'mode', 'conditions', 'actions'])) {
        return '不支持的规则类型、版本或字段'
    }
    const needsPackage = stage !== 'generate' || rule.package !== ''
    if (needsPackage && (!validText(rule.package, 255) || !/^(?:android|[a-zA-Z]\w*(?:\.[a-zA-Z]\w*)+)$/.test(rule.package))) {
        return '请输入目标应用包名，例如 com.phoenix.read'
    }
    const trigger = rule.trigger
    if (trigger?.type === 'interval') {
        if (!onlyKeys(trigger, ['type', 'seconds']) || !inRange(trigger.seconds, 2, 3600)) return '间隔应为 2 至 3600 秒的整数'
    } else if (!['once', 'match'].includes(trigger?.type) || !onlyKeys(trigger, ['type'])) {
        return '请选择触发方式'
    }
    if (!inRange(rule.confirmations, 1, 5)) return '连续确认次数应为 1 至 5 的整数'
    if (!['all', 'any'].includes(rule.mode)) return '请选择条件组合方式'
    if (!Array.isArray(rule.conditions) || rule.conditions.length > 8) return '最多添加 8 个条件'
    for (const [index, condition] of rule.conditions.entries()) {
        if (!onlyKeys(condition, ['field', 'operator', 'value']) || !conditionFields.includes(condition.field) ||
            !['equals', 'contains', 'absent'].includes(condition.operator) || !validText(condition.value)) {
            return '请检查条件 ' + (index + 1) + '，匹配值需填写 1 至 120 字'
        }
    }
    if (!Array.isArray(rule.actions) || !inRange(rule.actions.length, 1, 8)) return '请添加 1 至 8 个动作'
    for (const [index, action] of rule.actions.entries()) {
        const problem = actionProblem(action)
        if (problem) return '动作 ' + (index + 1) + ' · ' + problem
    }
    if (rule.actions.every(action => action.type === 'wait')) return '请添加等待以外的动作'
    const mutes = rule.actions.filter(action => action.type === 'mute').length
    if (mutes > 1) return '每条规则最多添加一个静音动作'
    if (mutes && trigger.type !== 'match') return '静音需要选择条件重新成立时触发，以便条件消失后恢复声音'
    return ''
}
