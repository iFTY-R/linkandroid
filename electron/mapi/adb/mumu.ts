import {execFile} from 'node:child_process'
import {stat} from 'node:fs/promises'
import {join} from 'node:path'
import {promisify} from 'node:util'

const run = promisify(execFile)
const system32 = join(process.env.SystemRoot || 'C:/Windows', 'System32')
const options = {windowsHide: true, timeout: 5000, maxBuffer: 4194304}
let manager: string | undefined

export interface MuMuInstance {
    index: number
    created: string
    name: string
    version: string
    state: 'stopped' | 'starting' | 'running'
    port?: number
    onlineId?: string
}

/** 只从本机安装记录或标准目录定位固定的管理器，兼容自定义安装盘符。 */
async function installLocation(hive: string, view: string) {
    const key = hive + '\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MuMuPlayer'
    try {
        const {stdout} = await run(join(system32, 'reg.exe'), ['query', key, '/v', 'InstallLocation', view], {
            ...options, encoding: 'buffer',
        })
        let output = stdout.toString('utf8')
        if (output.includes('\uFFFD')) output = new TextDecoder('gbk').decode(stdout)
        return output.match(/InstallLocation\s+REG_SZ\s+(.+)/i)?.[1].trim()
    } catch {
        return undefined
    }
}

async function managerExists(path: string) {
    return stat(path).then((file) => file.isFile() && file.size > 0, () => false)
}

async function findManager() {
    if (process.platform !== 'win32') return
    if (manager && await managerExists(manager)) return manager
    const roots = await Promise.all(['HKLM', 'HKCU'].flatMap((hive) =>
        ['/reg:64', '/reg:32'].map((view) => installLocation(hive, view)),
    ))
    for (const dir of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
        if (dir) roots.push(join(dir, 'Netease', 'MuMuPlayer'), join(dir, 'MuMu', 'MuMuPlayer'))
    }
    for (const root of new Set(roots)) {
        if (!root || !/^[a-z]:[\\/]/i.test(root)) continue
        const file = join(root, 'nx_main', 'MuMuManager.exe')
        if (await managerExists(file)) {
            manager = file
            return file
        }
    }
}

/** 仅检查管理器文件，打开设备页时无需启动 MuMu 或枚举实例。 */
export async function isMumuInstalled() {
    return Boolean(await findManager())
}

/** 单实例可能直接返回对象，多开时返回以索引为键的对象。停止时端口可缺省。 */
function parseInstances(output: string): MuMuInstance[] {
    const info = JSON.parse(output.trim())
    if (!info || typeof info !== 'object') throw new Error('Invalid MuMu response')
    const rows = info.index !== undefined ? [info] : Object.values(info)
    const instances: MuMuInstance[] = []
    for (const row of rows) {
        if (
            !row || !/^\d+$/.test(row.index) || !Number.isSafeInteger(Number(row.index)) ||
            typeof row.is_android_started !== 'boolean' || typeof row.is_process_started !== 'boolean'
        ) {
            throw new Error('Invalid MuMu instance')
        }
        const port = Number(row.adb_port)
        const local = ['127.0.0.1', '0.0.0.0', 'localhost', undefined].includes(row.adb_host_ip)
        instances.push({
            index: Number(row.index),
            created: String(row.created_timestamp ?? ''),
            name: String(row.name || 'MuMu'),
            version: String(row.android_version || ''),
            state: row.is_android_started ? 'running' : row.is_process_started ? 'starting' : 'stopped',
            port: row.is_android_started && local && Number.isInteger(port) && port > 0 && port <= 65535 ? port : undefined,
        })
    }
    return instances.sort((a, b) => a.index - b.index)
}

/** 同一实例可同时暴露多个 ADB 端口。只复用已有的在线线路，且其监听进程须与主端口一致。 */
async function matchOnline(instances: MuMuInstance[], online: string[]) {
    const ports = new Map<number, string>()
    for (const id of online) {
        const local = /^(?:127\.0\.0\.1|localhost):(\d+)$/.exec(id)
        const emulator = /^emulator-(\d+)$/.exec(id)
        if (local) ports.set(Number(local[1]), id)
        if (emulator) ports.set(Number(emulator[1]) + 1, id)
    }
    for (const item of instances) {
        if (item.port) item.onlineId = ports.get(item.port)
    }
    // 所有在线本机地址都已匹配时，无需再查询监听进程。
    const unmatched = [...ports].filter(([port]) => !instances.some((item) => item.port === port))
    if (!unmatched.length || !instances.some((item) => item.port && !item.onlineId)) return
    const owners = new Map<number, string>()
    try {
        const {stdout} = await run(join(system32, 'netstat.exe'), ['-ano', '-p', 'tcp'], options)
        for (const line of stdout.split(/\r?\n/)) {
            const match = /^\s*TCP\s+(?:127\.0\.0\.1|0\.0\.0\.0):(\d+)\s+0\.0\.0\.0:0\s+\S+\s+(\d+)\s*$/.exec(line)
            if (match) owners.set(Number(match[1]), match[2])
        }
    } catch {
        return
    }
    for (const item of instances) {
        if (!item.port || item.onlineId) continue
        const owner = owners.get(item.port)
        if (!owner || instances.filter((vm) => vm.port && owners.get(vm.port) === owner).length !== 1) continue
        for (const [port, id] of unmatched) {
            if (owners.get(port) === owner) {
                item.onlineId = id
                break
            }
        }
    }
}

async function readInstances(file: string) {
    const {stdout} = await run(file, ['info', '-v', 'all'], options)
    return parseInstances(stdout)
}

export async function mumuInstances(online: string[] = []) {
    const file = await findManager()
    if (!file) return null
    const instances = await readInstances(file)
    await matchOnline(instances, online)
    return instances
}

/** 用创建时间复核索引，避免删除并重建多开实例后启动了另一个 Android。 */
export async function launchMumu(index: number, created: string, cancelled: () => boolean) {
    const file = await findManager()
    if (!file) throw new Error('MuMu unavailable')
    const item = (await readInstances(file)).find((vm) => vm.index === index && vm.created === created)
    if (!item) throw new Error('MuMu instance changed')
    if (item.state !== 'stopped' || cancelled()) return
    const {stdout} = await run(file, ['control', '-v', String(item.index), 'launch'], {...options, timeout: 15000})
    if (!stdout.trim()) return
    const result = JSON.parse(stdout.trim())
    const status = result[index] ?? result
    // control 的状态字段与 info 不同，命令正常退出也可能返回业务错误。
    if (Number(status.errcode ?? status.error_code ?? 0) !== 0) throw new Error('MuMu launch failed')
}
