<script setup lang="ts">
import {computed, ref, watch} from 'vue'
import type {Model, ModelCaps, Provider} from '../types'
import {SystemModels} from '../modelPresets'
import {useModelStore} from '../store/model'

const props = defineProps<{provider: Provider; url: string}>()
const store = useModelStore()
type Candidate = Pick<Model, 'id' | 'name' | 'group' | 'caps'>
const candidates = ref<Candidate[]>([])
const selected = ref<string[]>([])
const loading = ref(false)
const message = ref('')
const refresh = ref(0)
const enabled = computed(() => new Set(props.provider.data.models.filter((m) => m.enabled).map((m) => m.id)))
const options = computed(() =>
    candidates.value.map(({id, name}) => ({
        value: id,
        label: name === id ? id : name + ' (' + id + ')',
        disabled: props.provider.data.enabled && enabled.value.has(id),
    })),
)
const enabledCount = computed(() => options.value.filter((option) => option.disabled).length)

/** 只把明确的能力声明写入已有配置。图片输出能力不能用于判断视觉输入。 */
function readCaps(row: any): ModelCaps {
    const caps: ModelCaps = {}
    const flags = row.capabilities ?? row.caps
    const vision = flags?.vision ?? row.supports_vision ?? row.vision
    const tools = flags?.tools ?? flags?.function_calling ?? row.supports_tools ?? row.supports_function_calling
    const inputs = row.architecture?.input_modalities ?? row.input_modalities ?? row.modalities?.input
    if (typeof vision === 'boolean') caps.vision = vision
    else if (Array.isArray(inputs)) caps.vision = inputs.includes('image')
    else if (Array.isArray(flags) && flags.includes('vision')) caps.vision = true
    if (typeof tools === 'boolean') caps.tools = tools
    else if (Array.isArray(row.supported_parameters)) caps.tools = row.supported_parameters.includes('tools')
    else if (Array.isArray(flags) && flags.includes('tools')) caps.tools = true
    return caps
}

function parseModels(body: any) {
    const rows = Array.isArray(body) ? body : body?.data ?? body?.models
    if (!Array.isArray(rows)) throw new Error('Invalid model list')
    const models = new Map<string, Candidate>()
    for (const row of rows) {
        const value = typeof row === 'string' ? row : row?.id ?? row?.model
        if (typeof value !== 'string') continue
        const id = value.trim()
        if (!id) continue
        const existing = models.get(id)
        if (existing) {
            existing.caps = {...existing.caps, ...readCaps(row)}
            continue
        }
        const name = row.name || row.display_name
        const group = row.owned_by || row.group
        models.set(id, {
            id,
            name: typeof name === 'string' && name.trim() ? name.trim() : id,
            group: typeof group === 'string' && group.trim() ? group.trim() : props.provider.title,
            caps: readCaps(row),
        })
    }
    return [...models.values()]
}

// 复用聊天接口的版本路径。切换供应商、编辑配置或离开页面时取消旧请求。
watch(
    [() => props.url, () => props.provider.data.apiKey, refresh],
    ([url, key, retry], previous, onCleanup) => {
        candidates.value = []
        selected.value = []
        message.value = ''
        loading.value = false
        const manual = retry > 0 && retry !== previous?.[2]
        if (!url || (!manual && !key?.trim())) return
        const controller = new AbortController()
        const timer = window.setTimeout(async () => {
            loading.value = true
            try {
                const endpoint = new URL(url)
                if (!['http:', 'https:'].includes(endpoint.protocol)) throw new Error('Invalid URL')
                endpoint.pathname = endpoint.pathname.replace(/\/chat\/completions$/i, '/models')
                const response = await fetch(endpoint, {
                    headers: key?.trim() ? {Authorization: 'Bearer ' + key.trim()} : {},
                    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
                    redirect: 'error',
                    credentials: 'omit',
                    cache: 'no-store',
                })
                if (controller.signal.aborted) return
                if (response.status === 401 || response.status === 403) {
                    message.value = 'model.authError'
                    return
                }
                if (!response.ok) throw new Error('Model request failed')
                const body = await response.json()
                if (controller.signal.aborted) return
                candidates.value = parseModels(body)
                store.syncCapabilities(props.provider.id, candidates.value)
                if (!candidates.value.length) message.value = 'model.empty'
            } catch {
                if (!controller.signal.aborted) message.value = 'model.fetchError'
            } finally {
                if (!controller.signal.aborted) loading.value = false
            }
        }, manual ? 0 : 800)
        onCleanup(() => {
            window.clearTimeout(timer)
            controller.abort()
        })
    },
    {immediate: true},
)

function enableSelected() {
    const ids = new Set(selected.value)
    // 自定义网关只返回 ID 时，为新模型匹配同 ID 的本地预设。
    const presets = new Map<string, ModelCaps>()
    for (const models of Object.values(SystemModels)) {
        for (const model of models) {
            if (model.id && model.caps) presets.set(model.id, model.caps)
        }
    }
    const chosen = candidates.value
        .filter((item) => ids.has(item.id))
        .map((item) => ({...item, caps: {...presets.get(item.id), ...item.caps}}))
    store.enableModels(props.provider.id, chosen)
    selected.value = []
}
</script>

<template>
    <div class="mb-3">
        <div class="flex items-center gap-2">
            <a-button :loading="loading" :disabled="!url" @click="refresh++">
                <template #icon><icon-refresh /></template>
                {{ $t('model.fetch') }}
            </a-button>
            <a-select
                v-if="options.length"
                v-model="selected"
                class="flex-1 min-w-0"
                multiple
                allow-search
                allow-clear
                :max-tag-count="2"
                :options="options"
                :placeholder="$t('model.pick')"
            />
            <a-button v-if="options.length" type="primary" :disabled="!selected.length" @click="enableSelected">
                {{ $t('model.enableSelected') }}
            </a-button>
        </div>
        <div class="mt-1 text-xs" role="status">
            <span v-if="message" class="text-orange-600">{{ $t(message) }}</span>
            <span v-else-if="options.length">{{ $t('model.loaded', {count: options.length, enabled: enabledCount}) }}</span>
        </div>
    </div>
</template>
