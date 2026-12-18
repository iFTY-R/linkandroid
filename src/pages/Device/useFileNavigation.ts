import {computed, ref, toRaw, watch, type Ref} from 'vue'
import {useDeviceStore} from '../../store/modules/device'
import type {DeviceRecord} from '../../types/Device'

// 仅合并分隔符，保留目录名中的空格、大小写以及符号链接后的相对路径。
const directory = (path: string) => path.replace(/\/+/g, '/').replace(/\/$/, '') || '/'

function favoritePaths(value: unknown): string[] {
    if (!Array.isArray(value)) return []
    const paths = value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    return [...new Set(paths.map(directory))]
}

/** 历史仅在本次打开的设备窗口内有效，收藏由设备仓库持久化。 */
export function useFileNavigation(device: Ref<DeviceRecord>) {
    const store = useDeviceStore()
    const history = ref<string[]>([])
    const cursor = ref(-1)
    const backPath = computed(() => history.value[cursor.value - 1] || '')
    const forwardPath = computed(() => history.value[cursor.value + 1] || '')

    function reset() {
        history.value = []
        cursor.value = -1
    }

    watch(() => device.value.id, reset, {flush: 'sync'})

    /** 仅在当前请求成功读取目录后调用。刷新保留前进分支，打开新目录才截断它。 */
    function commit(path: string, mode: 'back' | 'forward' | 'push' = 'push') {
        const target = directory(path)
        if (history.value[cursor.value] === target) return
        if (mode === 'back' && backPath.value === target) {
            cursor.value--
        } else if (mode === 'forward' && forwardPath.value === target) {
            cursor.value++
        } else if (mode === 'push') {
            history.value.splice(cursor.value + 1, history.value.length, target)
            cursor.value++
        }
    }

    const favorites = computed(() => favoritePaths(device.value.setting?.fileFavorites))
    const isFavorite = (path: string) => favorites.value.includes(directory(path))
    const pending = ref(new Set<DeviceRecord>())
    const savingFavorite = computed(() => pending.value.has(device.value))

    /** 捕获发起操作的设备，切换窗口后仍只更新原记录。旧设备缺少收藏时跳过全局配置回退。 */
    async function setFavorite(path: string, add: boolean) {
        const record = device.value
        if (!record.id || savingFavorite.value) return
        const target = directory(path)
        pending.value.add(record)
        try {
            const previous = record.setting?.fileFavorites
            const paths = previous ? favoritePaths(await store.settingGet(record, 'fileFavorites', '')) : []
            // 明确传入添加或移除，避免重复操作在读取最新配置后反向修改收藏。
            if (paths.includes(target) === add) return
            const next = add ? [...paths, target] : paths.filter((item) => item !== target)
            try {
                await store.updateSetting(record.id, {fileFavorites: next})
            } catch (error) {
                // updateSetting 先修改内存再写盘。仅恢复本次修改，保留其他设置的并发变更。
                if (toRaw(record.setting?.fileFavorites) === next) {
                    await store.updateSetting(record.id, {fileFavorites: previous}).catch(() => {})
                }
                throw error
            }
        } finally {
            pending.value.delete(record)
        }
    }

    return {reset, commit, backPath, forwardPath, favorites, isFavorite, setFavorite, savingFavorite}
}
