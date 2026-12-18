<script setup lang="ts">
import {computed, ref, watch} from 'vue'
import ShortcutDirectionArea from './ShortcutDirectionArea.vue'

const props = defineProps<{
    visible: boolean
    image?: string | null
    devices: Array<{id: string; name: string}>
    deviceId: string
    loading: boolean
    mode?: 'point' | 'swipe'
    x: number
    y: number
    x2?: number
    y2?: number
    radius?: number
    half?: boolean
}>()

const emit = defineEmits(['update:visible', 'select-device', 'change'])

const imageRef = ref<HTMLImageElement | null>(null)
const point = ref({x: props.x, y: props.y})
const point2 = ref({x: props.x2 ?? 0.5, y: props.y2 ?? 0.2})
const radius = ref(props.radius)
// 滑动模式：第一次点击落起点，第二次点击落终点
const swipeStage = ref<'start' | 'end'>('start')

const isSwipe = computed(() => props.mode === 'swipe')
const title = computed(() => {
    if (isSwipe.value) return 'setting.shortcut.swipeTitle'
    return radius.value === undefined ? 'setting.shortcut.pointTitle' : 'setting.shortcut.areaTitle'
})
const hint = computed(() => {
    if (isSwipe.value) return 'setting.shortcut.swipeHint'
    return radius.value === undefined ? 'setting.shortcut.pointTip' : 'setting.shortcut.areaHint'
})
const imageReady = ref(false)
const imageFailed = ref(false)
const changedOrientation = ref(false)
let landscape: boolean | undefined
type Handle = 'start' | 'end'
let drag: {id: number; handle: Handle} | undefined

// 刷新截图只更新画面，保留草稿。切换设备或重新打开时重新取编辑器中的点位。
watch(
    () => [props.image, props.loading, props.visible, props.deviceId],
    () => {
        drag = undefined
        imageReady.value = false
        imageFailed.value = false
    },
)

const onImageLoad = (event: Event) => {
    const image = imageRef.value
    if (!image || event.target !== image || !props.visible) return
    const horizontal = image.naturalWidth > image.naturalHeight
    changedOrientation.value = landscape !== undefined && landscape !== horizontal
    landscape = horizontal
    imageReady.value = true
}

const deviceOptions = computed(() => {
    return props.devices.map((one) => ({label: one.name || one.id, value: one.id}))
})

watch(
    () => [props.x, props.y, props.x2, props.y2, props.radius, props.visible, props.deviceId, props.mode],
    () => {
        landscape = undefined
        changedOrientation.value = false
        point.value = {x: props.x, y: props.y}
        point2.value = {x: props.x2 ?? 0.5, y: props.y2 ?? 0.2}
        radius.value = props.radius
        swipeStage.value = 'start'
    },
)

const doClose = () => {
    emit('update:visible', false)
}

const onSelectDevice = (value: string) => {
    emit('select-device', value)
}

const pickRatio = (event: MouseEvent) => {
    const target = imageRef.value
    if (!target || !imageReady.value) {
        return null
    }
    const rect = target.getBoundingClientRect()
    if (
        !rect.width ||
        !rect.height ||
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
    ) {
        return null
    }
    return {
        x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
        y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    }
}

const doPick = (event: MouseEvent) => {
    const ratio = pickRatio(event)
    if (!ratio) {
        return
    }
    if (!isSwipe.value) {
        point.value = ratio
        return
    }
    if (swipeStage.value === 'start') {
        point.value = ratio
        swipeStage.value = 'end'
    } else {
        point2.value = ratio
        swipeStage.value = 'start'
    }
}

const startDrag = (event: PointerEvent, handle: Handle) => {
    if (!event.isPrimary || event.button !== 0 || !imageReady.value) return
    const marker = event.currentTarget as HTMLElement
    marker.setPointerCapture(event.pointerId)
    drag = {id: event.pointerId, handle}
}

const moveDrag = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return
    const ratio = pickRatio(event)
    if (!ratio) return
    if (drag.handle === 'start') point.value = ratio
    else point2.value = ratio
}

const endDrag = (event: PointerEvent) => {
    if (drag?.id === event.pointerId) drag = undefined
}

// 方向键按截图原始像素微调，窗口缩放和显示器比例不影响步长。
const nudge = (event: KeyboardEvent, handle: Handle) => {
    const image = imageRef.value
    if (!image || !imageReady.value) return
    const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')
    const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')
    if (!dx && !dy) return
    event.preventDefault()
    event.stopPropagation()
    const target = handle === 'start' ? point.value : point2.value
    target.x = Math.min(1, Math.max(0, target.x + dx / image.naturalWidth))
    target.y = Math.min(1, Math.max(0, target.y + dy / image.naturalHeight))
}

const doConfirm = () => {
    if (!imageReady.value || props.loading || !props.visible) return
    if (isSwipe.value) {
        emit('change', {x: point.value.x, y: point.value.y, x2: point2.value.x, y2: point2.value.y})
    } else if (radius.value !== undefined) {
        emit('change', {...point.value, radius: radius.value})
    } else {
        emit('change', {x: point.value.x, y: point.value.y})
    }
    doClose()
}

const percent = (value: number) => `${Number((value * 100).toFixed(2))}%`

const pointText = computed(() => {
    if (!isSwipe.value) {
        return `${percent(point.value.x)}, ${percent(point.value.y)}`
    }
    return `${percent(point.value.x)}, ${percent(point.value.y)} → ${percent(point2.value.x)}, ${percent(point2.value.y)}`
})

const lineStyle = computed(() => {
    return {
        x1: `${point.value.x * 100}%`,
        y1: `${point.value.y * 100}%`,
        x2: `${point2.value.x * 100}%`,
        y2: `${point2.value.y * 100}%`,
    }
})
</script>

<template>
    <a-modal :visible="props.visible" width="min(620px, 94vw)" :footer="false" title-align="start" @cancel="doClose">
        <template #title>
            <div class="font-bold">
                {{ $t(title) }}
            </div>
        </template>
        <div class="p-2">
            <div v-if="props.devices.length" class="mb-3 flex items-center gap-2">
                <span class="text-sm whitespace-nowrap">{{ $t('setting.shortcut.pickDevice') }}</span>
                <a-select
                    :model-value="props.deviceId"
                    class="flex-1"
                    :options="deviceOptions"
                    :disabled="props.devices.length < 2"
                    @change="onSelectDevice"
                />
                <a-button :disabled="loading" @click="onSelectDevice(deviceId)">{{ $t('common.refresh') }}</a-button>
            </div>
            <div v-if="props.loading" class="py-10 text-center text-sm text-gray-500">
                <a-spin />
                <div class="mt-2">{{ $t('setting.shortcut.capturing') }}</div>
            </div>
            <div v-else-if="props.image && !imageFailed && visible" class="flex justify-center bg-black rounded-lg">
                <div class="relative min-w-0">
                    <img
                        :key="props.image"
                        ref="imageRef"
                        :src="props.image"
                        class="block max-h-[52vh] max-w-full cursor-crosshair select-none"
                        draggable="false"
                        :alt="$t('setting.shortcut.deviceImage')"
                        @load="onImageLoad"
                        @error="imageFailed = true"
                        @click="doPick"
                    />
                    <svg v-if="isSwipe && imageReady" class="absolute inset-0 w-full h-full pointer-events-none">
                        <line
                            :x1="lineStyle.x1"
                            :y1="lineStyle.y1"
                            :x2="lineStyle.x2"
                            :y2="lineStyle.y2"
                            stroke="#f53f3f"
                            stroke-width="2"
                            stroke-dasharray="6 4"
                        />
                    </svg>
                    <template v-if="imageReady">
                        <ShortcutDirectionArea
                            v-if="!isSwipe && radius !== undefined"
                            v-model:radius="radius"
                            :x="point.x"
                            :y="point.y"
                            :half="half"
                            editable
                        />
                        <button
                            v-for="(marker, index) in isSwipe ? [point, point2] : [point]"
                            :key="index"
                            type="button"
                            class="absolute touch-none cursor-grab active:cursor-grabbing w-5 h-5 -ml-2.5 -mt-2.5 rounded-full border-2 border-solid border-white shadow focus-visible:outline"
                            :class="index ? 'bg-blue-500' : 'bg-red-500'"
                            :aria-label="
                                $t(
                                    !isSwipe
                                        ? 'setting.shortcut.point'
                                        : index
                                          ? 'setting.shortcut.pointEnd'
                                          : 'setting.shortcut.pointStart',
                                )
                            "
                            :style="{left: marker.x * 100 + '%', top: marker.y * 100 + '%'}"
                            @pointerdown="startDrag($event, index ? 'end' : 'start')"
                            @pointermove="moveDrag"
                            @lostpointercapture="endDrag"
                            @pointercancel="endDrag"
                            @keydown="nudge($event, index ? 'end' : 'start')"
                        ></button>
                    </template>
                </div>
            </div>
            <a-empty v-else :description="$t('setting.shortcut.pointEmpty')" />
            <div v-if="changedOrientation && imageReady" role="status" class="mt-2 text-sm text-amber-600">
                {{ $t('setting.shortcut.orientationChanged') }}
            </div>
            <div class="mt-3 flex flex-wrap gap-2 items-center justify-between">
                <div class="text-xs text-gray-500">
                    {{ $t(hint) }}
                    <span v-if="imageReady" class="ml-2">{{ pointText }}</span>
                    <span v-if="imageReady && radius !== undefined" class="ml-2">
                        {{ $t('setting.shortcut.radius') }} {{ percent(radius) }}
                    </span>
                </div>
                <a-space>
                    <a-button @click="doClose">{{ $t('common.cancel') }}</a-button>
                    <a-button type="primary" :disabled="!imageReady" @click="doConfirm">
                        {{ $t('common.confirm') }}
                    </a-button>
                </a-space>
            </div>
        </div>
    </a-modal>
</template>
