/** Windows PowerShell 5.1 以 MTA 运行 WinRT 接收器，设备标识只通过标准输入传递。 */
export const bluetoothScript = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$request = ConvertFrom-Json -InputObject ([Console]::ReadLine())

function Send($data) {
    [Console]::WriteLine((ConvertTo-Json -InputObject $data -Compress -Depth 4))
}

function Fail([string]$reason) {
    Send @{type='error'; reason=$reason}
    exit
}

function Await($operation, [Type]$resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    $task.GetAwaiter().GetResult()
}

function Check-Radio {
    if (!$radio) { Fail 'adapter' }
    if ($radio.State -ne 'On') { Fail 'off' }
}

function Get-Sources {
    $selector = $playback::GetDeviceSelector()
    Await ($information::FindAllAsync($selector)) $collection
}

function Check-Audio {
    $services = @(Get-Service -Name AudioSrv,AudioEndpointBuilder -ErrorAction SilentlyContinue)
    $service = 'running'
    if ($services.Count -lt 2) { $service = 'missing' }
    elseif ($services.Status -ne 'Running') { $service = 'stopped' }
    Send @{type='service'; state=$service}
}

# Desktop pairing requires Windows UI. Let the system handle confirmation on both ends.
function Load-ClassicBluetooth {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class ClassicBluetooth {
    [StructLayout(LayoutKind.Sequential)]
    struct Search {
        public int Size;
        public bool Authenticated, Remembered, Unknown, Connected, Inquiry;
        public byte Timeout;
        public IntPtr Radio;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct SystemTime {
        public ushort Year, Month, DayOfWeek, Day, Hour, Minute, Second, Milliseconds;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DeviceInfo {
        public int Size;
        public ulong Address;
        public uint DeviceClass;
        public bool Connected, Remembered, Authenticated;
        public SystemTime LastSeen, LastUsed;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 248)] public string Name;
    }

    [DllImport("bthprops.cpl", SetLastError = true)]
    static extern IntPtr BluetoothFindFirstDevice(ref Search search, ref DeviceInfo device);
    [DllImport("bthprops.cpl", SetLastError = true)]
    static extern bool BluetoothFindNextDevice(IntPtr handle, ref DeviceInfo device);
    [DllImport("bthprops.cpl")]
    static extern bool BluetoothFindDeviceClose(IntPtr handle);
    [DllImport("bthprops.cpl")]
    static extern uint BluetoothAuthenticateDeviceEx(IntPtr parent, IntPtr radio, ref DeviceInfo device,
        IntPtr outOfBand, int requirements);

    public static Dictionary<string, string> Scan() {
        Search search = new Search { Size = Marshal.SizeOf(typeof(Search)), Unknown = true,
            Remembered = true, Inquiry = true, Timeout = 6 };
        DeviceInfo device = new DeviceInfo { Size = Marshal.SizeOf(typeof(DeviceInfo)) };
        var result = new Dictionary<string, string>();
        IntPtr handle = BluetoothFindFirstDevice(ref search, ref device);
        try {
            if (handle != IntPtr.Zero) {
                do {
                    // Retain unclassified phones that report their device class late.
                    uint major = (device.DeviceClass >> 8) & 31;
                    if (!device.Authenticated && device.Address != 0 && (major == 2 || major == 0 || major == 31))
                        result[device.Address.ToString("X12")] = device.Name;
                } while (BluetoothFindNextDevice(handle, ref device));
            }
            int error = Marshal.GetLastWin32Error();
            if (error != 0 && error != 259) throw new Win32Exception(error);
            return result;
        } finally {
            if (handle != IntPtr.Zero) BluetoothFindDeviceClose(handle);
        }
    }

    public static uint Pair(ulong address) {
        DeviceInfo device = new DeviceInfo { Size = Marshal.SizeOf(typeof(DeviceInfo)), Address = address };
        const int RequireMitmGeneralBonding = 5;
        return BluetoothAuthenticateDeviceEx(IntPtr.Zero, IntPtr.Zero, ref device, IntPtr.Zero, RequireMitmGeneralBonding);
    }
}
'@
}

$connection = $null
$failure = 'component'
try {
    Check-Audio
    if ([Environment]::OSVersion.Version.Build -lt 19041) { Fail 'unsupported' }
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $playback = [Windows.Media.Audio.AudioPlaybackConnection,Windows.Media.Audio,ContentType=WindowsRuntime]
    $information = [Windows.Devices.Enumeration.DeviceInformation,Windows.Devices.Enumeration,ContentType=WindowsRuntime]
    $collection = [Windows.Devices.Enumeration.DeviceInformationCollection,Windows.Devices.Enumeration,ContentType=WindowsRuntime]
    $adapterType = [Windows.Devices.Bluetooth.BluetoothAdapter,Windows.Devices.Bluetooth,ContentType=WindowsRuntime]
    $radioType = [Windows.Devices.Radios.Radio,Windows.Devices.Radios,ContentType=WindowsRuntime]
    $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1'
    }
    $failure = 'adapter'
    $adapter = Await ($adapterType::GetDefaultAsync()) $adapterType
    if (!$adapter -or !$adapter.IsClassicSupported) { Fail 'adapter' }
    $radio = Await ($adapter.GetRadioAsync()) $radioType
    Check-Radio

    if ($request.action -eq 'scan') {
        $failure = 'scanFailed'
        $nearby = @()
        try {
            Load-ClassicBluetooth
            foreach ($item in [ClassicBluetooth]::Scan().GetEnumerator()) {
                $nearby += @{id=$item.Key; name=$item.Value; paired=$false}
            }
            $incomplete = $false
        } catch {
            $incomplete = $true
        }
        Check-Radio
        # Enumerate after inquiry so that Windows can finish installing a newly paired source.
        $devices = @(
            foreach ($item in Get-Sources) {
                @{id=$item.Id; name=$item.Name; paired=$true}
            }
        )
        if ($incomplete -and !$devices.Count) { Fail 'scanFailed' }
        $devices += $nearby
        Send @{type='devices'; items=$devices; incomplete=$incomplete}
    } elseif ($request.action -eq 'pair') {
        $failure = 'pairFailed'
        if ($request.id -notmatch '^[0-9a-f]{12}$') { Fail 'stale' }
        Load-ClassicBluetooth
        $status = [ClassicBluetooth]::Pair([Convert]::ToUInt64($request.id, 16))
        if ($status -eq 1223) { Fail 'canceled' }
        if ($status -eq 259) { Fail 'already' }
        if ($status -ne 0) { Fail 'pairFailed' }
        Send @{type='paired'}
    } elseif ($request.action -eq 'open') {
        $failure = 'openFailed'
        # Device names are not identities. Recheck the exact media endpoint before opening.
        $target = Get-Sources | Where-Object { $_.Id -ceq $request.id } | Select-Object -First 1
        if (!$target) { Fail 'stale' }
        $connection = $playback::TryCreateFromId($target.Id)
        if (!$connection) { Fail 'openFailed' }
        $connection.Start()
        $result = $connection.Open()
        if ($result.Status -eq 'RequestTimedOut') { Fail 'timeout' }
        if ($result.Status -eq 'DeniedBySystem') { Fail 'denied' }
        if ($result.Status -ne 'Success' -or $connection.State -ne 'Opened') { Fail 'openFailed' }
        Send @{type='opened'}
        # Closing the parent's pipe releases the receiver even if the renderer crashes.
        while ([Console]::ReadLine() -eq 'poll') {
            Check-Radio
            if ($connection.State -ne 'Opened') { Fail 'disconnected' }
        }
    }
} catch {
    if ($radio -and $radio.State -eq 'Off') { Fail 'off' }
    Fail $failure
} finally {
    if ($connection) { $connection.Dispose() }
}
`
