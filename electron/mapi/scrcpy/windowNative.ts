/**
 * 诊断和布局共用一个独立 PowerShell 进程。脚本固定，所有请求都从 stdin 逐行传入。
 * 仅操作同一父进程启动的 scrcpy 顶层窗口及已绑定的子窗。嵌入时使用宿主客户区物理像素。
 */
export const windowScript = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class MirrorWindow {
    const int STYLE = -16, FRAME = 0x00C40000;
    const int CHILD = 0x40000000, POPUP = unchecked((int)0x80000000);
    const string OriginalPopup = "LinkAndroid.Mirror.OriginalPopup";
    const uint NO_ACTIVATE = 0x10, NO_Z_ORDER = 4, FRAME_CHANGED = 0x20, NO_OWNER_Z_ORDER = 0x200;
    const int SHOW_NO_ACTIVATE = 4;
    const uint OWNER = 4, ROOT = 2, NEAREST = 2;

    [StructLayout(LayoutKind.Sequential)]
    struct NativeRect {
        public int left, top, right, bottom;
        public object Bounds() {
            return new { x = left, y = top, width = right-left, height = bottom-top };
        }
    }
    [StructLayout(LayoutKind.Sequential)]
    struct MonitorInfo {
        public int size;
        public NativeRect screen, work;
        public uint flags;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Placement {
        public uint length, flags, show;
        public int minX, minY, maxX, maxY;
        public NativeRect normal;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo {
        public IntPtr exitStatus, peb, affinity, priority, pid, parent;
    }

    delegate bool WindowVisitor(IntPtr h, IntPtr value);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int kind, out ProcessInfo info, int size, out int written);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowVisitor callback, IntPtr value);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint command);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint kind);
    [DllImport("user32.dll")] static extern IntPtr SetParent(IntPtr h, IntPtr host);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool SetProp(IntPtr h, string key, IntPtr value);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr GetProp(IntPtr h, string key);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr RemoveProp(IntPtr h, string key);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref System.Drawing.Point point);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int action);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out NativeRect rect);
    [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr h, ref Placement placement);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromRect(ref NativeRect rect, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")] static extern int GetWindowLong(IntPtr h, int index);
    [DllImport("user32.dll", EntryPoint="SetWindowLongW")] static extern int SetWindowLong(IntPtr h, int index, int value);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);

    static IntPtr Parent(Process process) {
        ProcessInfo info;
        int written;
        int size = Marshal.SizeOf(typeof(ProcessInfo));
        if (NtQueryInformationProcess(process.Handle, 0, out info, size, out written) != 0 ||
            written < size || info.pid.ToInt64() != process.Id || info.parent == IntPtr.Zero)
            throw new InvalidOperationException();
        return info.parent;
    }

    static bool OwnedBy(IntPtr h, int pid) {
        int actual;
        return h != IntPtr.Zero && GetWindowThreadProcessId(h, out actual) != 0 && actual == pid;
    }

    // The worker can be launched directly by Electron or by its preload renderer.
    // Only a live parent or its own parent can own the embedding window.
    static bool TrustedHost(int pid) {
        using (Process self = Process.GetCurrentProcess())
        using (Process launcher = Process.GetProcessById(Parent(self).ToInt32())) {
            if (launcher.HasExited || launcher.SessionId != self.SessionId || launcher.StartTime > self.StartTime)
                return false;
            if (pid == launcher.Id) return true;
            if (pid != Parent(launcher).ToInt64()) return false;
            using (Process main = Process.GetProcessById(pid))
                return !main.HasExited && main.SessionId == self.SessionId && main.StartTime <= launcher.StartTime;
        }
    }

    static IntPtr Host(IntPtr h) {
        const uint PARENT = 1;
        return (GetWindowLong(h, STYLE) & CHILD) != 0 ? GetAncestor(h, PARENT) : IntPtr.Zero;
    }

    // Only explicit, previously attached handles may bypass ancestor visibility.
    // The user must still be able to detach after the host goes into the tray.
    static bool Matches(IntPtr h, int pid) {
        if (!OwnedBy(h, pid)) return false;
        IntPtr host = Host(h);
        if (host == IntPtr.Zero)
            return IsWindowVisible(h) && GetAncestor(h, ROOT) == h && GetWindow(h, OWNER) == IntPtr.Zero;
        int owner;
        return GetProp(h, OriginalPopup) != IntPtr.Zero && GetAncestor(h, ROOT) == host &&
            GetWindowThreadProcessId(host, out owner) != 0 && TrustedHost(owner);
    }

    static IntPtr Locate(int pid, string handle) {
        if (!String.IsNullOrEmpty(handle)) {
            IntPtr current = new IntPtr(Int64.Parse(handle));
            return Matches(current, pid) ? current : IntPtr.Zero;
        }
        IntPtr found = IntPtr.Zero;
        bool unique = EnumWindows(delegate(IntPtr h, IntPtr ignored) {
            if (!Matches(h, pid)) return true;
            if (found != IntPtr.Zero) return false;
            found = h;
            return true;
        }, IntPtr.Zero);
        return unique ? found : IntPtr.Zero;
    }

    static object RestoredBounds(IntPtr h, MonitorInfo info) {
        Placement placement = new Placement();
        placement.length = (uint)Marshal.SizeOf(typeof(Placement));
        if (!GetWindowPlacement(h, ref placement)) throw new InvalidOperationException();
        NativeRect rect = placement.normal;
        if (rect.right <= rect.left || rect.bottom <= rect.top) throw new InvalidOperationException();
        // Tool windows already use screen coordinates. Other top-level windows
        // need the taskbar offset before passing the saved bounds to SetWindowPos.
        const int EX_STYLE = -20, TOOL_WINDOW = 0x80;
        if ((GetWindowLong(h, EX_STYLE) & TOOL_WINDOW) == 0) {
            int dx = info.work.left - info.screen.left;
            int dy = info.work.top - info.screen.top;
            rect.left += dx;
            rect.right += dx;
            rect.top += dy;
            rect.bottom += dy;
        }
        return rect.Bounds();
    }

    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out NativeRect rect);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);

    // Capture only the target's client area, never the desktop under a missing or occluded window.
    static string Capture(IntPtr h, int pid) {
        NativeRect area;
        if (IsIconic(h) || !GetClientRect(h, out area) || area.right <= 0 || area.bottom <= 0 ||
            (long)area.right * area.bottom > 16777216) throw new InvalidOperationException();
        using (var bitmap = new System.Drawing.Bitmap(area.right, area.bottom, System.Drawing.Imaging.PixelFormat.Format24bppRgb))
        using (var output = new System.IO.MemoryStream()) {
            using (var graphics = System.Drawing.Graphics.FromImage(bitmap)) {
                IntPtr dc = graphics.GetHdc();
                try {
                    const uint CLIENT_ONLY = 1, RENDER_FULL_CONTENT = 2;
                    if (!PrintWindow(h, dc, CLIENT_ONLY | RENDER_FULL_CONTENT)) throw new InvalidOperationException();
                } finally {
                    graphics.ReleaseHdc(dc);
                }
            }
            NativeRect after;
            if (!Matches(h, pid) || IsIconic(h) || !GetClientRect(h, out after) ||
                after.right != area.right || after.bottom != area.bottom) throw new InvalidOperationException();
            bitmap.Save(output, System.Drawing.Imaging.ImageFormat.Png);
            return Convert.ToBase64String(output.GetBuffer(), 0, (int)output.Length);
        }
    }

    static NativeRect Bounds(IntPtr h, IntPtr host) {
        NativeRect bounds;
        if (!GetWindowRect(h, out bounds)) throw new InvalidOperationException();
        if (host != IntPtr.Zero) {
            var point = new System.Drawing.Point(bounds.left, bounds.top);
            if (!ScreenToClient(host, ref point)) throw new InvalidOperationException();
            bounds.right += point.X - bounds.left;
            bounds.bottom += point.Y - bounds.top;
            bounds.left = point.X;
            bounds.top = point.Y;
        }
        return bounds;
    }

    static object Read(IntPtr h, int pid, bool capture = false) {
        IntPtr host = Host(h);
        NativeRect bounds = Bounds(h, host);
        MonitorInfo info = new MonitorInfo();
        info.size = Marshal.SizeOf(typeof(MonitorInfo));
        if (!GetMonitorInfo(MonitorFromWindow(h, NEAREST), ref info))
            throw new InvalidOperationException();
        int style = GetWindowLong(h, STYLE);
        if (!Matches(h, pid)) return null;
        if (style == 0) throw new InvalidOperationException();
        bool minimized = IsIconic(h), maximized = IsZoomed(h);
        var result = new System.Collections.Hashtable {
            { "host", host.ToInt64().ToString() },
            { "handle", h.ToInt64().ToString() }, { "rect", bounds.Bounds() }, { "frame", style & FRAME },
            { "work", info.work.Bounds() }, { "screen", info.screen.Bounds() },
            { "minimized", minimized }, { "maximized", maximized }
        };
        if (capture) result["png"] = Capture(h, pid);
        if (minimized || maximized) result["restored"] = RestoredBounds(h, info);
        return result;
    }

    // Win32 requires child styles before attachment and top-level styles after detachment.
    static void Place(IntPtr h, IntPtr host, int style, NativeRect rect) {
        bool moving = Host(h) != host;
        uint flags = NO_ACTIVATE | NO_OWNER_Z_ORDER;
        if (!moving || host == IntPtr.Zero) flags |= NO_Z_ORDER;
        if (moving && host == IntPtr.Zero) {
            SetParent(h, IntPtr.Zero);
            if (GetAncestor(h, ROOT) != h) throw new InvalidOperationException();
        }
        if (style != GetWindowLong(h, STYLE)) {
            if (SetWindowLong(h, STYLE, style) == 0) throw new InvalidOperationException();
            flags |= FRAME_CHANGED;
        }
        if (moving && host != IntPtr.Zero) SetParent(h, host);
        if (Host(h) != host || GetAncestor(h, ROOT) != (host == IntPtr.Zero ? h : host) ||
            !SetWindowPos(h, IntPtr.Zero, rect.left, rect.top, rect.right-rect.left, rect.bottom-rect.top, flags) ||
            (GetWindowLong(h, STYLE) & (FRAME | CHILD | POPUP)) != (style & (FRAME | CHILD | POPUP)))
            throw new InvalidOperationException();
    }

    static object Apply(IntPtr h, int pid, int x, int y, int width, int height, int frame, string hostHandle, int hostPid) {
        if (width < 1 || width > 65535 || height < 1 || height > 65535 ||
            (frame != -1 && (frame & ~FRAME) != 0)) throw new ArgumentException();
        NativeRect target = new NativeRect { left=x, top=y, right=checked(x+width), bottom=checked(y+height) };
        IntPtr previous = Host(h);
        IntPtr host = String.IsNullOrEmpty(hostHandle) ? previous : new IntPtr(Int64.Parse(hostHandle));
        if (host == IntPtr.Zero) {
            if (MonitorFromRect(ref target, 0) == IntPtr.Zero) throw new ArgumentException();
        } else {
            if (GetAncestor(host, ROOT) != host || frame > 0 || x < 0 || y < 0) throw new ArgumentException();
            if (!String.IsNullOrEmpty(hostHandle) && !OwnedBy(host, hostPid)) throw new ArgumentException();
            frame = 0;
        }

        if (IsIconic(h) || IsZoomed(h)) ShowWindow(h, SHOW_NO_ACTIVATE);
        if (!Matches(h, pid)) return null;
        if (IsIconic(h) || IsZoomed(h)) throw new InvalidOperationException();
        int style = GetWindowLong(h, STYLE);
        if (style == 0) throw new InvalidOperationException();
        NativeRect before = Bounds(h, previous);
        int next = frame < 0 ? style : (style & ~FRAME) | frame;
        bool attaching = previous == IntPtr.Zero && host != IntPtr.Zero;
        // The worker exits when idle. Keep the original popup bit on the HWND itself.
        if (attaching && !SetProp(h, OriginalPopup, new IntPtr((style & POPUP) != 0 ? 2 : 1)))
            throw new InvalidOperationException();
        if (host != IntPtr.Zero) next = (next & ~POPUP) | CHILD;
        else if (previous != IntPtr.Zero)
            next = (next & ~CHILD) | (GetProp(h, OriginalPopup).ToInt64() == 2 ? POPUP : 0);
        try {
            Place(h, host, next, target);
            object result = Read(h, pid);
            if (result == null) throw new InvalidOperationException();
            if (previous != IntPtr.Zero && host == IntPtr.Zero) RemoveProp(h, OriginalPopup);
            return result;
        } catch {
            // A partial style change may invalidate Matches before rollback.
            if (OwnedBy(h, pid)) {
                Place(h, previous, style, before);
                if (attaching) RemoveProp(h, OriginalPopup);
            }
            throw;
        }
    }

    public static object Request(int pid, long started, string handle, bool capture, bool write, int x, int y, int width, int height, int frame, string host, int hostPid) {
        Process target;
        try { target = Process.GetProcessById(pid); }
        catch (ArgumentException) { return null; }
        using (target)
        using (Process self = Process.GetCurrentProcess()) {
            if (target.HasExited || !String.Equals(target.ProcessName, "scrcpy", StringComparison.OrdinalIgnoreCase) ||
                target.SessionId != self.SessionId || Parent(target) != Parent(self)) return null;
            if (!String.IsNullOrEmpty(host) && host != "0" && !TrustedHost(hostPid)) return null;
            long created = (target.StartTime.ToUniversalTime().Ticks - 621355968000000000L) / 10000;
            if (started <= 0 || created < started - 20 || created > started + 30000) return null;

            // Request physical pixels per thread, including on mixed-DPI desktops.
            IntPtr previous = SetThreadDpiAwarenessContext(new IntPtr(-4));
            if (previous == IntPtr.Zero) previous = SetThreadDpiAwarenessContext(new IntPtr(-3));
            if (previous == IntPtr.Zero) throw new InvalidOperationException();
            try {
                IntPtr h = Locate(pid, handle);
                if (h == IntPtr.Zero || target.HasExited) return null;
                return write ? Apply(h, pid, x, y, width, height, frame, host, hostPid) : Read(h, pid, capture);
            } finally {
                SetThreadDpiAwarenessContext(previous);
            }
        }
    }
}
'@

function Test-Integer($number) {
    return ($number -is [int] -or $number -is [long])
}
while ($null -ne ($line = [Console]::ReadLine())) {
    try {
        $request = ConvertFrom-Json -InputObject $line
        if (!(Test-Integer $request.pid) -or !(Test-Integer $request.started)) { throw 'request' }
        if ($null -ne $request.handle -and ($request.handle -isnot [string] -or $request.handle -notmatch '^[1-9][0-9]{0,18}$')) { throw 'handle' }
        $bounds = $request.rect
        $write = $null -ne $bounds
        if ($write) {
            foreach ($key in 'x','y','width','height') {
                if (!(Test-Integer $bounds.$key)) { throw 'rect' }
            }
        }
        $frame = -1
        if ($null -ne $request.frame) {
            if (!$write -or !(Test-Integer $request.frame) -or $request.frame -lt 0) { throw 'frame' }
            $frame = $request.frame
        }
        if ($null -ne $request.host) {
            if (!$write -or $request.host -isnot [string] -or $request.host -notmatch '^(0|[1-9][0-9]{0,18})$') { throw 'host' }
            if ($request.host -ne '0' -and !(Test-Integer $request.hostPid)) { throw 'hostPid' }
        }
        $result = [MirrorWindow]::Request($request.pid, $request.started, $request.handle, [bool]$request.capture, $write, $bounds.x, $bounds.y, $bounds.width, $bounds.height, $frame, $request.host, $request.hostPid)
        if ($null -eq $result) { $result = @{error='unavailable'} }
        [Console]::WriteLine((ConvertTo-Json -Depth 4 -Compress -InputObject $result))
    } catch {
        [Console]::WriteLine('{"error":"failed"}')
    }
}
`
