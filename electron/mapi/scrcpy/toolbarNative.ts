import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import type {MirrorRect} from '../../../src/types/Device'

// 在一个进程里读取物理屏幕坐标、核对所属进程并定向发送快捷键。只报告变化，避免拖动时反复启动脚本。
const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading.Tasks;

public static class MirrorToolbar {
    [StructLayout(LayoutKind.Sequential)]
    struct Rect {
        public int left, top, right, bottom;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct MonitorInfo {
        public int size;
        public Rect screen, work;
        public int flags;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo {
        public IntPtr exitStatus, peb, affinity, priority, pid, parent;
    }

    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int kind, out ProcessInfo info, int size, out int written);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint command);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint kind);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect rect);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attribute, out Rect rect, int size);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int message, IntPtr key, IntPtr flags);

    static IntPtr Parent(Process process) {
        ProcessInfo info;
        int written;
        int size = Marshal.SizeOf(typeof(ProcessInfo));
        if (NtQueryInformationProcess(process.Handle, 0, out info, size, out written) != 0 ||
            written < size || info.pid.ToInt64() != process.Id || info.parent == IntPtr.Zero)
            throw new InvalidOperationException();
        return info.parent;
    }

    static bool OwnedBy(IntPtr h, Process target) {
        int pid;
        return h != IntPtr.Zero && GetWindowThreadProcessId(h, out pid) != 0 && pid == target.Id && !target.HasExited;
    }

    // Bind the first independent foreground window for this scrcpy launch. Never migrate to another handle.
    static string Bounds(Process target, ref IntPtr window, IntPtr companion) {
        IntPtr h = GetForegroundWindow();
        // The editor may own keyboard focus. Only measure the already bound scrcpy window.
        if (companion != IntPtr.Zero && h == companion) h = window;
        if ((window != IntPtr.Zero && window != h) || !OwnedBy(h, target) || !IsWindowVisible(h) ||
            IsIconic(h) || GetAncestor(h, 2) != h || GetWindow(h, 4) != IntPtr.Zero) return "-";

        Rect rect;
        // DWMWA_EXTENDED_FRAME_BOUNDS excludes invisible resize margins.
        if (DwmGetWindowAttribute(h, 9, out rect, Marshal.SizeOf(typeof(Rect))) != 0 &&
            !GetWindowRect(h, out rect)) return "-";
        var monitor = new MonitorInfo {size = Marshal.SizeOf(typeof(MonitorInfo))};
        if (!GetMonitorInfo(MonitorFromWindow(h, 2), ref monitor)) return "-";
        Rect screen = monitor.screen;
        if (rect.left <= screen.left && rect.top <= screen.top &&
            rect.right >= screen.right && rect.bottom >= screen.bottom) return "-";
        if (rect.right <= rect.left || rect.bottom <= rect.top) return "-";
        window = h;
        return String.Format(System.Globalization.CultureInfo.InvariantCulture, "{0} {1} {2} {3}",
            rect.left, rect.top, rect.right-rect.left, rect.bottom-rect.top);
    }

    // Post only to the selected SDL window, even if another app steals focus mid-combination.
    static bool Key(IntPtr h, int code, bool up) {
        int key = code & 255;
        int flags = 1 | ((code >> 8) << 16);
        if (up) flags |= unchecked((int)0xC0000000);
        return PostMessage(h, up ? 0x101 : 0x100, new IntPtr(key), new IntPtr(flags));
    }

    static bool Invoke(Process target, IntPtr h, int[] modifiers, string action) {
        if (h == IntPtr.Zero || modifiers.Length == 0 || Bounds(target, ref h, IntPtr.Zero) == "-") return false;
        // Upper bytes: Windows scan code and extended bit. Low byte: virtual key.
        int command;
        switch (action) {
            case "rotate": command = 0x1352; break;
            case "fit": command = 0x1157; break;
            case "screen_on":
            case "screen_off": command = 0x184F; break;
            default: return false;
        }
        if (GetAsyncKeyState(command & 255) < 0 || GetAsyncKeyState(0x10) < 0 ||
            GetAsyncKeyState(0x11) < 0 || GetAsyncKeyState(0x12) < 0 ||
            GetAsyncKeyState(0x5B) < 0 || GetAsyncKeyState(0x5C) < 0) return false;

        var keys = new int[modifiers.Length + (action == "screen_on" ? 2 : 1)];
        modifiers.CopyTo(keys, 0);
        if (action == "screen_on") keys[modifiers.Length] = 0x2AA0;
        keys[keys.Length - 1] = command;
        int pressed = 0;
        // SDL may clear a synthetic Shift between event pumps. Queue Shift and O together
        // after the foreground/owner check, without another process query between them.
        while (pressed < keys.Length && GetForegroundWindow() == h && OwnedBy(h, target)) {
            if (!Key(h, keys[pressed], false)) break;
            pressed++;
            if (action == "screen_on" && pressed == keys.Length - 1) {
                if (!Key(h, command, false)) break;
                pressed++;
            }
        }
        bool sent = pressed == keys.Length;
        while (pressed > 0 && OwnedBy(h, target)) {
            if (!Key(h, keys[--pressed], true)) sent = false;
        }
        return sent && pressed == 0;
    }

    public static void Run(int pid, long started, int[] modifiers) {
        using (Process target = Process.GetProcessById(pid))
        using (Process self = Process.GetCurrentProcess()) {
            long created = (target.StartTime.ToUniversalTime().Ticks - 621355968000000000L) / 10000;
            if (started <= 0 || created < started - 20 || created > started + 30000 ||
                !String.Equals(target.ProcessName, "scrcpy", StringComparison.OrdinalIgnoreCase) ||
                target.SessionId != self.SessionId || Parent(target) != Parent(self)) return;
            IntPtr previous = SetThreadDpiAwarenessContext(new IntPtr(-4));
            if (previous == IntPtr.Zero) previous = SetThreadDpiAwarenessContext(new IntPtr(-3));
            if (previous == IntPtr.Zero) return;
            try {
                IntPtr window = IntPtr.Zero;
                IntPtr companion = IntPtr.Zero;
                string last = null;
                var movement = Stopwatch.StartNew();
                var input = Task.Run(() => Console.ReadLine());
                while (!target.HasExited) {
                    string snapshot = Bounds(target, ref window, companion);
                    if (snapshot != last) {
                        movement.Restart();
                        Console.WriteLine(snapshot);
                        last = snapshot;
                    }
                    // Sample more often while dragging, and back off when idle or hidden.
                    bool moving = movement.ElapsedMilliseconds < 180 || GetAsyncKeyState(1) < 0;
                    int delay = snapshot == "-" ? 90 : moving ? 6 : 30;
                    if (!input.Wait(delay)) continue;
                    string action = input.Result;
                    if (action == null) return;
                    long handle;
                    if (action.StartsWith("editor:") && Int64.TryParse(action.Substring(7), out handle)) {
                        companion = new IntPtr(handle);
                    } else {
                        Console.WriteLine(Invoke(target, window, modifiers, action) ? "ok" : "failed");
                    }
                    input = Task.Run(() => Console.ReadLine());
                }
            } finally {
                SetThreadDpiAwarenessContext(previous);
            }
        }
    }
}
'@
$config = ConvertFrom-Json -InputObject ([Console]::ReadLine())
[MirrorToolbar]::Run($config.pid, $config.started, [int[]]$config.modifiers)
`

// scrcpy 允许多个候选组合，以逗号分隔。取首组，保留左右修饰键对应的扩展扫描码。
const modifierCodes = new Map([
    ['lalt', 0x3812],
    ['ralt', 0x13812],
    ['lctrl', 0x1d11],
    ['rctrl', 0x11d11],
    ['lsuper', 0x15b5b],
    ['rsuper', 0x15c5c],
])

/** 跟随独立投屏窗口。更新回调使用桌面物理像素，null 表示当前窗口不应展示侧栏。 */
export function trackToolbar(
    pid: number,
    started: number,
    update: (rect: MirrorRect | null) => void,
    modifier = 'lalt,lsuper',
) {
    const binary = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
    const child = spawn(binary, ['-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
    })
    const lines = createInterface({input: child.stdout})
    let disposed = false
    let visible = false
    let pending: ((sent: boolean) => void) | undefined
    function dispose() {
        if (disposed) return
        disposed = true
        lines.close()
        pending?.(false)
        if (child.pid && child.exitCode === null && !child.killed) child.kill()
        if (visible) update(null)
    }
    child.once('error', dispose)
    child.once('close', dispose)
    child.stdin.once('error', dispose)
    child.stdout.once('error', dispose)
    lines.on('line', (line) => {
        if (disposed) return
        if (line === 'ok' || line === 'failed') return pending?.(line === 'ok')
        visible = line !== '-'
        if (!visible) return update(null)
        const rect = line.split(' ').map(Number)
        if (rect.length !== 4 || !rect.every(Number.isSafeInteger)) return dispose()
        const [x, y, width, height] = rect
        update({x, y, width, height})
    })
    const codes = modifier.split(',')[0].split('+').map((name) => modifierCodes.get(name))
    const modifiers = codes.every(Boolean) ? codes : []
    child.stdin.write(JSON.stringify({pid, started, modifiers}) + '\n')

    // 串行发送，超时后关闭管道，避免迟到的回执被下一次点击消费。
    async function invoke(action: string): Promise<boolean> {
        if (disposed || !visible || pending || !['rotate', 'screen_on', 'screen_off', 'fit'].includes(action)) return false
        return new Promise<boolean>((resolve) => {
            const timer = setTimeout(dispose, 2000)
            pending = (sent) => {
                clearTimeout(timer)
                pending = undefined
                resolve(sent)
            }
            child.stdin.write(action + '\n')
        })
    }
    function setCompanion(handle: number) {
        if (!disposed && Number.isSafeInteger(handle)) child.stdin.write('editor:' + handle + '\n')
    }
    return {dispose, invoke, setCompanion}
}
