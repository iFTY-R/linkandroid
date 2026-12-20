<script setup lang="ts">
import QRCode from 'qrcode'
import {onBeforeUnmount, onMounted, onUnmounted, ref} from 'vue'
import {t} from '../../lang'
import {testActionSet, testActionUnset} from '../../utils/test'
import {Dialog} from '../../lib/dialog'
import {connectionIssue, type ConnectionIssue} from '../../lib/connectionIssue'
import DeviceConnectionHelp from './DeviceConnectionHelp.vue'

const visible = ref(false)
const qrcodeUrl = ref('')
const pairingCode = ref('')
const countDown = ref(60)
const pairingStatus = ref<'waiting' | 'pairing' | 'connecting' | 'connecting-fallback' | 'connected' | 'error'>(
    'waiting',
)
const statusMessage = ref('')
const issue = ref<ConnectionIssue>()
let countDownTimer: ReturnType<typeof setInterval> | null = null
let closeTimer: ReturnType<typeof setTimeout> | null = null
let generationLoading: ReturnType<typeof Dialog.loadingOn> | null = null
let scannerActive = false
let pairingGeneration = 0

const emit = defineEmits({
    update: (id: string) => !!id,
    manual: () => true,
})

/**
 * Random mDNS instance name per QR code. The phone advertises its pairing service
 * under this name after scanning, which lets us ignore every other pairing service
 * on the network (e.g. the phone's own "pair with code" server).
 */
const randomServiceName = () => {
    const chars = '0123456789abcdefghijklmnopqrstuvwxyz'
    let suffix = ''
    for (let i = 0; i < 10; i++) {
        suffix += chars[Math.floor(Math.random() * chars.length)]
    }
    return `adbqr-${suffix}`
}

const show = async () => {
    visible.value = true
    await startPairingService()
}

const stopCountDown = () => {
    if (countDownTimer !== null) {
        clearInterval(countDownTimer)
        countDownTimer = null
    }
}

const closeGenerationLoading = () => {
    generationLoading?.close()
    generationLoading = null
}

/** 先使旧回调失效。scannerCancel 只取当前扫描 ID，必须在下一次扫描启动前调用。 */
const resetPairing = () => {
    pairingGeneration++
    stopCountDown()
    if (closeTimer !== null) {
        clearTimeout(closeTimer)
        closeTimer = null
    }
    closeGenerationLoading()
    if (scannerActive) {
        scannerActive = false
        void window.$mapi.adb.scannerCancel().catch(() => {
            console.error('Cancel pairing scan failed')
        })
    }
    qrcodeUrl.value = ''
    pairingCode.value = ''
    pairingStatus.value = 'waiting'
    statusMessage.value = ''
    issue.value = undefined
}

// 扫码失败后销毁本轮二维码和扫描器，保留窗口供查看帮助、重新生成。
const showFailure = (reason: ConnectionIssue, message: string) => {
    resetPairing()
    // missing 的通用引导面向 USB，扫码时应提示检查无线调试的连接地址。
    issue.value = reason === 'missing' ? 'connect' : reason
    pairingStatus.value = 'error'
    statusMessage.value = message
}

const hide = () => {
    visible.value = false
    resetPairing()
}

const startPairingService = async () => {
    resetPairing()
    const generation = pairingGeneration
    try {
        generationLoading = Dialog.loadingOn(t('device.generatingQrcode'))

        // 生成 6 位随机密码
        const password = Math.floor(100000 + Math.random() * 900000).toString()
        pairingCode.value = password

        // 二维码里的服务名必须与手机扫码后广播的 mDNS 服务名一致
        const serviceName = randomServiceName()

        // 使用 escrcpy 格式的二维码
        const qrData = `WIFI:T:ADB;S:${serviceName};P:${password};;`

        const url = await QRCode.toDataURL(qrData, {
            width: 400,
            height: 400,
            margin: 2,
            color: {
                dark: '#000000',
                light: '#FFFFFF',
            },
        })

        if (generation !== pairingGeneration) return
        qrcodeUrl.value = url
        closeGenerationLoading()
        Dialog.tipSuccess(t('device.qrcodeGenerateSuccess'))
        startCountDown(generation)

        // 启动自动扫描和配对
        pairingStatus.value = 'waiting'
        statusMessage.value = t('device.waitingScanQRCode')

        let phase: ConnectionIssue = 'scan'
        let scanIssue: ConnectionIssue | undefined
        try {
            scannerActive = true
            const result = await window.$mapi.adb.scannerConnect(
                password,
                (status: string, error?: string) => {
                    if (generation !== pairingGeneration || !scannerActive) return
                    // 扫码后由主进程管理配对和连接等待，避免二维码到期打断已开始的连接。
                    if (status !== 'scanning') stopCountDown()
                    if (status === 'scanning') {
                        pairingStatus.value = 'waiting'
                        statusMessage.value = t('device.waitingScanQRCode')
                    } else if (status === 'pairing') {
                        phase = 'pair'
                        pairingStatus.value = 'pairing'
                        statusMessage.value = t('device.pairingDevice')
                    } else if (status === 'connecting') {
                        phase = 'connect'
                        pairingStatus.value = 'connecting'
                        statusMessage.value = t('device.connectingDevice')
                    } else if (status === 'connecting-fallback') {
                        phase = 'connect'
                        pairingStatus.value = 'connecting-fallback'
                        statusMessage.value = t('device.connectingFallback')
                    } else if (status === 'connected') {
                        pairingStatus.value = 'connected'
                        statusMessage.value = t('device.deviceConnectSuccess')
                    } else if (status === 'error') {
                        scanIssue = connectionIssue(error, phase)
                    }
                },
                serviceName,
            )

            if (generation !== pairingGeneration) return
            scannerActive = false
            stopCountDown()

            if (result.success) {
                pairingStatus.value = 'connected'
                statusMessage.value = t('device.deviceConnectSuccess')
                Dialog.tipSuccess(t('device.qrcodePairingSuccess'))
                closeTimer = setTimeout(() => {
                    if (generation === pairingGeneration) hide()
                }, 1000)
                emit('update', result.device.id)
            } else {
                const reason = connectionIssue(result.error, scanIssue || phase)
                const failure = pairingStatus.value.startsWith('connecting')
                    ? 'device.connectFailed'
                    : 'device.pairingFailed'
                showFailure(reason, t(reason === 'timeout' ? 'device.pairingTimeout' : failure))
            }
        } catch (connectError) {
            if (generation !== pairingGeneration) return
            scannerActive = false
            showFailure(connectionIssue(connectError, scanIssue || phase), t('device.pairingProcessErrorShort'))
        }
    } catch {
        if (generation !== pairingGeneration) return
        showFailure('scan', t('device.qrcodeGenerateFailed'))
    }
}

const startCountDown = (generation: number) => {
    countDown.value = 60
    countDownTimer = setInterval(() => {
        if (generation !== pairingGeneration || pairingStatus.value !== 'waiting') return
        countDown.value--
        if (countDown.value === 50) statusMessage.value = t('device.qrStillWaiting')
        if (countDown.value <= 0) {
            showFailure('timeout', t('device.pairingTimeout'))
        }
    }, 1000)
}

onMounted(() => {
    // 二维码配对会一直等待 UDP 扫描结果（最长 60s），测试动作只负责打开弹窗，不能阻塞调用方
    testActionSet('device.wirelessPairing.show', () => {
        show().then()
    })
})

onUnmounted(() => {
    testActionUnset('device.wirelessPairing.show')
})

onBeforeUnmount(resetPairing)

defineExpose({
    show,
    hide,
})
</script>

<template>
    <a-modal
        v-model:visible="visible"
        width="min(860px, 95vw)"
        modal-class="modal-independent-scroll"
        :body-style="{overflow: 'auto'}"
        title-align="start"
        @cancel="hide"
        :closable="false"
    >
        <template #title>
            {{ $t('device.wirelessPairing') }}
        </template>
        <template #footer>
            <a-button v-if="pairingStatus === 'waiting' || issue" @click="hide(), emit('manual')">
                {{ $t('device.qrUseCode') }}
            </a-button>
            <a-button @click="startPairingService" type="outline">
                <template #icon>
                    <i-lucide-refresh-cw />
                </template>
                {{ $t('device.regenerate') }}
            </a-button>
            <a-button @click="hide">
                {{ $t('common.close') }}
            </a-button>
        </template>
        <div class="-mx-2 -my-4">
            <div v-if="issue" class="space-y-3 py-3">
                <div role="alert" class="text-red-600">{{ statusMessage }}</div>
                <DeviceConnectionHelp :issue="issue" expanded />
            </div>
            <div v-else-if="qrcodeUrl && pairingCode" class="flex flex-col md:flex-row gap-2">
                <!-- Left: QR Code and Pairing Info -->
                <div class="left-panel min-w-0 flex-1">
                    <!-- Countdown Timer -->
                    <div
                        v-if="pairingStatus === 'waiting'"
                        class="mb-3 p-3 rounded-lg"
                        :class="countDown > 10 ? 'bg-blue-50 dark:bg-blue-900/20' : 'bg-red-50 dark:bg-red-900/20'"
                    >
                        <div class="flex items-center justify-center gap-2">
                            <i-lucide-clock
                                class="text-xl"
                                :class="
                                    countDown > 10
                                        ? 'text-blue-600 dark:text-blue-400'
                                        : 'text-red-600 dark:text-red-400'
                                "
                            />
                            <span
                                class="text-2xl font-bold font-mono"
                                :class="
                                    countDown > 10
                                        ? 'text-blue-600 dark:text-blue-400'
                                        : 'text-red-600 dark:text-red-400'
                                "
                            >
                                {{ countDown }}s
                            </span>
                            <span class="text-sm text-gray-600 dark:text-gray-400">
                                {{ $t('device.timeRemaining') }}
                            </span>
                        </div>
                    </div>

                    <!-- QR Code -->
                    <div class="qrcode-container bg-white p-4 rounded-lg mb-3 text-center">
                        <img :src="qrcodeUrl" style="max-width: 200px" alt="Pairing QR Code" class="w-full mx-auto" />
                    </div>

                    <!-- Pairing Code -->
                    <div class="pairing-info space-y-3 bg-gray-50 dark:bg-gray-800 p-4 rounded-lg">
                        <div class="text-center">
                            <div class="text-xl font-bold font-mono text-blue-600 dark:text-blue-400 tracking-wider">
                                {{ pairingCode }}
                            </div>
                            <div class="text-xs text-gray-500 mt-1">{{ $t('device.pairingCode') }}</div>
                        </div>

                        <!-- Status Display -->
                        <div class="border-t border-gray-200 dark:border-gray-700 pt-3">
                            <div class="flex items-center gap-2 text-sm">
                                <i-lucide-loader
                                    v-if="
                                        pairingStatus === 'waiting' ||
                                        pairingStatus === 'pairing' ||
                                        pairingStatus === 'connecting' ||
                                        pairingStatus === 'connecting-fallback'
                                    "
                                    class="animate-spin text-blue-600"
                                />
                                <i-lucide-circle-check
                                    v-else-if="pairingStatus === 'connected'"
                                    class="text-green-600"
                                />
                                <i-lucide-circle-x v-else-if="pairingStatus === 'error'" class="text-red-600" />
                                <span
                                    class="font-medium"
                                    :class="{
                                        'text-blue-600':
                                            pairingStatus === 'waiting' ||
                                            pairingStatus === 'pairing' ||
                                            pairingStatus === 'connecting' ||
                                            pairingStatus === 'connecting-fallback',
                                        'text-green-600': pairingStatus === 'connected',
                                        'text-red-600 dark:text-red-400': pairingStatus === 'error',
                                    }"
                                >
                                    {{ statusMessage }}
                                </span>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Right: Instructions and Warnings -->
                <div class="right-panel min-w-0 flex-1 space-y-4">
                    <!-- Instructions -->
                    <div class="p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg">
                        <div class="text-sm text-blue-800 dark:text-blue-200">
                            <div class="font-semibold mb-3 flex items-center gap-2 text-base">
                                <i-lucide-info />
                                {{ $t('device.usageInstructions') }}
                            </div>
                            <ol class="list-decimal list-inside space-y-2 text-blue-700 dark:text-blue-300">
                                <li>{{ $t('device.qrcodePairingInstructions1') }}</li>
                                <li>{{ $t('device.qrcodePairingInstructions2') }}</li>
                                <li>{{ $t('device.qrcodePairingInstructions3') }}</li>
                                <li>{{ $t('device.qrcodePairingInstructions4') }}</li>
                                <li>{{ $t('device.qrcodePairingInstructions5') }}</li>
                            </ol>
                        </div>
                    </div>

                    <!-- Warning -->
                    <div class="p-4 bg-amber-50 dark:bg-amber-900/20 rounded-lg">
                        <div class="text-sm text-amber-700 dark:text-amber-300">
                            <div class="font-semibold mb-3 flex items-center gap-2 text-base">
                                <i-lucide-circle-alert />
                                {{ $t('device.notes') }}
                            </div>
                            <ul class="list-disc list-inside space-y-1.5">
                                <li>{{ $t('device.qrcodePairingNote1') }}</li>
                                <li>{{ $t('device.qrcodePairingNote2') }}</li>
                                <li>{{ $t('device.qrcodePairingNote3') }}</li>
                                <li>{{ $t('device.qrcodePairingNote4') }}</li>
                            </ul>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </a-modal>
</template>

<style scoped lang="less">
.qrcode-container {
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);

    img {
        display: block;
    }
}

[data-theme='dark'] {
    .qrcode-container {
        background-color: #ffffff;
    }

    .pairing-info {
        background-color: rgba(255, 255, 255, 0.05);
    }
}
</style>
