import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import type {AdAudioEvent, AdAudioSession} from '../../../src/types/MirrorAutomation'

// 独立于采样进程，Python 被强制终止或主窗管道断开时仍有机会恢复声音。
// COM 接口按原生 vtable 顺序声明。跨进程共享会话的 GetProcessId 不返回 S_OK，必须排除。
const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading.Tasks;

public sealed class MirrorAudio {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class Devices {}
    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDevices {
        void EnumAudioEndpoints(int flow, int mask, out IEndpoints endpoints);
    }
    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IEndpoints {
        void GetCount(out int count);
        void Item(int index, out IEndpoint endpoint);
    }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IEndpoint {
        void Activate(ref Guid id, int context, IntPtr parameters, out IManager manager);
    }
    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IManager {
        void GetAudioSessionControl();
        void GetSimpleAudioVolume();
        void GetSessionEnumerator(out ISessions sessions);
    }
    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISessions {
        void GetCount(out int count);
        void GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object session);
    }
    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IControl {
        void GetState(out int state);
        void GetDisplayName();
        void SetDisplayName();
        void GetIconPath();
        void SetIconPath();
        void GetGroupingParam();
        void SetGroupingParam();
        void RegisterAudioSessionNotification();
        void UnregisterAudioSessionNotification();
        void GetSessionIdentifier();
        void GetSessionInstanceIdentifier();
        [PreserveSig] int GetProcessId(out int pid);
    }
    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IVolume {
        void SetMasterVolume(float value, IntPtr context);
        float GetMasterVolume();
        void SetMute([MarshalAs(UnmanagedType.Bool)] bool muted, IntPtr context);
        [return: MarshalAs(UnmanagedType.Bool)] bool GetMute();
    }

    // Search all active render endpoints. Never fall back to endpoint or system volume.
    static IVolume Find(int pid) {
        IEndpoints endpoints;
        ((IDevices)new Devices()).EnumAudioEndpoints(0, 1, out endpoints);
        int count;
        endpoints.GetCount(out count);
        for (int i = 0; i < count; ++i) {
            IEndpoint endpoint;
            IManager manager;
            ISessions sessions;
            Guid id = typeof(IManager).GUID;
            try {
                endpoints.Item(i, out endpoint);
                endpoint.Activate(ref id, 23, IntPtr.Zero, out manager);
                manager.GetSessionEnumerator(out sessions);
            } catch (COMException) { continue; }
            int size;
            sessions.GetCount(out size);
            for (int j = 0; j < size; ++j) {
                object session;
                sessions.GetSession(j, out session);
                IControl control = (IControl)session;
                int owner, state;
                if (control.GetProcessId(out owner) != 0 || owner != pid) continue;
                control.GetState(out state);
                if (state == 1) return (IVolume)session;
            }
        }
        return null;
    }

    IVolume volume;
    bool owned;
    bool suspended;
    readonly Stopwatch last = new Stopwatch();
    readonly Stopwatch duration = new Stopwatch();

    void Release() {
        if (owned && volume.GetMute()) {
            volume.SetMute(false, IntPtr.Zero);
            if (volume.GetMute()) throw new InvalidOperationException();
            Console.WriteLine("restored");
        }
        owned = false;
        volume = null;
    }

    void Sample(Process target) {
        if (suspended) return;
        last.Restart();
        if (volume != null) return;
        volume = Find(target.Id);
        if (volume == null || target.HasExited) {
            Console.WriteLine("missing");
            suspended = true;
            return;
        }
        duration.Restart();
        if (volume.GetMute()) {
            Console.WriteLine("already");
            return;
        }
        volume.SetMute(true, IntPtr.Zero);
        owned = true;
        if (!volume.GetMute()) throw new InvalidOperationException();
        Console.WriteLine("muted");
    }

    void Check() {
        if (volume == null) return;
        if (!volume.GetMute()) {
            // A manual unmute takes priority until a confirmed return to playback.
            owned = false;
            volume = null;
            suspended = true;
            Console.WriteLine("manual");
        } else if (last.ElapsedMilliseconds >= 8000 || duration.ElapsedMilliseconds >= 180000) {
            suspended = duration.ElapsedMilliseconds >= 180000;
            Release();
            Console.WriteLine("timeout");
        }
    }

    public void Run(int pid, long started) {
        using (Process target = Process.GetProcessById(pid)) {
            long created = (target.StartTime.ToUniversalTime().Ticks - 621355968000000000L) / 10000;
            if (started <= 0 || created < started - 20 || created > started + 30000 ||
                !String.Equals(target.ProcessName, "scrcpy", StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException();
            try {
                var input = Task.Run(() => Console.ReadLine());
                while (!target.HasExited) {
                    bool received = input.Wait(200);
                    Check();
                    if (!received) continue;
                    string action = input.Result;
                    if (action == null || action == "stop") break;
                    if (action == "ad") Sample(target);
                    if (action == "clear") {
                        Release();
                        suspended = false;
                    }
                    input = Task.Run(() => Console.ReadLine());
                }
            } finally {
                Release();
            }
        }
    }
}
'@
$config = ConvertFrom-Json -InputObject ([Console]::ReadLine())
[MirrorAudio]::new().Run($config.pid, $config.started)
`

/** 一个监听周期持有原始音频会话。正常关闭等待恢复回执，避免后一轮接管到尚未恢复的状态。 */
export function startAdAudio(pid: number, started: number, notify: (event: AdAudioEvent) => void): AdAudioSession {
    const binary = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
    const child = spawn(binary, ['-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    })
    let closing = false
    let failed = false
    function fail() {
        if (failed) return
        failed = true
        notify('failed')
    }
    const lines = createInterface({input: child.stdout})
    lines.on('line', (line) => {
        if (line === 'muted' || line === 'restored' || line === 'already' || line === 'manual' ||
            line === 'timeout' || line === 'missing') notify(line)
    })
    const closed = new Promise<boolean>((resolve) => {
        child.once('close', (code) => {
            if (code !== 0 || !closing) fail()
            resolve(!failed)
        })
    })
    child.once('error', fail)
    child.stdin.once('error', fail)
    child.stdout.once('error', fail)
    child.stdin.write(JSON.stringify({pid, started}) + '\n')
    return {
        update(ad) {
            if (!closing && !failed) child.stdin.write(ad ? 'ad\n' : 'clear\n')
        },
        close() {
            if (!closing && child.stdin.writable) child.stdin.end('stop\n')
            closing = true
            return closed
        },
    }
}
