<script setup lang="ts">
import {computed, ref, watch} from 'vue'
import {t} from '../../lang'
import type {ConnectionIssue} from '../../lib/connectionIssue'

const props = defineProps<{
    issue: ConnectionIssue
    model?: string
    target?: string
    expanded?: boolean
}>()

// 仅识别明确品牌与常见机型前缀，数字序列号和 IP 地址不能可靠判断品牌。
const brands = [
    {id: 'google', match: /\b(google|pixel|nexus)\b/i, build: 'build', menu: 'system'},
    {id: 'htc', match: /\bhtc\b/i, build: 'htcBuild', menu: 'direct'},
    {id: 'oppo', match: /\boppo\b/i, build: 'build', menu: 'more'},
    {id: 'vivo', match: /\b(vivo|iqoo)\b/i, build: 'vivoBuild', menu: 'more'},
    {id: 'huawei', match: /华为|\bhuawei\b/i, build: 'build', menu: 'updates'},
    {id: 'lenovo', match: /联想|\blenovo\b/i, build: 'lenovoBuild', menu: 'system'},
    {id: 'meizu', match: /魅族|\bmeizu\b/i, build: 'meizuBuild', menu: 'accessibility'},
    {id: 'samsung', match: /三星|\b(samsung|galaxy|sm-[a-z]\d{3}\w*)\b/i, build: 'samsungBuild', menu: 'direct'},
    {id: 'sony', match: /索尼|\b(sony|xperia|xq-[a-z]{2}\d{2})\b/i, build: 'sonyBuild', menu: 'system'},
    {id: 'xiaomi', match: /小米|红米|\b(xiaomi|redmi|poco|mi\s*\d+\w*)\b/i, build: 'xiaomiBuild', menu: 'more'},
    {id: 'oneplus', match: /一加|\bone\s*plus\b/i, build: 'build', menu: 'system'},
    {id: 'realme', match: /真我|\b(realme|rmx\d{4})\b/i, build: 'realmeBuild', menu: 'more'},
]
const generic = {id: 'generic', build: 'build', menu: 'system'}
const options = [generic, ...brands]
const expanded = ref(props.expanded === true)
const manual = ref('')
const brand = computed(() => {
    const model = (props.model || '').replace(/_/g, ' ')
    if (manual.value) return options.find((option) => option.id === manual.value) ?? generic
    return brands.find((option) => option.match.test(model)) ?? generic
})
// 示意图与正文使用同一品牌路径。提取菜单末项，避免中英文或用户手选时图文不一致。
const buildLabel = computed(() => t('device.help.' + brand.value.build).split('→').pop()?.trim())
const taps = computed(() => brand.value.id === 'lenovo' ? 5 : 7)
// 切换问题时沿用手动选择。切换目标设备时重新匹配。
watch(
    () => [props.model, props.target],
    () => {
        manual.value = ''
    },
)
const debugging = computed(() => {
    if (props.issue === 'offline' || props.issue === 'unauthorized') return 'either'
    if (props.issue === 'usb' || props.issue === 'missing') return 'wired'
    return 'wireless'
})
</script>

<template>
    <div class="connection-help text-left text-xs leading-relaxed">
        <button
            type="button"
            class="flex items-center gap-1 rounded py-1"
            :aria-expanded="expanded"
            @click="expanded = !expanded"
        >
            <i-lucide-chevron-down v-if="expanded" />
            <i-lucide-chevron-right v-else />
            {{ $t('device.help.title') }}
        </button>
        <div v-if="expanded" class="guide rounded p-3">
            <div v-if="target" class="select-text break-all font-medium">{{ target }}</div>
            <div>{{ $t('device.help.' + issue) }}</div>
            <figure v-if="issue === 'unauthorized'" class="m-0 my-2 flex flex-wrap items-center gap-3">
                <div class="rounded-xl border-2 border-solid border-gray-400 p-2">
                    <div class="rounded-lg bg-[var(--color-bg-2)] px-3 py-2">
                        <strong>{{ $t('authorize.question') }}</strong>
                        <div class="my-1 text-[var(--color-text-3)]">{{ $t('authorize.allowAlways') }}</div>
                        <div class="flex justify-end gap-3">
                            <span>{{ $t('authorize.deny') }}</span>
                            <strong class="text-[rgb(var(--primary-6))]">{{ $t('authorize.allow') }}</strong>
                        </div>
                    </div>
                </div>
                <figcaption class="min-w-36 flex-1">{{ $t('authorize.caption') }}</figcaption>
            </figure>
            <template v-if="!['permission', 'resource', 'port', 'service'].includes(issue)">
                <label class="my-2 flex flex-wrap items-center gap-2">
                    {{ $t('device.help.brand') }}
                    <select
                        :value="brand.id"
                        class="rounded px-2 py-1"
                        @change="manual = ($event.target as HTMLSelectElement).value"
                    >
                        <option v-for="option in options" :key="option.id" :value="option.id">
                            {{ $t('device.help.' + option.id) }}
                        </option>
                    </select>
                </label>
                <ol class="m-0 list-decimal pl-5">
                    <li>
                        {{
                            $t('device.help.unlock', {
                                path: $t('device.help.' + brand.build),
                                count: taps,
                            })
                        }}
                        <div class="menu-example" aria-hidden="true">
                            <i-lucide-info />
                            <span>{{ buildLabel }}</span>
                            <span class="tap"><i-lucide-pointer /> × {{ taps }}</span>
                        </div>
                    </li>
                    <li>
                        {{ $t('device.help.' + brand.menu) }} → {{ $t('device.help.' + debugging) }}
                        <div class="menu-example" aria-hidden="true">
                            <i-lucide-usb v-if="debugging === 'wired'" />
                            <i-lucide-wifi v-else-if="debugging === 'wireless'" />
                            <i-lucide-settings v-else />
                            <span>{{ $t('device.tour.' + debugging) }}</span>
                            <span class="toggle-example"></span>
                        </div>
                    </li>
                </ol>
                <div v-if="brand.id === 'xiaomi'">{{ $t('device.help.xiaomiTouch') }}</div>
                <div v-if="brand.id === 'huawei' && debugging !== 'wireless'">{{ $t('device.help.huaweiCharge') }}</div>
                <div class="mt-1 opacity-75">{{ $t('device.help.version') }}</div>
            </template>
        </div>
    </div>
</template>

<style scoped>
.connection-help {
    overflow-wrap: anywhere;
    color: var(--color-text-2);
}
button {
    color: rgb(var(--primary-6));
}
.guide {
    background: var(--color-fill-1);
}
.menu-example {
    display: grid;
    grid-template-columns: 16px 1fr auto;
    align-items: center;
    gap: 8px;
    margin: 4px 0 8px;
    max-width: 300px;
    padding: 6px 10px;
    border-radius: 8px;
    background: var(--color-bg-2);
    color: var(--color-text-1);
}
.menu-example svg, .tap {
    color: rgb(var(--primary-6));
}
.tap {
    display: flex;
    align-items: center;
    gap: 4px;
}
.toggle-example {
    width: 26px;
    border-radius: 10px;
    background: rgb(var(--primary-6));
    padding: 2px;
}
.toggle-example::after {
    content: '';
    display: block;
    margin-left: auto;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: white;
}
select {
    background: var(--color-bg-2);
    border: 1px solid var(--color-border-2);
    max-width: 100%;
}
</style>
