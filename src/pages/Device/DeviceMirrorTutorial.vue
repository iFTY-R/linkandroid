<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, ref, watch} from 'vue'
import {setTutorialProgress, showFirstConnection, tutorialPage, tutorialReplay} from '../../lib/mirrorTutorial'

const props = defineProps<{online: boolean}>()
const panel = ref<HTMLElement>()
const mapping = computed(() => tutorialPage.value === 'mapping')
let mounted = true

/** 设备列表只剩一个可操作预览时归还键盘焦点，多台并存时由用户选择目标。 */
function closeTutorial(result: 'skipped' | 'done') {
    const previews = panel.value?.closest('.pb-device-container')?.querySelectorAll<HTMLElement>('[data-mirror-preview]')
    setTutorialProgress(result)
    if (previews?.length === 1) previews[0].focus({preventScroll: true})
}

// 设备页内联展示，连接确认、正在运行的投屏和设备卡操作都可以继续。
watch(() => props.online, (online) => {
    if (online && window.$mapi.app.platformName() === 'win') {
        void showFirstConnection(() => mounted && props.online)
    } else if (!tutorialReplay.value) {
        tutorialPage.value = undefined
    }
}, {immediate: true})

watch(tutorialReplay, async (replay) => {
    if (!replay) return
    await nextTick()
    panel.value?.scrollIntoView({block: 'nearest'})
}, {immediate: true})

onBeforeUnmount(() => {
    mounted = false
    tutorialPage.value = undefined
    tutorialReplay.value = false
})
</script>

<template>
    <section v-if="tutorialPage" ref="panel" class="tutorial mb-3" :aria-label="$t('device.tour.title')">
        <div class="illustration" aria-hidden="true">
            <div class="screen">
                <i-lucide-volume-2 />
                <i-lucide-keyboard :class="{highlight: mapping}" />
                <i-lucide-panels-top-left :class="{highlight: !mapping}" />
                <div v-if="mapping" class="binding"><kbd>A</kbd><i-lucide-arrow-right /><i-lucide-crosshair /></div>
                <div v-else class="layouts"><i-lucide-panel-left /><i-lucide-panel-right /><i-lucide-maximize /></div>
            </div>
        </div>
        <div class="min-w-0" aria-live="polite">
            <div class="flex flex-wrap items-center gap-2 font-medium">
                <span class="text-xs text-gray-500">{{ mapping ? '2 / 2' : '1 / 2' }}</span>
                {{ $t(mapping ? 'device.control.mapping' : 'device.windowMode.title') }}
            </div>
            <p class="mt-1 text-xs leading-relaxed">{{ $t(mapping ? 'device.tour.mapping' : 'device.tour.window') }}</p>
            <div class="mt-2 flex flex-wrap gap-2">
                <a-button v-if="mapping" size="small" @click="setTutorialProgress('window')">
                    {{ $t('device.tour.back') }}
                </a-button>
                <a-button size="small" type="primary" @click="mapping ? closeTutorial('done') : setTutorialProgress('mapping')">
                    {{ $t(mapping ? 'device.tour.finish' : 'device.tour.next') }}
                </a-button>
                <a-button size="small" type="text" @click="closeTutorial('skipped')">
                    {{ $t('device.tour.skip') }}
                </a-button>
            </div>
        </div>
    </section>
</template>

<style scoped>
.tutorial {
    display: flex;
    align-items: center;
    gap: 16px;
    border-radius: 8px;
    padding: 12px 16px;
    background: var(--color-fill-1);
    color: var(--color-text-1);
}
.tutorial p {
    color: var(--color-text-2);
}
.screen {
    display: grid;
    grid-template-columns: repeat(3, 26px);
    gap: 6px;
    padding: 6px;
    background: var(--color-bg-2);
    border: 1px solid var(--color-border-3);
    border-radius: 10px;
    color: var(--color-text-3);
}
.screen > svg {
    width: 26px;
    height: 26px;
    padding: 4px;
    box-sizing: border-box;
    border-radius: 5px;
}
.highlight {
    color: white;
    background: rgb(var(--primary-6));
}
.layouts, .binding {
    grid-column: 1 / -1;
    display: flex;
    justify-content: space-around;
    align-items: center;
    height: 36px;
    font-size: 18px;
    color: rgb(var(--primary-6));
    background: rgb(var(--primary-1));
    border-radius: 5px;
}
kbd {
    font-size: 14px;
    padding: 0 4px;
    border: 1px solid currentColor;
    border-radius: 4px;
}
</style>
