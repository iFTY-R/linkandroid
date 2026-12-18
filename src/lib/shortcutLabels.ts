import {bindingKeys, directionRoles, type ShortcutItem} from '../../electron/lib/shortcutProfiles'
import {t} from '../lang'

export function keyLabel(key: string) {
    if (key === 'MouseLeft') return t('setting.shortcut.mouseLeft')
    if (key === 'MouseRight') return t('setting.shortcut.mouseRight')
    return key
}

const arrows = {up: '↑', left: '←', down: '↓', right: '→'}

/** 空格分隔的斜线表示可任选一个键，保留组合键原有的加号。 */
export function shortcutLabel(item: ShortcutItem) {
    const roles = directionRoles(item.action.type)
    const keys = bindingKeys(item)
    if (!roles.length) return keys.map(keyLabel).join(' / ')
    return roles.map((role, index) => {
        const prefix = role === 'full' ? t('setting.shortcut.full') + ' ' : arrows[role]
        return prefix + (keys[index] ? keyLabel(keys[index]) : '—')
    }).join(' · ')
}
