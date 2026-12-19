import {onBeforeUnmount, onMounted, ref, watch} from 'vue'
import {useDeviceStore} from '../store/modules/device'
import {EnumDeviceStatus, type DeviceRecord} from '../types/Device'

// 多机按入队顺序补帧，空位释放时直接唤醒下一张卡片，避免每台设备定时争抢。
const pendingCaptures = new Set<() => Promise<void>>()
let activeCaptures = 0

function drainCaptures() {
    while (activeCaptures < 2 && pendingCaptures.size) {
        const poll = pendingCaptures.values().next().value!
        pendingCaptures.delete(poll)
        activeCaptures++
        void poll().finally(() => {
            activeCaptures--
            drainCaptures()
        })
    }
}

/** 仅为可见卡片补充首帧和缺失的推送。切换页面、关闭预览或更换连接时作废在途请求。 */
export function useDevicePreview(record: () => DeviceRecord) {
    const store = useDeviceStore()
    const target = ref<HTMLElement>()
    const inView = ref(false)
    const foreground = ref(!document.hidden)
    const updateVisibility = () => {
        foreground.value = !document.hidden
    }
    onMounted(() => document.addEventListener('visibilitychange', updateVisibility))
    onBeforeUnmount(() => document.removeEventListener('visibilitychange', updateVisibility))

    watch(target, (element, _, cleanup) => {
        inView.value = false
        if (!element) return
        const observer = new IntersectionObserver(([entry]) => {
            if (element === target.value) inView.value = entry.isIntersecting
        })
        observer.observe(element)
        cleanup(() => observer.disconnect())
    })

    watch(
        [inView, foreground, record, () => record().runtime?.connection, () => record().runtime?.previewImage],
        ([visible, showing, device, connection, preference], _, cleanup) => {
            if (device.raw?.seedConnected || window.__TEST_MODE__) return
            if (!visible || !showing || !connection || preference !== 'yes') {
                device.screenshot = null
                if (device.runtime) {
                    device.runtime.previewUpdatedAt = undefined
                    device.runtime.previewError = ''
                }
                return
            }
            let cancelled = false
            let timer: ReturnType<typeof setTimeout>
            const enqueue = () => {
                pendingCaptures.add(poll)
                drainCaptures()
            }
            cleanup(() => {
                cancelled = true
                clearTimeout(timer)
                pendingCaptures.delete(poll)
            })
            const poll = async () => {
                const runtime = device.runtime
                if (cancelled || document.hidden || !runtime || device.status !== EnumDeviceStatus.CONNECTED) return
                // 扩展客户端每秒推送，连续缺帧时再由 ADB 接管。手动截图和投屏启动优先。
                const remaining = 3000 - (Date.now() - (runtime.previewUpdatedAt || 0))
                if (remaining > 0 || runtime.previewLoading || runtime.mirrorStarting || connection.capturing) {
                    timer = setTimeout(enqueue, remaining > 0 ? Math.min(remaining, 3000) : 400)
                    return
                }
                try {
                    await store.refreshPreview(device, () => !cancelled)
                } finally {
                    if (!cancelled) timer = setTimeout(enqueue, runtime.previewError ? 8000 : 3000)
                }
            }
            enqueue()
        },
    )
    return target
}
