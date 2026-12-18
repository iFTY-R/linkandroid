import {ref} from 'vue'
import {t} from '../lang'

// 进度属于此用户的设备页。多个设备同时就绪或切换路由时，共用一次教学。
type Progress = 'window' | 'mapping' | 'skipped' | 'done'
const configKey = 'Device.mirrorTutorial'
const progress = ref<Progress>()
export const tutorialPage = ref<'window' | 'mapping'>()
export const tutorialReplay = ref(false)

/** 自动教学只在当前页仍有已授权设备时展示。晚到的配置读取不能覆盖手动重看。 */
export async function showFirstConnection(online: () => boolean) {
    if (!progress.value) {
        const saved = await window.$mapi.config.get(configKey, 'window').catch(() => undefined)
        if (!online() || progress.value || saved === undefined) return
        progress.value = saved === 'mapping' || saved === 'done' || saved === 'skipped' ? saved : 'window'
    }
    if (online() && !tutorialReplay.value && (progress.value === 'window' || progress.value === 'mapping')) {
        tutorialPage.value = progress.value
    }
}

/** 帮助入口可在设备页挂载前请求重看。中途离开重看不重置原有完成记录。 */
export function openMirrorTutorial() {
    tutorialReplay.value = true
    tutorialPage.value = 'window'
}

/** 先更新本窗口以立即释放界面，持久化失败时保留本次会话的进度。 */
export function setTutorialProgress(next: Progress) {
    const finished = next === 'done' || next === 'skipped'
    tutorialPage.value = finished ? undefined : next
    if (tutorialReplay.value && !finished) return
    tutorialReplay.value = false
    progress.value = next
    void window.$mapi.config.set(configKey, next).catch(() => {
        window.$mapi.app.toast(t('device.tour.saveFailed'), {status: 'error'})
    })
}
