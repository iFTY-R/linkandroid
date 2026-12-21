import {spawn, type ChildProcess} from 'node:child_process'
import {join} from 'node:path'
import {isPackaged, resolveAdbBin} from '../../lib/env'
import {AppEnv} from '../env'

// 使用随包的 UIAutomator。全局粘贴只允许在主屏持有焦点时执行，避免写入虚拟屏。
// 通过标准输入传递正文，避免进入进程参数和日志。不调用会自动安装输入法的回退路径。
const paste = `
import json, re, sys, time
import uiautomator2 as u2

serial, text = json.load(sys.stdin.buffer)
device = u2.connect(serial, timeout=5)
field = device(focused=True, displayId=0)

def main_focus():
    info = device.shell("dumpsys window displays").output
    display = re.search(r"mTopFocusedDisplayId\\s*[:=]\\s*(\\d+)", info)
    if display:
        return display[1] == "0" and field.exists
    # MuMu 和部分新版 Android 同时列出空闲虚拟屏，实际输入焦点由 InputDispatcher 报告。
    inputs = device.shell("dumpsys input").output
    display = re.search(r"(?m)^\\s*FocusedDisplayId\\s*[:=]\\s*(\\d+)\\s*$", inputs)
    if display:
        return display[1] == "0" and field.exists
    # 两个服务都没有报告当前屏幕时，仅允许明确的单屏设备。
    return set(re.findall(r"mDisplayId=(\\d+)", info)) == {"0"} and field.exists

if not main_focus():
    sys.exit(1)
previous = device.clipboard
try:
    device.clipboard = text
    if device.clipboard != text or not main_focus():
        sys.exit(1)
    if device.jsonrpc.pasteClipboard() is False:
        sys.exit(1)
    # 事件入队后等应用消费。无法回读时保留电脑端草稿，让用户确认手机上的结果。
    deadline = time.monotonic() + 1.2
    while time.monotonic() < deadline:
        time.sleep(0.08)
        if text in (device.jsonrpc.getText(field.selector) or ""):
            break
    else:
        sys.exit(1)
finally:
    if device.clipboard == text:
        device.clipboard = previous or ""
`

/** 同一主屏一次只提交一份文字。投屏结束时停止尚未完成的子进程。 */
export function createMirrorText(serial: string, current: () => boolean) {
    let pending: ChildProcess | undefined
    async function send(value: string) {
        if (!serial || !value || pending || !current()) return false
        const root = isPackaged ? process.resourcesPath : AppEnv.appRoot || process.env.APP_ROOT || process.cwd()
        const python = join(root, 'env/task/_aienv/Scripts/python.exe')
        const child = spawn(python, ['-X', 'utf8', '-c', paste], {
            env: {...process.env, ADBUTILS_ADB_PATH: resolveAdbBin()},
            windowsHide: true,
            shell: false,
            stdio: ['pipe', 'ignore', 'ignore'],
            timeout: 15000,
        })
        pending = child
        return new Promise<boolean>((resolve) => {
            const finish = (ok: boolean) => {
                if (pending === child) pending = undefined
                resolve(ok && current())
            }
            child.once('error', () => finish(false))
            child.once('close', (code) => finish(code === 0))
            child.stdin.once('error', () => child.kill())
            child.stdin.end(JSON.stringify([serial, value]))
        })
    }
    return {send, dispose: () => pending?.kill()}
}
