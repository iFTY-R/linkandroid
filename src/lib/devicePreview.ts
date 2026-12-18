import {onBeforeUnmount, onMounted, ref, watch} from 'vue'
import {useDeviceStore} from '../store/modules/device'
import {EnumDeviceStatus, type DeviceRecord} from '../types/Device'

// 每张原始 PNG 都会经过 ADB 和浏览器解码，多机浏览时限制同时处理的帧数。
let activeCaptures = 0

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
            inView.value = entry.isIntersecting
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
            cleanup(() => {
                cancelled = true
                clearTimeout(timer)
            })
            const poll = async () => {
                const runtime = device.runtime
                if (cancelled || !runtime || device.status !== EnumDeviceStatus.CONNECTED) return
                // 扩展客户端每秒推送，连续缺帧时再由 ADB 接管。手动截图和投屏启动优先。
                const stale = Date.now() - (runtime.previewUpdatedAt || 0) >= 3000
                if (
                    !stale ||
                    runtime.previewLoading ||
                    runtime.mirrorStarting ||
                    connection.capturing ||
                    activeCaptures >= 2
                ) {
                    timer = setTimeout(poll, stale ? 400 : 1000)
                    return
                }
                activeCaptures++
                try {
                    await store.refreshPreview(device, () => !cancelled)
                } finally {
                    activeCaptures--
                    if (!cancelled) timer = setTimeout(poll, runtime.previewError ? 8000 : 3000)
                }
            }
            void poll()
        },
    )
    return target
}
