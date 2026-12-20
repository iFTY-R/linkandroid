import {execFile} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {promisify} from 'node:util'

const run = promisify(execFile)
const suffix = '._adb-tls-connect._tcp'

/** 只接受连接服务的完整端点。配对服务、同 IP 的其他端口、同型号手机均不能替代目标。 */
function serviceAt(output: string, target: string) {
    for (const line of output.split(/\r?\n/)) {
        const [name, type, address] = line.trim().split(/\s+/)
        if (name && type?.replace(/\.$/, '') === suffix.slice(1) && address === target) return name
    }
}

/** 配对后 ADB 可能先于应用建立 TLS 传输。短暂等待该线路就绪，缺少证据时再按地址连接。 */
export async function existingWirelessTarget(
    bin: string,
    target: string,
    options: {service?: string; pairedGuid?: string; signal?: AbortSignal} = {},
) {
    const {signal, pairedGuid} = options
    const query = async (args: string[]) => {
        try {
            const {stdout} = await run(bin, args, {windowsHide: true, timeout: 1200, signal, encoding: 'utf8'})
            return stdout
        } catch {
            signal?.throwIfAborted()
            return ''
        }
    }
    let service = options.service
    const deadline = Date.now() + 1500
    do {
        signal?.throwIfAborted()
        const rows = (await query(['devices'])).split(/\r?\n/).map((line) => line.trim().split(/\s+/))
        if (rows.some(([id, state]) => id === target && state === 'device')) return target
        const wireless = rows.filter(([id]) => id.replace(/\.$/, '').endsWith(suffix))
        if (!service && wireless.length) service = serviceAt(await query(['mdns', 'services']), target)
        // 已连接时发现列表也可能为空，此时用本次配对返回的完整 GUID 核对服务名。
        if (pairedGuid && service && service !== pairedGuid) return
        const instance = service || pairedGuid
        const match = instance && wireless.find(([id]) => id.replace(/\.$/, '') === instance + suffix)
        if (match && match[1] === 'device') return match[0]
        if ((!options.service && pairedGuid === undefined && !match) || Date.now() >= deadline) return
        await delay(250, undefined, {signal})
    } while (true)
}
