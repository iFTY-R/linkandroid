<script setup lang="ts">
import {onMounted, ref} from 'vue'
import {t} from '../../../lang'
import {Dialog} from '../../../lib/dialog'
import {mapError} from '../../../lib/error'
import {hardwareDecodeKey, scrcpyCapabilities} from '../../../lib/scrcpyCapabilities'
import {useSettingStore} from '../../../store/modules/setting'

const enabled = useSettingStore().configGet(hardwareDecodeKey, false)
const supported = ref<boolean | null>(null)
const checking = ref(true)
const saving = ref(false)

async function checkClient() {
    checking.value = true
    supported.value = (await scrcpyCapabilities())?.hardwareDecode ?? null
    checking.value = false
}
onMounted(checkClient)

// 配置写入成功后由 ConfigChange 更新开关，已在运行的投屏继续使用启动时的解码器。
async function save(value: boolean) {
    if (saving.value || !supported.value) return
    saving.value = true
    try {
        await window.$mapi.config.set(hardwareDecodeKey, value)
    } catch (error) {
        Dialog.tipError(mapError(error))
    } finally {
        saving.value = false
    }
}
</script>

<template>
    <a-form-item :label="t('setting.hardwareDecode')">
        <div class="flex flex-col items-start gap-2">
            <a-switch
                id="hardwareDecode"
                :aria-label="t('setting.hardwareDecode')"
                :model-value="enabled === true"
                :loading="checking || saving"
                :disabled="!supported || saving"
                @change="save($event === true)"
            />
            <div v-if="!checking" class="text-xs text-gray-500">
                <template v-if="supported">{{ t('setting.hardwareDecodeTip') }}</template>
                <template v-else-if="supported === false">{{ t('setting.hardwareDecodeUnsupported') }}</template>
                <a-button v-else size="small" @click="checkClient">
                    {{ t('setting.hardwareDecodeRetry') }}
                </a-button>
            </div>
        </div>
    </a-form-item>
</template>
