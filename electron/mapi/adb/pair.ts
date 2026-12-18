import {spawn} from 'node:child_process'

type PairCallbacks = {
    success?: (data: {message: string}) => void
    error?: (message: string) => void
}

/**
 * 配对码只作为 ADB 参数传入，绕开记录完整命令行的通用日志。
 * 等待 close 收齐两个输出流，兼容调用者使用回调或控制器 result()。
 */
export function startPair(adbPath: string, host: string, code: string, callbacks?: PairCallbacks) {
    const redact = (text: string) => {
        const safe = text.replace(/WIFI:T:ADB;[^\r\n]*/gi, '[QR]')
        return code ? safe.split(code).join('******') : safe
    }
    const child = (() => {
        try {
            return spawn(adbPath, ['pair', host, code], {windowsHide: true})
        } catch (error) {
            // 同步启动异常也可能携带原始参数，不能把错误对象直接抛给调用方。
            throw new Error(redact(error instanceof Error ? error.message : String(error)))
        }
    })()
    let stdout = ''
    let stderr = ''
    let running = true
    child.stdout.on('data', (chunk) => (stdout += chunk.toString()))
    child.stderr.on('data', (chunk) => (stderr += chunk.toString()))

    // 回调调用者可以只持有 stop，不消费 result()，因此只在读取结果时抛出失败。
    let cancelled = false
    const completion = new Promise<{ok: boolean; message: string}>((resolve) => {
        const finish = (ok: boolean, text: string) => {
            if (!running) return
            running = false
            const message = redact(text)
            resolve({ok, message})
            if (ok) callbacks?.success?.({message})
            else callbacks?.error?.(message)
        }
        child.once('error', (error) => finish(false, error.message))
        child.once('close', (exitCode) => {
            if (cancelled) return finish(false, 'Pairing cancelled')
            const output = [stdout, stderr].filter(Boolean).join('\n').trim()
            const paired = exitCode === 0 && /^Successfully paired\b/im.test(output)
            finish(paired, output || `ADB pair failed (${exitCode})`)
        })
    })
    return {
        stop: () => {
            if (!running || cancelled) return
            cancelled = true
            child.kill()
        },
        isRunning: () => running,
        send: (data: string) => {
            if (running) child.stdin.write(data)
        },
        result: async () => {
            const {ok, message} = await completion
            if (!ok) throw new Error(message)
            return message
        },
    }
}
