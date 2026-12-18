<script setup lang="ts">
import {ref} from 'vue'
import {t} from '../../../lang'
import {Dialog} from '../../../lib/dialog'
import {mapError} from '../../../lib/error'
import {useSettingStore} from '../../../store/modules/setting'

const props = defineProps<{option: 'installDroppedApk' | 'saveScreenshotToDisk'}>()
const saved = useSettingStore().configGet(props.option, false)
const saving = ref(false)

// 由现有 ConfigChange 广播同步保存后的值，失败时保留原选项。
async function save(value: boolean) {
    if (saving.value) return
    saving.value = true
    try {
        await window.$mapi.config.set(props.option, value)
    } catch (error) {
        Dialog.tipError(mapError(error))
    } finally {
        saving.value = false
    }
}
</script>

<template>
    <a-form-item :label="t('setting.' + option)">
        <div class="flex flex-col items-start gap-2">
            <a-switch
                :id="option"
                :aria-label="t('setting.' + option)"
                :model-value="saved === true"
                :disabled="saving"
                @change="save($event === true)"
            />
            <div class="text-xs text-gray-500">{{ t('setting.' + option + 'Tip') }}</div>
        </div>
    </a-form-item>
</template>
