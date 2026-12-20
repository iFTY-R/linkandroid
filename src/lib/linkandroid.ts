import {t} from '../lang'

export function replaceIP(value: string) {
    return value.replaceAll('.', '_').replaceAll(':', '-')
}

export function restoreIP(value: string) {
    return value.replaceAll('_', '.').replaceAll('-', ':')
}

export function isIPWithPort(ip: string) {
    const regex =
        /^((25[0-5]|2[0-4]\d|1\d{2}|[1-9]\d|\d)\.){3}(25[0-5]|2[0-4]\d|1\d{2}|[1-9]\d|\d):(1\d{0,4}|[1-9]\d{0,3}|[1-5]\d{4}|6[0-4]\d{3}|65[0-4]\d{2}|655[0-2]\d|6553[0-5])$/
    return regex.test(ip)
}

/** 无线调试自动发现的服务名可直接作为 ADB 目标，但不能拆成 IP 和端口。 */
export function isAdbMdns(id: string) {
    return /\._adb-tls-connect\._tcp\.?$/i.test(id)
}

/** 连接端口和配对端口独立校验，允许带前导零的五位以内端口。 */
export function validPort(value: string) {
    return /^\d{1,5}$/.test(value) && Number(value) > 0 && Number(value) <= 65535
}

/** 粘贴完整 IPv4 地址时，保留端口原文，交给对应字段提示空值、超长和越界。 */
export function splitConnectionAddress(value: string) {
    const [host, port, extra] = value.trim().split(':')
    if (port === undefined || extra !== undefined || !isIPWithPort(host + ':1')) return
    return {host, port}
}

export function parseIPPort(ip: string) {
    const [ip_, port] = ip.split(':')
    return {
        ip: restoreIP(ip_),
        port: parseInt(port),
    }
}

/**
 * 解析 `adb shell wm size` / `wm density` 输出，判断手机分辨率是否被覆盖过。
 * 被 `wm size/density` 修改过的设备会在输出中多出 `Override size/density` 行。
 */
export function parseDisplayOverride(wmSize: string, wmDensity: string) {
    const detail = [wmSize, wmDensity]
        .flatMap((item) => String(item || '').split('\n'))
        .map((line) => line.trim())
        .filter((line) => /^override/i.test(line))
        .join('，')
    return {
        overridden: '' !== detail,
        detail,
    }
}
