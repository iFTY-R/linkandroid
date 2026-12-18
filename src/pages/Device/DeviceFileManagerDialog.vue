<script setup lang="ts">
import {computed, nextTick, onMounted, onUnmounted, ref, watch} from 'vue'
import {testActionSet, testActionUnset} from '../../utils/test'
import DeviceFileProperties from './DeviceFileProperties.vue'
import DeviceFileList, {type FileRecord, type FileSort, type SortField} from './DeviceFileList.vue'
import DeviceFilePreview from './DeviceFilePreview.vue'
import DeviceMenu from './DeviceMenu.vue'
import {joinPath, useDeviceFileActions} from './useDeviceFileActions'
import {fileLocations, locateFiles, type FileLocation} from './fileLocations'
import {useFileDisplay} from './useFileDisplay'
import {useFileNavigation} from './useFileNavigation'
import {activeTransfers, enqueueDownloads, enqueueUploads, uploadCompleted} from '../../store/modules/transfers'

import {t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {handleModalKeydown, useModalFocus} from '../../lib/modalFocus'
import {mapError} from '../../lib/error'
import {DeviceRecord, EnumDeviceStatus} from '../../types/Device'
import {useDeviceStore} from '../../store/modules/device'
import {useSettingStore} from '../../store/modules/setting'

const emit = defineEmits<{transfers: []; backup: [device: DeviceRecord, source: string]}>()
const visible = ref(false)
const isEditPath = ref(false)
const device = ref({} as DeviceRecord)
const {reset, commit, backPath, forwardPath, favorites, isFavorite, setFavorite, savingFavorite} =
    useFileNavigation(device)
const filePath = ref('')
const breadcrumbs = ref<HTMLElement>()
const failedPath = ref('')
const displayedPath = computed(() => failedPath.value || filePath.value)
const backTarget = computed(() => (failedPath.value ? filePath.value : backPath.value))
const favoriteLabel = computed(() =>
    t(isFavorite(displayedPath.value) ? 'device.fileFavoriteRemove' : 'device.fileFavoriteAdd'),
)
// 预览和属性共用单一详情位置，切换设备、断线及关窗时一起失效。
const detail = ref<{file: FileRecord; path: string; properties: boolean}>()
let detailTrigger: HTMLElement | null = null

async function saveFavorite(path: string, add: boolean) {
    const original = device.value
    try {
        await setFavorite(path, add)
    } catch (error) {
        if (visible.value && original === device.value) Dialog.tipError(mapError(error))
    }
}
// “更多”作用于所选的子目录，空白处则作用于当前路径。
const favoriteTarget = computed(() => {
    const [file] = checkedFileRecords.value
    return file ? joinPath(filePath.value, file.name) : filePath.value
})
const filePathEditing = ref('')
const fileRecords = ref<FileRecord[]>([])
const {options, visibleFiles} = useFileDisplay(fileRecords)
const locationLabels = {
    qq: 'device.fileQQ',
    wechat: 'device.fileWeChat',
    line: 'device.fileLINE',
    whatsapp: 'device.fileWhatsApp',
}
const isListView = ref(true) // 默认显示列表视图
const inputRef = ref<HTMLInputElement | null>(null) // 输入框引用
const pathButton = ref<HTMLButtonElement>()
const restoreFocus = useModalFocus(visible, () => pathButton.value?.focus())
const folderLoading = ref(false)
const folderReadOnly = ref(false)
const folderError = ref('')
const readError = computed(() =>
    device.value.status === EnumDeviceStatus.CONNECTED ? folderError.value : t('device.notConnected'),
)

// 列头和网格工具栏共享同一排序状态。新选时间列优先显示最近修改的条目。
const currentSort = ref<FileSort>({field: 'name', order: 'asc'})
const sortLabels = {
    name: 'common.sortByName',
    updateTime: 'common.sortByTime',
    type: 'common.sortByType',
    size: 'common.sortBySize',
}
const SORT_OPTIONS = (Object.keys(sortLabels) as SortField[]).flatMap((field) =>
    (['asc', 'desc'] as const).map((order) => ({field, order, labelKey: sortLabels[field]})),
)

function setSort(field: SortField, order: FileSort['order']) {
    currentSort.value = {field, order}
}

function toggleSort(field: SortField) {
    const previous = currentSort.value
    if (field === previous.field) setSort(field, previous.order === 'asc' ? 'desc' : 'asc')
    else setSort(field, field === 'updateTime' ? 'desc' : 'asc')
}

const show = (d: DeviceRecord, source = '/sdcard') => {
    if (d.status !== EnumDeviceStatus.CONNECTED) {
        Dialog.tipError(t('device.notConnected'))
        return
    }
    if (d.raw?.seedConnected) {
        Dialog.tipError(t('device.seedDeviceUnsupported'))
        return
    }
    invalidateFolder()
    device.value = d
    reset()
    failedPath.value = ''
    isEditPath.value = false
    filePath.value = source || '/sdcard'
    visible.value = true
    void doRefresh()
}

const filePathSeg = computed(() => displayedPath.value.split('/').filter(Boolean))
const isRootPath = computed(() => filePathSeg.value.length === 0)

const checkedFileRecords = computed(() => {
    return visibleFiles.value.filter((f) => !f.unnamed && f.checked)
})

// ADB 的 mode 同时包含文件类型和权限。旧记录可能仅有格式化日期和文件名。
function toFileRecord(
    entry: {
        name?: string | null
        type: string
        size: string
        sizeBytes?: number
        mode?: number
        mtimeMs?: number
        updateTime: string
    },
    index = 0,
    restrictedNames?: Set<string>,
    readOnlyNames?: Set<string>,
): FileRecord {
    const {mode, sizeBytes, updateTime} = entry
    const name = entry.name ?? ''
    const hasMode = typeof mode === 'number' && Number.isInteger(mode)
    const isLink = hasMode && (mode & 0o170000) === 0o120000
    const isDirectory = entry.type === 'directory'
    // 权限位只作为设备无法返回实际访问检查结果时的回退，旧记录权限未知时保留。
    const restricted =
        restrictedNames?.has(name) ?? (hasMode && ((mode & 0o444) === 0 || (isDirectory && (mode & 0o111) === 0)))
    const dot = name.lastIndexOf('.')
    const extension = dot > 0 ? name.slice(dot + 1).toUpperCase() : ''
    let typeLabel = extension || t('device.fileRegular')
    if (isLink) typeLabel = t('device.fileLink')
    else if (isDirectory) typeLabel = t('device.fileFolder')
    return {
        checked: false,
        name,
        ordinal: index + 1,
        unnamed: !name.trim(),
        restricted,
        readOnly: !restricted && (readOnlyNames?.has(name) ?? (hasMode && (mode & 0o222) === 0)),
        isDirectory,
        isLink,
        typeLabel,
        permissions: hasMode ? (mode & 0o7777).toString(8).padStart(4, '0') : '—',
        size: Number.isFinite(sizeBytes) ? entry.size : '—',
        sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : undefined,
        updateTime,
        modified: Number.isFinite(entry.mtimeMs) ? entry.mtimeMs : Date.parse(updateTime),
    }
}

const sortedFileRecords = computed(() => {
    const {field, order} = currentSort.value
    const direction = order === 'asc' ? 1 : -1
    return [...visibleFiles.value].sort((a, b) => {
        if (field === 'name') return direction * a.name.localeCompare(b.name)
        if (field === 'type') return direction * a.typeLabel.localeCompare(b.typeLabel)
        const left = field === 'size' ? a.sizeBytes : a.modified
        const right = field === 'size' ? b.sizeBytes : b.modified
        // 两种方向都将未知值放到最后，零字节和时间戳 0 均为有效值。
        if (left == null || !Number.isFinite(left)) return Number.isFinite(right) ? 1 : 0
        if (right == null || !Number.isFinite(right)) return -1
        return direction * (left - right)
    })
})

let refreshId = 0
const isCurrentFolder = (request: number, id: string, folder: string) =>
    visible.value &&
    request === refreshId &&
    device.value.id === id &&
    device.value.status === EnumDeviceStatus.CONNECTED &&
    filePath.value === folder

// 保留上次成功路径，失败页中的重试仍沿用原先的前进或后退方向。
type Navigation = 'push' | 'back' | 'forward'
let retryMode: Navigation = 'push'
let retryLocation: FileLocation | undefined
const doRefresh = () =>
    navigate(failedPath.value || filePath.value, failedPath.value ? retryMode : 'push', retryLocation)

async function navigate(path: string, mode: Navigation = 'push', location?: FileLocation) {
    if (!visible.value || locked.value || !path) return
    if (document.activeElement?.closest('.device-files .folder-list')) pathButton.value?.focus()
    if (path !== filePath.value) actionError.value = ''
    const request = ++refreshId
    dropping.value = false
    const id = device.value.id
    const previous = filePath.value
    let folder = '/' + path.split('/').filter(Boolean).join('/')
    detail.value = undefined
    retryLocation = undefined
    failedPath.value = ''
    folderReadOnly.value = false
    fileRecords.value = []
    folderError.value = ''
    if (!isCurrentFolder(request, id, previous)) return
    folderLoading.value = true
    try {
        // 快捷入口命中后复用探测时读到的列表，只将最终可用路径写入历史。
        const result = location
            ? await locateFiles(id, location, () => isCurrentFolder(request, id, previous))
            : {path: folder, files: await window.$mapi.adb.fileList(id, folder)}
        folder = result.path
        const files = result.files as Parameters<typeof toFileRecord>[0][]
        if (!isCurrentFolder(request, id, previous)) return
        // 部分设备把不存在的相机路径返回为空列表。只在空结果时额外确认目录可读。
        if (folder === '/sdcard/DCIM' && !files.length) {
            const status = await window.$mapi.adb.shell(
                id,
                '[ -d /sdcard/DCIM ] && [ -r /sdcard/DCIM ] && [ -x /sdcard/DCIM ] && echo ready',
            )
            if (!isCurrentFolder(request, id, previous)) return
            if (status.trim() !== 'ready') throw new Error(t('device.fileCameraUnavailable'))
        }
        const access = await window.$mapi.adb.fileRestrictions?.(id, folder).catch(() => null)
        if (!isCurrentFolder(request, id, previous)) return
        if (access === 'denied') throw new Error('FilePermissionDenied')
        if (access === 'unavailable') throw new Error(t('device.fileFolderUnavailable'))
        // 兼容只返回不可访问名称的旧桥接。只读项仍可查看、下载，不受隐藏受限项影响。
        const details = Array.isArray(access) ? undefined : access
        const restrictedNames = access ? new Set(Array.isArray(access) ? access : access.restricted) : undefined
        const readOnlyNames = details ? new Set(details.readOnly) : undefined
        folderReadOnly.value = !!details?.folderReadOnly
        filePath.value = folder
        commit(folder, mode)
        nextTick(() => {
            if (breadcrumbs.value) breadcrumbs.value.scrollLeft = breadcrumbs.value.scrollWidth
        })
        fileRecords.value = files.map((entry, index) => toFileRecord(entry, index, restrictedNames, readOnlyNames))
    } catch (e: any) {
        if (!isCurrentFolder(request, id, previous)) return
        failedPath.value = folder
        retryMode = mode
        retryLocation = location
        if (location && (e?.message === 'FileLocationDenied' || e?.message === 'FileLocationMissing')) {
            folderError.value = t(
                e.message === 'FileLocationDenied' ? 'device.fileLocationDenied' : 'device.fileLocationMissing',
                {app: t(locationLabels[location])},
            )
        } else {
            folderError.value = mapError(e?.message || e || t('device.fileListError'))
        }
    } finally {
        if (request === refreshId) folderLoading.value = false
    }
}

function invalidateFolder() {
    resetActions()
    installOverride.value = undefined
    retryLocation = undefined
    choosing.value = false
    dropping.value = false
    refreshId++
    detail.value = undefined
    detailTrigger = null
    folderReadOnly.value = false
    fileRecords.value = []
    folderLoading.value = false
}

watch(
    visible,
    (open) => {
        if (!open) invalidateFolder()
    },
    {flush: 'sync'},
)

// 先同步失效，再等同一轮的连接和状态全部更新，避免断开瞬间仍用旧在线状态请求目录。
watch(
    [() => device.value.runtime?.connection, () => device.value.status, () => device.value.id],
    () => {
        if (!visible.value) return
        invalidateFolder()
        const request = refreshId
        nextTick(() => {
            if (request === refreshId && device.value.status === EnumDeviceStatus.CONNECTED) void doRefresh()
        })
    },
    {flush: 'sync'},
)

function doOpen(file: FileRecord, properties = false) {
    if (file.unnamed || locked.value || detail.value || !visibleFiles.value.includes(file) || readError.value) return
    const path = joinPath(filePath.value, file.name)
    if (file.isDirectory && !properties) {
        void navigate(path)
        return
    }
    detailTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    detail.value = {file, path, properties}
}

function closeDetail() {
    const trigger = detailTrigger
    detailTrigger = null
    detail.value = undefined
    nextTick(() => {
        if (visible.value && !detail.value) (trigger?.isConnected ? trigger : pathButton.value)?.focus()
    })
}

function downloadPreview() {
    const file = detail.value?.file
    closeDetail()
    if (!file || !fileRecords.value.includes(file)) return
    for (const item of fileRecords.value) item.checked = item === file
    void doDownload()
}

const doUp = () => {
    if (!isRootPath.value) void navigate('/' + filePathSeg.value.slice(0, -1).join('/'))
}

const doEditPath = async () => {
    if (locked.value) return
    isEditPath.value = true
    filePathEditing.value = displayedPath.value
    // 下一次tick后，输入框自动获取焦点
    await nextTick()
    inputRef.value?.focus()
}

const finishEditPath = () => {
    isEditPath.value = false
    nextTick(() => pathButton.value?.focus())
}

const doEditPathConfirm = () => {
    if (!isEditPath.value || locked.value) return
    finishEditPath()
    void navigate(filePathEditing.value || '/')
}

// 路径输入拥有第一层 Esc。输入法合成中的 Enter 和 Esc 交给候选框。
const onKeydown = (event: KeyboardEvent) => {
    handleModalKeydown(event)
    if (event.cancelBubble) return
    if (editor.value) {
        if (event.key === 'Escape') {
            event.stopPropagation()
            cancelEdit()
        } else if (event.key === 'Enter' && event.target === nameInput.value) {
            event.preventDefault()
            void saveName()
        }
        return
    }
    if (event.key === 'Escape' && detail.value) {
        event.stopPropagation()
        closeDetail()
        return
    }
    if (!isEditPath.value) return
    if (event.key === 'Escape') {
        event.stopPropagation()
        finishEditPath()
    } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
        event.preventDefault()
        doEditPathConfirm()
    }
}

// 窗口复选框可临时覆盖全局偏好。关闭、换设备或重连后重新跟随设置。
const installDefault = useSettingStore().configGet('installDroppedApk', false)
const installOverride = ref<boolean>()
const installApk = computed({
    get: () => installOverride.value ?? installDefault.value === true,
    set: (value: boolean) => {
        installOverride.value = value
    },
})
// 名称编辑和设备写入期间锁定目录，避免操作目标随导航改变。
const choosing = ref(false)
const {
    clipboard,
    conflict,
    decide,
    skipButton,
    editor,
    name: entryName,
    nameInput,
    progress,
    error: actionError,
    busy,
    run: fileAction,
    saveName,
    cancelEdit,
    reset: resetActions,
} = useDeviceFileActions(
    () => device.value.id,
    filePath,
    fileRecords,
    checkedFileRecords,
    doRefresh,
    () => pathButton.value?.focus(),
)
const locked = computed(() => choosing.value || busy.value)
const dropping = ref(false)
const active = computed(() => activeTransfers.value.filter((batch) => batch.deviceId === device.value.id))
const waiting = computed(() => active.value.some((batch) => batch.state === 'waiting'))
const currentItem = computed(() =>
    active.value
        .find((batch) => batch.state === 'running')
        ?.items.find((entry) => entry.state === 'running' || entry.installation === 'installing'),
)

watch(uploadCompleted, (result) => {
    if (
        !result ||
        locked.value ||
        !visible.value ||
        detail.value ||
        isEditPath.value ||
        folderLoading.value ||
        readError.value ||
        checkedFileRecords.value.length
    )
        return
    if (device.value.id === result.deviceId && filePath.value === result.folder) void doRefresh()
})

// 工具栏始终取当前目录，右键只接受本次加载的单个文件夹。
function addBackup(folder?: FileRecord) {
    if (!visible.value || isEditPath.value || locked.value || readError.value || folderLoading.value) return
    if (folder && (!folder.isDirectory || !fileRecords.value.includes(folder))) return
    const source = folder ? joinPath(filePath.value, folder.name) : filePath.value
    toggleDialog(false)
    emit('backup', device.value, source)
}

const doDelete = async () => {
    const request = refreshId
    const id = device.value.id
    const folder = filePath.value
    const selection = checkedFileRecords.value
    const files = selection.map((file) => ({file, name: file.name, path: joinPath(folder, file.name)}))
    if (files.length === 0) {
        Dialog.tipError(t('device.fileSelectFirst'))
        return
    }
    // 勾选变化会重新计算列表。批量处理时复用该引用，避免逐项扫描整批记录。
    const canDelete = () =>
        isCurrentFolder(request, id, folder) && !locked.value && checkedFileRecords.value === selection
    if (!canDelete()) return
    try {
        const content =
            files.length === 1
                ? t('device.fileDeleteOneConfirm', {id, path: files[0].path})
                : t('device.fileDeleteConfirm', {id, folder, count: files.length})
        if (!(await Dialog.confirm(content))) return
    } catch (error) {
        if (isCurrentFolder(request, id, folder)) Dialog.tipError(mapError(error))
        return
    }
    if (!canDelete() || files.some(({file, name}) => file.name !== name)) return
    const loading = Dialog.loadingOn(t('device.fileDeleting'))
    const failed: string[] = []
    let deleted = 0
    try {
        for (const f of files) {
            if (!canDelete() || f.file.name !== f.name) return
            try {
                await window.$mapi.adb.fileDelete(id, f.path)
                deleted++
            } catch (e: any) {
                failed.push(`${f.name}：${mapError(e?.message || e || '')}`)
            }
        }
    } finally {
        loading.close()
    }
    if (!isCurrentFolder(request, id, folder) || locked.value) return
    // 删除来源后清空旧路径，避免稍后对同名新文件执行此前的剪切。
    const clip = clipboard.value
    if (deleted && clip?.folder === folder) {
        const deletedNames = new Set(files.map(({name}) => name))
        if (clip.files.some((file) => deletedNames.has(file.name))) resetActions()
    }
    if (failed.length === 0) {
        Dialog.tipSuccess(t('device.fileDeleteSuccess'))
    } else if (deleted === 0) {
        Dialog.tipError(`${t('common.failed')}：${failed.join('、')}`)
    } else {
        Dialog.tipError(
            t('device.fileDeletePartial', {
                success: `${deleted}`,
                failed: `${failed.length}`,
            }) + `：${failed.join('、')}`,
        )
    }
    await doRefresh()
}

function uploadPath(path: string) {
    if (visible.value && !readError.value && !folderLoading.value)
        return enqueueUploads(device.value, filePath.value, [path], installApk.value)
}

/** 系统选择器返回时核对设备和目录，关窗、改路径、同 ID 重连均放弃旧选择。 */
// 文件管理的默认接收目录跟随存储设置，独立于其它文件对话框记忆的最近路径。
async function downloadFolder(request: number) {
    const {file} = window.$mapi
    const path = await file.hubFullPath('Files')
    if (request !== refreshId) return
    await file.mkdir(path)
    if (!(await file.isDirectory(path))) throw new Error('FileConflict')
    return path
}

async function pickTransfer(direction: 'upload' | 'uploadFolder' | 'download' | 'openSaveFolder') {
    if (locked.value || folderLoading.value || readError.value || !visible.value) return
    const request = refreshId
    const source = device.value
    const id = source.id
    const folder = filePath.value
    const entries = checkedFileRecords.value.map(({name, isDirectory, sizeBytes}) => ({name, isDirectory, sizeBytes}))
    if (direction === 'download' && !entries.length) {
        Dialog.tipError(t('device.fileSelectFirst'))
        return
    }
    choosing.value = true
    try {
        const {file} = window.$mapi
        if (direction === 'openSaveFolder') {
            const path = await downloadFolder(request)
            if (!path || !isCurrentFolder(request, id, folder)) return
            const error: unknown = await window.$mapi.app.openPath(path)
            if (error) throw new Error(String(error))
        } else if (direction !== 'download') {
            const paths =
                direction === 'uploadFolder'
                    ? await file.openDirectory({
                          title: t('device.fileUploadFolder'),
                          properties: ['openDirectory', 'multiSelections'],
                      })
                    : await file.openFile({properties: ['multiSelections']})
            if (paths && isCurrentFolder(request, id, folder))
                enqueueUploads(source, folder, Array.isArray(paths) ? paths : [paths], installApk.value)
        } else {
            // 根目录失效时仍允许用户手动选择可写位置。
            const defaultPath = await downloadFolder(request).catch(() => undefined)
            if (!isCurrentFolder(request, id, folder)) return
            const local = await file.openDirectory(defaultPath ? {defaultPath} : {})
            if (local && isCurrentFolder(request, id, folder)) enqueueDownloads(source, folder, local, entries)
        }
    } catch (error) {
        if (isCurrentFolder(request, id, folder)) Dialog.tipError(mapError(error))
    } finally {
        if (request === refreshId) choosing.value = false
    }
}
const doUpload = () => pickTransfer('upload')
const doDownload = () => pickTransfer('download')

function dragOver(event: DragEvent) {
    if (!event.dataTransfer?.types.includes('Files')) return
    dropping.value = !!(
        visible.value &&
        !isEditPath.value &&
        !detail.value &&
        !locked.value &&
        !readError.value &&
        !folderLoading.value
    )
    event.dataTransfer.dropEffect = dropping.value ? 'copy' : 'none'
}

function dropFiles(event: DragEvent) {
    if (!dropping.value) return
    dropping.value = false
    if (!visible.value || isEditPath.value || detail.value || locked.value || readError.value || folderLoading.value)
        return
    try {
        const paths = Array.from(event.dataTransfer?.files || [], (file) => window.$mapi.file.pathForFile(file))
        if (!paths.length || paths.some((path) => !path)) return Dialog.tipError(t('device.dropLocalFilesOnly'))
        enqueueUploads(device.value, filePath.value, paths, installApk.value)
    } catch (error) {
        Dialog.tipError(mapError(error))
    }
}

const toggleView = () => {
    isListView.value = !isListView.value
}

const toggleSortByName = () => toggleSort('name')
const toggleSortByModifiedTime = () => toggleSort('updateTime')

function testSeed() {
    visible.value = false
    reset()
    failedPath.value = ''
    folderError.value = ''
    isEditPath.value = false
    device.value = {
        id: 'test-device',
        name: t('device.testDevice'),
        type: 'usb',
        status: EnumDeviceStatus.CONNECTED,
    } as DeviceRecord
    filePath.value = '/sdcard'
    visible.value = true
    refreshId++
    folderLoading.value = false
    filePathEditing.value = ''
    fileRecords.value = [
        toFileRecord({
            name: 'Download',
            type: 'directory',
            size: '0B',
            sizeBytes: 0,
            updateTime: '2024-01-01 10:00:00',
        }),
        toFileRecord({name: 'demo.txt', type: 'file', size: '12B', sizeBytes: 12, updateTime: '2024-01-02 10:00:00'}),
    ]
}

function selectFirst() {
    if (fileRecords.value[0]) fileRecords.value[0].checked = true
}

function testEditPath(path: string) {
    isEditPath.value = true
    filePathEditing.value = path
    filePath.value = path
    isEditPath.value = false
}

const deviceStore = useDeviceStore()

onMounted(() => {
    testActionSet('device.fileManager.show', () => {
        const record = deviceStore.records[0]
        if (record) show(record)
    })
    testActionSet('device.fileManager.seed', () => testSeed())
    testActionSet('device.fileManager.toggleView', () => toggleView())
    testActionSet('device.fileManager.sortByName', () => toggleSortByName())
    testActionSet('device.fileManager.sortByModifiedTime', () => toggleSortByModifiedTime())
    testActionSet('device.fileManager.sortBySizeAsc', () => setSort('size', 'asc'))
    testActionSet('device.fileManager.sortBySizeDesc', () => setSort('size', 'desc'))
    testActionSet('device.fileManager.sortByTimeAsc', () => setSort('updateTime', 'asc'))
    testActionSet('device.fileManager.editPath', (path: string) => testEditPath(path))
    testActionSet('device.fileManager.up', () => testEditPath(''))
    testActionSet('device.fileManager.selectFirst', () => selectFirst())
    testActionSet('device.fileManager.uploadPath', (path: string) => uploadPath(path))
})

onUnmounted(() => {
    invalidateFolder()
    testActionUnset('device.fileManager.show')
    testActionUnset('device.fileManager.seed')
    testActionUnset('device.fileManager.toggleView')
    testActionUnset('device.fileManager.sortByName')
    testActionUnset('device.fileManager.sortByModifiedTime')
    testActionUnset('device.fileManager.sortBySizeAsc')
    testActionUnset('device.fileManager.sortBySizeDesc')
    testActionUnset('device.fileManager.sortByTimeAsc')
    testActionUnset('device.fileManager.editPath')
    testActionUnset('device.fileManager.up')
    testActionUnset('device.fileManager.selectFirst')
    testActionUnset('device.fileManager.uploadPath')
})

function toggleDialog(open: boolean, payload?: DeviceRecord | {device: DeviceRecord; source: string}) {
    if (!open) visible.value = false
    else if (payload && 'device' in payload) show(payload.device, payload.source)
    else if (payload) show(payload)
}
defineExpose({
    toggleDialog,
    show,
    testSeed,
    doOpen,
    doUp,
    doEditPath,
    doEditPathConfirm,
    doDelete,
    doUpload,
    doDownload,
    uploadPath,
    toggleView,
    toggleSortByName,
    toggleSortByModifiedTime,
    setSort,
    selectFirst,
    testEditPath,
})
</script>

<template>
    <a-modal
        v-model:visible="visible"
        width="min(1000px, 95vw)"
        modal-class="modal-independent-scroll device-files"
        @keydown="onKeydown"
        @close="restoreFocus"
        :footer="false"
        title-align="start"
    >
        <template #title>
            {{ $t('device.fileManager') }}
        </template>
        <div style="height: min(72vh, 100vh - 120px); margin: -0.5rem">
            <DeviceFileProperties
                v-if="detail?.properties && visible"
                :key="device.id + ':' + detail.path"
                :device-id="device.id"
                :path="detail.path"
                :file="detail.file"
                @close="closeDetail"
            />
            <DeviceFilePreview
                v-else-if="detail && visible"
                :key="device.id + ':' + detail.path"
                :device-id="device.id"
                :path="detail.path"
                :name="detail.file.name"
                :size="detail.file.size"
                @close="closeDetail"
                @download="downloadPreview"
            />
            <div v-show="!detail" class="flex flex-col h-full">
                <div class="flex-shrink-0 flex items-center gap-1">
                    <template v-if="!isEditPath">
                        <a-button
                            :title="$t('device.fileBack')"
                            :aria-label="$t('device.fileBack')"
                            :disabled="locked || !backTarget"
                            @click="navigate(backTarget, failedPath ? 'push' : 'back')"
                            ><template #icon><i-lucide-arrow-left /></template
                        ></a-button>
                        <a-button
                            :title="$t('device.fileForward')"
                            :aria-label="$t('device.fileForward')"
                            :disabled="locked || !forwardPath"
                            @click="navigate(forwardPath, 'forward')"
                            ><template #icon><i-lucide-arrow-right /></template
                        ></a-button>
                        <a-button
                            :title="$t('device.fileParent')"
                            :aria-label="$t('device.fileParent')"
                            :disabled="locked || isRootPath"
                            @click="doUp"
                            ><template #icon><i-lucide-arrow-up /></template
                        ></a-button>
                        <a-button
                            :title="$t('device.fileHome')"
                            :aria-label="$t('device.fileHome')"
                            :disabled="locked || folderLoading"
                            @click="navigate('/sdcard')"
                            ><template #icon><i-lucide-house /></template
                        ></a-button>
                        <a-button
                            :title="$t('device.fileCameraFolder')"
                            :aria-label="$t('device.fileCameraFolder')"
                            :disabled="locked || folderLoading"
                            @click="navigate('/sdcard/DCIM')"
                            ><template #icon><i-lucide-camera /></template
                        ></a-button>
                        <div class="hidden lg:flex items-center gap-1">
                            <a-button
                                v-for="(label, key) in locationLabels"
                                :key="key"
                                size="small"
                                :disabled="locked || folderLoading"
                                @click="navigate(fileLocations[key][0], 'push', key)"
                            >
                                {{ $t(label) }}
                            </a-button>
                        </div>
                        <div class="lg:hidden">
                            <DeviceMenu v-if="visible" :key="device.id" trigger="click">
                                <a-button
                                    :title="$t('device.fileLocations')"
                                    :aria-label="$t('device.fileLocations')"
                                    :disabled="locked || folderLoading"
                                >
                                    <template #icon><i-lucide-folder-open /></template>
                                </a-button>
                                <template #content>
                                    <a-doption
                                        v-for="(label, key) in locationLabels"
                                        :key="key"
                                        :disabled="locked || folderLoading"
                                        @click="navigate(fileLocations[key][0], 'push', key)"
                                    >
                                        {{ $t(label) }}
                                    </a-doption>
                                </template>
                            </DeviceMenu>
                        </div>
                        <div
                            class="file-path flex flex-1 min-w-0 items-center border border-solid border-gray-200 rounded h-10"
                        >
                            <div ref="breadcrumbs" class="flex items-center overflow-x-auto whitespace-nowrap">
                                <button type="button" @click="navigate('/')" :disabled="locked">/</button>
                                <template v-for="(part, index) in filePathSeg" :key="index">
                                    <span v-if="index" class="text-gray-400">/</span>
                                    <button
                                        type="button"
                                        @click="navigate('/' + filePathSeg.slice(0, index + 1).join('/'))"
                                        :disabled="locked"
                                    >
                                        {{ part }}
                                    </button>
                                </template>
                            </div>
                            <button
                                ref="pathButton"
                                type="button"
                                :title="displayedPath"
                                :aria-label="$t('device.fileEditPath') + ' ' + displayedPath"
                                :disabled="locked"
                                @click="doEditPath"
                                class="flex flex-auto min-w-8 justify-end items-center h-full"
                            >
                                <i-lucide-pencil />
                            </button>
                        </div>
                        <a-button
                            :aria-label="favoriteLabel"
                            :title="favoriteLabel"
                            :disabled="
                                savingFavorite || locked || folderLoading || (!!readError && !isFavorite(displayedPath))
                            "
                            @click="saveFavorite(displayedPath, !isFavorite(displayedPath))"
                        >
                            <template #icon
                                ><i-lucide-bookmark :class="{'text-amber-500 fill-current': isFavorite(displayedPath)}"
                            /></template>
                        </a-button>
                        <DeviceMenu v-if="visible" :key="device.id" trigger="click">
                            <a-button
                                :aria-label="$t('device.fileFavorites')"
                                :title="$t('device.fileFavorites')"
                                :disabled="locked"
                            >
                                <template #icon><i-lucide-star /></template>
                            </a-button>
                            <template #content>
                                <div class="max-h-[45vh] max-w-[60vw] overflow-auto">
                                    <a-doption v-if="!favorites.length" disabled>{{
                                        $t('device.fileFavoritesEmpty')
                                    }}</a-doption>
                                    <div v-for="path in favorites" :key="path" class="file-favorite flex items-center">
                                        <a-doption class="min-w-0 flex-1" :title="path" @click="navigate(path)">
                                            <template #icon><i-lucide-folder /></template>
                                            <span class="block break-all whitespace-normal font-medium">{{
                                                path.split('/').pop() || '/'
                                            }}</span>
                                            <span class="block break-all whitespace-normal text-xs opacity-70">{{
                                                path
                                            }}</span>
                                        </a-doption>
                                        <a-doption
                                            class="w-auto shrink-0"
                                            :disabled="savingFavorite || locked"
                                            :title="$t('device.fileFavoriteRemove')"
                                            :aria-label="$t('device.fileFavoriteRemove') + ' ' + path"
                                            @click="saveFavorite(path, false)"
                                            ><i-lucide-x
                                        /></a-doption>
                                    </div>
                                </div>
                            </template>
                        </DeviceMenu>
                        <a-button
                            :title="$t('common.refresh')"
                            :aria-label="$t('common.refresh')"
                            :disabled="locked || folderLoading"
                            @click="doRefresh"
                            ><template #icon><i-lucide-refresh-cw /></template
                        ></a-button>
                    </template>
                    <div v-else class="h-10 w-full flex items-center">
                        <a-input ref="inputRef" v-model="filePathEditing" :aria-label="$t('device.fileEditPath')">
                            <template #prepend>
                                <button type="button" :aria-label="$t('common.cancel')" @click="finishEditPath">
                                    <i-lucide-x />
                                </button>
                            </template>
                            <template #append>
                                <button type="button" :aria-label="$t('common.confirm')" @click="doEditPathConfirm">
                                    <i-lucide-check />
                                </button>
                            </template>
                        </a-input>
                    </div>
                </div>
                <button
                    type="button"
                    v-if="active.length"
                    class="flex items-center gap-2 text-xs text-left mt-1 min-w-0"
                    @click="emit('transfers')"
                >
                    <span class="shrink-0"
                        >{{ $t(waiting ? 'device.transfer.review' : 'device.transfer.title') }} ·
                        {{ active.length }}</span
                    >
                    <span v-if="currentItem?.installation === 'installing'" class="truncate">
                        {{ $t('device.transfer.installing', {name: currentItem.target.split('/').pop()}) }}
                    </span>
                    <template v-else-if="currentItem">
                        <span class="truncate">{{ currentItem.source }}</span>
                        <span class="shrink-0">{{
                            currentItem.total
                                ? Math.min(99, Math.floor((currentItem.bytes * 100) / currentItem.total)) + '%'
                                : currentItem.bytes + ' B'
                        }}</span>
                    </template>
                </button>
                <div class="py-2 flex flex-wrap gap-y-1 items-center" :inert="isEditPath || undefined">
                    <a-button
                        class="mr-1"
                        :aria-label="$t('device.fileCreateFolder')"
                        :title="$t('device.fileCreateFolder')"
                        :disabled="locked || !!readError || folderLoading"
                        @click="fileAction('mkdir')"
                    >
                        <template #icon><i-lucide-folder-plus /></template>
                    </a-button>
                    <a-button class="mr-1" @click="doUpload" :disabled="locked || !!readError || folderLoading">
                        <template #icon>
                            <i-lucide-upload />
                        </template>
                        {{ $t('common.addFile') }}
                    </a-button>
                    <a-button
                        class="mr-1"
                        :title="$t('device.fileUploadFolder')"
                        :aria-label="$t('device.fileUploadFolder')"
                        :disabled="locked || !!readError || folderLoading"
                        @click="pickTransfer('uploadFolder')"
                    >
                        <template #icon><i-lucide-folder-up /></template>
                        <span class="hidden lg:inline">{{ $t('device.fileUploadFolder') }}</span>
                    </a-button>
                    <a-button class="mr-1" @click="doDownload" :disabled="locked || !checkedFileRecords.length">
                        <template #icon>
                            <i-lucide-download />
                        </template>
                        {{ $t('common.download') }}
                    </a-button>
                    <a-button class="mr-1" @click="doDelete" :disabled="checkedFileRecords.length === 0 || locked">
                        <template #icon>
                            <i-lucide-trash-2 />
                        </template>
                        {{ $t('common.delete') }}
                    </a-button>
                    <a-button
                        class="mr-1"
                        @click="addBackup()"
                        :disabled="locked || !!readError || folderLoading"
                        :title="$t('device.backup.add') + ' · ' + filePath"
                        :aria-label="$t('device.backup.add') + ' · ' + filePath"
                    >
                        <template #icon><i-lucide-archive /></template>
                        <span class="hidden lg:inline">{{ $t('device.backup.add') }}</span>
                    </a-button>
                    <a-button
                        class="mr-1"
                        @click="emit('transfers')"
                        :title="$t('device.transfer.title')"
                        :aria-label="$t('device.transfer.title')"
                    >
                        <template #icon><i-lucide-arrow-down-up /></template>
                    </a-button>
                    <a-button class="mr-1" @click="toggleView">
                        <template #icon>
                            <i-lucide-list v-if="isListView" />
                            <i-lucide-layout-grid v-else />
                        </template>
                        {{ isListView ? $t('common.viewGrid') : $t('common.viewList') }}
                    </a-button>
                    <a-dropdown trigger="click">
                        <a-button class="mr-1">
                            <template #icon>
                                <i-lucide-chevron-up v-if="currentSort.order === 'asc'" />
                                <i-lucide-chevron-down v-else />
                            </template>
                            {{ $t(sortLabels[currentSort.field]) }}
                        </a-button>
                        <template #content>
                            <a-doption
                                v-for="opt in SORT_OPTIONS"
                                :key="opt.field + '-' + opt.order"
                                @click="setSort(opt.field, opt.order)"
                            >
                                <template #icon>
                                    <i-lucide-check
                                        v-if="currentSort.field === opt.field && currentSort.order === opt.order"
                                    />
                                </template>
                                {{ $t(opt.labelKey) }}
                                <span v-if="opt.order === 'asc'">↑</span>
                                <span v-else>↓</span>
                            </a-doption>
                        </template>
                    </a-dropdown>
                    <label class="flex items-center gap-1 text-xs ml-1">
                        <input type="checkbox" v-model="installApk" :disabled="locked" />
                        {{ $t('device.fileInstallApk') }}
                    </label>
                </div>
                <div v-if="folderReadOnly" role="status" class="text-xs text-amber-600 pb-1">
                    {{ $t('device.fileFolderReadOnly') }}
                </div>
                <div v-if="editor" class="file-editor flex items-center gap-2 pb-2">
                    <label for="device-entry-name">{{
                        $t(editor.original ? 'device.fileRename' : 'device.fileCreateFolder')
                    }}</label>
                    <input
                        id="device-entry-name"
                        ref="nameInput"
                        v-model="entryName"
                        class="min-w-0 flex-1 rounded border border-solid border-gray-300 bg-transparent px-2 py-1"
                        :disabled="!!progress"
                        @input="actionError = ''"
                    />
                    <a-button type="primary" :disabled="!!progress" @click="saveName">{{
                        $t('common.confirm')
                    }}</a-button>
                    <a-button :disabled="!!progress" @click="cancelEdit">{{ $t('common.cancel') }}</a-button>
                </div>
                <div v-if="conflict" class="file-conflict pb-2" role="group" aria-labelledby="file-conflict-label">
                    <div id="file-conflict-label" role="status" class="break-all max-h-16 overflow-auto">
                        {{
                            $t(conflict.kind === 'file' ? 'device.fileAskReplace' : 'device.fileAskMerge', {
                                name: conflict.name,
                            })
                        }}
                    </div>
                    <div class="flex flex-wrap items-center gap-2 pt-1">
                        <a-button @click="decide(true)">{{
                            $t(conflict.kind === 'file' ? 'device.fileReplace' : 'device.fileMerge')
                        }}</a-button>
                        <button
                            type="button"
                            ref="skipButton"
                            class="arco-btn arco-btn-secondary arco-btn-size-default"
                            @click="decide(false)"
                        >
                            {{ $t('device.fileSkip') }}
                        </button>
                        <a-button @click="decide(true, true)">{{
                            $t(conflict.kind === 'file' ? 'device.fileReplaceAll' : 'device.fileMergeAll')
                        }}</a-button>
                        <a-button @click="decide(false, true)">{{ $t('device.fileSkipAll') }}</a-button>
                    </div>
                </div>
                <div v-else-if="progress" role="status" class="truncate pb-2" :title="progress">{{ progress }}</div>
                <div
                    v-else-if="clipboard && !editor"
                    class="file-clipboard flex items-center gap-2 pb-2"
                    :inert="isEditPath || undefined"
                >
                    <span role="status" class="min-w-0 flex-1 truncate" :title="clipboard.folder">
                        {{
                            $t(clipboard.mode === 'copy' ? 'device.fileCopyReady' : 'device.fileCutReady', {
                                count: clipboard.files.length,
                                folder: clipboard.folder,
                            })
                        }}
                    </span>
                    <a-button
                        type="primary"
                        :disabled="locked || folderLoading || !!readError"
                        @click="fileAction('paste')"
                        >{{ $t('device.filePaste') }}</a-button
                    >
                    <a-button :disabled="locked" @click="resetActions">{{ $t('common.cancel') }}</a-button>
                </div>
                <div v-if="actionError" role="alert" class="max-h-16 overflow-auto break-all pb-1 text-red-600">
                    {{ actionError }}
                </div>
                <div
                    class="relative flex flex-col flex-1 min-h-0"
                    @dragover.prevent.stop="dragOver"
                    @dragleave.self="dropping = false"
                    @drop.prevent.stop="dropFiles"
                >
                    <div
                        v-if="dropping"
                        class="absolute inset-0 z-20 bg-white/90 dark:bg-gray-800/90 flex items-center justify-center border-2 border-dashed border-blue-400 rounded p-4 break-all"
                        @dragleave="dropping = false"
                    >
                        {{ $t('device.dropUploads', {folder: filePath}) }}
                    </div>
                    <DeviceFileList
                        :files="sortedFileRecords"
                        v-model:options="options"
                        :hidden-count="fileRecords.length - visibleFiles.length"
                        :active="visible && !detail"
                        :can-paste="!!clipboard"
                        :favorited="isFavorite(favoriteTarget)"
                        :saving-favorite="savingFavorite"
                        @favorite="saveFavorite(favoriteTarget, true)"
                        @action="fileAction"
                        :sort="currentSort"
                        @sort="toggleSort"
                        @properties="doOpen($event, true)"
                        :list-view="isListView"
                        :disabled="locked || !!readError || folderLoading"
                        :inert="isEditPath || locked || undefined"
                        @open="doOpen"
                        @download="doDownload"
                        @delete="doDelete"
                        @refresh="doRefresh"
                        @upload="doUpload"
                        @upload-folder="pickTransfer('uploadFolder')"
                        @open-save-folder="pickTransfer('openSaveFolder')"
                        @backup="addBackup"
                    >
                        <div v-if="readError" role="alert" class="break-all">
                            <div class="text-red-600">
                                {{ $t('device.fileListError') }} · {{ failedPath || filePath || '/' }}
                            </div>
                            <div>{{ readError }}</div>
                            <a-button class="mt-2" @click="doRefresh">{{ $t('common.refresh') }}</a-button>
                        </div>
                        <div
                            v-else-if="folderLoading"
                            class="flex items-center justify-center gap-2 py-6"
                            role="status"
                        >
                            <i-lucide-loader class="animate-spin" aria-hidden="true" />
                            {{ $t('common.loading') }}
                        </div>
                        <div v-else role="status">
                            {{ $t(fileRecords.length ? 'device.fileFiltered' : 'device.fileDirectoryEmpty') }}
                        </div>
                    </DeviceFileList>
                </div>
            </div>
        </div>
    </a-modal>
</template>

<style lang="less">
.device-files {
    .file-path button {
        padding: 4px 8px;
        &:hover {
            background: var(--color-fill-2);
        }
    }
    :focus-visible,
    .arco-input-wrapper:focus-within,
    .arco-checkbox:focus-within {
        outline: 2px solid var(--color-primary);
        outline-offset: 1px;
    }
}
</style>
