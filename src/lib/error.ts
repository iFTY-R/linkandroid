import {t} from '../lang'

export function mapError(msg: unknown) {
    // 文件系统和 ADB 可能只返回英文系统错误，统一转换后再匹配。
    const reason = String(msg)
    if (/\b(EROFS|read-only file system)\b/i.test(reason)) return t('device.fileReadOnlyError')
    if (/\b(EACCES|EPERM|permission denied|operation not permitted|access is denied)\b/i.test(reason))
        return t('device.filePermissionDenied')
    const map = {
        UploadNoSpace: t('device.fileNoSpace'),
        UploadUnsupportedSource: t('device.fileUnsupportedSource'),
        FileReadOnly: t('device.fileReadOnlyError'),
        FilePermissionDenied: t('device.filePermissionDenied'),
        FileConflict: t('device.fileConflict'),
        FileParentConflict: t('device.fileParentConflict'),
        FileMergeConflict: t('device.fileMergeConflict'),
        FileOpenFailed: t('device.fileOpenFailed'),
        FileNoViewer: t('device.fileNoViewer'),
        FileRecursive: t('device.fileRecursive'),
        FileMissing: t('error.fileNotFound'),
        FileInvalidPath: t('device.fileInvalidPath'),
        FileSourceChanged: t('device.fileChanged'),
        FileOperationFailed: t('device.fileOperationFailed'),
        FileAlreadyExists: t('error.fileExists'),
        FileNotFound: t('error.fileNotFound'),
        ProcessTimeout: t('error.processTimeout'),
        RequestError: t('error.requestError'),
        'Could not find any ADB device': t('error.adbDeviceNotFound'),
        DeviceNotConnected: t('device.notConnected'),
        BackupDuplicate: t('device.backup.duplicate'),
        BackupRevisionConflict: t('device.backup.revisionConflict'),
        BackupCatalogInvalid: t('device.backup.catalogInvalid'),
        BackupScanFailed: t('device.backup.invalidSource'),
        BackupIdentityMismatch: t('device.backup.identity'),
        BackupCleanupPending: t('device.backup.movePending'),
        BackupPendingCleanup: t('device.backup.movePending'),
        BackupInvalidMetadata: t('device.backup.invalidSource'),
        BackupInvalidPath: t('device.backup.invalidPath'),
        BackupInvalidManifest: t('device.backup.invalidManifest'),
        BackupNotEnoughSpace: t('device.backup.notEnoughSpace'),
        BackupVerificationFailed: t('device.backup.verificationFailed'),
        BackupVersionNotFound: t('device.backup.versionNotFound'),
        DeviceAddressConflict: t('device.addressConflict'),
        'Python.framework': t('error.pythonFrameworkMissing'),
        ZipInvalid: t('error.zipInvalid'),
        ZipPathInvalid: t('error.zipInvalid'),
        ZipSymlinkRejected: t('error.zipInvalid'),
        ZipTooLarge: t('error.zipTooLarge'),
        ProjectDirMissing: t('error.projectDirMissing'),
        ExportPathInProject: t('error.exportPathInProject'),
        ExportPathRequired: t('error.exportPathRequired'),
    }
    for (let key in map) {
        if (reason.includes(key)) {
            let error = map[key]
            // regex PluginReleaseDocFormatError:-11
            const regex = new RegExp(`${key}:(-?\\d+)`)
            const match = reason.match(regex)
            if (match) {
                error += `(${match[1]})`
            }
            return error
        }
    }
    return reason
}
