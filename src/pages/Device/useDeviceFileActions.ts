import {computed, nextTick, ref, type Ref} from 'vue'
import {t} from '../../lang'
import {Dialog} from '../../lib/dialog'
import {mapError} from '../../lib/error'
import type {FileOperation} from '../../../electron/mapi/adb/fileOperation'
import type {FileRecord} from './DeviceFileList.vue'

export type FileAction = FileOperation | 'paste'

type ConflictKind = 'file' | 'directory'
type Decision = {accept: boolean; all: boolean}

type Clipboard = {
    mode: 'copy' | 'move'
    folder: string
    files: FileRecord[]
}

export const joinPath = (base: string, name: string) => base.replace(/\/+$/, '') + '/' + name

/** 设备内操作只在当前文件窗口和连接中有效。目录导航保留剪贴板，重连时清空。 */
export function useDeviceFileActions(
    deviceId: () => string,
    folder: Ref<string>,
    records: Ref<FileRecord[]>,
    selected: Ref<FileRecord[]>,
    refresh: () => Promise<void>,
    restoreFocus: () => void,
) {
    const clipboard = ref<Clipboard>()
    const editor = ref<{original?: string}>()
    const nameInput = ref<HTMLInputElement>()
    const name = ref('')
    const progress = ref('')
    const error = ref('')
    const busy = computed(() => !!editor.value || !!progress.value)
    const conflict = ref<{kind: ConflictKind; name: string}>()
    const skipButton = ref<HTMLButtonElement>()
    let pending: ((decision: Decision) => void) | undefined
    let session = 0

    // 每次只等待一个决定。切换连接、关窗和卸载也必须释放等待中的批次。
    function decide(accept: boolean, all = false) {
        conflict.value = undefined
        pending?.({accept, all})
        pending = undefined
    }

    function ask(kind: ConflictKind, name: string) {
        conflict.value = {kind, name}
        nextTick(() => skipButton.value?.focus())
        return new Promise<Decision>((resolve) => {
            pending = resolve
        })
    }

    function reset() {
        session++
        decide(false)
        editor.value = undefined
        clipboard.value = undefined
        progress.value = ''
        error.value = ''
        name.value = ''
    }

    function cancelEdit() {
        if (progress.value) return
        editor.value = undefined
        error.value = ''
        nextTick(restoreFocus)
    }

    function run(action: FileAction) {
        if (busy.value) return
        error.value = ''
        if (action === 'paste') return paste()
        if (action === 'copy' || action === 'move') {
            if (!selected.value.length) return
            clipboard.value = {mode: action, folder: folder.value, files: [...selected.value]}
            return
        }
        if (action === 'rename' && selected.value.length !== 1) return
        const original = action === 'rename' ? selected.value[0].name : undefined
        editor.value = {original}
        name.value = original ?? ''
        nextTick(() => {
            nameInput.value?.focus()
            nameInput.value?.select()
        })
    }

    async function saveName() {
        if (!editor.value || progress.value) return
        const {original} = editor.value
        const next = name.value
        if (!next.trim() || next === '.' || next === '..' || /[\/\0\r\n]/.test(next)) {
            error.value = t('device.fileInvalidName')
            return
        }
        if (original === next) return cancelEdit()
        if (records.value.some((file) => file.name === next)) {
            error.value = t('device.fileConflict')
            return
        }
        const current = session
        const source = original ? joinPath(folder.value, original) : ''
        error.value = ''
        progress.value = t(original ? 'device.fileRenaming' : 'device.fileCreating')
        try {
            await window.$mapi.adb.fileOperation(
                deviceId(),
                original ? 'rename' : 'mkdir',
                source,
                joinPath(folder.value, next),
            )
        } catch (e) {
            if (current !== session) return
            progress.value = ''
            error.value = mapError(e)
            nextTick(() => nameInput.value?.focus())
            return
        }
        if (current !== session) return
        progress.value = ''
        editor.value = undefined
        if (
            original &&
            clipboard.value?.folder === folder.value &&
            clipboard.value.files.some((file) => file.name === original)
        ) {
            clipboard.value = undefined
        }
        await refresh()
        if (current === session) restoreFocus()
    }

    type Source = Pick<FileRecord, 'name' | 'sizeBytes' | 'updateTime'> & {type: string}
    function verifySource(file: FileRecord, source?: Source) {
        if (!source) throw new Error('FileMissing')
        if (
            (source.type === 'directory') !== file.isDirectory ||
            source.sizeBytes !== file.sizeBytes ||
            source.updateTime !== file.updateTime
        )
            throw new Error('FileSourceChanged')
    }

    async function paste() {
        const clip = clipboard.value
        if (!clip) return
        const destination = folder.value
        const id = deviceId()
        const current = session
        // 在发出首个写请求前先检查整批，路径别名由设备端再做物理路径校验。
        for (const file of clip.files) {
            const source = joinPath(clip.folder, file.name)
            const target = joinPath(destination, file.name)
            if (source === target || source.startsWith(target + '/')) {
                error.value = t('device.fileParentConflict')
                return
            }
            if (file.isDirectory && (destination === source || destination.startsWith(source + '/'))) {
                error.value = t('device.fileRecursive')
                return
            }
        }

        progress.value = t('common.loading')
        const listSources = async () => {
            const files: Source[] = await window.$mapi.adb.fileList(id, clip.folder)
            return new Map(files.map((file) => [file.name, file]))
        }
        let sources: Map<string, Source>
        try {
            sources = await listSources()
        } catch (e) {
            if (current !== session) return
            progress.value = ''
            error.value = mapError(e)
            return
        }
        if (current !== session) return
        // 决策仅在本次粘贴中有效，文件替换和目录合并需要分别确认。
        const policy: Partial<Record<ConflictKind, boolean>> = {}
        let skipped = 0
        const failures: FileRecord[] = []
        const messages: string[] = []
        const total = clip.files.length
        for (const [index, file] of clip.files.entries()) {
            if (current !== session) return
            progress.value = t(clip.mode === 'copy' ? 'device.fileCopying' : 'device.fileMoving', {
                index: index + 1,
                total,
                name: file.name,
            })
            try {
                const from = joinPath(clip.folder, file.name)
                const to = joinPath(destination, file.name)
                verifySource(file, sources.get(file.name))
                try {
                    await window.$mapi.adb.fileOperation(id, clip.mode, from, to)
                    continue
                } catch (e) {
                    if (current !== session) return
                    const code = file.isDirectory ? 'FileDirectoryConflict' : 'FileReplaceConflict'
                    if (!String(e).includes(code)) throw e
                }

                const kind = file.isDirectory ? 'directory' : 'file'
                let accepted = policy[kind]
                if (accepted === undefined) {
                    const result = await ask(kind, file.name)
                    if (current !== session) return
                    if (result.all) policy[kind] = result.accept
                    accepted = result.accept
                    // 用户等待期间源文件可能发生变化，刷新整批的源快照。
                    if (accepted) {
                        sources = await listSources()
                        if (current !== session) return
                        verifySource(file, sources.get(file.name))
                    }
                }
                if (!accepted) {
                    skipped++
                    continue
                }
                await window.$mapi.adb.fileOperation(
                    id,
                    clip.mode,
                    from,
                    to,
                    file.isDirectory ? {merge: true} : {replace: true},
                )
            } catch (e) {
                failures.push(file)
                messages.push(file.name + ' · ' + mapError(e))
            }
        }
        if (current !== session) return
        // 部分失败仅保留待重试项，成功剪切的路径可能已被新的同名文件占用。
        const result = t('device.transfer.summary', {
            success: total - failures.length - skipped,
            total,
            failed: failures.length,
            skipped,
        })
        if (failures.length) {
            clipboard.value = {...clip, files: failures}
            error.value =
                (skipped ? result : t('device.fileBatchFailed', {failed: failures.length, total})) +
                ' · ' +
                messages.join(' / ')
        } else {
            if (clip.mode === 'move') clipboard.value = undefined
            Dialog.tipSuccess(
                skipped ? result : t(clip.mode === 'move' ? 'device.fileMoved' : 'device.fileCopied', {total}),
            )
        }
        progress.value = ''
        await refresh()
        if (current === session) restoreFocus()
    }

    return {
        clipboard,
        conflict,
        decide,
        skipButton,
        editor,
        name,
        nameInput,
        progress,
        error,
        busy,
        reset,
        cancelEdit,
        run,
        saveName,
    }
}
