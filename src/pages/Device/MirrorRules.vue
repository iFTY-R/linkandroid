<script setup lang="ts">
import {computed, nextTick, ref, watch} from 'vue'
import {ruleProblem} from '../../lib/mirrorRuleSchema'
import type {
    CustomMirrorRule, GenerateRuleCommand, MirrorRule, RuleReply, RuleScreen, ScreenSelection,
    RuleDebugControl, RuleDebugProgress, RuleDebugRequest,
} from '../../types/MirrorAutomation'
import type {PickMode, PickTarget} from '../../lib/mirrorRulePicker'
import CustomRuleFields from './CustomRuleFields.vue'
import RuleAssistant from './RuleAssistant.vue'
import RuleControlPicker from './RuleControlPicker.vue'
import RuleDebugger from './RuleDebugger.vue'

const props = defineProps<{
    rules: MirrorRule[]
    runningId: string
    active: boolean
    busy: boolean
    saving: boolean
    unavailable: string
    savedRevision: number
    currentPackage?: string
    selection?: ScreenSelection
    reply?: RuleReply
}>()
const emit = defineEmits<{
    save: [draft: MirrorRule]
    remove: [id: string]
    start: [id: string]
    logs: []
    reload: []
    generate: [command: GenerateRuleCommand]
    inspect: []
    debug: [command: RuleDebugRequest | RuleDebugControl]
}>()

const draft = ref<MirrorRule>()
const assistant = ref<{source: CustomMirrorRule; prompt: string}>()
const target = ref<PickTarget>()
const picker = ref<InstanceType<typeof RuleControlPicker>>()
const debugging = ref(false)
const debugPanel = ref<InstanceType<typeof RuleDebugger>>()
const form = ref<HTMLFormElement>()
const nameField = ref<HTMLInputElement>()
const deletingId = ref('')
const pending = computed(() => props.busy || props.saving)
const duplicate = computed(() => {
    const rule = draft.value
    return rule && props.rules.some(item => item.id !== rule.id && item.name === rule.name.trim())
})
const replaced = computed(() => draft.value?.autoStart
    ? props.rules.find(item => item.autoStart && item.id !== draft.value?.id)
    : undefined)

function running(id: string) {
    return !!id && props.active && props.runningId === id
}

// 自动监听是单选项。新规则覆盖旧选择时也会修改旧规则，运行中须先停止。
const locked = computed(() => running(draft.value?.id || '') || running(replaced.value?.id || ''))
const problem = computed(() => draft.value ? ruleProblem(draft.value) : '')
const canSave = computed(() => !!draft.value && !problem.value && !duplicate.value && !locked.value && !pending.value)

function cancel() {
    debugging.value = false
    target.value = undefined
    assistant.value = undefined
    draft.value = undefined
    deletingId.value = ''
}

// 只在主窗口确认已持久化后收起编辑器，写入失败时保留用户输入。
watch(() => props.savedRevision, cancel)

function newRule(template: MirrorRule['template']): MirrorRule {
    const base = template === 'hongguo' ? '红果广告静音' : '自定义规则'
    const names = new Set(props.rules.map(item => item.name))
    let name = base
    for (let i = 2; names.has(name); i++) name = base + ' ' + i
    if (template === 'hongguo') return {id: '', name, template, autoResume: false, autoStart: false}
    // 只在创建时借用已读取的包名，之后切换应用或重读快照均不改动草稿。
    return {
        id: '', name, template, version: 1, autoStart: false, package: props.currentPackage || '',
        trigger: {type: 'once'}, confirmations: 2, mode: 'all', conditions: [],
        actions: [{type: 'log', message: '规则已触发'}],
    }
}

// 从助手页进入时优先继续当前草稿。尚未采纳的新建建议可以直接退回规则列表。
function openAssistant(prompt = '') {
    if (pending.value || props.unavailable || assistant.value) return
    if (target.value) return '请先完成控件选取或返回规则编辑器。'
    if (debugging.value) return '请先返回规则编辑器，再使用 AI 修改。'
    const source = draft.value || newRule('custom')
    if (source.template !== 'custom') return '请先保存或取消当前的红果模板，再编写自定义规则。'
    deletingId.value = ''
    assistant.value = {source, prompt}
}

function applyRule(rule: CustomMirrorRule) {
    assistant.value = undefined
    void edit(rule)
}

// 同一侧窗只允许一次采集。用户返回后选取器已销毁，迟到的画面直接丢弃。
function receiveScreen(snapshot: RuleScreen) {
    picker.value?.receiveScreen(snapshot)
}

async function applyPick(next: CustomMirrorRule, mode: PickMode) {
    const kind = mode === 'condition' ? 'condition' : 'click'
    const items = kind === 'condition' ? next.conditions : next.actions
    const index = target.value?.index ?? (items.length - 1)
    draft.value = next
    target.value = undefined
    await nextTick()
    // 长草稿自动定位到刚填入的行，方便核对字段和调整动作顺序。
    form.value?.querySelector('[data-' + kind + '="' + index + '"]')?.scrollIntoView({block: 'nearest'})
}

function receiveDebug(progress: RuleDebugProgress) {
    debugPanel.value?.receive(progress)
}

defineExpose({openAssistant, receiveScreen, receiveDebug})

function summary(rule: MirrorRule) {
    if (rule.template === 'hongguo') return rule.autoResume ? '广告静音 · 自动续播' : '广告静音'
    const trigger = rule.trigger.type === 'interval' ? '每 ' + rule.trigger.seconds + ' 秒'
        : rule.trigger.type === 'once' ? '仅一次' : '每次命中'
    return [rule.package, trigger, rule.conditions.length + ' 条件', rule.actions.length + ' 动作'].join(' · ')
}

// 条件与动作是嵌套数组。编辑副本避免取消后污染列表，保存时也要移除 Vue 代理再通过 IPC 发送。
function copyRule(rule: MirrorRule): MirrorRule {
    return JSON.parse(JSON.stringify(rule))
}

async function edit(rule: MirrorRule) {
    deletingId.value = ''
    draft.value = copyRule(rule)
    await nextTick()
    nameField.value?.select()
}

function save() {
    if (!canSave.value || !draft.value) return
    emit('save', {...copyRule(draft.value), name: draft.value.name.trim()})
}
</script>

<template>
    <section class="rules" aria-label="投屏规则">
        <div v-if="unavailable" class="scroll">
            <p role="alert">{{ unavailable }}</p>
            <button :disabled="pending" @click="emit('reload')"><i-lucide-refresh-cw />重新加载</button>
        </div>
        <RuleAssistant v-else-if="assistant" :draft="assistant.source" :initial-prompt="assistant.prompt"
            :current-package="currentPackage" :selection="selection" :reply="reply" :busy="pending"
            @generate="command => emit('generate', command)" @apply="applyRule" @back="assistant = undefined" />
        <form v-else-if="draft" v-show="!target && !debugging" ref="form" class="editor" @submit.prevent="save" @keydown.esc="!saving && cancel()">
            <div class="scroll">
                <div class="row title">
                    <h2>{{ draft.id ? '编辑规则' : '新建规则' }} · {{ draft.template === 'hongguo' ? '红果短剧' : '自定义' }}</h2>
                    <button v-if="draft.template === 'custom'" type="button" class="start" :disabled="pending || locked"
                        @click="openAssistant()"><i-lucide-bot />AI 修改</button>
                </div>
                <label for="rule-name">规则名称</label>
                <input id="rule-name" ref="nameField" v-model="draft.name" type="text" maxlength="40"
                    required :disabled="saving" :aria-invalid="!!duplicate || !draft.name.trim()" />
                <p v-if="duplicate" class="warning" role="alert">此设备已有同名规则，请换个名称。</p>
                <p v-else-if="!draft.name.trim()" class="warning">请输入规则名称。</p>
                <label v-if="draft.template === 'hongguo'" class="option">
                    <input v-model="draft.autoResume" type="checkbox" :disabled="saving"
                        aria-label="广告后自动续播" aria-describedby="resume-help" />
                    <span>广告后自动续播<small id="resume-help">识别到续看提示后，每段广告最多上滑一次。</small></span>
                </label>
                <CustomRuleFields v-else v-model="draft" :disabled="saving" :cannot-inspect="pending || active"
                    @pick="target = $event" />
                <label class="option">
                    <input v-model="draft.autoStart" type="checkbox" :disabled="saving"
                        aria-label="重新投屏自动监听" aria-describedby="auto-start-help" />
                    <span>重新投屏自动监听<small id="auto-start-help">{{ draft.template === 'hongguo'
                        ? '等待红果进入前台，离开红果后结束监听。'
                        : '重投时自动启动这条规则，等待目标应用进入前台。' }}</small></span>
                </label>
                <p v-if="replaced" class="warning" role="status">保存后将替换「{{ replaced.name }}」的自动监听设置。</p>
                <p v-if="locked" class="warning">请先停止正在运行的规则。</p>
                <p v-else>本次投屏请在保存后点「启动」。</p>
            </div>
            <div class="actions">
                <span v-if="problem && draft.name.trim()" class="warning" role="alert">{{ problem }}</span>
                <button v-if="draft.template === 'custom'" type="button" class="start"
                    :disabled="pending || active || !!problem" @click="debugging = true"><i-lucide-play />试跑与调试</button>
                <button type="button" :disabled="saving" @click="cancel">取消</button>
                <button type="submit" class="primary" :disabled="!canSave">
                    <i-lucide-check />{{ saving ? '保存中…' : '保存规则' }}
                </button>
            </div>
        </form>
        <div v-else class="scroll">
            <div class="template">
                <div>
                    <strong>红果短剧</strong>
                    <small>广告自动静音，回到剧集后恢复</small>
                </div>
                <button class="primary" :disabled="pending" @click="edit(newRule('hongguo'))"><i-lucide-plus />新建规则</button>
            </div>
            <div class="row">
                <button class="custom" :disabled="pending" @click="edit(newRule('custom'))">
                    <i-lucide-plus />自定义规则
                </button>
                <button class="custom" :disabled="pending" @click="openAssistant()">
                    <i-lucide-bot />AI 编写规则
                </button>
            </div>
            <div class="row heading">
                <h2>此设备的规则</h2>
                <button :disabled="pending" title="刷新规则" @click="emit('reload')"><i-lucide-refresh-cw /></button>
            </div>
            <p v-if="!rules.length">{{ pending ? '正在读取规则…' : '还没有保存的规则。' }}</p>
            <article v-for="rule in rules" :key="rule.id" :aria-label="rule.name">
                <div class="row">
                    <strong>{{ rule.name }}</strong>
                    <span v-if="running(rule.id)" class="running">运行中</span>
                </div>
                <div v-if="deletingId === rule.id" class="row confirm">
                    <span>删除这条规则？</span>
                    <button :disabled="saving" @click="cancel">取消</button>
                    <button class="danger" :disabled="pending || running(rule.id)" @click="emit('remove', rule.id)">
                        {{ saving ? '删除中…' : '确认删除' }}
                    </button>
                </div>
                <template v-else>
                    <small>{{ summary(rule) }} · {{ rule.autoStart ? '重投自动监听' : '手动启动' }}</small>
                    <div class="row tools">
                        <button v-if="running(rule.id)" @click="emit('logs')">
                            <i-lucide-terminal />查看日志
                        </button>
                        <button v-else class="start" :disabled="pending || active" @click="emit('start', rule.id)">
                            <i-lucide-play />启动
                        </button>
                        <button :disabled="pending || running(rule.id)" @click="edit(rule)"><i-lucide-pencil />编辑</button>
                        <button :disabled="pending || running(rule.id)" @click="deletingId = rule.id">
                            <i-lucide-trash-2 />删除
                        </button>
                    </div>
                </template>
            </article>
        </div>
        <RuleControlPicker v-if="target && draft?.template === 'custom'" ref="picker"
            :draft="draft" :target="target" :busy="pending" :active="active" @inspect="emit('inspect')"
            @close="target = undefined" @apply="applyPick" />
        <RuleDebugger v-if="debugging && draft?.template === 'custom'" ref="debugPanel" :draft="draft"
            :active="active" :busy="pending" @request="emit('debug', $event)" @back="debugging = false" />
    </section>
</template>

<style scoped>
.rules, .editor { display: flex; flex: 1; flex-direction: column; min-height: 0; }
.scroll { flex: 1; min-height: 0; overflow: auto; padding: 12px; overflow-wrap: anywhere; }
.row, .template, .actions, button, .option { display: flex; align-items: center; gap: 7px; }
.template { padding: 10px; justify-content: space-between; background: #293548; border-radius: 6px; }
.template strong { color: var(--accent); }
.heading { justify-content: space-between; margin: 8px 0 3px; }
h2 { margin: 0; font-size: 13px; }
.title { margin: 0 0 12px; justify-content: space-between; }
small, p { display: block; color: var(--muted); font-size: 12px; margin: 3px 0 0; }
article { padding: 10px 0; border-top: 1px solid var(--line); }
.row strong, .confirm span { flex: 1; min-width: 0; }
.running { color: #6ddfb6; font-size: 12px; }
.tools, .confirm { margin-top: 7px; }
button, input { font: inherit; color: inherit; background: transparent; border: 0; border-radius: 5px; }
button { cursor: pointer; min-height: 29px; padding: 0 8px; color: #c4cee0; white-space: nowrap; }
button:enabled:hover { background: #353f50; color: var(--accent); }
button:disabled { opacity: .5; cursor: default; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
svg { width: 15px; height: 15px; flex: none; }
.primary { background: var(--accent); color: #112a42; font-weight: 600; }
.primary:enabled:hover { background: #b5dcff; color: #102139; }
.tools button:first-child { margin-right: auto; }
.start, .custom { color: var(--accent); background: #293548; }
.custom { margin-top: 7px; width: 100%; justify-content: center; }
.danger { color: #ff9c9c; background: #4b2d35; }
.danger:enabled:hover { color: #ffcece; background: #6d3640; }
.warning { color: #ffc475; }
input[type=text] { background: #171c24; width: 100%; box-sizing: border-box; margin-top: 5px; padding: 7px; }
.option { align-items: flex-start; margin: 12px 0; cursor: pointer; }
.option input { margin: 3px 0 0; accent-color: var(--accent); }
.actions { flex-wrap: wrap; justify-content: flex-end; border-top: 1px solid var(--line); padding: 7px 12px; }
.actions .warning { width: 100%; font-size: 12px; overflow-wrap: anywhere; }
</style>
