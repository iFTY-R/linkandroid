import {spawn} from 'node:child_process'
import {join} from 'node:path'

// Windows 上直接结束进程树会丢失 MKV 尚未写盘的数据。只给本次录屏创建的隐藏控制台发送 Ctrl+C。
// PowerShell 先让子进程继承可接收信号的状态，再让自己忽略信号，等 scrcpy 写完尾部后退出。
const recorderScript = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading.Tasks;

public static class RecorderConsole {
    [DllImport("kernel32.dll")] public static extern uint GetConsoleProcessList(uint[] ids, uint length);
    [DllImport("kernel32.dll")] public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool ignore);
    [DllImport("kernel32.dll")] public static extern bool GenerateConsoleCtrlEvent(uint signal, uint group);

    public static Task<string> ReadStop() {
        return Task.Run(() => Console.ReadLine());
    }
}
'@
$members = New-Object System.UInt32[] 2
if ([RecorderConsole]::GetConsoleProcessList($members, 2) -ne 1 -or $members[0] -ne $PID) {
    throw 'Recording requires a private console'
}
$config = ConvertFrom-Json -InputObject $env:LINKANDROID_RECORDER
Remove-Item Env:LINKANDROID_RECORDER
$info = New-Object System.Diagnostics.ProcessStartInfo
$info.FileName = $config.binary
$info.UseShellExecute = $false
$info.Arguments = $config.args
if (![RecorderConsole]::SetConsoleCtrlHandler([IntPtr]::Zero, $false)) { exit 1 }
$child = [System.Diagnostics.Process]::Start($info)
try {
    if (![RecorderConsole]::SetConsoleCtrlHandler([IntPtr]::Zero, $true)) { exit 1 }
    $stop = [RecorderConsole]::ReadStop()
    while (!$child.WaitForExit(40)) {
        if (!$stop.IsCompleted) { continue }
        if (![RecorderConsole]::GenerateConsoleCtrlEvent(0, 0)) { exit 1 }
        if (!$child.WaitForExit(3000)) { exit 1 }
        break
    }
    exit $child.ExitCode
} finally {
    if (!$child.HasExited) {
        $child.Kill()
        $child.WaitForExit()
    }
    $child.Dispose()
}
`

/** 每个录制控制器独占一条停止管道，父进程退出时 EOF 也会触发收尾。 */
export function startWindowsRecorder(
    binary: string,
    args: string[],
    env: Record<string, string>,
    onError: (message: string) => void,
    onComplete: () => void,
) {
    // 此处参数仅包含固定开关、设备序列号与文件名。用环境传递 Unicode，避免路径被脚本解析。
    if (args.some((arg) => /["\0\r\n]|\\$/.test(arg))) throw new Error('Invalid recording argument')
    const config = {binary, args: args.map((arg) => '"' + arg + '"').join(' ')}
    const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
    const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-Command', recorderScript], {
        windowsHide: true,
        env: {...process.env, ...env, LINKANDROID_RECORDER: JSON.stringify(config)},
    })
    let failure = ''
    child.stdout.resume()
    child.stderr.on('data', (data) => {
        failure = (failure + data.toString()).slice(-1000)
    })
    child.on('error', (error) => { failure = error.message })
    child.stdin.on('error', (error) => { failure = error.message })
    child.once('close', (code) => {
        if (code === 0) onComplete()
        else onError(failure.trim() || 'Recording process exited with code ' + code)
    })
    return {stop: () => child.stdin.end()}
}
