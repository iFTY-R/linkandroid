import {ref} from 'vue'
import {connectionIssue} from './connectionIssue'

const outputEncoding = () => (window.$mapi.app.platformName() === 'win' ? 'cp936' : 'utf8')

interface PortListener {
    pid: string
    name: string
    path: string
}

const normalizePath = (value: string) => {
    const path = value.trim().replace(/\\/g, '/')
    return window.$mapi.app.platformName() === 'win' ? path.toLowerCase() : path
}

export const isSamePath = (a: string, b: string) => {
    const x = normalizePath(a)
    const y = normalizePath(b)
    if (!x || !y) return false
    return x === y
}

const runShellText = async (command: string): Promise<string> => {
    return await window.$mapi.app.shell(command, {outputEncoding: outputEncoding()}).then(
        (r) => `${r.stdout}\n${r.stderr}`.trim(),
        (e: any) => `${e?.stdout ?? ''}\n${e?.stderr ?? ''}`.trim() || String(e?.message ?? e),
    )
}

const runSpawnText = async (command: string[]): Promise<string> => {
    try {
        const controller = await window.$mapi.app.spawnShell(command, {
            env: {},
            shell: false,
            outputEncoding: outputEncoding(),
        })
        return (await controller.result()).trim()
    } catch {
        return ''
    }
}

// Locate the process listening on TCP 5037 and resolve its executable path
export const findPortListener = async (platform: string): Promise<{listener: PortListener | null; raw: string}> => {
    if (platform === 'win') {
        const raw = await runShellText('netstat -ano | findstr :5037')
        let pid = ''
        for (const line of raw.split('\n')) {
            const cols = line.trim().split(/\s+/)
            if (
                cols.length >= 5 &&
                cols[0].toUpperCase() === 'TCP' &&
                /:5037$/.test(cols[1]) &&
                cols[3].toUpperCase() === 'LISTENING' && /^\d+$/.test(cols[4])
            ) {
                pid = cols[4]
                break
            }
        }
        if (!pid) return {listener: null, raw}
        const path = (
            await runSpawnText([
                'powershell',
                '-NoProfile',
                '-Command',
                `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).Path`,
            ])
        )
            .split('\n')[0]
            .trim()
        let name = path ? path.split(/[\\/]/).pop() || '' : ''
        if (!name) {
            const tasklist = await runShellText(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`)
            name = tasklist.match(/"([^"]+\.exe)"/i)?.[1] ?? ''
        }
        return {listener: {pid, name, path}, raw}
    }
    const raw = await runShellText('lsof -nP -iTCP:5037 -sTCP:LISTEN')
    let pid = ''
    let name = ''
    for (const line of raw.split('\n')) {
        const cols = line.trim().split(/\s+/)
        if (
            cols.length >= 2 &&
            cols[0].toUpperCase() !== 'COMMAND' &&
            /^\d+$/.test(cols[1]) &&
            line.includes(':5037') &&
            /LISTEN/.test(line)
        ) {
            pid = cols[1]
            name = cols[0]
            break
        }
    }
    if (!pid) return {listener: null, raw}
    const path = (await runSpawnText(['ps', '-p', pid, '-o', 'comm='])).split('\n')[0].trim()
    return {listener: {pid, name: path ? path.split('/').pop() || name : name, path}, raw}
}

export type HostIssue = 'permission' | 'resource' | 'port' | 'service' | 'firewall' | 'unavailable' | 'external'
export type Diagnostic = {issue: HostIssue; detail: string}
export type Resource = {path: string; size: number | null; error?: string}

/** 电脑本地服务的连接失败和防火墙拦截有不同的处理方式。仅明确的拦截错误归入防火墙。 */
export function hostIssue(error: unknown): HostIssue {
    const message = String((error as Error)?.message ?? error)
    if (/firewall|防火墙|10013|WSAEACCES|blocked by.*policy/i.test(message)) return 'firewall'
    if (/no available port/i.test(message)) return 'port'
    const issue = connectionIssue(error, 'service')
    if (issue === 'timeout' || issue === 'refused' || issue === 'network') return 'unavailable'
    if (issue === 'permission' || issue === 'port' || issue === 'resource') return issue
    return 'service'
}

/** 读取启动所用的真实路径，缺件和访问失败都保留现场信息。 */
export async function inspectAdb(): Promise<Resource> {
    let path = ''
    try {
        path = await window.$mapi.adb.getBinPath()
        const stat = await window.$mapi.file.stat(path)
        return {path, size: stat.isDirectory ? null : stat.size}
    } catch (error) {
        return {path, size: null, error: String((error as Error)?.message ?? error)}
    }
}

export function resourceFailure(file: Resource): Diagnostic | undefined {
    if (file.size && file.size > 0 && !file.error) return
    const issue = file.error ? hostIssue(file.error) : 'resource'
    return {issue, detail: [file.path, file.error].filter(Boolean).join(' · ')}
}

// 设备页提示跨越初始枚举和首次渲染。旧检查无法覆盖较新的复检结果。
export const startupIssue = ref<Diagnostic>()
export const localServiceIssue = ref<Diagnostic>()
export const enumerationIssue = ref<Diagnostic>()
let inspection = 0
export async function inspectStartup() {
    const request = ++inspection
    let result: Diagnostic | undefined
    try {
        const adb = await inspectAdb()
        result = resourceFailure(adb)
        if (!result) {
            const {client, server} = await window.$mapi.scrcpy.getResources()
            result = resourceFailure(client) || resourceFailure(server)
        }
        // 已有外部服务也可能兼容。只有已确认的可执行路径不同才提示核对。
        if (!result) {
            const {listener} = await findPortListener(window.$mapi.app.platformName() ?? '')
            if (listener?.path && !isSamePath(listener.path, adb.path)) {
                result = {issue: 'external', detail: 'PID ' + listener.pid + ' · ' + listener.path}
            }
        }
    } catch (error) {
        result = {issue: hostIssue(error), detail: String(error)}
    }
    if (request === inspection) startupIssue.value = result
}

export function finishStartupCheck(result?: Diagnostic) {
    inspection++
    startupIssue.value = result
}
