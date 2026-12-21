import {Adb} from '@devicefarmer/adbkit'
import Client from '@devicefarmer/adbkit/dist/src/adb/client'
import dayjs from 'dayjs'
import {ipcRenderer} from 'electron'
import {buffer} from 'node:stream/consumers'
import {resolveAdbBin} from '../../lib/env'
import {FileUtil} from '../../lib/util'
import {Apps} from '../app'
import {validateScreenshot} from '../app/lib/screenshot'
import Record from './record'
import {downloadFile, type TransferOptions} from './download'
import {deviceFileError} from './fileError'
import {openUploadedFileOnDevice} from './openUploadedFile'
import {quoteDevicePath, uploadFile} from './upload'
import {runFileOperation, type FileOperation, type FileOperationOptions} from './fileOperation'
import {previewFile} from './preview'
import {checkBackupDirectory, readBackupSerial, removeBackupEntry, scanBackupDirectory} from './backup'
import type {BackupEntry} from '../../../src/types/Backup'
import {startPair} from './pair'
import {existingWirelessTarget} from './wireless'
import {tailscaleDevices} from './tailscale'
import {isMumuInstalled, launchMumu, mumuInstances} from './mumu'

let client = null
let activeScannerCallbackId: string | null = null
window.addEventListener('beforeunload', () => {
    // destroy()
})

const destroy = () => {
    if (client) {
        client.kill()
        client = null
    }
}

export const getBinPath = async (): Promise<string> => {
    return resolveAdbBin()
}

const getClient = async (): Promise<Client> => {
    if (!client) {
        client = Adb.createClient({
            bin: await getBinPath(),
        })
    }
    return client
}

const adbShell = async (args: string[], deviceId?: string) => {
    const controller = await spawnShell(args, {}, deviceId)
    return await controller.result()
}

const spawnShell = async (
    args: string[],
    option?: {
        stdout?: (data: string, process: any) => void
        stderr?: (data: string, process: any) => void
        success?: (process: any) => void
        error?: (msg: string, exitCode: number, process: any) => void
        successExitCodes?: number[]
    } | null,
    deviceId?: string,
) => {
    const adbPath = await getBinPath()
    if (deviceId) {
        args = ['-s', deviceId, ...args]
    }
    return await Apps.spawnShell([adbPath, ...args], {
        ...option,
        shell: false,
    })
}

const devices = async () => {
    const rows = await (await getClient()).listDevicesWithPaths()
    // 无线连接通常没有 usb 路径，adbkit 按固定列拆分会把 device: 当成 model:。
    return rows.map((row) => {
        const fields = [row.path, row.product, row.model, row.device, row.transportId]
        const field = (prefix: string) => fields.find((value) => value?.startsWith(prefix))
        return {
            ...row,
            path: field('usb:'),
            product: field('product:'),
            model: field('model:'),
            device: field('device:'),
            transportId: field('transport_id:'),
        }
    })
}

const shell = async (id: string, command: string) => {
    const client = await getClient()
    const res = await client.getDevice(id).shell(command).then(Adb.util.readAll)
    return res.toString()
}

const connect = async (host: string, port = 5555, pairedGuid?: string, cancelled?: () => boolean) => {
    const target = `${host}:${port}`
    const existing = await existingWirelessTarget(await getBinPath(), target, {pairedGuid})
    if (existing) return existing
    if (cancelled?.()) throw new Error('Connection cancelled')
    await (await getClient()).connect(host, port)
    return target
}

const disconnect = async (host: string, port?: number) => {
    await (await getClient()).disconnect(host, port)
}

const getDeviceIP = async (id: string) => {
    try {
        const stdout = await adbShell(['-s', id, 'shell', 'ip', '-f', 'inet', 'addr', 'show', 'wlan0'])
        const reg = /inet ([0-9.]+)\/\d+/
        const match = stdout.toString().match(reg)
        const value = match[1]
        return value
    } catch (error) {
        console.warn('adb.getDeviceIP.error', error.message)
    }
    return null
}

const tcpip = async (id, port = 5555) => {
    return (await getClient()).getDevice(id).tcpip(port)
}

const usb = async (id) => {
    return (await getClient()).getDevice(id).usb()
}

const screencap = async (deviceId: string): Promise<string> => {
    const device = (await getClient()).getDevice(deviceId)
    const png = await buffer(await device.screencap())
    validateScreenshot(png)
    return png.toString('base64')
}

// Device screen recording lives in ./record: it picks the AOSP screenrecord
// command and falls back to the bundled scrcpy recorder when a ROM drops it
const screenrecord = Record.screenrecord

const install = async (id: string, path: string) => {
    return (await getClient()).getDevice(id).install(path)
}

const uninstall = async (id: string, pkg: string) => {
    return (await getClient()).getDevice(id).uninstall(pkg)
}

const isInstalled = async (id: string, pkg: string) => {
    return (await getClient()).getDevice(id).isInstalled(pkg)
}

const version = async () => {
    return (await getClient()).version()
}

const watch = async (callback: Function) => {
    const tracker = await (await getClient()).trackDevices()
    tracker.on('add', async (device) => {
        callback('add', device)
    })
    // 同一序列号从 unauthorized 变成 device 时 adbkit 仅报告 change。
    tracker.on('change', (device) => {
        callback('change', device)
    })
    tracker.on('remove', (device) => {
        callback('remove', device)
    })
    tracker.on('end', (ret) => {
        callback('end', ret)
    })
    tracker.on('error', (err) => {
        callback('error', err)
    })
    const close = () => tracker.end()
    return close
}

const fileList = async (id: string, filePath: string) => {
    try {
        const value = await (await getClient()).getDevice(id).readdir(filePath)
        return value.map((item) => ({
            ...item,
            id: [filePath, item.name].join('/'),
            type: item.isFile() ? 'file' : 'directory',
            name: item.name,
            size: FileUtil.formatSize(item.size),
            sizeBytes: item.size,
            updateTime: dayjs(item.mtimeMs).format('YYYY-MM-DD HH:mm:ss'),
        }))
    } catch (error: any) {
        console.error('adb.fileList.error', error.message)
        // Let the renderer report the real reason instead of showing an empty folder
        throw error
    }
}

// 一次检查覆盖当前目录和所有子项。用 NUL 分隔带状态的名称，截断时回退到权限位。
const fileRestrictions = async (id: string, folder: string) => {
    if (!folder.startsWith('/') || folder.includes('\0')) return null
    const result = await shell(
        id,
        `
        dir=${quoteDevicePath(folder)}
        [ -d "$dir" ] || { printf unavailable; exit 1; }
        cd "$dir" 2>/dev/null || { printf denied; exit 1; }
        [ -r . ] && [ -x . ] || { printf denied; exit 1; }
        if [ -w . ]; then printf 'ready\\000'; else printf 'readonly\\000'; fi
        for item in ./* ./.[!.]* ./..?*; do
            [ -e "$item" ] || [ -L "$item" ] || continue
            if [ ! -r "$item" ] || { [ -d "$item" ] && [ ! -x "$item" ]; }; then
                printf 'D%s\\000' "\${item#./}"
            elif [ ! -w "$item" ]; then
                printf 'R%s\\000' "\${item#./}"
            fi
        done
        printf done
    `,
    )
    const status = result.trim()
    if (status === 'denied' || status === 'unavailable') return status
    const fields = result.split('\0')
    const header = fields.shift()
    if ((header !== 'ready' && header !== 'readonly') || fields.pop() !== 'done') return null
    const restricted: string[] = []
    const readOnly: string[] = []
    for (const field of fields) {
        if (!/^[DR][\s\S]/.test(field)) return null
        if (field[0] === 'D') restricted.push(field.slice(1))
        else readOnly.push(field.slice(1))
    }
    return {restricted, readOnly, folderReadOnly: header === 'readonly'}
}

// 仅创建当前层。已存在的普通目录交给传输中心询问，拒绝同名链接和文件。
const createUploadFolder = async (id: string, path: string) => {
    if (
        !path.startsWith('/') ||
        /[\0\r\n]/.test(path) ||
        path
            .slice(1)
            .split('/')
            .some((part) => !part || part === '.' || part === '..')
    )
        throw new Error('UploadInvalidTarget')
    const result = (
        await shell(
            id,
            `
        target=${quoteDevicePath(path)}
        if [ -L "$target" ]; then printf invalid
        elif [ -d "$target" ]; then printf exists
        elif [ -e "$target" ]; then printf invalid
        elif mkdir "$target" 2>&1; then printf created
        fi
    `,
        )
    ).trim()
    if (result === 'created' || result === 'exists') return result
    throw new Error(deviceFileError(result) || (result === 'invalid' ? 'UploadInvalidTarget' : 'FileOperationFailed'))
}

const filePush = async (id: string, localPath: string, devicePath: string, options?: TransferOptions | null) => {
    const device = (await getClient()).getDevice(id)
    return uploadFile(device, localPath, devicePath, (command) => shell(id, command), options)
}

const filePull = async (id: string, devicePath: string, localPath: string, option?: TransferOptions | null) => {
    const device = (await getClient()).getDevice(id)
    return downloadFile(device, devicePath, localPath, option)
}

// 只读链接本身，保留相对路径与首尾空格。成功标记用于区分设备端错误文本。
const fileLinkTarget = async (id: string, path: string) => {
    if (!path.startsWith('/') || path.includes('\0')) throw new Error('InvalidPath')
    const output = await shell(id, `readlink ${quoteDevicePath(path)} && echo link-read`)
    const suffix = /\r?\nlink-read\r?\n$/
    if (!suffix.test(output)) throw new Error('LinkReadFailed')
    return output.replace(suffix, '')
}

const filePreview = async (id: string, devicePath: string, options: {signal: AbortSignal}) => {
    const device = (await getClient()).getDevice(id)
    return previewFile(device, devicePath, options.signal)
}

const backupSerial = async (id: string) => readBackupSerial((await getClient()).getDevice(id))

const backupCheck = async (id: string, source: string) => checkBackupDirectory((await getClient()).getDevice(id), source)

const backupScan = async (id: string, source: string, signal: AbortSignal) =>
    scanBackupDirectory((await getClient()).getDevice(id), source, signal)

const backupRemove = async (
    id: string,
    serial: string,
    source: string,
    entry: BackupEntry,
    runId: string,
    signal: AbortSignal,
) => {
    if (typeof id !== 'string' || !id.trim() || /[\x00-\x1f]/.test(id)) throw new Error('BackupIdentityMismatch')
    return removeBackupEntry((await getClient()).getDevice(id), serial, source, entry, runId, signal)
}

const fileOperation = (
    id: string,
    operation: FileOperation,
    source: string,
    target: string,
    options?: FileOperationOptions,
) => runFileOperation((command) => shell(id, command), operation, source, target, options)

const openUploadedFile = (id: string, path: string) => openUploadedFileOnDevice((command) => shell(id, command), path)

const fileDelete = async (id: string, devicePath: string) => {
    await adbShell(['-s', id, 'shell', 'rm', '-rf', `${devicePath}`])
}

const listApps = async (id: string) => {
    const res = await shell(id, 'pm list packages -3')
    const records = res
        .split('\n')
        .filter((item) => item)
        .map((item) => item.replace('package:', ''))
        .map((item) => ({
            id: item,
            name: item,
        }))
    return records
}

const info = async (id: string) => {
    const result = {}
    // get android version : adb shell getprop ro.build.version.release
    result['version'] = parseInt(await shell(id, 'getprop ro.build.version.release'))
    return result
}

const pair = async (
    host: string,
    pairingCode: string,
    option?: {
        success?: (data: any) => void
        error?: (msg: string) => void
    },
) => {
    return startPair(await getBinPath(), host, pairingCode, option)
}

const scannerConnect = async (
    code: string,
    onStatus?: (status: string, error?: string) => void,
    serviceName?: string,
) => {
    const callbackId = Math.random().toString(36).substring(2)
    activeScannerCallbackId = callbackId
    const channelName = `adb-scanner-status-${callbackId}`
    const statusListener = (_event: unknown, data: {status: string; error?: string}) => {
        try {
            onStatus?.(data.status, data.error)
        } catch {
            console.error('[Render] adb scanner STATUS_CALLBACK_FAILED')
        }
    }
    ipcRenderer.on(channelName, statusListener)
    try {
        const result = await ipcRenderer.invoke('adb:scannerConnect', code, callbackId, serviceName)
        // 等待已经发送的状态事件到达，再移除本次监听器。
        await new Promise((resolve) => setTimeout(resolve, 100))
        return result
    } catch {
        throw new Error('Scanner IPC failed')
    } finally {
        ipcRenderer.removeListener(channelName, statusListener)
        if (activeScannerCallbackId === callbackId) activeScannerCallbackId = null
    }
}

const scannerCancel = async () => {
    if (!activeScannerCallbackId) return {success: true}
    return await ipcRenderer.invoke('adb:scannerCancel', activeScannerCallbackId)
}

export default {
    tailscaleDevices,
    isMumuInstalled,
    mumuInstances,
    launchMumu,
    getBinPath,
    spawnShell,
    devices,
    shell,
    connect,
    disconnect,
    getDeviceIP,
    tcpip,
    usb,
    screencap,
    screenrecord,
    install,
    uninstall,
    isInstalled,
    version,
    watch,
    fileList,
    fileRestrictions,
    fileLinkTarget,
    fileOperation,
    openUploadedFile,
    createUploadFolder,
    filePush,
    filePull,
    filePreview,
    backupSerial,
    backupCheck,
    backupScan,
    backupRemove,
    fileDelete,
    listApps,
    info,
    pair,
    scannerConnect,
    scannerCancel,
}

export const ADB = {
    getBinPath,
}
