import {computed, shallowRef, watch, type ComputedRef} from 'vue'
import {t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {StorageUtil} from '../../lib/storage'
import type {DeviceRecord} from '../../types/Device'

type OrderMode = 'default' | 'manual' | 'recent'
type OrderState = {
    mode: OrderMode
    pinned: string[]
    manual: string[]
    recent: string[]
}

const storageKey = 'Device.order'
const isMode = (value: unknown): value is OrderMode => value === 'default' || value === 'manual' || value === 'recent'

function readOrder(): OrderState {
    let saved: Partial<OrderState> = {}
    try {
        saved = StorageUtil.getObject(storageKey)
    } catch {
        Dialog.tipError(t('device.order.readFailed'))
    }
    const ids = (value: unknown): string[] =>
        Array.isArray(value) ? [...new Set(value.filter((id) => typeof id === 'string' && id.length))] : []
    return {
        mode: isMode(saved.mode) ? saved.mode : 'default',
        pinned: ids(saved.pinned),
        manual: ids(saved.manual),
        recent: ids(saved.recent),
    }
}

/** 传入未经筛选的设备集合。仅改变显示顺序，保留设备对象和底层枚举顺序。 */
export function useDeviceOrder(records: ComputedRef<DeviceRecord[]>) {
    const state = shallowRef(readOrder())
    const mode = computed(() => state.value.mode)
    const isPinned = (id: string) => state.value.pinned.includes(id)
    const exists = (id: string) => records.value.some((device) => device.id === id)

    // 整组偏好同步落盘，避免连续拖动、置顶时较早的异步写入覆盖后一次操作。
    function save(changes: Partial<OrderState>) {
        const next = {...state.value, ...changes}
        try {
            StorageUtil.set(storageKey, next)
            state.value = next
        } catch {
            Dialog.tipError(t('device.order.saveFailed'))
        }
    }

    const ordered = computed(() => {
        const {pinned, manual, recent} = state.value
        const priority = mode.value === 'recent' ? recent : mode.value === 'manual' ? manual : []
        const remaining = new Map(records.value.map((device) => [device.id, device]))
        const result: DeviceRecord[] = []
        // 置顶区始终在前。新接入的设备按原始顺序补在未排序区。
        for (const id of [...pinned, ...priority]) {
            const device = remaining.get(id)
            if (!device) continue
            result.push(device)
            remaining.delete(id)
        }
        return result.concat([...remaining.values()])
    })

    function changeMode(value: unknown) {
        if (!isMode(value) || value === mode.value) return
        if (value === 'manual' && !state.value.manual.length) {
            save({mode: value, manual: ordered.value.map((device) => device.id)})
        } else {
            save({mode: value})
        }
    }

    function togglePin(id: string) {
        if (!exists(id)) return
        const {pinned} = state.value
        save({pinned: isPinned(id) ? pinned.filter((item) => item !== id) : [id, ...pinned]})
    }

    /** 按落点所在位置插入。跨越置顶分区时跟随目标的置顶状态。 */
    function move(fromId: string, toId: string) {
        if (fromId === toId) return
        const manual = ordered.value.map((device) => device.id)
        const from = manual.indexOf(fromId)
        const to = manual.indexOf(toId)
        if (from < 0 || to < 0) return
        manual.splice(from, 1)
        manual.splice(to, 0, fromId)
        const pins = new Set(state.value.pinned)
        if (pins.has(toId)) pins.add(fromId)
        else pins.delete(fromId)
        save({mode: 'manual', manual, pinned: manual.filter((id) => pins.has(id))})
    }

    // 使用有序 ID 列表而非系统时间，同一毫秒内的连续操作也能保留先后顺序。
    function markUsed(id: string) {
        const {recent} = state.value
        if (!exists(id) || recent[0] === id) return
        save({recent: [id, ...recent.filter((item) => item !== id)]})
    }

    // 修改无线端口会原地更新同一对象的 ID。只清理实际移除的记录，避免初次枚举时丢失偏好。
    watch(
        () => records.value.map((device) => ({device, id: device.id})),
        (current, previous) => {
            const live = new Set(current.map(({id}) => id))
            const changes = new Map<string, string>()
            for (const {id, device} of previous) {
                if (live.has(id)) continue
                const owner = current.find((entry) => entry.device.wirelessRoutes?.some((route) => route.id === id))
                changes.set(id, owner?.id || (live.has(device.id) ? device.id : ''))
            }
            if (!changes.size) return
            const migrate = (ids: string[]) => [...new Set(ids.map((id) => changes.get(id) ?? id).filter(Boolean))]
            const {pinned, manual, recent} = state.value
            save({pinned: migrate(pinned), manual: migrate(manual), recent: migrate(recent)})
        },
    )

    return {ordered, mode, changeMode, togglePin, isPinned, move, markUsed}
}
