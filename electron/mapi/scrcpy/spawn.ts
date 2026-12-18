import fs from 'node:fs'
import {join} from 'node:path'
import {devProResolve, extraResolveWithPlatform, isWin, resolveAdbBin} from '../../lib/env'
import {Apps} from '../app'
import {Log} from '../log'
import {startWindowsRecorder} from './recorderWindows'

// 诊断保留缺失文件的预期路径。null 表示没有普通文件，0 表示空文件。
const inspectFile = (path: string) => {
    try {
        const stat = fs.statSync(path, {throwIfNoEntry: false})
        return {path, size: stat?.isFile() ? stat.size : null}
    } catch (error) {
        return {path, size: null, error: String(error)}
    }
}

/** 投屏、录屏和诊断共用同一套选源规则，禁止单独回退服务端。 */
export const getResources = async () => {
    const binary = isWin ? 'scrcpy.exe' : 'scrcpy'
    const font = inspectFile(extraResolveWithPlatform('scrcpy/font.ttf'))
    const proDir = devProResolve('.')
    const client = inspectFile(extraResolveWithPlatform('scrcpy/' + binary))
    const server = inspectFile(extraResolveWithPlatform('scrcpy/scrcpy-server'))
    if (proDir) {
        let proClient = inspectFile(join(proDir, 'x/app', binary))
        if (isWin && !proClient.size) {
            const legacyClient = inspectFile(join(proDir, 'x/app/scrcpy'))
            if (legacyClient.size) proClient = legacyClient
        }
        const proServer = inspectFile(join(proDir, 'x/server/scrcpy-server'))
        // 两套资源都不完整时仍保留可用的客户端，供 OTG、版本查询等独立命令使用。
        if (proClient.size && (proServer.size || !client.size || !server.size)) {
            return {client: proClient, server: proServer, font}
        }
    }
    return {client, server, font}
}

const requireFile = (file: ReturnType<typeof inspectFile>) => {
    if (file.error) throw new Error(file.error)
    if (file.size === null) throw new Error(`Binary file not found: ${file.path}`)
    if (!file.size) throw new Error(`Empty file: ${file.path}`)
    return file.path
}

export const getBinPath = async (): Promise<string> => {
    return requireFile((await getResources()).client)
}

/** 后台录制和普通投屏共用相同的客户端、服务端及 ADB 路径。 */
const launchResources = async (args: string[]) => {
    const {client, server, font} = await getResources()
    const binary = requireFile(client)
    const clientOnly = args.some((arg) => ['--otg', '--version', '-v', '--help', '-h'].includes(arg))
    if (!clientOnly) requireFile(server)
    const env = {
        ADB: resolveAdbBin(),
        SCRCPY_FONT_PATH: font.path,
        SCRCPY_ICON_ROOT_PATH: extraResolveWithPlatform('scrcpy'),
        SCRCPY_SERVER_PATH: server.path,
    }
    return {binary, env}
}

export const spawnShell = async (
    args: string[],
    option: {
        stdout?: (data: string, process: any) => void
        stderr?: (data: string, process: any) => void
        success?: (process: any) => void
        error?: (msg: string, exitCode: number, process: any) => void
        cwd?: string
        outputEncoding?: string
        env?: Record<string, any>
        maxLogLines?: number
        successExitCodes?: number[]
    } | null = null,
) => {
    option = Object.assign(
        {
            env: {},
            args: [],
            maxLogLines: 0,
        },
        option,
    )

    const {binary, env} = await launchResources(args)
    option.env = {...option.env, ...env}
    Log.info('Scrcpy.spawnShell', [binary, ...args].join(' '))
    return await Apps.spawnShell([binary, ...args], {
        ...option,
        shell: false,
    })
}

/** 只有 Windows 后台录制需要隔离的控制台。 */
export async function spawnRecorder(
    args: string[],
    onError: (message: string) => void,
    onComplete: () => void,
) {
    if (isWin) {
        const {binary, env} = await launchResources(args)
        return startWindowsRecorder(binary, args, env, onError, onComplete)
    }
    let encoderError = ''
    return spawnShell(args, {
        successExitCodes: [0],
        stderr: (data) => {
            if (data.includes('Encoder failed') || data.includes('err=-38')) encoderError = data.trim()
        },
        success: onComplete,
        error: (message) => onError(encoderError || message),
    })
}
