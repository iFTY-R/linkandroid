<script setup lang="ts">
import {onBeforeUnmount, onMounted, ref} from 'vue'
import {changeLocale, getLocale, listLocales, t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {mapError} from '../../lib/error'
import {useSettingStore} from '../../store/modules/setting'
import SettingConnection from './components/SettingConnection.vue'
import SettingDiscovery from './components/SettingDiscovery.vue'
import SettingEncoder from './components/SettingEncoder.vue'
import SettingFileSwitch from './components/SettingFileSwitch.vue'
import SettingLoginStart from './components/SettingLoginStart.vue'
import SettingDesktop from './components/SettingDesktop.vue'
import SettingEnvHubRoot from './components/SettingEnvHubRoot.vue'
import SettingHardwareDecode from './components/SettingHardwareDecode.vue'
import {testActionSet, testActionUnset} from '../../utils/test'

const locale = ref('')
const startupLocale = ref('')
const languageBusy = ref(false)
let disposed = false

// 实际生效的数据根目录，仅当不是默认目录时在设置中提示用户实际存储位置
const dataRoot = ref({
    isDefault: true,
    path: '',
})

const loadDataRoot = async () => {
    const env = await window.$mapi.app.appEnv()
    dataRoot.value = {
        isDefault: env?.dataRootIsDefault !== false,
        path: env?.dataRoot || '',
    }
}

const doOpenDataRoot = async () => {
    const target = dataRoot.value.path
    if (target) {
        await window.$mapi.app.openPath(target)
    }
}

onMounted(async () => {
    locale.value = await getLocale()
    if (disposed) return
    locales.value = listLocales()
    startupLocale.value = (await window.$mapi.config.getEnv('startupLocale', locale.value)) || locale.value
    if (disposed) return
    loadDataRoot().then()
    testActionSet('setting.basic.locale', (value: string) => onLocaleChange(value))
    testActionSet('setting.basic.theme', (value: string) => setting.onConfigChange('darkMode', value))
    testActionSet('setting.basic.exitMode', (value: string) => setting.onConfigChange('exitMode', value))
    testActionSet('setting.basic.openDataRoot', () => doOpenDataRoot())
})

onBeforeUnmount(() => {
    disposed = true
    testActionUnset('setting.basic.locale')
    testActionUnset('setting.basic.theme')
    testActionUnset('setting.basic.exitMode')
    testActionUnset('setting.basic.openDataRoot')
})

const setting = useSettingStore()
const locales = ref(listLocales())
async function onLocaleChange(value: string) {
    if (languageBusy.value || locale.value === value) return
    languageBusy.value = true
    try {
        await changeLocale(value)
        locale.value = await getLocale()
    } catch (error) {
        Dialog.tipError(mapError(error))
    } finally {
        languageBusy.value = false
    }
}

async function restartForLanguage() {
    if (languageBusy.value) return
    languageBusy.value = true
    try {
        if (!(await Dialog.confirm(t('setting.restartConfirm'))) || disposed) return
        // restart 只登记下一次启动，需同时退出当前实例。
        await window.$mapi.app.restart()
        await window.$mapi.app.quit()
    } catch (error) {
        Dialog.tipError(mapError(error))
    } finally {
        languageBusy.value = false
    }
}
</script>

<template>
    <a-form :model="{}" layout="vertical" class="max-w-[44rem]">
        <h2 id="generalSettings" class="text-lg font-semibold mb-4">{{ t('setting.groupGeneral') }}</h2>
        <a-form-item v-if="!dataRoot.isDefault" field="dataRoot" :label="t('setting.dataRoot')">
            <a-input readonly :model-value="dataRoot.path" class="max-w-[22rem]">
                <template #append>
                    <div class="cursor-pointer pl-3" @click="doOpenDataRoot">
                        {{ t('common.openPath') }}
                    </div>
                </template>
            </a-input>
            <template #help>
                <div class="text-orange-500">{{ t('setting.dataRootCustomTip') }}</div>
            </template>
        </a-form-item>
        <a-form-item field="name" :label="t('common.language')">
            <div class="flex flex-col items-start w-full gap-2">
                <a-select
                    id="displayLanguage"
                    :disabled="languageBusy || !startupLocale"
                    :model-value="locale as string"
                    class="max-w-[22rem]"
                    @change="onLocaleChange as any"
                >
                    <a-option v-for="l in locales" :key="l.name" :value="l.name">{{ l.label }} </a-option>
                </a-select>
                <div v-if="startupLocale && locale !== startupLocale" class="flex items-center flex-wrap gap-2">
                    <span class="text-xs text-gray-500">{{ t('setting.restartLanguage') }}</span>
                    <a-button id="restartForLanguage" size="small" :disabled="languageBusy" @click="restartForLanguage">
                        {{ t('tray.restart') }}
                    </a-button>
                </div>
            </div>
        </a-form-item>
        <a-form-item field="name" :label="t('setting.themeStyle')">
            <a-radio-group
                :model-value="setting.configGet('darkMode').value"
                @change="setting.onConfigChange('darkMode', $event)"
            >
                <a-radio value="light">{{ t('theme.light') }}</a-radio>
                <a-radio value="dark">{{ t('theme.dark') }}</a-radio>
                <a-radio value="auto">{{ t('setting.followSystem') }}</a-radio>
            </a-radio-group>
        </a-form-item>
        <a-form-item field="name" :label="t('setting.onClose')">
            <a-radio-group
                :model-value="setting.configGet('exitMode').value"
                @change="setting.onConfigChange('exitMode', $event)"
            >
                <a-radio value="exit">{{ t('setting.exitDirectly') }}</a-radio>
                <a-radio value="hide">{{ t('common.hideWindow') }}</a-radio>
                <a-radio value="">{{ t('setting.askEveryTime') }}</a-radio>
            </a-radio-group>
        </a-form-item>
        <SettingLoginStart />
        <SettingDesktop />
        <h2 id="connectionSettings" class="text-lg font-semibold mt-4 mb-1">{{ t('setting.groupConnection') }}</h2>
        <p class="text-xs text-gray-500 mb-4">{{ t('setting.reconnectTip') }}</p>
        <SettingConnection />
        <SettingEncoder />
        <SettingHardwareDecode />
        <SettingDiscovery />
        <h2 id="fileSettings" class="text-lg font-semibold mt-4 mb-4">{{ t('setting.groupFiles') }}</h2>
        <SettingFileSwitch option="installDroppedApk" />
        <SettingFileSwitch option="saveScreenshotToDisk" />
        <SettingEnvHubRoot />
    </a-form>
</template>

<style scoped></style>
