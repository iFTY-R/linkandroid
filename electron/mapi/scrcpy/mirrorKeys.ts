import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {canonicalKeys, parseKeys} from '../../lib/shortcutKeys'
import {mirrorShortcuts} from '../../lib/shortcutProfiles'
import {fpsNative} from './fpsNative'

type KeyControls = {
    shortcuts: boolean
    fps?: {crosshair: boolean; ime: boolean}
    mapping: Array<{id: string; keys: string; pasteFiles?: boolean; hold?: boolean; drag?: boolean; fpsOnly?: boolean}>
}

const modifierBits: Record<string, number> = {Alt: 1, Ctrl: 2, Shift: 4, Super: 8}
const virtualKeys: Record<string, number> = {
    MouseLeft: 1,
    MouseRight: 2,
    Space: 0x20,
    Enter: 0x0d,
    Tab: 0x09,
    Escape: 0x1b,
    Backspace: 0x08,
    Delete: 0x2e,
    Insert: 0x2d,
    Home: 0x24,
    End: 0x23,
    PageUp: 0x21,
    PageDown: 0x22,
    Up: 0x26,
    Down: 0x28,
    Left: 0x25,
    Right: 0x27,
    '-': 0xbd,
    '=': 0xbb,
    '[': 0xdb,
    ']': 0xdd,
    ';': 0xba,
    "'": 0xde,
    ',': 0xbc,
    '.': 0xbe,
    '/': 0xbf,
    '\\': 0xdc,
    '`': 0xc0,
}

/** 与扩展客户端共用预设组合键。方案先占用同键，映射动作 ID 只保留在本进程。 */
function bindings(controls?: KeyControls) {
    const actions = new Map<string, {action: string; holdId?: string; drag?: boolean; fpsOnly?: boolean}>()
    for (const item of controls?.mapping || []) {
        const key = canonicalKeys(item.keys)
        if (!key || actions.has(key)) continue
        actions.set(key, {
            action: item.pasteFiles ? 'clipboard_paste' : 'mapping:' + item.id,
            holdId: !item.pasteFiles && (item.hold || item.drag) ? item.id : undefined,
            drag: item.drag,
            fpsOnly: item.fpsOnly,
        })
    }
    if (controls?.shortcuts !== false) {
        for (const item of mirrorShortcuts([], '')) {
            if (item.action.buttonId && !actions.has(item.keys)) actions.set(item.keys, {action: item.action.buttonId})
        }
    }
    return Array.from(actions, ([keys, action]) => {
        const {mods, key} = parseKeys(keys)!
        const modifiers = mods.reduce((bits, mod) => bits | modifierBits[mod], 0)
        const vk = virtualKeys[key] ?? (key.length === 1 ? key.charCodeAt(0) : 0x6f + Number(key.slice(1)))
        return {...action, modifiers, vk}
    })
}

/**
 * 只在目标窗口持有键盘焦点时注册按键。扩展客户端另用 focusOnly 上报焦点变化。
 * 剪贴板只判断格式，实际内容由用户按下快捷键后读取，纯文本仍由 scrcpy 处理。
 */
const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public sealed partial class MirrorKeys : NativeWindow {
    const int HotKey = 0x0312, ClipboardUpdate = 0x031D;
    const int Foreground = 3, ObjectFocus = 0x8005, NoRepeat = 0x4000;
    const int Bitmap = 2, Dib = 8, Files = 15, DibV5 = 17;
    delegate void FocusCallback(IntPtr hook, uint type, IntPtr window, int obj, int child, uint thread, uint time);
    delegate IntPtr MouseCallback(int code, IntPtr message, IntPtr data);
    [StructLayout(LayoutKind.Sequential)]
    struct Point { public int x, y; }
    [StructLayout(LayoutKind.Sequential)]
    struct Rect { public int left, top, right, bottom; }
    sealed class Press {
        public Point origin, last;
        public IntPtr window;
    }
    [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string name);
    [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int type, MouseCallback callback, IntPtr module, uint thread);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr window, ref Point point);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect rect);
    [StructLayout(LayoutKind.Sequential)]
    struct GuiThreadInfo {
        public int size, flags;
        public IntPtr active, focus, capture, menuOwner, moveSize, caret;
        public int left, top, right, bottom;
    }
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GuiThreadInfo info);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr module, FocusCallback callback, uint pid, uint thread, uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hwnd, int id, int mods, int key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hwnd, int id);
    [DllImport("user32.dll")] static extern bool AddClipboardFormatListener(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool RemoveClipboardFormatListener(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsClipboardFormatAvailable(uint format);
    [DllImport("user32.dll")] static extern uint RegisterClipboardFormat(string name);

    readonly Process target;
    readonly uint png = RegisterClipboardFormat("PNG");
    readonly bool[] registered;
    readonly int[] modifiers, keys, modes;
    readonly Press[] pressed;
    readonly Timer sample;
    readonly MouseCallback mouse;
    IntPtr mouseHook, window;
    readonly int pasteIndex;
    readonly bool focusOnly;
    bool? focused;
    MirrorKeys(Process process, bool monitor, int[] mods, int[] codes, int[] mode, int paste, Timer clock) {
        target = process;
        focusOnly = monitor;
        modifiers = mods;
        keys = codes;
        modes = mode;
        pressed = new Press[codes.Length];
        sample = clock;
        sample.Interval = 15;
        sample.Tick += delegate { Sample(); };
        if (!monitor && Array.Exists(codes, key => key == 1 || key == 2)) mouse = OnMouse;
        registered = new bool[keys.Length];
        pasteIndex = paste;
    }

    bool Active() {
        int pid;
        // SetParent 后前台顶层窗口属于 Electron，实际键盘焦点可能在另一个进程的子窗口。
        GuiThreadInfo info = new GuiThreadInfo { size = Marshal.SizeOf(typeof(GuiThreadInfo)) };
        if (!GetGUIThreadInfo(0, ref info) || info.focus == IntPtr.Zero ||
            GetWindowThreadProcessId(info.focus, out pid) == 0 || pid != target.Id || target.HasExited) return false;
        window = info.focus;
        return true;
    }

    static int Modifiers() {
        return (GetAsyncKeyState(0x12) < 0 ? 1 : 0) | (GetAsyncKeyState(0x11) < 0 ? 2 : 0) |
            (GetAsyncKeyState(0x10) < 0 ? 4 : 0) | (GetAsyncKeyState(0x5B) < 0 || GetAsyncKeyState(0x5C) < 0 ? 8 : 0);
    }

    void Down(int id, Point point) {
        if (pressed[id] != null) return;
        if (modes[id] != 0 || keys[id] <= 2)
            pressed[id] = new Press { origin = point, last = point, window = window };
        if (modes[id] == 0) Console.WriteLine(id);
        else {
            Console.WriteLine("down:" + id);
            sample.Start();
        }
    }

    void Up(int id) {
        if (pressed[id] == null) return;
        pressed[id] = null;
        if (modes[id] != 0) Console.WriteLine("up:" + id);
    }

    void Move(int id, Point point) {
        Press press = pressed[id];
        if (modes[id] != 2 || (press.last.x == point.x && press.last.y == point.y)) return;
        Rect rect;
        if (!GetClientRect(press.window, out rect) || rect.right <= 0 || rect.bottom <= 0) return;
        press.last = point;
        Console.WriteLine("move:{0}:{1}:{2}:{3}:{4}", id, point.x - press.origin.x, point.y - press.origin.y,
            rect.right, rect.bottom);
    }

    // 只在长按期间查询已命中的键。鼠标释放由按钮消息触发，采样限制拖动频率。
    void Sample() {
        if (!Active()) { Refresh(); return; }
        if (fps) SampleView(false);
        bool pending = fps;
        for (int i = 0; i < keys.Length; i++) {
            if (pressed[i] == null || modes[i] == 0) continue;
            if (pressed[i].window != window || (keys[i] > 2 &&
                (GetAsyncKeyState(keys[i]) >= 0 || (Modifiers() & modifiers[i]) != modifiers[i]))) {
                Up(i);
                continue;
            }
            Point point;
            if (modes[i] == 2 && GetCursorPos(out point)) Move(i, point);
            pending = true;
        }
        if (!pending) sample.Stop();
    }

    bool MouseButton(int key, bool down, Point point) {
        if (!Active()) return false;
        for (int i = 0; i < keys.Length; i++) {
            if (keys[i] != key) continue;
            if (!down) {
                if (pressed[i] == null || pressed[i].window != window) continue;
                Move(i, point);
                Up(i);
                return true;
            }
            if ((fpsOnly[i] && !fps) || modifiers[i] != Modifiers()) continue;
            // 标题栏、边框、被遮挡的区域以及其他子窗口的点击交还系统。
            Rect rect;
            Point local = point;
            if ((!fps && WindowFromPoint(point) != window) || !ScreenToClient(window, ref local) ||
                !GetClientRect(window, out rect) || local.x < 0 || local.y < 0 ||
                local.x >= rect.right || local.y >= rect.bottom) return false;
            Down(i, point);
            return true;
        }
        return false;
    }

    IntPtr OnMouse(int code, IntPtr message, IntPtr data) {
        int msg = message.ToInt32();
        if (code == 0 && (msg == 0x201 || msg == 0x202 || msg == 0x204 || msg == 0x205)) {
            Point point;
            // 钩子消息携带按下或释放瞬间的屏幕坐标，避免高速移动时采样点漂移。
            point = (Point)Marshal.PtrToStructure(data, typeof(Point));
            if (MouseButton(msg < 0x204 ? 1 : 2, msg == 0x201 || msg == 0x204, point))
                return new IntPtr(1);
        }
        return CallNextHookEx(IntPtr.Zero, code, message, data);
    }

    void MouseEnabled(bool enabled) {
        if (mouse == null) return;
        if (enabled && mouseHook == IntPtr.Zero)
            mouseHook = SetWindowsHookEx(14, mouse, GetModuleHandle(null), 0);
        if (!enabled && mouseHook != IntPtr.Zero) {
            UnhookWindowsHookEx(mouseHook);
            mouseHook = IntPtr.Zero;
        }
    }

    bool HasTransfer() {
        return IsClipboardFormatAvailable(Files) || IsClipboardFormatAvailable(Bitmap) ||
            IsClipboardFormatAvailable(Dib) || IsClipboardFormatAvailable(DibV5) || IsClipboardFormatAvailable(png);
    }

    void Bind(int id, bool enabled) {
        if (registered[id] == enabled) return;
        if (enabled) registered[id] = RegisterHotKey(Handle, id, NoRepeat | modifiers[id], keys[id]);
        else {
            UnregisterHotKey(Handle, id);
            registered[id] = false;
        }
    }

    void Refresh() {
        bool active = editor == null && Active();
        if (!active) StopCapture();
        MouseEnabled(active);
        for (int i = 0; i < keys.Length; i++) {
            if (!active || (pressed[i] != null && pressed[i].window != window)) Up(i);
            if (keys[i] > 2) Bind(i, active && (!fpsOnly[i] || fps) && (i != pasteIndex || HasTransfer()));
        }
        if (editor == null && focused != active && (focusOnly || !active)) Console.WriteLine(active ? "focus" : "blur");
        focused = active;
    }

    protected override void WndProc(ref Message message) {
        if (message.Msg == FpsCommand) {
            int command = message.WParam.ToInt32();
            if (command == -1) Application.ExitThread();
            else if (command == 1) StartCapture();
            else if (command == 2 || command == 3) InputResult(command == 2);
            else {
                StopCapture();
                if (editor != null) FinishInput(false);
            }
            if (command != -1) Refresh();
            return;
        }
        if (message.Msg == ClipboardUpdate) Refresh();
        if (message.Msg == HotKey && editor == null && Active()) {
            int id = message.WParam.ToInt32();
            // FPS 期间临时接管裸 Enter / Esc，即使它们已经由另一项动作注册。
            if (fps && (message.LParam.ToInt32() & 15) == 0) {
                int code = message.LParam.ToInt32() >> 16;
                if (code == 27) { AbortCapture(); return; }
                if (allowInput && code == 13) { BeginInput(); return; }
            }
            if (id >= 0 && id < keys.Length && registered[id] && (id != pasteIndex || HasTransfer()))
            {
                Point point = new Point();
                if (modes[id] != 2 || GetCursorPos(out point)) Down(id, point);
            }
        }
        base.WndProc(ref message);
    }

    public static void Run(int pid, long started, bool monitor, int[] mods, int[] codes, int[] modes, int paste,
                           bool[] fpsOnly, bool fpsEnabled, bool crosshair, bool ime) {
        using (Process process = Process.GetProcessById(pid))
        using (Timer sample = new Timer())
        using (Timer timer = new Timer()) {
            long created = (process.StartTime.ToUniversalTime().Ticks - 621355968000000000L) / 10000;
            if (created < started - 20 || created > started + 30000 ||
                !String.Equals(process.ProcessName, "scrcpy", StringComparison.OrdinalIgnoreCase)) return;
            if (codes.Length != mods.Length || codes.Length != modes.Length || codes.Length != fpsOnly.Length ||
                codes.Length > 0xBFFE) return;
            MirrorKeys keys = new MirrorKeys(process, monitor, mods, codes, modes, paste, sample);
            keys.fpsOnly = fpsOnly;
            keys.showReticle = crosshair;
            keys.allowInput = ime;
            try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) {}
            keys.CreateHandle(new CreateParams { Parent = new IntPtr(-3) });
            FocusCallback onFocus = delegate { keys.Refresh(); };
            IntPtr hook = SetWinEventHook(Foreground, Foreground, IntPtr.Zero, onFocus, 0, 0, 0);
            IntPtr focusHook = SetWinEventHook(ObjectFocus, ObjectFocus, IntPtr.Zero, onFocus, 0, 0, 0);
            try {
                if (fpsEnabled) keys.Listen();
                if (paste >= 0) AddClipboardFormatListener(keys.Handle);
                // 多投屏切换时，前一个窗口可能稍晚才释放同一按键。定时重试注册失败的项。
                timer.Interval = 250;
                timer.Tick += delegate {
                    if (process.HasExited) Application.ExitThread();
                    else keys.Refresh();
                };
                timer.Start();
                keys.Refresh();
                Application.Run();
            } finally {
                keys.StopCapture();
                if (keys.reticle != null) keys.reticle.Dispose();
                if (keys.editor != null) keys.editor.Dispose();
                keys.MouseEnabled(false);
                if (hook != IntPtr.Zero) UnhookWinEvent(hook);
                if (focusHook != IntPtr.Zero) UnhookWinEvent(focusHook);
                if (paste >= 0) RemoveClipboardFormatListener(keys.Handle);
                keys.DestroyHandle();
                GC.KeepAlive(onFocus);
            }
        }
    }
}
${fpsNative}
'@
$config = ConvertFrom-Json -InputObject ([Console]::ReadLine())
[MirrorKeys]::Run([int]$env:LINKANDROID_MIRROR_PID, [long]$env:LINKANDROID_MIRROR_STARTED, ($env:LINKANDROID_FOCUS_ONLY -eq '1'), [int[]]$config.mods, [int[]]$config.codes, [int[]]$config.modes, [int]$config.paste, [bool[]]$config.fpsOnly, [bool]$config.fps, [bool]$config.crosshair, [bool]$config.ime)
`

export function watchMirrorKeys(
    pid: number,
    started: number,
    onAction: (action: string) => void,
    focusOnly = false,
    controls?: KeyControls,
) {
    const keys = focusOnly ? [] : bindings(controls)
    const fps = !focusOnly && controls?.fps
    const binary = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
    const child = spawn(binary, ['-NoProfile', '-NonInteractive', '-Command', script], {
        env: {
            ...process.env,
            LINKANDROID_MIRROR_PID: String(pid),
            LINKANDROID_MIRROR_STARTED: String(started),
            LINKANDROID_FOCUS_ONLY: focusOnly ? '1' : '0',
        },
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
    })
    const lines = createInterface({input: child.stdout})
    const held = new Set<number>()
    const release = () => {
        for (const index of held) {
            held.delete(index)
            onAction('up:' + keys[index].holdId)
        }
    }
    let disposed = false
    let capturing = false
    let composing = false
    const dispose = () => {
        if (disposed) return
        disposed = true
        lines.close()
        if (child.pid && child.exitCode === null && !child.killed) child.kill()
        release()
        if (focusOnly) onAction('end')
        else if (fps) onAction('blur')
    }
    child.once('error', dispose)
    child.once('close', dispose)
    child.stdin.once('error', dispose)
    child.stdout.once('error', dispose)
    // 首行给出本次监听配置，后续通过 1 / 0 启停 FPS，2 / 3 通知输入框提交结果。输入框正文仅由用户确认后经 stdout 返回。
    child.stdin.write(
        JSON.stringify({
            mods: keys.map((item) => item.modifiers),
            codes: keys.map((item) => item.vk),
            modes: keys.map((item) => (!item.holdId ? 0 : item.drag ? 2 : 1)),
            fpsOnly: keys.map((item) => !!item.fpsOnly),
            fps: !!fps,
            ime: !!fps && fps.ime,
            crosshair: !!fps && fps.crosshair,
            paste: keys.findIndex((item) => item.action === 'clipboard_paste'),
        }) + '\n',
    )
    if (!fps) child.stdin.end()
    lines.on('line', (action) => {
        if (disposed) return
        if (focusOnly) {
            if (action === 'focus' || action === 'blur') onAction(action)
            return
        }
        if (action === 'blur') {
            capturing = false
            composing = false
            release()
            onAction(action)
            return
        }
        if (action.startsWith('fps:')) {
            if (!fps || !capturing) return
            if (fps.ime && action === 'fps:pause' && !composing) {
                composing = true
                release()
                onAction(action)
            } else if (composing && action === 'fps:resume') {
                composing = false
                onAction(action)
            } else if (composing && /^fps:text:[A-Za-z0-9+/]+={0,2}$/.test(action)) {
                onAction(action)
            } else if (!composing && /^fps:move:-?\d+:-?\d+:[1-9]\d*:[1-9]\d*$/.test(action)) {
                onAction(action)
            }
            return
        }
        if (composing) return
        if (/^\d+$/.test(action)) {
            const binding = keys[Number(action)]
            if (binding && !binding.holdId && (!binding.fpsOnly || capturing)) onAction(binding.action)
            return
        }
        const match = /^(down|up|move):(\d+)(:-?\d+:-?\d+:[1-9]\d*:[1-9]\d*)?$/.exec(action)
        if (!match) return
        const [, phase, rawIndex, delta] = match
        const index = Number(rawIndex)
        const binding = keys[index]
        if (!binding?.holdId) return
        if (phase === 'move') {
            if (delta && held.has(index) && binding.drag) onAction('move:' + binding.holdId + delta)
            return
        }
        if (delta || held.has(index) === (phase === 'down')) return
        if (phase === 'down') held.add(index)
        else held.delete(index)
        onAction(phase + ':' + binding.holdId)
    })
    return Object.assign(dispose, {
        inputResult(sent: boolean) {
            if (composing && !disposed) child.stdin.write(sent ? '2\n' : '3\n')
        },
        setFps(active: boolean) {
            if (!fps || disposed) return
            capturing = active
            if (!active) composing = false
            child.stdin.write(active ? '1\n' : '0\n')
        },
    })
}
