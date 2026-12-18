<script setup lang="ts">
import {EnumDeviceStatus} from '../../types/Device'

interface Props {
    status: EnumDeviceStatus | null
    unauthorized?: boolean
}

const props = defineProps<Props>()
</script>

<template>
    <span class="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium">
        <span
            class="h-1.5 w-1.5 rounded-full"
            :class="{
                'bg-amber-500': props.unauthorized || props.status === EnumDeviceStatus.WAIT_CONNECTING,
                'bg-emerald-500': props.status === EnumDeviceStatus.CONNECTED,
                'bg-gray-400': !props.unauthorized && props.status === EnumDeviceStatus.DISCONNECTED,
            }"
        ></span>
        <span v-if="props.unauthorized">{{ $t('device.awaitingApproval') }}</span>
        <span v-else-if="props.status === EnumDeviceStatus.WAIT_CONNECTING">{{ $t('device.statusConnecting') }}</span>
        <span v-else-if="props.status === EnumDeviceStatus.CONNECTED">{{ $t('device.statusConnected') }}</span>
        <span v-else-if="props.status === EnumDeviceStatus.DISCONNECTED">{{ $t('device.statusDisconnected') }}</span>
    </span>
</template>
