import {clipboard, nativeImage} from 'electron'
import {execFile} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

export type DeviceClipboard =
    {kind: 'files'; paths: string[]} | {kind: 'image'; png: string} | {kind: 'text'; text: string} | {kind: 'empty'}

// Windows 资源管理器的 CF_HDROP 可包含多个文件和文件夹，Electron 的图像预览不能代替原文件。
async function windowsFiles(): Promise<string[]> {
    const script = [
        "$ErrorActionPreference = 'Stop'",
        '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
        'Add-Type -AssemblyName System.Windows.Forms',
        '$paths = @([System.Windows.Forms.Clipboard]::GetFileDropList())',
        'ConvertTo-Json -Compress -InputObject $paths',
    ].join('\n')
    const {stdout} = await promisify(execFile)(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-Command', script],
        {windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024},
    )
    return JSON.parse(stdout.trim())
}

/** 只接受系统文件列表和本地文件 URI，普通文本即使看起来像路径也只按文本处理。 */
export async function readDeviceClipboard(): Promise<DeviceClipboard> {
    if (process.platform === 'win32') {
        const paths = await windowsFiles()
        if (paths.length) return {kind: 'files', paths}
    }
    const items = await clipboard.read()
    const paths = new Set<string>()
    for (const item of items) {
        for (const type of item.types) {
            if (
                !/^(text\/uri-list|electron application\/osclipboard;format="(public.file-url|text\/uri-list|x-special\/gnome-copied-files)")$/i.test(
                    type,
                )
            )
                continue
            const blob = (await item.getType(type)) as Blob
            for (const uri of (await blob.text()).split(/\r?\n/)) {
                if (/^file:\/\/(localhost)?\//i.test(uri)) paths.add(fileURLToPath(uri))
            }
        }
    }
    if (paths.size) return {kind: 'files', paths: [...paths]}
    for (const item of items) {
        const type = item.types.find((value) => value.startsWith('image/'))
        if (!type) continue
        const blob = (await item.getType(type)) as Blob
        const image = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()))
        if (!image.isEmpty()) return {kind: 'image', png: image.toPNG().toString('base64')}
    }
    for (const item of items) {
        if (!item.types.includes('text/plain')) continue
        const text = await (await item.getType('text/plain')).text()
        if (text) return {kind: 'text', text}
    }
    return {kind: 'empty'}
}
