<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, watch} from 'vue'
import {shortcutLabel} from '../../../lib/shortcutLabels'
import {DEFAULT_RADIUS, isDirectional, isFpsAction, type ShortcutItem} from '../../../../electron/lib/shortcutProfiles'
import ShortcutDirectionArea from './ShortcutDirectionArea.vue'

const props = defineProps<{
    deviceId: string
    items: ShortcutItem[]
    editable?: boolean
    compact?: boolean
}>()
const emit = defineEmits<{
    add: [point: {x: number; y: number}]
    reset: [item: ShortcutItem]
}>()
const area = ref<HTMLElement>()
const visible = ref(false)
const frame = ref('')
const failed = ref(false)
const markers = computed(() => props.items.filter(({action}) =>
    isDirectional(action.type) || isFpsAction(action.type) || ['tap', 'longPress', 'multiTap', 'drag', 'swipe'].includes(action.type),
))

// 截图按完成时间串行调度。窗口隐藏、方案折叠或切换设备后作废旧帧和定时器。
let observer: IntersectionObserver
let inView = false
function updateVisibility() {
    visible.value = inView && !document.hidden
}
onMounted(() => {
    observer = new IntersectionObserver(([entry]) => {
        inView = entry.isIntersecting
        updateVisibility()
    })
    observer.observe(area.value!)
    document.addEventListener('visibilitychange', updateVisibility)
})
onBeforeUnmount(() => {
    observer.disconnect()
    document.removeEventListener('visibilitychange', updateVisibility)
})

// 截图请求失败和图片解码失败都要清掉旧帧，避免在过期画面上编辑坐标。
function onFrameError() {
    frame.value = ''
    failed.value = true
}

watch([() => props.deviceId, visible], ([id, showing], _, cleanup) => {
    frame.value = ''
    failed.value = false
    if (!id || !showing) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    cleanup(() => {
        cancelled = true
        clearTimeout(timer)
    })
    async function capture() {
        try {
            const png = await window.$mapi.adb.screencap(id)
            if (cancelled) return
            if (!png) throw new Error('Empty screenshot')
            frame.value = 'data:image/png;base64,' + png
            failed.value = false
        } catch {
            if (cancelled) return
            onFrameError()
        }
        timer = setTimeout(capture, failed.value ? 3000 : 1000)
    }
    void capture()
}, {flush: 'sync'})

// 只使用图片本身的边界。比例与动作执行器一致，旋转后浏览器按新尺寸重排所有标记。
function addAt(event: MouseEvent) {
    if (!props.editable || event.detail > 1) return
    const rect = (event.currentTarget as HTMLImageElement).getBoundingClientRect()
    if (rect.width && rect.height) {
        emit('add', {x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height})
    }
}
</script>

<template>
    <div ref="area" class="preview" :class="{compact}">
        <div v-if="frame" class="screen">
            <img
                :src="frame"
                :alt="$t('setting.profile.screen')"
                :class="{'cursor-crosshair': editable}"
                draggable="false"
                @click="addAt"
                @error="onFrameError"
            />
            <template v-for="item in markers" :key="item.id">
                <ShortcutDirectionArea
                    v-if="isDirectional(item.action.type)"
                    :x="item.action.x ?? 0.5"
                    :y="item.action.y ?? 0.5"
                    :radius="item.action.radius ?? DEFAULT_RADIUS"
                    :half="item.action.type === 'halfJoystick'"
                />
                <svg v-if="item.action.type === 'swipe'" class="path" aria-hidden="true">
                    <line
                        :x1="(item.action.x ?? 0.5) * 100 + '%'"
                        :y1="(item.action.y ?? 0.5) * 100 + '%'"
                        :x2="(item.action.x2 ?? 0.5) * 100 + '%'"
                        :y2="(item.action.y2 ?? 0.2) * 100 + '%'"
                        stroke="#66e6ff" stroke-width="3" stroke-dasharray="5 3"
                    />
                    <circle
                        :cx="(item.action.x2 ?? 0.5) * 100 + '%'"
                        :cy="(item.action.y2 ?? 0.2) * 100 + '%'"
                        r="4" fill="#66e6ff" stroke="#172554"
                    />
                </svg>
                <kbd
                    class="marker"
                    :style="{left: (item.action.x ?? 0.5) * 100 + '%', top: (item.action.y ?? 0.5) * 100 + '%'}"
                    :title="editable ? shortcutLabel(item) + ' · ' + $t('setting.profile.resetHint') : shortcutLabel(item)"
                    @dblclick.stop="editable && emit('reset', item)"
                >
                    <span :class="{right: (item.action.x ?? 0.5) > 0.5, below: (item.action.y ?? 0.5) < 0.3}">
                        {{ shortcutLabel(item) }}
                    </span>
                </kbd>
            </template>
        </div>
        <span v-else class="text-xs">{{ $t(failed ? 'setting.shortcut.captureFailed' : 'setting.profile.loading') }}</span>
    </div>
</template>

<style scoped>
.preview {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 72px;
    padding: 12px;
    border-radius: 8px;
    background: var(--color-fill-2);
}
.screen { position: relative; max-width: 100%; }
img { display: block; max-width: 100%; max-height: min(38vh, 360px); }
.compact img { max-height: 192px; }
.path { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.marker {
    position: absolute;
    width: 10px;
    height: 10px;
    transform: translate(-50%, -50%);
    border: 2px solid white;
    border-radius: 50%;
    background: #165dff;
    box-shadow: 0 0 3px #111;
    user-select: none;
}
.marker span {
    position: absolute;
    bottom: 100%;
    left: 0;
    padding: 1px 5px;
    font-size: 12px;
    line-height: 18px;
    max-width: 12em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: white;
    background: #1745ae;
    border-radius: 4px;
}
.marker .right { left: auto; right: 0; }
.marker .below { top: 100%; bottom: auto; }
</style>
