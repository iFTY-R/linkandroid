import {nextTick, shallowReactive} from 'vue'
import {DeviceRecord, EnumDeviceStatus} from '../types/Device'
import {t} from '../lang'
import {Dialog} from './dialog'

export type RecordingSession = {
    device: DeviceRecord
    id: string
    status?: () => 'idle' | 'recording' | 'converting' | 'done' | 'fail'
    toggle?: () => Promise<void>
    fill?: (data: unknown) => void
}

// 会话跟随主布局，卡片过滤或路由切换时仍能接收停止指令和转码结果。
export const recordingSessions = shallowReactive(new Map<string, RecordingSession>())

export function showDeviceRecording(device: DeviceRecord): RecordingSession | undefined {
    const current = recordingSessions.get(device.id)
    if (current) return current
    if (device.status !== EnumDeviceStatus.CONNECTED) {
        Dialog.tipError(t('device.notConnected'))
        return
    }
    const session = shallowReactive<RecordingSession>({device, id: device.id})
    recordingSessions.set(device.id, session)
    return session
}

/** 第一次通过快捷键打开时等待弹窗挂载，后续指令复用该设备的控制器。 */
export async function toggleDeviceRecording(device: DeviceRecord): Promise<void> {
    const session = showDeviceRecording(device)
    if (!session) return
    await nextTick()
    await session.toggle?.()
}
