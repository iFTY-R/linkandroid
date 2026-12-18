import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {bluetoothScript} from './native'

export type BluetoothCandidate = {id: string; name: string; paired: boolean}
export type AudioOperation = 'scan' | 'pair' | 'open'
export type AudioEvent =
    | {type: 'service'; state: 'running' | 'missing' | 'stopped'}
    | {type: 'devices'; items: BluetoothCandidate[]; incomplete: boolean}
    | {type: 'paired' | 'opened'}
    | {type: 'error'; reason: string}

let stopCurrent: (() => void) | undefined
window.addEventListener('beforeunload', () => stopCurrent?.())

/** 主窗口同时维护一个 Windows 接收端。连接建立后保留管道，停止时先让原生端释放 WinRT 对象。 */
function start(action: AudioOperation, id: string, notify: (event: AudioEvent) => void) {
    stopCurrent?.()
    if (process.platform !== 'win32') {
        notify({type: 'error', reason: 'unsupported'})
        return
    }
    const binary = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
    const child = spawn(binary, ['-NoProfile', '-NonInteractive', '-Mta', '-Command', bluetoothScript], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
    })
    const lines = createInterface({input: child.stdout})
    let polling: ReturnType<typeof setInterval> | undefined
    const timeout = setTimeout(() => fail('timeout'), action === 'pair' ? 90000 : 30000)

    function kill() {
        if (child.pid && child.exitCode === null && !child.killed) child.kill()
    }
    function stop(graceful = false) {
        if (stopCurrent !== stop) return
        stopCurrent = undefined
        lines.close()
        clearTimeout(timeout)
        clearInterval(polling)
        child.stdin.end()
        if (!polling && !graceful) return kill()
        const forceClose = setTimeout(kill, 1500)
        child.once('close', () => clearTimeout(forceClose))
    }
    function fail(reason: string) {
        if (stopCurrent !== stop) return
        stop()
        notify({type: 'error', reason})
    }
    stopCurrent = stop
    child.once('error', () => fail('component'))
    child.once('close', () => fail(polling ? 'disconnected' : 'component'))
    child.stdin.on('error', () => fail('disconnected'))
    child.stdout.on('error', () => fail('disconnected'))
    lines.on('line', (line) => {
        if (stopCurrent !== stop) return
        let event: AudioEvent
        try {
            event = JSON.parse(line)
        } catch {
            return fail('component')
        }
        if (event.type === 'opened') {
            clearTimeout(timeout)
            polling = setInterval(() => child.stdin.write('poll\n'), 2000)
        } else if (event.type !== 'service') {
            stop(true)
        }
        notify(event)
    })
    child.stdin.write(JSON.stringify({action, id}) + '\n')
}

export default {start, stop: () => stopCurrent?.()}
