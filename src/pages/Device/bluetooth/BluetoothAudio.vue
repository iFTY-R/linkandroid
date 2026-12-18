<script setup lang="ts">
import {computed, onBeforeUnmount} from 'vue'
import {t} from '../../../lang'
import type {BluetoothCandidate} from '../../../../electron/mapi/bluetooth/render'
import {devices, notice, panelVisibility, phase, run, selected, service, stop, target} from './session'

const panel = Symbol()
const windows = window.$mapi.app.isPlatform('win')
const busy = computed(() => phase.value !== 'idle' && phase.value !== 'connected')
const status = computed(() => {
    const key = phase.value === 'idle' ? notice.value : phase.value
    return key ? t('bluetoothAudio.' + key, {name: target.value?.name || target.value?.id || ''}) : ''
})

// Windows 音源的 ID 带接口 GUID。优先显示设备地址，避免同名手机展示相同 GUID 后缀。
function label(item: BluetoothCandidate) {
    const identity = item.id.match(/dev_([\da-f]{12})/i)?.[1] || item.id
    return [item.name, identity, t(item.paired ? 'bluetoothAudio.source' : 'bluetoothAudio.nearby')].filter(Boolean).join(' · ')
}

function toggle(event: Event) {
    panelVisibility(panel, (event.currentTarget as HTMLDetailsElement).open)
}

const openSettings = () => window.$mapi.app.openExternal('ms-settings:bluetooth')

onBeforeUnmount(() => panelVisibility(panel, false))
</script>

<template>
    <details v-if="windows" class="mb-3 text-xs leading-5 text-[var(--color-text-2)] [overflow-wrap:anywhere]" @toggle="toggle">
        <summary class="cursor-pointer">
            <span class="font-medium text-[rgb(var(--primary-6))]">{{ $t('bluetoothAudio.title') }}</span>
            <span v-if="phase === 'connected'" class="ml-2">{{ target?.name || target?.id }}</span>
        </summary>
        <div class="mt-2 flex flex-col gap-2">
            <p>{{ $t('bluetoothAudio.description') }}</p>
            <div v-if="status" role="status" aria-live="polite">
                <icon-loading v-if="busy" class="mr-1 animate-spin" />
                {{ status }}
            </div>
            <a-select
                v-if="devices.length"
                v-model="selected"
                :disabled="phase !== 'idle'"
                :placeholder="$t('bluetoothAudio.select')"
                :aria-label="$t('bluetoothAudio.select')"
                @change="notice = ''"
            >
                <a-option v-for="item in devices" :key="item.id" :value="item.id" :title="item.id">
                    {{ label(item) }}
                </a-option>
            </a-select>
            <div class="flex flex-wrap items-center gap-2">
                <a-button v-if="phase === 'connected'" size="small" @click="stop">
                    {{ $t('bluetoothAudio.stop') }}
                </a-button>
                <a-button v-else-if="busy" size="small" @click="stop">{{ $t('common.cancel') }}</a-button>
                <template v-else-if="notice !== 'unsupported'">
                    <a-button v-if="target" type="primary" size="small" @click="run(target.paired ? 'open' : 'pair')">
                        {{ $t(target.paired ? 'bluetoothAudio.start' : 'bluetoothAudio.pairAction') }}
                    </a-button>
                    <a-button size="small" @click="run('scan')">{{ $t('bluetoothAudio.rescan') }}</a-button>
                    <a-button size="small" type="text" @click="openSettings">
                        {{ $t('bluetoothAudio.settings') }}
                    </a-button>
                </template>
            </div>
            <details>
                <summary class="cursor-pointer">{{ $t('bluetoothAudio.help') }}</summary>
                <ul class="mt-1 list-disc space-y-1 pl-5">
                    <li v-for="key in ['repair', 'lag', 'silent', 'services']" :key="key">{{ $t('bluetoothAudio.' + key) }}</li>
                </ul>
                <p v-if="service" class="mt-1">{{ $t('bluetoothAudio.' + (service === 'stopped' ? 'serviceStopped' : service)) }}</p>
            </details>
        </div>
    </details>
    <p v-else class="mb-3 text-xs text-[var(--color-text-2)]">{{ $t('bluetoothAudio.unsupported') }}</p>
</template>
