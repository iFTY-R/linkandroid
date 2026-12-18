import {computed, ref, watch} from 'vue'
import {Dialog} from '../../../lib/dialog'
import {mapError} from '../../../lib/error'
import {isIPWithPort} from '../../../lib/linkandroid'
import {useDeviceStore} from '../../../store/modules/device'
import {useSettingStore} from '../../../store/modules/setting'
import type {DeviceRecord, ShellController} from '../../../types/Device'

const preference = 'Device.discoverKnown'
const configured = useSettingStore().configGet(preference, false)
export const enabled = computed(() => configured.value === true)
export const saving = ref(false)
export const failed = ref(false)
export const searching = ref(false)
export const hasTargets = ref(false)
export const found = ref<{address: string; name: string}[]>([])

/** 设置页与无线列表等待同一份已落盘的配置广播，写入失败保留原状态。 */
export async function saveDiscovery(value: boolean) {
    if (saving.value) return
    saving.value = true
    try {
        await window.$mapi.config.set(preference, value)
    } catch (error) {
        Dialog.tipError(mapError(error))
    } finally {
        saving.value = false
    }
}

/** 只展示保存过的地址或设备标识。端口变化时，仅 IP 相同不足以确认是原设备。 */
export function knownServices(output: string, records: Pick<DeviceRecord, 'id' | 'name'>[]) {
    const known = new Map(records.map(({id, name}) => [id.replace(/\.$/, ''), name || id]))
    const matches = new Map<string, string>()
    for (const line of output.split(/\r?\n/)) {
        const [instance, type, address] = line.trim().split(/\s+/)
        if (!/^_adb(?:-tls-connect)?\._tcp\.?$/.test(type) || !isIPWithPort(address)) continue
        // 无线调试实例通常为 adb-序列号-随机后缀。完整服务名也可能直接作为 ADB 记录 ID。
        const serial = /^adb-(.+)-[a-zA-Z0-9]+$/.exec(instance)?.[1]
        const name =
            known.get(instance + '.' + type.replace(/\.$/, '')) || (serial && known.get(serial)) || known.get(address)
        if (name) matches.set(address, name)
    }
    return Array.from(matches, ([address, name]) => ({address, name}))
}

// 页面刷新和候选列表只借用主窗订阅，避免各自启动轮询。
let refreshActive: (() => Promise<void>) | undefined

export async function refreshKnownDevices() {
    if (enabled.value) await refreshActive?.()
}

/** 由主窗持有。每轮查询结束后再计时，关闭开关或卸载时清空结果并丢弃迟到响应。 */
export function useKnownDeviceDiscovery() {
    const devices = useDeviceStore()
    // 删除或重命名设备时立即清掉旧候选，避免在下一轮前选到已移除的手机。
    const targets = computed(() => (enabled.value ? devices.records.map(({id, name}) => ({id, name})) : []))
    watch(
        targets,
        (records, _, onCleanup) => {
            if (!records.length) return
            hasTargets.value = true
            let disposed = false
            let next: ReturnType<typeof setTimeout>
            let inFlight: Promise<void> | undefined
            let cancel: (() => void) | undefined

            function refresh() {
                if (inFlight) return inFlight
                clearTimeout(next)
                inFlight = update().finally(() => {
                    inFlight = undefined
                    if (!disposed) next = setTimeout(refresh, 10000)
                })
                return inFlight
            }

            async function update() {
                searching.value = true
                let running: ShellController | undefined
                let ended = false
                let deadline: ReturnType<typeof setTimeout> | undefined
                // 启动命令也受超时限制。关闭开关或变更目标时让手动刷新立即结束等待。
                const interrupted = new Promise<never>((_, reject) => {
                    cancel = () => reject(new Error('DiscoveryCancelled'))
                    deadline = setTimeout(() => reject(new Error('DiscoveryTimeout')), 4000)
                })
                const query = async () => {
                    const command = await window.$mapi.adb.spawnShell(['mdns', 'services'], {successExitCodes: [0]})
                    if (disposed || ended) {
                        command.stop()
                        return ''
                    }
                    running = command
                    return command.result()
                }
                try {
                    const output = await Promise.race([query(), interrupted])
                    if (disposed) return
                    found.value = knownServices(output, records)
                    failed.value = false
                } catch {
                    running?.stop()
                    if (disposed) return
                    found.value = []
                    failed.value = true
                } finally {
                    ended = true
                    clearTimeout(deadline)
                    cancel = undefined
                    if (!disposed) searching.value = false
                }
            }
            refreshActive = refresh
            onCleanup(() => {
                disposed = true
                hasTargets.value = false
                refreshActive = undefined
                clearTimeout(next)
                cancel?.()
                found.value = []
                searching.value = false
                failed.value = false
            })
            void refresh()
        },
        {immediate: true},
    )
}
