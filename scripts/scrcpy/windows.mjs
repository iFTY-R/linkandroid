// 开发、打包和安装包验收共用同一份发行锁。只有显式 --pin 才能更新版本。
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {basename, dirname, join, resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'

const root = resolve(import.meta.dirname, '../..')
const lockPath = join(import.meta.dirname, 'windows.lock.json')
const cache = join(root, '_temp/scrcpy')
const [mode, directory, revision, sha256] = process.argv.slice(2)
// dev 和 dev:debug 是跨平台入口，只有 Windows 开发机需要准备此发行包。
if (mode === '--ensure' && process.platform !== 'win32') process.exit(0)

const arch = process.arch === 'arm64' ? 'arm64' : 'x86'
const target = resolve(root, directory || `electron/resources/extra/win-${arch}/scrcpy`)
const lock =
    mode === '--pin'
        ? {repository: 'iFTY-R/scrcpy', tag: directory, revision, asset: 'scrcpy-win64.zip', sha256}
        : JSON.parse(readFileSync(lockPath, 'utf8'))

if (
    !/^linkandroid-v[\d.]+-r\d+$/.test(lock.tag) ||
    !/^[a-f0-9]{40}$/.test(lock.revision) ||
    !/^[a-f0-9]{64}$/.test(lock.sha256)
) {
    throw new Error('需要有效的 scrcpy 标签、40 位源码提交和 64 位 ZIP SHA256')
}

function digest(file) {
    return createHash('sha256').update(readFileSync(file)).digest('hex')
}

// 每个进程只写自己的临时文件，下载中断时已有缓存和投屏目录仍可使用。
function unpack(stage) {
    const archive = join(cache, lock.sha256 + '.zip')
    if (!existsSync(archive) || digest(archive) !== lock.sha256) {
        const url = `https://github.com/${lock.repository}/releases/download/${lock.tag}/${lock.asset}`
        const download = join(stage, 'download.zip')
        console.log('下载', url)
        execFileSync(
            'curl.exe',
            [
                '--fail',
                '--location',
                '--silent',
                '--show-error',
                '--retry',
                '3',
                '--connect-timeout',
                '30',
                '--speed-limit',
                '1024',
                '--speed-time',
                '30',
                '--max-time',
                '900',
                '--output',
                download,
                url,
            ],
            {stdio: 'inherit', windowsHide: true},
        )
        if (digest(download) !== lock.sha256) throw new Error('scrcpy 下载包 SHA256 不匹配')
        renameSync(download, archive)
    }
    execFileSync('tar.exe', ['-xf', archive, '-C', stage], {stdio: 'inherit', windowsHide: true})
    const bundle = join(stage, 'scrcpy')
    if (readFileSync(join(bundle, 'revision.txt'), 'utf8').trim() !== lock.revision) {
        throw new Error('scrcpy 源码提交与锁定版本不符')
    }
    return bundle
}

/** 仅在升级时从已核对的 ZIP 生成文件清单，日常离线校验无需解压。 */
function pin(bundle, stage) {
    const files = {}
    for (const name of readdirSync(bundle).sort()) {
        files[name] = digest(join(bundle, name))
    }
    for (const name of ['scrcpy.exe', 'scrcpy-server', 'adb.exe', 'SDL3.dll']) {
        if (!files[name]) throw new Error('发行包缺少 ' + name)
    }
    const pending = join(stage, 'windows.lock.json')
    writeFileSync(pending, JSON.stringify({...lock, files}, null, 4) + '\n')
    renameSync(pending, lockPath)
}

function verify(dir) {
    const names = readdirSync(dir)
    for (const [name, expected] of Object.entries(lock.files)) {
        if (!names.includes(name) || digest(join(dir, name)) !== expected) {
            throw new Error(`scrcpy 文件缺失或内容不符 ${join(dir, name)}`)
        }
    }
    if (names.length !== Object.keys(lock.files).length) throw new Error('scrcpy 目录包含发行包以外的文件 ' + dir)
    if (readFileSync(join(dir, 'revision.txt'), 'utf8').trim() !== lock.revision) {
        throw new Error('scrcpy 版本标记与锁定提交不符')
    }
}

function isInstalled() {
    try {
        verify(target)
        return true
    } catch {
        return false
    }
}

/** 整目录切换，防止 Windows 占用某个 DLL 时只替换了一端。 */
async function install(bundle, stage) {
    verify(bundle)
    mkdirSync(dirname(target), {recursive: true})
    const previous = join(stage, 'previous')
    // 多个开发进程同时校验旧版时，Windows 可能短暂拒绝目录改名。
    for (let attempt = 0; existsSync(target); attempt++) {
        if (isInstalled()) return
        try {
            renameSync(target, previous)
            break
        } catch (error) {
            if (error.code === 'ENOENT') break
            if (attempt >= 10 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) {
                throw new Error('无法切换投屏目录，请关闭占用该目录的投屏或 ADB 后重试', {cause: error})
            }
            await delay(100)
        }
    }
    try {
        renameSync(bundle, target)
    } catch (error) {
        // 同一份发行包并发安装时，只有一个目录能改名成功，其他进程核对胜出的版本。
        if (!existsSync(target)) {
            if (existsSync(previous)) renameSync(previous, target)
            throw error
        }
    }
    verify(target)
}

async function prepare() {
    if (mode === '--verify') return verify(target)
    if (mode === '--ensure') {
        if (basename(target) !== 'scrcpy') throw new Error('目标目录名必须为 scrcpy')
        if (isInstalled()) return
        console.log('准备安装锁定版本', lock.tag)
    } else if (mode !== '--pin') {
        throw new Error('用法：--ensure [目录] | --verify [目录] | --pin 标签 源码提交 ZIP_SHA256')
    }
    mkdirSync(cache, {recursive: true})
    const stage = mkdtempSync(join(cache, 'stage-'))
    try {
        const bundle = unpack(stage)
        if (mode === '--pin') pin(bundle, stage)
        else await install(bundle, stage)
    } finally {
        // 保留替换下来的目录以便取回本地附加文件，也允许正在使用的旧程序退出。
        if (existsSync(join(stage, 'previous'))) console.log('旧版投屏资源保存在', join(stage, 'previous'))
        else rmSync(stage, {recursive: true, force: true})
    }
}

await prepare()
console.log('scrcpy', lock.tag, lock.revision, mode === '--pin' ? lockPath : target)
