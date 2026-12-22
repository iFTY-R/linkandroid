# 82 · scrcpy 独立构建与版本维护

2026-12-21 · Windows x64 · LinkAndroid 2.7.0

LinkAndroid 的 Windows 开发环境和安装包都使用 [定制版 linkandroid-v5.1-r1](https://github.com/iFTY-R/scrcpy/releases/tag/linkandroid-v5.1-r1)。版本由 [windows.lock.json](../../scripts/scrcpy/windows.lock.json) 固定。日常开发执行 `pnpm run dev:win` 即可。升级 scrcpy 时先在 Fork 发版，再在 LinkAndroid 更新锁文件，两次操作可以相隔多个应用版本。

## 源码和版本

| 项目 | 首次发布记录 |
| --- | --- |
| 上游基线 | Genymobile/scrcpy v5.1，`3d624f8bab1295f3e8afc104296024128f62189a` |
| 维护仓库 | [iFTY-R/scrcpy 的 linkandroid/windows-ime 分支](https://github.com/iFTY-R/scrcpy/tree/linkandroid/windows-ime)，本机目录 `../linkandroid-scrcpy-pro` |
| 上游贡献 | [Genymobile/scrcpy #7252](https://github.com/Genymobile/scrcpy/pull/7252)，`windows-ime-input` 提交到官方 `dev`，仅包含输入法功能 |
| 发行源码 | `28d0299a80636fed1dd8c35a4900b8a68245b1c7` |
| 发行包 | [scrcpy-win64.zip](https://github.com/iFTY-R/scrcpy/releases/download/linkandroid-v5.1-r1/scrcpy-win64.zip)，10,769,909 字节 |
| ZIP SHA256 | `0f4176e29c70acf7ee23f632fc3bbd44ac9b7030cea91c921b827668bdfd5fcf` |
| 接入提交 | [iFTY-R/linkandroid e9bb9a4](https://github.com/iFTY-R/linkandroid/commit/e9bb9a40229386cff4a804ac4497f82376154623) |

## 从源码到安装包

1. 推送 `linkandroid-v*` 标签，在 Fork 触发 [Windows 构建工作流](https://github.com/iFTY-R/scrcpy/blob/28d0299a80636fed1dd8c35a4900b8a68245b1c7/.github/workflows/linkandroid-windows.yml)。Windows 运行器从同一份源码编译 Windows 客户端和 Android 服务端。构建脚本核对下载依赖的 SHA256，使用对应官方包的 SDL、FFmpeg、libusb、ADB、图标和许可证，添加新编译的两端文件及 `revision.txt`。
2. 发布任务检查 ZIP 摘要及内部提交号，向该标签的 GitHub Release 上传 ZIP 和校验文件。标签末尾的 `r1` 是这套定制代码基于 5.1 的第一个发行版本。
3. [LinkAndroid 构建脚本](../../scripts/build.mjs) 在 Windows 上从 share-binary 取 `ffmpeg.exe` 和 `ffprobe.exe`。投屏目录整包来自 Fork。开发环境也直接从项目资源目录启动，避免同级源码仓库残留的编译文件覆盖选定版本。
4. [安装脚本](../../scripts/scrcpy/windows.mjs) 逐文件比对版本锁。已安装的全部文件匹配时直接使用。缺失或损坏时从 `_temp/scrcpy/<sha256>.zip` 恢复，缓存缺失或损坏时重新下载。先验证 ZIP、源码提交和展开后的全部文件，再整体切换目录。旧版留在 `_temp/scrcpy/stage-*/previous`，切换失败时尝试恢复原目录。网络错误和校验失败会中止构建。
5. [afterPack](../../scripts/build-optimize.cjs) 检查 Electron 已复制的文件。[Windows x64 工作流](../../.github/workflows/windows.yml) 生成安装程序后，先提取 NSIS 内部的 `app-64.7z`，再解出 `resources/extra/win-x86/scrcpy`，逐文件比对锁定摘要。只有检查通过才上传安装包到 Actions 制品。应用的正式 Release 另行发布。

## 开发与故障定位

Windows 下通过 `pnpm run dev:win`、`pnpm run dev:win:pre`、`pnpm run dev` 或 `pnpm run dev:debug` 启动，都会在 Vite 启动前执行同一条 `--ensure` 检查。直接运行 `vite` 会跳过包脚本中的检查。即使本机存在同级 scrcpy 源码仓库，Windows 投屏和录屏也使用项目资源目录中的客户端、服务端及 ADB。

项目根目录执行以下命令。第一条安装或修复，第二条只读检查，第三条显示客户端与实际加载的运行库版本。

```powershell
node scripts/scrcpy/windows.mjs --ensure
node scripts/scrcpy/windows.mjs --verify
electron/resources/extra/win-x86/scrcpy/scrcpy.exe --version
```

`--version` 会显示上游版本号 5.1。确认定制版应以 `--verify` 结果为准。更新时如果 Windows 拒绝重命名目录，关闭正在占用该目录的投屏或 ADB 再执行 `--ensure`。已运行的投屏窗口下次打开时加载新版本。

## 后续升级与回滚

1. 在 Fork 的 `linkandroid/windows-ime` 分支同步上游目标稳定标签。核对上游是否已合并输入法功能，检查构建脚本里的版本、源码列表、工具链、头文件和随包 DLL。执行 `node release/build-linkandroid.mjs` 并复测中文输入、候选栏、投屏和录屏。
2. 将验证过的提交推到 Fork，再推新标签。例如基于 5.1 的第二次定制发版使用 `linkandroid-v5.1-r2`。等待 Actions 发布成功，从该次运行读取完整提交号，对照 Release 的 ZIP 摘要和 `.sha256` 附件。
3. 在 LinkAndroid 根目录使用 `--pin 标签 源码提交 ZIP_SHA256` 生成文件清单。下例复现首个发行版本。升级时替换三个参数。

```powershell
node scripts/scrcpy/windows.mjs --pin linkandroid-v5.1-r1 28d0299a80636fed1dd8c35a4900b8a68245b1c7 0f4176e29c70acf7ee23f632fc3bbd44ac9b7030cea91c921b827668bdfd5fcf
node scripts/scrcpy/windows.mjs --ensure
node scripts/scrcpy/windows.mjs --verify
git diff -- scripts/scrcpy/windows.lock.json
```

4. 复核锁文件后提交并推送。回滚时恢复上一个已验证提交的 `scripts/scrcpy/windows.lock.json`，重新执行安装、验证和应用构建。已分发的安装程序需通过新的应用发行版交付回滚。

## 验收记录

| 检查 | 结果 |
| --- | --- |
| [Fork 构建和发布](https://github.com/iFTY-R/scrcpy/actions/runs/50825125210) | 编译和发布均成功。GitHub 附件摘要、独立校验文件和本地下载 ZIP 的 SHA256 一致 |
| 对照官方 Windows 5.1 发行包 | 14 个配套文件逐字节一致。两个定制文件为 `scrcpy.exe` 和 `scrcpy-server`，新增 `revision.txt`。本机首次直连下载中断，按字节范围重试后合并并验证完整 ZIP |
| 客户端与服务端 | 客户端包含 `CreateCaret`，服务端 DEX 包含 `WindowsIme`。客户端能启动并报告 SDL 3.4.22，FFmpeg 库的编译与加载版本一致 |
| 开发资源 | 实际开发目录更新成功。再次执行安装检查命中现有文件，只读校验通过 |
| 四个开发入口 | 在隔离目录分别运行四条 pnpm 命令并追加 `--version`，验证空目录首次安装、服务端损坏修复、客户端损坏修复和命中缓存。四次均完成校验并进入 Vite 版本查询 |
| 故障注入 | 分别改动客户端、服务端、ADB、SDL、版本标记和额外添加 DLL。六次只读校验全部拦截，随后均从缓存恢复 |
| 升级校验 | 向 `--pin` 传入错误的源码提交号，脚本拒绝安装，原锁文件内容完整 |
| 并发安装 | 首次复测出现 Windows 目录改名冲突。修复后用 8 个进程同时从缓存首次安装，再用 8 个进程同时修复损坏的客户端，两组均通过最终校验 |
| 本机 NSIS | 隔离目录生成 Windows x64 安装包，解出 17 个投屏文件，合计 26,016,438 字节，全部与版本锁一致 |
| [LinkAndroid 首次云端构建](https://github.com/iFTY-R/linkandroid/actions/runs/50829490210) | `e9bb9a4` 的完整 Windows x64 构建、安装包内容检查及制品上传全部通过 |
| [并发修复后的云端构建](https://github.com/iFTY-R/linkandroid/actions/runs/50831742972) | `749c8c2` 通过构建、安装包解压校验及制品上传。[Windows x64 制品](https://github.com/iFTY-R/linkandroid/actions/runs/50831742972/artifacts/17452121572) 共 279,191,753 字节，GitHub 记录的到期日为 2027-01-04 |

本次验证覆盖发行包及安装包内容。输入法交互步骤见[第 76 章](76-Windows投屏中文输入法修复.md)。
