<script setup lang="ts">
import {computed} from 'vue'
import {audioOptions, audioRoute} from '../../lib/mirrorAudio'
import {ShellUtil} from '../../lib/util'
import {useSettingStore} from '../../store/modules/setting'
import BluetoothAudio from './bluetooth/BluetoothAudio.vue'

const props = defineProps<{mirrorSound: string; scrcpyArgs: string; source?: string}>()
const settings = useSettingStore()
const defaultSound = settings.configGet('Device.mirrorSound', 'no')
const defaultArgs = settings.configGet('Device.scrcpyArgs', '')

// 与 buildMirrorArgs 的顺序一致。音源是单值选项，禁用转发或播放的开关则一直有效。
const route = computed(() => {
    const globalArgs = ShellUtil.parseArgs(String(defaultArgs.value || ''))
    const localArgs = ShellUtil.parseArgs(props.scrcpyArgs || '')
    const args = [...globalArgs, ...localArgs]
    const enabled = (props.mirrorSound || defaultSound.value) !== 'no'
    return audioRoute([...audioOptions(enabled, props.source || '', args), ...args])
})
</script>

<template>
    <details class="mb-3 text-xs leading-5 text-[var(--color-text-2)] [overflow-wrap:anywhere]">
        <summary class="cursor-pointer">
            <span aria-live="polite">{{ $t('device.audio.next', {route}) }}</span>
            <span class="ml-2 text-[rgb(var(--primary-6))]">{{ $t('device.audio.help') }}</span>
        </summary>
        <p class="mt-1">{{ $t('device.audio.priority') }}</p>
        <ol class="mt-1 list-decimal pl-5">
            <li>{{ $t('device.audio.android') }}</li>
            <li>{{ $t('device.audio.retry') }}</li>
            <li>{{ $t('device.audio.check') }}</li>
        </ol>
    </details>
    <BluetoothAudio />
</template>
