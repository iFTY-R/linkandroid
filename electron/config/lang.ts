/**
 * Main-process language config. The translation data itself lives in
 * `lib/i18n` so the agent worker can translate without pulling in IPC modules.
 */
import {ConfigMain} from '../mapi/config/main'
import {defaultLocale, getLocale, setLocale} from '../lib/i18n'

export {defaultLocale, langMessageList, t} from '../lib/i18n'

const readyAsync = async () => {
    setLocale(await ConfigMain.get('lang', defaultLocale))
    // 菜单和托盘使用启动时的语言，供设置页判断是否需要提示重启。
    await ConfigMain.setEnv('startupLocale', getLocale())
}

export const ConfigLang = {
    readyAsync,
    getLocale,
}
