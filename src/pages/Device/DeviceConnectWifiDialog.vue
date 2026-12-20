<script setup lang="ts">
import {computed, onMounted, onUnmounted, ref, watch} from 'vue'
import {t} from '../../lang'
import {testActionSet, testActionUnset} from '../../utils/test'
import {Dialog} from '../../lib/dialog'
import {useDeviceStore} from '../../store/modules/device'
import {connectionIssue, requestAfterAuth, type ConnectionIssue, type ConnectionRequest} from '../../lib/connectionIssue'
import {isIPWithPort, parseIPPort, splitConnectionAddress, validPort} from '../../lib/linkandroid'
import WirelessGuide from './WirelessGuide.vue'
import {wirelessFailure} from './discovery/wirelessFailure'
import {handleModalKeydown, useModalFocus} from '../../lib/modalFocus'
import DeviceConnectionHelp from './DeviceConnectionHelp.vue'
import TailscalePicker from './TailscalePicker.vue'
import KnownDevicePicker from './discovery/KnownDevicePicker.vue'

const emit = defineEmits<{update: []; diagnose: []; connecting: [id: string]}>()
const visible = ref(false)
const formData = ref({host: '', port: ''})
const usbId = ref('')
const sourceId = ref('')
const model = ref('')
const issue = ref<ConnectionIssue>()
const validation = ref('')
const stage = ref<'idle' | 'connect' | 'check'>('idle')
const busy = computed(() => stage.value !== 'idle')
const target = ref('')
const panel = ref<HTMLElement>()
const deviceStore = useDeviceStore()
const mirror = ref(false)
let pending: ReturnType<typeof requestAfterAuth> | undefined

function cancelMirror() {
    pending?.cancel()
    pending = undefined
    mirror.value = false
}
const restoreFocus = useModalFocus(visible, () =>
    panel.value?.querySelector<HTMLElement>('input:enabled, button')?.focus(),
)

// 弹窗关闭或切换目标时结束本次等待，已交给 ADB 的连接命令可能稍后才返回。
let cancel: (() => void) | undefined
function hide() {
    cancelMirror()
    cancel?.()
    visible.value = false
    stage.value = 'idle'
    issue.value = undefined
    target.value = ''
    validation.value = ''
    usbId.value = ''
    sourceId.value = ''
    model.value = ''
}

function toggleDialog(open: boolean, request?: ConnectionRequest) {
    hide()
    if (!open) return
    if (request) {
        const {device, mode} = request
        if (mode === 'switchUsb') sourceId.value = request.sourceId ?? ''
        target.value = device.id
        model.value = device.raw?.model || ''
        // USB 和自动发现的无线服务都按原始 ADB 标识复查授权。
        if (!isIPWithPort(device.id)) usbId.value = device.id
        else {
            const {ip, port} = parseIPPort(device.id)
            formData.value = {host: ip, port: String(port)}
        }
        if (mode === 'mirror') {
            pending = requestAfterAuth(device)
            mirror.value = true
            issue.value = 'unauthorized'
        } else if (mode === 'help') {
            const state = device.runtime?.adbState
            if (state === 'no') issue.value = 'permission'
            else if (state === 'unauthorized' || state === 'offline') issue.value = state
            else issue.value = usbId.value ? 'missing' : 'connect'
        }
    }
    visible.value = true
    if (request && (request.mode === 'switchUsb' || request.mode === 'reconnect')) void doSubmit(request.mode === 'switchUsb')
}

function show() {
    toggleDialog(true)
}

const fillForm = (data: {host?: string; port?: string}) => {
    if (busy.value || usbId.value) return
    if (data.host !== undefined) formData.value.host = data.host
    if (data.port !== undefined) formData.value.port = data.port
    if (target.value && target.value !== address()) {
        cancelMirror()
        model.value = ''
        sourceId.value = ''
        target.value = ''
        issue.value = undefined
    }
    validation.value = ''
}

const address = () => `${formData.value.host.trim()}:${Number(formData.value.port.trim() || 5555)}`

// 仅在连接或核对设备期间标记目标，取消、失败和改地址都会释放原卡片。
watch(() => busy.value ? usbId.value || address() : '', (id) => emit('connecting', id))

function changeHost(value: string) {
    // 完整连接地址可直接粘贴，分开的端口输入仍保留。
    const parsed = splitConnectionAddress(value)
    if (parsed?.port) fillForm(parsed)
    else fillForm({host: value})
}

async function doSubmit(switchingUsb = false) {
    if (!visible.value || busy.value) return
    const host = formData.value.host.trim()
    const port = formData.value.port.trim() || '5555'
    const usb = usbId.value
    let id = usb || address()
    if (!usb) {
        if (!validPort(port)) {
            validation.value = t('device.invalidConnectionPort')
            return
        }
        // 兼容此前允许的局域网主机名，同时拒绝错误的数字地址和重复端口。
        const hostname = /[a-z]/i.test(host) && /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/i.test(host)
        if (!isIPWithPort(id) && !hostname) {
            validation.value = t('device.invalidNetworkHost')
            return
        }
    }
    target.value = id
    validation.value = ''
    const adb = window.$mapi.adb
    let cancelled = false
    let poll: ReturnType<typeof setTimeout> | undefined
    let deadline: ReturnType<typeof setTimeout>
    const interrupted = new Promise<void>((resolve) => {
        cancel = () => {
            cancelled = true
            clearTimeout(deadline)
            clearTimeout(poll)
            cancel = undefined
            resolve()
        }
        deadline = setTimeout(() => {
            issue.value = 'timeout'
            stage.value = 'idle'
            cancel?.()
        }, 30000)
    })

    const wait = (ms: number) =>
        new Promise<void>((resolve) => {
            poll = setTimeout(resolve, ms)
        })

    // 手机授权或无线连接后，只有本轮目标的实时状态可以结束等待。
    const run = async () => {
        if (!usb && !pending) {
            stage.value = 'connect'
            // 切换到 TCP 时 ADB 服务会重启。等待归弹窗管理，设备卡重排不打断后续连接。
            if (switchingUsb) {
                await wait(1000)
                if (cancelled) return
            }
            id = await adb.connect(host, Number(port), undefined, () => cancelled)
            if (cancelled) return
        }
        stage.value = 'check'
        for (let i = 0; i < 10; i++) {
            const devices = await adb.devices()
            if (cancelled) return
            const match = devices.find((entry: {id: string}) => entry.id === id)
            if (match?.model) model.value = match.model
            if (pending && (!match || !pending.valid(deviceStore.records, match))) {
                cancelMirror()
                validation.value = t('authorize.changed')
                issue.value = undefined
                return
            }
            if (match?.type === 'no') {
                issue.value = 'permission'
                return
            }
            if (match?.type === 'device') {
                // 仅投屏入口携带后续动作。刷新后再次核对记录身份，防止关窗、换机或换地址后误投。
                const request = pending
                if (request) {
                    await deviceStore.refresh()
                    if (cancelled || pending !== request) return
                    const device = request.device
                    if (!request.valid(deviceStore.records, device.raw)) {
                        cancelMirror()
                        validation.value = t('authorize.changed')
                        issue.value = undefined
                        return
                    }
                    if (device.runtime?.adbState !== 'device') {
                        issue.value = device.runtime?.adbState === 'unauthorized' ? 'unauthorized' : 'offline'
                        return
                    }
                    hide()
                    if (!deviceStore.isMirroring(device)) await deviceStore.launchMainMirror(device, false)
                    return
                }
                Dialog.tipSuccess(t('device.connectSuccessShort'))
                hide()
                deviceStore.restoreConnection(id)
                emit('update')
                return
            }
            if (match?.type === 'unauthorized') {
                issue.value = 'unauthorized'
                return
            }
            if (usb || i === 9) {
                issue.value = match?.type === 'offline' ? 'offline' : usb ? 'missing' : 'connect'
                return
            }
            await wait(500)
            if (cancelled) return
        }
    }

    try {
        await Promise.race([run(), interrupted])
    } catch (error) {
        if (cancelled) return
        const reason = connectionIssue(error, usb ? 'usb' : 'connect')
        issue.value = !usb && reason === 'missing' ? 'connect' : reason
    } finally {
        if (!cancelled) {
            cancel?.()
            stage.value = 'idle'
        }
    }
}

onMounted(() => {
    testActionSet('device.connectWifi.show', show)
    testActionSet('device.connectWifi.fill', (data: any) => fillForm(data))
    testActionSet('device.connectWifi.submit', () => doSubmit())
})

onUnmounted(() => {
    hide()
    testActionUnset('device.connectWifi.show')
    testActionUnset('device.connectWifi.fill')
    testActionUnset('device.connectWifi.submit')
})

defineExpose({show, toggleDialog, fillForm, doSubmit})
</script>

<template>
    <a-modal
        :visible="visible"
        width="min(600px, 95vw)"
        title-align="start"
        :body-style="{maxHeight: 'calc(100vh - 12rem)', overflow: 'auto'}"
        @cancel="hide"
        @close="restoreFocus"
        @keydown="handleModalKeydown"
    >
        <template #title>{{ $t(usbId ? 'device.howToConnect' : 'device.connectNetwork') }}</template>
        <div ref="panel">
            <WirelessGuide v-if="visible && !usbId && !busy" class="mb-3" />
            <KnownDevicePicker v-if="visible && !usbId && !busy" @select="changeHost" />
            <TailscalePicker v-if="visible && !usbId && !busy" @select="(host, port) => fillForm({host, port})" />
            <form v-if="!usbId" class="flex gap-3" @submit.prevent="doSubmit()">
                <label class="min-w-0 flex-1">
                    {{ $t('device.ipAddress') }}
                    <a-input
                        :model-value="formData.host"
                        :disabled="busy"
                        :placeholder="$t('device.ipAddressPlaceholder')"
                        @update:model-value="changeHost"
                    />
                </label>
                <label class="w-1/3">
                    {{ $t('device.port') }}
                    <a-input
                        :model-value="formData.port"
                        :disabled="busy"
                        :placeholder="$t('device.defaultPort', {port: 5555})"
                        @update:model-value="fillForm({port: $event})"
                    />
                </label>
                <button type="submit" hidden></button>
            </form>
            <div v-if="validation" role="alert" class="mt-2 text-sm text-red-600">{{ validation }}</div>
            <div v-if="busy" role="status" class="mt-3 text-sm">
                {{ $t(stage === 'connect' ? 'device.connecting' : 'device.checkingTarget') }}
            </div>
            <div v-else-if="visible" class="mt-2" aria-live="polite">
                <div v-if="issue" class="text-sm font-medium">{{ $t('device.connectionState.' + issue) }}</div>
                <p v-if="issue && sourceId" role="alert" class="mt-1 text-sm break-words">
                    {{ wirelessFailure(sourceId, 'usb') }}
                </p>
                <DeviceConnectionHelp
                    :key="issue || 'start'"
                    :issue="issue || 'connect'"
                    :expanded="!!issue"
                    :target="target"
                    :model="model"
                />
            </div>
        </div>
        <template #footer>
            <a-button v-if="issue && !busy" type="text" @click="emit('diagnose')">{{ $t('device.diagnose') }}</a-button>
            <a-button @click="hide">{{ $t('common.close') }}</a-button>
            <a-button type="primary" :loading="busy" @click="doSubmit()">
                {{ $t(mirror ? 'authorize.retryMirror' : usbId ? 'device.checkAgain' : issue ? 'device.retryConnection' : 'device.connect') }}
            </a-button>
        </template>
    </a-modal>
</template>
