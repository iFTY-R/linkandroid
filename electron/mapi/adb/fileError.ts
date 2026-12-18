/** 设备 shell 会返回诊断文本，ADB 同步服务则可能只给出 errno 或异常消息。 */
export function deviceFileError(error: unknown) {
    const code = typeof error === 'object' && error && 'code' in error ? error.code : ''
    const message = `${code} ${error instanceof Error ? error.message : String(error)}`
    if (/\b(?:ENOSPC|EDQUOT|no space left on device|disk quota exceeded)\b/i.test(message)) return 'UploadNoSpace'
    if (/\b(?:EROFS|read-only file system)\b/i.test(message)) return 'FileReadOnly'
    if (/\b(?:EACCES|EPERM|permission denied|operation not permitted)\b/i.test(message)) return 'FilePermissionDenied'
}
