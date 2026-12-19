<script setup lang="ts">
import {computed, ref} from 'vue'
import {useRouter} from 'vue-router'
import IconDevice from '~icons/lucide/smartphone'
import IconAi from '~icons/lucide/bot'
import IconTask from '~icons/lucide/workflow'
import IconSetting from '~icons/lucide/settings'
import IconHelp from '~icons/lucide/circle-question-mark'

const items = [
    {path: '/device', label: 'nav.device', icon: IconDevice},
    {path: '/ai', label: 'nav.ai', icon: IconAi},
    {path: '/task', label: 'nav.task', icon: IconTask},
    {path: '/setting', label: 'nav.setting', icon: IconSetting},
    {path: '/help', label: 'help.title', icon: IconHelp},
]
const router = useRouter()
const pending = ref('')
const highlighted = computed(() => pending.value || router.currentRoute.value.path)
let navigation = 0

// 在路由模块加载时先反馈点击。连续切换时，只有最后一次请求可以恢复实际路由高亮。
async function select(path: string) {
    const request = ++navigation
    pending.value = path
    try {
        await router.push(path)
    } finally {
        if (request === navigation) pending.value = ''
    }
}
</script>

<template>
    <nav class="flex flex-col h-full pt-2 border-r border-gray-200 dark:border-gray-800">
        <button
            v-for="item in items"
            :key="item.path"
            type="button"
            class="page-nav-item block text-center py-3"
            :class="{active: highlighted === item.path, 'mt-auto': item.path === '/help'}"
            :aria-current="$route.path === item.path ? 'page' : undefined"
            @click="select(item.path)"
        >
            <span class="flex justify-center"><component :is="item.icon" class="text-xl" /></span>
            <span class="block text-sm">{{ $t(item.label) }}</span>
        </button>
    </nav>
</template>
