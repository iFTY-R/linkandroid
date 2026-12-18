<script setup lang="ts">
import {computed, ref, watch} from 'vue'
import {formatBytes} from '../../lib/updater'
import {EnumDeviceStatus, type DeviceRecord} from '../../types/Device'
import {deviceInfoCommand, parseDeviceInfo} from './deviceInfo'

const props = defineProps<{device: DeviceRecord; compact?: boolean}>()
const visible = ref(false)
const loading = ref(false)
const snapshot = ref<ReturnType<typeof parseDeviceInfo>>()
const connected = computed(() => props.device.status === EnumDeviceStatus.CONNECTED)
const model = computed(() => {
    const raw = props.device.raw?.model
    return snapshot.value?.model || (raw && !/^transport_id:/.test(raw) ? raw : '—')
})

// 紧凑视图仅在展开时挂载详情。切换设备、断线及关闭弹层后，旧连接的结果全部失效。
let request = 0
let timer: ReturnType<typeof setTimeout> | undefined
async function refresh() {
    if (props.compact || !connected.value || props.device.raw?.seedConnected || loading.value) return
    const current = ++request
    loading.value = true
    timer = setTimeout(() => {
        request++
        loading.value = false
        snapshot.value = undefined
    }, 8000)
    try {
        const output = await window.$mapi.adb.shell(props.device.id, deviceInfoCommand)
        if (request !== current) return
        const info = parseDeviceInfo(output)
        snapshot.value = info.android || info.storage || info.battery != null || info.model ? info : undefined
    } catch {
        if (request === current) snapshot.value = undefined
    } finally {
        if (request === current) {
            clearTimeout(timer)
            loading.value = false
        }
    }
}

watch(
    [() => props.device.id, () => props.device.runtime?.connection, connected, () => props.compact],
    (_, __, onCleanup) => {
        snapshot.value = undefined
        loading.value = false
        visible.value = false
        onCleanup(() => {
            request++
            clearTimeout(timer)
        })
        void refresh()
    },
    {immediate: true},
)
</script>

<template>
    <div v-if="compact" class="inline-flex shrink-0" @click.stop @keydown.esc="visible = false">
        <a-popover v-model:popup-visible="visible" trigger="click">
            <a-button
                type="text"
                class="!h-7 !w-7 !p-0"
                :title="$t('device.info.title')"
                :aria-label="$t('device.info.title') + ' · ' + (device.name || device.id)"
                :aria-expanded="visible"
            >
                <template #icon><i-lucide-info class="text-[var(--color-text-2)]" /></template>
            </a-button>
            <template #content>
                <DeviceInfo v-if="visible" class="w-72" :device="device" @keydown.esc.stop="visible = false" />
            </template>
        </a-popover>
    </div>
    <section v-else class="min-w-0 text-sm" :aria-label="$t('device.info.title')" @click.stop>
        <div class="mb-1 flex items-center justify-between gap-2">
            <h3 class="text-sm font-semibold">{{ $t('device.info.title') }}</h3>
            <a-button
                v-if="connected && !device.raw?.seedConnected"
                size="small"
                type="text"
                class="!h-7 !w-7 !p-0"
                :loading="loading"
                :title="$t('common.refresh')"
                :aria-label="$t('common.refresh')"
                @click="refresh"
            >
                <template #icon><icon-refresh /></template>
            </a-button>
        </div>
        <dl class="device-info-data select-text text-xs leading-5">
            <dt>{{ $t('device.info.model') }}</dt>
            <dd>{{ model }}</dd>
            <template v-if="snapshot">
                <dt>Android</dt>
                <dd>{{ snapshot.android || '—' }}</dd>
                <dt>{{ $t('device.info.battery') }}</dt>
                <dd>
                    <span v-if="snapshot.charging">{{ $t('device.info.charging') }} </span>
                    {{ snapshot.battery == null ? '—' : snapshot.battery + '%' }}
                </dd>
                <dt>{{ $t('device.info.storage') }}</dt>
                <dd v-if="snapshot.storage">
                    {{ formatBytes(snapshot.storage.used) }} / {{ formatBytes(snapshot.storage.total) }}
                </dd>
                <dd v-else>—</dd>
            </template>
        </dl>
        <div v-if="!snapshot" role="status" class="mt-1 text-xs leading-5 text-[var(--color-text-2)]">
            {{ $t(!connected ? 'device.notConnected' : loading ? 'common.loading' : 'device.info.unavailable') }}
        </div>
    </section>
</template>

<style scoped>
.device-info-data {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
    gap: 6px 10px;
    color: var(--color-text-2);
    overflow-wrap: anywhere;
}
.device-info-data dd {
    text-align: right;
    color: var(--color-text-1);
    font-variant-numeric: tabular-nums;
}
</style>
