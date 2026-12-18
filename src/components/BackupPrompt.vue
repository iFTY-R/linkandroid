<script setup lang="ts">
import {computed, onMounted} from 'vue'
import {Dialog} from '../lib/dialog'
import {mapError} from '../lib/error'
import {formatBytes} from '../lib/updater'
import {
    authorizeCleanup,
    backupJobs,
    backupReports,
    backupRules,
    confirmWireless,
    initBackups,
    startBackup,
    stopBackup,
} from '../store/modules/backups'

onMounted(() => initBackups().catch((error) => Dialog.tipError(mapError(error))))

// 多台设备可同时上线。提示随规则一起移除，避免过期的操作命中下一次连接。
const prompts = computed(() =>
    backupRules.value.flatMap((rule) => {
        const job = backupJobs[rule.id]
        return job && ['countdown', 'wireless', 'authorize'].includes(job.state) ? [{rule, job}] : []
    }),
)
</script>

<template>
    <Teleport to="body">
        <aside v-if="prompts.length || backupReports.length" class="backup-prompts" :aria-label="$t('device.backup.title')">
            <section v-for="{rule, job} in prompts" :key="rule.id" class="rounded-lg border p-3 shadow-lg">
                <template v-if="job.state === 'authorize'">
                    <strong
                        >{{ $t('device.backup.authorize') }} ·
                        {{ $t('device.backup.items', {count: job.pending}) }}</strong
                    >
                    <div>{{ $t('device.backup.moveConfirm', {source: rule.source}) }}</div>
                </template>
                <strong v-else
                    >{{ $t('device.backup.' + job.state) }} ·
                    {{ job.state === 'wireless' ? formatBytes(job.bytes ?? 0) : job.seconds + ' s' }}
                </strong>
                <div class="my-2 break-all text-sm">{{ rule.deviceId }} · {{ rule.source }} → {{ rule.target }}</div>
                <div class="flex justify-end gap-2">
                    <a-button size="small" @click="stopBackup(rule.id)">{{ $t('device.backup.skip') }}</a-button>
                    <a-button
                        v-if="job.state === 'authorize'"
                        size="small"
                        status="danger"
                        type="primary"
                        @click="authorizeCleanup(rule.id, job)"
                    >
                        {{ $t('device.backup.move') }}
                    </a-button>
                    <a-button
                        v-else
                        size="small"
                        type="primary"
                        @click="job.state === 'wireless' ? confirmWireless(rule.id) : startBackup(rule.id)"
                    >
                        {{ job.state === 'wireless' ? $t('common.confirm') : $t('device.backup.runNow') }}
                    </a-button>
                </div>
            </section>
            <section
                v-for="(report, index) in backupReports"
                :key="report.id"
                role="status"
                class="rounded-lg border p-3 shadow-lg"
            >
                <div class="flex items-center justify-between gap-2">
                    <strong class="break-all">{{ report.summary }}</strong>
                    <a-button size="mini" @click="backupReports.splice(index, 1)">{{ $t('common.close') }}</a-button>
                </div>
                <div v-for="issue in report.issues" :key="issue.rule.id" class="mt-2 select-text break-all text-sm">
                    <div>{{ issue.rule.source }} → {{ issue.rule.target }}</div>
                    <span>{{ $t('device.backup.' + issue.state) }}</span>
                    <span v-if="issue.detail"> · {{ issue.detail }}</span>
                </div>
            </section>
        </aside>
    </Teleport>
</template>

<style scoped>
.backup-prompts {
    position: fixed;
    z-index: 2000;
    right: 16px;
    bottom: 16px;
    display: grid;
    gap: 8px;
    width: min(380px, 90vw);
    max-height: 75vh;
    overflow-y: auto;
    color: var(--color-text-1);
}
.backup-prompts section {
    background: var(--color-bg-2);
    border-color: var(--color-border-2);
}
</style>
