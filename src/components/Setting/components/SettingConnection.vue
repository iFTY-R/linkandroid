<script setup lang="ts">
import {computed, onMounted, reactive, ref} from 'vue'
import {t} from '../../../lang'
import {Dialog} from '../../../lib/dialog'
import {mapError} from '../../../lib/error'
import {connectionQuality, frameRates, maxSizes, qualityRates} from '../../../lib/mirrorQuality'
import {scrcpyCapabilities} from '../../../lib/scrcpyCapabilities'
import {useSettingStore} from '../../../store/modules/setting'

const settings = useSettingStore()
const legacy = settings.configGet('Device.videoBitRate')
const maxSize = settings.configGet('Device.maxSize', 'default')
const maxFps = settings.configGet('Device.maxFps', '60')
const stayAwake = settings.configGet('Device.usbStayAwake', false)
const wifiStayAwake = settings.configGet('Device.wifiStayAwake', false)
const wifiSupported = ref<boolean | null>(null)
const checkingWifi = ref(true)
const saving = reactive(new Set<string>())
const qualities = ['usbQuality', 'wifiQuality'].map((key) => {
    const level = settings.configGet('Device.' + key)
    const preview = ref<number | null>(null)
    const saved = computed(() => connectionQuality(key === 'wifiQuality', level.value, legacy.value))
    return {key, preview, saved}
})

// 与硬解开关共享客户端探测，旧版本无法自动恢复休眠设置时禁用无线开关。
async function checkWifiSupport() {
    checkingWifi.value = true
    wifiSupported.value = (await scrcpyCapabilities())?.screenOffTimeout ?? null
    checkingWifi.value = false
}
onMounted(checkWifiSupport)

// 两条滑块独立预览。只在确认新档位后写盘，失败时回到已保存的码率。
async function save(key: string, value: string | boolean | number | null) {
    if (saving.has(key)) return
    saving.add(key)
    try {
        await window.$mapi.config.set('Device.' + key, value)
    } catch (error) {
        Dialog.tipError(mapError(error))
    } finally {
        saving.delete(key)
    }
}
async function commitQuality(item: (typeof qualities)[number], event: Event) {
    await save(item.key, (event.target as HTMLInputElement).valueAsNumber)
    item.preview.value = null
}
</script>

<template>
    <a-form-item v-for="item in qualities" :key="item.key" :label="t('mirrorQuality.' + item.key)">
        <div class="flex w-full max-w-[22rem] flex-col gap-1">
            <input
                :id="item.key"
                type="range"
                min="0"
                :max="qualityRates.length - 1"
                step="1"
                class="min-w-0 accent-[rgb(var(--primary-6))]"
                :aria-label="t('mirrorQuality.' + item.key)"
                :aria-valuetext="item.preview.value === null ? item.saved.value.rate : qualityRates[item.preview.value]"
                :disabled="saving.has(item.key)"
                :value="item.preview.value ?? item.saved.value.level"
                @input="item.preview.value = ($event.target as HTMLInputElement).valueAsNumber"
                @change="commitQuality(item, $event)"
                @pointercancel="item.preview.value = null"
            />
            <div class="flex items-center justify-between gap-2 text-xs text-gray-500">
                <span>{{ t('mirrorQuality.fast') }}</span>
                <output :for="item.key" class="font-semibold text-[rgb(var(--color-text-1))]">
                    {{ item.preview.value === null ? item.saved.value.rate : qualityRates[item.preview.value] }}
                </output>
                <span>{{ t('mirrorQuality.high') }}</span>
            </div>
            <div>
                <a-button
                    size="mini"
                    type="text"
                    :disabled="item.saved.value.inherited || saving.has(item.key)"
                    @click="save(item.key, null)"
                >
                    {{ t('mirrorQuality.inherit') }}
                </a-button>
            </div>
        </div>
    </a-form-item>
    <a-form-item :label="t('mirrorQuality.maxSize')">
        <a-select
            id="mirrorMaxSize"
            :aria-label="t('mirrorQuality.maxSize')"
            class="max-w-[22rem]"
            :model-value="maxSize"
            :disabled="saving.has('maxSize')"
            @change="save('maxSize', String($event))"
        >
            <a-option value="default">{{ t('mirrorQuality.defaultSize') }}</a-option>
            <a-option v-for="size in maxSizes" :key="size.value" :value="size.value"
                >{{ size.label }} · {{ size.value }} px</a-option
            >
            <a-option value="unlimited">{{ t('mirrorQuality.unlimited') }}</a-option>
        </a-select>
    </a-form-item>
    <a-form-item :label="t('mirrorQuality.maxFps')">
        <a-select
            id="mirrorMaxFps"
            :aria-label="t('mirrorQuality.maxFps')"
            class="max-w-[22rem]"
            :model-value="maxFps"
            :disabled="saving.has('maxFps')"
            @change="save('maxFps', String($event))"
        >
            <a-option v-if="maxFps && !frameRates.includes(maxFps)" :value="maxFps">{{ maxFps }} fps</a-option>
            <a-option v-for="fps in frameRates" :key="fps" :value="fps">{{
                fps === 'unlimited' ? t('mirrorQuality.unlimited') : fps + ' fps'
            }}</a-option>
        </a-select>
    </a-form-item>
    <a-form-item :label="t('mirrorQuality.awake')">
        <div class="flex flex-col items-start gap-2">
            <a-switch
                id="usbStayAwake"
                :aria-label="t('mirrorQuality.awake')"
                :model-value="stayAwake === true"
                :disabled="saving.has('usbStayAwake')"
                @change="save('usbStayAwake', $event === true)"
            />
            <div class="text-xs text-gray-500">{{ t('mirrorQuality.hint') }}</div>
        </div>
    </a-form-item>
    <a-form-item :label="t('mirrorQuality.wifiAwake')">
        <div class="flex flex-col items-start gap-2">
            <a-switch
                id="wifiStayAwake"
                :aria-label="t('mirrorQuality.wifiAwake')"
                :model-value="wifiSupported === true && wifiStayAwake === true"
                :loading="checkingWifi || saving.has('wifiStayAwake')"
                :disabled="!wifiSupported || saving.has('wifiStayAwake')"
                @change="save('wifiStayAwake', $event === true)"
            />
            <div v-if="!checkingWifi" class="text-xs text-gray-500">
                <template v-if="wifiSupported">{{ t('mirrorQuality.wifiAwakeHint') }}</template>
                <template v-else-if="wifiSupported === false">{{ t('mirrorQuality.wifiAwakeUnsupported') }}</template>
                <a-button v-else size="small" @click="checkWifiSupport">
                    {{ t('mirrorQuality.wifiAwakeRetry') }}
                </a-button>
            </div>
        </div>
    </a-form-item>
</template>
