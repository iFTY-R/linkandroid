import {computed, ref, watch, type Ref} from 'vue'
import {i18n} from '../../lang'
import {StorageUtil} from '../../lib/storage'
import type {FileRecord} from './DeviceFileList.vue'

const storageKey = 'device.fileDisplay'

/** 配置只影响可见行，完整列表仍供名称冲突检查和刷新使用。 */
export function useFileDisplay(records: Ref<FileRecord[]>) {
    const saved = StorageUtil.getObject(storageKey)
    const options = ref({
        restricted: saved.restricted !== false,
        unnamed: saved.unnamed === true,
        friendly: saved.friendly === true,
    })
    const matches = (file: FileRecord) =>
        (options.value.restricted || !file.restricted) && (options.value.unnamed || !file.unnamed)
    const visibleFiles = computed(() => records.value.filter(matches))
    watch(
        options,
        (value) => {
            // 过滤后清除不可见项的选择，防止恢复显示时重新加入批量操作。
            for (const file of records.value) {
                if (!matches(file)) file.checked = false
            }
            StorageUtil.set(storageKey, value)
        },
        {deep: true},
    )
    return {options, visibleFiles}
}

/** 仅在显示相对时间的列表中刷新时钟，排序和属性始终读取原时间。 */
export function useFileTime(enabled: () => boolean) {
    const now = ref(Date.now())
    const formatter = computed(() => new Intl.RelativeTimeFormat(i18n.global.locale.value, {numeric: 'auto'}))
    watch(
        enabled,
        (active, _, onCleanup) => {
            if (!active) return
            now.value = Date.now()
            const timer = window.setInterval(() => {
                now.value = Date.now()
            }, 30000)
            onCleanup(() => window.clearInterval(timer))
        },
        {immediate: true},
    )

    return (file: FileRecord) => {
        if (!enabled() || file.modified == null || !Number.isFinite(file.modified)) return file.updateTime
        const minutes = (file.modified - now.value) / 60000
        if (Math.abs(minutes) < 1) return formatter.value.format(0, 'second')
        if (Math.abs(minutes) < 60) return formatter.value.format(Math.trunc(minutes), 'minute')
        if (Math.abs(minutes) < 1440) return formatter.value.format(Math.trunc(minutes / 60), 'hour')
        return formatter.value.format(Math.trunc(minutes / 1440), 'day')
    }
}
