import {computed, ref} from 'vue'
import type {AudioEvent, AudioOperation, BluetoothCandidate} from '../../../../electron/mapi/bluetooth/render'

// 设备设置、投屏声音与帮助页共享电脑上的接收器。面板关闭后，已建立的接收继续工作。
export const devices = ref<BluetoothCandidate[]>([])
export const selected = ref('')
export const target = computed(() => devices.value.find((item) => item.id === selected.value))
export const phase = ref<'idle' | AudioOperation | 'connected'>('idle')
export const notice = ref('')
export const service = ref('')
const panels = new Set<symbol>()
let request = 0

export function stop() {
    request++
    const receiving = phase.value === 'connected'
    window.$mapi.bluetooth.stop()
    phase.value = 'idle'
    notice.value = receiving ? 'stopped' : 'canceled'
}

export function run(action: AudioOperation, paired = false) {
    if (phase.value !== 'idle') return
    if (action !== 'scan' && (!target.value || target.value.paired !== (action === 'open'))) return
    const token = ++request
    phase.value = action
    notice.value = paired ? 'paired' : ''
    service.value = ''
    const receive = (event: AudioEvent) => {
        if (token !== request) return
        if (event.type === 'service') {
            service.value = event.state
            return
        }
        if (event.type === 'opened') {
            phase.value = 'connected'
            return
        }
        request++
        phase.value = 'idle'
        if (event.type === 'paired') {
            // 配对地址与 Windows 媒体端点 ID 格式不同，重扫后要求用户明确选择音源。
            selected.value = ''
            devices.value = []
            run('scan', true)
            return
        }
        if (event.type === 'devices') {
            devices.value = event.items
            if (!target.value) selected.value = ''
            if (event.incomplete) notice.value = 'incomplete'
            else if (!devices.value.length) notice.value = paired ? 'pending' : 'empty'
            else if (!paired) notice.value = 'choose'
        }
        if (event.type === 'error') {
            notice.value = event.reason
            if (action === 'scan' || ['off', 'adapter', 'stale', 'already'].includes(event.reason)) {
                devices.value = []
                selected.value = ''
            }
        }
    }
    try {
        window.$mapi.bluetooth.start(action, action === 'scan' ? '' : selected.value, receive)
    } catch {
        receive({type: 'error', reason: 'component'})
    }
}

/** 最后一个入口收起时取消在途请求。已建立的连接由停止按钮或应用退出释放。 */
export function panelVisibility(panel: symbol, visible: boolean) {
    if (visible) {
        panels.add(panel)
        if (panels.size === 1 && phase.value === 'idle') run('scan')
    } else if (panels.delete(panel) && !panels.size && phase.value !== 'connected' && phase.value !== 'idle') {
        stop()
    }
}
