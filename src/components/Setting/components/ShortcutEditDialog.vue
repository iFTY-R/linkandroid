<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, ref, watch} from 'vue'
import {canonicalKeys} from '../../../../electron/lib/shortcutKeys'
import {
    bindingKeys, copyShortcut, directionRoles, isDirectional, isFpsAction,
    FPS_DEFAULT, FPS_MIN, FPS_MAX,
    DEFAULT_RADIUS, MAX_RADIUS, MIN_RADIUS,
    type ShortcutAction, type ShortcutActionType, type ShortcutItem,
} from '../../../../electron/lib/shortcutProfiles'
import {t} from '../../../lang'
import {panelButtonLabels} from '../../../lib/devicePanel'
import {Dialog} from '../../../lib/dialog'
import ShortcutKeyInput from './ShortcutKeyInput.vue'
import ShortcutPointPicker from './ShortcutPointPicker.vue'

const props = defineProps<{
    devices: Array<{id: string; name: string; screenshot?: string | null}>
    existingKeys: ShortcutItem[]
    profileDeviceId?: string
}>()

const emit = defineEmits(['saved'])

const defaultHold = navigator.platform.startsWith('Win')
const visible = ref(false)
const pickerVisible = ref(false)
const captureLoading = ref(false)

const form = ref<ShortcutItem>({
    id: '',
    keys: '',
    action: {type: 'tap', x: 0.5, y: 0.5},
})

// 适用范围：空字符串 = 全部设备
const scope = ref('')
// 拾取点位用的设备（全局配置时单独选择一台截图）
const pickDeviceId = ref('')
// 拾取时截取的实时画面
const capturedImage = ref('')
let captureRequest = 0

function closePicker() {
    captureRequest++
    pickerVisible.value = false
    captureLoading.value = false
    capturedImage.value = ''
}

onBeforeUnmount(closePicker)
// 方案切换后旧草稿不能写到新设备，关闭时同步作废尚未返回的截图。
watch(() => props.profileDeviceId, handleCancel, {flush: 'sync'})

const actionTypes: Array<{value: ShortcutActionType; label: string}> = [
    {value: 'tap', label: 'setting.shortcut.actionTap'},
    {value: 'longPress', label: 'setting.shortcut.actionLongPress'},
    {value: 'multiTap', label: 'setting.shortcut.actionMultiTap'},
    {value: 'direction', label: 'setting.shortcut.direction'},
    {value: 'joystick', label: 'setting.shortcut.joystick'},
    {value: 'halfJoystick', label: 'setting.shortcut.halfJoystick'},
    {value: 'fps', label: 'setting.shortcut.fps'},
    {value: 'fpsMouseTap', label: 'setting.shortcut.fpsMouseTap'},
    {value: 'fpsSwitchTap', label: 'setting.shortcut.fpsSwitchTap'},
    {value: 'fpsReloadTap', label: 'setting.shortcut.fpsReloadTap'},
    {value: 'drag', label: 'setting.shortcut.actionDrag'},
    {value: 'swipe', label: 'setting.shortcut.actionSwipe'},
    {value: 'panel', label: 'setting.shortcut.actionPanel'},
    {value: 'text', label: 'setting.shortcut.actionText'},
    {value: 'app', label: 'setting.shortcut.actionApp'},
]

// 视角控制按设备方案启用，普通快捷键不提供依赖同一方案的 FPS 动作。
const actionTypeOptions = computed(() => actionTypes.filter((option) => props.profileDeviceId || !isFpsAction(option.value)))
const fpsAction = computed(() => isFpsAction(form.value.action.type))
const otherController = computed(() => props.existingKeys.find((one) => one.id !== form.value.id && one.action.type === 'fps'))
const missingController = computed(() =>
    fpsAction.value && form.value.action.type !== 'fps' && (!otherController.value || otherController.value.enabled === false),
)

function applyFpsDefaults(action: ShortcutAction) {
    action.fpsCrosshair ??= false
    action.fpsIme ??= true
    action.fpsSpeed ??= FPS_DEFAULT
    action.fpsRatio ??= FPS_DEFAULT
}

const fpsSliders = ['fpsSpeed', 'fpsRatio'] as const
function onSpeedWheel(event: WheelEvent) {
    if (!event.deltaY || event.ctrlKey) return
    event.preventDefault()
    const action = form.value.action
    const speed = (action.fpsSpeed ?? FPS_DEFAULT) - Math.sign(event.deltaY)
    action.fpsSpeed = Math.min(FPS_MAX, Math.max(FPS_MIN, speed))
}

const panelButtonOptions = Object.entries(panelButtonLabels).map(([value, label]) => ({value, label}))
const deviceOptions = computed(() => {
    return props.devices.map((one) => ({label: one.name || one.id, value: one.id}))
})

const scopeOptions = computed(() => {
    return [{label: t('setting.shortcut.scopeAll'), value: ''}, ...deviceOptions.value]
})

// 拾取时可选的手机：单机快捷键只用自己的设备，全局快捷键可在弹窗里临时挑一台
const pickerDevices = computed(() => {
    const target = props.profileDeviceId || scope.value
    if (target) {
        const one = props.devices.find((item) => item.id === target)
        return one ? [{id: one.id, name: one.name}] : []
    }
    return props.devices.map((item) => ({id: item.id, name: item.name}))
})

const pickerAvailable = computed(() => pickerDevices.value.some((one) => one.id === pickDeviceId.value))
watch(
    pickerAvailable,
    (available) => {
        if (pickerVisible.value && !available) closePicker()
    },
    {flush: 'sync'},
)

const roles = computed(() => directionRoles(form.value.action.type))
const directional = computed(() => roles.value.length > 0)
const pointLabel = computed(() => {
    if (form.value.action.type === 'fps') return 'setting.shortcut.fpsAnchor'
    if (directional.value) return 'setting.shortcut.center'
    if (isSwipe.value) return 'setting.shortcut.swipeRange'
    return form.value.action.type === 'drag' ? 'setting.shortcut.pointStart' : 'setting.shortcut.point'
})

const isPointAction = computed(() => {
    return fpsAction.value || directional.value || ['tap', 'longPress', 'multiTap', 'drag', 'swipe'].includes(form.value.action.type)
})

const isSwipe = computed(() => form.value.action.type === 'swipe')
const jitter = computed({
    get: () => Math.min(20, Math.max(0, Math.round(form.value.action.jitter || 0))),
    set: (value: number) => {
        form.value.action.jitter = value
    },
})

const pointText = computed(() => {
    const action = form.value.action
    const percent = (value: number) => `${Number((value * 100).toFixed(2))}%`
    const start = `${percent(action.x ?? 0.5)}, ${percent(action.y ?? 0.5)}`
    if (!isSwipe.value) {
        return start
    }
    return `${start} → ${percent(action.x2 ?? 0.5)}, ${percent(action.y2 ?? 0.2)}`
})

// 主键与附加键按录入顺序显示。移除第一行时自动提升下一键，兼容旧的单键配置。
const bindings = computed(() => bindingKeys(form.value))
const keyFields = ref<InstanceType<typeof ShortcutKeyInput>[]>([])

async function addKey() {
    setBindings([...bindings.value, ''])
    await nextTick()
    keyFields.value.at(-1)?.focus()
}

function setBindings(keys: string[]) {
    form.value.keys = keys[0]
    if (keys.length > 1) form.value.extraKeys = keys.slice(1)
    else delete form.value.extraKeys
}

function updateKey(index: number, key: string) {
    const keys = [...bindings.value]
    keys[index] = key
    setBindings(keys)
}

const errorKey = computed(() => {
    const action = form.value.action
    if (action.type === 'fps' && otherController.value) return 'setting.shortcut.fpsDuplicate'
    if (fpsAction.value && (!props.profileDeviceId || bindings.value.length !== 1)) return 'setting.shortcut.errKeys'
    const mouse = form.value.keys === 'MouseLeft' || form.value.keys === 'MouseRight'
    if (action.type === 'fps' && mouse) return 'setting.shortcut.fpsKeyboardOnly'
    if (action.type === 'fpsMouseTap' && !mouse) return 'setting.shortcut.fpsMouseOnly'
    // 视角模式接管 Esc，启用输入法还会接管 Enter。检查当前键及其他条目的所有槽位。
    const controller = action.type === 'fps' ? action : otherController.value?.action
    if (controller) {
        const keys = props.existingKeys.filter((one) => one.id !== form.value.id).flatMap(bindingKeys)
        keys.push(...bindings.value)
        if (keys.includes('Escape')) return 'setting.shortcut.fpsEscReserved'
        if (controller.fpsIme !== false && keys.includes('Enter')) return 'setting.shortcut.fpsEnterReserved'
    }
    if (bindings.value.some((key) => !key))
        return directional.value ? 'setting.shortcut.missingDirection' : 'setting.shortcut.errKeys'
    const keys = new Set(bindings.value.map(canonicalKeys))
    if (keys.has('')) return 'setting.shortcut.errInvalidKeys'
    if (keys.size !== bindings.value.length) return 'setting.shortcut.errDuplicate'
    const duplicated = props.existingKeys.some((one) =>
        one.id !== form.value.id &&
        (props.profileDeviceId || one.deviceId || '') === scope.value &&
        bindingKeys(one).some((key) => keys.has(canonicalKeys(key))),
    )
    if (duplicated) return 'setting.shortcut.errDuplicate'
    if (form.value.action.type === 'panel' && !form.value.action.buttonId) {
        return 'setting.shortcut.errPanel'
    }
    if (form.value.action.type === 'text' && !form.value.action.text) {
        return 'setting.shortcut.errText'
    }
    if (form.value.action.type === 'app' && !form.value.action.package) {
        return 'setting.shortcut.errPackage'
    }
    if (isSwipe.value) {
        const same =
            (form.value.action.x ?? 0.5) === (form.value.action.x2 ?? 0.5) &&
            (form.value.action.y ?? 0.5) === (form.value.action.y2 ?? 0.2)
        if (same) {
            return 'setting.shortcut.errSwipeSame'
        }
    }
    return ''
})

function handleCancel() {
    visible.value = false
    closePicker()
}

/** 从画面新增时预填点击位置，修改动作类型后继续使用这个起点。 */
function toggleDialog(open: boolean, payload?: {item?: ShortcutItem; point?: {x: number; y: number}}) {
    if (!open) return handleCancel()
    closePicker()
    ordinaryKeys = undefined
    directionKeys = ['W', 'A', 'S', 'D', 'Space']
    directionRadius = DEFAULT_RADIUS
    const item = payload?.item
    form.value = item
        ? copyShortcut(item)
        : {id: '', keys: '', action: {type: 'tap', x: 0.5, y: 0.5, hold: defaultHold, ...payload?.point}}
    scope.value = props.profileDeviceId || item?.deviceId || ''
    pickDeviceId.value = scope.value || props.devices[0]?.id || ''
    const action = form.value.action
    if (action.type === 'fps') applyFpsDefaults(action)
    if (action.type === 'panel' && !action.buttonId) {
        action.buttonId = 'back'
    }
    if (action.type === 'multiTap') {
        action.interval ??= 120
        action.times ??= 2
    }
    visible.value = true
}

// 暂存两种录入方式的草稿，切换动作时避免把四个方向误当成同一动作的替代键。
let ordinaryKeys: string[] | undefined
let directionKeys: string[]
let directionRadius: number
function onTypeChange(value: unknown) {
    const type = actionTypeOptions.value.find((option) => option.value === value)?.value
    if (!type || type === form.value.action.type) return
    const {x = 0.5, y = 0.5, radius} = form.value.action
    if (directional.value) {
        directionKeys.splice(0, bindings.value.length, ...bindings.value)
        directionRadius = radius ?? DEFAULT_RADIUS
    } else if (!fpsAction.value) {
        ordinaryKeys = bindings.value
    }

    if (isDirectional(type)) {
        setBindings(directionKeys.slice(0, directionRoles(type).length))
        form.value.action = {type, x, y, radius: directionRadius}
        return
    }
    // FPS 一项仅占一个按键，切回普通动作时恢复此前录入的全部独立键。
    if (isFpsAction(type)) {
        const key = directional.value ? ordinaryKeys?.[0] : form.value.keys
        setBindings([key ?? ''])
    } else if (directional.value || fpsAction.value) {
        setBindings(ordinaryKeys ?? [form.value.keys])
    }
    form.value.action = ['panel', 'text', 'app'].includes(type) ? {type} : {type, x, y}
    const action = form.value.action
    if (type === 'fps') applyFpsDefaults(action)
    if (type === 'tap' || type === 'multiTap') action.hold = defaultHold
    if (type === 'longPress') action.duration = 800
    if (type === 'multiTap') {
        action.times = 2
        action.interval = 120
    }
    if (type === 'swipe') {
        action.x2 = 0.5
        action.y2 = 0.2
        action.duration = 300
    }
    if (type === 'panel') action.buttonId = 'back'
}

const onScopeChange = () => {
    if (scope.value) {
        pickDeviceId.value = scope.value
    }
}

// 拾取前实时截取手机屏幕，保证点位对应现在的画面
const doCapture = async (deviceId: string) => {
    if (!pickerVisible.value || !pickerDevices.value.some((item) => item.id === deviceId)) return
    const request = ++captureRequest
    pickDeviceId.value = deviceId
    captureLoading.value = true
    capturedImage.value = ''
    try {
        const base64 = await window.$mapi.adb.screencap(deviceId)
        if (request !== captureRequest) return
        if (!base64) throw new Error('Empty screenshot')
        capturedImage.value = 'data:image/png;base64,' + base64
    } catch {
        if (request !== captureRequest) return
        // 只冻结所选手机的当前预览帧，避免后续预览刷新打断拖动。
        capturedImage.value = props.devices.find((item) => item.id === deviceId)?.screenshot || ''
        Dialog.tipError(t('setting.shortcut.captureFailed'))
    } finally {
        if (request === captureRequest) captureLoading.value = false
    }
}

const doPickPoint = async () => {
    const list = pickerDevices.value
    if (!list.length) {
        Dialog.tipError(t('setting.shortcut.noDevice'))
        return
    }
    if (!list.some((one) => one.id === pickDeviceId.value)) {
        pickDeviceId.value = list[0].id
    }
    pickerVisible.value = true
    await doCapture(pickDeviceId.value)
}

const onPointChange = (point: {x: number; y: number; x2?: number; y2?: number; radius?: number}) => {
    if (!pickerVisible.value || captureLoading.value || !pickerAvailable.value) return
    form.value.action.x = point.x
    form.value.action.y = point.y
    if (directional.value && point.radius !== undefined) form.value.action.radius = point.radius
    if (isSwipe.value) {
        form.value.action.x2 = point.x2 ?? 0.5
        form.value.action.y2 = point.y2 ?? 0.2
    }
}

const doSave = () => {
    if (errorKey.value) {
        return
    }
    const item: ShortcutItem = JSON.parse(JSON.stringify(form.value))
    // 仅在方案的单次点按中保存非零偏移，避免切换动作后沿用旧配置。
    if (props.profileDeviceId && item.action.type === 'tap' && jitter.value) item.action.jitter = jitter.value
    else delete item.action.jitter
    if (!item.action.hold) delete item.action.hold
    if (item.action.type === 'multiTap' && item.action.hold) delete item.action.times
    if (!item.id) {
        item.id = Math.random().toString(16).slice(2, 10)
    }
    if (scope.value) {
        item.deviceId = scope.value
    } else {
        delete item.deviceId
    }
    emit('saved', item)
    handleCancel()
}

defineExpose({toggleDialog})
</script>

<template>
    <a-modal :visible="visible" width="min(680px, 94vw)" :footer="false" title-align="start" @cancel="handleCancel">
        <template #title>
            <div class="font-bold">
                {{ form.id ? $t('setting.shortcut.editTitle') : $t('setting.shortcut.addTitle') }}
            </div>
        </template>
        <div class="p-2 space-y-4">
            <div>
                <div class="mb-1 text-sm font-medium">{{ $t('setting.shortcut.keys') }}</div>
                <div class="space-y-2" :class="{'max-h-48 overflow-y-auto': !directional}">
                    <div v-for="(key, index) in bindings" :key="index" class="flex items-center gap-2">
                        <span v-if="directional" class="w-20 shrink-0 text-sm">{{ $t('setting.shortcut.' + roles[index]) }}</span>
                        <span v-else-if="bindings.length > 1" class="text-xs tabular-nums">{{ index + 1 }}/{{ bindings.length }}</span>
                        <ShortcutKeyInput ref="keyFields" :model-value="key" @update:model-value="updateKey(index, $event)" />
                        <a-button
                            v-if="!directional && bindings.length > 1"
                            type="text"
                            status="danger"
                            @click="setBindings(bindings.filter((_, i) => i !== index))"
                        >{{ $t('common.delete') }}</a-button>
                    </div>
                </div>
                <a-button v-if="!directional && !fpsAction" class="mt-1" type="text" size="small" @click="addKey">
                    {{ $t('setting.shortcut.addKey') }}
                </a-button>
                <div class="mt-1 text-xs text-gray-500">
                    {{ $t(directional || fpsAction ? 'setting.shortcut.' + form.action.type + 'Hint' : 'setting.shortcut.keyHint') }}
                </div>
            </div>

            <div v-if="!profileDeviceId">
                <div class="mb-1 text-sm font-medium">{{ $t('setting.shortcut.scope') }}</div>
                <a-select v-model="scope" class="w-full" :options="scopeOptions" @change="onScopeChange" />
                <div class="mt-1 text-xs text-gray-500">{{ $t('setting.shortcut.scopeHint') }}</div>
            </div>

            <div>
                <div class="mb-1 text-sm font-medium">{{ $t('setting.shortcut.action') }}</div>
                <a-select
                    :model-value="form.action.type"
                    class="w-full"
                    :options="actionTypeOptions.map((one) => ({label: $t(one.label), value: one.value}))"
                    @update:model-value="onTypeChange"
                />
            </div>

            <div v-if="isPointAction" class="space-y-3">
                <div class="flex flex-wrap items-center gap-3">
                    <div class="text-sm text-gray-600 dark:text-gray-400">
                        {{ $t(pointLabel) }}:
                        {{ pointText }}
                    </div>
                    <a-button :loading="captureLoading" @click="doPickPoint">
                        {{ $t('setting.shortcut.pickPoint') }}
                    </a-button>
                </div>
                <p v-if="missingController" class="text-sm text-amber-600">{{ $t('setting.shortcut.fpsMissing') }}</p>
                <template v-if="form.action.type === 'fps'">
                    <div class="flex flex-wrap gap-5 text-sm">
                        <label class="flex items-center gap-2">
                            <a-switch v-model="form.action.fpsCrosshair" :aria-label="$t('setting.shortcut.fpsCrosshair')" />
                            {{ $t('setting.shortcut.fpsCrosshair') }}
                        </label>
                        <label class="flex items-center gap-2">
                            <a-switch v-model="form.action.fpsIme" :aria-label="$t('setting.shortcut.fpsIme')" />
                            {{ $t('setting.shortcut.fpsIme') }}
                        </label>
                    </div>
                    <p v-if="form.action.fpsIme" class="text-xs text-gray-500">{{ $t('setting.shortcut.fpsImeHint') }}</p>
                    <label
                        v-for="field in fpsSliders"
                        :key="field"
                        class="flex items-center gap-3 text-sm"
                        @wheel="field === 'fpsSpeed' && onSpeedWheel($event)"
                    >
                        <span>{{ $t('setting.shortcut.' + field) }}</span>
                        <input
                            v-model.number="form.action[field]"
                            type="range"
                            :min="FPS_MIN"
                            :max="FPS_MAX"
                            step="1"
                            class="min-w-0 flex-1 cursor-pointer"
                            :aria-valuetext="((form.action[field] ?? FPS_DEFAULT) / 10).toFixed(2)"
                        />
                        <span class="w-12 text-right tabular-nums" aria-hidden="true">
                            {{ ((form.action[field] ?? FPS_DEFAULT) / 10).toFixed(2) }}
                        </span>
                    </label>
                    <p class="text-xs text-gray-500">{{ $t('setting.shortcut.fpsSpeedHint') }}</p>
                </template>
                <label v-if="directional" class="flex items-center gap-3 text-sm">
                    {{ $t('setting.shortcut.radiusHint') }}
                    <input
                        v-model.number="form.action.radius"
                        type="range"
                        :min="MIN_RADIUS"
                        :max="MAX_RADIUS"
                        step="0.01"
                        class="min-w-0 flex-1 cursor-pointer"
                    />
                    <span class="tabular-nums">{{ Math.round((form.action.radius ?? DEFAULT_RADIUS) * 100) }}%</span>
                </label>
                <label v-if="form.action.type === 'tap' || form.action.type === 'multiTap'" class="flex items-center gap-2">
                    <a-switch v-model="form.action.hold" />
                    {{ $t(form.action.type === 'tap' ? 'setting.shortcut.holdTap' : 'setting.shortcut.holdRepeat') }}
                </label>
                <p v-if="form.action.type === 'drag'" class="text-xs">{{ $t('setting.shortcut.dragHint') }}</p>
                <label v-if="profileDeviceId && form.action.type === 'tap'" class="flex items-center gap-3">
                    <span class="text-sm">{{ $t('setting.shortcut.jitter') }}</span>
                    <input
                        v-model.number="jitter"
                        type="range"
                        min="0"
                        max="20"
                        step="1"
                        class="min-w-0 flex-1 cursor-pointer"
                        :aria-valuetext="jitter + ' px'"
                    />
                    <span class="w-12 text-right tabular-nums" aria-hidden="true">{{ jitter }} px</span>
                </label>
                <div v-if="form.action.type === 'longPress'" class="flex items-center gap-2">
                    <span class="text-sm">{{ $t('setting.shortcut.duration') }}</span>
                    <a-input-number v-model="form.action.duration" class="!w-36" :min="200" :max="10000" :step="100" />
                </div>
                <div v-if="isSwipe" class="flex items-center gap-2">
                    <span class="text-sm">{{ $t('setting.shortcut.swipeDuration') }}</span>
                    <a-input-number v-model="form.action.duration" class="!w-36" :min="80" :max="5000" :step="20" />
                </div>
                <div v-if="form.action.type === 'multiTap'" class="flex items-center gap-4">
                    <div v-if="!form.action.hold" class="flex items-center gap-2">
                        <span class="text-sm">{{ $t('setting.shortcut.times') }}</span>
                        <a-input-number v-model="form.action.times" class="!w-28" :min="1" :max="20" />
                    </div>
                    <div class="flex items-center gap-2">
                        <span class="text-sm">{{ $t('setting.shortcut.interval') }}</span>
                        <a-input-number v-model="form.action.interval" class="!w-36" :min="40" :max="5000" :step="10" />
                    </div>
                </div>
            </div>

            <div v-if="form.action.type === 'panel'">
                <div class="mb-1 text-sm font-medium">{{ $t('setting.shortcut.panelButton') }}</div>
                <a-select
                    v-model="form.action.buttonId"
                    class="w-full"
                    :options="panelButtonOptions.map((one) => ({label: $t(one.label), value: one.value}))"
                />
            </div>

            <div v-if="form.action.type === 'text'">
                <div class="mb-1 text-sm font-medium">{{ $t('setting.shortcut.text') }}</div>
                <a-input v-model="form.action.text" :placeholder="$t('setting.shortcut.textPlaceholder')" />
            </div>

            <div v-if="form.action.type === 'app'">
                <div class="mb-1 text-sm font-medium">{{ $t('setting.shortcut.package') }}</div>
                <a-input v-model="form.action.package" :placeholder="$t('setting.shortcut.packagePlaceholder')" />
                <div class="mt-1 text-xs text-gray-500">{{ $t('setting.shortcut.packageHint') }}</div>
            </div>

            <div v-if="errorKey" class="text-sm text-red-500">{{ $t(errorKey) }}</div>

            <div class="flex justify-end gap-2 pt-2">
                <a-button @click="handleCancel">{{ $t('common.cancel') }}</a-button>
                <a-button type="primary" :disabled="!!errorKey" @click="doSave">{{ $t('common.save') }}</a-button>
            </div>
        </div>

        <ShortcutPointPicker
            :visible="pickerVisible"
            :image="capturedImage"
            :devices="pickerDevices"
            :device-id="pickDeviceId"
            :loading="captureLoading"
            :mode="isSwipe ? 'swipe' : 'point'"
            :radius="directional ? form.action.radius : undefined"
            :half="form.action.type === 'halfJoystick'"
            :x="form.action.x ?? 0.5"
            :y="form.action.y ?? 0.5"
            :x2="form.action.x2 ?? 0.5"
            :y2="form.action.y2 ?? 0.2"
            @update:visible="closePicker"
            @select-device="doCapture"
            @change="onPointChange"
        />
    </a-modal>
</template>
