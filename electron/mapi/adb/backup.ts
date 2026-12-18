import {createHash} from 'node:crypto'
import {buffer} from 'node:stream/consumers'
import type DeviceClient from '@devicefarmer/adbkit/dist/src/adb/DeviceClient'
import type {BackupEntry} from '../../../src/types/Backup'
import {cancellable} from './download'

type Device = Pick<DeviceClient, 'shell'>

const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'"

const isolatedName = /^\.linkandroid-move-[0-9a-f]{64}\.part$/i
const isPhysicalSerial = (value: string) => !!value && !/^(unknown|null|none|n\/a|0+|0123456789abcdef)$/i.test(value)
const serialProperty = (properties: Record<string, string>) =>
    ['ro.serialno', 'ro.boot.serialno'].find((key) => isPhysicalSerial(properties[key]?.trim()))

/** 只用设备提供的硬件标识，不能把无线连接地址当作物理序号。 */
export async function readBackupSerial(device: Pick<DeviceClient, 'getProperties'>): Promise<string> {
    const properties = await device.getProperties()
    const key = serialProperty(properties)
    return key ? properties[key].trim() : ''
}

// /sdcard 是 Android 的共享存储入口。其下组件与用户选择的其他路径逐级检查，避免 cd 跟随链接。
function enterDirectory(source: string) {
    const parts = source.split('/').filter(Boolean)
    if (!source.startsWith('/') || /[\0\r\n]/.test(source) || parts.some((part) => part === '.' || part === '..')) {
        throw new Error('BackupInvalidPath')
    }
    const root = parts[0] === 'sdcard' ? '/' + parts.shift() : '/'
    const children = parts.map((part) => quote('./' + part)).join(' ')
    const enter = children ? `for dir in ${children}; do [ ! -L "$dir" ] && cd "$dir" || exit 1; done; ` : ''
    return `cd ${root} || exit 1; ${enter}[ -r . ] && [ -x . ] || exit 1; `
}

/** adbkit shell 没有远端退出码。只有成功标记完整到达才接受结果，取消时关闭该命令的独立连接。 */
async function readDirectoryCommand(
    device: Device,
    path: string,
    command: string,
    signal?: AbortSignal,
    failure = 'BackupScanFailed',
) {
    const script = enterDirectory(path) + command + " && printf 'DONE'"
    return cancellable(signal, async () => {
        const stream = await device.shell(script)
        const abort = () => stream.destroy()
        signal?.addEventListener('abort', abort, {once: true})
        try {
            signal?.throwIfAborted()
            const bytes = await buffer(stream)
            signal?.throwIfAborted()
            const output = new TextDecoder('utf-8', {fatal: true}).decode(bytes)
            if (!output.endsWith('DONE')) throw new Error(`${failure}: ${path}`)
            return output.slice(0, -4)
        } finally {
            signal?.removeEventListener('abort', abort)
            stream.destroy()
        }
    })
}

/** 实际枚举目录，避免仅通过目录权限位推断 Android 存储访问权限。 */
export async function checkBackupDirectory(device: Device, source: string) {
    const output = await readDirectoryCommand(device, source, 'ls -a . >/dev/null')
    if (output) throw new Error(`BackupScanFailed: ${source}`)
}

// stat 在设备上读取完整长度，绕过旧版 ADB 的 32 位截断。哈希从标准输入读，输出不带用户文件名。
const metadataCommand = `do
    [ ! -L "$p" ] || exit 1
    before=$(stat -c '%i:%s:%Y:%Z' "$p") || exit 1
    if [ -d "$p" ]; then
        hash=directory
    elif [ -f "$p" ]; then
        sum=$(sha256sum < "$p") || exit 1
        hash=\${sum%% *}
    else
        exit 1
    fi
    [ ! -L "$p" ] && [ "$before" = "$(stat -c '%i:%s:%Y:%Z' "$p")" ] || exit 1
    printf '%s:%s\\n' "$before" "$hash"
done`

function parseEntry(path: string, line: string): BackupEntry {
    const match = /^\d+:(\d+):(-?\d+):-?\d+:(directory|[0-9a-fA-F]{64})$/.exec(line)
    if (!match) throw new Error(`BackupInvalidMetadata: ${path}`)
    const size = Number(match[1])
    const mtime = Number(match[2]) * 1000
    if (!Number.isSafeInteger(size) || !Number.isSafeInteger(mtime)) throw new Error(`BackupInvalidMetadata: ${path}`)
    if (match[3] === 'directory') return {path, size: 0, mtime, hash: '', directory: true}
    return {path, size, mtime, hash: match[3].toLowerCase(), version: line.slice(0, line.lastIndexOf(':'))}
}

/** 以源目录为根返回相对路径，空子目录也入清单。任何子树读取失败都拒绝整份扫描结果。 */
export async function scanBackupDirectory(device: Device, source: string, signal: AbortSignal): Promise<BackupEntry[]> {
    const entries: BackupEntry[] = []
    const pending = ['']
    const root = source.replace(/\/+$/, '') || source
    while (pending.length) {
        signal.throwIfAborted()
        const relative = pending.pop()!
        const path = relative ? root + '/' + relative : root
        // NUL 分隔避免空格、引号、换行或通配符改变记录边界。find 默认不跟随符号链接。
        const listing = await readDirectoryCommand(device, path, 'find . -maxdepth 1 -print0', signal)
        const names = listing.split('\0')
        if (names.shift() !== '.' || names.pop() !== '') throw new Error(`BackupScanFailed: ${path}`)
        // 小批量提交，限制单次 adb shell 请求长度，减少每个文件单独创建连接的开销。
        for (let index = 0; index < names.length; index += 8) {
            const batch = names.slice(index, index + 8)
            for (const name of batch) {
                // 隔离文件须由上次提交的清单恢复，避免新清单误收或漏掉该文件。
                if (isolatedName.test(name.slice(2))) throw new Error(`BackupCleanupPending: ${path}`)
                if (!/^\.\/[^/\\\x00-\x1f]+$/.test(name) || name === './.' || name === './..') {
                    throw new Error(`BackupInvalidPath: ${path}`)
                }
            }
            const command = `for p in ${batch.map(quote).join(' ')}; ${metadataCommand}`
            const output = await readDirectoryCommand(device, path, command, signal)
            const lines = output.split(/\r?\n/)
            if (lines.pop() !== '' || lines.length !== batch.length) throw new Error(`BackupScanFailed: ${path}`)
            for (const [i, name] of batch.entries()) {
                const item = parseEntry((relative ? relative + '/' : '') + name.slice(2), lines[i])
                entries.push(item)
                if (item.directory) pending.push(item.path)
            }
        }
    }
    signal.throwIfAborted()
    return entries
}

const validPart = (part: string) =>
    !!part && part !== '.' && part !== '..' && !/[\\\x00-\x1f]/.test(part) && !isolatedName.test(part)

function cleanupTarget(source: string, entry: BackupEntry, runId: string) {
    if (
        typeof source !== 'string' ||
        !source.startsWith('/') ||
        /^\/(?:sdcard|storage(?:\/emulated(?:\/\d+)?|\/[^/]+)?|mnt\/sdcard)?$/i.test(source) ||
        !source.slice(1).split('/').every(validPart) ||
        typeof entry?.path !== 'string' ||
        !entry.path.split('/').every(validPart) ||
        typeof runId !== 'string' ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(runId)
    )
        throw new Error('BackupInvalidPath')

    const version = typeof entry.version === 'string' && /^([1-9]\d*):(\d+):(-?\d+):(-?\d+)$/.exec(entry.version)
    if (
        !version ||
        (entry.directory !== undefined && entry.directory !== false) ||
        !Number.isSafeInteger(entry.size) ||
        entry.size < 0 ||
        entry.size !== Number(version[2]) ||
        !Number.isSafeInteger(entry.mtime) ||
        entry.mtime !== Number(version[3]) * 1000 ||
        typeof entry.hash !== 'string' ||
        !/^[0-9a-f]{64}$/.test(entry.hash)
    )
        throw new Error('BackupInvalidManifest')
    const parts = entry.path.split('/')
    const name = parts.pop()!
    const key = createHash('sha256')
        .update(JSON.stringify([runId, source, entry.path, entry.version, entry.hash]))
        .digest('hex')
    return {
        directory: [source, ...parts].join('/'),
        name: './' + name,
        isolated: './.linkandroid-move-' + key + '.part',
        fingerprint: version.slice(1, 4).join(':'),
        version: version[0],
        hash: entry.hash,
    }
}

/** 只清理已提交清单中的单个文件。隔离路径绑定运行与原始版本，中断重试优先处理该路径。 */
export async function removeBackupEntry(
    device: Pick<DeviceClient, 'shell' | 'getProperties'>,
    serial: string,
    source: string,
    entry: BackupEntry,
    runId: string,
    signal: AbortSignal,
): Promise<'removed' | 'missing' | 'changed'> {
    signal.throwIfAborted()
    const target = cleanupTarget(source, entry, runId)
    if (typeof serial !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(serial) || !isPhysicalSerial(serial)) {
        throw new Error('BackupIdentityMismatch')
    }
    const properties = await cancellable<Record<string, string>>(signal, () => device.getProperties())
    const key = serialProperty(properties)
    if (!key || properties[key].trim() !== serial) throw new Error('BackupIdentityMismatch')

    // 每个独立命令在手机上再确认序号。重命名会更新 ctime，隔离后以 inode、长度、
    // mtime 和内容识别同一对象，哈希前后仍要求四项完整指纹稳定。
    const guard = `
        [ "$(getprop ${key})" = ${quote(serial)} ] || { printf 'identityDONE'; exit 1; }
        original=${quote(target.name)}
        isolated=${quote(target.isolated)}
        present() { [ -L "$1" ] || [ -e "$1" ]; }
        version() { stat -c '%i:%s:%Y:%Z' "$1"; }
        verify() {
            [ ! -L "$1" ] && [ -f "$1" ] || return 1
            before=$(version "$1") || return 1
            [ "\${before%:*}" = ${quote(target.fingerprint)} ] || return 1
            if [ "$1" = "$original" ]; then
                [ "$before" = ${quote(target.version)} ] || return 1
            fi
            exec 3< "$1" || return 1
            opened=$(stat -L -c '%i:%s:%Y:%Z' /proc/$$/fd/3) || exit 1
            [ "$opened" = "$before" ] || return 1
            sum=$(sha256sum <&3) || exit 1
            [ "\${sum%% *}" = ${quote(target.hash)} ] || return 1
            [ "$(stat -L -c '%i:%s:%Y:%Z' /proc/$$/fd/3)" = "$before" ] &&
                [ ! -L "$1" ] && [ "$(version "$1")" = "$before" ]
        }
    `
    const run = async (command: string) => {
        const outcome = await readDirectoryCommand(
            device,
            target.directory,
            guard + command,
            signal,
            'BackupCleanupPending',
        )
        if (outcome === 'identity') throw new Error('BackupIdentityMismatch')
        return outcome
    }

    // -n 防止覆盖，-T 防止把源文件移入同名目录。缺少这些选项时拒绝清理。
    const prepared = await run(`
        if present "$isolated"; then
            printf staged
        elif ! present "$original"; then
            ls -a . >/dev/null && printf missing
        elif ! verify "$original"; then
            printf changed
        else
            mv -nT "$original" "$isolated" || exit 1
            if ! verify "$isolated"; then
                if ! present "$original" && [ ! -L "$isolated" ] && [ -f "$isolated" ]; then
                    mv -nT "$isolated" "$original" || exit 1
                fi
                present "$isolated" && exit 1
                printf changed
            else
                printf staged
            fi
        fi`)
    if (prepared === 'missing' || prepared === 'changed') return prepared
    if (prepared !== 'staged') throw new Error('BackupCleanupPending')

    // 进入最终命令前仍可取消，已隔离文件留给同一 runId 重试。始终只移除隔离名。
    signal.throwIfAborted()
    const result = await run(`
        verify "$isolated" || exit 1
        rm "$isolated" && printf removed`)
    if (result !== 'removed') throw new Error('BackupCleanupPending')
    return 'removed'
}
