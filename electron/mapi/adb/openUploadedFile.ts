import {posix} from 'node:path'
import {extensionToType} from '../../../src/lib/fileMime'
import {quoteDevicePath} from './upload'

/** 用手机上的目标文件发起查看请求。只认可 Activity Manager 明确返回的启动结果。 */
export async function openUploadedFileOnDevice(shell: (command: string) => Promise<string>, path: string) {
    if (
        typeof path !== 'string' ||
        !path.startsWith('/') ||
        /[\0\r\n]/.test(path) ||
        path
            .slice(1)
            .split('/')
            .some((part) => !part || part === '.' || part === '..')
    ) {
        throw new Error('FileInvalidPath')
    }
    const type = extensionToType(posix.extname(path).slice(1).toLowerCase()) || '*/*'
    // 主共享存储使用文档 URI 并只授予读取权限。其他路径按文件 URI 处理。
    const relative = path.match(/^\/(?:sdcard|storage\/(?:emulated\/0|self\/primary))\/(.+)$/)?.[1]
    const fileUri = 'file://' + path.split('/').map(encodeURIComponent).join('/')
    const documentUri =
        relative &&
        'content://com.android.externalstorage.documents/document/' + encodeURIComponent('primary:' + relative)
    const target = quoteDevicePath(path)
    const view = (uri: string) =>
        shell(
            'if [ ! -f ' +
                target +
                ' ] || [ -L ' +
                target +
                ' ]; then printf FileMissing; else ' +
                'am start -W --user current -a android.intent.action.VIEW -d ' +
                quoteDevicePath(uri) +
                ' -t ' +
                quoteDevicePath(type) +
                (uri === fileUri ? '' : ' --grant-read-uri-permission') +
                ' 2>&1; fi',
        )
    let result = await view(documentUri || fileUri)
    if (documentUri && /SecurityException|Permission Denial|No content provider/i.test(result)) {
        result = await view(fileUri)
    }
    if (result.trim() === 'FileMissing') throw new Error('FileMissing')
    if (/unable to resolve Intent|No Activity found|ActivityNotFoundException/i.test(result)) {
        throw new Error('FileNoViewer')
    }
    if (!/^Status:\s*ok\s*$/im.test(result) || /^(?:Error:|Exception occurred)/im.test(result)) {
        throw new Error('FileOpenFailed')
    }
}
