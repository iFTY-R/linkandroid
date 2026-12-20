<script setup lang="ts">
import {computed, onMounted, onUnmounted, ref, watch} from 'vue'
import {handleModalKeydown, useModalFocus} from '../../lib/modalFocus'
import {isIPWithPort, splitConnectionAddress, validPort} from '../../lib/linkandroid'
import WirelessGuide from './WirelessGuide.vue'
import type {ShellController} from '../../types/Device'
import {Dialog} from '../../lib/dialog'
import {connectionIssue, type ConnectionIssue} from '../../lib/connectionIssue'
import TailscalePicker from './TailscalePicker.vue'
import DeviceConnectionHelp from './DeviceConnectionHelp.vue'
import {t} from '../../lang'
import {testActionSet, testActionUnset} from '../../utils/test'

const visible = ref(false)
const ipAddress = ref('')
const pairingPort = ref('')
const connectPort = ref('')
const pairingCode = ref('')
const stage = ref<'idle' | 'pair' | 'connect' | 'check'>('idle')
const isConnecting = computed(() => stage.value !== 'idle')
const paired = ref(false)
const errorMessage = ref('')
const submitted = ref(false)
const issue = ref<ConnectionIssue>()
const helpTarget = ref('')
const formPanel = ref<HTMLElement>()

const focusField = (index: number) => {
    formPanel.value?.querySelectorAll('input')[index]?.focus()
}

// 等待中原输入框会禁用。把焦点留给关闭按钮，失败后回到可修正的字段。
watch(
    isConnecting,
    (busy) => {
        if (!visible.value) return
        if (busy)
            formPanel.value?.closest('.arco-modal')?.querySelector<HTMLElement>('.arco-modal-footer button')?.focus()
        else focusField(paired.value ? 1 : 3)
    },
    {flush: 'post'},
)

const restoreFocus = useModalFocus(visible, () => focusField(0))
const onKeydown = (event: KeyboardEvent) => {
    handleModalKeydown(event)
    if (!event.cancelBubble && event.key === 'Enter' && event.target instanceof HTMLInputElement) {
        event.preventDefault()
        if (!event.repeat) doConnect()
    }
}

const statusText = computed(() => {
    if (stage.value === 'pair') return t('device.pairingDevice')
    if (stage.value === 'connect') return t('device.pairedConnecting')
    return t('device.checkingTarget')
})
const emit = defineEmits<{update: [id: string]}>()

// 只有当前提交持有此取消句柄。关闭和超时同时结束等待，迟到的控制器单独回收。
let cancelAttempt: (() => void) | undefined

const resetPairing = () => {
    issue.value = undefined
    helpTarget.value = ''
    paired.value = false
    submitted.value = false
    pairingPort.value = ''
    pairingCode.value = ''
    errorMessage.value = ''
}

const hide = () => {
    cancelAttempt?.()
    visible.value = false
    stage.value = 'idle'
    ipAddress.value = ''
    connectPort.value = ''
    resetPairing()
}

function toggleDialog(open: boolean) {
    hide()
    visible.value = open
}

const show = () => toggleDialog(true)

// 编辑与提交使用相同判定。保留非法粘贴的原文供修正，避免静默截断后误连。
const errors = computed(() => {
    const ip = ipAddress.value.trim()
    return {
        ipAddress: !isIPWithPort(ip + ':1') && (!!ipAddress.value || submitted.value),
        connectPort: !validPort(connectPort.value.trim()) && (!!connectPort.value || submitted.value),
        pairingPort: !paired.value && !validPort(pairingPort.value.trim()) && (!!pairingPort.value || submitted.value),
        pairingCode: !paired.value && !/^\d{6}$/.test(pairingCode.value.trim()) && (!!pairingCode.value || submitted.value),
    }
})

const doConnect = async () => {
    if (!visible.value || isConnecting.value) return
    issue.value = undefined
    helpTarget.value = ''
    const ip = ipAddress.value.trim()
    const port = connectPort.value.trim()
    const pairPort = pairingPort.value.trim()
    const code = pairingCode.value.trim()
    const target = `${ip}:${Number(port)}`
    submitted.value = true
    const invalid = Object.values(errors.value).findIndex(Boolean)
    if (invalid !== -1) {
        errorMessage.value = ''
        focusField(invalid)
        return
    }

    const adb = window.$mapi.adb
    // 帮助只接收已校验的连接地址和分类，配对参数及进程原文留在本次提交内。
    helpTarget.value = target
    let controller: ShellController | undefined
    let deadline: ReturnType<typeof setTimeout> | undefined
    let poll: ReturnType<typeof setTimeout> | undefined
    let cancelled = false
    const interrupted = new Promise<void>((resolve) => {
        cancelAttempt = () => {
            cancelled = true
            cancelAttempt = undefined
            clearTimeout(deadline)
            clearTimeout(poll)
            resolve()
            controller?.stop()
        }
    })
    const startDeadline = (ms: number) => {
        clearTimeout(deadline)
        deadline = setTimeout(() => {
            if (cancelled) return
            issue.value = 'timeout'
            errorMessage.value = t(paired.value ? 'device.pairedTimeout' : 'device.pairingTimeout')
            stage.value = 'idle'
            cancelAttempt?.()
        }, ms)
    }

    const run = async () => {
        let pairedGuid: string | undefined
        if (!paired.value) {
            stage.value = 'pair'
            startDeadline(60000)
            controller = await adb.pair(`${ip}:${Number(pairPort)}`, code)
            if (cancelled) {
                controller.stop()
                return
            }
            const result = await controller.result()
            pairedGuid = /\[guid=([^\]\s]+)\]/i.exec(result)?.[1] || ''
            controller = undefined
            if (cancelled) return
            paired.value = true
            pairingCode.value = ''
        }

        stage.value = 'connect'
        startDeadline(30000)
        const connectedId = await adb.connect(ip, Number(port), pairedGuid, () => cancelled)
        if (cancelled) return

        // 复用自动连接时，ADB 枚举的标识是服务全名。
        stage.value = 'check'
        const maxChecks = 10
        for (let attempt = 1; attempt <= maxChecks; attempt++) {
            const devices = await adb.devices()
            if (cancelled) return
            const device = devices.find((entry: {id: string}) => entry.id === connectedId)
            if (device?.type === 'device') {
                Dialog.tipSuccess(t('device.connectSuccessShort'))
                hide()
                emit('update', connectedId)
                return
            }
            if (device?.type === 'unauthorized') {
                issue.value = 'unauthorized'
                errorMessage.value = t('device.pairedUnauthorized')
                return
            }
            if (attempt === maxChecks) {
                issue.value = device?.type === 'offline' ? 'offline' : 'connect'
                errorMessage.value = t(device?.type === 'offline' ? 'device.pairedOffline' : 'device.pairedNotReady')
                return
            }
            await new Promise<void>((resolve) => {
                poll = setTimeout(resolve, 500)
            })
            if (cancelled) return
        }
    }

    errorMessage.value = ''
    try {
        await Promise.race([run(), interrupted])
    } catch (error) {
        if (cancelled) return
        issue.value = connectionIssue(error, paired.value ? 'connect' : 'pair')
        errorMessage.value = paired.value ? t('device.pairedConnectFailed', {error: ''}) : t('device.pairingFailed')
    } finally {
        clearTimeout(deadline)
        clearTimeout(poll)
        if (!cancelled) {
            cancelAttempt = undefined
            stage.value = 'idle'
        }
    }
}

const fillForm = (data: {ipAddress?: string; pairingPort?: string; connectPort?: string; pairingCode?: string}) => {
    if (isConnecting.value) return
    // 最长完整地址由 15 位 IPv4、冒号和 5 位端口组成。
    const raw = data.ipAddress?.trim()
    const address = raw && raw.length <= 21 ? splitConnectionAddress(raw) : undefined
    const host = address?.host ?? raw
    if (host !== undefined && host !== ipAddress.value) {
        if (paired.value || isIPWithPort(ipAddress.value.trim() + ':1')) resetPairing()
        ipAddress.value = host
    }
    // 顶部地址中的端口始终是连接端口，配对端口只来自独立输入框。
    const port = address?.port ?? data.connectPort
    if (port !== undefined) connectPort.value = port.trim()
    if (data.pairingPort !== undefined) pairingPort.value = data.pairingPort.trim()
    if (data.pairingCode !== undefined) pairingCode.value = data.pairingCode.trim()
    issue.value = undefined
    helpTarget.value = ''
    errorMessage.value = ''
    if (address && !address.port) focusField(1)
}

onMounted(() => {
    testActionSet('device.pairingCode.show', () => show())
    testActionSet('device.pairingCode.fill', (data: any) => fillForm(data))
    testActionSet('device.pairingCode.submit', () => doConnect())
})

onUnmounted(() => {
    hide()
    testActionUnset('device.pairingCode.show')
    testActionUnset('device.pairingCode.fill')
    testActionUnset('device.pairingCode.submit')
})

defineExpose({
    toggleDialog,
    show,
    hide,
    fillForm,
    doConnect,
})
</script>

<template>
    <a-modal
        v-model:visible="visible"
        width="min(860px, 95vw)"
        modal-class="modal-independent-scroll pairing-dialog"
        :body-style="{overflow: 'auto'}"
        title-align="start"
        @cancel="hide"
        @close="restoreFocus"
        @keydown="onKeydown"
        :closable="false"
    >
        <template #title> {{ $t('device.pairingCodePairing') }} </template>
        <template #footer>
            <div v-if="isConnecting" role="status" class="text-left text-sm text-blue-600 mb-2">
                <i-lucide-loader class="animate-spin" /> {{ statusText }}
            </div>
            <div
                v-if="errorMessage"
                role="alert"
                class="max-h-16 overflow-auto text-left text-sm text-red-600 break-words mb-2"
            >
                {{ errorMessage }}
            </div>
            <a-button @click="hide"> {{ $t('common.close') }} </a-button>
            <a-button type="primary" @click="doConnect" :loading="isConnecting">
                {{ $t(paired ? 'device.retryConnection' : 'device.connectButton') }}
            </a-button>
        </template>
        <div class="-mx-2 -my-4">
            <div class="flex flex-col md:flex-row gap-3">
                <!-- Left: Input Form -->
                <div ref="formPanel" class="left-panel min-w-0 flex-1 space-y-3">
                    <TailscalePicker v-if="visible && !paired && !isConnecting" @select="(ipAddress, connectPort) => fillForm({ipAddress, connectPort})" />
                    <!-- IP Address -->
                    <div>
                        <div class="mb-2 text-sm font-medium">{{ $t('device.ipAddress') }}</div>
                        <a-input
                            :model-value="ipAddress"
                            :max-length="{length: 21, errorOnly: true}"
                            :error="errors.ipAddress"
                            :input-attrs="{
                                'aria-label': $t('device.ipAddress'),
                                'aria-describedby': errors.ipAddress ? 'pair-ipAddress-error' : undefined,
                            }"
                            @update:model-value="fillForm({ipAddress: $event})"
                            :placeholder="$t('device.ipAddressPairPlaceholder')"
                            :disabled="isConnecting || paired"
                            allow-clear
                        >
                            <template #prefix>
                                <i-lucide-monitor />
                            </template>
                        </a-input>
                        <p v-if="errors.ipAddress" id="pair-ipAddress-error" role="alert" class="mt-1 text-xs text-red-600">
                            {{ $t('device.invalidPairIp') }}
                        </p>
                    </div>

                    <!-- Connect Port -->
                    <div>
                        <div class="mb-2 text-sm font-medium">
                            {{ $t('device.connectPort') }}
                            <span class="text-gray-400 text-xs font-normal">{{ $t('device.connectPortHint') }}</span>
                        </div>
                        <a-input
                            :model-value="connectPort"
                            :max-length="{length: 5, errorOnly: true}"
                            :error="errors.connectPort"
                            :input-attrs="{
                                'aria-label': $t('device.connectPort'),
                                'aria-describedby': errors.connectPort ? 'pair-connectPort-error' : undefined,
                                inputmode: 'numeric',
                            }"
                            @update:model-value="fillForm({connectPort: $event})"
                            :placeholder="$t('device.connectPortPlaceholder')"
                            :disabled="isConnecting"
                            allow-clear
                        >
                            <template #prefix>
                                <i-lucide-import />
                            </template>
                        </a-input>
                        <p v-if="errors.connectPort" id="pair-connectPort-error" role="alert" class="mt-1 text-xs text-red-600">
                            {{ $t('device.invalidConnectionPort') }}
                        </p>
                    </div>

                    <!-- Pairing Port -->
                    <div v-if="!paired">
                        <div class="mb-2 text-sm font-medium">
                            {{ $t('device.pairingPort') }}
                            <span class="text-gray-400 text-xs font-normal">{{ $t('device.pairingPortHint') }}</span>
                        </div>
                        <a-input
                            :model-value="pairingPort"
                            :max-length="{length: 5, errorOnly: true}"
                            :error="errors.pairingPort"
                            :input-attrs="{
                                'aria-label': $t('device.pairingPort'),
                                'aria-describedby': errors.pairingPort ? 'pair-pairingPort-error' : undefined,
                                inputmode: 'numeric',
                            }"
                            @update:model-value="fillForm({pairingPort: $event})"
                            :placeholder="$t('device.pairingPortPairPlaceholder')"
                            :disabled="isConnecting"
                            allow-clear
                        >
                            <template #prefix>
                                <i-lucide-square-arrow-out-up-right />
                            </template>
                        </a-input>
                        <p v-if="errors.pairingPort" id="pair-pairingPort-error" role="alert" class="mt-1 text-xs text-red-600">
                            {{ $t('device.invalidPairPort') }}
                        </p>
                    </div>

                    <!-- Pairing Code -->
                    <div v-if="!paired">
                        <div class="mb-2 text-sm font-medium">{{ $t('device.pairingCode') }}</div>
                        <a-input
                            :model-value="pairingCode"
                            :max-length="{length: 6, errorOnly: true}"
                            :error="errors.pairingCode"
                            :input-attrs="{
                                'aria-label': $t('device.pairingCode'),
                                'aria-describedby': errors.pairingCode ? 'pair-pairingCode-error' : undefined,
                                inputmode: 'numeric',
                            }"
                            @update:model-value="fillForm({pairingCode: $event})"
                            :placeholder="$t('device.pairingCodePairPlaceholder')"
                            :disabled="isConnecting"
                            allow-clear
                        >
                            <template #prefix>
                                <i-lucide-lock />
                            </template>
                        </a-input>
                        <p v-if="errors.pairingCode" id="pair-pairingCode-error" role="alert" class="mt-1 text-xs text-red-600">
                            {{ $t('device.pairingCodePlaceholder') }}
                        </p>
                    </div>

                    <a-button v-if="paired && !isConnecting" type="text" @click="resetPairing">
                        {{ $t('device.pairAgain') }}
                    </a-button>
                </div>

                <!-- Right: Instructions and Warnings -->
                <div class="right-panel min-w-0 flex-1 space-y-4">
                    <DeviceConnectionHelp
                        v-if="issue"
                        :issue="issue === 'missing' ? 'connect' : issue"
                        :target="helpTarget"
                        expanded
                    />
                    <WirelessGuide />
                    <!-- Instructions -->
                    <div class="p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg">
                        <div class="text-sm text-blue-800 dark:text-blue-200">
                            <div class="font-semibold mb-3 flex items-center gap-2 text-base">
                                <i-lucide-info />
                                {{ $t('device.pairingInstructions') }}
                            </div>
                            <ol class="list-decimal list-inside space-y-2 text-blue-700 dark:text-blue-300">
                                <li>{{ $t('device.pairingStep1') }}</li>
                                <li>{{ $t('device.pairingStep2') }}</li>
                                <li>{{ $t('device.pairingStep3') }}</li>
                                <li>{{ $t('device.pairingStep4') }}</li>
                                <li>{{ $t('device.pairingStep5') }}</li>
                                <li>{{ $t('device.pairingStep6') }}</li>
                            </ol>
                        </div>
                    </div>

                    <!-- Warning -->
                    <div class="p-4 bg-amber-50 dark:bg-amber-900/20 rounded-lg">
                        <div class="text-sm text-amber-700 dark:text-amber-300">
                            <div class="font-semibold mb-3 flex items-center gap-2 text-base">
                                <i-lucide-circle-alert />
                                {{ $t('device.pairingNotice') }}
                            </div>
                            <ul class="list-disc list-inside space-y-1.5">
                                <li>{{ $t('device.pairingNoteItem1') }}</li>
                                <li>{{ $t('device.pairingNoteItem2') }}</li>
                                <li>{{ $t('device.pairingNoteItem3') }}</li>
                                <li>{{ $t('device.pairingNoteItem4') }}</li>
                                <li>{{ $t('device.pairingNoteItem5') }}</li>
                            </ul>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </a-modal>
</template>

<style lang="less">
.pairing-dialog {
    &.arco-modal {
        display: inline-flex;
        flex-direction: column;
        max-height: calc(100vh - 32px);
    }
    .arco-modal-header,
    .arco-modal-footer {
        flex: none;
    }
    button:focus-visible,
    .arco-input-wrapper:focus-within {
        outline: 2px solid var(--color-primary);
        outline-offset: 2px;
    }
}
</style>
