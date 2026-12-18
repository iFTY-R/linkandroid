// 固定标识持久化，语言切换时由组件重新解析显示名称。
export const actionLabels = {
    mirror: 'device.mirrorToComputer',
    apps: 'device.appManagement',
    files: 'device.fileManager',
    screenshot: 'device.layout.shot',
    controls: 'device.mainScreenActions',
    record: 'device.layout.capture',
} as const

export type QuickAction = keyof typeof actionLabels
export const defaultActions = Object.keys(actionLabels) as QuickAction[]

export function readActions(value: unknown): QuickAction[] {
    if (!Array.isArray(value)) return [...defaultActions]
    const actions = defaultActions.filter((key) => value.includes(key))
    return actions.length ? actions.sort((a, b) => value.indexOf(a) - value.indexOf(b)) : [...defaultActions]
}
