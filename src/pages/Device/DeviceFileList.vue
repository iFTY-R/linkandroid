<script lang="ts">
export type FileRecord = {
    checked: boolean
    ordinal: number
    restricted: boolean
    readOnly?: boolean
    unnamed: boolean
    name: string
    size: string
    sizeBytes?: number
    isDirectory: boolean
    updateTime: string
    modified?: number
    permissions: string
    typeLabel: string
    isLink: boolean
}
export type SortField = 'name' | 'updateTime' | 'type' | 'size'
export type FileSort = {field: SortField; order: 'asc' | 'desc'}
</script>

<script setup lang="ts">
import {computed, nextTick, ref, watch} from 'vue'
import {t} from '../../lang'
import {useFileTime} from './useFileDisplay'
import type {FileAction} from './useDeviceFileActions'
import FileExt from '../../components/common/FileExt.vue'

const props = defineProps<{
    files: FileRecord[]
    active: boolean
    hiddenCount: number
    sort: FileSort
    canPaste: boolean
    favorited: boolean
    savingFavorite: boolean
    listView: boolean
    disabled: boolean
}>()
const emit = defineEmits<{
    action: [action: FileAction]
    open: [file: FileRecord]
    properties: [file: FileRecord]
    sort: [field: SortField]
    backup: [folder?: FileRecord]
    favorite: []
    download: []
    delete: []
    upload: []
    uploadFolder: []
    openSaveFolder: []
    refresh: []
}>()
const options = defineModel<{restricted: boolean; unnamed: boolean; friendly: boolean}>('options', {required: true})
const displayTime = useFileTime(() => props.active && props.listView && options.value.friendly)
const settingsOpen = ref(false)
const settingsButton = ref<HTMLButtonElement>()
const selectableCount = computed(() => props.files.filter((file) => !file.unnamed).length)

watch(
    () => props.active,
    () => {
        settingsOpen.value = false
    },
)

function closeSettings(event: FocusEvent) {
    if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) settingsOpen.value = false
}

// 未命名项只参与展示，编号沿用本次读取顺序，避免排序后占位名指向其他记录。
const displayName = (file: FileRecord) => (file.unnamed ? t('device.fileUnnamed', {index: file.ordinal}) : file.name)
const columns = [
    {field: 'name', label: 'device.fileName'},
    {field: null, label: 'device.filePermissions'},
    {field: 'updateTime', label: 'device.fileModified'},
    {field: 'type', label: 'device.fileType'},
    {field: 'size', label: 'device.fileSize'},
] as const
const orderLabel = computed(() => (props.sort.order === 'asc' ? 'ascending' : 'descending'))
const selected = computed(() => props.files.filter((file) => file.checked))
const container = ref<HTMLElement>()
const menu = ref<HTMLElement>()
const moreButton = ref<HTMLButtonElement>()
const moreOpen = ref(false)

function toggleMore() {
    // 先转移焦点再卸载子菜单，避免 focusout 将整个右键菜单关闭。
    if (moreOpen.value) {
        moreButton.value?.focus()
        moreOpen.value = false
        return
    }
    moreOpen.value = true
    nextTick(() => menu.value?.querySelector<HTMLElement>('.file-more button')?.focus())
}

function onMenuClick(event: MouseEvent) {
    if (!moreButton.value?.contains(event.target as Node)) closeMenu()
}

const position = ref<{left: string; top: string}>()
let menuTarget: HTMLElement | null = null
let anchor: FileRecord | undefined

// 刷新或切换设备时清掉旧菜单，排序后仍可使用原来的范围起点。
watch(
    () => props.files,
    (files) => {
        position.value = undefined
        menuTarget = null
        if (anchor && !files.includes(anchor)) anchor = undefined
    },
)

// 与父级传输和删除共用同一批记录，范围始终以界面当前排序为准。
function selectAll(checked: boolean) {
    if (props.disabled) return
    anchor = undefined
    for (const file of props.files) file.checked = checked && !file.unnamed
}

function select(file: FileRecord, event: MouseEvent | KeyboardEvent, toggle = false) {
    if (props.disabled) return
    const additive = event.ctrlKey || event.metaKey
    const start = anchor ? props.files.indexOf(anchor) : -1
    if (event.shiftKey && start >= 0) {
        const end = props.files.indexOf(file)
        props.files.forEach((item, index) => {
            const inside = index >= Math.min(start, end) && index <= Math.max(start, end)
            item.checked = !item.unnamed && (inside || (additive && item.checked))
        })
        return
    }
    if (toggle || additive) file.checked = !file.checked
    else {
        for (const item of props.files) item.checked = item === file
    }
    anchor = file
}

// 名称单击选中，双击才导航或预览。图标和复选框只切换选区。
function openEntry(file: FileRecord, event: MouseEvent) {
    if (!props.disabled && !event.ctrlKey && !event.metaKey && !event.shiftKey) emit('open', file)
}

function checkEntry(file: FileRecord, event: MouseEvent) {
    select(file, event, true)
    // Shift 点击已选项时，浏览器原生切换值可能与范围选择结果相反。
    const input = event.currentTarget as HTMLInputElement
    input.checked = file.checked
}

// 点遮罩、计数或底栏时，只有关闭右键菜单才清空选区。执行菜单命令仍使用原选区。
function dismissOverlay() {
    if (position.value) {
        closeMenu()
        selectAll(false)
    }
    if (settingsOpen.value) {
        settingsOpen.value = false
        settingsButton.value?.focus()
    }
}

function openSaveFolder() {
    dismissOverlay()
    emit('openSaveFolder')
}

function closeMenu() {
    position.value = undefined
    menuTarget?.focus({preventScroll: true})
    menuTarget = null
}

async function showMenu(event: MouseEvent, file?: FileRecord) {
    const host = container.value
    if (!host || props.disabled || file?.unnamed) return
    // 右击选区内保留整批，选区外只定位到目标，空白区只提供目录动作。
    if (!file) selectAll(false)
    else if (!file.checked) {
        for (const item of props.files) item.checked = item === file
        anchor = file
    }
    const row = event.currentTarget as HTMLElement
    menuTarget = file ? row.querySelector('.file-entry') : host
    moreOpen.value = false
    position.value = {left: '0px', top: '0px'}
    await nextTick()
    if (!menu.value || !position.value) return
    const bounds = host.getBoundingClientRect()
    const origin = menuTarget?.getBoundingClientRect() || bounds
    const x = (event.clientX || origin.left) - bounds.left
    const y = (event.clientY || origin.bottom) - bounds.top
    position.value = {
        left: Math.max(0, Math.min(x, host.clientWidth - menu.value.offsetWidth)) + 'px',
        top: Math.max(0, Math.min(y, host.clientHeight - menu.value.offsetHeight)) + 'px',
    }
    menu.value.querySelector('button')?.focus({preventScroll: true})
}

function onMenuBlur(event: FocusEvent) {
    if (!menu.value?.contains(event.relatedTarget as Node | null)) position.value = undefined
}

function onKeydown(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229 || props.disabled) return
    if (event.key === 'Escape' && settingsOpen.value) {
        event.stopPropagation()
        settingsOpen.value = false
        settingsButton.value?.focus()
        return
    }
    if (event.key === 'Escape' && (position.value || selected.value.length)) {
        event.preventDefault()
        event.stopPropagation()
        if (position.value && moreOpen.value) toggleMore()
        else if (position.value) closeMenu()
        else selectAll(false)
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault()
        if (position.value) closeMenu()
        selectAll(true)
    }
}
</script>

<template>
    <div ref="container" tabindex="0" class="relative flex flex-col flex-1 min-h-0" @keydown="onKeydown">
        <div
            class="folder-list flex-1 overflow-auto border border-solid border-gray-200 rounded p-2"
            @contextmenu.prevent="showMenu($event)"
            @click.self="selectAll(false)"
        >
            <slot v-if="!files.length" />
            <div v-else :class="listView ? 'file-details' : 'file-grid'" @click.self="selectAll(false)">
                <div v-if="listView" class="file-head" role="row" @contextmenu.stop.prevent>
                    <div
                        v-for="column in columns"
                        :key="column.label"
                        role="columnheader"
                        :aria-sort="sort.field === column.field ? orderLabel : undefined"
                    >
                        <button
                            v-if="column.field"
                            type="button"
                            :disabled="disabled"
                            @click="emit('sort', column.field)"
                        >
                            {{ $t(column.label) }}
                            <span v-if="sort.field === column.field" aria-hidden="true">{{
                                sort.order === 'asc' ? '↑' : '↓'
                            }}</span>
                        </button>
                        <span v-else>{{ $t(column.label) }}</span>
                    </div>
                </div>
                <div
                    v-for="file in files"
                    :key="file.unnamed ? file.ordinal : file.name"
                    class="file-row relative"
                    :class="{'is-selected': file.checked}"
                    @contextmenu.stop.prevent="showMenu($event, file)"
                >
                    <!-- 图标独立切换选区，避免目录图标误触导航或双击文件图标打开预览。 -->
                    <button
                        class="file-icon"
                        :disabled="file.unnamed"
                        type="button"
                        :aria-label="$t('device.fileToggle', {name: displayName(file)})"
                        :aria-pressed="file.checked"
                        :title="$t('device.fileToggle', {name: displayName(file)})"
                        @click="select(file, $event, true)"
                    >
                        <FileExt
                            :is-folder="file.isDirectory && !file.isLink"
                            :name="file.name"
                            :size="listView ? '20px' : '48px'"
                        />
                    </button>
                    <button
                        class="file-entry"
                        :disabled="file.unnamed"
                        type="button"
                        :aria-label="displayName(file)"
                        :aria-pressed="file.checked"
                        :title="displayName(file)"
                        @click="select(file, $event)"
                        @dblclick="openEntry(file, $event)"
                        @keydown.enter.prevent="!disabled && emit('open', file)"
                        @keydown.space.prevent="select(file, $event, true)"
                    >
                        <span class="flex min-w-0 items-center gap-1 font-medium">
                            <span
                                v-if="file.restricted"
                                class="shrink-0 text-amber-600"
                                :title="$t('device.fileRestricted')"
                                :aria-label="$t('device.fileRestricted')"
                                role="img"
                                ><i-lucide-lock
                            /></span>
                            <span v-else-if="file.readOnly" class="shrink-0 text-xs text-amber-600">{{
                                $t('device.fileReadOnlyLabel')
                            }}</span>
                            <span class="truncate">{{ displayName(file) }}</span>
                        </span>
                        <template v-if="listView">
                            <span>{{ file.permissions }}</span>
                            <span class="truncate" :title="file.updateTime">{{ displayTime(file) }}</span>
                            <span class="truncate" :title="file.typeLabel">{{ file.typeLabel }}</span>
                            <span class="truncate" :title="file.size">{{ file.size }}</span>
                        </template>
                    </button>
                    <input
                        type="checkbox"
                        class="file-check"
                        :disabled="file.unnamed"
                        :aria-label="displayName(file)"
                        :checked="file.checked"
                        @click="checkEntry(file, $event)"
                    />
                </div>
            </div>
        </div>
        <!-- 先拦住指针按下，避免菜单失焦后穿透到下方的目录或选择框。 -->
        <div
            v-if="position || settingsOpen"
            class="file-overlay absolute inset-x-0 top-0 bottom-8 z-[5]"
            @mousedown.prevent
            @mouseup.left="dismissOverlay"
            @contextmenu.prevent="dismissOverlay"
        ></div>
        <div
            class="file-footer flex items-center gap-3 pt-1 text-xs"
            @mousedown.self.prevent
            @click.self="dismissOverlay"
        >
            <span role="status" @mousedown.prevent @click="dismissOverlay">{{
                $t('device.fileSelection', {count: files.length, selected: selected.length})
            }}</span>
            <button
                type="button"
                v-if="selectableCount"
                class="text-primary"
                @click="selectAll(selected.length !== selectableCount)"
            >
                {{ selected.length === selectableCount ? $t('common.deselectAll') : $t('common.selectAll') }}
            </button>
            <span v-if="hiddenCount">{{ $t('device.fileHiddenCount', {count: hiddenCount}) }}</span>
            <div class="ml-auto" @focusout="closeSettings">
                <button
                    ref="settingsButton"
                    type="button"
                    class="flex items-center gap-1 px-2 py-1 text-primary"
                    :aria-expanded="settingsOpen"
                    @click="settingsOpen = !settingsOpen"
                >
                    <i-lucide-settings-2 />{{ $t('device.fileDisplayOptions') }}
                </button>
                <div
                    v-if="settingsOpen"
                    class="file-options absolute bottom-8 right-0 z-10 flex flex-col gap-3 rounded p-3 shadow-lg"
                    role="group"
                    :aria-label="$t('device.fileDisplayOptions')"
                >
                    <label class="flex items-center gap-2"
                        ><input type="checkbox" v-model="options.restricted" />{{
                            $t('device.fileShowRestricted')
                        }}</label
                    >
                    <label class="flex items-center gap-2"
                        ><input type="checkbox" v-model="options.friendly" />{{ $t('device.fileFriendlyTime') }}</label
                    >
                    <label class="flex items-center gap-2"
                        ><input type="checkbox" v-model="options.unnamed" />{{ $t('device.fileShowUnnamed') }}</label
                    >
                    <button type="button" class="flex items-center gap-2 text-primary" @click="openSaveFolder">
                        <i-lucide-folder-open />{{ $t('device.fileOpenSaveFolder') }}
                    </button>
                </div>
            </div>
        </div>
        <div
            v-if="position"
            ref="menu"
            class="file-context absolute z-10 flex flex-col overflow-auto p-1 rounded shadow-lg"
            :style="position"
            @focusout="onMenuBlur"
            @click.capture="onMenuClick"
            @contextmenu.prevent
        >
            <button v-if="selected.length === 1" type="button" @click="emit('open', selected[0])">
                {{ selected[0].isDirectory ? $t('device.fileOpen') : $t('device.filePreview') }}
            </button>
            <template v-if="!selected.length || (selected.length === 1 && selected[0].isDirectory)">
                <button
                    ref="moreButton"
                    type="button"
                    class="flex items-center justify-between gap-2"
                    :aria-expanded="moreOpen"
                    @click="toggleMore"
                >
                    {{ $t('common.more') }}
                    <i-lucide-chevron-down :class="{'rotate-180': moreOpen}" />
                </button>
                <div
                    v-if="moreOpen"
                    class="file-more ml-2 flex shrink-0 flex-col border-l border-solid border-gray-300"
                >
                    <button type="button" @click="emit('backup', selected[0])">{{ $t('device.backup.add') }}</button>
                    <button
                        type="button"
                        :disabled="favorited || savingFavorite"
                        class="disabled:opacity-50"
                        @click="emit('favorite')"
                    >
                        {{ $t(favorited ? 'device.fileFavorited' : 'device.fileFavoriteFolder') }}
                    </button>
                </div>
            </template>
            <button v-if="selected.length === 1" type="button" @click="emit('properties', selected[0])">
                {{ $t('device.fileProperties') }}
            </button>
            <template v-if="selected.length">
                <button type="button" @click="emit('action', 'move')">{{ $t('device.fileCut') }}</button>
                <button type="button" @click="emit('action', 'copy')">{{ $t('common.copy') }}</button>
                <button v-if="selected.length === 1" type="button" @click="emit('action', 'rename')">
                    {{ $t('device.fileRename') }}
                </button>
                <button type="button" @click="emit('download')">{{ $t('common.download') }}</button>
                <button type="button" class="text-red-600" @click="emit('delete')">{{ $t('common.delete') }}</button>
                <button type="button" @click="selectAll(false)">{{ $t('device.fileClearSelection') }}</button>
            </template>
            <template v-else>
                <button type="button" @click="emit('action', 'mkdir')">{{ $t('device.fileCreateFolder') }}</button>
                <button v-if="canPaste" type="button" @click="emit('action', 'paste')">
                    {{ $t('device.filePaste') }}
                </button>
                <button type="button" @click="emit('refresh')">{{ $t('common.refresh') }}</button>
                <button type="button" @click="emit('upload')">{{ $t('common.addFile') }}</button>
                <button type="button" @click="emit('uploadFolder')">{{ $t('device.fileUploadFolder') }}</button>
                <button type="button" v-if="selectableCount" @click="selectAll(true)">
                    {{ $t('common.selectAll') }}
                </button>
            </template>
        </div>
    </div>
</template>

<style scoped lang="less">
.file-details {
    // 保持表头与各行对齐，极窄窗口只在列表内部横向滚动。
    --columns: minmax(0, 1fr) 88px 156px 85px 86px;
    min-width: 592px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    .file-head,
    .file-entry {
        display: grid;
        grid-template-columns: var(--columns);
        text-align: left;
        align-items: center;
        height: 100%;
        > :last-child {
            text-align: right;
            padding-right: 6px;
        }
    }
    .file-head {
        position: sticky;
        z-index: 1;
        top: -8px;
        padding: 0 32px;
        height: 32px;
        background: var(--color-neutral-1);
        color: var(--color-text-2);
        button {
            width: 100%;
            height: 32px;
            text-align: inherit;
            &:hover {
                color: var(--color-primary);
            }
        }
    }
    .file-row {
        display: flex;
        align-items: center;
        height: 32px;
    }
    .file-entry {
        flex: 1;
        min-width: 0;
    }
    .file-icon {
        width: 32px;
        height: 100%;
    }
}
.file-icon {
    display: grid;
    place-items: center;
}
.file-row {
    border-bottom: 1px solid var(--color-border-2);
}
.file-row:hover,
.file-context button:hover,
.file-context button:focus-visible {
    background: var(--color-fill-2);
}
.file-row.is-selected {
    background: var(--color-primary-light-1);
}
.file-check {
    cursor: pointer;
    width: 16px;
    height: 16px;
    margin: 0 8px;
}
.file-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(124px, 1fr));
    gap: 8px;
    .file-row {
        border: 1px solid var(--color-border-2);
        border-radius: 6px;
        min-width: 0;
    }
    .file-icon {
        margin: 12px auto 0;
        padding: 4px;
    }
    .file-entry {
        display: grid;
        width: 100%;
        padding: 4px 8px 8px;
    }
    .file-check {
        position: absolute;
        top: 8px;
        right: 0;
    }
}
.file-options {
    background: var(--color-bg-popup);
    border: 1px solid var(--color-border-2);
    max-height: calc(100% - 32px);
    overflow: auto;
}
.file-context {
    min-width: 144px;
    max-height: 100%;
    background: var(--color-bg-popup);
    border: 1px solid var(--color-border-2);
    button {
        flex-shrink: 0;
        padding: 6px 12px;
        text-align: left;
    }
}
</style>
