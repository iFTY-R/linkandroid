// 快捷键键位工具：主进程与渲染进程共用，只包含纯函数
export const SHORTCUT_CONFIG_KEY = 'Device.shortcuts'

/** 保存本次启动实际使用的修饰键。多次指定时以最后一项为准。 */
export function shortcutModifier(args: string[]) {
    let modifier: string | undefined
    args.forEach((arg, index) => {
        if (arg === '--shortcut-mod') modifier = args[index + 1]
        if (arg.startsWith('--shortcut-mod=')) modifier = arg.slice('--shortcut-mod='.length)
    })
    return modifier
}

export const SHORTCUT_MODIFIERS = ['Ctrl', 'Alt', 'Shift', 'Super']

const CODE_TO_KEY: Record<string, string> = {
    Space: 'Space',
    Enter: 'Enter',
    NumpadEnter: 'Enter',
    Tab: 'Tab',
    Escape: 'Escape',
    Backspace: 'Backspace',
    Delete: 'Delete',
    Insert: 'Insert',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
    Backslash: '\\',
    Backquote: '`',
}

const SUPPORTED_KEYS = [
    'MouseLeft',
    'MouseRight',
    'Space',
    'Enter',
    'Tab',
    'Escape',
    'Backspace',
    'Delete',
    'Insert',
    'Home',
    'End',
    'PageUp',
    'PageDown',
    'Up',
    'Down',
    'Left',
    'Right',
    '-',
    '=',
    '[',
    ']',
    ';',
    "'",
    ',',
    '.',
    '/',
    '\\',
    '`',
]

// 把 KeyboardEvent.code 映射成 scrcpy 认识的键名
export const codeToKeyName = (code: string): string | null => {
    if (CODE_TO_KEY[code]) {
        return CODE_TO_KEY[code]
    }
    let matched = code.match(/^Digit([0-9])$/)
    if (matched) {
        return matched[1]
    }
    matched = code.match(/^(?:Key|Numpad)([A-Z0-9])$/)
    if (matched) {
        return matched[1]
    }
    matched = code.match(/^F([1-9]|1[0-2])$/)
    if (matched) {
        return 'F' + matched[1]
    }
    return null
}

export const isSupportedKey = (key: string): boolean => {
    if (/^[0-9]$/.test(key) || /^[A-Z]$/.test(key) || /^F([1-9]|1[0-2])$/.test(key)) {
        return true
    }
    return SUPPORTED_KEYS.includes(key)
}

export const parseKeys = (keys: string): {mods: string[]; key: string} | null => {
    if (typeof keys !== 'string' || !keys) return null
    const parts = keys.split('+')
    const key = parts.pop() as string
    // 鼠标左右键单独绑定，避免把键盘修饰键误录到鼠标动作中。
    if (!isSupportedKey(key) || (key.startsWith('Mouse') && parts.length)) return null
    const mods: string[] = []
    for (const part of parts) {
        if (!SHORTCUT_MODIFIERS.includes(part)) {
            return null
        }
        if (!mods.includes(part)) {
            mods.push(part)
        }
    }
    return {mods, key}
}

export const isValidKeys = (keys: string): boolean => !!parseKeys(keys)

/** 修饰键顺序不同仍代表同一次按键。旧配置仅在匹配时归一化。 */
export const canonicalKeys = (keys: string): string => {
    const parsed = parseKeys(keys)
    if (!parsed) return ''
    return [...SHORTCUT_MODIFIERS.filter((mod) => parsed.mods.includes(mod)), parsed.key].join('+')
}

// 从键盘事件生成 "Alt+1" 形式的键位串
export const keysFromEvent = (event: KeyboardEvent): string | null => {
    const mods: string[] = []
    if (event.ctrlKey) mods.push('Ctrl')
    if (event.altKey) mods.push('Alt')
    if (event.shiftKey) mods.push('Shift')
    if (event.metaKey) mods.push('Super')
    const key = codeToKeyName(event.code)
    if (!key) {
        return null
    }
    return [...mods, key].join('+')
}
