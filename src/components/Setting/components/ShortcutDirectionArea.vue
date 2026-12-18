<script setup lang="ts">
import {ref} from 'vue'
import {MAX_RADIUS, MIN_RADIUS} from '../../../../electron/lib/shortcutProfiles'

const props = defineProps<{
    x: number
    y: number
    radius: number
    half?: boolean
    editable?: boolean
}>()
const emit = defineEmits<{'update:radius': [radius: number]}>()
const area = ref<HTMLElement>()
const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]]
let drag: {id: number; x: number; y: number; radius: number} | undefined

function resize(value: number) {
    emit('update:radius', Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, Math.round(value * 100) / 100)))
}

function start(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return
    const button = event.currentTarget as HTMLButtonElement
    button.setPointerCapture(event.pointerId)
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY, radius: props.radius}
}

// 将拖动量投影到当前角的对角线。相对按下时的位置计算，点在手柄边缘时也不会跳变。
function move(event: PointerEvent, dx: number, dy: number) {
    if (!drag || event.pointerId !== drag.id || !area.value) return
    const rect = area.value.getBoundingClientRect()
    const shortSide = Math.min(rect.width, rect.height)
    if (!shortSide) return
    const delta = ((event.clientX - drag.x) * dx + (event.clientY - drag.y) * dy) / 2
    resize(drag.radius + delta / shortSide)
}

function end(event: PointerEvent) {
    if (drag?.id === event.pointerId) drag = undefined
}

function nudge(event: KeyboardEvent, dx: number, dy: number) {
    const horizontal = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')
    const vertical = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')
    if (!horizontal && !vertical) return
    event.preventDefault()
    event.stopPropagation()
    resize(props.radius + (horizontal * dx + vertical * dy) / 100)
}
</script>

<template>
    <div ref="area" class="area" :aria-hidden="!editable">
        <div
            class="bounds"
            :style="{left: x * 100 + '%', top: y * 100 + '%', width: radius * 200 + 'cqmin'}"
        >
            <div class="ring"></div>
            <div v-if="half" class="ring half"></div>
            <div v-if="editable" class="handles">
                <button
                    v-for="([dx, dy], index) in corners"
                    :key="index"
                    type="button"
                    class="handle"
                    :aria-label="$t('setting.shortcut.radius') + ' ' + Math.round(radius * 100) + '%'"
                    :style="{
                        left: dx > 0 ? '100%' : '0',
                        top: dy > 0 ? '100%' : '0',
                        cursor: dx === dy ? 'nwse-resize' : 'nesw-resize',
                    }"
                    @pointerdown="start"
                    @pointermove="move($event, dx, dy)"
                    @lostpointercapture="end"
                    @pointercancel="end"
                    @keydown="nudge($event, dx, dy)"
                ></button>
            </div>
        </div>
    </div>
</template>

<style scoped>
/* 以截图短边为单位，与执行器同步。裁掉屏幕外的部分，预览仍允许点击空白处新增映射。 */
.area {
    position: absolute;
    inset: 0;
    container-type: size;
    overflow: clip;
    pointer-events: none;
}
.bounds {
    position: absolute;
    aspect-ratio: 1;
    transform: translate(-50%, -50%);
}
/* 最小半径下也给中心点和四角各留独立鼠标命中区域，实圈继续按真实半径绘制。 */
.handles {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: max(100%, 36px);
    height: max(100%, 36px);
    outline: 1px dashed white;
}
.ring {
    position: absolute;
    inset: 0;
    border: 2px solid #66e6ff;
    border-radius: 50%;
    background: rgb(22 93 255 / 16%);
    box-shadow: 0 0 3px #111;
}
.half { inset: 25%; border: 1px dashed white; }
.handle {
    position: absolute;
    width: 14px;
    height: 14px;
    padding: 0;
    transform: translate(-50%, -50%);
    border: 2px solid white;
    border-radius: 3px;
    background: #165dff;
    box-shadow: 0 0 3px #111;
    pointer-events: auto;
    touch-action: none;
}
</style>
