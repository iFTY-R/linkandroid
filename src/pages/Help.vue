<script setup lang="ts">
import {computed, nextTick, ref, watch} from 'vue'
import {useRouter} from 'vue-router'
import {AppConfig} from '../config'
import type {ConnectionIssue} from '../lib/connectionIssue'
import {mirrorControlsDialog} from '../lib/mirrorControls'
import {openMirrorTutorial} from '../lib/mirrorTutorial'
import {useDeviceStore} from '../store/modules/device'
import DeviceConnectionHelp from './Device/DeviceConnectionHelp.vue'
import DeviceAudioInfo from './Device/DeviceAudioInfo.vue'
import DeviceMirrorDiagnoseDialog from './Device/DeviceMirrorDiagnoseDialog.vue'
import ShortcutReference from './Help/ShortcutReference.vue'

const router = useRouter()
const store = useDeviceStore()
const diagnose = ref<InstanceType<typeof DeviceMirrorDiagnoseDialog>>()
const topics = ['guide', 'connection', 'control', 'keys', 'sound'] as const
type Topic = typeof topics[number]
const questions: Record<'guide' | 'connection', ConnectionIssue[]> = {
    guide: ['usb', 'pair', 'scan', 'connect'],
    connection: ['missing', 'unauthorized', 'offline', 'refused', 'timeout', 'network'],
}
const topic = computed(() => topics.find((key) => key === router.currentRoute.value.query.topic))
const container = ref<HTMLElement>()
// 多台设备时由用户明确选择。记录移除后回到通用说明，避免静默换到另一台。
const selected = ref(store.records.length === 1 ? store.records[0].id : '')
const target = computed(() => store.records.find((item) => item.id === selected.value))
watch(target, (device) => {
    if (!device) selected.value = ''
})
watch(topic, () => container.value?.scrollTo(0, 0), {flush: 'post'})

function back() {
    const previous = router.options.history.state.back
    if (typeof previous === 'string' && previous.startsWith('/')) {
        router.back()
    } else {
        void router.replace(topic.value ? '/help' : '/device')
    }
}

function openDocs() {
    void window.$mapi.app.openExternal(AppConfig.helpUrl)
}

async function tutorial() {
    await router.push('/device')
    await nextTick()
    openMirrorTutorial()
}
</script>

<template>
    <div ref="container" class="h-full overflow-auto">
        <main class="help mx-auto max-w-3xl px-6 py-5">
            <header class="mb-6 flex flex-wrap items-center gap-3">
                <a-button shape="circle" :aria-label="$t('help.back')" @click="back">
                    <template #icon><i-lucide-arrow-left /></template>
                </a-button>
                <h1 class="grow text-2xl font-bold">{{ $t('help.' + (topic || 'title')) }}</h1>
                <a-button v-if="!topic" @click="openDocs">
                    <template #icon><i-lucide-book-open /></template>
                    {{ $t('device.onlineDocs') }}
                </a-button>
            </header>
            <label v-if="store.records.length" class="mb-4 flex flex-wrap items-center gap-3">
                {{ $t('help.target') }}
                <select v-model="selected" class="min-w-0 max-w-full rounded px-3 py-2">
                    <option value="">{{ $t('help.general') }}</option>
                    <option v-for="device in store.records" :key="device.id" :value="device.id">
                        {{ device.name && device.name !== device.id ? device.name + ' · ' : '' }}{{ device.id }}
                    </option>
                </select>
            </label>
            <nav v-if="!topic" class="grid gap-2">
                <router-link v-for="key in topics" :key="key" :to="{path: '/help', query: {topic: key}}" class="topic">
                    <i-lucide-cable v-if="key === 'guide'" />
                    <i-lucide-wifi v-else-if="key === 'connection'" />
                    <i-lucide-mouse-pointer-click v-else-if="key === 'control'" />
                    <i-lucide-keyboard v-else-if="key === 'keys'" />
                    <i-lucide-volume-2 v-else />
                    <span class="grow">
                        <strong>{{ $t('help.' + key) }}</strong>
                        <span class="mt-1 block text-xs text-[var(--color-text-3)]">{{ $t('help.' + key + 'Hint') }}</span>
                    </span>
                    <i-lucide-chevron-right />
                </router-link>
            </nav>
            <template v-if="topic === 'guide' || topic === 'connection'">
                <details v-for="issue in questions[topic]" :key="issue" class="question">
                    <summary>{{ $t('help.' + issue) }}</summary>
                    <DeviceConnectionHelp :issue="issue" :model="target?.raw?.model" :target="target?.id" expanded />
                </details>
                <details v-if="topic === 'connection'" class="question">
                    <summary>{{ $t('help.multi') }}</summary>
                    <p>{{ $t('help.multiSteps') }}</p>
                    <router-link class="text-link" to="/device">{{ $t('nav.device') }}</router-link>
                </details>
            </template>
            <template v-else-if="topic === 'control'">
                <details class="question">
                    <summary>{{ $t('help.touch') }}</summary>
                    <p>{{ $t('help.touchSteps') }}</p>
                    <DeviceConnectionHelp issue="usb" :model="target?.raw?.model" :target="target?.id" expanded />
                </details>
                <details class="question">
                    <summary>{{ $t('help.focus') }}</summary>
                    <p>{{ $t('help.focusSteps') }}</p>
                    <router-link class="text-link" to="/help?topic=keys">{{ $t('help.keys') }}</router-link>
                </details>
                <details class="question">
                    <summary>{{ $t('help.hold') }}</summary>
                    <p>{{ $t('help.holdSteps') }}</p>
                    <router-link class="text-link" to="/setting?section=shortcut">{{ $t('help.edit') }}</router-link>
                </details>
            </template>
            <ShortcutReference v-else-if="topic === 'keys'" :device="target" />
            <DeviceAudioInfo
                v-else-if="topic === 'sound'"
                :mirror-sound="target?.setting?.mirrorSound || ''"
                :scrcpy-args="target?.setting?.scrcpyArgs || ''"
                :source="target?.setting?.mirrorAudioSource"
            />
            <footer class="mt-5 flex flex-wrap gap-3">
                <a-button v-if="!topic || topic === 'connection' || topic === 'guide'" @click="diagnose?.toggleDialog(true)">
                    {{ $t('device.diagnose') }}
                </a-button>
                <a-button v-if="!topic || topic === 'guide' || topic === 'control'" @click="tutorial">
                    {{ $t('help.tutorial') }}
                </a-button>
                <a-button
                    v-if="(topic === 'control' || topic === 'keys') && target?.runtime?.mirrorController?.controls"
                    @click="mirrorControlsDialog?.toggleDialog(true, target)"
                >
                    {{ $t('device.control.title') }}
                </a-button>
                <router-link v-if="topic" class="text-link self-center" to="/help" replace>{{ $t('help.index') }}</router-link>
            </footer>
            <DeviceMirrorDiagnoseDialog ref="diagnose" />
        </main>
    </div>
</template>

<style scoped>
.help {
    color: var(--color-text-1);
    overflow-wrap: anywhere;
}
select, .topic {
    background: var(--color-bg-2);
    border: 1px solid var(--color-border-2);
}
.topic {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 1rem;
    border-radius: 8px;
    color: inherit;
}
.topic:hover, .topic:focus-visible {
    border-color: rgb(var(--primary-6));
}
.topic svg {
    color: rgb(var(--primary-6));
    font-size: 18px;
    flex-shrink: 0;
}
.question {
    border-bottom: 1px solid var(--color-border-2);
    padding: 0.9rem 0;
}
summary {
    cursor: pointer;
    font-weight: 500;
}
.question p {
    margin: 0.75rem 0;
    line-height: 1.75;
    color: var(--color-text-2);
}
</style>
