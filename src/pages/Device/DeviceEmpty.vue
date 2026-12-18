<script setup lang="ts">
import {AppConfig} from '../../config'
import DeviceConnectionHelp from './DeviceConnectionHelp.vue'

defineEmits<{pair: []; connect: []}>()

const doHelp = () => {
    window.$mapi.app.openExternal(AppConfig.helpUrl)
}
</script>

<template>
    <div class="py-4 lg:py-10">
        <div class="text-center">
            <img alt="" class="h-20 lg:h-32 m-auto opacity-50" src="./../../assets/image/device-empty.svg" />
        </div>
        <div role="status" class="mt-4 lg:mt-6 text-center text-lg text-gray-600 dark:text-gray-300">
            <div>{{ $t('device.startConnection') }}</div>
        </div>
        <div class="mt-2 px-4 text-center text-sm text-[var(--color-text-2)]">{{ $t('device.usbStart') }}</div>
        <div class="mt-5 flex flex-wrap justify-center gap-3">
            <a-button type="primary" @click="$emit('pair')">
                <template #icon><i-lucide-qr-code /></template>
                {{ $t('device.wirelessPairing') }}
            </a-button>
            <a-button @click="$emit('connect')">
                <template #icon><i-lucide-link /></template>
                {{ $t('device.connectNetwork') }}
            </a-button>
        </div>
        <div class="mx-auto mt-4 max-w-lg px-4">
            <DeviceConnectionHelp issue="usb" class="[&>button]:mx-auto [&>button]:text-sm" />
            <div class="pt-3 text-center text-xs">
                {{ $t('device.seeMoreDocs') }}
                <button type="button" class="text-link inline-flex items-center gap-1" @click="doHelp">
                    <i-lucide-book-open />
                    {{ $t('device.onlineDocs') }}
                </button>
            </div>
        </div>
    </div>
</template>

<style scoped></style>
