<script setup lang="ts">
import {onMounted, ref} from 'vue'
import {t} from '../../../lang'
import {Dialog} from '../../../lib/dialog'
import {mapError} from '../../../lib/error'

const available = window.$mapi.app.platformName() !== 'linux'
const enabled = ref<boolean | null>(null)
const busy = ref(false)

// 登录项可能由系统设置或首次备份提示修改，始终以系统回读为准。
async function syncLaunch(requested?: boolean) {
    if (busy.value || !available) return
    busy.value = true
    const {app, config} = window.$mapi
    try {
        if (requested !== undefined) await app.setAutoLaunch(requested)
        enabled.value = await app.getAutoLaunch()
        if (requested === undefined) return
        if (enabled.value !== requested) {
            Dialog.tipError(t('setting.launchRejected'))
            return
        }
        // 用户已明确选择开或关，首次启用备份时无需再次询问。
        await config.set('backupLaunchPromptHandled', true)
    } catch (error) {
        enabled.value = await app.getAutoLaunch().catch(() => null)
        Dialog.tipError(mapError(error))
    } finally {
        busy.value = false
    }
}
onMounted(() => syncLaunch())
</script>

<template>
    <a-form-item v-if="available" :label="t('setting.loginStart')">
        <a-switch
            id="loginStart"
            :aria-label="t('setting.loginStart')"
            :disabled="busy || enabled === null"
            :model-value="enabled === true"
            @change="syncLaunch($event === true)"
        />
        <a-button v-if="enabled === null && !busy" class="ml-2" size="small" @click="syncLaunch()">
            {{ t('setting.launchRetry') }}
        </a-button>
    </a-form-item>
</template>
