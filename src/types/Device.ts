import {ComputedRef} from 'vue'
import type {MirrorControls} from '../../electron/lib/shortcutProfiles'
import type {AdAudioEvent, AdAudioSession} from './MirrorAutomation'

export enum EnumDeviceStatus {
    WAIT_CONNECTING = 'waitConnecting',
    CONNECTED = 'connected',
    DISCONNECTED = 'disconnected',
}

export enum EnumDeviceType {
    USB = 'usb',
    WIFI = 'wifi',
}

export type DeviceRaw = {
    id: string
    type?: string
    model?: string
    [key: string]: unknown
}

export type DeviceSetting = {
    // 显示在顶部菜单（托盘），'yes' 才列出
    trayShow?: string
    autoMirror?: string
    dimWhenMirror?: string
    alwaysTop?: string
    mirrorSound?: string
    /** 单机音源。空值由客户端选择，显式命令行参数优先。 */
    mirrorAudioSource?: string
    previewImage?: string
    videoBitRate?: string
    maxFps?: string
    scrcpyArgs?: string
    panelShow?: string
    powerSaveBlock?: string
    windowBorderless?: string
    /** 空值继承全局启动布局，仅作用于 Windows 主屏投屏。 */
    mirrorWindowMode?: string
    appPackage?: string
    appDisplaySize?: string
    appDisplayDpi?: string
    /** 设备本地收藏的 Android 目录，随设备设置一起保存和迁移。 */
    fileFavorites?: string[]
}

export type MirrorRect = {x: number; y: number; width: number; height: number}
export type MirrorHostMode = 'merged' | 'desktop'
export type MirrorHostListener = (id: string, action: 'resize' | 'detach' | 'retry' | 'lost', rect?: MirrorRect) => void
export type MirrorWindowMode = 'normal' | 'left' | 'right' | 'fullscreen' | MirrorHostMode
export type MirrorWindowAction = MirrorWindowMode | 'exitFullscreen' | 'recover'

/** 工具窗只接收当前会话的展示数据，操作目标始终由主窗口解析。 */
export type MirrorToolbarOptions = {
    labels: Record<string, string>
    collapsed: boolean
    recording: boolean
    automationRunning?: boolean
    nativeActions: boolean
}

export type ShellController = {
    setToolbar?: (options: MirrorToolbarOptions | null, mode?: MirrorWindowMode) => void
    invokeToolbar?: (action: string) => Promise<boolean>
    toolbarCollapsed?: boolean
    toolbarVisible?: boolean
    /** 标识本次镜像进程，防止同设备多窗口间串用帧。 */
    mirrorId?: string
    /** 只保留与声音有关的启动参数，区分正在使用的配置和下次启动偏好。 */
    audioArgs?: string[]
    /** 只允许当前主屏控制器启动对应的进程音频会话。 */
    startAdAudio?: (notify: (event: AdAudioEvent) => void) => AdAudioSession
    /** 投屏启动时实际指定的 MOD，缺省表示沿用客户端默认值。 */
    shortcutModifier?: string
    /** 仅本次 Windows 主屏会话持有，重投时从默认开关重新创建。 */
    controls?: MirrorControls & {ime: boolean; pending: boolean}
    setMirrorControls?: (controls: MirrorControls) => Promise<boolean>
    sendMirrorText?: (value: string) => Promise<boolean>
    pasteMirrorText?: (value: string) => Promise<boolean>
    captureFrame?: () => Promise<string>
    stop: () => void
    send: (data: string) => void
    result: () => Promise<string>
    // 进程是否仍在运行（已结束的控制器可以用来识别残留的运行态）
    isRunning?: () => boolean
    setWindowMode?: (action: MirrorWindowAction, rect?: MirrorRect) => Promise<MirrorWindowMode>
    resizeMirrorHost?: (mode: MirrorHostMode, rect: MirrorRect) => Promise<void>
}

/** 历史线路只保存连接参数与原有偏好，不持有控制器、截图或嵌套线路。 */
export type WirelessRoute = Pick<DeviceRecord, 'id' | 'name' | 'type' | 'raw' | 'setting' | 'tailscaleNodeId'>

export type DeviceRecord = {
    id: string
    type: EnumDeviceType
    name: string | null
    raw: DeviceRaw
    wirelessSerial?: string
    wirelessRoutes?: WirelessRoute[]
    /** 仅在用户开启上线重连时保存，防止地址复用后连接另一台设备。 */
    tailscaleNodeId?: string

    status?: any
    runtime?: any
    screenshot?: string | null
    setting?: DeviceSetting
}

export type AppMirror = {
    package: string
    name: string
    controller: ShellController | null
}

/** 截图忙态仅属于当前连接，断线前的任务结束时只能释放自己的状态。 */
export type DeviceConnection = {
    capturing: boolean
}

export type DeviceRuntime = {
    status: EnumDeviceStatus
    /** 最近一次 ADB 枚举的原始状态，设备消失时为空。 */
    adbState?: string
    /** 每次连接生成新的标识，防止旧截图在同一序列号重连后交付。 */
    connection?: DeviceConnection
    /** 仅主投屏的启动反馈，独立应用窗口使用各自的控制器。 */
    mirrorStarting?: boolean
    mirrorError?: string
    mirrorController: ShellController | null
    windowMode?: MirrorWindowMode
    windowModePending?: boolean
    // 摄像头投屏独立于屏幕投屏，单独保存进程控制器，便于设备断开或重复启动时收尾
    cameraController: ShellController | null
    // 应用投屏支持同时投屏多个应用，每个应用对应一个独立的 scrcpy 虚拟屏窗口
    appMirrors: AppMirror[]
    screenBrightness?: number
    previewImage: string
    /** 预览帧及更新时间限于当前连接，不能沿用离线前或另一设备的画面。 */
    previewUpdatedAt?: number
    previewLoading?: boolean
    previewError?: string
}

export type DeviceGroup = {
    id: string
    name: string
    deviceIds: string[]
}
