<script setup lang="ts">
import {computed, onBeforeUnmount, ref, watch} from 'vue'
import {t} from '../../../lang'
import {Dialog} from '../../../lib/dialog'
import {mapError} from '../../../lib/error'
import {encoderKey, listVideoEncoders, type VideoEncoder} from '../../../lib/preferredEncoder'
import {useDeviceStore} from '../../../store/modules/device'
import {useSettingStore} from '../../../store/modules/setting'
import {EnumDeviceStatus} from '../../../types/Device'

const devices = useDeviceStore()
const settings = useSettingStore()
const online = computed(() => devices.records.filter((device) => device.status === EnumDeviceStatus.CONNECTED))
const deviceId = ref('')
const current = computed(() => online.value.find((device) => device.id === deviceId.value))
const preferred = computed(() => settings.config[encoderKey(deviceId.value)] || '')
const choices = ref(new Map<string, VideoEncoder>())
const loading = ref(false)
const saving = ref(false)
const loaded = ref(false)
const failed = ref(false)
let pending: AbortController | undefined

watch(
    online,
    (items) => {
        if (!items.some((device) => device.id === deviceId.value)) deviceId.value = items[0]?.id || ''
    },
    {immediate: true},
)

// 连接变化后只展示当前设备的已保存值。用户主动查询时才在手机端启动枚举进程。
watch([deviceId, () => current.value?.runtime?.connection], () => {
    pending?.abort()
    pending = undefined
    choices.value.clear()
    loading.value = false
    loaded.value = false
    failed.value = false
})
onBeforeUnmount(() => pending?.abort())

async function refresh() {
    if (!current.value || loading.value || saving.value) return
    const request = new AbortController()
    pending = request
    loading.value = true
    failed.value = false
    try {
        const list = await listVideoEncoders(deviceId.value, request.signal)
        if (request.signal.aborted) return
        choices.value = list
        loaded.value = true
    } catch {
        if (request.signal.aborted) return
        choices.value.clear()
        loaded.value = false
        failed.value = true
    } finally {
        if (pending === request) {
            pending = undefined
            loading.value = false
        }
    }
}

async function save(value: string) {
    if (!current.value || saving.value || loading.value || (value && !choices.value.has(value))) return
    const id = deviceId.value
    saving.value = true
    try {
        await window.$mapi.config.set(encoderKey(id), value)
    } catch (error) {
        if (id === deviceId.value) Dialog.tipError(mapError(error))
    } finally {
        saving.value = false
    }
}
</script>

<template>
    <a-form-item :label="t('setting.encoder')">
        <div class="flex w-full min-w-0 max-w-[30rem] flex-col gap-2">
            <div v-if="!current" class="text-xs text-gray-500">{{ t('setting.encoderConnect') }}</div>
            <template v-else>
                <div class="flex flex-wrap items-center gap-2">
                    <a-select
                        id="encoderDevice"
                        v-model="deviceId"
                        :aria-label="t('setting.encoderDevice')"
                        class="min-w-0 flex-1"
                    >
                        <a-option v-for="device in online" :key="device.id" :value="device.id">
                            {{ device.name && device.name !== device.id ? device.name + ' · ' : '' }}{{ device.id }}
                        </a-option>
                    </a-select>
                    <a-button id="encoderRefresh" :loading="loading" :disabled="saving" @click="refresh">{{
                        t('setting.encoderRefresh')
                    }}</a-button>
                </div>
                <a-select
                    id="preferredEncoder"
                    :aria-label="t('setting.encoder')"
                    :model-value="preferred"
                    :disabled="loading || saving || (!preferred && !choices.size)"
                    @change="save(String($event))"
                >
                    <a-option value="">{{ t('setting.encoderAuto') }}</a-option>
                    <a-option v-if="preferred && !choices.has(preferred)" :value="preferred" disabled>{{
                        preferred
                    }}</a-option>
                    <a-option v-for="[value, encoder] in choices" :key="value" :value="value">
                        {{ encoder.codec.toUpperCase() }} · {{ encoder.name }}
                    </a-option>
                </a-select>
                <div v-if="failed" role="alert" class="text-xs text-orange-500">{{ t('setting.encoderFailed') }}</div>
                <div v-else-if="loaded && !choices.size" class="text-xs text-orange-500">
                    {{ t('setting.encoderEmpty') }}
                </div>
                <div v-else-if="loaded && preferred && !choices.has(preferred)" class="text-xs text-orange-500">
                    {{ t('setting.encoderMissing') }}
                </div>
                <div class="text-xs text-gray-500">{{ t('setting.encoderTip') }}</div>
            </template>
        </div>
    </a-form-item>
</template>
