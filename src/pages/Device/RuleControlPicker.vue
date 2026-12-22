<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef} from 'vue'
import type {CustomMirrorRule, RuleScreen} from '../../types/MirrorAutomation'
import {
    controlRect, fieldLabels, fieldProblem, hitControl, pickFields, pickRuleControl, snapshotLifetime,
    type PickField, type PickMode, type PickTarget,
} from '../../lib/mirrorRulePicker'

const props = defineProps<{draft: CustomMirrorRule; target: PickTarget; busy: boolean; active: boolean}>()
const emit = defineEmits<{inspect: []; close: []; apply: [rule: CustomMirrorRule, mode: PickMode]}>()

// 画面仅在选取期间驻留，退出、重读、过期都会释放。切换到列表时仍可回看同一次画面。
const screen = shallowRef<RuleScreen>()
const showImage = ref(false)
const zoomed = ref(false)
const search = ref('')
const selected = ref(-1)
const mode = ref<PickMode>(props.target.kind)
const field = ref<PickField>('text')
const message = ref('')
const hovered = ref(-1)
const marker = ref<HTMLElement>()
let expiry: ReturnType<typeof setTimeout> | undefined
const locked = computed(() => props.busy || props.active)
const mismatch = computed(() => !!props.draft.package && props.draft.package !== screen.value?.package)
const conditionFull = computed(() => props.draft.conditions.length >= 8)
const actionFull = computed(() => props.draft.actions.length >= 8)
const canPickActivity = computed(() => props.target.index === undefined ? !conditionFull.value : props.target.kind === 'condition')
const heading = computed(() => {
    if (props.target.index === undefined) return '从画面选取'
    return (props.target.kind === 'condition' ? '替换条件 ' : '替换点击目标 ') + (props.target.index + 1)
})

function reset() {
    clearTimeout(expiry)
    screen.value = undefined
    zoomed.value = false
    selected.value = -1
    hovered.value = -1
    search.value = ''
    message.value = ''
    field.value = 'text'
}

function refresh() {
    if (locked.value) return
    reset()
    emit('inspect')
}

function receiveScreen(snapshot: RuleScreen) {
    reset()
    screen.value = snapshot
    showImage.value = !!snapshot.preview
    expiry = setTimeout(() => {
        reset()
        message.value = '画面已过期，请重读'
    }, Math.max(0, snapshot.capturedAt + snapshotLifetime - Date.now()))
}

defineExpose({receiveScreen})
onMounted(refresh)
onBeforeUnmount(() => clearTimeout(expiry))

const results = computed(() => {
    const query = search.value.trim().toLowerCase()
    return screen.value?.controls.map((control, index) => ({control, index})).filter(({control}) =>
        pickFields.some(key => control[key].toLowerCase().includes(query))) || []
})
const control = computed(() => screen.value?.controls[selected.value])
const choices = computed(() => pickFields.filter(key => control.value?.[key]))
const problem = computed(() => {
    if (!screen.value || mismatch.value) return ''
    if (!control.value && field.value !== 'activity') return ''
    return fieldProblem(screen.value, selected.value, field.value, mode.value)
})
const canApply = computed(() => screen.value && !locked.value && !mismatch.value && !problem.value &&
    (control.value || field.value === 'activity'))

// 优先给出可用的唯一定位值。用户可改用描述或资源 ID，也可选择同名文字作为条件。
function choose(index: number) {
    const frame = screen.value
    if (!frame) return
    selected.value = index
    hovered.value = -1
    message.value = index < 0 ? '此处没有可读控件，可切换到列表查找' : ''
    const available = choices.value
    const unique = available.find(key => !fieldProblem(frame, index, key, 'click'))
    field.value = unique || available.find(key => !fieldProblem(frame, index, key, 'condition')) || available[0] || 'text'
    // 选择栏展开会压缩小窗口里的预览高度，保持刚选中的控件可见。
    if (index >= 0 && showImage.value) nextTick(() => marker.value?.scrollIntoView({block: 'nearest'}))
}

function useActivity() {
    if (props.target.index === undefined) mode.value = 'condition'
    selected.value = -1
    field.value = 'activity'
    message.value = ''
}

function hit(event: MouseEvent) {
    const frame = screen.value
    if (!frame) return -1
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
    return hitControl(frame, (event.clientX - box.left) * frame.width / box.width,
        (event.clientY - box.top) * frame.height / box.height)
}

function highlight(index: number) {
    const frame = screen.value
    if (!frame) return
    const rect = controlRect(frame, index)
    if (!rect) return
    return {
        left: 100 * rect.left / frame.width + '%', top: 100 * rect.top / frame.height + '%',
        width: 100 * rect.width / frame.width + '%', height: 100 * rect.height / frame.height + '%',
    }
}

const selectedBox = computed(() => highlight(selected.value))
const hoverBox = computed(() => hovered.value === selected.value ? undefined : highlight(hovered.value))

function apply() {
    if (!canApply.value || !screen.value) return
    try {
        const next = pickRuleControl(props.draft, screen.value, props.target, mode.value, selected.value, field.value)
        emit('apply', next, mode.value)
    } catch (error) {
        message.value = error instanceof Error ? error.message : '选取失败，请重新读取'
    }
}
</script>

<template>
    <section class="picker" aria-label="控件选取" @keydown.esc.prevent="emit('close')">
        <div class="bar">
            <button type="button" @click="emit('close')"><i-lucide-chevron-left />返回</button>
            <strong>{{ heading }}</strong>
            <button type="button" :disabled="locked" @click="refresh"><i-lucide-refresh-cw />重读</button>
        </div>
        <p v-if="!screen" role="status">{{ busy ? '正在本地读取画面和控件…' : message || '请重读当前界面' }}</p>
        <template v-else-if="mismatch">
            <p role="alert">当前应用为 {{ screen.package }}。请切换到 {{ draft.package }} 后重读，或返回修改目标包名。</p>
        </template>
        <template v-else>
            <div class="bar context">
                <span :title="screen.package">{{ screen.package }}</span>
                <button v-if="showImage && screen.height > screen.width" type="button" :aria-pressed="zoomed"
                    @click="zoomed = !zoomed"><i-lucide-maximize-2 />{{ zoomed ? '缩小' : '放大' }}</button>
                <button v-if="screen.preview" type="button" @click="showImage = !showImage">
                    <i-lucide-list v-if="showImage" /><i-lucide-image v-else />
                    {{ showImage ? '控件列表' : '查看画面' }}
                </button>
            </div>
            <div :key="String(showImage)" class="body">
                <button v-if="screen.activity && canPickActivity"
                    type="button" class="activity" :aria-pressed="field === 'activity'" :title="screen.activity"
                    @click="useActivity">选用页面<span>{{ screen.activity }}</span></button>
                <template v-if="showImage">
                    <div class="frame" :class="{zoomed}" @mousemove="hovered = hit($event)" @mouseleave="hovered = -1"
                        @click="choose(hit($event))">
                        <img :src="'data:image/jpeg;base64,' + screen.preview" alt="点击画面中的控件" draggable="false"
                            @error="showImage = false" />
                        <i v-if="selectedBox" ref="marker" :style="selectedBox" />
                        <i v-if="hoverBox" class="hover" :style="hoverBox" />
                    </div>
                    <p v-if="!screen.total">未读取到可用控件，请切换页面后重读</p>
                    <p v-else-if="!control && field !== 'activity'">点击上方画面选取控件，仅在本地预览。</p>
                </template>
                <template v-else>
                    <p v-if="!screen.preview">当前画面不可用，可从列表选取。</p>
                    <input v-model="search" type="search" aria-label="搜索可选控件" placeholder="搜索文字、描述或资源 ID" />
                    <p v-if="!results.length">{{ screen.total ? '没有匹配的控件' : '未读取到可用控件，请切换页面后重读' }}</p>
                    <button v-for="{control: item, index} in results" :key="index" class="node" type="button"
                        :aria-pressed="selected === index" @click="choose(index)">
                        <span>{{ item.text || item.description || item.resourceId }}</span>
                        <small v-if="item.text && item.description">{{ item.description }}</small>
                        <small v-if="item.resourceId && (item.text || item.description)">{{ item.resourceId }}</small>
                        <small>{{ item.bounds }}</small>
                    </button>
                </template>
                <p v-if="screen.total > screen.controls.length">已载入 {{ screen.controls.length }} / {{ screen.total }} 个控件</p>
            </div>
            <div class="selection">
                <div v-if="control" class="bar">
                    <select v-model="field" aria-label="匹配字段">
                        <option v-for="key in choices" :key="key" :value="key">
                            {{ fieldLabels[key] }} · {{ control.counts[key] }} 处
                        </option>
                    </select>
                    <select v-if="target.index === undefined" v-model="mode" aria-label="填入位置">
                        <option value="condition" :disabled="conditionFull">添加条件</option>
                        <option value="click" :disabled="actionFull">添加点击</option>
                        <option value="both" :disabled="conditionFull || actionFull">条件和点击</option>
                    </select>
                </div>
                <div v-if="field === 'activity' || control" class="value">
                    {{ field === 'activity' ? screen.activity : control?.[field] }}
                </div>
                <p v-if="message || problem" role="alert">{{ message || problem }}</p>
            </div>
        </template>
        <div class="bar footer">
            <small v-if="active">请先停止运行</small>
            <small v-else>{{ target.index === undefined ? '追加到草稿末尾' : '保留其他设置' }}</small>
            <button class="primary" type="button" :disabled="!canApply" @click="apply">
                <i-lucide-check />填入草稿
            </button>
        </div>
    </section>
</template>

<style scoped>
.picker { display: flex; flex-direction: column; min-height: 0; flex: 1; overflow-wrap: anywhere; }
.bar, button { display: flex; align-items: center; gap: 6px; }
.bar { justify-content: space-between; padding: 6px 10px; }
button, input, select { font: inherit; color: inherit; border: 0; border-radius: 5px; }
button { cursor: pointer; min-height: 28px; padding: 4px 6px; color: var(--accent); background: transparent; }
button:enabled:hover, button[aria-pressed=true] { background: #293c51; }
button:disabled { opacity: .5; cursor: default; }
button.primary { color: #112a42; background: var(--accent); font-weight: 600; padding-inline: 12px; }
button.primary:enabled:hover { background: #b5dcff; }
svg { width: 15px; height: 15px; }
.body { flex: 1; overflow: auto; min-height: 0; padding: 0 10px; }
.context { padding-block: 0; color: var(--muted); font-size: 12px; }
.context span, .activity span { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.activity { width: 100%; text-align: left; font-size: 12px; }
.activity span, p, small { color: var(--muted); font-size: 12px; }
p { margin: 6px 10px; overflow: auto; }
.frame { width: fit-content; max-width: 100%; margin: 6px auto; position: relative; cursor: crosshair; }
img { display: block; max-width: 100%; max-height: clamp(180px, 100dvh - 375px, 620px); }
.zoomed, .zoomed img { width: 100%; max-height: none; }
.frame i { position: absolute; pointer-events: none; outline: 2px solid #8ccaff; background: #409eff42; }
.frame .hover { outline: 1px dashed white; background: #ffffff18; }
.node { display: block; width: 100%; border-bottom: 1px solid var(--line); text-align: left; padding: 7px; color: inherit; }
.node small { display: block; }
input, select { min-width: 0; padding: 6px; background: #171c24; }
input { width: 100%; box-sizing: border-box; margin-block: 6px; }
select { flex: 1; }
input[type=search] { position: sticky; top: 0; }
.selection { background: #252d39; max-height: 35%; overflow: auto; }
.value { margin: 4px 12px 6px; max-height: 3em; overflow: auto; user-select: text; }
.footer { border-top: 1px solid var(--line); margin-top: auto; }
[role=alert] { color: #ffc475; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
</style>
