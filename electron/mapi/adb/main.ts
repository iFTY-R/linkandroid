import bonjourPkg from 'bonjour-service'
import {BrowserWindow, ipcMain} from 'electron'
import {execFile} from 'node:child_process'
import net from 'node:net'
import {setTimeout as delay} from 'node:timers/promises'
import {promisify} from 'node:util'
import {resolveAdbBin} from '../../lib/env'
import {parseAdbDevices} from './list'
import {startPair} from './pair'
import {existingWirelessTarget} from './wireless'

const {Bonjour} = bonjourPkg
const run = promisify(execFile)
const activeScanners = new Map<string, AbortController>()
const pairingTypes = ['adb-tls-pairing', '_adb-tls-pairing._tcp']
const connectTypes = ['adb-tls-connect', '_adb-tls-connect._tcp']

type Endpoint = {address: string; port: number; service: string}

class MonitorError extends Error {
    constructor(
        readonly code: string,
        message: string,
    ) {
        super(message)
    }
}

/** 日志仅记录内部状态码。外部进程的错误对象可能含命令参数、二维码服务名或完整输出。 */
function issue(error: unknown, pairing = false) {
    if (error instanceof MonitorError) return error
    const message = String(error)
    if (/unauthori[sz]ed|failed to authenticate/i.test(message))
        return new MonitorError('UNAUTHORIZED', 'Device unauthorized')
    if (/offline/i.test(message)) return new MonitorError('OFFLINE', 'Device offline')
    if (/timed?\s*out|10060/i.test(message)) return new MonitorError('TIMEOUT', 'Connection timed out')
    if (/ECONNREFUSED|connection refused|actively refused|10061/i.test(message))
        return new MonitorError('REFUSED', 'Connection refused')
    if (/EHOSTUNREACH|ENETUNREACH|no route to host|unreachable/i.test(message))
        return new MonitorError('NETWORK', 'Network unreachable')
    if (/device .*not found|no devices/i.test(message)) return new MonitorError('MISSING', 'Device target not found')
    if (pairing) return new MonitorError('PAIRING_FAILED', 'Unable to pair with device')
    return new MonitorError('CONNECTION_FAILED', 'Failed to connect to device')
}

/** Windows 上 ADB 和 Bonjour 可能收到不同网卡的广播，只接受本次扫码对应的服务。 */
function matchService(output: string, type: string, target: {name?: string; address?: string}) {
    for (const line of output.split(/\r?\n/)) {
        const [name, service, endpoint] = line.trim().split(/\s+/)
        if (service?.replace(/\.$/, '') !== '_' + type + '._tcp' || !endpoint) continue
        if (target.name && name !== target.name) continue
        const [address, value, extra] = endpoint.split(':')
        if (extra !== undefined || !net.isIPv4(address) || (target.address && target.address !== address)) continue
        const port = Number(value)
        if (Number.isInteger(port) && port > 0 && port <= 65535) return {address, port, service: name}
    }
}

async function discover(
    bin: string,
    types: string[],
    signal: AbortSignal,
    target: {name?: string; address?: string},
): Promise<Endpoint> {
    signal.throwIfAborted()
    const discovery = new Bonjour()
    const browsers: ReturnType<typeof discovery.find>[] = []
    const found = Promise.withResolvers<Endpoint>()
    const polling = new AbortController()
    const poll = async () => {
        try {
            while (!polling.signal.aborted) {
                const {stdout} = await run(bin, ['mdns', 'services'], {
                    windowsHide: true, signal: polling.signal, timeout: 4000, encoding: 'utf8',
                })
                const match = matchService(stdout, types[0], target)
                if (match) return found.resolve(match)
                await delay(1500, undefined, {signal: polling.signal})
            }
        } catch {
            // 旧版 ADB 可能未提供 mDNS 命令，继续等待 Bonjour。
        }
    }
    const abort = () => found.reject(signal.reason)
    signal.addEventListener('abort', abort, {once: true})
    try {
        for (const type of types) {
            const browser = discovery.find({type}, (service) => {
                if (target.name && service.name !== target.name) return
                const address = service.addresses?.find(
                    (addr) => net.isIP(addr) === 4 && (!target.address || addr === target.address),
                )
                if (address && Number.isInteger(service.port) && service.port > 0 && service.port <= 65535) {
                    found.resolve({address, port: service.port, service: service.name})
                }
            })
            browser.on('error', () => console.error('[Main] adb scanner MDNS_ERROR'))
            browsers.push(browser)
        }
        void poll()
        return await found.promise
    } finally {
        polling.abort()
        signal.removeEventListener('abort', abort)
        for (const browser of browsers) browser.stop()
        discovery.destroy()
    }
}

async function pairDevice(bin: string, address: Endpoint, code: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const pair = startPair(bin, `${address.address}:${address.port}`, code)
    const abort = () => pair.stop()
    signal.addEventListener('abort', abort, {once: true})
    try {
        await pair.result()
    } finally {
        signal.removeEventListener('abort', abort)
    }
}

/** 扫码时保留连接广播的实例名，ADB 自动上线后无需再创建 IP 传输。 */
async function connectDevice(bin: string, endpoint: Endpoint, signal: AbortSignal) {
    const target = `${endpoint.address}:${endpoint.port}`
    const existing = await existingWirelessTarget(bin, target, {service: endpoint.service, signal})
    if (existing) return existing
    signal.throwIfAborted()
    const options = {windowsHide: true, signal, encoding: 'utf8' as const}
    const {stdout, stderr} = await run(bin, ['connect', target], options)
    const output = stdout + '\n' + stderr
    if (/failed|cannot connect|unable to connect|refused|unauthorized|timed?\s*out/i.test(output)) throw issue(output)
    let state: string | undefined
    try {
        for (;;) {
            signal.throwIfAborted()
            const listing = await run(bin, ['devices', '-l'], options)
            signal.throwIfAborted()
            state = parseAdbDevices(listing.stdout).find((device) => device.id === target)?.type
            if (state === 'device') return target
            if (state === 'unauthorized') throw issue(state)
            // ADB 在 TLS 建连时可能短暂 offline，允许同一目标恢复。
            await delay(400, undefined, {signal})
        }
    } catch (error) {
        if (signal.reason?.name === 'TimeoutError' && state === 'offline') throw issue(state)
        throw error
    }
}

ipcMain.handle('adb:scannerConnect', async (event, code: string, callbackId: string, serviceName?: string) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return {success: false, error: 'Window not found'}
    if (window.isDestroyed()) return {success: false, error: 'Window destroyed'}
    if (!code || !serviceName) return {success: false, error: 'Missing pairing details'}
    if (!callbackId || activeScanners.has(callbackId)) return {success: false, error: 'Invalid scanner request'}
    const controller = new AbortController()
    activeScanners.set(callbackId, controller)
    const cancel = () => controller.abort()
    window.once('closed', cancel)
    const sendStatus = (status: string, error?: string) => {
        if (window.isDestroyed() || event.sender.isDestroyed() || event.sender.isCrashed()) return
        try {
            event.sender.send(`adb-scanner-status-${callbackId}`, {status, error})
            console.log('[Main] adb scanner', status)
        } catch {
            console.error('[Main] adb scanner STATUS_SEND_FAILED')
        }
    }
    let pairing = false
    let signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)])
    try {
        const bin = resolveAdbBin()
        sendStatus('scanning')
        const device = await discover(bin, pairingTypes, signal, {name: serviceName})
        signal.throwIfAborted()
        pairing = true
        signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
        sendStatus('pairing')
        await pairDevice(bin, device, code, signal)
        signal.throwIfAborted()
        pairing = false
        signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
        sendStatus('connecting')
        const endpoint = await discover(bin, connectTypes, signal, {address: device.address})
        const id = await connectDevice(bin, endpoint, signal)
        signal.throwIfAborted()
        sendStatus('connected')
        return {success: true, device: {id, address: endpoint.address, port: endpoint.port}}
    } catch (error) {
        let failure = issue(error, pairing)
        if (controller.signal.aborted) failure = new MonitorError('CANCELLED', 'Connection attempt cancelled')
        else if (signal.aborted && failure.code !== 'OFFLINE')
            failure = new MonitorError('TIMEOUT', 'Connection attempt timed out')
        console.error('[Main] adb scanner', failure.code)
        sendStatus('error', failure.message)
        return {success: false, error: failure.message}
    } finally {
        window.off('closed', cancel)
        activeScanners.delete(callbackId)
    }
})

ipcMain.handle('adb:scannerCancel', async (_event, callbackId: string) => {
    activeScanners.get(callbackId)?.abort()
    return {success: true}
})

export default {}
