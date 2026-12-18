import {reactive} from 'vue'
import {t} from '../../../lang'
import {useDeviceStore} from '../../../store/modules/device'
import {EnumDeviceStatus} from '../../../types/Device'

// 投屏窗口菜单和设备卡片共享同一个切换状态，关闭菜单后仍按原设备标识释放。
export const switchingDevices = reactive(new Set<string>())

/** 切换会重启手机端 ADB。展示列表中原设备最近一次观测结果，不能用新地址的失败推断旧会话状态。 */
export function wirelessFailure(id: string, source: 'usb' | 'wifi') {
    const device = useDeviceStore().records.find((record) => record.id === id)
    let state = t('device.wifi.unknown')
    if (device?.runtime?.adbState === 'unauthorized') state = t('device.connectionState.unauthorized')
    else if (device?.status === EnumDeviceStatus.CONNECTED) state = t('device.statusConnected')
    else if (device?.status === EnumDeviceStatus.DISCONNECTED) state = t('device.statusDisconnected')
    return t(source === 'usb' ? 'device.wifi.retryUsb' : 'device.wifi.retryWifi', {id, state})
}
