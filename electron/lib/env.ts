import {execFileSync, execSync} from 'child_process'
import {resolve} from 'node:path'
import fs from 'node:fs'
import os from 'os'
import {Log} from '../mapi/log'
import FileIndex from '../mapi/file'

export const isPackaged = ['true'].includes(process.env.IS_PACKAGED)

export const isDev = !isPackaged

export const isWin = process.platform === 'win32'

export const isMac = process.platform === 'darwin'

export const isLinux = process.platform === 'linux'

export const isMain = process.type === 'browser'

export const isRender = process.type === 'renderer'

export const platformName = (): 'win' | 'osx' | 'linux' | null => {
    if (isWin) return 'win'
    if (isMac) return 'osx'
    if (isLinux) return 'linux'
    return null
}

export const memoryInfo = () => {
    return {
        total: os.totalmem(),
        free: os.freemem(),
    }
}

const tryFirst = (functionList: (() => any)[]) => {
    for (const fun of functionList) {
        try {
            return fun()
        } catch (e) {}
    }
    return null
}

let platformVersionCache: string | null = null
export const platformVersion = () => {
    if (null === platformVersionCache) {
        const functionList: any[] = []
        if (isWin) {
            // 直接获取系统版本，避免启动时调用可选的 WMIC 或将 ReleaseId 当作版本号。
            functionList.push(() => os.release())
        } else if (isMac) {
            functionList.push(() => execSync('sw_vers -productVersion').toString().trim())
        } else if (isLinux) {
            functionList.push(() =>
                execSync('cat /etc/os-release | grep VERSION_ID').toString().split('=')[1].trim().replace(/"/g, ''),
            )
        }
        platformVersionCache = tryFirst(functionList)
        if (!platformVersionCache) {
            Log.error('env.platformVersion.error')
            platformVersionCache = '0.0.0'
        }
    }
    return platformVersionCache
}

export const platformArch = (): 'x86' | 'arm64' | null => {
    switch (os.arch()) {
        case 'x64':
            return 'x86'
        case 'arm64':
            return 'arm64'
    }
    return null
}

let platformUUIDCache: string | null = null
export const platformUUID = () => {
    if (null === platformUUIDCache) {
        const functionList: any[] = []
        if (isWin) {
            // 沿用 Win32_ComputerSystemProduct 的设备标识。捕获子进程输出，避免系统编码的报错写入 UTF-8 终端。
            functionList.push(() =>
                execFileSync(
                    'powershell.exe',
                    [
                        '-NoProfile',
                        '-NonInteractive',
                        '-Command',
                        '(Get-CimInstance -ClassName Win32_ComputerSystemProduct -ErrorAction Stop).UUID',
                    ],
                    {encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: 'pipe'},
                ).trim(),
            )
        } else if (isMac) {
            functionList.push(() =>
                execSync('system_profiler SPHardwareDataType | grep UUID').toString().split(': ')[1].trim(),
            )
        } else if (isLinux) {
            functionList.push(() => execSync('cat /var/lib/dbus/machine-id').toString().trim().toUpperCase())
        }
        platformUUIDCache = tryFirst(functionList)
        if (!platformUUIDCache) {
            Log.error('env.platformUUID.error')
            platformUUIDCache = '000000'
        }
    }
    return platformUUIDCache
}

export const buildResolve = (value: string): string => {
    return resolve(`electron/resources/build/${value}`)
}

export const binResolve = (value: string): string => {
    return resolve(process.resourcesPath, 'bin', value)
}

export const extraResolve = (filePath: string): string => {
    const basePath = isPackaged ? process.resourcesPath : 'electron/resources'
    return resolve(basePath, 'extra', filePath)
}

export const extraResolveWithPlatform = (filePath: string): string => {
    const dir = [platformName(), platformArch()].join('-')
    const p = [dir, filePath].join('/')
    return extraResolve(p)
}

/**
 * Dev mode: resolve a file path from the sibling `linkandroid-scrcpy-pro` project.
 * Returns `null` if not in dev mode, the directory doesn't exist, or the file doesn't exist.
 *
 * Usage:
 *   const adb = devProResolve('app/deps/work/install/adb-macos/adb')
 *   if (adb) { ... }
 */
export const devProResolve = (relativePath: string): string | null => {
    if (!isDev) return null
    const proDir = resolve('../linkandroid-scrcpy-pro')
    if (!fs.existsSync(proDir)) return null
    const fullPath = resolve(proDir, relativePath)
    return fs.existsSync(fullPath) ? fullPath : null
}

/**
 * 同级开发项目中的 adb-macos 只适用于 macOS，其他平台使用自己的资源。
 */
export const resolveAdbBin = (): string => {
    return (isMac && devProResolve('app/deps/work/install/adb-macos/adb')) || extraResolveBin('scrcpy/adb')
}

export const extraResolveBin = (filePath: string): string => {
    if (isWin) {
        if (!filePath.endsWith('.exe')) {
            filePath += '.exe'
        }
    }
    const dir = [platformName(), platformArch()].join('-')
    const p = [dir, filePath].join('/')
    const binaryPath = extraResolve(p)
    if (!fs.existsSync(binaryPath)) {
        throw new Error(`Binary file not found: ${binaryPath}`)
    }
    return binaryPath
}
