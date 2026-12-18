<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, toRaw, watch} from 'vue'
import {useDeviceStore} from '../../store/modules/device'
import {clearMirrorHost, mergedHost, mergedRect, mirrorHosts, type MirrorHost} from '../../lib/mirrorHosts'
import {EnumDeviceStatus, type MirrorRect} from '../../types/Device'
import {Dialog} from '../../lib/dialog'
import {mirrorControlsDialog} from '../../lib/mirrorControls'
import {t} from '../../lang'
import {useMirrorToolbar} from './useMirrorToolbar'

const store = useDeviceStore()
const {mergedToolbar, clickMerged} = useMirrorToolbar()
const deviceOf = (id: string) => store.records.find((record) => record.id === id)
const device = computed(() => mergedHost.value && deviceOf(mergedHost.value.deviceId))
const area = ref<HTMLElement>()
const pending = computed(() => device.value?.runtime?.windowModePending)
const retrying = new Set<string>()

async function retry(host: MirrorHost) {
    const device = deviceOf(host.deviceId)
    if (!device || retrying.has(host.mirrorId) || device.runtime?.windowModePending) return
    if (device.status !== EnumDeviceStatus.CONNECTED) {
        Dialog.tipError(t('device.windowMode.reconnect'))
        return
    }
    retrying.add(host.mirrorId)
    try {
        // 已有投屏时只切换布局。新进程由启动回调接管占位，避免与自动投屏重复启动。
        if (store.isMirroring(device)) await store.changeMirrorWindow(device, host.mode)
        else await store.doMirror(device)
    } finally {
        retrying.delete(host.mirrorId)
    }
}

async function detach(host: MirrorHost, lost = false) {
    const device = deviceOf(host.deviceId)
    if (!device || host.offline) return clearMirrorHost(host.deviceId)
    const controller = device.runtime?.mirrorController
    if (controller?.mirrorId !== host.mirrorId) return
    await store.changeMirrorWindow(device, lost ? 'recover' : 'normal')
    // 宿主被系统销毁时，子窗口也可能已被销毁。仅在原连接仍有效时恢复独立投屏。
    if (lost && mirrorHosts.get(host.deviceId)?.mirrorId === host.mirrorId) {
        clearMirrorHost(host.deviceId)
        if (device.runtime?.mirrorController === controller) {
            await store.restartMainMirror(device, toRaw(controller))
        }
    }
}

// 连续拖动只保留最新尺寸，避免大量过期请求阻塞分离。
const sizes = new Map<string, MirrorRect>()
const resizing = new Set<string>()
async function resize(host: MirrorHost, rect?: MirrorRect) {
    if (!rect || host.offline) return
    const id = host.mirrorId
    sizes.set(id, rect)
    if (resizing.has(id)) return
    resizing.add(id)
    try {
        while (sizes.has(id)) {
            const next = sizes.get(id)!
            sizes.delete(id)
            const controller = deviceOf(host.deviceId)?.runtime?.mirrorController
            if (controller?.mirrorId !== id || mirrorHosts.get(host.deviceId) !== host) return
            await controller.resizeMirrorHost?.(host.mode, next)
        }
    } catch {
        if (mirrorHosts.get(host.deviceId) === host) Dialog.tipError(t('device.windowMode.failed'))
    } finally {
        resizing.delete(id)
        sizes.delete(id)
    }
}

let frame = 0
function refresh() {
    if (frame || !mergedHost.value) return
    frame = requestAnimationFrame(() => {
        frame = 0
        if (mergedHost.value) void resize(mergedHost.value, mergedRect())
    })
}

const observer = new ResizeObserver(refresh)
const dialogs = new MutationObserver(refresh)
watch(
    [area, pending, mergedHost],
    () => {
        observer.disconnect()
        dialogs.disconnect()
        if (area.value && !mergedHost.value?.offline) {
            observer.observe(area.value)
            dialogs.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['style'],
            })
            refresh()
        }
    },
    {flush: 'post'},
)

let unsubscribe: (() => void) | undefined
onMounted(() => {
    window.addEventListener('resize', refresh)
    window.__page.onBroadcast('MirrorDisplayChange', refresh)
    unsubscribe = window.$mapi.scrcpy.onHostEvent?.((id, action, rect) => {
        const host = Array.from(mirrorHosts.values()).find((item) => item.mirrorId === id && item.mode === 'desktop')
        if (!host) return
        if (action === 'retry') void retry(host)
        else if (action === 'resize') void resize(host, rect)
        else void detach(host, action === 'lost')
    })
})
onBeforeUnmount(() => {
    unsubscribe?.()
    observer.disconnect()
    dialogs.disconnect()
    cancelAnimationFrame(frame)
    window.removeEventListener('resize', refresh)
    window.__page.offBroadcast('MirrorDisplayChange', refresh)
})
</script>

<template>
    <aside v-if="mergedHost" class="flex flex-col shrink-0 h-full bg-black text-white" style="width: min(36vw, 520px)">
        <header class="flex items-center gap-2 px-3 h-10 shrink-0 bg-gray-800">
            <span class="flex-1 truncate">{{ device?.name || mergedHost.deviceId }}</span>
            <a-button
                v-if="!mergedHost.offline && device?.runtime?.mirrorController?.controls"
                size="mini"
                :title="$t('device.control.title')"
                :aria-label="$t('device.control.title')"
                @click="mirrorControlsDialog?.toggleDialog(true, device)"
            >
                <template #icon><i-lucide-keyboard /></template>
            </a-button>
            <a-button size="mini" :disabled="pending" @click="detach(mergedHost)">
                {{ $t('device.windowMode.detach') }}
            </a-button>
        </header>
        <div class="flex flex-1 min-h-0">
            <div id="merged-mirror-area" ref="area" class="flex flex-1 min-w-0 items-center justify-center">
                <div v-if="mergedHost.offline" class="text-center">
                    <p class="mb-3">{{ $t('device.windowMode.offline') }}</p>
                    <a-button type="primary" @click="retry(mergedHost)">{{ $t('device.windowMode.retry') }}</a-button>
                </div>
                <icon-loading v-else-if="pending" />
            </div>
            <div
                v-if="mergedToolbar"
                class="shrink-0 h-full"
                @click.prevent="clickMerged"
                @auxclick.prevent
                v-html="mergedToolbar"
            />
        </div>
    </aside>
</template>
