import {EnumDeviceStatus, type DeviceRaw, type DeviceRecord} from '../types/Device'

/** 卡片与筛选共用展示态，避免把正在等待手机确认的设备归入普通断开。 */
export function deviceDisplayStatus(device: DeviceRecord) {
    if (device.status !== EnumDeviceStatus.CONNECTED && device.runtime?.adbState === 'unauthorized') {
        return 'unauthorized'
    }
    return device.status
}

export type ConnectionRequest = {
    device: DeviceRecord
    mode: 'help' | 'reconnect' | 'switchUsb' | 'mirror'
    sourceId?: string
}

export type ConnectionIssue =
    'usb' | 'pair' | 'scan' | 'connect' | 'timeout' | 'offline' | 'unauthorized' | 'missing' | 'refused' | 'network' | 'permission' | 'resource' | 'port' | 'service'

/** 只用错误码和消息选择本地引导。未知错误沿用发起阶段，避免把配对失败直接归为未授权。 */
export function connectionIssue(error: unknown, fallback: ConnectionIssue): ConnectionIssue {
    const detail = error as {code?: unknown; message?: unknown} | null
    const message = `${detail?.code ?? ''} ${detail?.message ?? error}`
    if (/unauthori[sz]ed|failed to authenticate|未授权/i.test(message)) return 'unauthorized'
    if (/EPERM|EACCES|access (?:is )?denied|permission denied|no permissions|operation not permitted|拒绝访问|权限不足/i.test(message)) return 'permission'
    if (/ENOENT|binary file not found|empty file:|cannot find the file|找不到指定的文件/i.test(message)) return 'resource'
    if (/EADDRINUSE|address already in use|cannot bind|10048|端口被占用/i.test(message)) return 'port'
    if (/cannot start daemon|server didn't ack|failed to start daemon|internal (?:server )?error/i.test(message)) return 'service'
    if (/offline|离线/i.test(message)) return 'offline'
    if (/ETIMEDOUT|timed?\s*out|10060|超时/i.test(message)) return 'timeout'
    if (/ECONNREFUSED|connection refused|actively refused|10061|拒绝连接/i.test(message)) return 'refused'
    if (/EHOSTUNREACH|ENETUNREACH|no route to host|unreachable|网络不可达/i.test(message)) return 'network'
    if (/device .*not found|no devices|找不到设备/i.test(message)) return 'missing'
    return fallback
}

/** adbkit 解析字段按列排列，未授权设备的 transport_id 可能前移到 path 或 product。 */
export function adbTransport(raw: DeviceRaw) {
    return [raw.path, raw.product, raw.model, raw.device, raw.transportId]
        .find((field) => typeof field === 'string' && /^transport_id:\d+$/.test(field))
}

/** 等待授权期间由弹窗持有本次投屏意图，防止监听刷新与手动刷新各启动一次。 */
const awaitingMirror = new Map<string, {device: DeviceRecord}>()

export function awaitingAuthorization(device: DeviceRecord) {
    return awaitingMirror.get(device.id)?.device === device
}

export function requestAfterAuth(device: DeviceRecord) {
    const id = device.id
    const transport = adbTransport(device.raw)
    const request = {device}
    awaitingMirror.set(id, request)
    return {
        device,
        valid(records: DeviceRecord[], live: DeviceRaw) {
            return device.id === id && live.id === id && records.includes(device) && awaitingMirror.get(id) === request &&
                (!transport || transport === adbTransport(live))
        },
        cancel() {
            if (awaitingMirror.get(id) === request) awaitingMirror.delete(id)
        },
    }
}
