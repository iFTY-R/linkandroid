/** 规则的设备与目录在创建时绑定。后续修订仅改变调度及保留策略。 */
export type BackupRule = {
    id: string
    deviceId: string
    serial: string
    /** 旧规则缺少该字段时一律按复制处理，创建后禁止切换。 */
    mode?: 'copy' | 'move'
    source: string
    target: string
    enabled: boolean
    retention: 'single' | 'day' | 'week' | 'month' | 'year'
    timeZone: string
    revision: number
}

export type BackupEntry = {
    path: string
    size: number
    mtime: number
    hash: string
    directory?: boolean
    /** 手机端 inode、长度、mtime 和 ctime 的原始组合。仅凭文件名不能移除源。 */
    version?: string
}

type MoveProgress = {
    pending?: number
    removed?: number
    changed?: number
}

export type BackupVersion = MoveProgress & {
    runId: string
    startedAt: number
    bucket: string
    count: number
}

export type BackupJob = {
    state: 'wireless' | 'countdown' | 'scan' | 'transfer' | 'commit' | 'restore' | 'stopped' | 'authorize' | 'cleanup'
    pending?: number
    seconds?: number
    bytes?: number
}

export type BackupRun = MoveProgress & {
    ruleId: string
    runId: string
    revision: number
    trigger: 'manual' | 'auto'
    startedAt: number
    endedAt?: number
    state: 'running' | 'success' | 'interrupted' | 'cancelled' | 'failed' | 'pending'
    copied: number
    skipped: number
    failed: number
    error?: string
}
