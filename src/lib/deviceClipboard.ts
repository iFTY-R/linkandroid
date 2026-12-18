import {t} from '../lang'
import {enqueueClipboardImage, enqueueUploads} from '../store/modules/transfers'
import {EnumDeviceStatus, type DeviceRecord} from '../types/Device'
import {Dialog} from './dialog'
import {mapError} from './error'

export const uploadFolder = '/sdcard/Download'
const confirming = new Set<string>()

/** 按发起粘贴时的连接确认目标，读取剪贴板和等待确认期间都可能切换设备。 */
export async function pasteToDevice(
    device: DeviceRecord,
    current = () => true,
    pasteText?: (text: string) => Promise<void>,
): Promise<void> {
    const id = device.id
    const connection = device.runtime?.connection
    const checkTarget = () => {
        if (device.raw?.seedConnected) throw new Error(t('device.seedDeviceUnsupported'))
        if (
            !current() ||
            device.status !== EnumDeviceStatus.CONNECTED ||
            device.id !== id ||
            device.runtime?.connection !== connection
        )
            throw new Error(t('device.notConnected'))
    }
    if (confirming.has(id)) {
        Dialog.tipError(t('device.transfer.duplicate'))
        return
    }
    confirming.add(id)
    try {
        checkTarget()
        const data = await window.$mapi.app.readDeviceClipboard()
        checkTarget()
        if (data.kind === 'empty') {
            Dialog.tipError(t('device.pasteEmpty'))
            return
        }
        if (data.kind === 'text') {
            if (pasteText) await pasteText(data.text)
            else Dialog.tipError(t('device.pasteTextHint'))
            return
        }
        const files = data.kind === 'files' ? [...new Set(data.paths)] : []
        const names = files
            .slice(0, 3)
            .map((path) => path.split(/[\\/]/).pop())
            .join(', ')
        const summary = data.kind === 'image' ? t('device.pasteImage') : names + (files.length > 3 ? '…' : '')
        const prompt = t('device.pasteConfirm', {id, folder: uploadFolder, count: files.length || 1, summary})
        // 从外部镜像发起时主窗可能最小化或藏在托盘，先显示待确认的文件与目标。
        if (pasteText) {
            await window.$mapi.app.windowOpen('main')
            checkTarget()
        }
        if (!(await Dialog.confirm(prompt, t('device.pasteFiles')))) return
        checkTarget()
        if (data.kind === 'image') enqueueClipboardImage(device, uploadFolder, data.png)
        else enqueueUploads(device, uploadFolder, files)
    } catch (error) {
        Dialog.tipError(mapError(error))
    } finally {
        confirming.delete(id)
    }
}
