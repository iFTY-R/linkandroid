import {randomUUID} from 'node:crypto'
import {posix} from 'node:path'
import {quoteDevicePath} from './upload'
import {deviceFileError} from './fileError'

export type FileOperation = 'mkdir' | 'rename' | 'copy' | 'move'
export type FileOperationOptions = {replace?: boolean; merge?: boolean}

function validPath(path: string) {
    return (
        typeof path === 'string' &&
        path.startsWith('/') &&
        !/[\0\r\n]/.test(path) &&
        path
            .slice(1)
            .split('/')
            .every((part) => part && part !== '.' && part !== '..')
    )
}

// 先独占创建暂存目录，再注册清理。-P 保留链接，避免递归跟随。
const stageCopy = `
    mkdir "$stage" || exit 1
    trap 'rm -rf "$stage"' EXIT
    cp -RP "$source" "$stage/item" || exit 1
    present "$source" || fail FileMissing
    input="$stage/item"
`

// 首次粘贴时由设备判断冲突类型，避免直接依赖可能已经过期的界面列表。
const detectConflict = `
    dir "$source" && dir "$target" && fail FileDirectoryConflict
    [ -f "$source" ] && [ -f "$target" ] && fail FileReplaceConflict
    fail FileConflict
`

// 替换只允许普通文件。记录源及目标的设备号、inode、大小、修改及状态变更时间。
// 仅允许同卷提交，避免跨卷 mv 先清空目标再复制，遇空间不足时破坏旧文件。
const replaceFile = `
    regular() { [ -f "$1" ] && [ ! -L "$1" ]; }
    version() { stat -c '%d:%i:%s:%Y:%Z' "$1"; }
    regular "$source" && regular "$target" || fail FileConflict
    before=$(version "$source") || exit 1
    previous=$(version "$target") || exit 1
    stage_input
    regular "$source" && regular "$target" && regular "$input" || fail FileConflict
    [ "$(version "$source")" = "$before" ] || fail FileSourceChanged
    [ "$(version "$target")" = "$previous" ] || fail FileConflict
    [ "$(stat -c %d "$input")" = "\${previous%%:*}" ] || exit 1
    mv -fT "$input" "$target" || exit 1
    present "$input" && exit 1
`

// 两遍遍历同名目录，第一遍发现任何子项冲突就退出。第二遍只移动不存在的子项，
// 逐层用 rmdir 移除已搬空的源目录。并发新增文件会使 rmdir 失败并保留源项。
const mergeDirectory = `
    merge_tree() {
        local child dest
        dir "$1" && dir "$2" || fail FileMergeConflict
        [ -r "$1" ] && [ -x "$1" ] && [ -x "$2" ] || fail FilePermissionDenied
        local left right
        left=$(identity "$1") || exit 1
        right=$(identity "$2") || exit 1
        [ "$left" != "$right" ] || fail FileParentConflict
        for child in "$1"/* "$1"/.[!.]* "$1"/..?*; do
            present "$child" || continue
            dest="$2/\${child##*/}"
            if present "$dest"; then
                merge_tree "$child" "$dest" "$3"
            elif [ "$3" = commit ]; then
                commit "$child" "$dest" FileMergeConflict
            fi
        done
        if [ "$3" = commit ]; then rmdir "$1" || exit 1; fi
    }
    merge_tree "$source" "$target" check
    stage_input
    [ "$(identity "$source")" = "$origin" ] || fail FileSourceChanged
    [ "$(identity "$target")" = "$existing" ] || fail FileConflict
    merge_tree "$input" "$target" commit
`

/** 仅在用户明确授权后执行同类冲突处理。默认不覆盖文件或合并目录。 */
export async function runFileOperation(
    shell: (command: string) => Promise<string>,
    operation: FileOperation,
    source: string,
    target: string,
    options?: FileOperationOptions,
) {
    const paste = operation === 'copy' || operation === 'move'
    const resolveConflict = options?.replace === true || options?.merge === true
    if (
        !['mkdir', 'rename', 'copy', 'move'].includes(operation) ||
        !validPath(target) ||
        (operation === 'mkdir' ? source !== '' : !validPath(source)) ||
        (operation === 'rename' && posix.dirname(source) !== posix.dirname(target)) ||
        (resolveConflict && (!paste || posix.basename(source) !== posix.basename(target))) ||
        (options?.replace && options.merge)
    ) {
        throw new Error('FileInvalidPath')
    }
    const sameName = paste && posix.basename(source) === posix.basename(target)
    let collision = sameName ? detectConflict : 'fail FileConflict'
    if (options?.replace === true) collision = replaceFile
    if (options?.merge === true) collision = mergeDirectory

    // 双向检查物理祖先，区分“复制到自身内部”和“将父目录当作同名目标”。
    // mv -n 遇冲突也可能返回成功，必须验证来源已消失。-T 避免移入同名目录。
    const command = `
        source=${quoteDevicePath(source)}
        target=${quoteDevicePath('./' + posix.basename(target))}
        stage=./.linkandroid-${randomUUID()}.part
        fail() { printf '%s' "$1"; exit 1; }
        present() { [ -e "$1" ] || [ -L "$1" ]; }
        dir() { [ -d "$1" ] && [ ! -L "$1" ]; }
        identity() { stat -L -c '%d:%i' "$1"; }
        check_ancestor() {
            local ancestor current
            ancestor=$2
            while [ -n "$ancestor" ]; do
                current=$(identity "$ancestor") || exit 1
                [ "$current" != "$1" ] || fail "$3"
                ancestor=\${ancestor%/*}
            done
        }
        stage_input() {
            ${operation === 'copy' ? stageCopy : 'input="$source"'}
        }
        commit() {
            present "$2" && fail "$3"
            mv -nT "$1" "$2" || exit 1
            if present "$1"; then
                present "$2" && fail "$3"
                exit 1
            fi
            present "$2" || exit 1
        }
        cd -P ${quoteDevicePath(posix.dirname(target))} || fail FileMissing
        if [ -z "$source" ]; then
            present "$target" && fail FileConflict
            mkdir "$target" || exit 1
        else
            present "$source" || fail FileMissing
            if dir "$source"; then
                origin=$(identity "$source") || exit 1
                here=$(pwd -P) || exit 1
                check_ancestor "$origin" "$here" FileRecursive
            fi
            if present "$target"; then
                [ ! -L "$target" ] && [ ! -L "$source" ] || fail FileConflict
                origin=$(identity "$source") || exit 1
                existing=$(identity "$target") || exit 1
                [ "$origin" != "$existing" ] || fail FileParentConflict
                if dir "$target"; then
                    parent=$(cd -P "\${source%/*}/" && pwd -P) || exit 1
                    check_ancestor "$existing" "$parent" FileParentConflict
                fi
                ${collision}
            else
                ${resolveConflict ? 'fail FileMissing' : ''}
                stage_input
                commit "$input" "$target" FileConflict
            fi
        fi
        present "$target" && printf FileDone
    `
    const result = (
        await shell(command.replace(/^ +/gm, '')).catch((error) => {
            throw new Error(deviceFileError(error) ?? 'FileOperationFailed', {cause: error})
        })
    ).trim()
    if (result === 'FileDone') return
    if (
        [
            'FileConflict',
            'FileReplaceConflict',
            'FileDirectoryConflict',
            'FileMissing',
            'FilePermissionDenied',
            'FileRecursive',
            'FileParentConflict',
            'FileMergeConflict',
            'FileSourceChanged',
        ].includes(result)
    ) {
        throw new Error(result)
    }
    throw new Error(deviceFileError(result) ?? 'FileOperationFailed')
}
