<script setup lang="ts">
import {computed, nextTick, ref, watch} from 'vue'
import {buildLineDiff} from '../../lib/diff'
import {ruleProblem} from '../../lib/mirrorRuleSchema'
import {describeAction, describeCondition} from '../../lib/mirrorRuleLabels'
import type {CustomMirrorRule, GenerateRuleCommand, RuleReply, ScreenSelection} from '../../types/MirrorAutomation'

const props = defineProps<{
    draft: CustomMirrorRule
    initialPrompt: string
    selection?: ScreenSelection
    currentPackage?: string
    reply?: RuleReply
    busy: boolean
}>()
const emit = defineEmits<{
    generate: [command: GenerateRuleCommand]
    apply: [rule: CustomMirrorRule]
    back: []
}>()

// 生成期间只操作本次请求的副本。退回表单或放弃预览时保留原有手工编辑。
const prompt = ref(props.initialPrompt)
const target = ref(props.draft.package)
const attach = ref(true)
const pending = ref('')
const proposal = ref<CustomMirrorRule>()
const error = ref('')
const scroll = ref<HTMLElement>()
const source = computed(() => ({...props.draft, package: target.value.trim()}))
const invalid = computed(() => ruleProblem(source.value, 'generate'))
const canGenerate = computed(() => !props.busy && !pending.value && !invalid.value && !!prompt.value.trim())

// 按用户看到的字段和顺序比较，避免 JSON 属性顺序差异产生无意义的改动。
function describe(rule: CustomMirrorRule) {
    const trigger = rule.trigger.type === 'interval' ? '按间隔重复 · ' + rule.trigger.seconds + ' 秒'
        : rule.trigger.type === 'once' ? '首次命中后结束' : '每次条件成立'
    const mode = rule.mode === 'all' ? '全部满足' : '满足任一'
    return [
        '名称 · ' + rule.name,
        '目标 · ' + (rule.package || '待填写'),
        '触发 · ' + trigger + ' · 连续确认 ' + rule.confirmations + ' 次',
        rule.conditions.length ? '条件 · ' + mode : '条件 · 目标应用在前台即可',
        ...rule.conditions.map((condition, i) => '条件 ' + (i + 1) + ' · ' + describeCondition(condition)),
        ...rule.actions.map((action, i) => '动作 ' + (i + 1) + ' · ' + describeAction(action)),
        '重投自动监听 · ' + (rule.autoStart ? '开' : '关'),
    ].join('\n')
}

const changes = computed(() => proposal.value ? buildLineDiff(describe(props.draft), describe(proposal.value)) : [])

function generate() {
    if (!canGenerate.value || proposal.value) return
    error.value = ''
    pending.value = crypto.randomUUID()
    emit('generate', {
        type: 'generateRule',
        requestId: pending.value,
        prompt: prompt.value.trim(),
        draft: JSON.parse(JSON.stringify(source.value)),
        selection: attach.value ? props.selection : undefined,
    })
}

watch(() => props.reply, reply => {
    if (!reply || reply.requestId !== pending.value) return
    pending.value = ''
    if ('error' in reply) error.value = reply.error
    else if (describe(reply.rule) === describe(props.draft)) error.value = 'AI 建议与当前草稿一致，请补充修改要求。'
    else proposal.value = reply.rule
    nextTick(() => scroll.value?.scrollTo(0, 0))
})

function back() {
    if (pending.value) pending.value = ''
    else if (proposal.value) proposal.value = undefined
    else emit('back')
}
</script>

<template>
    <div class="assistant" @keydown.esc.stop="back">
        <div ref="scroll" class="scroll">
            <template v-if="proposal">
                <h2>审阅规则改动</h2>
                <p>− 原草稿　+ AI 建议</p>
                <div class="diff">
                    <div v-for="(line, index) in changes" :key="index" :class="line.type">
                        <span>{{ line.type === 'add' ? '+' : line.type === 'remove' ? '−' : '' }}</span>
                        {{ line.text }}
                    </div>
                </div>
                <p>采纳后可继续编辑，点击「保存规则」才写入此设备。</p>
            </template>
            <template v-else>
                <h2>{{ draft.id ? 'AI 修改 · ' + draft.name : 'AI 编写规则' }}</h2>
                <p v-if="invalid || error" role="alert">{{ invalid || error }}</p>
                <label>目标应用包名
                    <input v-model="target" :disabled="!!pending" maxlength="255" placeholder="也可在需求中提供包名" />
                </label>
                <button v-if="currentPackage && currentPackage !== target" class="use-package" :disabled="!!pending"
                    @click="target = currentPackage">使用已读取的 {{ currentPackage }}</button>
                <label>规则需求
                    <textarea v-model="prompt" :readonly="!!pending" maxlength="4000"
                        :placeholder="draft.id ? '例如，把等待时间改成两秒，其他设置保留' : '例如，连续两次看到「继续播放」时，等一秒再点击它，只执行一次'"
                        @keydown.ctrl.enter.prevent="generate" />
                </label>
                <label v-if="selection" class="attach">
                    <input v-model="attach" type="checkbox" :disabled="!!pending" />
                    附带 {{ currentPackage }} 的 {{ selection.indices.length }} 个已选控件
                </label>
                <p v-else>可在「AI 助手 → 读取当前界面」勾选参考控件。</p>
                <p>向任务模型发送需求、当前规则草稿{{ selection && attach ? '和所选控件' : '' }}。</p>
            </template>
        </div>
        <div class="actions">
            <button @click="back">{{ pending ? '放弃等待' : proposal ? '放弃建议' : '返回' }}</button>
            <button v-if="proposal" class="primary" @click="emit('apply', proposal)">采纳到草稿</button>
            <button v-else class="primary" :disabled="!canGenerate" title="生成规则建议 (Ctrl+Enter)" @click="generate">
                <i-lucide-bot />{{ pending ? '生成中…' : '生成规则建议' }}
            </button>
        </div>
    </div>
</template>

<style scoped>
.assistant { display: flex; flex: 1; flex-direction: column; min-height: 0; }
.scroll { flex: 1; min-height: 0; overflow: auto; padding: 12px; overflow-wrap: anywhere; }
h2 { margin: 0 0 8px; font-size: 14px; }
p { margin: 6px 0; font-size: 12px; color: var(--muted); }
[role=alert] { color: #ffc475; user-select: text; }
label { display: block; margin-bottom: 10px; }
button, input, textarea { font: inherit; color: inherit; border: 0; border-radius: 5px; }
input:not([type=checkbox]), textarea {
    display: block; box-sizing: border-box; margin-top: 4px; width: 100%; padding: 7px; background: #171c24;
}
textarea { min-height: clamp(74px, 19vh, 128px); resize: vertical; }
.attach { display: flex; align-items: flex-start; gap: 6px; color: var(--accent); cursor: pointer; }
.attach input { margin: 3px 0; accent-color: var(--accent); }
.use-package { color: var(--accent); font-size: 12px; margin-bottom: 8px; text-align: left; overflow-wrap: anywhere; }
.actions { display: flex; justify-content: flex-end; gap: 7px; padding: 7px 12px; border-top: 1px solid var(--line); }
button { display: flex; gap: 6px; align-items: center; cursor: pointer; padding: 6px 10px; background: #293548; }
button:enabled:hover { filter: brightness(1.15); }
button:disabled { opacity: .5; cursor: default; }
svg { width: 15px; height: 15px; }
.primary { color: #112a42; background: var(--accent); font-weight: 600; }
.diff { background: #171c24; user-select: text; }
.diff div { display: flex; padding: 4px 7px; }
.diff span { flex: none; width: 16px; }
.add { color: #8aebc2; background: #203831; }
.remove { color: #ffb2b2; background: #402933; }
</style>
