<script setup lang="ts">
import {ref, onUnmounted} from 'vue'

import {useDeviceStore} from '../../store/modules/device'
import {isIPWithPort, parseIPPort} from '../../lib/linkandroid'
import {EnumDeviceStatus, type DeviceRecord} from '../../types/Device'

const store = useDeviceStore()
const emit = defineEmits<{select: [ip: string, port: string]}>()
const peers = ref<{id: string; ip: string; name: string; online: boolean}[]>([])
const saving = ref(false)
const saveFailed = ref(false)

function saved(ip: string) {
    return store.records.filter((record) => record.id.startsWith(ip + ':') && isIPWithPort(record.id))
}

// 多条历史记录时由用户选择端口，避免把过期地址当成当前地址。
function select(ip: string) {
    const records = saved(ip)
    const preferred = records.find((record) => record.status === EnumDeviceStatus.CONNECTED)
        ?? records.find((record) => record.tailscaleNodeId)
        ?? (records.length === 1 ? records[0] : undefined)
    emit('select', ip, preferred ? String(parseIPPort(preferred.id).port) : '')
}

async function toggle(record: DeviceRecord, nodeId: string) {
    saving.value = true
    saveFailed.value = false
    const previous = record.tailscaleNodeId
    try {
        await store.edit(record, {tailscaleNodeId: previous ? undefined : nodeId})
    } catch {
        record.tailscaleNodeId = previous
        saveFailed.value = true
    } finally {
        saving.value = false
    }
}
const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
let disposed = false
onUnmounted(() => { disposed = true })

async function refresh() {
    state.value = 'loading'
    peers.value = []
    try {
        const list = await window.$mapi.adb.tailscaleDevices()
        if (disposed) return
        peers.value = list
        state.value = 'ready'
    } catch {
        if (!disposed) state.value = 'error'
    }
}
</script>

<template>
    <div class="mb-3">
        <a-button size="small" :loading="state === 'loading'" @click="refresh">
            <template #icon><i-lucide-refresh-cw /></template>
            {{ $t('device.tailLoad') }}
        </a-button>
        <div class="mt-1 text-xs" role="status">
            <span v-if="state === 'error'">{{ $t('device.tailError') }}</span>
            <span v-else-if="state === 'ready'">{{ $t(peers.length ? 'device.tailHint' : 'device.tailEmpty') }}</span>
        </div>
        <div v-if="peers.length" class="mt-2 max-h-36 overflow-auto">
            <div v-for="peer in peers" :key="peer.ip">
            <button type="button" :disabled="!peer.online"
                class="flex items-center gap-2 w-full text-left text-sm py-1 px-2 rounded enabled:hover:bg-blue-50 disabled:opacity-60"
                @click="select(peer.ip)">
                <span class="flex-1 truncate">{{ peer.name }}</span>
                <span>{{ peer.ip }}</span>
                <span :class="{'text-green-600': peer.online}">{{ $t(peer.online ? 'device.tailOnline' : 'device.tailOffline') }}</span>
            </button>
            <div v-for="record in saved(peer.ip)" :key="record.id" class="flex items-center gap-3 px-2 py-1 text-xs">
                <button type="button" :disabled="!peer.online" class="text-blue-600 disabled:opacity-60"
                    @click="emit('select', peer.ip, String(parseIPPort(record.id).port))">{{ record.id }}</button>
                <label class="flex items-center gap-1">
                    <input type="checkbox" :checked="!!record.tailscaleNodeId"
                        :disabled="saving || (!record.tailscaleNodeId && (!peer.id || !peer.online || record.status !== EnumDeviceStatus.CONNECTED))"
                        @change="toggle(record, peer.id)" />
                    {{ $t('device.tailReconnect') }}
                </label>
            </div>
            </div>
            <div v-if="saveFailed" role="alert">{{ $t('device.tailSaveError') }}</div>
        </div>
    </div>
</template>
