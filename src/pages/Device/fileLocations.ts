// 每组首项取自 AnLink 3.10 的路径字面量，后续项兼容其他版本和公开下载目录。
export const fileLocations = {
    qq: [
        '/sdcard/Android/data/com.tencent.mobileqq/Tencent/QQfile_recv',
        '/sdcard/Download/QQ',
        '/sdcard/tencent/QQfile_recv',
        '/sdcard/Tencent/QQfile_recv',
    ],
    wechat: [
        '/sdcard/Android/data/com.tencent.mm/MicroMsg/Download',
        '/sdcard/Download/WeChat',
        '/sdcard/tencent/MicroMsg/Download',
        '/sdcard/Tencent/MicroMsg/Download',
    ],
    line: [
        '/sdcard/Android/data/jp.naver.line.android/storage/gallerybig',
        '/sdcard/Pictures/LINE',
        '/sdcard/Movies/LINE',
        '/sdcard/Download/LINE',
    ],
    whatsapp: [
        '/sdcard/Android/media/com.whatsapp/Whatsapp/Media',
        '/sdcard/Android/media/com.whatsapp/WhatsApp/Media',
        '/sdcard/WhatsApp/Media',
    ],
} as const

export type FileLocation = keyof typeof fileLocations

/** 同一次只读探测中区分空目录、缺失和无权访问，避免把 ADB 空列表当作路径存在的证据。 */
function probeCommand(paths: readonly string[]) {
    const candidates = paths.map((path) => "'" + path + "'").join(' ')
    return `for dir in ${candidates}; do
        if [ -d "$dir" ] && [ -r "$dir" ] && [ -x "$dir" ]; then
            echo ready
        elif [ -d "$dir" ]; then
            echo denied
        else
            parent=\${dir%/*}
            while [ -n "$parent" ] && [ ! -e "$parent" ]; do parent=\${parent%/*}; done
            if [ -d "$parent" ] && [ ! -x "$parent" ]; then echo denied; else echo missing; fi
        fi
    done`
}

/** 多版本目录可同时存在。优先返回首个有内容的目录，只有空目录时保留最先可读的一项。 */
export async function locateFiles(
    id: string,
    location: FileLocation,
    current: () => boolean,
): Promise<{path: string; files: any[]}> {
    const paths = fileLocations[location]
    function checkCurrent() {
        if (!current()) throw new DOMException('Aborted', 'AbortError')
    }

    checkCurrent()
    const output = await window.$mapi.adb.shell(id, probeCommand(paths))
    checkCurrent()
    const states = output.trim().split(/\r?\n/)
    if (states.length !== paths.length || states.some((state) => !['ready', 'denied', 'missing'].includes(state))) {
        throw new Error(output.trim() || 'FileOperationFailed')
    }

    let denied = states.includes('denied')
    let empty: string | undefined
    for (const [index, path] of paths.entries()) {
        if (states[index] !== 'ready') continue
        try {
            const files = await window.$mapi.adb.fileList(id, path)
            checkCurrent()
            if (files.length) return {path, files}
            empty ??= path
        } catch (error) {
            // 目录可能在探测后被删除或撤销权限，断线等其他错误交给文件窗口处理。
            checkCurrent()
            const reason = String(error)
            if (/EACCES|EPERM|permission denied|operation not permitted/i.test(reason)) denied = true
            else if (!/ENOENT|no such file or directory|FileNotFound/i.test(reason)) throw error
        }
    }
    if (empty) return {path: empty, files: []}
    throw new Error(denied ? 'FileLocationDenied' : 'FileLocationMissing')
}
