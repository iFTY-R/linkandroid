<script setup lang="ts">
import {t} from '../../../lang'
import {enabled, saving, saveDiscovery} from '../../../pages/Device/discovery/knownDevices'
</script>

<template>
    <a-form-item :label="t('discovery.label')">
        <div class="flex flex-wrap items-center gap-2">
            <a-switch
                id="discoverKnown"
                :aria-label="t('discovery.label')"
                :model-value="enabled"
                :disabled="saving"
                @change="saveDiscovery($event === true)"
            />
            <div class="text-xs text-gray-500">{{ t('discovery.tip') }}</div>
        </div>
    </a-form-item>
</template>
