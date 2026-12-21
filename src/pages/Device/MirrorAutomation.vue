<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref} from 'vue'
import CodeEditor from '../../components/common/CodeEditor.vue'
import {buildLineDiff} from '../../lib/diff'
import {maxSelectedControls, type AutomationEvent, type ScreenSnapshot} from '../../types/MirrorAutomation'

const bridge = window.automation
const tab = ref<'assistant' | 'script' | 'logs'>('assistant')
const device = ref('')
const tasks = ref<Array<{id: number; name: string}>>([])
const notice = ref('')
const error = ref('')
const wide = ref(false)

const exampleName = '读取前台应用'
const exampleCode = 'import la\ndevice = la.device()\n\nprint(device.appCurrent())'
const name = ref(exampleName)
const code = ref(exampleCode)
const saved = ref({name: exampleName, code: exampleCode})
const dirty = computed(() => saved.value.name !== name.value || saved.value.code !== code.value)
let saving: {name: string; code: string} | undefined
const prompt = ref('')
const pending = ref<'generate' | 'load' | 'save' | 'inspect' | null>(null)
const proposal = ref<{code: string; name?: string} | null>(null)
const changes = computed(() => proposal.value ? buildLineDiff(code.value, proposal.value.code) : [])
const busy = computed(() => !!pending.value || !device.value)
const canGenerate = computed(() => !busy.value && !proposal.value && !!prompt.value.trim())

const labels = {
    idle: '待试跑', preparing: '准备中', running: '运行中', stopping: '停止中',
    stopped: '已停止', success: '已完成', failed: '失败',
}
const status = ref<keyof typeof labels>('idle')
const active = computed(() => ['preparing', 'running', 'stopping'].includes(status.value))
const runningName = ref('')
const screen = ref<ScreenSnapshot>()
const inspecting = ref(false)
const search = ref('')
const selected = ref<number[]>([])
const visibleControls = computed(() => {
    const query = search.value.trim().toLowerCase()
    return screen.value?.controls.map((control, index) => ({control, index})).filter(({control}) =>
        [control.text, control.description, control.resourceId, control.signal].some(value => value.toLowerCase().includes(query)),
    ) || []
})
const logView = ref<HTMLElement>()
const logs = ref<Array<{time: string; message: string; level: string}>>([])
const follow = ref(true)
let unsubscribe: (() => void) | undefined

function clearFeedback() {
    error.value = ''
    notice.value = ''
}

function resize() {
    wide.value = !wide.value
    bridge.send({type: 'resize', width: wide.value ? 540 : 380})
}

function inspect() {
    if (busy.value || active.value) return
    clearFeedback()
    // 刷新后相同序号可能指向其他控件，旧选择立即作废。
    screen.value = undefined
    selected.value = []
    search.value = ''
    inspecting.value = true
    pending.value = 'inspect'
    bridge.send({type: 'inspect'})
}

function previewObserver() {
    if (!screen.value) return
    // 包名来自前台快照，作为 Python 字符串字面量传入。复用已有差异预览与试跑入口。
    proposal.value = {
        name: '广告观察 · ' + screen.value.package,
        code: [
            'import la',
            'device = la.device()',
            'from la.observation import observe_playback',
            '',
            '# 只记录播放线索，离开目标应用时结束。',
            'observe_playback(device, ' + JSON.stringify(screen.value.package) + ', seconds=90)',
        ].join('\n'),
    }
    inspecting.value = false
}

function generate() {
    if (!canGenerate.value) return
    clearFeedback()
    pending.value = 'generate'
    const selection = screen.value && selected.value.length
        ? {capturedAt: screen.value.capturedAt, indices: [...selected.value]}
        : undefined
    bridge.send({type: 'generate', code: code.value, prompt: prompt.value.trim(), selection})
}

function load(id: number) {
    clearFeedback()
    pending.value = 'load'
    bridge.send({type: 'load', id})
}

// AI 返回期间和打开副本期间仍可编辑。差异始终与当前草稿比较，采纳前不覆盖任何内容。
function applyProposal() {
    if (!proposal.value) return
    if (proposal.value.name) {
        name.value = proposal.value.name
    } else {
        if (name.value === exampleName && code.value === exampleCode) {
            name.value = prompt.value.trim().split('\n')[0].slice(0, 32)
        }
        prompt.value = ''
    }
    code.value = proposal.value.code
    proposal.value = null
    clearFeedback()
    tab.value = 'script'
}

function save() {
    if (busy.value || !code.value.trim() || !name.value.trim()) return
    clearFeedback()
    pending.value = 'save'
    saving = {name: name.value, code: code.value}
    bridge.send({type: 'save', ...saving})
}

function run() {
    if (active.value || busy.value || !code.value.trim() || proposal.value) return
    clearFeedback()
    runningName.value = name.value || '未命名脚本'
    status.value = 'preparing'
    follow.value = true
    tab.value = 'logs'
    bridge.send({type: 'run', code: code.value})
}

function stop() {
    status.value = 'stopping'
    bridge.send({type: 'stop'})
}

function showLatest() {
    nextTick(() => {
        const view = logView.value
        if (view && follow.value) view.scrollTop = view.scrollHeight
    })
}

// 试跑记录跨标签页保留，限制渲染规模，避免持续输出挤占编辑资源。
function appendLog(message: string, level: string) {
    logs.value.push({time: new Date().toTimeString().slice(0, 8), level, message: message.trimEnd()})
    if (logs.value.length > 300) logs.value.shift()
    if (tab.value === 'logs' && follow.value) showLatest()
}

function receive(event: AutomationEvent) {
    switch (event.type) {
        case 'screen':
            pending.value = null
            screen.value = event.snapshot
            break
        case 'init':
            device.value = event.device && event.device !== event.serial ? event.device + ' · ' + event.serial : event.serial
            break
        case 'list':
            tasks.value = event.tasks
            break
        case 'loaded':
            pending.value = null
            proposal.value = {name: event.name, code: event.code}
            break
        case 'generated':
            pending.value = null
            selected.value = []
            if (event.code === code.value) notice.value = 'AI 返回的脚本与当前草稿一致'
            else proposal.value = {code: event.code}
            break
        case 'saved':
            pending.value = null
            if (saving) saved.value = saving
            saving = undefined
            notice.value = '已新建手动任务「' + event.name + '」'
            break
        case 'status':
            status.value = event.status
            if (event.status === 'preparing') appendLog('开始试跑 · ' + runningName.value, 'system')
            else if (!active.value) appendLog('试跑' + labels[event.status], 'system')
            break
        case 'log':
            appendLog(event.message, event.level)
            break
        case 'error':
            if (event.action === 'inspect') inspecting.value = false
            if (event.action === 'save') saving = undefined
            if (pending.value === event.action) pending.value = null
            error.value = event.message
            break
    }
}

onMounted(() => {
    unsubscribe = bridge.subscribe(receive)
    bridge.send({type: 'ready'})
})
onBeforeUnmount(() => unsubscribe?.())
</script>

<template>
    <main>
        <header>
            <i-lucide-workflow class="accent" />
            <strong>自动化工作区</strong>
            <small v-if="dirty" title="结束投屏前请另存为任务">未保存</small>
            <button type="button" :title="wide ? '恢复宽度' : '加宽工作区'" @click="resize">
                <i-lucide-panel-right v-if="wide" />
                <i-lucide-maximize-2 v-else />
            </button>
            <button type="button" title="收起工作区，保留本次试跑" @click="bridge.send({type: 'close'})">
                <i-lucide-x />
            </button>
        </header>
        <div class="device">
            <i-lucide-smartphone />
            <span class="truncate" :title="device">{{ device || '正在连接设备…' }}</span>
            <span role="status" :class="['status', status]">{{ labels[status] }}</span>
        </div>
        <nav>
            <button :aria-pressed="tab === 'assistant'" @click="tab = 'assistant'">
                <i-lucide-bot />AI 助手<span v-if="proposal" class="dot" />
            </button>
            <button :aria-pressed="tab === 'script'" @click="tab = 'script'"><i-lucide-code />脚本</button>
            <button :aria-pressed="tab === 'logs'" @click="tab = 'logs'; showLatest()">
                <i-lucide-terminal />运行日志
            </button>
        </nav>
        <div v-if="error || notice" class="feedback" role="status" :class="{error}">
            <span>{{ error || notice }}</span>
            <button title="关闭提示" @click="clearFeedback"><i-lucide-x /></button>
        </div>

        <section v-if="tab === 'assistant' && proposal" class="review">
            <div class="bar">
                <span class="truncate">{{ proposal.name || 'AI 修改建议' }}</span>
                <button @click="proposal = null">放弃</button>
                <button class="primary" @click="applyProposal"><i-lucide-check />替换草稿</button>
            </div>
            <div class="scroll diff">
                <div v-for="(line, index) in changes" :key="index" :class="line.type">
                    <span>{{ line.type === 'add' ? '+' : line.type === 'remove' ? '−' : ' ' }}</span>{{ line.text }}
                </div>
            </div>
        </section>
        <section v-else-if="tab === 'assistant' && inspecting" class="inspector">
            <div class="bar">
                <button @click="inspecting = false"><i-lucide-chevron-left />返回</button>
                <strong>当前界面</strong>
                <button :disabled="busy || active" @click="inspect"><i-lucide-refresh-cw />重读</button>
            </div>
            <p v-if="!screen" class="reading" role="status">正在读取当前设备的界面控件…</p>
            <template v-else>
                <div class="capture">
                    <span class="truncate" :title="screen.package">{{ screen.package }}</span>
                    <time>{{ new Date(screen.capturedAt).toTimeString().slice(0, 8) }}</time>
                </div>
                <p class="scope">一次性读取当前前台控件。切换应用或停留超过 2 分钟后，请重读。</p>
                <div class="bar">
                    <input v-model="search" type="search" aria-label="搜索控件" placeholder="搜索文字、描述或 ID" />
                    <span>{{ visibleControls.length }} / {{ screen.total }}</span>
                </div>
                <div class="scroll controls">
                    <p v-if="!screen.total">当前应用没有可读控件。视频画面里的文字可能需要图像识别。</p>
                    <p v-else-if="!visibleControls.length">没有匹配的控件</p>
                    <label v-for="{control, index} in visibleControls" :key="index">
                        <input v-model="selected" :value="index" type="checkbox"
                            :disabled="selected.length >= maxSelectedControls && !selected.includes(index)" />
                        <span class="control">
                            <span>{{ control.text || control.description || control.resourceId }}</span>
                            <small v-if="control.text && control.description">{{ control.description }}</small>
                            <small v-if="control.resourceId && (control.text || control.description)">{{ control.resourceId }}</small>
                            <small>{{ control.clickable ? '可点击 · ' : '' }}{{ control.bounds }}</small>
                        </span>
                        <small v-if="control.signal" class="signal">{{ control.signal }}</small>
                    </label>
                    <p v-if="screen.total > screen.controls.length">仅显示前 {{ screen.controls.length }} 项，播放线索优先。</p>
                </div>
                <div class="bar actions">
                    <button title="预览当前应用的只读观察脚本" @click="previewObserver">
                        <i-lucide-eye />广告观察脚本
                    </button>
                    <button class="primary" @click="inspecting = false">完成 {{ selected.length }}/{{ maxSelectedControls }}</button>
                </div>
            </template>
        </section>
        <section v-else-if="tab === 'assistant'">
            <div class="scroll library">
                <button class="file inspect" :disabled="busy || active"
                    @click="screen ? inspecting = true : inspect()">
                    <i-lucide-eye />
                    <span class="truncate">{{ screen ? screen.package : '读取当前界面' }}</span>
                    {{ pending === 'inspect' ? '读取中…' : screen ? '查看控件' : '本地预览' }}
                    <i-lucide-chevron-right />
                </button>
                <h2>当前草稿</h2>
                <button class="file current" @click="tab = 'script'">
                    <i-lucide-file-code />
                    <span class="truncate" :title="name">{{ name || '未命名脚本' }}</span>
                    查看脚本<i-lucide-chevron-right />
                </button>
                <h2>我的任务
                    <button title="刷新任务列表" @click="bridge.send({type: 'list'})"><i-lucide-refresh-cw /></button>
                </h2>
                <p v-if="!tasks.length">在「脚本」里另存为任务后，可在这里打开副本。</p>
                <button v-for="task in tasks" :key="task.id" class="file" :disabled="busy" @click="load(task.id)">
                    <i-lucide-copy />
                    <span class="truncate" :title="task.name">{{ task.name }}</span>
                    打开副本
                </button>
            </div>
            <div class="composer">
                <div v-if="selected.length" class="bar attachment">
                    <button @click="inspecting = true" :disabled="busy">附带包名及 {{ selected.length }} 个控件</button>
                    <button title="取消附带控件" :disabled="busy" @click="selected = []"><i-lucide-x /></button>
                </div>
                <textarea v-model="prompt" :readonly="pending === 'generate'" maxlength="4000" aria-label="自动化需求"
                    placeholder="描述你想让手机自动完成的操作…" @keydown.ctrl.enter.prevent="generate" />
                <div class="bar">
                    <span>{{ selected.length ? '发送脚本及所选控件' : '随请求发送当前脚本' }}</span>
                    <button class="primary" :disabled="!canGenerate" title="生成脚本建议 (Ctrl+Enter)" @click="generate">
                        <i-lucide-send />{{ pending === 'generate' ? '生成中…' : '生成建议' }}
                    </button>
                </div>
            </div>
        </section>

        <section v-show="tab === 'script'" class="script">
            <div class="bar">
                <input v-model="name" maxlength="120" placeholder="输入任务名称" aria-label="任务名称" />
                <button :disabled="busy || !name.trim() || !code.trim()" title="将当前脚本保存为新的手动任务" @click="save">
                    <i-lucide-file-plus />{{ pending === 'save' ? '保存中…' : '另存为任务' }}
                </button>
            </div>
            <CodeEditor v-model="code" language="python" height="100%" />
        </section>
        <section v-if="tab === 'logs'" class="logs">
            <div class="bar">
                <label><input v-model="follow" type="checkbox" @change="showLatest" />跟随输出</label>
                <button :disabled="!logs.length" @click="logs = []"><i-lucide-eraser />清空</button>
            </div>
            <div ref="logView" class="scroll output">
                <p v-if="!logs.length">{{ active ? '等待脚本输出…' : '试跑脚本后，输出会显示在这里。' }}</p>
                <div v-for="(entry, index) in logs" :key="index" :class="entry.level">
                    <time>{{ entry.time }}</time>{{ entry.message }}
                </div>
            </div>
        </section>

        <footer v-if="active || tab !== 'assistant'">
            <span class="truncate">{{ active ? runningName : name || '未命名脚本' }}</span>
            <button v-if="active" class="stop" :disabled="status === 'stopping'" @click="stop">
                <i-lucide-square />停止
            </button>
            <button v-else-if="proposal" @click="tab = 'assistant'">审阅修改</button>
            <button v-else class="primary" :disabled="busy || !code.trim()" @click="run">
                <i-lucide-play />试跑
            </button>
        </footer>
    </main>
</template>

<style scoped>
:global(body) { margin: 0; }
main {
    --line: #353d4b;
    --accent: #8ccaff;
    --muted: #a3afc3;
    display: flex;
    flex-direction: column;
    color-scheme: dark;
    height: 100dvh;
    box-sizing: border-box;
    background: #1e232c;
    border: 1px solid var(--line);
    color: #ebeff6;
    font: 13px/1.5 'Segoe UI', 'Microsoft YaHei UI', sans-serif;
    user-select: none;
    scrollbar-color: #455165 transparent;
    scrollbar-width: thin;
}
header, .device, .bar, button, nav, h2, label, footer, .feedback { display: flex; align-items: center; gap: 7px; }
header, .device, .bar, footer, .feedback { padding: 7px 12px; justify-content: space-between; }
header strong { font-size: 14px; flex: 1; }
header small { color: #ffc475; }
header, .device { background: #252b36; }
.device { padding-top: 0; padding-bottom: 10px; }
header svg.accent { width: 18px; height: 18px; color: var(--accent); }
svg { flex: none; width: 15px; height: 15px; }
.truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; text-align: left; }
button, textarea, input { font: inherit; border: none; border-radius: 5px; color: inherit; background: transparent; }
button {
    min-height: 29px;
    min-width: 29px;
    padding: 0 7px;
    cursor: pointer;
    justify-content: center;
    color: #c4cee0;
    white-space: nowrap;
}
button:enabled:hover { color: var(--accent); background-color: #353f50; }
button:disabled { cursor: default; opacity: .5; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
button.primary { background: var(--accent); color: #112a42; font-weight: 600; padding: 0 12px; }
button.primary:enabled:hover { color: #102139; background: #b5dcff; }
button.stop { color: #ff9c9c; background: #4b2d35; }
button.stop:enabled:hover { color: #ffcece; background: #6d3640; }
nav { gap: 0; border-block: 1px solid var(--line); }
nav button { flex: 1; height: 37px; border-radius: 0; }
nav button[aria-pressed=true] { color: var(--accent); box-shadow: inset 0 -2px var(--accent); }
.status { display: flex; align-items: center; gap: 5px; }
.status::before, .dot { content: ''; border-radius: 50%; width: 6px; height: 6px; background: currentColor; }
.status.running, .status.success { color: #6ddfb6; }
.status.failed, .error, .remove { color: #ff969c; }
.dot, .status.preparing, .status.stopping { color: #ffc475; }
.feedback { color: #6ddfb6; background: #25353a; }
.feedback.error { background: #462d36; color: #ffb2b2; }
.feedback span { max-height: 53px; overflow: auto; user-select: text; overflow-wrap: anywhere; }

section { display: flex; flex-direction: column; min-height: 0; flex: 1; }
.scroll { flex: 1; overflow: auto; min-height: 0; }
.library { padding: 0 13px 10px; }
h2 { font-size: 13px; margin: 12px 0 6px; justify-content: space-between; }
p { margin: 0; line-height: 1.8; }
.device, p, .composer .bar, .logs .bar, footer { font-size: 12px; color: var(--muted); }
.file { width: 100%; padding: 8px; color: var(--muted); font-size: 12px; }
.file span { color: #e2e7f0; font-size: 13px; }
.file.current { color: var(--accent); background: #293548; }
.composer { margin: 10px 12px 12px; border-radius: 9px; border: 1px solid #465369; background: #272f3b; }
.composer:focus-within { border-color: var(--accent); }
textarea {
    display: block;
    width: 100%;
    box-sizing: border-box;
    height: clamp(56px, 13vh, 108px);
    padding: 10px 12px 0;
    resize: none;
    outline: none;
}
textarea::placeholder, input::placeholder { color: #93a1b8; }
.script input, input[type=search] { background: #171c24; min-width: 0; flex: 1; padding: 6px 9px; }
.file.inspect { margin-top: 10px; color: var(--accent); border: 1px solid #465369; }
.capture, .reading { padding: 0 14px; color: var(--muted); font-size: 12px; }
.capture { display: flex; gap: 8px; }
.controls { padding: 0 12px; }
.controls label { align-items: flex-start; padding: 9px 3px; border-top: 1px solid var(--line); cursor: pointer; }
.controls label:hover { background: #293548; }
.controls input { accent-color: var(--accent); }
.control { flex: 1; overflow-wrap: anywhere; }
.control small { display: block; color: var(--muted); font: 11px/1.55 Consolas, monospace; }
.signal, .attachment button { color: var(--accent); }
.actions { border-top: 1px solid var(--line); }
.attachment { padding: 2px 4px; border-bottom: 1px solid #465369; }
.script .code-editor-wrapper { flex: 1; border-radius: 0; background: #282c34; }
.diff, .output { background: #171c23; padding: 9px 0; font: 13px/1.65 Consolas, monospace; user-select: text; }
.diff div, .output div { white-space: pre-wrap; overflow-wrap: anywhere; min-height: 1.65em; padding: 0 10px; }
.diff span, time { user-select: none; margin-right: 8px; }
.add { color: #8aebc2; background: #203831; }
.remove { background: #402933; }
.output p { padding: 0 12px; }
.output .system { color: var(--accent); }
time { color: #8592aa; font-size: 11px; }
footer { border-top: 1px solid var(--line); }
footer button { min-width: 82px; }
@media (max-height: 460px) {
    h2 { margin: 6px 0 4px; }
    .file { padding-block: 5px; }
    .composer { margin-block: 5px 8px; }
    .bar, footer { padding-block: 5px; }
}
</style>
