<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, ref, shallowRef, toRaw, watch} from 'vue'
import {activeProfile, isDirectional, isFpsAction, pickForDevice, type MirrorControls, type ShortcutProfile} from '../../../electron/lib/shortcutProfiles'
import {EnumDeviceStatus, type DeviceRecord, type ShellController} from '../../types/Device'
import {shortcutLabel} from '../../lib/shortcutLabels'
import ShortcutPreview from '../../components/Setting/components/ShortcutPreview.vue'

type Session = {device: DeviceRecord; id: string; connection: unknown; controller: ShellController}
const session = shallowRef<Session>()
const controls = computed(() => session.value?.controller.controls)
const visible = ref(false)
const editor = ref<HTMLTextAreaElement>()
const draft = ref('')
const composing = ref(false)
const sending = ref(false)
const failed = ref('')
const profile = shallowRef<ShortcutProfile>()
const profileFailed = ref(false)

const keys = computed(() => pickForDevice(profile.value?.items || [], session.value?.id || ''))
const markers = computed(() => keys.value.filter(({action}) =>
    isDirectional(action.type) || isFpsAction(action.type) || ['tap', 'longPress', 'multiTap', 'drag', 'swipe'].includes(action.type),
))
let previewVersion = 0

// 保存设备配置会替换 runtime 对象。只认打开时的连接和投屏进程。
function current(target?: Session) {
    if (!target || session.value !== target) return false
    const {device, id, connection, controller} = target
    return device.id === id && device.status === EnumDeviceStatus.CONNECTED &&
        device.runtime?.connection === connection &&
        toRaw(device.runtime?.mirrorController) === toRaw(controller) && controller.isRunning?.() !== false
}

async function preview() {
    const version = ++previewVersion
    const target = session.value
    profile.value = undefined
    profileFailed.value = false
    if (!target || !controls.value?.mapping) return
    const valid = () => current(target) && version === previewVersion
    try {
        const state = await window.$mapi.serve.shortcutProfiles()
        if (!valid()) return
        profile.value = activeProfile(state, target.id)

    } catch {
        if (valid()) profileFailed.value = true
    }
}

function handleClose() {
    window.__page.offBroadcast('ShortcutProfilesChange', preview)
    previewVersion++
    session.value = undefined
    profile.value = undefined
    draft.value = ''
    composing.value = sending.value = false
    failed.value = ''
}

function handleCancel() {
    visible.value = false
    handleClose()
}

function toggleDialog(open: boolean, device?: DeviceRecord) {
    if (session.value) handleCancel()
    const controller: ShellController | undefined = device?.runtime?.mirrorController
    if (!open || !device || !controller?.controls) return
    session.value = {device, controller, id: device.id, connection: device.runtime.connection}
    if (!current(session.value)) return handleCancel()
    visible.value = true
    window.__page.onBroadcast('ShortcutProfilesChange', preview)
    void preview()
    if (controls.value?.ime) void nextTick(() => editor.value?.focus())
}
defineExpose({toggleDialog})
watch(() => current(session.value), (valid) => {
    if (!valid && visible.value) handleCancel()
})
onBeforeUnmount(handleClose)

async function change(layer: keyof MirrorControls) {
    const target = session.value
    const state = controls.value
    if (!target || !state || state.pending || !current(target)) return
    state.pending = true
    failed.value = ''
    const next = {shortcuts: state.shortcuts, mapping: state.mapping}
    next[layer] = !next[layer]
    try {
        const ok = await target.controller.setMirrorControls?.(next)
        if (!ok) throw new Error('MirrorControls')
        // 关面板后仍需保存当前进程已确认的开关。新进程有自己的状态。
        state[layer] = next[layer]
        if (layer === 'mapping' && session.value?.controller === target.controller) void preview()
    } catch {
        if (current(target)) failed.value = 'switchFailed'
    } finally {
        state.pending = false
    }
}

function toggleIme() {
    const state = controls.value
    if (!state || sending.value) return
    state.ime = !state.ime
    composing.value = false
    if (state.ime) void nextTick(() => editor.value?.focus())
}

// 候选确认交给系统输入法。Shift 只影响输入区，Shift+Enter 插入换行。
function onKey(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.shiftKey || composing.value || event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    if (!event.repeat) void send()
}

async function send() {
    const target = session.value
    if (!target || !current(target) || !controls.value?.ime || composing.value || sending.value || !draft.value) return
    sending.value = true
    failed.value = ''
    try {
        const ok = await target.controller.sendMirrorText?.(draft.value)
        if (!current(target)) return
        if (ok) draft.value = ''
        else failed.value = 'sendFailed'
    } catch {
        if (current(target)) failed.value = 'sendFailed'
    } finally {
        if (current(target)) {
            sending.value = false
            await nextTick()
            if (current(target)) editor.value?.focus()
        }
    }
}
</script>

<template>
    <a-modal
        :visible="visible"
        width="min(440px, 94vw)"
        :title="$t('device.control.title')"
        :mask-closable="!draft"
        :footer="false"
        @cancel="handleCancel"
    >
        <div v-if="session && controls" class="flex flex-col gap-3 max-h-[70vh] overflow-auto">
            <strong class="break-all">{{ session.device.name }} {{ session.id }}</strong>
            <label class="flex items-center justify-between">
                {{ $t('device.control.ime') }}
                <a-switch :model-value="controls.ime" :disabled="sending" @change="toggleIme" />
            </label>
            <div v-if="controls.ime" class="flex flex-col gap-2">
                <textarea
                    ref="editor"
                    v-model="draft"
                    rows="3"
                    class="rounded border border-solid border-gray-400 bg-transparent p-2"
                    :placeholder="$t('device.control.placeholder')"
                    :aria-label="$t('device.control.ime')"
                    :readonly="sending"
                    @compositionstart="composing = true"
                    @compositionend="composing = false"
                    @blur="composing = false"
                    @keydown.stop="onKey"
                    @keyup.stop
                />
                <div class="flex items-center gap-3">
                    <span class="flex-1 text-xs text-[var(--color-text-2)]">{{ $t('device.control.hint') }}</span>
                    <a-button type="primary" :loading="sending" :disabled="!draft || composing" @click="send">
                        {{ $t('device.control.send') }}
                    </a-button>
                </div>
            </div>
            <label class="flex items-center justify-between">
                {{ $t('device.control.shortcuts') }}
                <a-switch :model-value="controls.shortcuts" :disabled="controls.pending" @change="change('shortcuts')" />
            </label>
            <label class="flex items-center justify-between">
                {{ $t('device.control.mapping') }}
                <a-switch :model-value="controls.mapping" :disabled="controls.pending" @change="change('mapping')" />
            </label>
            <div v-if="controls.mapping" class="flex flex-col gap-2 text-sm">
                <span v-if="profile" class="break-all">{{ profile.name }}</span>
                <span v-if="profileFailed">{{ $t('device.control.previewFailed') }}</span>
                <span v-else-if="!keys.length">{{ $t('device.control.empty') }}</span>
                <ShortcutPreview v-if="markers.length" :device-id="session.id" :items="markers" compact />
                <div v-if="keys.length" class="flex flex-wrap gap-2">
                    <kbd v-for="item in keys" :key="item.id" class="rounded px-2 bg-[var(--color-fill-2)]">{{ shortcutLabel(item) }}</kbd>
                </div>
            </div>
            <p v-if="failed" role="alert" class="text-red-500">{{ $t('device.control.' + failed) }}</p>
        </div>
    </a-modal>
</template>
