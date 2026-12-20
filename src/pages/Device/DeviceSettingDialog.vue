<script setup lang="ts">
import {computed, onMounted, onUnmounted, ref} from 'vue'
import {testActionSet, testActionUnset} from '../../utils/test'
import SettingItemYesNo from '../../components/common/SettingItemYesNo.vue'
import {t} from '../../lang'
import {scrcpyCapabilities} from '../../lib/scrcpyCapabilities'
import {frameRates} from '../../lib/mirrorQuality'
import {useDeviceStore} from '../../store/modules/device'
import {DeviceRecord} from '../../types/Device'
import {Dialog} from '../../lib/dialog'
import {mapError} from '../../lib/error'
import {isIPWithPort, parseIPPort} from '../../lib/linkandroid'
import DeviceAudioInfo from './DeviceAudioInfo.vue'

const deviceStore = useDeviceStore()
const isWindows = window.$mapi.app.isPlatform('win')
const windowModes = ['normal', 'left', 'right', 'fullscreen']
const visible = ref(false)
const panelSupported = ref(false)
const sourceSupported = ref(false)
const formData = ref({
    trayShow: 'no',
    autoMirror: '',
    dimWhenMirror: '',
    alwaysTop: '',
    mirrorSound: '',
    previewImage: '',
    videoBitRate: '',
    maxFps: '',
    scrcpyArgs: '',
    panelShow: '',
    powerSaveBlock: '',
    windowBorderless: '',
    mirrorWindowMode: '',
    host: '',
    port: '',
})

const bitratePresets = ['2M', '4M', '6M', '8M', '10M', '12M', '16M', '20M', '40M', '50M']

const videoBitRateOptions = computed(() => {
    const current = formData.value.videoBitRate
    const presets = bitratePresets.map((v) => ({label: v, value: v}))
    if (current && !bitratePresets.includes(current)) {
        presets.unshift({label: `${current} (${t('common.custom')})`, value: current})
    }
    return [{label: t('device.emptyConfigPlaceholder'), value: ''}, ...presets]
})

const maxFpsOptions = computed(() => {
    const current = formData.value.maxFps
    const presets = frameRates.map((value) => ({
        label: value === 'unlimited' ? t('mirrorQuality.unlimited') : value,
        value,
    }))
    if (current && !frameRates.includes(current)) {
        presets.unshift({label: `${current} (${t('common.custom')})`, value: current})
    }
    return [{label: t('device.emptyConfigPlaceholder'), value: ''}, ...presets]
})
const device = ref<DeviceRecord | null>(null)
const editableAddress = computed(() => !!device.value && isIPWithPort(device.value.id))
const infoColumns = [
    {
        title: t('device.fieldName'),
        dataIndex: 'name',
        width: 200,
    },
    {
        title: t('device.fieldValue'),
        dataIndex: 'value',
    },
]

const deviceDataInfo = computed(() => {
    return Object.entries(device.value?.raw || {}).map(([name, value]) => {
        return {name, value}
    })
})
const show = (record: DeviceRecord) => {
    device.value = record
    formData.value.autoMirror = record.setting?.autoMirror || ''
    formData.value.trayShow = record.setting?.trayShow === 'yes' ? 'yes' : 'no'
    formData.value.dimWhenMirror = record.setting?.dimWhenMirror || ''
    formData.value.alwaysTop = record.setting?.alwaysTop || ''
    formData.value.mirrorSound = record.setting?.mirrorSound || ''
    formData.value.previewImage = record.setting?.previewImage || ''
    formData.value.videoBitRate = record.setting?.videoBitRate || ''
    formData.value.maxFps = record.setting?.maxFps || ''
    formData.value.scrcpyArgs = record.setting?.scrcpyArgs || ''
    formData.value.panelShow = record.setting?.panelShow || ''
    formData.value.powerSaveBlock = record.setting?.powerSaveBlock || ''
    formData.value.windowBorderless = record.setting?.windowBorderless || ''
    // 保留继承标记，后续修改默认布局时旧设备也能跟随。
    formData.value.mirrorWindowMode = record.setting?.mirrorWindowMode || ''
    const address = editableAddress.value ? parseIPPort(record.id) : undefined
    formData.value.port = address ? String(address.port) : ''
    formData.value.host = address?.ip || ''
    visible.value = true
    scrcpyCapabilities().then((client) => {
        panelSupported.value = !!client?.panel
        sourceSupported.value = !!client?.audioSource
    })
}

const submitting = ref(false)
const doSubmit = async () => {
    if (!device.value || submitting.value) return
    // 固定本次提交的卡片和设置，异步切换地址期间不再读取表单。
    const target = device.value
    const {host, port, ...settings} = formData.value
    if (editableAddress.value && !/^\d+$/.test(port.trim())) {
        Dialog.tipError(t('device.addressInvalid'))
        return
    }
    submitting.value = true
    const loadingTip = Dialog.loadingOn(t('device.connecting'))
    try {
        if (editableAddress.value) {
            await deviceStore.updateNetworkPort(target, host.trim(), Number(port), settings)
        } else {
            await deviceStore.updateSetting(target.id, settings)
        }
        if (device.value === target) visible.value = false
    } catch (error) {
        Dialog.tipError(mapError(error))
    } finally {
        submitting.value = false
        loadingTip.close()
    }
}
const fillForm = (data: Partial<typeof formData.value>) => {
    formData.value = {...formData.value, ...data}
}

onMounted(() => {
    testActionSet('device.setting.show', (data: any) => {
        const deviceId = data?.deviceId
        const record = deviceId ? deviceStore.records.find((r) => r.id === deviceId) : deviceStore.records[0]
        if (record) show(record)
    })
    testActionSet('device.setting.fill', (data: any) => fillForm(data))
    testActionSet('device.setting.submit', () => doSubmit())
})

onUnmounted(() => {
    testActionUnset('device.setting.show')
    testActionUnset('device.setting.fill')
    testActionUnset('device.setting.submit')
})

defineExpose({
    show,
    fillForm,
    doSubmit,
})
</script>

<template>
    <a-modal v-model:visible="visible" width="min(640px, 95vw)" title-align="start">
        <template #title>
            <i-lucide-smartphone />
            {{ $t('device.settingsFor') }} {{ device?.id }}
        </template>
        <template #footer>
            <a-button type="primary" :loading="submitting" @click="doSubmit">
                {{ $t('common.save') }}
            </a-button>
        </template>
        <div v-if="visible" class="-mx-5 -my-6">
            <div class="p-5">
                <div>
                    <div class="font-bold text-xl mb-3">
                        {{ $t('device.title') }}
                    </div>
                    <div v-if="editableAddress" class="flex mb-3">
                        <div class="flex-grow">
                            <div>{{ $t('device.ipAddress') }}</div>
                            <div class="text-gray-400 text-xs">{{ $t('device.wirelessIpChangeHint') }}</div>
                        </div>
                        <div>
                            <a-input v-model="formData.host" style="width: 16rem" />
                        </div>
                    </div>
                    <div v-if="editableAddress" class="flex mb-3">
                        <div class="flex-grow">
                            <div>{{ $t('device.port') }}</div>
                            <div class="text-gray-400 text-xs">{{ $t('device.wirelessPortChangeHint') }}</div>
                        </div>
                        <div>
                            <a-input v-model="formData.port" style="width: 16rem" />
                        </div>
                    </div>
                    <div class="flex mb-3">
                        <div class="flex-grow">{{ $t('device.autoMirror') }}</div>
                        <div class="">
                            <SettingItemYesNoDefault v-model="formData.autoMirror" />
                        </div>
                    </div>
                    <div class="flex mb-3">
                        <div class="flex-grow">
                            <div>{{ $t('device.trayShow') }}</div>
                            <div class="text-gray-400 text-xs">{{ $t('device.trayShowHint') }}</div>
                        </div>
                        <div class="">
                            <SettingItemYesNo v-model="formData.trayShow" />
                        </div>
                    </div>
                    <div class="flex mb-3">
                        <div class="flex-grow">{{ $t('device.dimWhenMirror') }}</div>
                        <div class="">
                            <SettingItemYesNoDefault v-model="formData.dimWhenMirror" />
                        </div>
                    </div>
                    <div class="flex mb-3">
                        <div class="flex-grow">{{ $t('device.alwaysTop') }}</div>
                        <div class="">
                            <SettingItemYesNoDefault v-model="formData.alwaysTop" />
                        </div>
                    </div>
                    <div class="flex mb-3">
                        <div class="flex-grow">{{ $t('device.mirrorSound') }}</div>
                        <div class="">
                            <SettingItemYesNoDefault v-model="formData.mirrorSound" />
                        </div>
                    </div>
                    <DeviceAudioInfo
                        :mirror-sound="formData.mirrorSound"
                        :scrcpy-args="formData.scrcpyArgs"
                        :source="sourceSupported ? device?.setting?.mirrorAudioSource : ''"
                    />
                    <div class="flex mb-3">
                        <div class="flex-grow">{{ $t('device.previewImage') }}</div>
                        <div class="">
                            <SettingItemYesNoDefault v-model="formData.previewImage" />
                        </div>
                    </div>
                    <div v-if="isWindows || panelSupported" class="flex mb-3">
                        <div class="flex-grow">{{ $t('device.panelShow') }}</div>
                        <div class="">
                            <SettingItemYesNoDefault v-model="formData.panelShow" />
                        </div>
                    </div>
                    <div class="flex mb-3">
                        <div class="flex-grow">{{ $t('device.powerSaveBlock') }}</div>
                        <div class="">
                            <SettingItemYesNoDefault v-model="formData.powerSaveBlock" />
                        </div>
                    </div>
                    <div class="flex mb-3">
                        <div class="flex-grow">{{ $t('device.windowBorderless') }}</div>
                        <div class="">
                            <SettingItemYesNoDefault v-model="formData.windowBorderless" />
                        </div>
                    </div>
                    <div v-if="isWindows" class="mb-3 flex flex-wrap items-start gap-2">
                        <div class="flex-1 basis-48">
                            <div>{{ $t('device.windowMode.title') }}</div>
                            <div class="text-gray-400 text-xs">{{ $t('device.windowMode.hint') }}</div>
                        </div>
                        <a-select
                            v-model="formData.mirrorWindowMode"
                            :aria-label="$t('device.windowMode.title')"
                            style="width: 12rem"
                            size="small"
                        >
                            <a-option value="">{{ $t('device.windowMode.inherit') }}</a-option>
                            <a-option v-for="mode in windowModes" :key="mode" :value="mode">
                                {{ $t('device.windowMode.' + mode) }}
                            </a-option>
                        </a-select>
                    </div>
                    <div class="flex mb-3">
                        <div class="flex-grow">
                            <div>{{ $t('device.videoBitRate') }}</div>
                            <div class="text-gray-400 text-xs">{{ $t('device.videoBitRateHint') }}</div>
                        </div>
                        <div class="">
                            <a-select
                                v-model="formData.videoBitRate"
                                style="width: 16rem"
                                size="small"
                                allow-search
                                allow-create
                                :options="videoBitRateOptions"
                                :placeholder="$t('device.emptyConfigPlaceholder')"
                            />
                        </div>
                    </div>
                    <div class="flex mb-3">
                        <div class="flex-grow">
                            <div>{{ $t('device.maxFps') }}</div>
                            <div class="text-gray-400 text-xs">{{ $t('mirrorQuality.fpsTip') }}</div>
                        </div>
                        <div class="">
                            <a-select
                                v-model="formData.maxFps"
                                style="width: 16rem"
                                size="small"
                                allow-search
                                allow-create
                                :options="maxFpsOptions"
                                :placeholder="$t('device.emptyConfigPlaceholder')"
                            />
                        </div>
                    </div>
                    <div class="flex mb-3">
                        <div class="flex-grow">
                            <div>{{ $t('device.customArgs') }}</div>
                            <div class="text-gray-400 text-xs">{{ $t('device.customArgsHint') }}</div>
                        </div>
                        <div class="">
                            <a-input
                                v-model="formData.scrcpyArgs"
                                size="small"
                                :placeholder="'--lock-video-orientation=0 --crop 720:1280:0:0'"
                            />
                        </div>
                    </div>
                    <div class="font-bold text-xl mb-3">
                        {{ $t('device.other') }}
                    </div>
                    <div class="w-full">
                        <a-table
                            :columns="infoColumns"
                            size="small"
                            width="100%"
                            :data="deviceDataInfo"
                            :pagination="false"
                        />
                    </div>
                </div>
            </div>
        </div>
    </a-modal>
</template>
