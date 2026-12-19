<script setup lang="ts">
import {nextTick, onBeforeUnmount, onMounted, ref, watch} from 'vue'
import {useRouter} from 'vue-router'
import SettingAbout from '../components/Setting/SettingAbout.vue'
import SettingBasic from '../components/Setting/SettingBasic.vue'
import SettingCli from '../components/Setting/SettingCli.vue'
import SettingPython from '../components/Setting/SettingPython.vue'
import SettingShortcut from '../components/Setting/SettingShortcut.vue'
import {t} from '../lang'
import ModelSetting from '../module/Model/ModelSetting.vue'

import {testActionSet, testActionUnset} from '../utils/test'
import IconBot from '~icons/lucide/bot'
import IconCode from '~icons/lucide/code'
import IconKeyboard from '~icons/lucide/keyboard'
import IconPackage from '~icons/lucide/package'
import IconSettings from '~icons/lucide/settings'
import IconUser from '~icons/lucide/user'

const router = useRouter()
const activeTab = ref(router.currentRoute.value.query.section === 'shortcut' ? 'shortcut' : 'basic')
// 缓存范围只覆盖本次设置页。再次切换页签保留输入，退出设置时释放订阅和预览。
const visited = ref(new Set([activeTab.value]))
const scrollArea = ref<HTMLElement>()
// 各页签共用右侧滚动区，切换后从标题开始，避免沿用上一页的滚动位置。
watch(activeTab, (key) => {
    visited.value.add(key)
    scrollArea.value?.scrollTo(0, 0)
})

// 处理从其他窗口或当前页面再次直达快捷键、连接设置的情况。
async function openSection(section: unknown) {
    if (section === 'shortcut') activeTab.value = 'shortcut'
    if (section !== 'connection') return
    activeTab.value = 'basic'
    await nextTick()
    if (activeTab.value === 'basic') {
        scrollArea.value?.querySelector('#connectionSettings')?.scrollIntoView({block: 'start'})
    }
}
watch(() => router.currentRoute.value.query.section, openSection)

// 由导航进入时回到原页面，直接打开设置时回到设备列表。
function closeSettings() {
    const previous = router.options.history.state.back
    if (typeof previous === 'string' && previous.startsWith('/') && !previous.startsWith('/setting')) {
        router.back()
    } else {
        void router.replace('/device')
    }
}

interface SettingTab {
    key: string
    labelKey: string
    icon: any
}

const tabs: SettingTab[] = [
    {key: 'basic', labelKey: 'page.setting.basic', icon: IconSettings},
    {key: 'model', labelKey: 'page.setting.model', icon: IconBot},
    {key: 'python', labelKey: 'setting.python.tab', icon: IconPackage},
    {key: 'shortcut', labelKey: 'page.setting.shortcut', icon: IconKeyboard},
    {key: 'cli', labelKey: 'page.setting.cli', icon: IconCode},
    {key: 'about', labelKey: 'page.setting.about', icon: IconUser},
]

const doSelectTab = (key: string) => {
    activeTab.value = key
}

onMounted(() => {
    void openSection(router.currentRoute.value.query.section)
    testActionSet('setting.ready', async () => {})
    for (const tab of tabs) {
        testActionSet('setting.tab.' + tab.key, async () => {
            doSelectTab(tab.key)
            await nextTick()
        })
    }
    testActionSet('setting-about.prepare', async () => {
        activeTab.value = 'about'
        await nextTick()
    })
})

onBeforeUnmount(() => {
    testActionUnset('setting.ready')
    for (const tab of tabs) testActionUnset('setting.tab.' + tab.key)
    testActionUnset('setting-about.prepare')
})
</script>

<style lang="less" scoped>
.setting-tab {
    color: var(--color-text);

    &:hover {
        background-color: rgba(0, 0, 0, 0.04);
    }
}

.tab-active {
    background-color: var(--color-bg-page-nav-active);
    color: var(--color-text-page-nav-active);

    &:hover {
        background-color: var(--color-bg-page-nav-active);
    }
}

[data-theme='dark'] {
    .setting-tab:hover {
        background-color: rgba(255, 255, 255, 0.06);
    }
}
</style>

<template>
    <div class="flex select-none" style="height: calc(100vh - var(--window-header-height))">
        <div class="flex flex-col w-48 flex-shrink-0 border-r border-solid border-gray-100 dark:border-gray-800">
            <div class="p-6 overflow-y-auto flex-grow" role="tablist" aria-orientation="vertical">
                <div
                    v-for="tab in tabs"
                    :key="tab.key"
                    class="setting-tab p-2 rounded-lg mb-4 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--primary-6))]"
                    :class="activeTab === tab.key ? 'tab-active' : ''"
                    :data-testid="`setting-tab-${tab.key}`"
                    role="tab"
                    tabindex="0"
                    :aria-selected="activeTab === tab.key"
                    @click="doSelectTab(tab.key)"
                    @keydown.enter.prevent="doSelectTab(tab.key)"
                    @keydown.space.prevent="doSelectTab(tab.key)"
                >
                    <div class="text-base flex items-center gap-2 whitespace-nowrap">
                        <component :is="tab.icon" aria-hidden="true" />
                        {{ t(tab.labelKey) }}
                    </div>
                </div>
            </div>
            <div class="p-4">
                <a-button id="closeSettings" long @click="closeSettings">
                    <template #icon><i-lucide-x /></template>
                    {{ t('setting.closeSettings') }}
                </a-button>
            </div>
        </div>
        <div id="settingScroll" ref="scrollArea" class="flex-grow min-w-0 overflow-y-auto">
            <div v-if="visited.has('basic')" v-show="activeTab === 'basic'">
                <div class="p-6">
                    <div class="text-3xl font-bold mb-6 flex items-center gap-2">
                        <i-lucide-settings class="text-3xl" />
                        <span>{{ t('page.setting.basic') }}</span>
                    </div>
                    <SettingBasic />
                </div>
            </div>
            <!-- 模型页内的供应商列表和配置区各自滚动，沿用设置内容区的高度。 -->
            <ModelSetting v-if="visited.has('model')" v-show="activeTab === 'model'" />
            <div v-if="visited.has('python')" v-show="activeTab === 'python'">
                <div class="p-6">
                    <div class="text-3xl font-bold mb-6 flex items-center gap-2">
                        <i-lucide-package class="text-3xl" />
                        <span>{{ t('setting.python.tab') }}</span>
                    </div>
                    <SettingPython />
                </div>
            </div>
            <div v-if="visited.has('shortcut')" v-show="activeTab === 'shortcut'">
                <div class="p-6">
                    <div class="text-3xl font-bold mb-6 flex items-center gap-2">
                        <i-lucide-keyboard class="text-3xl" />
                        <span>{{ t('page.setting.shortcut') }}</span>
                    </div>
                    <SettingShortcut />
                </div>
            </div>
            <div v-if="visited.has('cli')" v-show="activeTab === 'cli'">
                <div class="p-6">
                    <div class="text-3xl font-bold mb-6 flex items-center gap-2">
                        <i-lucide-code class="text-3xl" />
                        <span>{{ t('page.setting.cli') }}</span>
                    </div>
                    <SettingCli />
                </div>
            </div>
            <div v-if="visited.has('about')" v-show="activeTab === 'about'">
                <div class="p-6">
                    <div class="text-3xl font-bold mb-6 flex items-center gap-2">
                        <i-lucide-user class="text-3xl" />
                        <span>{{ t('page.setting.about') }}</span>
                    </div>
                    <SettingAbout />
                </div>
            </div>
        </div>
    </div>
</template>
