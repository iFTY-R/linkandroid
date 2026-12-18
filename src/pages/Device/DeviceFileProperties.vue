<script setup lang="ts">
import {onMounted, ref, watch} from 'vue'
import FileExt from '../../components/common/FileExt.vue'
import {mapError} from '../../lib/error'
import type {FileRecord} from './DeviceFileList.vue'

const props = defineProps<{deviceId: string; path: string; file: FileRecord}>()
const emit = defineEmits<{close: []}>()
const confirmButton = ref<HTMLButtonElement>()
const result = ref<number | string>()
const readError = ref<string>()

onMounted(() => confirmButton.value?.focus())

// 只枚举当前目录的直属项目。切换设备、路径或卸载时丢弃上次读取的结果。
watch(
    () => [props.deviceId, props.path, props.file] as const,
    async ([deviceId, path, file], _, onCleanup) => {
        result.value = undefined
        readError.value = undefined
        if (!file.isDirectory && !file.isLink) return
        let active = true
        onCleanup(() => {
            active = false
        })
        try {
            const value = file.isLink
                ? await window.$mapi.adb.fileLinkTarget(deviceId, path)
                : (await window.$mapi.adb.fileList(deviceId, path)).length
            if (active) result.value = value
        } catch (error) {
            if (active) readError.value = String(mapError(error instanceof Error ? error.message : error))
        }
    },
    {immediate: true},
)
</script>

<template>
    <section class="flex h-full min-h-0 flex-col gap-3" :aria-label="$t('device.fileProperties')">
        <div class="min-h-0 flex-1 overflow-auto" tabindex="0">
            <div class="flex items-center gap-3 border-b border-solid border-gray-200 pb-3 dark:border-gray-700">
                <FileExt class="shrink-0" :is-folder="file.isDirectory && !file.isLink" :name="file.name" size="40px" />
                <div class="min-w-0">
                    <div class="text-xs text-gray-500 dark:text-gray-400">{{ $t('device.fileName') }}</div>
                    <div class="select-text whitespace-pre-wrap break-all font-medium">{{ file.name }}</div>
                </div>
            </div>
            <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-3 pt-4">
                <dt>{{ $t('device.filePath') }}</dt>
                <dd class="whitespace-pre-wrap">{{ path }}</dd>
                <dt>{{ $t('device.fileType') }}</dt>
                <dd>{{ file.typeLabel }}</dd>
                <dt>{{ $t('device.filePermissions') }}</dt>
                <dd class="font-mono">
                    {{ file.permissions }}
                    <span v-if="file.restricted"> · {{ $t('device.fileRestricted') }}</span>
                    <span v-else-if="file.readOnly"> · {{ $t('device.fileReadOnlyLabel') }}</span>
                </dd>
                <dt>{{ $t('device.fileModified') }}</dt>
                <dd>{{ file.updateTime }}</dd>
                <template v-if="file.isLink || file.isDirectory">
                    <dt>{{ $t(file.isLink ? 'device.fileLinkTarget' : 'device.fileChildren') }}</dt>
                    <dd role="status" class="whitespace-pre-wrap">
                        <span v-if="readError !== undefined" class="text-red-600">
                            {{ $t(file.isLink ? 'device.fileLinkError' : 'device.fileListError') }}
                            <template v-if="readError && !file.isLink"> · {{ readError }}</template>
                        </span>
                        <template v-else>{{ result ?? $t('common.loading') }}</template>
                    </dd>
                </template>
                <template v-else>
                    <dt>{{ $t('device.fileSize') }}</dt>
                    <dd>
                        {{ file.size }}
                        <span v-if="file.sizeBytes != null"
                            >({{ $t('device.fileBytes', {count: file.sizeBytes}) }})</span
                        >
                    </dd>
                </template>
            </dl>
        </div>
        <div class="flex shrink-0 justify-end">
            <button
                ref="confirmButton"
                type="button"
                class="rounded bg-[rgb(var(--primary-6))] px-5 py-2 text-white hover:bg-[rgb(var(--primary-5))]"
                @click="emit('close')"
            >
                {{ $t('common.confirm') }}
            </button>
        </div>
    </section>
</template>

<style scoped>
dt {
    color: var(--color-text-3);
}
dd {
    overflow-wrap: anywhere;
    user-select: text;
}
</style>
