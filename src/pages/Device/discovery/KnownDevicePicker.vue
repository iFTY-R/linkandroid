<script setup lang="ts">
import {t} from '../../../lang'
import {enabled, failed, found, hasTargets, refreshKnownDevices, saveDiscovery, saving, searching} from './knownDevices'

const emit = defineEmits<{select: [address: string]}>()
</script>

<template>
    <div class="mb-3">
        <div class="flex items-center justify-between gap-2">
            <label class="flex items-center gap-2">
                <a-switch
                    id="wifiDiscoverKnown"
                    :aria-label="t('discovery.label')"
                    :model-value="enabled"
                    :disabled="saving"
                    @change="saveDiscovery($event === true)"
                />
                {{ t('discovery.label') }}
            </label>
            <a-button v-if="hasTargets" type="text" size="small" :loading="searching" @click="refreshKnownDevices">
                {{ t('common.refresh') }}
            </a-button>
        </div>
        <div v-if="enabled" class="mt-2 max-h-36 overflow-auto">
            <div v-if="!found.length" role="status" class="text-xs text-gray-500">
                {{ t(searching ? 'discovery.searching' : failed ? 'discovery.failed' : 'discovery.empty') }}
            </div>
            <button
                v-for="item in found"
                :key="item.address"
                class="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-fill-2"
                type="button"
                @click="emit('select', item.address)"
            >
                <span class="min-w-0 flex-1 truncate">{{ item.name }}</span>
                <span>{{ item.address }}</span>
            </button>
        </div>
    </div>
</template>
