<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue'
import {SHORTCUT_CONFIG_KEY} from '../../../electron/lib/shortcutKeys'
import {copyShortcut, DEFAULT_RADIUS, FPS_DEFAULT, type ShortcutItem} from '../../../electron/lib/shortcutProfiles'
import {shortcutLabel} from '../../lib/shortcutLabels'
import {t} from '../../lang'
import {panelButtonLabels} from '../../lib/devicePanel'
import {useDeviceStore} from '../../store/modules/device'
import {EnumDeviceStatus} from '../../types/Device'
import {testActionSet, testActionUnset} from '../../utils/test'
import ShortcutEditDialog from './components/ShortcutEditDialog.vue'
import ShortcutProfiles from './components/ShortcutProfiles.vue'

const deviceStore = useDeviceStore()

const items = ref<ShortcutItem[]>([])
const dialog = ref<InstanceType<typeof ShortcutEditDialog> | null>(null)

const devices = computed(() => {
    return deviceStore.records.map((record) => ({
        id: record.id,
        name: record.name || record.id,
        screenshot: record.screenshot,
        connected: record.status === EnumDeviceStatus.CONNECTED && !record.raw?.seedConnected,
        mappingEnabled: record.runtime?.mirrorController?.controls?.mapping,
    }))
})

const deviceName = (deviceId?: string) => {
    if (!deviceId) {
        return ''
    }
    const matched = devices.value.find((one) => one.id === deviceId)
    return matched ? matched.name : deviceId
}

// 设备迁移会从设置页外重写普通键。收到更新后丢弃更早发起的读取结果。
let loadVersion = 0
const configChanged = ({key, value}: {key: string; value: unknown}) => {
    if (key !== SHORTCUT_CONFIG_KEY) return
    loadVersion++
    items.value = Array.isArray(value) ? value : []
}

const load = async () => {
    const version = ++loadVersion
    const saved = await window.$mapi.config.get(SHORTCUT_CONFIG_KEY, [])
    if (version !== loadVersion) return
    items.value = Array.isArray(saved) ? saved : []
}

const save = async () => {
    // IPC 只接受可克隆数据，条目及嵌套动作均可能是 Vue 代理。
    const snapshot = items.value.map(copyShortcut)
    await window.$mapi.config.set(SHORTCUT_CONFIG_KEY, snapshot)
    await window.$mapi.serve.shortcutsSync()
}

const doAdd = () => {
    dialog.value?.toggleDialog(true)
}

const doEdit = (item: ShortcutItem) => {
    dialog.value?.toggleDialog(true, {item})
}

const doDelete = async (item: ShortcutItem) => {
    items.value = items.value.filter((one) => one.id !== item.id)
    await save()
}

const onToggle = async () => {
    await save()
}

const onSaved = async (item: ShortcutItem) => {
    const index = items.value.findIndex((one) => one.id === item.id)
    if (index >= 0) {
        items.value[index] = item
    } else {
        items.value.push(item)
    }
    await save()
}

const actionText = (item: ShortcutItem) => {
    const action = item.action
    const percent = (value: number) => `${Math.round(value * 100)}%`
    const point = `${percent(action.x ?? 0.5)}, ${percent(action.y ?? 0.5)}`
    switch (action.type) {
        case 'tap':
            return `${t(action.hold ? 'setting.shortcut.holdTap' : 'setting.shortcut.tapAction')} ${point}` + (action.jitter ? ` ±${action.jitter}px` : '')
        case 'longPress':
            return `${t('setting.shortcut.longPressAction')} ${action.duration || 800}ms ${point}`
        case 'fps': {
            const speed = ((action.fpsSpeed ?? FPS_DEFAULT) / 10).toFixed(2)
            const ratio = ((action.fpsRatio ?? FPS_DEFAULT) / 10).toFixed(2)
            return `${t('setting.shortcut.fps')} ${point} · ${t('setting.shortcut.fpsSpeed')} ${speed} · ${t('setting.shortcut.fpsRatio')} ${ratio}`
        }
        case 'fpsMouseTap':
        case 'fpsSwitchTap':
        case 'fpsReloadTap':
            return `${t('setting.shortcut.' + action.type)} ${point}`
        case 'direction':
        case 'joystick':
        case 'halfJoystick':
            return `${t('setting.shortcut.' + action.type)} ${point} · ${t('setting.shortcut.radius')} ${percent(action.radius ?? DEFAULT_RADIUS)}`
        case 'drag':
            return `${t('setting.shortcut.actionDrag')} ${point}`
        case 'multiTap':
            if (action.hold) return `${t('setting.shortcut.holdRepeat')} ${action.interval || 120}ms ${point}`
            return `${t('setting.shortcut.multiTapAction')} ${action.times || 2} ${t('setting.shortcut.timesUnit')} ${point}`
        case 'swipe':
            return `${t('setting.shortcut.swipeAction')} ${point} → ${percent(action.x2 ?? 0.5)}, ${percent(action.y2 ?? 0.2)}`
        case 'panel':
            return `${t('setting.shortcut.actionPanel')} ${t(panelButtonLabels[action.buttonId || ''] || 'setting.shortcut.panelButton')}`
        case 'text':
            return `${t('setting.shortcut.actionText')}「${action.text || ''}」`
        case 'app':
            return `${t('setting.shortcut.actionApp')} ${action.package || ''}`
    }
    return '-'
}

onMounted(() => {
    window.__page.onBroadcast('ConfigChange', configChanged)
    load().then()
    testActionSet('setting.shortcut.ready', async () => {
        await load()
    })
    testActionSet('setting.shortcut.add', async () => {
        doAdd()
    })
})

onBeforeUnmount(() => {
    loadVersion++
    window.__page.offBroadcast('ConfigChange', configChanged)
    testActionUnset('setting.shortcut.ready')
    testActionUnset('setting.shortcut.add')
})
</script>

<template>
    <div class="max-w-3xl">
        <ShortcutProfiles :devices="devices" :items="items" :action-text="actionText" />
        <div class="mb-4 flex items-start justify-between gap-4">
            <div class="text-sm text-gray-500">
                {{ $t('setting.shortcut.desc') }}
                <router-link to="/help?topic=keys" class="text-link">{{ $t('help.keys') }}</router-link>
            </div>
            <a-button type="primary" @click="doAdd">
                <template #icon><icon-plus /></template>
                {{ $t('setting.shortcut.add') }}
            </a-button>
        </div>

        <a-empty v-if="!items.length" :description="$t('setting.shortcut.empty')" />

        <div v-else class="space-y-2">
            <div
                v-for="item in items"
                :key="item.id"
                class="flex items-center gap-3 rounded-lg border border-solid border-gray-200 p-3 dark:border-gray-700"
            >
                <a-tag class="!mr-0 !h-auto max-w-[35%] !whitespace-normal break-all font-mono">{{ shortcutLabel(item) }}</a-tag>
                <a-tag v-if="item.deviceId" color="arcoblue" class="!mr-0">
                    {{ deviceName(item.deviceId) }}
                </a-tag>
                <a-tag v-else class="!mr-0">{{ $t('setting.shortcut.scopeAll') }}</a-tag>
                <div class="flex-1 text-sm text-[var(--color-text)]">{{ actionText(item) }}</div>
                <a-switch
                    :model-value="item.enabled !== false"
                    @change="
                        (value: boolean) => {
                            item.enabled = value
                            onToggle()
                        }
                    "
                />
                <a-button type="text" @click="doEdit(item)">{{ $t('common.edit') }}</a-button>
                <a-button type="text" status="danger" @click="doDelete(item)">{{ $t('common.delete') }}</a-button>
            </div>
        </div>

        <div class="mt-6 rounded-lg bg-gray-50 p-3 text-xs leading-6 text-gray-500 dark:bg-gray-800">
            <p>{{ $t('setting.shortcut.quickActions') }}</p>
            <p>{{ $t('setting.shortcut.tip') }}</p>
        </div>

        <ShortcutEditDialog ref="dialog" :devices="devices" :existing-keys="items" @saved="onSaved" />
    </div>
</template>
