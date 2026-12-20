# 设备右键图标与 GitHub 构建

2026-12-20 · Windows x64

## 设备右键菜单

设备卡的右键选项原先只渲染文字。在 `DeviceItem.vue` 的选项图标插槽中复用投屏、应用管理、文件管理、编辑截图、主屏操作和录屏的卡片图标。安装应用、置顶、分组和设置也已补齐，图标列统一对齐。投屏中切换为停止图标，录屏中视频图标变红，已置顶时显示取消置顶图标。

在独立 Electron 测试配置中加载构建产物，使用模拟设备检查右键菜单。在线及置顶状态各 10 项，离线重连及未授权状态各 4 项。每项都有一个可见图标，中文文字左侧对齐，未截断。浅色和深色在线菜单均已查看。渲染端、主进程、预加载和代理构建通过。

## Windows 私有构建

2026-12-20 核对 GitHub 仓库信息时，`iFTY-R/linkandroid` 的可见性为公开。“私有构建”指自行打包的流程名称。仓库公开时，其他用户也能查看代码与构建日志，登录 GitHub 后可下载有效期内的制品。

工作流为 [windows.yml](../../.github/workflows/windows.yml)。推到 main 后，涉及代码的变更触发构建，只有 Markdown 或 AnLink-research 目录变更时跳过。手动构建时在 GitHub 的 Actions 页面选择“Windows x64 私有构建”，点击 Run workflow 并选择分支。成功后在该次运行的 Artifacts 下载带提交号的安装包压缩文件，保留期配置为 14 天。

工作流检出当前提交，安装 Node.js 24 和 cli/go.mod 指定的 Go 版本，执行 `npm ci --ignore-scripts` 和 `npm run build`。完整脚本准备外部二进制、Go CLI 和便携 Python。上传前检查解包目录的 10 个关键文件及唯一的 x64 NSIS 安装包。产物仅上传到 Actions，无自动发布步骤。

上游 Main 和 Release 另行克隆 linkandroid-pro。Test 包含多平台签名与通知流程。这三条工作流的构建任务在私有仓库默认跳过。已有上游环境且需要恢复时，可设置仓库变量 `ENABLE_UPSTREAM_WORKFLOWS=true`。新流程独立触发。

## 验证边界

新工作流单独通过 actionlint 1.7.7。四份 YAML 均可解析，联合检查时该版工具无法识别三份旧流程的 windows-11-arm 标签。用临时文件验证 PowerShell 校验步骤，完整目录通过，缺少 app.asar、安装包缺失、ffprobe.exe 为空均触发失败。第 69 章的产品标识、更新渠道和外部服务仍需单独配置。

## 2026-12-20 GitHub Releases 正式发布

Windows x64 安装包已公开发布，发布时标记为 Latest。原标签 `v2.7.0` 指向 `8a576a8`，本次使用 `v2.7.0-ifty.1` 指向实际构建提交 `63c5ffc`。应用内版本为 2.7.0。[发布页与中文说明](https://github.com/iFTY-R/linkandroid/releases/tag/v2.7.0-ifty.1) · [直接下载安装包](https://github.com/iFTY-R/linkandroid/releases/download/v2.7.0-ifty.1/LinkAndroid-2.7.0-win-setup-x64.exe)

本次通过独立发布任务复用第 5 次构建的制品。校验标签和 ZIP 摘要后，提取原始 EXE 并上传至 Releases。安装包大小为 299,465,249 字节，SHA-256 为 `3dd596285be0e373b5a2291d523d8b87dcad931d5b98252b0fe5a0a6d2a5adc1`。GitHub 返回的附件摘要与上传前计算值一致，公开直链分段下载返回 HTTP 206。日常推送 main 仍按下文流程归档构建制品。[发布任务](https://github.com/iFTY-R/linkandroid/actions/runs/50594828555)

## 2026-12-20 首次成功构建

GitHub Actions 第 5 次运行从 `main` 的 `63c5ffc` 构建 LinkAndroid 2.7.0，耗时 5 分 3 秒。运行结果为 Success，10 个运行文件和唯一非空的 x64 安装包均通过工作流检查。GitHub 显示一个 286 MB 的制品，按 14 天保留期预计于 2027-01-03 到期。[运行记录与制品](https://github.com/iFTY-R/linkandroid/actions/runs/50588101138#artifacts)

登录 GitHub 后下载压缩包，解压得到按项目配置命名的 `LinkAndroid-2.7.0-win-setup-x64.exe`。GitHub 显示的制品 ZIP 的 SHA-256 为 `b9efdc68f79f7f1510006cedc41965cc57bc6f98494d932615db6b0d2287c31b`。本次验收覆盖云端构建、文件检查与上传。安装、升级和安装后首次投屏仍待实机验证。

| 运行 | 现象与处理 |
| --- | --- |
| 第 1～2 次 | 首次检查只显示退出码 1。增加错误摘要后，定位到 Prettier 删除了快捷键预览中内联事件的语句分隔符，Vue 编译失败。改为调用脚本函数后，167 个 Vue 组件通过格式化后的模板编译检查。 |
| 第 3～4 次 | 第 3 次在 electron-builder 阶段失败，依赖列表挤占了报错摘要。对单行限长、过滤依赖列表，并在托管机使用官方源。第 4 次明确报错缺少 GitHub 发布令牌。 |
| 第 5 次 | 工作流设置 `LINKANDROID_ARTIFACT_ONLY=1`，打包器使用 `--publish never`，由 Actions 负责归档。仓库仅授予工作流内容读取权限。 |
