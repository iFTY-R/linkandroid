<script setup lang="ts">
import {onBeforeUnmount, onMounted, ref} from 'vue'
import {t} from '../../lang'
import {mapError} from '../../lib/error'

const props = defineProps<{deviceId: string; path: string; name: string; size: string}>()
const emit = defineEmits<{close: []; download: []}>()

const closeButton = ref<HTMLButtonElement>()
const controller = new AbortController()
const loading = ref(true)
const message = ref('')
const text = ref('')
const truncated = ref(false)
const mediaUrl = ref('')
const mediaTypes: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    avif: 'image/avif',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    webm: 'video/webm',
    ogv: 'video/ogg',
    mov: 'video/quicktime',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    opus: 'audio/ogg',
    flac: 'audio/flac',
    aac: 'audio/aac',
}
const extension = props.name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() || ''
const mediaType = Object.hasOwn(mediaTypes, extension) ? mediaTypes[extension] : ''

function releaseMedia() {
    if (!mediaUrl.value) return
    URL.revokeObjectURL(mediaUrl.value)
    mediaUrl.value = ''
}

function unsupported() {
    if (controller.signal.aborted) return
    releaseMedia()
    message.value = t('device.filePreviewUnsupported')
}

/** 只将前 256 KiB 送入文本控件。截断时保留末尾未完整的 UTF-8 字符，避免误判为二进制。 */
function previewText(bytes: Uint8Array) {
    const limit = 256 * 1024
    const partial = bytes.length > limit
    const sample = bytes.subarray(0, limit)
    if (sample.some((byte) => byte < 32 && byte !== 9 && byte !== 10 && byte !== 13)) return unsupported()
    try {
        text.value = new TextDecoder('utf-8', {fatal: true}).decode(sample, {stream: partial})
        truncated.value = partial
    } catch {
        unsupported()
    }
}

// 父级按设备和路径重建组件，每次挂载只读一次，切换后忽略迟到的结果。
onMounted(async () => {
    closeButton.value?.focus()
    const {signal} = controller
    try {
        const {bytes} = await window.$mapi.adb.filePreview(props.deviceId, props.path, {signal})
        if (signal.aborted) return
        if (!bytes.length) {
            message.value = t('device.filePreviewEmpty')
        } else if (mediaType) {
            mediaUrl.value = URL.createObjectURL(new Blob([bytes.slice()], {type: mediaType}))
        } else {
            previewText(bytes)
        }
    } catch (error) {
        if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) return
        const reason = error instanceof Error ? error.message : String(error)
        if (reason === 'FilePreviewTooLarge') message.value = t('device.filePreviewTooLarge')
        else if (reason === 'FilePreviewSizeMismatch') message.value = t('device.filePreviewChanged')
        else if (reason === 'FilePreviewNotRegular') message.value = t('device.filePreviewNotRegular')
        else message.value = mapError(reason)
    } finally {
        if (!signal.aborted) loading.value = false
    }
})

onBeforeUnmount(() => {
    controller.abort()
    releaseMedia()
})
</script>

<template>
    <div class="flex h-full min-h-0 flex-col gap-3">
        <div class="flex shrink-0 items-center gap-3">
            <button
                ref="closeButton"
                type="button"
                class="flex h-8 shrink-0 items-center gap-1 rounded px-2 hover:bg-gray-100 dark:hover:bg-gray-700"
                @click="emit('close')"
            >
                <i-lucide-chevron-left />
                {{ $t('common.close') }}
            </button>
            <div class="min-w-0 flex-1 truncate font-medium" :title="path">{{ name }}</div>
            <span class="shrink-0 text-xs text-gray-500 dark:text-gray-400">{{ size }}</span>
            <a-button type="primary" @click="emit('download')">
                <template #icon><i-lucide-download /></template>
                {{ $t('common.download') }}
            </a-button>
        </div>
        <div
            class="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded bg-gray-50 dark:bg-gray-900"
        >
            <div v-if="loading || message" role="status" class="max-w-full break-all p-4 text-center">
                {{ loading ? $t('common.loadingDots') : message }}
            </div>
            <img
                v-else-if="mediaType.startsWith('image/')"
                :src="mediaUrl"
                :alt="name"
                class="max-h-full max-w-full object-contain"
                @error="unsupported"
            />
            <video
                v-else-if="mediaType.startsWith('video/')"
                :src="mediaUrl"
                :aria-label="name"
                controls
                tabindex="0"
                class="max-h-full max-w-full"
                @error="unsupported"
            />
            <audio
                v-else-if="mediaType.startsWith('audio/')"
                :src="mediaUrl"
                :aria-label="name"
                controls
                tabindex="0"
                class="w-full max-w-lg"
                @error="unsupported"
            />
            <pre
                v-else
                tabindex="0"
                class="m-0 h-full w-full select-text overflow-auto whitespace-pre-wrap break-all p-4 font-mono text-sm"
                >{{ text }}</pre>
        </div>
        <div v-if="truncated" class="shrink-0 text-xs text-gray-500 dark:text-gray-400" role="status">
            {{ $t('device.filePreviewTruncated') }}
        </div>
    </div>
</template>
