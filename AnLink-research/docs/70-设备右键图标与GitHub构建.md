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

新工作流单独通过 actionlint 1.7.7。四份 YAML 均可解析，联合检查时该版工具无法识别三份旧流程的 windows-11-arm 标签。用临时文件验证 PowerShell 校验步骤，完整目录通过，缺少 app.asar、安装包缺失、ffprobe.exe 为空均触发失败。尚待推送后在 GitHub 执行首次打包，下载实际安装包并验收安装、启动和运行资源。第 69 章的产品标识、更新渠道和外部服务仍需单独配置。
