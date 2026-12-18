<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, watch} from 'vue'
import {
    activeProfile,
    DEFAULT_RADIUS,
    FPS_DEFAULT,
    isFpsAction,
    bindingKeys,
    isDirectional,
    copyShortcut,
    pickForDevice,
    type ProfileChange,
    type ProfileState,
    type ShortcutItem,
    type ShortcutProfile,
} from '../../../../electron/lib/shortcutProfiles'
import {t} from '../../../lang'
import {shortcutLabel} from '../../../lib/shortcutLabels'
import {Dialog} from '../../../lib/dialog'
import {mapError} from '../../../lib/error'
import ShortcutEditDialog from './ShortcutEditDialog.vue'
import ShortcutPreview from './ShortcutPreview.vue'

const props = defineProps<{
    devices: Array<{id: string; name: string; screenshot?: string | null; connected: boolean; mappingEnabled?: boolean}>
    items: ShortcutItem[]
    actionText: (item: ShortcutItem) => string
}>()
const editor = ref<InstanceType<typeof ShortcutEditDialog>>()
const state = ref<ProfileState>()
const chosenDevice = ref('')
const chosenProfile = ref('')
const draft = ref<ShortcutProfile>()
const locked = ref(false)
// 折叠仅隐藏方案内容，草稿、查看锁和外部修订监听均保留。
const collapsed = ref(false)
const busy = ref(false)
const conflict = ref(false)
const error = ref('')
const delivery = ref('')
const deviceOptions = computed(() => {
    const names = new Map(props.devices.map(({id, name}) => [id, name && name !== id ? name + ' · ' + id : id]))
    for (const profile of state.value?.profiles ?? []) {
        if (!names.has(profile.deviceId)) names.set(profile.deviceId, profile.deviceId)
    }
    return Array.from(names, ([value, label]) => ({value, label}))
})
const deviceId = computed(() => draft.value?.deviceId || chosenDevice.value || deviceOptions.value[0]?.value || '')
const profiles = computed(() => state.value?.profiles.filter((profile) => profile.deviceId === deviceId.value) ?? [])
const active = computed(() => state.value && activeProfile(state.value, deviceId.value))
const device = computed(() => props.devices.find((item) => item.id === deviceId.value))
const selected = computed(
    () => profiles.value.find((profile) => profile.id === chosenProfile.value) ?? active.value ?? profiles.value[0],
)
const items = computed(() => draft.value?.items ?? selected.value?.items ?? [])
const editable = computed(() => !!draft.value && !busy.value && !locked.value)
const dirty = computed(
    () => draft.value && (!draft.value.id || JSON.stringify(draft.value) !== JSON.stringify(selected.value)),
)
// 复制普通键时，设备专属条目可能已覆盖全局方向组的某个槽位。允许用户在草稿中补键。
const missingDirection = computed(() => draft.value?.items.some((item) =>
    isDirectional(item.action.type) && bindingKeys(item).includes(''),
))
const ordinary = computed(() => pickForDevice(props.items, deviceId.value))

// 查看激活版本时，列表和标记同时切换，编辑草稿仍由原方案独立持有。
const compareActive = ref(false)
const canCompare = computed(() => !!active.value && (!!draft.value || selected.value?.id !== active.value.id))
const reviewing = computed(() => canCompare.value && compareActive.value)
const shownItems = computed(() => reviewing.value ? active.value!.items : items.value)
const previewKeys = computed(() => pickForDevice(shownItems.value, deviceId.value))
// 删除或停用控制器后，关联点按仍留在方案中，方便重新添加控制器。
const missingFpsController = computed(() =>
    shownItems.value.some((item) => item.enabled !== false && isFpsAction(item.action.type)) &&
    !shownItems.value.some((item) => item.enabled !== false && item.action.type === 'fps'),
)
const previewTitle = computed(() => {
    if (reviewing.value) return t('setting.profile.active', {name: active.value?.name})
    if (draft.value) return t('setting.profile.draftPreview')
    return t('setting.profile.selectedPreview', {name: selected.value?.name})
})
watch([deviceId, selected, active, draft], () => { compareActive.value = false })

/** 仅替换草稿里的目标动作，保留键位、开关和条目身份。文本及应用需要重新填写必填值。 */
function resetItem(item: ShortcutItem) {
    if (!editable.value || reviewing.value || !draft.value?.items.includes(item)) return
    const {type} = item.action
    if (type === 'text' || type === 'app') {
        editor.value?.toggleDialog(true, {item: {...item, action: {type}}})
        return
    }
    const center = {x: 0.5, y: 0.5}
    if (isDirectional(type)) {
        updateItem({...item, action: {type, ...center, radius: DEFAULT_RADIUS}})
        return
    }
    // 恢复默认输入法会占用 Enter。发生冲突时先打开编辑器，让用户选择改键或关闭输入法。
    if (type === 'fps' && draft.value.items.some((entry) => bindingKeys(entry).includes('Enter'))) {
        editor.value?.toggleDialog(true, {item: {...item, action: {type, ...center}}})
        return
    }
    const defaults = {
        tap: {...center, hold: item.action.hold},
        drag: center,
        fps: {...center, fpsCrosshair: false, fpsIme: true, fpsSpeed: FPS_DEFAULT, fpsRatio: FPS_DEFAULT},
        fpsMouseTap: center,
        fpsSwitchTap: center,
        fpsReloadTap: center,
        longPress: {...center, duration: 800},
        multiTap: item.action.hold ? {...center, hold: true, interval: 120} : {...center, times: 2, interval: 120},
        swipe: {...center, x2: 0.5, y2: 0.2, duration: 300},
        panel: {buttonId: 'back'},
    }
    updateItem({...item, action: {type, ...defaults[type]}})
}

function addAt(point: {x: number; y: number}) {
    if (editable.value && !reviewing.value) editor.value?.toggleDialog(true, {point})
}

// 草稿与已保存方案独立持有动作和附加按键，传递 IPC 时也需要剥离 Vue 代理。
function copyProfile(profile: ShortcutProfile, newIds = false): ShortcutProfile {
    return {
        ...profile,
        items: profile.items.map((item) => ({
            ...copyShortcut(item),
            id: newIds ? crypto.randomUUID() : item.id,
            deviceId: profile.deviceId,
        })),
    }
}

function edit(profile?: ShortcutProfile, copy = false) {
    if (busy.value || !deviceId.value) return
    const next = profile ?? {id: '', deviceId: deviceId.value, name: '', items: copy ? ordinary.value : []}
    chosenDevice.value = next.deviceId
    if (profile) chosenProfile.value = profile.id
    draft.value = copyProfile(next, copy)
    locked.value = false
    error.value = ''
}

function updateItem(item: ShortcutItem) {
    if (!draft.value || !editable.value) return
    const list = draft.value.items
    const index = list.findIndex((entry) => entry.id === item.id)
    const next = {...copyShortcut(item), deviceId: draft.value.deviceId}
    if (index < 0) list.push(next)
    else list[index] = next
}

function choose(id: string, device = false) {
    if (draft.value || busy.value) return
    if (device) {
        chosenDevice.value = id
        delivery.value = ''
    }
    chosenProfile.value = device ? '' : id
    error.value = ''
}

function report(reason: unknown) {
    const message = String(reason)
    if (message.includes('ProfileConflict')) conflict.value = true
    else if (message.includes('ProfileDuplicate')) error.value = t('setting.profile.duplicate')
    else if (message.includes('ProfileInvalid')) error.value = t('setting.profile.invalid')
    else error.value = mapError(reason)
}

// 编辑期间保持初始修订号。保存也会触发广播，等 IPC 返回后再比较修订号。
let latestRevision = -1
let disposed = false
function onChange({revision}: {revision: number}) {
    latestRevision = Math.max(latestRevision, revision)
    if (busy.value || revision <= (state.value?.revision ?? -1)) return
    if (draft.value) conflict.value = true
    else void refresh()
}

async function refresh(keepDraft = false) {
    if (busy.value) return
    busy.value = true
    try {
        if (!keepDraft && dirty.value && !(await Dialog.confirm(t('setting.profile.discard')))) return
        if (disposed) return
        const loaded = await window.$mapi.serve.shortcutProfiles()
        if (disposed) return
        state.value = loaded
        conflict.value = latestRevision > loaded.revision
        error.value = ''
        delivery.value = ''
        locked.value = false
        // 刷新失败时保留原草稿。另存时重建所有 ID，避免覆盖其他窗口已更新的记录。
        draft.value = keepDraft && draft.value ? copyProfile({...draft.value, id: ''}, true) : undefined
    } catch (reason) {
        if (!disposed) report(reason)
    } finally {
        busy.value = false
    }
}

async function cancel() {
    if (busy.value) return
    if (conflict.value) return refresh()
    busy.value = true
    try {
        if (dirty.value && !(await Dialog.confirm(t('setting.profile.discard')))) return
        draft.value = undefined
        error.value = ''
    } finally {
        busy.value = false
        if (latestRevision > (state.value?.revision ?? -1)) conflict.value = true
    }
}

async function change(input: ProfileChange) {
    if (!state.value || busy.value || conflict.value) return
    const revision = state.value.revision
    const previous = profiles.value
    const removed = input.type === 'delete' ? previous.find((profile) => profile.id === input.id) : undefined
    busy.value = true
    error.value = ''
    try {
        if (
            input.type === 'delete' &&
            (!removed || !(await Dialog.confirm(t('setting.profile.remove', {name: removed.name}))))
        )
            return
        if (disposed) return
        const result = await window.$mapi.serve.saveShortcutProfiles(revision, input)
        if (disposed) return
        state.value = result.state
        if (input.type === 'save') {
            chosenProfile.value =
                input.profile.id || profiles.value.find((p) => !previous.some((old) => old.id === p.id))?.id || ''
            draft.value = undefined
            Dialog.tipSuccess(t('common.saveSuccess'))
        }
        if (removed) {
            chosenDevice.value = removed.deviceId
            chosenProfile.value = ''
            Dialog.tipSuccess(t('setting.profile.deleted', {name: removed.name}))
        }
        if (result.delivery !== 'unchanged') delivery.value = result.delivery
    } catch (reason) {
        if (!disposed) report(reason)
    } finally {
        busy.value = false
        if (latestRevision > (state.value?.revision ?? -1)) conflict.value = true
    }
}

function save() {
    if (!draft.value || !editable.value || missingDirection.value) return
    const profile = copyProfile(draft.value)
    profile.name = profile.name.trim()
    if (!profile.name) return
    void change({type: 'save', profile})
}

onMounted(() => {
    window.__page.onBroadcast('ShortcutProfilesChange', onChange)
    void refresh()
})
onBeforeUnmount(() => {
    disposed = true
    window.__page.offBroadcast('ShortcutProfilesChange', onChange)
})
</script>

<template>
    <section class="mb-6 rounded-lg border border-solid border-gray-200 p-4 dark:border-gray-700">
        <div class="flex flex-wrap items-center gap-2">
            <strong class="mr-auto">{{ $t('setting.profile.title') }}</strong>
            <span v-if="collapsed && dirty" class="text-xs">{{ $t('setting.profile.changed') }}</span>
            <a-button v-if="!collapsed" size="small" :disabled="busy" @click="refresh()">{{
                $t('common.refresh')
            }}</a-button>
            <a-button
                size="small"
                :aria-expanded="!collapsed"
                aria-controls="shortcut-profile-content"
                @click="collapsed = !collapsed"
            >
                {{ $t(collapsed ? 'setting.profile.expand' : 'common.collapse') }}
            </a-button>
        </div>
        <div id="shortcut-profile-content" v-show="!collapsed">
            <p class="mb-3 mt-1 text-xs leading-relaxed text-gray-500">{{ $t('setting.profile.hint') }}</p>
            <div v-if="conflict" role="alert" class="mb-2 flex flex-wrap items-center gap-2 text-xs text-orange-600">
                {{ $t('setting.profile.conflict') }}
                <a-button v-if="draft" size="small" :disabled="busy" @click="refresh(true)">{{
                    $t('setting.profile.saveAs')
                }}</a-button>
            </div>
            <div v-if="error" class="mb-2 break-all text-xs text-red-600" role="alert">{{ error }}</div>
            <div v-if="!deviceId && state" class="text-sm">{{ $t('setting.shortcut.noDevice') }}</div>
            <template v-else-if="state">
                <div class="flex flex-wrap items-center gap-2">
                    <a-select
                        :model-value="deviceId"
                        :disabled="busy || !!draft"
                        :options="deviceOptions"
                        :aria-label="$t('device.selectDevices')"
                        style="flex: 1 1 12rem; min-width: 0"
                        @change="choose(String($event), true)"
                    />
                    <a-select
                        v-if="!draft"
                        :model-value="selected?.id"
                        :disabled="busy || !profiles.length"
                        :placeholder="$t('setting.profile.none')"
                        :aria-label="$t('setting.profile.select')"
                        style="flex: 1 1 10rem; min-width: 0"
                        @change="choose(String($event))"
                    >
                        <a-option v-for="profile in profiles" :key="profile.id" :value="profile.id">{{
                            profile.name
                        }}</a-option>
                    </a-select>
                    <a-input
                        v-else
                        v-model="draft.name"
                        :disabled="!editable"
                        style="flex: 1 1 10rem; min-width: 0"
                        :placeholder="$t('setting.profile.name')"
                        :aria-label="$t('setting.profile.name')"
                    />
                </div>
                <div class="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    <span class="mr-auto break-all">{{
                        active ? $t('setting.profile.active', {name: active.name}) : $t('setting.profile.off')
                    }}</span>
                    <template v-if="!draft">
                        <a-button size="small" :disabled="busy || conflict" @click="edit()">{{
                            $t('setting.profile.new')
                        }}</a-button>
                        <a-button
                            size="small"
                            :disabled="busy || conflict || !ordinary.length"
                            @click="edit(undefined, true)"
                            >{{ $t('setting.profile.copy') }}</a-button
                        >
                    </template>
                    <template v-else>
                        <span v-if="dirty">{{ $t('setting.profile.changed') }}</span>
                        <a-button size="small" :disabled="busy" @click="locked = !locked">{{
                            $t(locked ? 'setting.profile.unlock' : 'setting.profile.lock')
                        }}</a-button>
                        <a-button size="small" :disabled="!editable || reviewing" @click="editor?.toggleDialog(true)">
                            <template #icon><icon-plus /></template>
                            {{ $t('setting.shortcut.add') }}
                        </a-button>
                    </template>
                </div>
                <div v-if="draft || selected" class="mt-3 space-y-2">
                    <div class="flex flex-wrap items-center gap-2 text-xs">
                        <strong class="mr-auto break-all">{{ previewTitle }}</strong>
                        <a-button v-if="canCompare" size="mini" :disabled="busy" @click="compareActive = !compareActive">
                            {{ $t(reviewing ? 'setting.profile.returnPreview' : 'setting.profile.compare') }}
                        </a-button>
                    </div>
                    <p v-if="device?.mappingEnabled === false" class="text-xs">{{ $t('setting.profile.mappingOff') }}</p>
                    <ShortcutPreview
                        v-if="device?.connected && !collapsed && (draft || previewKeys.length)"
                        :device-id="deviceId"
                        :items="previewKeys"
                        :editable="editable && !reviewing"
                        @add="addAt"
                        @reset="resetItem"
                    />
                    <p v-else-if="!device?.connected" class="text-xs">{{ $t('setting.shortcut.pointEmpty') }}</p>
                    <p v-if="editable && !reviewing && device?.connected" class="text-xs text-[var(--color-text-2)]">
                        {{ $t('setting.profile.previewHint') }}
                    </p>
                </div>
                <p v-if="missingFpsController" class="text-sm text-amber-600">{{ $t('setting.shortcut.fpsMissing') }}</p>
                <p v-if="missingDirection" class="text-sm text-red-500">{{ $t('setting.shortcut.copyIncomplete') }}</p>
                <div v-if="draft || selected" class="mt-2 max-h-64 overflow-auto">
                    <div v-if="!shownItems.length" class="py-2 text-xs text-gray-500">{{ $t('setting.profile.empty') }}</div>
                    <div
                        v-for="(item, index) in shownItems"
                        :key="item.id"
                        class="flex flex-wrap items-center gap-2 border-t border-solid border-gray-200 py-2 text-sm dark:border-gray-700"
                    >
                        <a-tag class="max-w-full !h-auto !whitespace-normal break-all font-mono" @dblclick="resetItem(item)">{{ shortcutLabel(item) }}</a-tag>
                        <span class="min-w-0 flex-1 break-all">{{ actionText(item) }}</span>
                        <a-switch
                            :model-value="item.enabled !== false"
                            :disabled="!editable || reviewing"
                            :aria-label="shortcutLabel(item)"
                            @change="item.enabled = !!$event"
                        />
                        <template v-if="draft && !reviewing">
                            <a-button size="small" type="text" :disabled="!editable" @click="resetItem(item)">
                                {{ $t('setting.profile.reset') }}
                            </a-button>
                            <a-button size="small" type="text" :disabled="!editable" @click="editor?.toggleDialog(true, {item})">{{
                                $t('common.edit')
                            }}</a-button>
                            <a-button
                                size="small"
                                type="text"
                                status="danger"
                                :disabled="!editable"
                                @click="draft.items.splice(index, 1)"
                                >{{ $t('common.delete') }}</a-button
                            >
                        </template>
                    </div>
                </div>
                <div v-if="draft" class="mt-3 flex flex-wrap justify-end gap-2">
                    <a-button size="small" :disabled="busy" @click="cancel">{{ $t('common.cancel') }}</a-button>
                    <a-button
                        size="small"
                        type="primary"
                        :disabled="!editable || reviewing || conflict || missingDirection || !draft.name.trim()"
                        @click="save"
                        >{{ $t('common.save') }}</a-button
                    >
                </div>
                <div v-else-if="selected" class="mt-3 flex flex-wrap items-center gap-2">
                    <a-button size="small" :disabled="busy || conflict" @click="edit(selected)">{{
                        $t('common.edit')
                    }}</a-button>
                    <a-button
                        size="small"
                        status="danger"
                        :disabled="busy || conflict"
                        @click="change({type: 'delete', id: selected.id})"
                        >{{ $t('common.delete') }}</a-button
                    >
                    <a-button
                        v-if="active"
                        size="small"
                        :disabled="busy || conflict"
                        @click="change({type: 'activate', deviceId, id: ''})"
                        >{{ $t('setting.profile.disable') }}</a-button
                    >
                    <a-button
                        v-if="active?.id !== selected.id"
                        size="small"
                        type="primary"
                        :disabled="busy || conflict"
                        @click="change({type: 'activate', deviceId, id: selected.id})"
                        >{{ $t('setting.profile.activate') }}</a-button
                    >
                </div>
                <div
                    v-if="delivery"
                    class="mt-2 flex flex-wrap items-center gap-2 text-xs"
                    role="status"
                    :class="{'text-red-600': delivery === 'failed'}"
                >
                    {{ $t('setting.profile.' + delivery) }}
                    <a-button
                        v-if="delivery !== 'sent'"
                        size="small"
                        :disabled="busy || conflict || !!draft"
                        @click="change({type: 'retry', deviceId})"
                        >{{ $t('setting.profile.retry') }}</a-button
                    >
                </div>
                <ShortcutEditDialog
                    v-if="draft"
                    ref="editor"
                    :devices="devices"
                    :profile-device-id="draft.deviceId"
                    :existing-keys="draft.items"
                    @saved="updateItem"
                />
            </template>
        </div>
    </section>
</template>
