<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue'
import {t} from '../../../lang'
import {Dialog} from '../../../lib/dialog'
import {mapError} from '../../../lib/error'
import {useSettingStore} from '../../../store/modules/setting'

// 空配置跟随应用默认目录，兼容旧配置中直接保存的绝对路径。
const configured = useSettingStore().configGet('hubRoot', '')
const defaultRoot = ref('')
const root = computed(() => configured.value || defaultRoot.value)
const busy = ref(false)
let disposed = false
onBeforeUnmount(() => {
    disposed = true
})

async function loadDefault() {
    busy.value = true
    try {
        defaultRoot.value = await window.$mapi.file.hubRootDefault()
    } catch (error) {
        if (!disposed) Dialog.tipError(mapError(error))
    } finally {
        busy.value = false
    }
}
onMounted(loadDefault)

// 选择目录与确认期间，另一个窗口可能已更改配置。旧操作不能覆盖新选择。
async function changeRoot(reset: boolean) {
    if (busy.value) return
    const previous = root.value
    const current = () => !disposed && previous === root.value
    busy.value = true
    try {
        const {file, config} = window.$mapi
        const dir = reset ? defaultRoot.value : await file.openDirectory({defaultPath: previous})
        if (!dir || dir === previous || !current()) return
        if (!(await Dialog.confirm(t('setting.pathChangeConfirm', {path: dir}))) || !current()) return
        if (reset) await file.mkdir(dir)
        if (!(await file.isDirectory(dir))) throw new Error(t('setting.storagePathInvalid'))
        // 主进程持久化后通过 ConfigChange 同步各窗口，失败时保留原值。
        if (current()) await config.set('hubRoot', dir === defaultRoot.value ? '' : dir)
    } catch (error) {
        if (current()) Dialog.tipError(mapError(error))
    } finally {
        busy.value = false
    }
}

async function openRoot() {
    if (busy.value || !root.value) return
    const dir = root.value
    busy.value = true
    try {
        const {app, file} = window.$mapi
        if (dir === defaultRoot.value) await file.mkdir(dir)
        if (!(await file.isDirectory(dir))) throw new Error(t('setting.storagePathInvalid'))
        if (disposed || dir !== root.value) return
        const error: unknown = await app.openPath(dir)
        if (error) throw new Error(String(error))
    } catch (error) {
        if (!disposed) Dialog.tipError(mapError(error))
    } finally {
        busy.value = false
    }
}
</script>

<template>
    <a-form-item field="hubRoot" :label="t('setting.storagePath')">
        <div class="flex w-full min-w-0 flex-col gap-2">
            <a-input readonly :model-value="root" :title="root" :aria-label="t('setting.storagePath')" />
            <div class="flex flex-wrap gap-2">
                <a-button size="small" :disabled="busy" @click="changeRoot(false)">
                    {{ t('common.selectPath') }}
                </a-button>
                <a-button size="small" :disabled="busy || !root" @click="openRoot">
                    {{ t('common.openPath') }}
                </a-button>
                <a-button v-if="!defaultRoot && !busy" size="small" :disabled="busy" @click="loadDefault">
                    {{ t('setting.retryStoragePath') }}
                </a-button>
                <a-button
                    v-else-if="defaultRoot && root !== defaultRoot"
                    size="small"
                    :disabled="busy"
                    @click="changeRoot(true)"
                >
                    {{ t('common.restoreDefault') }}
                </a-button>
            </div>
            <div class="text-xs text-gray-500">{{ t('setting.storagePathTip') }}</div>
        </div>
    </a-form-item>
</template>
