<script setup lang="ts">
import {computed, onMounted, ref, toRaw, watch} from 'vue'
import SettingItemYesNoDefault from '../../components/common/SettingItemYesNoDefault.vue'
import {t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {mapError} from '../../lib/error'
import {audioRoute, audioSession, audioSources} from '../../lib/mirrorAudio'
import {scrcpyCapabilities} from '../../lib/scrcpyCapabilities'
import {useDeviceStore} from '../../store/modules/device'
import {useSettingStore} from '../../store/modules/setting'
import {EnumDeviceStatus, type AppMirror, type DeviceRecord, type ShellController} from '../../types/Device'
import DeviceAudioInfo from './DeviceAudioInfo.vue'

const props = defineProps<{session: {device: DeviceRecord; controller: ShellController}}>()
const {device, controller} = props.session
const devices = useDeviceStore()
const defaultSound = useSettingStore().configGet('Device.mirrorSound', 'no')
const id = device.id
const connection = device.runtime?.connection
const isMain = toRaw(device.runtime?.mirrorController) === controller
const app = computed(() => device.runtime?.appMirrors.find((item: AppMirror) => toRaw(item.controller) === controller))
const current = computed(() =>
    device.id === id && device.status === EnumDeviceStatus.CONNECTED &&
    device.runtime?.connection === connection &&
    (isMain ? toRaw(device.runtime?.mirrorController) === controller : !!app.value),
)
const sound = ref(device.setting?.mirrorSound || '')
const source = ref(device.setting?.mirrorAudioSource || '')
const canSelect = ref(false)
const saving = ref(false)
const enabled = computed(() => (sound.value || defaultSound.value) === 'yes')
const route = computed(() => audioRoute(controller.audioArgs || []))

const close = () => {
    if (audioSession.value?.controller === controller) audioSession.value = undefined
}
watch(current, (valid) => {
    if (!valid) close()
})
onMounted(async () => {
    if (!current.value) return close()
    canSelect.value = !!(await scrcpyCapabilities())?.audioSource
})

async function save(restart: boolean) {
    if (saving.value || !current.value || controller.isRunning?.() === false) return
    saving.value = true
    const previous = device.setting
    try {
        await devices.updateSetting(id, {mirrorSound: sound.value, mirrorAudioSource: source.value})
    } catch (error) {
        // 存储失败时回退本次声音字段，保留并行写入的其他设备偏好。
        if (device.id === id && device.setting?.mirrorSound === sound.value && device.setting?.mirrorAudioSource === source.value) {
            device.setting = {...device.setting, mirrorSound: previous?.mirrorSound, mirrorAudioSource: previous?.mirrorAudioSource}
        }
        saving.value = false
        Dialog.tipError(mapError(error))
        return
    }
    if (!current.value || audioSession.value?.controller !== controller) return
    close()
    Dialog.tipSuccess(t('common.saveSuccess'))
    if (restart && isMain) {
        try {
            await devices.restartMainMirror(device, controller)
        } catch (error) {
            Dialog.tipError(mapError(error))
        }
    }
}
</script>

<template>
    <a-modal
        :visible="true"
        width="min(460px, 94vw)"
        :title="$t('device.audio.title')"
        :closable="!saving"
        :mask-closable="!saving"
        :esc-to-close="!saving"
        @cancel="close"
    >
        <div class="flex flex-col gap-3 [overflow-wrap:anywhere]">
            <strong>{{ app?.name || device.name }}{{ app?.name || device.name ? ' · ' : '' }}{{ id }}</strong>
            <p class="text-sm">{{ $t('device.audio.current', {route}) }}</p>
            <div class="flex flex-wrap items-center justify-between gap-2">
                <span>{{ $t('device.mirrorSound') }}</span>
                <SettingItemYesNoDefault v-model="sound" :disabled="saving" />
            </div>
            <a-select
                v-if="canSelect"
                v-model="source"
                :aria-label="$t('device.audio.source')"
                :disabled="saving || !enabled"
            >
                <a-option value="">{{ $t('device.audio.auto') }}</a-option>
                <a-option v-for="item in audioSources" :key="item" :value="item">
                    {{ $t('device.audio.source.' + item) }}
                </a-option>
            </a-select>
            <DeviceAudioInfo :mirror-sound="sound" :scrcpy-args="device.setting?.scrcpyArgs || ''" :source="canSelect ? source : ''" />
            <p class="text-xs text-[var(--color-text-2)]">{{ $t('device.audio.scope') }}</p>
        </div>
        <template #footer>
            <a-button :disabled="saving" @click="save(false)">{{ $t('common.save') }}</a-button>
            <a-button v-if="isMain" type="primary" :loading="saving" @click="save(true)">
                {{ $t('device.audio.restart') }}
            </a-button>
        </template>
    </a-modal>
</template>
