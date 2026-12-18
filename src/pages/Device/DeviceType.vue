<script setup lang="ts">
import {EnumDeviceType} from '../../types/Device'
import {computed} from 'vue'
import {t} from '../../lang'

interface Props {
    type: EnumDeviceType | null
}

const tipText = computed(() => {
    return props.type === EnumDeviceType.WIFI ? t('device.typeWifi') : t('device.typeUsb')
})

const props = defineProps<Props>()
</script>

<template>
    <a-tooltip :content="tipText">
        <div class="inline-flex shrink-0 items-center gap-1">
            <i-mdi-usb v-if="props.type === EnumDeviceType.USB" />
            <i-mdi-wifi v-else-if="props.type === EnumDeviceType.WIFI" />
            <span>{{ type === EnumDeviceType.USB ? 'USB' : 'Wi-Fi' }}</span>
        </div>
    </a-tooltip>
</template>
