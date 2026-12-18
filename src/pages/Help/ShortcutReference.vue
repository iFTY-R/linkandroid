<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, shallowRef, ref} from 'vue'
import {SHORTCUT_CONFIG_KEY} from '../../../electron/lib/shortcutKeys'
import {activeProfile, sessionShortcuts, supportsShortcutMessage, type ProfileState, type ShortcutItem} from '../../../electron/lib/shortcutProfiles'
import {t} from '../../lang'
import {panelButtonLabels} from '../../lib/devicePanel'
import {shortcutLabel} from '../../lib/shortcutLabels'
import {scrcpyCapabilities, shortcutModifier} from '../../lib/scrcpyCapabilities'
import {ShellUtil} from '../../lib/util'
import {useSettingStore} from '../../store/modules/setting'
import type {DeviceRecord, ShellController} from '../../types/Device'
import {nativeLabel} from './nativeLabel'

const props = defineProps<{device?: DeviceRecord}>()
const settings = useSettingStore()
const defaults = settings.configGet('Device.scrcpyArgs', '')
const ordinary = settings.configGet(SHORTCUT_CONFIG_KEY, [])
const isWindows = window.$mapi.app.isPlatform('win')
const command = window.$mapi.app.isPlatform('osx') ? '⌘' : 'Ctrl'
const client = shallowRef<Awaited<ReturnType<typeof scrcpyCapabilities>>>()
const profiles = shallowRef<ProfileState>()
const failed = ref(false)
let revision = 0

// 广播可能在首次加载完成前到达。只发布最新修订，读取失败时不要展示过期方案。
async function load() {
    const request = ++revision
    failed.value = false
    profiles.value = undefined
    const [capabilities, state] = await Promise.all([
        scrcpyCapabilities(),
        window.$mapi.serve.shortcutProfiles().catch(() => undefined),
    ])
    if (request !== revision) return
    client.value = capabilities
    profiles.value = state
    failed.value = !state
}

onMounted(() => {
    window.__page.onBroadcast('ShortcutProfilesChange', load)
    void load()
})
onBeforeUnmount(() => {
    revision++
    window.__page.offBroadcast('ShortcutProfilesChange', load)
})

const controller = computed<ShellController | undefined>(() => {
    const current = props.device?.runtime?.mirrorController
    if (current?.isRunning?.() !== false) return current
})
const modifier = computed(() => {
    const value = controller.value ? controller.value.shortcutModifier : shortcutModifier([
        ...ShellUtil.parseArgs(String(defaults.value || '')),
        ...ShellUtil.parseArgs(props.device?.setting?.scrcpyArgs || ''),
    ])
    return value || client.value?.shortcuts.modifier
})
const controls = computed(() => controller.value?.controls)
const profile = computed(() => profiles.value && props.device && activeProfile(profiles.value, props.device.id))
// 复用分发层的逐键覆盖规则，保留部分覆盖的方向槽位。无 Windows 本地监听时，扩展协议仅接收首个组合键。
const shortcuts = computed(() => {
    const items = sessionShortcuts({
        ordinary: Array.isArray(ordinary.value) ? ordinary.value : [],
        mapping: profile.value?.items || [],
    }, props.device?.id || '', controls.value)
    if (isWindows && (!controller.value || controls.value)) return items
    if (!client.value?.linkAndroid) return []
    return items.filter(supportsShortcutMessage).map((item) => ({...item, extraKeys: []}))
})
const fps = computed(() => shortcuts.value.find((item) => item.action.type === 'fps'))
const fileActions = computed(() => [
    [command + '+A', 'all'],
    [command + ' + ' + t('help.click'), 'toggle'],
    ['Shift + ' + t('help.click'), 'range'],
    ['Space', 'space'],
    ['Enter', 'enter'],
    ['Esc', 'escape'],
])

const actionLabels: Record<string, string> = {
    tap: 'actionTap',
    longPress: 'actionLongPress',
    multiTap: 'actionMultiTap',
    text: 'actionText',
    app: 'actionApp',
    swipe: 'actionSwipe',
    drag: 'actionDrag',
}

/** 速查仅显示动作类型和按键，隐藏预填文字的正文。 */
function describe({action}: ShortcutItem) {
    if (action.type === 'panel') return t(panelButtonLabels[action.buttonId || ''] || 'setting.shortcut.actionPanel')
    if (action.hold) return t(action.type === 'tap' ? 'setting.shortcut.holdTap' : 'setting.shortcut.holdRepeat')
    return t('setting.shortcut.' + (actionLabels[action.type] || action.type))
}
</script>

<template>
    <div class="reference select-text">
        <header class="flex flex-wrap items-center justify-between gap-2">
            <h2>{{ $t('help.mirror') }}</h2>
            <router-link class="text-link" to="/setting?section=shortcut">{{ $t('help.edit') }}</router-link>
        </header>
        <p v-if="!controller">{{ $t('help.preview') }}</p>
        <p v-else-if="!controls">{{ $t('help.nativeOnly') }}</p>
        <p v-else>
            {{ $t('device.control.shortcuts') }} · {{ $t(controls.shortcuts ? 'help.on' : 'help.off') }}
            / {{ $t('device.control.mapping') }} · {{ $t(controls.mapping ? 'help.on' : 'help.off') }}
        </p>
        <p v-if="failed" role="alert">{{ $t('help.loadFailed') }}</p>
        <p v-else-if="!profiles">{{ $t('common.loading') }}</p>
        <template v-else>
            <p v-if="profile">{{ $t('help.profile', {name: profile.name}) }}</p>
            <p v-if="!shortcuts.length">{{ $t('help.noKeys') }}</p>
            <dl v-else>
                <div v-for="(item, index) in shortcuts" :key="index">
                    <dt>{{ describe(item) }}</dt>
                    <dd><kbd>{{ shortcutLabel(item) }}</kbd></dd>
                </div>
            </dl>
            <p v-if="fps">{{ $t('setting.shortcut.fpsHint') }} {{ fps.action.fpsIme !== false ? $t('setting.shortcut.fpsImeHint') : '' }}</p>
        </template>
        <h2>{{ $t('device.fileManager') }}</h2>
        <dl>
            <div v-for="[key, action] in fileActions" :key="action">
                <dt>{{ $t('help.file.' + action) }}</dt>
                <dd><kbd>{{ key }}</kbd></dd>
            </div>
        </dl>
        <h2>{{ $t('help.native') }} {{ client?.shortcuts.version }}</h2>
        <p v-if="client === undefined">{{ $t('common.loading') }}</p>
        <p v-else-if="!client?.shortcuts.entries.length">{{ $t('help.unknown') }}</p>
        <template v-else>
            <p v-if="modifier">MOD = {{ modifier }} · {{ $t('help.modifier') }}</p>
            <dl>
                <div v-for="(entry, index) in client.shortcuts.entries" :key="index">
                    <dt>{{ nativeLabel(entry.description) }}</dt>
                    <dd><kbd v-for="key in entry.keys" :key="key">{{ nativeLabel(key) }}</kbd></dd>
                </div>
            </dl>
        </template>
        <a-button v-if="failed || client === null" @click="load">{{ $t('common.refresh') }}</a-button>
    </div>
</template>

<style scoped>
h2 {
    font-weight: 600;
    font-size: 16px;
}
p {
    margin: .5rem 0;
    color: var(--color-text-2);
}
dl {
    margin: .75rem 0 1.5rem;
}
dl > div {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: .75rem;
    align-items: center;
    padding: .6rem 0;
    border-bottom: 1px solid var(--color-border-2);
}
dd {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: .25rem;
}
kbd {
    background: var(--color-fill-2);
    border-radius: 4px;
    font-size: 13px;
    padding: .15rem .45rem;
}
</style>
