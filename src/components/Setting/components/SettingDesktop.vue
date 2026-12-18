<script setup lang="ts">
import {computed, onBeforeUnmount, ref} from 'vue'
import {t} from '../../../lang'
import {Dialog} from '../../../lib/dialog'
import {mapError} from '../../../lib/error'
import {useSettingStore} from '../../../store/modules/setting'

const setting = useSettingStore()
const switches = (['desktopFloat', 'desktopTop', 'desktopEdge', 'desktopRemember'] as const).map((key) => ({
    key,
    enabled: setting.configGet(key, false),
    saving: ref(false),
}))

// 使用主进程成功落盘后的 ConfigChange 更新开关，失败时保持原值。
async function saveSwitch(item: (typeof switches)[number], value: boolean) {
    if (item.saving.value) return
    item.saving.value = true
    try {
        await window.$mapi.config.set(item.key, value)
    } catch (error) {
        Dialog.tipError(mapError(error))
    } finally {
        item.saving.value = false
    }
}

const supportsOpacity = window.$mapi.app.platformName() !== 'linux'
const savedOpacity = setting.configGet('desktopOpacity', 100)
const preview = ref<number | null>(null)
const opacity = computed(() => {
    const saved = savedOpacity.value
    if (!supportsOpacity) return 100
    if (!Number.isFinite(saved)) return preview.value ?? 100
    return preview.value ?? Math.min(100, Math.max(30, Math.round(saved)))
})

// 拖动期间只预览，松开滑块或键盘改变数值时才写入配置。
let revision = 0
function previewOpacity(event: Event) {
    revision++
    preview.value = (event.target as HTMLInputElement).valueAsNumber
    window.$mapi.config.previewDesktopOpacity(preview.value)
}

function cancelPreview() {
    revision++
    if (preview.value === null) return
    preview.value = null
    window.$mapi.config.previewDesktopOpacity(null)
}
onBeforeUnmount(cancelPreview)

async function saveOpacity(value: number) {
    const current = ++revision
    preview.value = value
    try {
        await window.$mapi.config.set('desktopOpacity', value)
        // 旧请求完成时可能已经开始下一次拖动，保留新预览。
        if (current === revision) preview.value = null
    } catch (error) {
        if (current !== revision) return
        cancelPreview()
        Dialog.tipError(mapError(error))
    }
}
</script>

<template>
    <a-form-item v-for="item in switches" :key="item.key" :label="t('setting.' + item.key)">
        <div class="flex flex-wrap items-center gap-2">
            <a-switch
                :id="item.key"
                :aria-label="t('setting.' + item.key)"
                :model-value="item.enabled.value === true"
                :disabled="item.saving.value"
                @change="saveSwitch(item, $event === true)"
            />
            <div v-if="item.key === 'desktopFloat'" class="text-xs text-gray-500">
                {{ t('setting.desktopFloatTip') }}
                <span v-if="item.enabled.value">{{ t('setting.desktopFloatNotice') }}</span>
            </div>
            <div v-if="item.key === 'desktopEdge'" class="text-xs text-gray-500">
                {{ t('setting.desktopEdgeTip') }}
            </div>
        </div>
    </a-form-item>
    <a-form-item :label="t('setting.desktopOpacity')">
        <div class="flex w-full max-w-[22rem] flex-wrap items-center gap-2">
            <input
                id="desktopOpacity"
                class="min-w-0 flex-1 accent-[rgb(var(--primary-6))]"
                type="range"
                min="30"
                max="100"
                step="1"
                :aria-label="t('setting.desktopOpacity')"
                :aria-valuetext="opacity + '%'"
                :value="opacity"
                :disabled="!supportsOpacity"
                @input="previewOpacity"
                @change="saveOpacity(($event.target as HTMLInputElement).valueAsNumber)"
                @pointercancel="cancelPreview"
            />
            <output for="desktopOpacity" class="w-10 text-right tabular-nums">{{ opacity }}%</output>
            <a-button id="desktopOpacityReset" size="small" :disabled="opacity === 100" @click="saveOpacity(100)">
                {{ t('setting.desktopOpacityReset') }}
            </a-button>
            <div v-if="!supportsOpacity" class="text-xs text-gray-500">
                {{ t('setting.desktopOpacityUnsupported') }}
            </div>
        </div>
    </a-form-item>
</template>
