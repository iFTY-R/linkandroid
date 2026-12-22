<script setup lang="ts">
import {computed, nextTick, ref} from 'vue'
import {describeAction, describeCondition} from '../../lib/mirrorRuleLabels'
import type {CustomMirrorRule, RuleDebugControl, RuleDebugProgress, RuleDebugRequest, RuleDebugScope} from '../../types/MirrorAutomation'

const props = defineProps<{draft: CustomMirrorRule; busy: boolean; active: boolean}>()
const emit = defineEmits<{
    request: [command: RuleDebugRequest | RuleDebugControl]
    back: []
}>()

// 每轮使用一份冻结在发送时刻的草稿。进度按事件同步写入，避免同一帧的多条命中被合并。
const request = ref<RuleDebugRequest>()
const conditions = ref<Extract<RuleDebugProgress, {result: string}>[]>([])
const actions = ref<RuleDebugProgress[]>([])
const latest = ref<RuleDebugProgress>()
const sample = ref('')
const pendingControl = ref(false)
const singleStep = ref(false)
const view = ref<HTMLElement>()
const locked = computed(() => props.busy || props.active || !!request.value)
const canPause = computed(() => request.value?.mode === 'run' || request.value?.mode === 'step')
const paused = computed(() => latest.value?.stage === 'paused')
const lastAction = computed(() => latest.value?.stage === 'executing' && latest.value.index === props.draft.actions.length - 1)

function start(scope: RuleDebugScope) {
    if (locked.value) return
    const command: RuleDebugRequest = {
        type: 'debugRule', requestId: crypto.randomUUID(), draft: JSON.parse(JSON.stringify(props.draft)), ...scope,
    }
    singleStep.value = scope.mode === 'step'
    request.value = command
    conditions.value = []
    actions.value = []
    sample.value = ''
    latest.value = undefined
    pendingControl.value = false
    emit('request', command)
}

function control(operation: RuleDebugControl['operation']) {
    if (!request.value || pendingControl.value || !props.active) return
    pendingControl.value = true
    singleStep.value = operation !== 'continue'
    emit('request', {type: 'debugControl', requestId: request.value.requestId, operation, index: latest.value?.index})
}

function receive(event: RuleDebugProgress) {
    if (event.requestId !== request.value?.requestId) return
    if (event.stage === 'condition') {
        conditions.value[event.index] = event
        return
    }
    if (event.stage === 'sample') {
        sample.value = event.message
        return
    }
    latest.value = event
    pendingControl.value = false
    if (event.index !== undefined) {
        actions.value[event.index] = event
        nextTick(() => view.value?.querySelector('[data-step="' + event.index + '"]')?.scrollIntoView({block: 'nearest'}))
    }
    if (['done', 'miss', 'failed', 'stopped'].includes(event.stage)) request.value = undefined
}

defineExpose({receive})
</script>

<template>
    <section class="debug" aria-label="规则试跑与调试">
        <div class="bar">
            <button type="button" :disabled="locked" @click="emit('back')"><i-lucide-chevron-left />返回编辑</button>
            <strong :title="draft.name">{{ draft.name }}</strong>
        </div>
        <div ref="view" class="body">
            <small>{{ draft.package }}</small>
            <p>先打开目标应用。整轮试跑连续确认 {{ draft.confirmations }} 次后执行一次。单独执行动作会跳过条件，直接操作当前设备。</p>
            <h3>判断条件 · {{ draft.mode === 'all' ? '全部满足' : '满足任一' }}</h3>
            <p v-if="!draft.conditions.length">目标应用在前台即可</p>
            <article v-for="(condition, i) in draft.conditions" :key="i">
                <div class="item">
                    <span>{{ i + 1 }}. {{ describeCondition(condition) }}</span>
                    <button type="button" :aria-label="'检查条件 ' + (i + 1)" :disabled="locked"
                        @click="start({mode: 'condition', index: i})">检查</button>
                </div>
                <small v-if="conditions[i]" :class="conditions[i].result">{{ conditions[i].message }}</small>
            </article>
            <h3>执行动作</h3>
            <article v-for="(action, i) in draft.actions" :key="i" :data-step="i" :class="actions[i]?.stage">
                <div class="item">
                    <span>{{ i + 1 }}. {{ action.type === 'mute' ? '投屏静音，调试结束或暂停超时后恢复' : describeAction(action) }}</span>
                    <button type="button" :aria-label="'单独执行动作 ' + (i + 1)" :disabled="locked"
                        @click="start({mode: 'action', index: i})">单独执行</button>
                </div>
                <small v-if="actions[i]?.stage === 'completed'" class="completed"><i-lucide-check />已完成</small>
            </article>
        </div>
        <div class="summary" role="status">
            <small v-if="sample">{{ sample }}</small>
            <div v-if="latest" :class="latest.stage">{{ latest.message }}</div>
            <div v-else-if="request && !sample">正在准备调试…</div>
        </div>
        <div v-if="!request" class="bar controls">
            <button type="button" :disabled="locked" @click="start({mode: 'check'})">检查条件</button>
            <button type="button" :disabled="locked" @click="start({mode: 'step'})">分步调试</button>
            <button class="primary" type="button" :disabled="locked" @click="start({mode: 'run'})">试跑一轮</button>
        </div>
        <div v-else-if="canPause" class="bar controls">
            <template v-if="paused">
                <button type="button" :disabled="pendingControl || !active" @click="control('continue')">继续</button>
                <button class="primary" type="button" :disabled="pendingControl || !active" @click="control('next')">下一步</button>
            </template>
            <button v-else-if="!singleStep && !lastAction" type="button" :disabled="!active || pendingControl"
                @click="control('pause')">暂停</button>
            <span v-else>{{ lastAction ? '最后一步' : '下一动作前暂停' }}</span>
        </div>
    </section>
</template>

<style scoped>
.debug { display: flex; flex-direction: column; flex: 1; min-height: 0; overflow-wrap: anywhere; }
.bar, .item, button { display: flex; align-items: center; gap: 6px; }
.bar, .item { justify-content: space-between; }
.bar { padding: 6px 10px; }
strong { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.body { flex: 1; min-height: 0; overflow: auto; padding: 0 10px 8px; }
h3 { font-size: 13px; margin: 10px 0 5px; }
article { background: #272f3c; padding: 5px 8px; border-radius: 6px; margin-top: 5px; }
article.paused, article.executing { box-shadow: inset 3px 0 var(--accent); }
article.failed { box-shadow: inset 3px 0 #ff969c; }
small.completed { display: flex; align-items: center; gap: 4px; }
p, small { color: var(--muted); font-size: 12px; margin: 4px 0; }
button { font: inherit; color: var(--accent); background: transparent; padding: 5px 7px; border: 0; border-radius: 5px;
    flex: none; cursor: pointer; }
button:enabled:hover { background: #353f50; }
button:disabled { opacity: .5; cursor: default; }
button:focus-visible { outline: 2px solid var(--accent); }
button.primary { color: #112a42; background: var(--accent); font-weight: 600; }
button.primary:enabled:hover { background: #b5dcff; }
svg { width: 15px; height: 15px; }
.controls { border-top: 1px solid var(--line); justify-content: flex-end; }
.controls span { color: var(--muted); font-size: 12px; }
.summary { padding: 5px 12px; background: #252d39; max-height: 25%; overflow: auto; user-select: text; }
.summary:empty { display: none; }
.summary small:only-child { display: block; margin: 0; }
.yes, small.completed, .done { color: #82e4bc; }
.no, .unknown, .miss, .paused, .pausing { color: #ffc475; }
.failed { color: #ff969c; }
</style>
