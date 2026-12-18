<template>
    <details class="wireless-guide text-sm">
        <summary class="cursor-pointer">{{ $t('device.wifi.guide') }}</summary>
        <p class="mt-2">{{ $t('device.wifi.network') }}</p>
        <p class="mt-2">{{ $t('device.wifi.pair') }}</p>
        <p class="mt-2">{{ $t('device.wifi.usb') }}</p>
    </details>
</template>

<style scoped>
.wireless-guide {
    color: var(--color-text-2);
    line-height: 1.6;
}
summary {
    color: rgb(var(--primary-6));
}
</style>
