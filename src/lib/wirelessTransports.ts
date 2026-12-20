import {adbTransport} from './connectionIssue'
import {isAdbMdns, isIPWithPort} from './linkandroid'
import type {DeviceRecord, WirelessRoute} from '../types/Device'

/** 只有当前传输的序列号可证明归属。掉线、换传输和重新启动后都要重新取证。 */
export function createWirelessResolver() {
    const known = new Map<string, {serial: string; transport: ReturnType<typeof adbTransport>}>()
    return async (devices: DeviceRecord[]) => {
        const online = devices.filter(({id, raw}) => raw.type === 'device' && (isAdbMdns(id) || isIPWithPort(id)))
        const ids = new Set(online.map(({id}) => id))
        for (const id of known.keys()) {
            if (!ids.has(id)) known.delete(id)
        }
        await Promise.all(online.map(async (device) => {
            const transport = adbTransport(device.raw)
            const cached = known.get(device.id)
            if (transport && cached?.transport === transport) {
                device.wirelessSerial = cached.serial
                return
            }
            known.delete(device.id)
            let timer: ReturnType<typeof setTimeout> | undefined
            try {
                const serial = await Promise.race([
                    window.$mapi.adb.backupSerial(device.id),
                    new Promise<string>((resolve) => {
                        timer = setTimeout(() => resolve(''), 1200)
                    }),
                ])
                if (serial) {
                    device.wirelessSerial = serial
                    known.set(device.id, {serial, transport})
                }
            } catch {
                // 无法核验的线路独立处理，不能用型号或 IP 推测身份。
            } finally {
                clearTimeout(timer)
            }
        }))
    }
}

function routeOf({id, name, type, raw, setting, tailscaleNodeId}: DeviceRecord): WirelessRoute {
    return {id, name, type, raw, setting, tailscaleNodeId}
}

function customName(record: DeviceRecord) {
    const model = record.raw?.model
    return record.name && record.name !== record.id && record.name !== model && record.name !== model?.replace(/^model:/, '')
}

/** 每台无线设备只建立一个运行态。旧版独立记录的配置作为备用线路保留，切换时仍使用真实 ADB ID。 */
export function wirelessProfiles(records: DeviceRecord[], devices: DeviceRecord[], inUse: (id: string) => boolean) {
    const live = new Map(devices.map((device) => [device.id, device]))
    const saved = new Set(records)
    const candidates = new Map(records.map((record) => [record.id, record]))
    for (const record of records) {
        for (const route of record.wirelessRoutes || []) {
            if (!candidates.has(route.id)) candidates.set(route.id, {...route, wirelessSerial: record.wirelessSerial})
        }
    }
    for (const device of devices) {
        const previous = candidates.get(device.id)
        // 地址被另一台手机复用时，不继承原设备的名称、自动投屏或其他操作设置。
        const replaced = previous?.wirelessSerial && device.wirelessSerial && previous.wirelessSerial !== device.wirelessSerial
        if (!previous || replaced) {
            candidates.set(device.id, device)
        }
    }

    const groups = new Map<string, DeviceRecord[]>()
    for (const record of candidates.values()) {
        const online = live.get(record.id)
        const serial = online ? online.wirelessSerial : record.wirelessSerial
        const key = serial ? 'serial:' + serial : 'route:' + record.id
        const group = groups.get(key) || []
        group.push(record)
        groups.set(key, group)
    }

    let changed = false
    const profiles: DeviceRecord[] = []
    for (const group of groups.values()) {
        const connected = group.filter(({id}) => live.has(id))
        // 两条线路已有独立会话时，先保留各自控制器，待会话结束后再切换。
        const active = connected.filter(({id}) => inUse(id))
        const available = connected.length ? connected : group
        // 双线时优先保留可编辑、可重连的 IP。业务会话始终优先于地址偏好。
        const primary = active[0] || available.find(({id}) => isIPWithPort(id)) || available[0]
        const routes = group.filter((item) => item !== primary && !active.includes(item))
        const serial = live.has(primary.id) ? live.get(primary.id)?.wirelessSerial : primary.wirelessSerial
        for (const record of active.length ? active : [primary]) {
            const others = record === primary ? routes : []
            if (record.wirelessSerial !== serial) {
                record.wirelessSerial = serial
                changed = true
            }
            const previous = record.wirelessRoutes || []
            if (others.length !== previous.length || others.some((item, i) => previous[i]?.id !== item.id)) {
                record.wirelessRoutes = others.length ? others.map(routeOf) : undefined
                changed = true
            }
            profiles.push(record)
        }
        // 首次归档、主线路切换时继承旧线路的个性化配置，已单独设置的选项优先。
        if (routes.length && (!saved.has(primary) || routes.some((route) => saved.has(route)))) {
            const alias = routes.find(customName)
            if (alias && !customName(primary)) primary.name = alias.name
            const settings = {...primary.setting}
            for (const route of routes) {
                for (const [key, value] of Object.entries(route.setting || {})) {
                    if (value && !settings[key]) settings[key] = value
                }
            }
            primary.setting = settings
        }
    }
    return {profiles, changed}
}
