import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {isIPv4} from 'node:net'
import {join} from 'node:path'

const run = promisify(execFile)
type Peer = {
    ID?: string
    OS?: string
    HostName?: string
    TailscaleIPs?: string[]
    Online?: boolean
    CurAddr?: string
    Relay?: string
}

/** 仅向设备选择器返回 Android 节点的显示信息。 */
export async function tailscaleDevices() {
    const binary = process.platform === 'win32'
        ? join(process.env.ProgramFiles || 'C:/Program Files', 'Tailscale', 'tailscale.exe')
        : 'tailscale'
    const {stdout} = await run(binary, ['status', '--json'], {windowsHide: true, timeout: 5000, maxBuffer: 4194304})
    const status: {BackendState: string; Peer?: Record<string, Peer>} = JSON.parse(stdout)
    if (status.BackendState !== 'Running') throw new Error('Tailscale unavailable')
    return Object.values(status.Peer || {}).flatMap((peer) => {
        const ip = peer.TailscaleIPs?.find(isIPv4)
        if (!ip || peer.OS?.toLowerCase() !== 'android') return []
        // 直连时也可能有首选中继，仅在没有直连地址时采用弱网参数。
        const relayed = !!peer.Relay && !peer.CurAddr
        return [{id: peer.ID || '', ip, name: peer.HostName || ip, online: peer.Online === true, relayed}]
    }).sort((a, b) => Number(b.online) - Number(a.online))
}
