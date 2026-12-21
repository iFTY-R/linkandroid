// 用随包 DLL 和对应版本的公开头文件构建配套的 Windows x64 客户端和 Android 服务端。
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {
    copyFileSync,
    existsSync,
    globSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    renameSync,
    writeFileSync,
    rmSync,
} from 'node:fs'
import {join, resolve} from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const work = join(root, '_temp/windows-ime')
const target = resolve(root, process.argv[2] || 'electron/resources/extra/win-x86/scrcpy')
const app = join(work, 'scrcpy-5.1/app')
const exe = join(target, 'scrcpy.exe')
const sources = [
    [
        'scrcpy.tar.gz',
        'https://codeload.github.com/Genymobile/scrcpy/tar.gz/refs/tags/v5.1',
        'af919613f5676cd5310e5b0a4a9bbf58f8f34dd35ff34f00d3ba5f2d93958763',
        'scrcpy-5.1/app',
        'scrcpy-5.1/server/src/main',
    ],
    [
        'platform.zip',
        'https://dl.google.com/android/repository/platform-37.2_r02.zip',
        '17af98ec1427a1fed9ea278184aba71e53b87eca103655602f9fc64ef11ea4d3',
        'android-37.2/android.jar',
        'android-37.2/framework.aidl',
    ],
    [
        'tools.zip',
        'https://dl.google.com/android/repository/build-tools_r37_windows.zip',
        '68075aa319ed8a01cf1a565ed1e61a3c1a801dd49191c35851248dc293c33b1a',
        'android-37.0/aidl.exe',
        'android-37.0/libwinpthread-1.dll',
        'android-37.0/core-lambda-stubs.jar',
        'android-37.0/lib/d8.jar',
    ],
    [
        'sdl.tar.gz',
        'https://codeload.github.com/libsdl-org/SDL/tar.gz/refs/tags/release-3.4.22',
        '57f2e10625fcc9190e3393d1c28dc9162e86c72414c50fff679d3e3c3519c349',
        'SDL-release-3.4.22/include',
    ],
    [
        'ffmpeg.tar.xz',
        'https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz',
        '1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433',
        'ffmpeg-9.1/libav*/*.h',
        'ffmpeg-9.1/libswresample/*.h',
    ],
    [
        'libusb.tar.gz',
        'https://codeload.github.com/libusb/libusb/tar.gz/refs/tags/v1.0.30',
        '2ae28adb0bb9558c86135c4e1c11b320b0805461e207a64a6e520a114094bf07',
        'libusb-1.0.30/libusb/libusb.h',
    ],
]

function run(command, args, cwd = work) {
    execFileSync(command, args, {cwd, stdio: 'inherit', windowsHide: true})
}

function digest(path) {
    return createHash('sha256').update(readFileSync(path)).digest('hex')
}

// 上游仓库更新后不可静默混用新服务端或另一套 ABI。
const version = execFileSync(exe, ['--version'], {encoding: 'utf8', windowsHide: true})
if (!version.startsWith('scrcpy 5.1 ') || !version.includes('SDL: 3.4.22 / 3.4.22')) {
    throw new Error('请先核对 scrcpy、SDL 版本及 Windows 输入法补丁')
}
if (!execFileSync('gcc', ['-dumpmachine'], {encoding: 'utf8'}).startsWith('x86_64-w64-mingw32')) {
    throw new Error('需要 x64 MinGW-w64 GCC')
}
mkdirSync(work, {recursive: true})
for (const [name, url, expected, ...files] of sources) {
    const archive = join(work, name)
    if (!existsSync(archive) || digest(archive) !== expected) {
        run('curl.exe', ['--fail', '--location', '--retry', '3', '--output', archive, url])
        if (digest(archive) !== expected) throw new Error(name + ' 校验失败')
    }
    run('tar.exe', ['-xf', archive, ...files])
}
// 编译客户端时沿用上游 Meson 里的公共、Windows、D3D11VA 与 USB 源文件列表。
const meson = readFileSync(join(app, 'meson.build'), 'utf8')
const files = Array.from(meson.split('cc = meson.get_compiler')[0].matchAll(/'(src\/[^']+\.c)'/g), (m) => m[1]).filter(
    (file) => !/sys\/unix|v4l2_sink|interop_(vaapi|videotoolbox)/.test(file),
)
copyFileSync(join(import.meta.dirname, 'windows_ime.h'), join(app, 'src/windows_ime.h'))
// 压缩包哈希锁定了上游源码。Git 检出时补丁可能被 Windows 转换为 CRLF。
execFileSync('git', ['apply', '--unidiff-zero', '--no-index', '--directory=_temp/windows-ime/scrcpy-5.1', '-'], {
    cwd: root,
    input: readFileSync(join(import.meta.dirname, 'scrcpy.patch'), 'utf8').replaceAll('\r\n', '\n'),
})
mkdirSync(join(work, 'libusb-1.0'), {recursive: true})
copyFileSync(join(work, 'libusb-1.0.30/libusb/libusb.h'), join(work, 'libusb-1.0/libusb.h'))
writeFileSync(
    join(work, 'ffmpeg-9.1/libavutil/avconfig.h'),
    '#define AV_HAVE_BIGENDIAN 0\n#define AV_HAVE_FAST_UNALIGNED 1\n',
)
writeFileSync(
    join(app, 'config.h'),
    `#pragma once
#define SCRCPY_VERSION "5.1"
#define PORTABLE 1
#define DEFAULT_LOCAL_PORT_RANGE_FIRST 27183
#define DEFAULT_LOCAL_PORT_RANGE_LAST 27199
#define HAVE_D3D11VA 1
#define HAVE_USB 1
#define HAVE_STRDUP 1
#define HAVE_ASPRINTF 1
#define HAVE_VASPRINTF 1
`,
)
run('windres', ['scrcpy-windows.rc', '-O', 'coff', '-o', 'icon.o'], app)
const dlls = ['SDL3', 'avcodec-63', 'avformat-63', 'avutil-61', 'swresample-7', 'libusb-1.0']
const output = join(app, 'scrcpy.exe')
run(
    'gcc',
    [
        '-std=gnu11',
        '-O2',
        '-s',
        '-DNDEBUG',
        '-D_GNU_SOURCE',
        '-D_WIN32_WINNT=0x0600',
        '-DWINVER=0x0600',
        '-I.',
        '-Isrc',
        '-I../..',
        '-I../../SDL-release-3.4.22/include',
        '-I../../ffmpeg-9.1',
        ...files,
        'icon.o',
        ...dlls.map((name) => join(target, name + '.dll')),
        '-lws2_32',
        '-limm32',
        '-lcomctl32',
        '-static-libgcc',
        '-o',
        output,
    ],
    app,
)
// 先在构建目录核对运行时依赖，验证通过后才替换目标文件。
const check = execFileSync(output, ['--version'], {
    env: {...process.env, PATH: target + ';' + process.env.PATH},
    encoding: 'utf8',
    windowsHide: true,
})
if (check !== version) throw new Error('重编译客户端依赖与随包 DLL 不匹配')
// 沿用上游 build_without_gradle 步骤。先生成 AIDL 接口，再由 D8 将 class 转成 Android dex。
const server = join(work, 'scrcpy-5.1/server/src/main')
const platform = join(work, 'android-37.2')
const tools = join(work, 'android-37.0')
const android = join(platform, 'android.jar')
const stage = mkdtempSync(join(work, 'dex-'))
const classes = join(stage, 'classes')
const gen = join(stage, 'gen')
const pkg = 'com/genymobile/scrcpy'
mkdirSync(classes)
mkdirSync(join(gen, pkg), {recursive: true})
writeFileSync(
    join(gen, pkg, 'BuildConfig.java'),
    `package com.genymobile.scrcpy;
public final class BuildConfig {
    public static final boolean DEBUG = false;
    public static final String VERSION_NAME = "5.1";
}`,
)
for (const aidl of ['android/content/IOnPrimaryClipChangedListener', 'android/view/IDisplayWindowListener']) {
    const dir = join(server, 'aidl')
    run(join(tools, 'aidl.exe'), [
        '-o' + gen,
        '-I' + dir,
        '-p',
        join(platform, 'framework.aidl'),
        join(dir, aidl + '.aidl'),
    ])
}
const java = join(server, 'java')
run(
    'javac',
    [
        '-encoding',
        'UTF-8',
        '-source',
        '8',
        '-target',
        '8',
        '-bootclasspath',
        android,
        '-cp',
        join(tools, 'core-lambda-stubs.jar') + ';' + gen,
        '-d',
        classes,
        ...globSync('**/*.java', {cwd: java}),
        join(import.meta.dirname, 'WindowsIme.java'),
    ],
    java,
)
run('tar.exe', ['--format', 'zip', '-cf', '../classes.jar', ...globSync('**/*.class', {cwd: classes})], classes)
run(
    'java',
    [
        '-cp',
        join(tools, 'lib/d8.jar'),
        'com.android.tools.r8.D8',
        '--min-api',
        '21',
        '--lib',
        android,
        '--output',
        'classes.zip',
        'classes.jar',
    ],
    stage,
)

// 两端配套更新。开发环境的投屏窗口可能占用 exe，替换失败时恢复原有服务端。
const serverPath = join(target, 'scrcpy-server')
copyFileSync(serverPath, join(stage, 'previous-server'))
renameSync(join(stage, 'classes.zip'), serverPath)
try {
    renameSync(output, exe)
} catch (error) {
    renameSync(join(stage, 'previous-server'), serverPath)
    throw error
}
rmSync(stage, {recursive: true})
console.log('Windows IME:', exe)
