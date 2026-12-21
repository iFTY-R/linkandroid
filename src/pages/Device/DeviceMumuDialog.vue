<script setup lang="ts">
import {computed, onUnmounted, ref} from 'vue'
import type {MuMuInstance} from '../../../electron/mapi/adb/mumu'
import {handleModalKeydown, useModalFocus} from '../../lib/modalFocus'
import {useDeviceStore} from '../../store/modules/device'

const emit = defineEmits<{connected: [id: string]}>()
const store = useDeviceStore()
const adb = window.$mapi.adb
const visible = ref(false)
const panel = ref<HTMLElement>()
const restoreFocus = useModalFocus(visible, () => panel.value?.focus())
const instances = ref<MuMuInstance[]>([])
const message = ref('')
const active = ref<number>()
const stage = ref<'idle' | 'loading' | 'starting' | 'connecting'>('idle')
const busy = computed(() => stage.value !== 'idle')
let generation = 0
let deadline: ReturnType<typeof setTimeout> | undefined
let timer: ReturnType<typeof setTimeout> | undefined

// 每次关闭、超时和重新打开都使旧请求失效，已交给 MuMu 的启动命令由模拟器继续执行。
function finish() {
    generation++
    clearTimeout(deadline)
    clearTimeout(timer)
    stage.value = 'idle'
    active.value = undefined
}

function toggleDialog(open: boolean) {
    finish()
    visible.value = open
    instances.value = []
    message.value = ''
    if (open) void refresh()
}

onUnmounted(finish)

type AdbRow = {id: string; type: string}
async function discover(rows: AdbRow[]) {
    return adb.mumuInstances(rows.filter((row) => row.type === 'device').map((row) => row.id))
}

async function refresh() {
    if (busy.value) return
    const request = generation
    stage.value = 'loading'
    message.value = ''
    instances.value = []
    deadline = setTimeout(() => {
        message.value = 'mumu.readFailed'
        finish()
    }, 15000)
    try {
        const list = await discover(await adb.devices())
        if (request !== generation) return
        instances.value = list ?? []
        if (!list?.length) message.value = list ? 'mumu.empty' : 'mumu.missing'
    } catch {
        if (request === generation) message.value = 'mumu.readFailed'
    } finally {
        if (request === generation) finish()
    }
}

// 用户删除在线记录后，允许通过明确点击恢复该线路。
function connected(item: MuMuInstance) {
    return item.onlineId && store.records.some((record) =>
        record.status === 'connected' && (record.id === item.onlineId || record.wirelessRoutes?.some((r) => r.id === item.onlineId)),
    )
}

const pause = () => new Promise<void>((resolve) => {
    timer = setTimeout(resolve, 1000)
})

async function connect(selected: MuMuInstance) {
    if (busy.value || !visible.value) return
    const request = generation
    const cancelled = () => request !== generation
    active.value = selected.index
    message.value = ''
    stage.value = selected.state === 'running' ? 'connecting' : 'starting'
    deadline = setTimeout(() => {
        message.value = stage.value === 'starting' ? 'mumu.startTimeout' : 'mumu.adbFailed'
        finish()
    }, 90000)
    try {
        if (selected.state === 'stopped') await adb.launchMumu(selected.index, selected.created, cancelled)
        // 启动后端口可能重分配。每次尝试均按实例身份复查，禁止沿用旧端口或猜测默认端口。
        let attempts = 0
        let requestedPort: number | undefined
        while (!cancelled()) {
            const rows: AdbRow[] = await adb.devices()
            if (cancelled()) return
            const list = await discover(rows)
            if (cancelled()) return
            instances.value = list ?? []
            const item = list?.find((vm) => vm.index === selected.index && vm.created === selected.created)
            if (!item || (item.state === 'stopped' && selected.state === 'running')) {
                message.value = 'mumu.changed'
                return
            }
            if (item.state !== 'running') {
                stage.value = 'starting'
                await pause()
                continue
            }
            stage.value = 'connecting'
            const id = item.onlineId || (item.port ? '127.0.0.1:' + item.port : '')
            const state = rows.find((row) => row.id === id)?.type
            if (state === 'device') {
                toggleDialog(false)
                emit('connected', id)
                return
            }
            if (state === 'unauthorized') {
                message.value = 'mumu.authorize'
                return
            }
            if (++attempts > 5) {
                message.value = 'mumu.adbFailed'
                return
            }
            if (item.port && item.port !== requestedPort) {
                // 残留的 offline 线路会让 adb connect 返回 already connected。只重建所选主端口。
                if (state === 'offline') {
                    await adb.disconnect('127.0.0.1', item.port).catch(() => {})
                    if (cancelled()) return
                }
                try {
                    await adb.connect('127.0.0.1', item.port, undefined, cancelled)
                    requestedPort = item.port
                } catch {
                    // 冷启动时端口可先于 adbd 就绪，下一轮复查实例后再试。
                }
            }
            if (!cancelled()) await pause()
        }
    } catch {
        if (!cancelled()) message.value = stage.value === 'starting' ? 'mumu.startFailed' : 'mumu.readFailed'
    } finally {
        if (!cancelled()) finish()
    }
}

defineExpose({toggleDialog})
</script>

<template>
    <a-modal
        :visible="visible"
        width="min(560px, 95vw)"
        title-align="start"
        :body-style="{maxHeight: 'calc(100vh - 12rem)', overflow: 'auto'}"
        @cancel="toggleDialog(false)"
        @close="restoreFocus"
        @keydown="handleModalKeydown"
    >
        <template #title>{{ $t('mumu.title') }}</template>
        <div ref="panel" tabindex="-1" class="outline-none" aria-live="polite">
            <div v-if="stage === 'loading'" role="status">{{ $t('mumu.loading') }}</div>
            <div v-for="item in instances" :key="item.index" class="mumu-row flex items-center gap-3 py-3">
                <i-lucide-gamepad-2 class="shrink-0 text-xl" aria-hidden="true" />
                <div class="min-w-0 flex-1">
                    <div class="font-medium break-words">{{ item.name }} <span class="text-xs">#{{ item.index }}</span></div>
                    <div class="mt-1 text-xs break-words" style="color: var(--color-text-2)">
                        <span v-if="item.version">Android {{ item.version }} · </span>
                        {{ $t('mumu.' + item.state) }}
                        <span v-if="item.port"> · {{ item.onlineId || '127.0.0.1:' + item.port }}</span>
                    </div>
                </div>
                <span v-if="connected(item)" class="text-green-600">{{ $t('mumu.connected') }}</span>
                <a-button v-else type="primary" :disabled="busy" :loading="active === item.index" @click="connect(item)">
                    {{ $t(active === item.index ? 'mumu.' + stage : item.state === 'stopped' ? 'mumu.launch' : 'device.connectButton') }}
                </a-button>
            </div>
            <p v-if="message" class="mt-2 text-sm" role="alert">{{ $t(message) }}</p>
        </div>
        <template #footer>
            <a-button :loading="stage === 'loading'" :disabled="busy" @click="refresh">
                <template #icon><icon-refresh /></template>
                {{ $t('common.refresh') }}
            </a-button>
            <a-button @click="toggleDialog(false)">{{ $t('common.close') }}</a-button>
        </template>
    </a-modal>
</template>

<style scoped>
.mumu-row + .mumu-row {
    border-top: 1px solid var(--color-border-2);
}
</style>
