<script setup lang="ts">
import type {CustomMirrorRule} from '../../types/MirrorAutomation'
import {fieldLabels, pickFields, type PickTarget} from '../../lib/mirrorRulePicker'

// 只绑定规则编辑器持有的副本。字段随动作类型替换，避免将旧动作的参数带入运行器。
const rule = defineModel<CustomMirrorRule>({required: true})
defineProps<{disabled: boolean; cannotInspect: boolean}>()
const emit = defineEmits<{pick: [target: PickTarget]}>()

function changeTrigger(event: Event) {
    const type = (event.target as HTMLSelectElement).value
    if (type === 'once' || type === 'match') rule.value.trigger = {type}
    else if (type === 'interval') rule.value.trigger = {type, seconds: 30}
}

function changeAction(index: number, event: Event) {
    const type = (event.target as HTMLSelectElement).value
    const actions = rule.value.actions
    switch (type) {
        case 'click':
            actions[index] = {type, field: 'text', value: ''}
            break
        case 'log':
            actions[index] = {type, message: '规则已触发'}
            break
        case 'swipe':
            actions[index] = {type, direction: 'up'}
            break
        case 'wait':
            actions[index] = {type, ms: 500}
            break
        case 'mute':
            actions[index] = {type}
            break
    }
}

function move<T>(items: T[], index: number, offset: number) {
    const next = index + offset
    if (next < 0 || next >= items.length) return
    const previous = items[index]
    items[index] = items[next]
    items[next] = previous
}
</script>

<template>
    <fieldset :disabled="disabled">
        <label>目标应用包名
            <input v-model.trim="rule.package" type="text" aria-label="目标应用包名" maxlength="255"
                placeholder="如 com.phoenix.read" required />
        </label>
        <small>启动后等待应用进入前台，离开后结束。</small>
        <button class="pick" type="button" :disabled="cannotInspect || (rule.conditions.length >= 8 && rule.actions.length >= 8)"
            @click="emit('pick', {kind: rule.conditions.length < 8 ? 'condition' : 'click'})">
            <i-lucide-crosshair />从画面选取
        </button>
        <small v-if="cannotInspect">请先结束当前操作再选取控件。</small>
        <small v-else-if="rule.conditions.length >= 8 && rule.actions.length >= 8">条件和动作均已满，可在原条目中重新选取。</small>
        <small v-else>从本地画面或列表填入条件、点击动作，包名留空时自动填入。</small>
        <div class="pair">
            <label>触发方式
                <select :value="rule.trigger.type" aria-label="触发方式" @change="changeTrigger">
                    <option value="once">首次命中后结束</option>
                    <option value="match">每次条件成立</option>
                    <option value="interval">按间隔重复</option>
                </select>
            </label>
            <label>连续确认次数
                <input v-model.number="rule.confirmations" type="number" aria-label="连续确认次数" min="1" max="5" required />
            </label>
        </div>
        <label v-if="rule.trigger.type === 'interval'">间隔秒数
            <input v-model.number="rule.trigger.seconds" type="number" aria-label="间隔秒数" min="2" max="3600" required />
        </label>
        <small v-else-if="rule.trigger.type === 'match'">条件持续成立时只执行一次，失效后再次成立才重触发。</small>

        <div class="heading">
            <strong>判断条件</strong>
            <button type="button" :disabled="rule.conditions.length >= 8"
                @click="rule.conditions.push({field: 'text', operator: 'equals', value: ''})">
                <i-lucide-plus />添加条件
            </button>
        </div>
        <small v-if="!rule.conditions.length">无附加条件，应用在前台即可触发。</small>
        <select v-if="rule.conditions.length" v-model="rule.mode" aria-label="条件组合">
            <option value="all">全部条件都满足</option>
            <option value="any">满足任一条件</option>
        </select>
        <div v-for="(condition, index) in rule.conditions" :key="index" class="item" :data-condition="index">
            <div class="heading">
                <span>条件 {{ index + 1 }}</span>
                <button type="button" :aria-label="'上移条件 ' + (index + 1)" :disabled="!index"
                    @click="move(rule.conditions, index, -1)">上移</button>
                <button type="button" :aria-label="'下移条件 ' + (index + 1)" :disabled="index === rule.conditions.length - 1"
                    @click="move(rule.conditions, index, 1)">下移</button>
                <button type="button" :aria-label="'删除条件 ' + (index + 1)" @click="rule.conditions.splice(index, 1)">删除</button>
            </div>
            <div class="pair">
                <select v-model="condition.field" :aria-label="'条件 ' + (index + 1) + ' 字段'">
                    <option v-for="(title, field) in fieldLabels" :key="field" :value="field">{{ title }}</option>
                </select>
                <select v-model="condition.operator" :aria-label="'条件 ' + (index + 1) + ' 比较'">
                    <option value="equals">等于</option>
                    <option value="contains">包含</option>
                    <option value="absent">不存在此精确值</option>
                </select>
            </div>
            <input v-model.trim="condition.value" type="text" :aria-label="'条件 ' + (index + 1) + ' 值'"
                maxlength="120" required placeholder="输入匹配值" />
            <button type="button" :disabled="cannotInspect" :aria-label="'选取条件 ' + (index + 1) + ' 的控件'"
                @click="emit('pick', {kind: 'condition', index})"><i-lucide-crosshair />重新选取</button>
        </div>

        <div class="heading">
            <strong>执行动作</strong>
            <button type="button" :disabled="rule.actions.length >= 8"
                @click="rule.actions.push({type: 'log', message: '规则已触发'})">
                <i-lucide-plus />添加动作
            </button>
        </div>
        <div v-for="(action, index) in rule.actions" :key="index" class="item" :data-click="index">
            <div class="heading">
                <span>动作 {{ index + 1 }}</span>
                <button type="button" :aria-label="'上移动作 ' + (index + 1)" :disabled="!index"
                    @click="move(rule.actions, index, -1)">上移</button>
                <button type="button" :aria-label="'下移动作 ' + (index + 1)" :disabled="index === rule.actions.length - 1"
                    @click="move(rule.actions, index, 1)">下移</button>
                <button type="button" :aria-label="'删除动作 ' + (index + 1)" @click="rule.actions.splice(index, 1)">删除</button>
            </div>
            <select :value="action.type" :aria-label="'动作 ' + (index + 1) + ' 类型'" @change="changeAction(index, $event)">
                <option value="log">记录日志</option>
                <option value="click">点击控件</option>
                <option value="swipe">滑动屏幕</option>
                <option value="wait">等待</option>
                <option value="mute">投屏静音（每次条件成立）</option>
            </select>
            <input v-if="action.type === 'log'" v-model.trim="action.message" type="text" required maxlength="120"
                :aria-label="'动作 ' + (index + 1) + ' 日志'" placeholder="输入日志内容" />
            <template v-else-if="action.type === 'click'">
                <select v-model="action.field" :aria-label="'动作 ' + (index + 1) + ' 点击字段'">
                    <option v-for="field in pickFields" :key="field" :value="field">{{ fieldLabels[field] }}</option>
                </select>
                <input v-model.trim="action.value" type="text" required maxlength="120"
                    :aria-label="'动作 ' + (index + 1) + ' 点击值'" placeholder="精确匹配唯一控件" />
                <button type="button" :disabled="cannotInspect" :aria-label="'选取动作 ' + (index + 1) + ' 的控件'"
                    @click="emit('pick', {kind: 'click', index})"><i-lucide-crosshair />重新选取</button>
            </template>
            <select v-else-if="action.type === 'swipe'" v-model="action.direction" :aria-label="'动作 ' + (index + 1) + ' 方向'">
                <option value="up">上滑</option>
                <option value="down">下滑</option>
                <option value="left">左滑</option>
                <option value="right">右滑</option>
            </select>
            <label v-else-if="action.type === 'wait'">等待毫秒
                <input v-model.number="action.ms" type="number" required min="100" max="5000"
                    :aria-label="'动作 ' + (index + 1) + ' 等待毫秒'" />
            </label>
            <small v-else>条件失效或停止监听时自动恢复本次投屏的声音。</small>
        </div>
    </fieldset>
</template>

<style scoped>
fieldset { min-width: 0; margin: 10px 0 0; padding: 0; border: 0; }
label { display: block; min-width: 0; }
.heading, button { display: flex; gap: 5px; align-items: center; }
.heading { margin: 12px 0 5px; }
.heading :first-child { margin-right: auto; }
.pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; margin-top: 8px; }
.item { padding: 6px 8px 8px; border-radius: 6px; margin-top: 6px; background: #272f3c; }
.item .heading { margin: 0; }
.item .pair { margin: 0; }
.item label { margin-top: 6px; }
small { display: block; margin-top: 4px; font-size: 12px; color: var(--muted); }
input, select, button { font: inherit; border: 0; color: inherit; border-radius: 5px; }
input, select { width: 100%; min-width: 0; margin-top: 4px; padding: 6px; box-sizing: border-box; background: #171c24; }
button { padding: 0 6px; min-height: 28px; cursor: pointer; color: var(--accent); background: transparent; }
.pick { justify-content: center; width: 100%; margin-top: 8px; background: #293548; }
button:enabled:hover { background: #353f50; }
button:disabled { opacity: .5; cursor: default; }
svg { width: 15px; height: 15px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
</style>
