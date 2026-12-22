import {computed, onBeforeUnmount, onMounted, reactive, shallowRef, watch} from 'vue'
import {SHORTCUT_CONFIG_KEY} from '../../../electron/lib/shortcutKeys'
import {activeProfile, sessionShortcuts, type ProfileState, type ShortcutItem} from '../../../electron/lib/shortcutProfiles'
import {t} from '../../lang'
import {panelButtonLabels} from '../../lib/devicePanel'
import {recordingSessions} from '../../lib/deviceRecording'
import {Dialog} from '../../lib/dialog'
import {mirrorControlsDialog} from '../../lib/mirrorControls'
import {mergedHost} from '../../lib/mirrorHosts'
import {toolbarHtml} from '../../lib/mirrorToolbarView'
import {shortcutLabel} from '../../lib/shortcutLabels'
import {useDeviceStore} from '../../store/modules/device'
import {useSettingStore} from '../../store/modules/setting'
import {createMirrorAutomation} from './mirrorAutomation'
import type {AutomationEvent, AutomationListener} from '../../types/MirrorAutomation'
import {
    EnumDeviceStatus, type DeviceConnection, type DeviceRecord, type DeviceRuntime, type MirrorToolbarOptions,
    type MirrorWindowMode, type ShellController,
} from '../../types/Device'

type Session = {
    device: DeviceRecord
    connection: DeviceConnection
    controller: ShellController
    mode?: MirrorWindowMode
    options: MirrorToolbarOptions
}

const nativeKeys: Record<string, string> = {
    back: 'B', home: 'H', recent: 'S', notification: 'N', power: 'P',
    volume_up: '↑', volume_down: '↓', rotate: 'R', screen_on: 'Shift+O', screen_off: 'O', fit: 'W',
}
const windowActions = ['rotate', 'screen_on', 'screen_off', 'fit']
const windowLabels: Record<string, string> = {
    screen_on: 'panel.screenOn', screen_off: 'panel.screenOff', fit: 'panel.fit', controls: 'device.control.title',
}

/** 单机空值继承默认设置，窗口菜单只覆盖本次投屏。 */
export function toolbarEnabled(device: DeviceRecord, preference: string) {
    const enabled = (device.setting?.panelShow || preference) !== 'no'
    return device.runtime?.mirrorController?.toolbarVisible ?? enabled
}

function toolbarOptions(
    device: DeviceRecord, controller: ShellController, mode: MirrorWindowMode | undefined,
    ordinary: ShortcutItem[], profiles?: ProfileState,
): MirrorToolbarOptions {
    const collapsed = !!controller.toolbarCollapsed
    const labels: Record<string, string> = {
        collapse: t('panel.collapse'),
        expand: t('panel.expand'),
        screenshot_copy: t(panelButtonLabels.screenshot_copy),
    }
    // 虚拟应用只能取自身窗口的帧，手机导航和录制始终属于主屏。
    if (controller.captureFrame) {
        const capture = sessionShortcuts({ordinary: [], mapping: []}, device.id)
            .find((item) => item.action.buttonId === 'screenshot_copy')
        if (capture) labels.screenshot_copy += '  ' + shortcutLabel(capture)
        return {labels, collapsed, recording: false, nativeActions: false}
    }
    const nativeActions = !!controller.invokeToolbar && mode !== 'desktop' && mode !== 'merged'
    if (nativeActions && mode !== 'fullscreen') labels.automation = t('panel.automation')
    const status = recordingSessions.get(device.id)?.status?.() || 'idle'
    const recording = status === 'recording'
    const keys = sessionShortcuts({
        ordinary: Array.isArray(ordinary) ? ordinary : [],
        mapping: (profiles && activeProfile(profiles, device.id)?.items) || [],
    }, device.id, controller.controls)
    const actions = ['power', 'volume_up', 'volume_down', 'volume_mute', 'screenshot_copy', 'record_toggle',
        'notification', 'back', 'home', 'recent']
    if (nativeActions) actions.push(...windowActions)
    if (controller.controls) actions.push('controls')
    const modifier = (controller.shortcutModifier || 'lalt,lsuper').split(',')[0]
        .replace(/([lr])(alt|ctrl|super)/g, (_, side, key) =>
            side.toUpperCase() + (key === 'super' ? 'Win' : key === 'ctrl' ? 'Ctrl' : 'Alt'))
    for (const action of actions) {
        let label = windowLabels[action] || panelButtonLabels[action]
        if (action === 'record_toggle') {
            label = recording ? 'device.stopRecord' : status === 'idle' ? 'device.startRecord' : 'panel.recordResult'
        }
        const bindings = keys.filter((item) => item.action.type === 'panel' && item.action.buttonId === action)
        const hint = bindings.map(shortcutLabel).join(' / ') || (nativeKeys[action] && modifier + '+' + nativeKeys[action])
        labels[action] = t(label) + (hint ? '  ' + hint : '')
    }
    return {labels, collapsed, recording, nativeActions}
}

/** 常驻主布局统一同步三种宿主，设备卡被过滤或离开设备页时仍可操作。 */
export function useMirrorToolbar() {
    const store = useDeviceStore()
    const settings = useSettingStore()
    const preference = settings.configGet('Device.panelShow', 'yes')
    const ordinary = settings.configGet(SHORTCUT_CONFIG_KEY, [])
    const profiles = shallowRef<ProfileState>()
    let revision = 0
    async function reload() {
        const request = ++revision
        const state = await window.$mapi.serve.shortcutProfiles().catch(() => undefined)
        if (request === revision) profiles.value = state
    }

    // 侧窗收起时仍能看到运行标记。仅在任务启停时更新快捷栏，避免识别心跳触发重绘。
    const running = reactive(new Set<string>())
    const restored = new WeakSet<ShellController>()
    const sessions = computed(() => {
        const result = new Map<string, Session>()
        for (const device of store.records) {
            const runtime: DeviceRuntime | undefined = device.runtime
            if (device.status !== EnumDeviceStatus.CONNECTED || !runtime?.connection) continue
            const connection = runtime.connection
            function add(controller: ShellController | null, mode?: MirrorWindowMode) {
                if (!controller?.mirrorId || !controller.setToolbar || controller.isRunning?.() === false) return
                const options = toolbarOptions(device, controller, mode, ordinary.value, profiles.value)
                // 启动时可能正在恢复全屏或合并布局。等首次布局确认后才提供入口和自动监听。
                if (runtime?.windowModePending && !restored.has(controller)) delete options.labels.automation
                if (options.labels.automation && running.has(controller.mirrorId)) {
                    options.automationRunning = true
                    options.labels.automation += ' · ' + t('status.running')
                }
                result.set(controller.mirrorId, {device, connection, controller, mode, options})
            }
            if (toolbarEnabled(device, preference.value)) add(runtime.mirrorController, runtime.windowMode)
            if ((device.setting?.panelShow || preference.value) !== 'no') {
                for (const app of runtime.appMirrors) {
                    if (app.controller?.captureFrame) add(app.controller)
                }
            }
        }
        return result
    })

    // 自动监听属于投屏会话，侧窗按需创建。折叠、失焦和界面重绘均不能重复拉起监听。
    const editors = new Map<string, ReturnType<typeof createEditor>>()
    function createEditor(id: string, {device, controller, connection}: Session) {
        let instance = 0
        const current = () => sessions.value.get(id)?.controller === controller &&
            device.runtime?.connection === connection && controller.isRunning?.() !== false
        // 自动规则可能在用户首次打开侧窗前就已完成。保留启动信息和最近步骤，限制长时监听的积压。
        const latest = new Map<AutomationEvent['type'], AutomationEvent>()
        const steps: AutomationEvent[] = []
        function deliver(event: AutomationEvent) {
            if (event.type === 'status') {
                if (event.status === 'running') running.add(id)
                else if (event.status !== 'stopping') running.delete(id)
            }
            if (instance) window.$mapi.scrcpy.automationEvent(id, instance, event)
            else if (event.type === 'ruleProgress') {
                if (steps.length >= 300) steps.shift()
                steps.push(event)
            } else {
                latest.delete(event.type)
                latest.set(event.type, event)
            }
        }
        const session = createMirrorAutomation(device, current, deliver, controller)
        void session.restore(!restored.has(controller))
        restored.add(controller)
        return {
            session,
            get instance() { return instance },
            attach(target: number) {
                instance = target
                session.handle({type: 'ready'})
                for (const event of latest.values()) {
                    window.$mapi.scrcpy.automationEvent(id, instance, event)
                    if (event.type === 'ruleStarted') {
                        for (const step of steps) window.$mapi.scrcpy.automationEvent(id, instance, step)
                    }
                }
                latest.clear()
                steps.length = 0
            },
        }
    }

    function releaseEditor(id: string) {
        editors.get(id)?.session.dispose()
        editors.delete(id)
        running.delete(id)
    }

    // 只在确认模式切换后交接。跟随器接收普通快照，避免向 preload 传递 Vue 代理或设备信息。
    watch(sessions, (next, previous) => {
        previous?.forEach(({controller, connection}, id) => {
            const current = next.get(id)
            if (controller !== current?.controller || connection !== current.connection) {
                releaseEditor(id)
                controller.setToolbar?.(null)
            } else if (!current.options.labels.automation) releaseEditor(id)
        })
        next.forEach((binding, id) => {
            const {controller, connection, mode, options} = binding
            const last = previous?.get(id)
            if (last?.controller === controller && last.connection === connection && last.mode === mode &&
                JSON.stringify(last.options) === JSON.stringify(options)) return
            controller.setToolbar?.(options, mode)
            if (options.labels.automation && !editors.has(id)) editors.set(id, createEditor(id, binding))
        })
    }, {immediate: true, flush: 'post'})

    async function dispatch(id: string, action: string) {
        const session = sessions.value.get(id)
        if (!session || session.mode === 'fullscreen') return
        const {device, connection, controller, options} = session
        const current = () => sessions.value.get(id)?.controller === controller &&
            device.runtime?.connection === connection && controller.isRunning?.() !== false
        if (!current() || (!controller.captureFrame && device.runtime?.windowModePending)) return
        if (!Object.hasOwn(options.labels, action) || options.collapsed !== (action === 'expand')) return
        if (action === 'collapse' || action === 'expand') {
            controller.toolbarCollapsed = action === 'collapse'
        } else if (action === 'controls') {
            try {
                if (session.mode !== 'merged') await window.$mapi.app.windowOpen('main')
                if (current()) mirrorControlsDialog.value?.toggleDialog(true, device)
            } catch {
                if (current()) Dialog.tipError(t('device.windowMode.failed'))
            }
        } else if (windowActions.includes(action)) {
            const sent = await controller.invokeToolbar?.(action).catch(() => false)
            if (!sent && current()) Dialog.tipError(t('panel.windowUnavailable'))
        } else {
            await store.panelAction(device, action, 'native', id)
        }
    }

    const mergedToolbar = computed(() => {
        const host = mergedHost.value
        if (!host || host.offline) return ''
        const session = sessions.value.get(host.mirrorId)
        if (!session) return ''
        return toolbarHtml({...session.options, embedded: true, left: false, nativeActions: false})
    })
    function clickMerged(event: MouseEvent) {
        const host = mergedHost.value
        const link = event.target instanceof Element && event.target.closest('a')
        if (link && host && !host.offline) void dispatch(host.mirrorId, link.pathname.slice('/tool/'.length))
    }

    // 同一设备重连、同一镜像重新创建侧窗时，都不能复用前一轮的脚本控制器。
    const automation: AutomationListener = (id, instance, command) => {
        const editor = editors.get(id)
        if (!command) {
            if (editor?.instance === instance) releaseEditor(id)
            return
        }
        const binding = sessions.value.get(id)
        if (!binding?.options.labels.automation) return
        if (command.type === 'ready') {
            if (editor?.instance) releaseEditor(id)
            const current = editors.get(id) || createEditor(id, binding)
            editors.set(id, current)
            current.attach(instance)
        } else if (editor?.instance === instance) {
            editor.session.handle(command)
        }
    }

    let unsubscribe: (() => void) | undefined
    let unsubscribeAutomation: (() => void) | undefined
    onMounted(() => {
        if (!window.$mapi.app.isPlatform('win')) return
        unsubscribe = window.$mapi.scrcpy.onToolbarAction(dispatch)
        unsubscribeAutomation = window.$mapi.scrcpy.onAutomation(automation)
        window.__page.onBroadcast('ShortcutProfilesChange', reload)
        void reload()
    })
    onBeforeUnmount(() => {
        revision++
        unsubscribe?.()
        unsubscribeAutomation?.()
        editors.forEach((_, id) => releaseEditor(id))
        window.__page.offBroadcast('ShortcutProfilesChange', reload)
        sessions.value.forEach(({controller}) => controller.setToolbar?.(null))
    })
    return {mergedToolbar, clickMerged}
}
