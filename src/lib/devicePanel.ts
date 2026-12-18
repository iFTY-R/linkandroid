import {t} from '../lang'
import {useSettingStore} from '../store/modules/setting'
import type {DeviceConnection} from '../types/Device'
import {Dialog} from './dialog'
import {mapError} from './error'

// 卡片、快捷键选择器和已保存方案共用 ID。screenshot 沿用手机端截图键的语义。
export const mainScreenActions = {
    back: 'panel.back',
    home: 'panel.home',
    recent: 'panel.recent',
    notification: 'device.panelNotifications',
    volume_down: 'panel.volumeDown',
    volume_up: 'panel.volumeUp',
    volume_mute: 'device.panelMute',
    power: 'device.panelPower',
    screenshot: 'device.capturePhone',
    screenshot_copy: 'device.captureCopy',
    screenshot_edit: 'device.captureEdit',
    screenshot_save: 'device.captureSave',
} as const

export const panelButtonLabels: Record<string, string> = {
    ...mainScreenActions,
    screenshot_copy: 'panel.captureCurrent',
    clipboard_paste: 'panel.clipboardPaste',
    record_toggle: 'panel.recordToggle',
    mirror_audio: 'device.audio.title',
    rotate: 'panel.rotate',
    screen_power: 'panel.screenPower',
    follow: 'panel.follow',
    toggle_top: 'panel.toggleTop',
    close: 'panel.close',
}

const keyNames = new Map([
    ['home', 'HOME'],
    ['back', 'BACK'],
    ['recent', 'APP_SWITCH'],
    ['notification', 'NOTIFICATION'],
    ['volume_up', 'VOLUME_UP'],
    ['volume_down', 'VOLUME_DOWN'],
    ['volume_mute', 'VOLUME_MUTE'],
    ['power', 'POWER'],
    ['screenshot', 'SYSRQ'],
])

/** 按会话抓取所选画面。保存对话框打开前固定画面，取消时直接结束。 */
async function captureScreen(action: string, current: () => boolean, captureFrame: () => Promise<string>) {
    const api = window.$mapi
    const autoSave = useSettingStore().configGet('saveScreenshotToDisk', false).value === true
    const image = await captureFrame()
    if (!current()) return
    if (!image) throw new Error(t('device.preview.screenshotNotAvailable'))
    if (action === 'screenshot_save') {
        const path = await api.file.openSave({
            defaultPath: `Screenshot-${Date.now()}.png`,
            filters: [{name: 'PNG', extensions: ['png']}],
        })
        if (!path || !current()) return
        await api.app.saveScreenshot(path, image)
        if (current()) Dialog.tipSuccess(t('msg.fileSavedTo', {path}))
        return
    }
    // 复制或编辑与自动保存共用一次抓屏，互相独立。等两路都结束后再释放截图忙态。
    const [delivery, saved] = await Promise.allSettled([
        deliverScreenshot(action, 'data:image/png;base64,' + image, current),
        autoSave ? saveCapture(image, current) : undefined,
    ])
    if (saved.status === 'rejected' && current()) Dialog.tipError(mapError(saved.reason))
    if (delivery.status === 'rejected') throw delivery.reason
}

async function saveCapture(image: string, current: () => boolean) {
    const {file, app} = window.$mapi
    const path = await file.hubFile('png', {saveGroup: 'Screenshots'})
    if (!current()) return
    await app.saveScreenshot(path, image)
    if (current()) Dialog.tipSuccess(t('msg.fileSavedTo', {path}))
}

async function deliverScreenshot(action: string, url: string, current: () => boolean) {
    const api = window.$mapi
    if (action === 'screenshot_copy') {
        await api.app.setClipboardImage(url)
        if (current()) Dialog.tipSuccess(t('device.captureCopied'))
        return
    }
    const editor = 'thirdPartyImageBeautifier'
    await api.app.windowOpen(editor)
    if (!current()) return
    const result = await api.event.callPage(editor, 'doSetImage', url)
    if (result.code !== 0) throw new Error(t('device.captureEditorFailed', {reason: result.msg}))
}

/** 原生面板在主进程完成随动。卡片只有在本机按键成功后才向其他设备转发。 */
export async function runPanelAction(
    id: string,
    action: string,
    connection: DeviceConnection,
    current: () => boolean,
    source: 'card' | 'native',
    captureFrame?: () => Promise<string>,
) {
    const key = keyNames.get(action)
    if (key) {
        const args = ['shell', 'input', 'keyevent', 'KEYCODE_' + key]
        const command = await window.$mapi.adb.spawnShell(args, {successExitCodes: [0]}, id)
        await command.result()
        if (source === 'card' && action !== 'power' && current()) {
            await window.$mapi.serve.followPanel(id, action)
        }
        if (action === 'screenshot' && current()) Dialog.tipSuccess(t('device.captureRequested'))
        return
    }
    if (!['screenshot_copy', 'screenshot_edit', 'screenshot_save'].includes(action)) return
    if (connection.capturing) return
    connection.capturing = true
    try {
        const readFrame = async () => {
            if (!captureFrame) return window.$mapi.adb.screencap(id)
            try {
                return await captureFrame()
            } catch {
                throw new Error(t('device.captureAppUnavailable'))
            }
        }
        await captureScreen(action, current, readFrame)
    } finally {
        connection.capturing = false
    }
}
