# LinkAndroid 全量功能差距分析

[研究目录](README.md) · 2026-12-17 · AnLink 3.10.0.0 x86 · LinkAndroid `8554168`

逐条比对 [03 的操作与验收目标](03-界面功能与验收清单.md) 和当前 LinkAndroid 代码。共 424 条，已有 50 条，部分实现 124 条，待实现 189 条，待验证 61 条。按钮、快捷键、状态和帮助可能指向同一能力，不能用条目比例估算项目完成率。

## 先看结论

- **现有行为先复核。** 手动配对存在固定 2 秒等待，文件大小排序使用了带单位的文本，下载成功返回可能早于本地写入完成。详见 [第 14 章隔离测试](14-隔离测试结果与真机验收计划.md)。
- **按同一操作的不同入口核对。** 设备卡和投屏面板都有截图能力。前者打开图片处理窗口，后者发送手机截图按键。R032 要求电脑剪贴板获得图像，因此列为部分实现。
- **按依赖安排开发。** 文件任务先有明确的提交和失败结果，才能接自动备份。镜像窗口先能区分设备、输入焦点与画面矩形，才适合加键位编辑和跨屏停靠。Wi-Fi 配对与设备列表刷新需要共同确认当前目标。
- **保留产品差异。** LinkAndroid 已有多设备、扫码配对、预览和单应用投屏。AnLink 的单机使用方式、商店评分或浏览组件安装提示均需按产品需要取舍。

## 判定口径

|状态|采用依据|
|---|---|
|已有|在仓库中找到对应主路径或明确的自带功能说明。异常情况和真实设备效果仍需验收。|
|部分实现|存在相关能力，但入口、输出、状态、范围或失败处理与对照目标有具体差距。|
|待实现|在当前仓库范围内没有定位到对应用户路径。相近源码只作为改造位置。是否采纳由产品取舍决定。|
|待验证|包含 36 条 AnLink 推断项和 25 条原生窗口、运行环境等证据不足的项目。先取证，再决定开发范围。|

06 章列举可复用位置。本章重新检查具体行为，行号可指向现有实现或最相关的改造位置。“—”表示本次没有选定直接代码位置。按编号点击可回到触发条件与建议验收。

<a id="overview"></a>

## 各页面统计

| 界面 | 已有 | 部分实现 | 待实现 | 待验证 | 合计 |
|---|---|---|---|---|---|
| [主窗与导航](#group01) | 9 | 10 | 8 | 9 | 36 |
| [设备连接](#group02) | 5 | 6 | 5 | 1 | 17 |
| [无线设备](#group03) | 7 | 13 | 1 | 0 | 21 |
| [屏幕镜像](#group04) | 4 | 31 | 7 | 17 | 59 |
| [键位映射](#group05) | 2 | 7 | 26 | 6 | 41 |
| [蓝牙音频](#group06) | 0 | 1 | 10 | 1 | 12 |
| [文件管理](#group07) | 7 | 15 | 46 | 5 | 73 |
| [自动备份](#group08) | 0 | 2 | 29 | 3 | 34 |
| [设置](#group09) | 3 | 15 | 10 | 0 | 28 |
| [帮助与快捷键](#group10) | 12 | 22 | 30 | 7 | 71 |
| [版本更新](#group11) | 1 | 0 | 3 | 0 | 4 |
| [分离窗口](#group12) | 0 | 1 | 0 | 5 | 6 |
| [左右停靠](#group13) | 0 | 0 | 7 | 0 | 7 |
| [全屏窗口](#group14) | 0 | 1 | 0 | 5 | 6 |
| [桌面嵌入](#group15) | 0 | 0 | 6 | 0 | 6 |
| [悬浮图标](#group16) | 0 | 0 | 0 | 2 | 2 |
| [照片占位](#group17) | 0 | 0 | 1 | 0 | 1 |
| 合计 | 50 | 124 | 189 | 61 | 424 |

## 开发专题

[镜像工具栏与窗口模式](09-镜像工具栏与窗口模式.md) · [文件管理与统一传输中心](10-文件管理与统一传输中心.md) · [自动备份与保留策略](11-自动备份与保留策略.md) · [键位方案与实时编辑](12-键位方案与实时编辑.md) · [无线连接与设备状态管理](13-无线连接与设备状态管理.md) · [隔离测试结果与真机验收计划](14-隔离测试结果与真机验收计划.md)

<a id="group01"></a>

## 主窗与导航 · 36 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-m001"></a>[M001](03-界面功能与验收清单.md#m001) | 显示当前手机 | 已有 | 设备卡显示当前记录名称并支持内联编辑，按设备卡识别会话。 | [DeviceItem.vue:115](../../src/pages/Device/DeviceItem.vue#L115) |
| <a id="gap-m002"></a>[M002](03-界面功能与验收清单.md#m002) | 切换屏幕镜像 | 部分实现 | 已连接设备可从卡片打开镜像，等待连接和画面分别在设备页与独立窗口。 | [DeviceActionMirror.vue:13](../../src/pages/Device/DeviceActionMirror.vue#L13) |
| <a id="gap-m003"></a>[M003](03-界面功能与验收清单.md#m003) | 切换文件管理 | 已有 | 设备卡的文件管理入口传递当前设备，支持目录列表和路径导航。 | [DeviceItem.vue:168](../../src/pages/Device/DeviceItem.vue#L168) |
| <a id="gap-m004"></a>[M004](03-界面功能与验收清单.md#m004) | 查看备份规则 | 待实现 | 现有定时任务可作为调度参考，尚缺按手机目录管理的备份规则页。 | [scheduler.ts:386](../../electron/mapi/task/scheduler.ts#L386) |
| <a id="gap-m005"></a>[M005](03-界面功能与验收清单.md#m005) | 打开无线设备 | 部分实现 | 已有添加与配对入口，需区分已配置设备和临时发现设备。 | [Device.vue:335](../../src/pages/Device.vue#L335) |
| <a id="gap-m006"></a>[M006](03-界面功能与验收清单.md#m006) | 打开帮助 | 部分实现 | 空设备页有连接说明及在线文档，诊断与快捷键设置分散。 | [DeviceEmpty.vue:21](../../src/pages/Device/DeviceEmpty.vue#L21) |
| <a id="gap-m007"></a>[M007](03-界面功能与验收清单.md#m007) | 打开设置 | 部分实现 | 设置可打开基础与快捷键等分组，设备级连接参数分散在设备设置中。 | [Setting.vue:28](../../src/pages/Setting.vue#L28) |
| <a id="gap-m008"></a>[M008](03-界面功能与验收清单.md#m008) | 照片入口（隐藏） | 待验证 | AnLink 的照片页初始隐藏，先确认是否开放独立相册。 | — |
| <a id="gap-m009"></a>[M009](03-界面功能与验收清单.md#m009) | 网页入口（隐藏） | 待验证 | 网页入口初始隐藏，需确认哪些操作会打开内嵌页面。 | — |
| <a id="gap-m010"></a>[M010](03-界面功能与验收清单.md#m010) | 其他窗口占用提示 | 已有 | 卡片与托盘均检查重复投屏，启动前可提示当前会话已存在。 | [DeviceActionMirror.vue:18](../../src/pages/Device/DeviceActionMirror.vue#L18) |
| <a id="gap-m011"></a>[M011](03-界面功能与验收清单.md#m011) | 允许开机启动 | 部分实现 | 主进程可设置开机启动，界面未定位首次运行确认入口。 | [main.ts:407](../../electron/mapi/app/main.ts#L407) |
| <a id="gap-m012"></a>[M012](03-界面功能与验收清单.md#m012) | 暂不自动启动 | 待实现 | 设置写入接口可用，首次运行询问的取消路径待补。 | [render.ts:142](../../electron/mapi/app/render.ts#L142) |
| <a id="gap-m013"></a>[M013](03-界面功能与验收清单.md#m013) | 启动时显示悬浮图标（隐藏） | 待验证 | 先确认首次运行面板是否展示悬浮图标开关及设置联动。 | — |
| <a id="gap-m014"></a>[M014](03-界面功能与验收清单.md#m014) | 首次连接引导 | 待实现 | 连接空页说明只覆盖调试与连接，缺少首次投屏后的窗口和键位教学。 | [DeviceEmpty.vue:30](../../src/pages/Device/DeviceEmpty.vue#L30) |
| <a id="gap-m015"></a>[M015](03-界面功能与验收清单.md#m015) | 跳过操作引导 | 待实现 | 首次投屏引导待补，同步设计跳过和再次查看。 | [DeviceEmpty.vue:21](../../src/pages/Device/DeviceEmpty.vue#L21) |
| <a id="gap-m016"></a>[M016](03-界面功能与验收清单.md#m016) | 查看更新说明 | 已有 | 更新弹窗能展示新版特性及可滚动的版本说明。 | [UpdateDialog.vue:99](../../src/components/common/UpdateDialog.vue#L99) |
| <a id="gap-m017"></a>[M017](03-界面功能与验收清单.md#m017) | 确认更新 | 已有 | 更新弹窗有下载按钮，调用更新仓库进入下载流程。 | [UpdateDialog.vue:194](../../src/components/common/UpdateDialog.vue#L194) |
| <a id="gap-m018"></a>[M018](03-界面功能与验收清单.md#m018) | 跳过此版本 | 待实现 | 已有关闭提醒动作，待补按版本持久化跳过规则。 | [updater.ts:143](../../src/store/modules/updater.ts#L143) |
| <a id="gap-m019"></a>[M019](03-界面功能与验收清单.md#m019) | 关闭更新提示 | 已有 | 隐藏弹窗后下载状态仍可通过右下角悬浮条查看。 | [UpdateFloatBar.vue:18](../../src/components/common/UpdateFloatBar.vue#L18) |
| <a id="gap-m020"></a>[M020](03-界面功能与验收清单.md#m020) | 必需文件缺失 | 部分实现 | 诊断页能检查 ADB 与 scrcpy 文件，需核对启动时缺失依赖的修复引导。 | [DeviceMirrorDiagnoseDialog.vue:190](../../src/pages/Device/DeviceMirrorDiagnoseDialog.vue#L190) |
| <a id="gap-m021"></a>[M021](03-界面功能与验收清单.md#m021) | 安装浏览组件 | 待验证 | 此项取决于 WebView2 使用场景，先确认 Electron 应用是否存在同等依赖。 | — |
| <a id="gap-m022"></a>[M022](03-界面功能与验收清单.md#m022) | 重新启动应用 | 部分实现 | 托盘可重启应用，尚需确认是否需要与组件安装完成状态联动。 | [tray.ts:50](../../electron/config/tray.ts#L50) |
| <a id="gap-m023"></a>[M023](03-界面功能与验收清单.md#m023) | 收起遮罩 | 待验证 | 遮罩点击与未保存状态的原行为尚待观察。 | — |
| <a id="gap-m024"></a>[M024](03-界面功能与验收清单.md#m024) | 关闭消息条 | 部分实现 | 当前使用成功和错误消息，未找到对应的手动收起消息条入口。 | [dialog.ts:9](../../src/lib/dialog.ts#L9) |
| <a id="gap-m025"></a>[M025](03-界面功能与验收清单.md#m025) | 打开消息关联项 | 待验证 | 消息动作的实际目标可能是文件、目录或页面，按消息类型实测。 | — |
| <a id="gap-m026"></a>[M026](03-界面功能与验收清单.md#m026) | 确定询问 | 已有 | 公共确认组件通过确认回调结束等待，后续逻辑由调用方继续。 | [dialog.ts:28](../../src/lib/dialog.ts#L28) |
| <a id="gap-m027"></a>[M027](03-界面功能与验收清单.md#m027) | 取消询问 | 部分实现 | 取消回调未结束确认等待，隔离测试中 Promise 持续待定。 | [dialog.ts:31](../../src/lib/dialog.ts#L31) |
| <a id="gap-m028"></a>[M028](03-界面功能与验收清单.md#m028) | 显示应用 | 已有 | 托盘菜单可显示并聚焦主窗口。 | [tray.ts:40](../../electron/config/tray.ts#L40) |
| <a id="gap-m029"></a>[M029](03-界面功能与验收清单.md#m029) | 恢复不透明度 | 待实现 | 当前托盘列出主窗口、设备、重启和退出，尚缺透明度复位入口。 | [trayMenu.ts:44](../../electron/config/trayMenu.ts#L44) |
| <a id="gap-m030"></a>[M030](03-界面功能与验收清单.md#m030) | 还原窗口模式 | 待实现 | 待补停靠、嵌入等模式及回到普通窗口的统一菜单动作。 | [trayMenu.ts:44](../../electron/config/trayMenu.ts#L44) |
| <a id="gap-m031"></a>[M031](03-界面功能与验收清单.md#m031) | 从菜单进入设置 | 待实现 | 已有设置页面，托盘模板尚未接入设置导航。 | [trayMenu.ts:44](../../electron/config/trayMenu.ts#L44) |
| <a id="gap-m032"></a>[M032](03-界面功能与验收清单.md#m032) | 退出应用 | 部分实现 | 托盘调用退出，仍需核查录制、传输和镜像进程的退出顺序。 | [tray.ts:44](../../electron/config/tray.ts#L44) |
| <a id="gap-m076"></a>[M076](03-界面功能与验收清单.md#m076) | 键盘焦点 | 待验证 | 设备会话能接收快捷键配置，需实测主窗获焦时按键流向。 | [main.ts:220](../../electron/mapi/serve/main.ts#L220) |
| <a id="gap-m077"></a>[M077](03-界面功能与验收清单.md#m077) | 窗口失焦 | 待验证 | 需验证主窗口切走时连续输入能否释放及旧事件是否继续。 | [main.ts:248](../../electron/mapi/serve/main.ts#L248) |
| <a id="gap-m078"></a>[M078](03-界面功能与验收清单.md#m078) | 关闭窗口 | 已有 | 标题栏关闭有隐藏、退出、取消与记住选择的独立弹窗。 | [AppQuitConfirm.vue:10](../../src/components/AppQuitConfirm.vue#L10) |
| <a id="gap-x010"></a>[X010](03-界面功能与验收清单.md#x010) | 应用评分邀请 | 待验证 | AnLink 仅有评分邀请文案，实际入口和触发条件待核实。 | — |

[返回各页面统计](#overview)

<a id="group02"></a>

## 设备连接 · 17 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-m033"></a>[M033](03-界面功能与验收清单.md#m033) | 等待连接 | 已有 | 设备记录为空时显示接入提示与帮助，顶部可刷新，需另测仅有离线记录的情况。 | [Device.vue:430](../../src/pages/Device.vue#L430) |
| <a id="gap-m034"></a>[M034](03-界面功能与验收清单.md#m034) | 查看连接帮助 | 已有 | 空页点击如何连接可展开调试与 USB 说明并打开在线文档。 | [DeviceEmpty.vue:21](../../src/pages/Device/DeviceEmpty.vue#L21) |
| <a id="gap-m035"></a>[M035](03-界面功能与验收清单.md#m035) | 重新扫描设备 | 部分实现 | 刷新会重新读取设备并更新卡片，待补按授权状态跳转的向导。 | [Device.vue:181](../../src/pages/Device.vue#L181) |
| <a id="gap-m036"></a>[M036](03-界面功能与验收清单.md#m036) | 选择目标手机 | 部分实现 | 卡片允许多选批量操作，待补连接向导中的唯一目标选择。 | [Device.vue:50](../../src/pages/Device.vue#L50) |
| <a id="gap-m037"></a>[M037](03-界面功能与验收清单.md#m037) | 连接所选手机 | 已有 | 在断开的无线设备菜单点击连接会按该卡地址请求并显示连接中，需核对最终设备。 | [DeviceActionConnect.vue:10](../../src/pages/Device/DeviceActionConnect.vue#L10) |
| <a id="gap-m038"></a>[M038](03-界面功能与验收清单.md#m038) | 自动连接检测 | 待验证 | 设备仓库监听变化并刷新，AnLink 自动检测定时器的启用条件和触发周期待实测。 | [device.ts:540](../../src/store/modules/device.ts#L540) |
| <a id="gap-m039"></a>[M039](03-界面功能与验收清单.md#m039) | 等待手机授权 | 部分实现 | 投屏报错可提示允许 USB 调试，待补首次接入时的图文授权页。 | [zh-CN.ts:340](../../src/lang/zh-CN.ts#L340) |
| <a id="gap-m040"></a>[M040](03-界面功能与验收清单.md#m040) | 授权后重试 | 部分实现 | 通用刷新会重判设备就绪状态，待补在授权页重试并继续原目标投屏。 | [device.ts:600](../../src/store/modules/device.ts#L600) |
| <a id="gap-m041"></a>[M041](03-界面功能与验收清单.md#m041) | 退出授权提示 | 待实现 | 待补从授权提示返回候选列表并取消本次目标等待。 | — |
| <a id="gap-m042"></a>[M042](03-界面功能与验收清单.md#m042) | 设备离线后重试 | 已有 | 重新接入后可手动刷新，仓库按设备标识更新在线状态。 | [device.ts:608](../../src/store/modules/device.ts#L608) |
| <a id="gap-m043"></a>[M043](03-界面功能与验收清单.md#m043) | 离线页返回 | 待实现 | 待补离线详情页及其返回目标选择的操作。 | — |
| <a id="gap-m044"></a>[M044](03-界面功能与验收清单.md#m044) | 错误后重新扫描 | 已有 | 设备页刷新失败会提示错误，用户可在原页再次刷新。 | [Device.vue:181](../../src/pages/Device.vue#L181) |
| <a id="gap-m045"></a>[M045](03-界面功能与验收清单.md#m045) | 修复权限异常 | 待实现 | 待补权限异常时才出现的修复入口、重新授权说明和失败重试。 | — |
| <a id="gap-m046"></a>[M046](03-界面功能与验收清单.md#m046) | 后台服务异常 | 部分实现 | 投屏诊断可检查工具、端口及设备，待补连接流程内的权限和服务异常分流。 | [DeviceMirrorDiagnoseDialog.vue:19](../../src/pages/Device/DeviceMirrorDiagnoseDialog.vue#L19) |
| <a id="gap-m047"></a>[M047](03-界面功能与验收清单.md#m047) | 检测已有 ADB | 部分实现 | 诊断页会检查 5037 端口归属，待补启动时主动提示 ADB 冲突。 | [DeviceMirrorDiagnoseDialog.vue:241](../../src/pages/Device/DeviceMirrorDiagnoseDialog.vue#L241) |
| <a id="gap-x008"></a>[X008](03-界面功能与验收清单.md#x008) | 手机系统兼容性提示 | 待实现 | 待补手机系统或固件兼容性提示并实测其触发条件和返回路径。 | — |
| <a id="gap-x012"></a>[X012](03-界面功能与验收清单.md#x012) | 设备离线时提示亮屏 | 待实现 | 待补离线时依次提示亮屏、重新插拔和扫描，并根据新状态结束引导。 | — |

[返回各页面统计](#overview)

<a id="group03"></a>

## 无线设备 · 21 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-m048"></a>[M048](03-界面功能与验收清单.md#m048) | 选择已配置设备 | 部分实现 | 卡片显示设备名、状态和无线 IP，可多选，待补已配置设备单选列表。 | [DeviceItem.vue:235](../../src/pages/Device/DeviceItem.vue#L235) |
| <a id="gap-m049"></a>[M049](03-界面功能与验收清单.md#m049) | 启用已配置设备发现 | 待实现 | 待补已配置设备的持续发现开关及与设置页的同步。 | — |
| <a id="gap-m050"></a>[M050](03-界面功能与验收清单.md#m050) | 连接已保存设备 | 已有 | 已保存的离线无线卡可按记录地址发起连接，需核对地址变化后的显示。 | [DeviceActionConnect.vue:17](../../src/pages/Device/DeviceActionConnect.vue#L17) |
| <a id="gap-m051"></a>[M051](03-界面功能与验收清单.md#m051) | 连接发现的设备 | 部分实现 | 扫码配对后会查找并连接匹配设备，待补让用户从发现列表主动选择连接。 | [main.ts 基线第 320 行](../../electron/mapi/adb/main.ts) |
| <a id="gap-m052"></a>[M052](03-界面功能与验收清单.md#m052) | 移除设备记录 | 已有 | 断开后可从卡片菜单确认删除本地记录，手机端配对关系另测。 | [DeviceItem.vue:224](../../src/pages/Device/DeviceItem.vue#L224) |
| <a id="gap-m053"></a>[M053](03-界面功能与验收清单.md#m053) | 刷新无线列表 | 部分实现 | 刷新会更新已知设备在线状态，待补与无线发现候选列表的同步刷新。 | [device.ts:571](../../src/store/modules/device.ts#L571) |
| <a id="gap-m054"></a>[M054](03-界面功能与验收清单.md#m054) | 断开或重连 | 已有 | 无线卡按已连接或已断开状态分别显示断开和连接操作。 | [DeviceItem.vue:187](../../src/pages/Device/DeviceItem.vue#L187) |
| <a id="gap-m055"></a>[M055](03-界面功能与验收清单.md#m055) | 添加设备 | 部分实现 | 设备页可直连、扫码及手填配对码，有线启用无线在 USB 卡片菜单，待整合添加入口。 | [Device.vue:335](../../src/pages/Device.vue#L335) |
| <a id="gap-m056"></a>[M056](03-界面功能与验收清单.md#m056) | 关闭设备面板 | 部分实现 | 各配对弹窗可关闭并返回设备页，待补统一无线列表面板的关闭入口。 | [DevicePairingCodeDialog.vue:28](../../src/pages/Device/DevicePairingCodeDialog.vue#L28) |
| <a id="gap-m057"></a>[M057](03-界面功能与验收清单.md#m057) | 进入重命名 | 已有 | 悬停设备名可点击铅笔编辑原名，无线卡下方显示 IP。 | [DeviceItem.vue:117](../../src/pages/Device/DeviceItem.vue#L117) |
| <a id="gap-m058"></a>[M058](03-界面功能与验收清单.md#m058) | 填写新名称 | 部分实现 | 行内编辑器支持输入新名称，待补 30 字符上限并核实空白与重名规则。 | [InputInlineEditor.vue:46](../../src/components/common/InputInlineEditor.vue#L46) |
| <a id="gap-m059"></a>[M059](03-界面功能与验收清单.md#m059) | 保存新名称 | 已有 | 回车或点击对勾后调用仓库编辑设备名，需重启核对保存结果。 | [DeviceItem.vue:90](../../src/pages/Device/DeviceItem.vue#L90) |
| <a id="gap-m060"></a>[M060](03-界面功能与验收清单.md#m060) | 放弃改名 | 已有 | 改名弹层重新展开会取回已保存名称，收起未确认的弹层后可核对草稿已舍弃。 | [InputInlineEditor.vue:13](../../src/components/common/InputInlineEditor.vue#L13) |
| <a id="gap-m061"></a>[M061](03-界面功能与验收清单.md#m061) | 填写连接地址 | 部分实现 | IP 与连接端口分栏填写，待补地址格式、端口范围和组合输入长度校验。 | [DevicePairingCodeDialog.vue:85](../../src/pages/Device/DevicePairingCodeDialog.vue#L85) |
| <a id="gap-m062"></a>[M062](03-界面功能与验收清单.md#m062) | 输入配对码 | 部分实现 | 配对码以字符串提交并校验非空，待补六位数字校验和前导零测试。 | [DevicePairingCodeDialog.vue:50](../../src/pages/Device/DevicePairingCodeDialog.vue#L50) |
| <a id="gap-m063"></a>[M063](03-界面功能与验收清单.md#m063) | 填写配对端口 | 部分实现 | 配对端口独立填写并检查非空，待补最多五位数字和有效端口范围校验。 | [DevicePairingCodeDialog.vue:42](../../src/pages/Device/DevicePairingCodeDialog.vue#L42) |
| <a id="gap-m064"></a>[M064](03-界面功能与验收清单.md#m064) | 开始配对 | 部分实现 | 提交后显示进度并尝试连接，待将固定两秒判定改为等待实际配对结果并支持重试。 隔离测试中配对成功回调延至 3 秒时，界面先判失败。 | [DevicePairingCodeDialog.vue:76](../../src/pages/Device/DevicePairingCodeDialog.vue#L76) |
| <a id="gap-m065"></a>[M065](03-界面功能与验收清单.md#m065) | 配对失败提示 | 部分实现 | 已展示异常消息，待按配对码、端口及网络问题分别提示对应操作。 | [DevicePairingCodeDialog.vue:89](../../src/pages/Device/DevicePairingCodeDialog.vue#L89) |
| <a id="gap-m066"></a>[M066](03-界面功能与验收清单.md#m066) | 查看配对帮助 | 已有 | 手动配对弹窗内嵌无线调试步骤和配对、连接字段的来源说明。 | [DevicePairingCodeDialog.vue:223](../../src/pages/Device/DevicePairingCodeDialog.vue#L223) |
| <a id="gap-m067"></a>[M067](03-界面功能与验收清单.md#m067) | 通过有线启用无线连接 | 部分实现 | USB 设备菜单可启用无线连接，待补同网说明及获取地址失败时立即停止。 | [DeviceActionWifiOn.vue:18](../../src/pages/Device/DeviceActionWifiOn.vue#L18) |
| <a id="gap-m068"></a>[M068](03-界面功能与验收清单.md#m068) | 退出配对 | 部分实现 | 关闭会清空手动配对表单，待补终止在途任务并防止旧回调影响重开的弹窗。 | [DevicePairingCodeDialog.vue:28](../../src/pages/Device/DevicePairingCodeDialog.vue#L28) |

[返回各页面统计](#overview)

<a id="group04"></a>

## 屏幕镜像 · 59 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-r001"></a>[R001](03-界面功能与验收清单.md#r001) | 窗口模式菜单 | 部分实现 | 原生面板已有按钮配置，缺合并、分离、左右停靠、全屏和嵌入模式选择。 | [main.ts:38](../../electron/mapi/serve/main.ts#L38) |
| <a id="gap-r002"></a>[R002](03-界面功能与验收清单.md#r002) | 连接菜单 | 部分实现 | 设备卡有连接入口，镜像底栏缺统一连接浮层。 | [DeviceActionConnect.vue:18](../../src/pages/Device/DeviceActionConnect.vue#L18) |
| <a id="gap-r003"></a>[R003](03-界面功能与验收清单.md#r003) | 音频菜单 | 部分实现 | 设备设置可选转发声音，镜像中缺独立音频浮层。 | [DeviceSettingDialog.vue:224](../../src/pages/Device/DeviceSettingDialog.vue#L224) |
| <a id="gap-r004"></a>[R004](03-界面功能与验收清单.md#r004) | 控制菜单 | 部分实现 | 设置页可同步组合键，缺镜像控制菜单及输入法和映射总开关。 | [SettingShortcut.vue:53](../../src/components/Setting/SettingShortcut.vue#L53) |
| <a id="gap-r005"></a>[R005](03-界面功能与验收清单.md#r005) | 文件传输浮层 | 部分实现 | 文件页有上传进度，镜像窗口缺传输浮层与任务指示。 | [DeviceFileManagerDialog.vue:219](../../src/pages/Device/DeviceFileManagerDialog.vue#L219) |
| <a id="gap-r006"></a>[R006](03-界面功能与验收清单.md#r006) | 显隐动作栏 | 部分实现 | 可在启动时显示右侧面板，未见会话内显隐操作。 | [device.ts:1160](../../src/store/modules/device.ts#L1160) |
| <a id="gap-r007"></a>[R007](03-界面功能与验收清单.md#r007) | 状态栏空白单击 | 待验证 | 原生面板配置未定义状态栏背景单击，参考效果待实测。 | [main.ts:38](../../electron/mapi/serve/main.ts#L38) |
| <a id="gap-r008"></a>[R008](03-界面功能与验收清单.md#r008) | 状态栏空白双击 | 待验证 | 原生面板配置未定义状态栏背景双击，需核实窗口适配行为。 | [main.ts:38](../../electron/mapi/serve/main.ts#L38) |
| <a id="gap-r009"></a>[R009](03-界面功能与验收清单.md#r009) | 收起弹层 | 待验证 | 参考弹层点击蒙层关闭的条件待测，应用未配置对应镜像浮层。 | [main.ts:38](../../electron/mapi/serve/main.ts#L38) |
| <a id="gap-r010"></a>[R010](03-界面功能与验收清单.md#r010) | 拖入文件时处理弹层 | 待验证 | 文件上传已有入口，拖入时浮层是否退让需实测。 | [DeviceFileManagerDialog.vue:210](../../src/pages/Device/DeviceFileManagerDialog.vue#L210) |
| <a id="gap-r011"></a>[R011](03-界面功能与验收清单.md#r011) | 合并镜像 | 待实现 | 主投屏独立启动，设备预览图不具备主窗嵌入交互。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-r012"></a>[R012](03-界面功能与验收清单.md#r012) | 分离镜像 | 部分实现 | 已有独立投屏窗口，可同时浏览文件，缺合并与分离往返。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-r013"></a>[R013](03-界面功能与验收清单.md#r013) | 左侧停靠 | 待实现 | 主投屏缺左侧吸附、工作区定位与尺寸调整入口。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-r014"></a>[R014](03-界面功能与验收清单.md#r014) | 右侧停靠 | 待实现 | 主投屏缺右侧吸附、工作区定位与尺寸调整入口。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-r015"></a>[R015](03-界面功能与验收清单.md#r015) | 全屏 | 部分实现 | 摄像头有全屏启动参数，主投屏缺可见的全屏与还原入口，原生按键待测。 | [cameraParse.ts:180](../../electron/mapi/scrcpy/cameraParse.ts#L180) |
| <a id="gap-r016"></a>[R016](03-界面功能与验收清单.md#r016) | 嵌入桌面 | 待实现 | 无边框参数只改变边框，缺桌面嵌入与恢复。 | [device.ts:1115](../../src/store/modules/device.ts#L1115) |
| <a id="gap-r017"></a>[R017](03-界面功能与验收清单.md#r017) | 断开手机 | 部分实现 | 无线设备可断开，主镜像关闭仅停止投屏，缺浮层分开提示两种操作。 | [DeviceActionDisconnect.vue:18](../../src/pages/Device/DeviceActionDisconnect.vue#L18) |
| <a id="gap-r018"></a>[R018](03-界面功能与验收清单.md#r018) | 重新连接或切换设备 | 部分实现 | 已有连接后自动投屏和重试限频，缺单个镜像窗口内的设备切换。 | [device.ts:881](../../src/store/modules/device.ts#L881) |
| <a id="gap-r019"></a>[R019](03-界面功能与验收清单.md#r019) | 无线连接开关 | 部分实现 | 设备卡支持有线转无线及反向切换，镜像内缺切换进度和恢复提示。 | [DeviceActionWifiOn.vue:22](../../src/pages/Device/DeviceActionWifiOn.vue#L22) |
| <a id="gap-r020"></a>[R020](03-界面功能与验收清单.md#r020) | 无线下保持唤醒 | 部分实现 | 统一传入保持唤醒参数，缺无线独立策略与无供电时的行为核实。 | [device.ts:1111](../../src/store/modules/device.ts#L1111) |
| <a id="gap-r021"></a>[R021](03-界面功能与验收清单.md#r021) | 有线下强制保持唤醒 | 部分实现 | 已默认传入保持唤醒参数，缺 USB 专用开关及恢复验证。 | [device.ts:1111](../../src/store/modules/device.ts#L1111) |
| <a id="gap-r022"></a>[R022](03-界面功能与验收清单.md#r022) | Windows 输入法 | 部分实现 | 应用虚拟屏可显示本地输入法，主镜像缺 Windows 输入法开关和 Shift 提示。 | [device.ts:1144](../../src/store/modules/device.ts#L1144) |
| <a id="gap-r023"></a>[R023](03-界面功能与验收清单.md#r023) | 操作快捷键开关 | 部分实现 | 支持保存和同步快捷键，缺当前会话统一开关。 | [SettingShortcut.vue:53](../../src/components/Setting/SettingShortcut.vue#L53) |
| <a id="gap-r024"></a>[R024](03-界面功能与验收清单.md#r024) | 键盘映射开关 | 部分实现 | 已有组合键到动作的配置，缺画面键位编辑层和启用开关。 | [SettingShortcut.vue:89](../../src/components/Setting/SettingShortcut.vue#L89) |
| <a id="gap-r025"></a>[R025](03-界面功能与验收清单.md#r025) | 电源键 | 部分实现 | 跟随分支存在电源键码，主窗口的亮灭屏消息独立，缺明确的手机电源键入口。 | [main.ts:479](../../electron/mapi/serve/main.ts#L479) |
| <a id="gap-r026"></a>[R026](03-界面功能与验收清单.md#r026) | 旋转屏幕 | 已有 | 现有面板会向原生端发旋转消息，可同步至跟随设备。 | [main.ts:366](../../electron/mapi/serve/main.ts#L366) |
| <a id="gap-r027"></a>[R027](03-界面功能与验收清单.md#r027) | 点亮屏幕 | 部分实现 | 可查询及切换亮屏状态，缺单独点亮动作与 Ctrl+O 预设。 | [main.ts:348](../../electron/mapi/serve/main.ts#L348) |
| <a id="gap-r028"></a>[R028](03-界面功能与验收清单.md#r028) | 关闭屏幕 | 部分实现 | 支持启动熄屏和运行中切换，缺单独熄屏动作与 Ctrl+I 预设。 | [device.ts:1127](../../src/store/modules/device.ts#L1127) |
| <a id="gap-r029"></a>[R029](03-界面功能与验收清单.md#r029) | 调高音量 | 部分实现 | 面板已有音量加并能自定义组合键，缺 Ctrl+. 预设。 | [device.ts:297](../../src/store/modules/device.ts#L297) |
| <a id="gap-r030"></a>[R030](03-界面功能与验收清单.md#r030) | 调低音量 | 部分实现 | 面板已有音量减并能自定义组合键，缺 Ctrl+, 预设。 | [device.ts:301](../../src/store/modules/device.ts#L301) |
| <a id="gap-r031"></a>[R031](03-界面功能与验收清单.md#r031) | 静音 | 待实现 | 面板仅配置音量加减，缺静音动作和 Ctrl+M。 | [main.ts:42](../../electron/mapi/serve/main.ts#L42) |
| <a id="gap-r032"></a>[R032](03-界面功能与验收清单.md#r032) | 截图至剪贴板 | 部分实现 | 设备卡截图跳转美化页，原生按钮发送手机截图键，缺一步写入电脑剪贴板。 | [DeviceActionScreenshot.vue:17](../../src/pages/Device/DeviceActionScreenshot.vue#L17) |
| <a id="gap-r033"></a>[R033](03-界面功能与验收清单.md#r033) | 截图存盘 | 部分实现 | 美化页支持手工导出，缺镜像截图自动存盘与目录反馈。 | [DeviceActionScreenshot.vue:19](../../src/pages/Device/DeviceActionScreenshot.vue#L19) |
| <a id="gap-r034"></a>[R034](03-界面功能与验收清单.md#r034) | 开始录屏 | 部分实现 | 已可从录屏弹窗启动，缺镜像内按钮与 Ctrl+] 预设。 | [DeviceRecordDialog.vue:91](../../src/pages/Device/DeviceRecordDialog.vue#L91) |
| <a id="gap-r035"></a>[R035](03-界面功能与验收清单.md#r035) | 结束录屏 | 部分实现 | 已支持停止和导出，缺镜像内录制状态同步及文件损坏专项提示。 | [DeviceRecordDialog.vue:119](../../src/pages/Device/DeviceRecordDialog.vue#L119) |
| <a id="gap-r036"></a>[R036](03-界面功能与验收清单.md#r036) | 适配黑边 | 待验证 | 镜像由独立原生程序处理，双击黑边及适配快捷键需在发行版核查。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-r037"></a>[R037](03-界面功能与验收清单.md#r037) | 返回 | 已有 | 右侧面板已有返回键消息并调用 Android 返回动作。 | [device.ts:289](../../src/store/modules/device.ts#L289) |
| <a id="gap-r038"></a>[R038](03-界面功能与验收清单.md#r038) | 主界面 | 部分实现 | 右侧面板已有主页动作，原生中键等效行为待测。 | [device.ts:285](../../src/store/modules/device.ts#L285) |
| <a id="gap-r039"></a>[R039](03-界面功能与验收清单.md#r039) | 最近任务 | 部分实现 | 面板已有最近任务动作，长按鼠标右键的触发条件待查。 | [device.ts:293](../../src/store/modules/device.ts#L293) |
| <a id="gap-r040"></a>[R040](03-界面功能与验收清单.md#r040) | 动作栏空白单击 | 待验证 | 动作栏空白单击未见配置，参考程序实际效果待核对。 | [main.ts:38](../../electron/mapi/serve/main.ts#L38) |
| <a id="gap-r041"></a>[R041](03-界面功能与验收清单.md#r041) | 动作栏空白双击 | 待验证 | 动作栏空白双击未见配置，需核对参考行为及是否和适配冲突。 | [main.ts:38](../../electron/mapi/serve/main.ts#L38) |
| <a id="gap-r042"></a>[R042](03-界面功能与验收清单.md#r042) | 展开通知栏 | 待实现 | 面板及快捷键列表缺展开通知栏动作，原生组合键另需实测。 | [main.ts:38](../../electron/mapi/serve/main.ts#L38) |
| <a id="gap-r043"></a>[R043](03-界面功能与验收清单.md#r043) | 单击触摸 | 已有 | 项目说明已支持在原生投屏窗口点击手机画面。 | [README.md:61](../../README.md#L61) |
| <a id="gap-r044"></a>[R044](03-界面功能与验收清单.md#r044) | 长按 | 待验证 | 快捷键有坐标长按，原生鼠标按住的触发时长和释放状态待测。 | [SettingShortcut.vue:91](../../src/components/Setting/SettingShortcut.vue#L91) |
| <a id="gap-r045"></a>[R045](03-界面功能与验收清单.md#r045) | 滑动与拖动 | 部分实现 | 快捷键有滑动动作，原生画布连续拖动及轨迹处理需要实测。 | [SettingShortcut.vue:95](../../src/components/Setting/SettingShortcut.vue#L95) |
| <a id="gap-r046"></a>[R046](03-界面功能与验收清单.md#r046) | 滚动列表 | 已有 | 项目说明明确支持投屏窗口滚轮滑动。 | [README.md:61](../../README.md#L61) |
| <a id="gap-r047"></a>[R047](03-界面功能与验收清单.md#r047) | 指针离开画面 | 待验证 | 画布事件由外部原生端接收，指针出界后是否取消按压待测。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-r048"></a>[R048](03-界面功能与验收清单.md#r048) | 多点触控 | 待验证 | 桌面端多触点分配与输入设备实际支持数量需真机确认。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-r049"></a>[R049](03-界面功能与验收清单.md#r049) | 缩放手势 | 待验证 | Ctrl 配合鼠标拖动的缩放由原生输入路径决定，当前仓库无对应处理源码。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-r050"></a>[R050](03-界面功能与验收清单.md#r050) | 右键返回或亮屏 | 待验证 | 右键短按的返回或亮屏分支由原生窗口处理，需核验不同屏幕状态。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-r051"></a>[R051](03-界面功能与验收清单.md#r051) | 剪切文本 | 待验证 | 针对手机选区的 Ctrl+X 由原生端决定，需要双端检查剪贴板。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-r052"></a>[R052](03-界面功能与验收清单.md#r052) | 复制文本 | 待验证 | 针对手机选区的 Ctrl+C 同步由原生端决定，需实测电脑粘贴结果。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-r053"></a>[R053](03-界面功能与验收清单.md#r053) | 粘贴文本 | 待验证 | 快捷键配置支持发送文字，原生 Ctrl+V 对电脑剪贴板的读取待测。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-r054"></a>[R054](03-界面功能与验收清单.md#r054) | 粘贴图像 | 部分实现 | Electron 有读剪贴板图片能力，缺主投屏图像粘贴到目标手机的完整链路。 | [main.ts:210](../../electron/mapi/app/main.ts#L210) |
| <a id="gap-r055"></a>[R055](03-界面功能与验收清单.md#r055) | 粘贴文件 | 部分实现 | 已有指定文件上传，缺镜像 Ctrl+V 读取文件及目的目录确认。 | [DeviceFileManagerDialog.vue:219](../../src/pages/Device/DeviceFileManagerDialog.vue#L219) |
| <a id="gap-r056"></a>[R056](03-界面功能与验收清单.md#r056) | 拖放文件 | 待验证 | 文件页支持上传，独立原生镜像窗口拖入文件的行为待发行版核对。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-r057"></a>[R057](03-界面功能与验收清单.md#r057) | 拖放安装包 | 待验证 | 镜像中 APK 拖入会安装还是传文件需原生端核验。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-x006"></a>[X006](03-界面功能与验收清单.md#x006) | 截图上传提示 | 待实现 | 文件上传可报告结果，缺剪贴板截图上传后的目标目录和重传反馈。 | [DeviceFileManagerDialog.vue:219](../../src/pages/Device/DeviceFileManagerDialog.vue#L219) |
| <a id="gap-x011"></a>[X011](03-界面功能与验收清单.md#x011) | 编码器异常 | 部分实现 | 启动失败可展示日志，缺编码器错误归因与参数调整后重试。 | [device.ts:996](../../src/store/modules/device.ts#L996) |

[返回各页面统计](#overview)

<a id="group05"></a>

## 键位映射 · 41 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-r058"></a>[R058](03-界面功能与验收清单.md#r058) | 选取已有方案 | 待实现 | 现有快捷键按设备过滤，需增加命名方案选择及画面联动。 | [SettingShortcut.vue:46](../../src/components/Setting/SettingShortcut.vue#L46) |
| <a id="gap-r059"></a>[R059](03-界面功能与验收清单.md#r059) | 新增方案 | 待实现 | 现有新增入口创建单条快捷键，需增加新方案草稿。 | [SettingShortcut.vue:56](../../src/components/Setting/SettingShortcut.vue#L56) |
| <a id="gap-r060"></a>[R060](03-界面功能与验收清单.md#r060) | 输入方案名称 | 待实现 | 当前表单记录键和动作，需增加方案名称及失焦校验。 | [ShortcutEditDialog.vue:42](../../src/components/Setting/components/ShortcutEditDialog.vue#L42) |
| <a id="gap-r061"></a>[R061](03-界面功能与验收清单.md#r061) | 刷新方案列表 | 待实现 | 当前加载配置数组，需增加外部方案列表刷新和变更提示。 | [SettingShortcut.vue:46](../../src/components/Setting/SettingShortcut.vue#L46) |
| <a id="gap-r062"></a>[R062](03-界面功能与验收清单.md#r062) | 打开方案资源 | 待验证 | AnLink 打开按钮指向方案文件还是目录待实测。 | — |
| <a id="gap-r063"></a>[R063](03-界面功能与验收清单.md#r063) | 保存新方案 | 待实现 | 已能保存快捷键数组，需增加独立方案创建、落盘与成功反馈。 | [SettingShortcut.vue:51](../../src/components/Setting/SettingShortcut.vue#L51) |
| <a id="gap-r064"></a>[R064](03-界面功能与验收清单.md#r064) | 更新已有方案 | 待实现 | 现有保存按条目 ID 更新，需补按方案更新和重载校验。 | [SettingShortcut.vue:73](../../src/components/Setting/SettingShortcut.vue#L73) |
| <a id="gap-r065"></a>[R065](03-界面功能与验收清单.md#r065) | 方案重名 | 待实现 | 当前校验组合键重复，需单独保护同名方案免遭覆盖。 | [ShortcutEditDialog.vue:126](../../src/components/Setting/components/ShortcutEditDialog.vue#L126) |
| <a id="gap-r066"></a>[R066](03-界面功能与验收清单.md#r066) | 删除方案 | 待实现 | 当前删除单条快捷键，需补整套方案删除及活动方案回退。 | [SettingShortcut.vue:64](../../src/components/Setting/SettingShortcut.vue#L64) |
| <a id="gap-r067"></a>[R067](03-界面功能与验收清单.md#r067) | 锁定方案 | 待验证 | AnLink 锁定影响的编辑范围及重启后是否保留待实测。 | — |
| <a id="gap-r068"></a>[R068](03-界面功能与验收清单.md#r068) | 收起或展开编辑器 | 待实现 | 当前编辑入口为弹窗，需增加镜像内可折叠面板。 | [ShortcutEditDialog.vue:276](../../src/components/Setting/components/ShortcutEditDialog.vue#L276) |
| <a id="gap-r069"></a>[R069](03-界面功能与验收清单.md#r069) | 选择动作类型 | 已有 | 现有动作下拉框可切换类型并联动参数，新增游戏动作分别跟踪。 | [ShortcutEditDialog.vue:299](../../src/components/Setting/components/ShortcutEditDialog.vue#L299) |
| <a id="gap-r070"></a>[R070](03-界面功能与验收清单.md#r070) | 添加映射 | 部分实现 | 支持新增快捷键并在截图取点，需在实时画面添加和显示映射。 | [ShortcutEditDialog.vue:228](../../src/components/Setting/components/ShortcutEditDialog.vue#L228) |
| <a id="gap-r071"></a>[R071](03-界面功能与验收清单.md#r071) | 按键绑定 | 部分实现 | 已能录入修饰键组合，需支持裸键和按动作顺序录入多个键。 | [shortcutKeys.ts:123](../../electron/lib/shortcutKeys.ts#L123) |
| <a id="gap-r072"></a>[R072](03-界面功能与验收清单.md#r072) | 鼠标绑定 | 待实现 | 当前仅解析键盘事件，需增加鼠标左右键采集及标签。 | [shortcutKeys.ts:123](../../electron/lib/shortcutKeys.ts#L123) |
| <a id="gap-r073"></a>[R073](03-界面功能与验收清单.md#r073) | 移动映射位置 | 待验证 | 已能在截图点击取点，AnLink 实时拖动标记后的触点行为待实测。 | [ShortcutPointPicker.vue:63](../../src/components/Setting/components/ShortcutPointPicker.vue#L63) |
| <a id="gap-r074"></a>[R074](03-界面功能与验收清单.md#r074) | 调整摇杆区域 | 待验证 | AnLink 摇杆手柄的尺寸约束与持久化规则待实测。 | — |
| <a id="gap-r075"></a>[R075](03-界面功能与验收清单.md#r075) | 调整窗口后的适配 | 待验证 | 已按设备宽高换算比例坐标，AnLink 缩放和转向下的标签对齐待实测。 | [shortcuts.ts:91](../../electron/mapi/serve/shortcuts.ts#L91) |
| <a id="gap-r076"></a>[R076](03-界面功能与验收清单.md#r076) | 重置映射 | 待实现 | 当前初始化新表单时重置，需支持双击重置单个标记。 | [ShortcutEditDialog.vue:152](../../src/components/Setting/components/ShortcutEditDialog.vue#L152) |
| <a id="gap-r077"></a>[R077](03-界面功能与验收清单.md#r077) | 移除映射 | 部分实现 | 已能从列表删除单条映射，需增加画面标记右键移除。 | [SettingShortcut.vue:64](../../src/components/Setting/SettingShortcut.vue#L64) |
| <a id="gap-r078"></a>[R078](03-界面功能与验收清单.md#r078) | 同键数量限制 | 部分实现 | 当前同作用域直接拒绝重复组合，需定义可共用动作及同键上限。 | [ShortcutEditDialog.vue:126](../../src/components/Setting/components/ShortcutEditDialog.vue#L126) |
| <a id="gap-r079"></a>[R079](03-界面功能与验收清单.md#r079) | 冲突按键提示 | 已有 | 同一作用域重复键会提示冲突并阻止保存。 | [ShortcutEditDialog.vue:129](../../src/components/Setting/components/ShortcutEditDialog.vue#L129) |
| <a id="gap-r080"></a>[R080](03-界面功能与验收清单.md#r080) | 准星显隐 | 待实现 | 需在镜像上绘制可切换的准星并联动视角模式。 | — |
| <a id="gap-r081"></a>[R081](03-界面功能与验收清单.md#r081) | FPS 输入法 | 待实现 | 现有文本动作发送固定内容，需支持视角模式中输入法临时接管。 | [shortcuts.ts:140](../../electron/mapi/serve/shortcuts.ts#L140) |
| <a id="gap-r082"></a>[R082](03-界面功能与验收清单.md#r082) | FPS 纵横比 | 待实现 | 需增加视角纵横比滑块及实时倍率显示。 | — |
| <a id="gap-r083"></a>[R083](03-界面功能与验收清单.md#r083) | 点按抖动范围 | 待实现 | 当前使用固定比例点位，需增加点按偏移范围和边界限制。 | [shortcuts.ts:91](../../electron/mapi/serve/shortcuts.ts#L91) |
| <a id="gap-r084"></a>[R084](03-界面功能与验收清单.md#r084) | 点按 | 部分实现 | 当前点按固定持续 60 毫秒，需按实际抬键时间释放。 | [shortcuts.ts:166](../../electron/mapi/serve/shortcuts.ts#L166) |
| <a id="gap-r085"></a>[R085](03-界面功能与验收清单.md#r085) | 方向键 | 待实现 | 现有动作类型缺少四方向独立触点及组合处理。 | [shortcuts.ts:8](../../electron/mapi/serve/shortcuts.ts#L8) |
| <a id="gap-r086"></a>[R086](03-界面功能与验收清单.md#r086) | 摇杆 | 待实现 | 需增加摇杆中心、半径和多方向合成的连续触点。 | [shortcuts.ts:91](../../electron/mapi/serve/shortcuts.ts#L91) |
| <a id="gap-r087"></a>[R087](03-界面功能与验收清单.md#r087) | 半程摇杆 | 待实现 | 需支持半径分档并在按住方向时切换全程键。 | [shortcuts.ts:8](../../electron/mapi/serve/shortcuts.ts#L8) |
| <a id="gap-r088"></a>[R088](03-界面功能与验收清单.md#r088) | 拖拽 | 待实现 | 已有固定轨迹滑动，需按实时鼠标位移连续拖动。 | [shortcuts.ts:195](../../electron/mapi/serve/shortcuts.ts#L195) |
| <a id="gap-r089"></a>[R089](03-界面功能与验收清单.md#r089) | 滑动 | 待验证 | 已能按起终点和时长滑动，AnLink 是否开放该动作待实测。 | [shortcuts.ts:195](../../electron/mapi/serve/shortcuts.ts#L195) |
| <a id="gap-r090"></a>[R090](03-界面功能与验收清单.md#r090) | 连击 | 部分实现 | 当前按固定次数连点，需支持按住循环和松开即停。 | [shortcuts.ts:181](../../electron/mapi/serve/shortcuts.ts#L181) |
| <a id="gap-r091"></a>[R091](03-界面功能与验收清单.md#r091) | 滚轮调点击次数 | 部分实现 | 已有次数数值框，需在选中映射时接收滚轮并同步标签。 | [ShortcutEditDialog.vue:328](../../src/components/Setting/components/ShortcutEditDialog.vue#L328) |
| <a id="gap-r092"></a>[R092](03-界面功能与验收清单.md#r092) | FPS 游戏模式 | 待实现 | 当前快捷键只上报命中，需接入相对鼠标移动、边缘重定位和失焦释放。 | [main.ts:248](../../electron/mapi/serve/main.ts#L248) |
| <a id="gap-r093"></a>[R093](03-界面功能与验收清单.md#r093) | FPS 映射数量限制 | 待实现 | 需在编辑和加载时校验每套方案至多一个视角映射。 | [ShortcutEditDialog.vue:119](../../src/components/Setting/components/ShortcutEditDialog.vue#L119) |
| <a id="gap-r094"></a>[R094](03-界面功能与验收清单.md#r094) | FPS 移动速率 | 待实现 | 需增加滚轮调节灵敏度及相对位移倍率换算。 | — |
| <a id="gap-r095"></a>[R095](03-界面功能与验收清单.md#r095) | FPS 鼠标点按 | 待实现 | 已有通用点按，需增加仅视角模式生效的鼠标绑定。 | [shortcuts.ts:166](../../electron/mapi/serve/shortcuts.ts#L166) |
| <a id="gap-r096"></a>[R096](03-界面功能与验收清单.md#r096) | 点按并切换 FPS | 待实现 | 需新增点按完成后切换视角捕获状态的复合动作。 | [shortcuts.ts:8](../../electron/mapi/serve/shortcuts.ts#L8) |
| <a id="gap-r097"></a>[R097](03-界面功能与验收清单.md#r097) | 点按并重载 FPS | 待实现 | 需新增点按后重建视角触点并清除旧位移的动作。 | [shortcuts.ts:8](../../electron/mapi/serve/shortcuts.ts#L8) |
| <a id="gap-x015"></a>[X015](03-界面功能与验收清单.md#x015) | 新动作的预设按键 | 待实现 | 当前新建快捷键为空，需按动作预填可用键并处理占用。 | [ShortcutEditDialog.vue:152](../../src/components/Setting/components/ShortcutEditDialog.vue#L152) |

[返回各页面统计](#overview)

<a id="group06"></a>

## 蓝牙音频 · 12 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-r098"></a>[R098](03-界面功能与验收清单.md#r098) | 启用或停止手机音频 | 部分实现 | 可按设备配置 scrcpy 声音转发，缺会话内开关与蓝牙音源。 | [device.ts:1118](../../src/store/modules/device.ts#L1118) |
| <a id="gap-r099"></a>[R099](03-界面功能与验收清单.md#r099) | 系统版本要求 | 待实现 | 声音设置未见蓝牙系统版本检测与不适用提示。 | [DeviceSettingDialog.vue:224](../../src/pages/Device/DeviceSettingDialog.vue#L224) |
| <a id="gap-r100"></a>[R100](03-界面功能与验收清单.md#r100) | 扫描手机 | 待实现 | 未见蓝牙音源发现流程和扫描动画。 | — |
| <a id="gap-r101"></a>[R101](03-界面功能与验收清单.md#r101) | 手动选择手机 | 待实现 | 未见独立蓝牙音源候选设备与手选流程。 | — |
| <a id="gap-r102"></a>[R102](03-界面功能与验收清单.md#r102) | 重新扫描 | 待实现 | 未见蓝牙音源重新扫描操作。 | — |
| <a id="gap-r103"></a>[R103](03-界面功能与验收清单.md#r103) | 蓝牙配对 | 待实现 | 未见音频蓝牙配对状态与确认引导，无线调试配对另有用途。 | — |
| <a id="gap-r104"></a>[R104](03-界面功能与验收清单.md#r104) | 电脑蓝牙关闭 | 待实现 | 未见电脑蓝牙关闭检测与提示。 | — |
| <a id="gap-r105"></a>[R105](03-界面功能与验收清单.md#r105) | 查找手机失败 | 待实现 | 未见扫描结束后查找手机失败与重试提示。 | — |
| <a id="gap-r106"></a>[R106](03-界面功能与验收清单.md#r106) | 配对异常 | 待实现 | 未见音频配对异常或双端解除配对引导。 | — |
| <a id="gap-r107"></a>[R107](03-界面功能与验收清单.md#r107) | 无声诊断 | 待实现 | 现有诊断覆盖投屏依赖，缺独立无声排查及音频服务恢复入口。 | [DeviceMirrorDiagnoseDialog.vue:19](../../src/pages/Device/DeviceMirrorDiagnoseDialog.vue#L19) |
| <a id="gap-r108"></a>[R108](03-界面功能与验收清单.md#r108) | 通话音频限制 | 待实现 | 设备声音设置未标明通话与媒体的能力边界，现有转发能力需分设备实测。 | [DeviceSettingDialog.vue:224](../../src/pages/Device/DeviceSettingDialog.vue#L224) |
| <a id="gap-x009"></a>[X009](03-界面功能与验收清单.md#x009) | 电脑权限提示 | 待验证 | 参考程序的电脑权限提示触发原因不明，需核实与蓝牙的关系。 | [DeviceSettingDialog.vue:224](../../src/pages/Device/DeviceSettingDialog.vue#L224) |

[返回各页面统计](#overview)

<a id="group07"></a>

## 文件管理 · 73 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-f001"></a>[F001](03-界面功能与验收清单.md#f001) | 回到文件主页 | 部分实现 | 已有主页图标和初始 /sdcard，需绑定一键返回。 | [DeviceFileManagerDialog.vue:440](../../src/pages/Device/DeviceFileManagerDialog.vue#L440) |
| <a id="gap-f002"></a>[F002](03-界面功能与验收清单.md#f002) | 展开收藏夹 | 待实现 | 缺少路径收藏入口和按设备保存的列表。 | [DeviceFileManagerDialog.vue:435](../../src/pages/Device/DeviceFileManagerDialog.vue#L435) |
| <a id="gap-f003"></a>[F003](03-界面功能与验收清单.md#f003) | 定位相机目录 | 待实现 | 缺少相机目录快捷按钮及可用性判断。 | [DeviceFileManagerDialog.vue:435](../../src/pages/Device/DeviceFileManagerDialog.vue#L435) |
| <a id="gap-f004"></a>[F004](03-界面功能与验收清单.md#f004) | 定位 QQ 文件 | 待实现 | 缺少 QQ 接收目录快捷按钮。 | [DeviceFileManagerDialog.vue:435](../../src/pages/Device/DeviceFileManagerDialog.vue#L435) |
| <a id="gap-f005"></a>[F005](03-界面功能与验收清单.md#f005) | 定位微信文件 | 待实现 | 缺少微信目录快捷按钮。 | [DeviceFileManagerDialog.vue:435](../../src/pages/Device/DeviceFileManagerDialog.vue#L435) |
| <a id="gap-f006"></a>[F006](03-界面功能与验收清单.md#f006) | 定位 LINE 文件 | 待实现 | 缺少 LINE 媒体目录快捷按钮。 | [DeviceFileManagerDialog.vue:435](../../src/pages/Device/DeviceFileManagerDialog.vue#L435) |
| <a id="gap-f007"></a>[F007](03-界面功能与验收清单.md#f007) | 定位 WhatsApp 文件 | 待实现 | 缺少 WhatsApp 媒体目录快捷按钮。 | [DeviceFileManagerDialog.vue:435](../../src/pages/Device/DeviceFileManagerDialog.vue#L435) |
| <a id="gap-f008"></a>[F008](03-界面功能与验收清单.md#f008) | 后退 | 待实现 | 现有左箭头只到父级，需补历史后退栈。 | [DeviceFileManagerDialog.vue:125](../../src/pages/Device/DeviceFileManagerDialog.vue#L125) |
| <a id="gap-f009"></a>[F009](03-界面功能与验收清单.md#f009) | 前进 | 待实现 | 缺少前进栈及分支访问后的清空规则。 | [DeviceFileManagerDialog.vue:125](../../src/pages/Device/DeviceFileManagerDialog.vue#L125) |
| <a id="gap-f010"></a>[F010](03-界面功能与验收清单.md#f010) | 上一级 | 已有 | 已按路径分段退到上一级，根目录禁用。 | [DeviceFileManagerDialog.vue:125](../../src/pages/Device/DeviceFileManagerDialog.vue#L125) |
| <a id="gap-f011"></a>[F011](03-界面功能与验收清单.md#f011) | 刷新目录 | 部分实现 | 已有列表重读函数，需开放主动刷新入口。 | [DeviceFileManagerDialog.vue:96](../../src/pages/Device/DeviceFileManagerDialog.vue#L96) |
| <a id="gap-f012"></a>[F012](03-界面功能与验收清单.md#f012) | 面包屑跳转 | 部分实现 | 已展示分段路径，点击进入整路径编辑，需补分段跳转。 | [DeviceFileManagerDialog.vue:445](../../src/pages/Device/DeviceFileManagerDialog.vue#L445) |
| <a id="gap-f013"></a>[F013](03-界面功能与验收清单.md#f013) | 浏览目录明细 | 部分实现 | 列表已有图标、名称、大小和时间，需补属性与类型字段。 | [DeviceFileManagerDialog.vue:545](../../src/pages/Device/DeviceFileManagerDialog.vue#L545) |
| <a id="gap-f014"></a>[F014](03-界面功能与验收清单.md#f014) | 加载状态 | 已有 | 请求开始显示加载状态并在 finally 收起。 | [DeviceFileManagerDialog.vue:97](../../src/pages/Device/DeviceFileManagerDialog.vue#L97) |
| <a id="gap-f015"></a>[F015](03-界面功能与验收清单.md#f015) | 空目录 | 待实现 | 空数组时没有专用空目录提示。 | [DeviceFileManagerDialog.vue:539](../../src/pages/Device/DeviceFileManagerDialog.vue#L539) |
| <a id="gap-f016"></a>[F016](03-界面功能与验收清单.md#f016) | 选中单项 | 已有 | 列表与网格均可用复选框选择单个目标。 | [DeviceFileManagerDialog.vue:554](../../src/pages/Device/DeviceFileManagerDialog.vue#L554) |
| <a id="gap-f017"></a>[F017](03-界面功能与验收清单.md#f017) | 进入文件夹 | 待验证 | 当前单击进入目录，AnLink 的具体双击行为待确认。 | [DeviceFileManagerDialog.vue:118](../../src/pages/Device/DeviceFileManagerDialog.vue#L118) |
| <a id="gap-f018"></a>[F018](03-界面功能与验收清单.md#f018) | 双击查看文件 | 待实现 | 普通文件没有打开分支，需双击预览或下载后打开。 | [DeviceFileManagerDialog.vue:118](../../src/pages/Device/DeviceFileManagerDialog.vue#L118) |
| <a id="gap-f019"></a>[F019](03-界面功能与验收清单.md#f019) | 全选 | 待实现 | 缺少聚焦列表时 Ctrl+A 全选。 | [DeviceFileManagerDialog.vue:539](../../src/pages/Device/DeviceFileManagerDialog.vue#L539) |
| <a id="gap-f020"></a>[F020](03-界面功能与验收清单.md#f020) | 取消全选 | 待实现 | 缺少 Esc 清空当前选择。 | [DeviceFileManagerDialog.vue:539](../../src/pages/Device/DeviceFileManagerDialog.vue#L539) |
| <a id="gap-f021"></a>[F021](03-界面功能与验收清单.md#f021) | 范围选择 | 待实现 | 缺少按排序后索引执行 Shift 范围选择。 | [DeviceFileManagerDialog.vue:554](../../src/pages/Device/DeviceFileManagerDialog.vue#L554) |
| <a id="gap-f022"></a>[F022](03-界面功能与验收清单.md#f022) | 不连续多选 | 部分实现 | 复选框允许离散多选，缺少 Ctrl 点击切换。 | [DeviceFileManagerDialog.vue:554](../../src/pages/Device/DeviceFileManagerDialog.vue#L554) |
| <a id="gap-f023"></a>[F023](03-界面功能与验收清单.md#f023) | 图标多选 | 待实现 | 文件图标未绑定独立多选操作。 | [DeviceFileManagerDialog.vue:546](../../src/pages/Device/DeviceFileManagerDialog.vue#L546) |
| <a id="gap-f024"></a>[F024](03-界面功能与验收清单.md#f024) | 拖入判定 | 待实现 | 列表区没有拖入悬停反馈。 | [DeviceFileManagerDialog.vue:538](../../src/pages/Device/DeviceFileManagerDialog.vue#L538) |
| <a id="gap-f025"></a>[F025](03-界面功能与验收清单.md#f025) | 拖放上传 | 待实现 | 仅可通过文件选择器上传，缺少文件页拖放。 | [DeviceFileManagerDialog.vue:538](../../src/pages/Device/DeviceFileManagerDialog.vue#L538) |
| <a id="gap-f026"></a>[F026](03-界面功能与验收清单.md#f026) | 打开上下文菜单 | 待实现 | 列表项与空白区缺少右键菜单。 | [DeviceFileManagerDialog.vue:541](../../src/pages/Device/DeviceFileManagerDialog.vue#L541) |
| <a id="gap-f027"></a>[F027](03-界面功能与验收清单.md#f027) | 按名称排序 | 已有 | 支持按名称正序和倒序，入口为排序下拉。 | [DeviceFileManagerDialog.vue:91](../../src/pages/Device/DeviceFileManagerDialog.vue#L91) |
| <a id="gap-f028"></a>[F028](03-界面功能与验收清单.md#f028) | 按修改时间排序 | 已有 | 支持按修改时间正序和倒序。 | [DeviceFileManagerDialog.vue:84](../../src/pages/Device/DeviceFileManagerDialog.vue#L84) |
| <a id="gap-f029"></a>[F029](03-界面功能与验收清单.md#f029) | 按类型排序 | 待实现 | 排序项仅有名称、时间与大小，需补类型。 | [DeviceFileManagerDialog.vue:33](../../src/pages/Device/DeviceFileManagerDialog.vue#L33) |
| <a id="gap-f030"></a>[F030](03-界面功能与验收清单.md#f030) | 按大小排序 | 部分实现 | 隔离测试复现带单位的 size 无法数值排序，比较应使用 sizeBytes。 | [DeviceFileManagerDialog.vue:89](../../src/pages/Device/DeviceFileManagerDialog.vue#L89) |
| <a id="gap-f031"></a>[F031](03-界面功能与验收清单.md#f031) | 菜单刷新 | 待实现 | 仅有重读方法，缺右键刷新。 | [DeviceFileManagerDialog.vue:96](../../src/pages/Device/DeviceFileManagerDialog.vue#L96) |
| <a id="gap-f032"></a>[F032](03-界面功能与验收清单.md#f032) | 剪切 | 待实现 | 缺少设备端剪切和待移动标记。 | [DeviceFileManagerDialog.vue:495](../../src/pages/Device/DeviceFileManagerDialog.vue#L495) |
| <a id="gap-f033"></a>[F033](03-界面功能与验收清单.md#f033) | 复制 | 待实现 | 缺少设备端复制及源路径快照。 | [DeviceFileManagerDialog.vue:495](../../src/pages/Device/DeviceFileManagerDialog.vue#L495) |
| <a id="gap-f034"></a>[F034](03-界面功能与验收清单.md#f034) | 粘贴 | 待实现 | 缺少设备端粘贴及目标目录校验。 | [DeviceFileManagerDialog.vue:495](../../src/pages/Device/DeviceFileManagerDialog.vue#L495) |
| <a id="gap-f035"></a>[F035](03-界面功能与验收清单.md#f035) | 删除 | 已有 | 已有选择校验、确认、批删、失败汇总和刷新。 | [DeviceFileManagerDialog.vue:169](../../src/pages/Device/DeviceFileManagerDialog.vue#L169) |
| <a id="gap-f036"></a>[F036](03-界面功能与验收清单.md#f036) | 下载到电脑 | 已有 | 已有多项与递归下载，隔离测试发现写入完成前返回及子项失败中断本层遍历。 | [DeviceFileManagerDialog.vue:245](../../src/pages/Device/DeviceFileManagerDialog.vue#L245) |
| <a id="gap-f037"></a>[F037](03-界面功能与验收清单.md#f037) | 选择文件上传 | 部分实现 | 选择器只接受单文件，需补多选和目录上传。 | [DeviceFileManagerDialog.vue:233](../../src/pages/Device/DeviceFileManagerDialog.vue#L233) |
| <a id="gap-f038"></a>[F038](03-界面功能与验收清单.md#f038) | 新建文件夹 | 待实现 | 缺少在设备当前目录创建文件夹的入口。 | [DeviceFileManagerDialog.vue:483](../../src/pages/Device/DeviceFileManagerDialog.vue#L483) |
| <a id="gap-f039"></a>[F039](03-界面功能与验收清单.md#f039) | 重命名 | 待实现 | 缺少对选中条目的重命名。 | [DeviceFileManagerDialog.vue:495](../../src/pages/Device/DeviceFileManagerDialog.vue#L495) |
| <a id="gap-f040"></a>[F040](03-界面功能与验收清单.md#f040) | 打开属性 | 待实现 | 文件列表尚缺属性弹窗，需展示路径、类型、时间和大小。 | [DeviceFileManagerDialog.vue:545](../../src/pages/Device/DeviceFileManagerDialog.vue#L545) |
| <a id="gap-f041"></a>[F041](03-界面功能与验收清单.md#f041) | 展开更多操作 | 待实现 | 缺少更多菜单及二级操作。 | [DeviceFileManagerDialog.vue:495](../../src/pages/Device/DeviceFileManagerDialog.vue#L495) |
| <a id="gap-f042"></a>[F042](03-界面功能与验收清单.md#f042) | 添加至备份 | 待实现 | 缺少将手机目录送入备份规则的动作。 | [DeviceFileManagerDialog.vue:495](../../src/pages/Device/DeviceFileManagerDialog.vue#L495) |
| <a id="gap-f043"></a>[F043](03-界面功能与验收清单.md#f043) | 添加至收藏夹 | 待实现 | 缺少将手机路径写入收藏夹的动作。 | [DeviceFileManagerDialog.vue:495](../../src/pages/Device/DeviceFileManagerDialog.vue#L495) |
| <a id="gap-f044"></a>[F044](03-界面功能与验收清单.md#f044) | 浮层外点击 | 待验证 | 仅有外层弹窗，需验证 AnLink 内层遮罩点击语义。 | [DeviceFileManagerDialog.vue:429](../../src/pages/Device/DeviceFileManagerDialog.vue#L429) |
| <a id="gap-f045"></a>[F045](03-界面功能与验收清单.md#f045) | 输入名称 | 待实现 | 现有输入框只编辑路径，需独立的新建与重命名输入。 | [DeviceFileManagerDialog.vue:454](../../src/pages/Device/DeviceFileManagerDialog.vue#L454) |
| <a id="gap-f046"></a>[F046](03-界面功能与验收清单.md#f046) | 确认本次操作 | 部分实现 | 删除已调用确认，需补新建、重命名与覆盖确认。 | [DeviceFileManagerDialog.vue:176](../../src/pages/Device/DeviceFileManagerDialog.vue#L176) |
| <a id="gap-f047"></a>[F047](03-界面功能与验收清单.md#f047) | 取消本次操作 | 部分实现 | 删除取消可返回，其他操作需统一放弃修改。 | [DeviceFileManagerDialog.vue:177](../../src/pages/Device/DeviceFileManagerDialog.vue#L177) |
| <a id="gap-f048"></a>[F048](03-界面功能与验收清单.md#f048) | 同批全部同意 | 待实现 | 缺少针对当前批次剩余同名冲突的全部同意。 | [DeviceFileManagerDialog.vue:259](../../src/pages/Device/DeviceFileManagerDialog.vue#L259) |
| <a id="gap-f049"></a>[F049](03-界面功能与验收清单.md#f049) | 同批全部拒绝 | 待实现 | 缺少针对当前批次剩余同名冲突的全部拒绝。 | [DeviceFileManagerDialog.vue:259](../../src/pages/Device/DeviceFileManagerDialog.vue#L259) |
| <a id="gap-f050"></a>[F050](03-界面功能与验收清单.md#f050) | 同名文件处理 | 待实现 | 上传直接写入目标，缺少同名文件确认。 | [DeviceFileManagerDialog.vue:219](../../src/pages/Device/DeviceFileManagerDialog.vue#L219) |
| <a id="gap-f051"></a>[F051](03-界面功能与验收清单.md#f051) | 同名目录处理 | 待实现 | 目录下载直接创建目标，需补同名目录策略。 | [DeviceFileManagerDialog.vue:295](../../src/pages/Device/DeviceFileManagerDialog.vue#L295) |
| <a id="gap-f052"></a>[F052](03-界面功能与验收清单.md#f052) | 父目录冲突提示 | 待实现 | 缺少设备内复制和剪切时的父目录冲突判断。 | [DeviceFileManagerDialog.vue:154](../../src/pages/Device/DeviceFileManagerDialog.vue#L154) |
| <a id="gap-f053"></a>[F053](03-界面功能与验收清单.md#f053) | 防止目录递归复制或移动 | 待实现 | 缺少设备内目录移入自身或后代的约束。 | [DeviceFileManagerDialog.vue:154](../../src/pages/Device/DeviceFileManagerDialog.vue#L154) |
| <a id="gap-f054"></a>[F054](03-界面功能与验收清单.md#f054) | 只读与权限反馈 | 部分实现 | 已传递读取异常，需区分只读、无权限与空目录。 | [DeviceFileManagerDialog.vue:112](../../src/pages/Device/DeviceFileManagerDialog.vue#L112) |
| <a id="gap-f055"></a>[F055](03-界面功能与验收清单.md#f055) | 读取文件详情 | 部分实现 | 列表展示部分元数据，缺属性详情、权限与完整路径。 | [DeviceFileManagerDialog.vue:545](../../src/pages/Device/DeviceFileManagerDialog.vue#L545) |
| <a id="gap-f056"></a>[F056](03-界面功能与验收清单.md#f056) | 目录与链接详情 | 待实现 | 设备端类型只分文件和目录，需识别链接和目录子项数。 | [render.ts:159](../../electron/mapi/adb/render.ts#L159) |
| <a id="gap-f057"></a>[F057](03-界面功能与验收清单.md#f057) | 关闭属性 | 待实现 | 缺少独立属性浮层的关闭与焦点恢复。 | [DeviceFileManagerDialog.vue:429](../../src/pages/Device/DeviceFileManagerDialog.vue#L429) |
| <a id="gap-f058"></a>[F058](03-界面功能与验收清单.md#f058) | 从收藏打开目录 | 待实现 | 缺少按收藏目录跳转。 | [DeviceFileManagerDialog.vue:435](../../src/pages/Device/DeviceFileManagerDialog.vue#L435) |
| <a id="gap-f059"></a>[F059](03-界面功能与验收清单.md#f059) | 移除收藏 | 待实现 | 缺少删除收藏引用的操作。 | [DeviceFileManagerDialog.vue:435](../../src/pages/Device/DeviceFileManagerDialog.vue#L435) |
| <a id="gap-f060"></a>[F060](03-界面功能与验收清单.md#f060) | 点击底栏空白 | 待验证 | 文件列表缺少独立底栏，原版空白点击作用待核。 | [DeviceFileManagerDialog.vue:538](../../src/pages/Device/DeviceFileManagerDialog.vue#L538) |
| <a id="gap-f061"></a>[F061](03-界面功能与验收清单.md#f061) | 项目计数交互 | 待验证 | 当前缺少可点击计数区，原版计数点击作用待核。 | [DeviceFileManagerDialog.vue:538](../../src/pages/Device/DeviceFileManagerDialog.vue#L538) |
| <a id="gap-f062"></a>[F062](03-界面功能与验收清单.md#f062) | 打开文件配置 | 待实现 | 缺少独立文件配置面板。 | [DeviceFileManagerDialog.vue:477](../../src/pages/Device/DeviceFileManagerDialog.vue#L477) |
| <a id="gap-f063"></a>[F063](03-界面功能与验收清单.md#f063) | 显示不可访问项目 | 待实现 | 缺少受限条目可见性开关。 | [DeviceFileManagerDialog.vue:96](../../src/pages/Device/DeviceFileManagerDialog.vue#L96) |
| <a id="gap-f064"></a>[F064](03-界面功能与验收清单.md#f064) | 友好时间 | 待实现 | 使用固定时间文本，需补相对时间切换。 | [DeviceFileManagerDialog.vue:550](../../src/pages/Device/DeviceFileManagerDialog.vue#L550) |
| <a id="gap-f065"></a>[F065](03-界面功能与验收清单.md#f065) | 显示未命名文件 | 待实现 | 缺少未命名条目显示策略。 | [DeviceFileManagerDialog.vue:96](../../src/pages/Device/DeviceFileManagerDialog.vue#L96) |
| <a id="gap-f066"></a>[F066](03-界面功能与验收清单.md#f066) | 打开文件保存位置 | 待验证 | 下载可选目录，原版打开图标的目的地待核实。 | [DeviceFileManagerDialog.vue:246](../../src/pages/Device/DeviceFileManagerDialog.vue#L246) |
| <a id="gap-f067"></a>[F067](03-界面功能与验收清单.md#f067) | 查看传输列表 | 部分实现 | 只显示当前传输，缺跨页任务列表及空态。 | [DeviceFileManagerDialog.vue:473](../../src/pages/Device/DeviceFileManagerDialog.vue#L473) |
| <a id="gap-f068"></a>[F068](03-界面功能与验收清单.md#f068) | 查看单项进度 | 部分实现 | 已有单次百分比，需逐项进度、总量未知及重开恢复。 | [DeviceFileManagerDialog.vue:165](../../src/pages/Device/DeviceFileManagerDialog.vue#L165) |
| <a id="gap-f069"></a>[F069](03-界面功能与验收清单.md#f069) | 移除传输项 | 待实现 | 缺少移除任务与取消执行的区分。 | [DeviceFileManagerDialog.vue:149](../../src/pages/Device/DeviceFileManagerDialog.vue#L149) |
| <a id="gap-f070"></a>[F070](03-界面功能与验收清单.md#f070) | 上传完成反馈 | 部分实现 | 已有成功提示，需补上传数量和目标位置。 | [DeviceFileManagerDialog.vue:223](../../src/pages/Device/DeviceFileManagerDialog.vue#L223) |
| <a id="gap-f071"></a>[F071](03-界面功能与验收清单.md#f071) | APK 安装反馈 | 待实现 | 上传流程仅推送文件，未见独立 APK 安装状态。 | [DeviceFileManagerDialog.vue:219](../../src/pages/Device/DeviceFileManagerDialog.vue#L219) |
| <a id="gap-x005"></a>[X005](03-界面功能与验收清单.md#x005) | 手机空间不足 | 部分实现 | 上传能显示底层异常，需增加空间不足识别及处理。 | [DeviceFileManagerDialog.vue:225](../../src/pages/Device/DeviceFileManagerDialog.vue#L225) |
| <a id="gap-x013"></a>[X013](03-界面功能与验收清单.md#x013) | 上传后在手机打开 | 待实现 | 成功后仅提示和刷新，缺少在手机打开已上传文件。 | [DeviceFileManagerDialog.vue:223](../../src/pages/Device/DeviceFileManagerDialog.vue#L223) |

[返回各页面统计](#overview)

<a id="group08"></a>

## 自动备份 · 34 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-f072"></a>[F072](03-界面功能与验收清单.md#f072) | 查看备份规则 | 待实现 | 缺少按设备列出的备份规则和执行摘要。 | — |
| <a id="gap-f073"></a>[F073](03-界面功能与验收清单.md#f073) | 无规则状态 | 待实现 | 缺少无备份规则的空状态。 | — |
| <a id="gap-f074"></a>[F074](03-界面功能与验收清单.md#f074) | 添加规则 | 待实现 | 缺少新建来源与目标规则的入口。 | — |
| <a id="gap-f075"></a>[F075](03-界面功能与验收清单.md#f075) | 全部开始 | 待实现 | 缺少批量运行启用规则的入口。 | — |
| <a id="gap-f076"></a>[F076](03-界面功能与验收清单.md#f076) | 全部停止 | 待实现 | 缺少全部停止及已完成结果保留。 | — |
| <a id="gap-f077"></a>[F077](03-界面功能与验收清单.md#f077) | 无启用规则 | 待实现 | 缺少规则全停用时的反馈。 | — |
| <a id="gap-f078"></a>[F078](03-界面功能与验收清单.md#f078) | 编辑规则 | 待实现 | 缺少编辑已有备份规则的界面。 | — |
| <a id="gap-f079"></a>[F079](03-界面功能与验收清单.md#f079) | 打开备份路径 | 待验证 | 原版打开路径的具体目标待核，本仓缺少规则行。 | — |
| <a id="gap-f080"></a>[F080](03-界面功能与验收清单.md#f080) | 内部打开 | 待验证 | 原版内部打开的跳转目的待核，本仓缺少规则行。 | — |
| <a id="gap-f081"></a>[F081](03-界面功能与验收清单.md#f081) | 上次运行时间 | 待实现 | 缺少上次成功时间与从未运行状态。 | — |
| <a id="gap-f082"></a>[F082](03-界面功能与验收清单.md#f082) | 确认来源路径 | 待实现 | 缺少规则绑定设备与来源目录确认。 | — |
| <a id="gap-f083"></a>[F083](03-界面功能与验收清单.md#f083) | 启用或停用规则 | 待实现 | 缺少单规则启停状态及持久化。 | — |
| <a id="gap-f084"></a>[F084](03-界面功能与验收清单.md#f084) | 选择保留策略 | 待实现 | 缺少规则级副本保留下拉。 | — |
| <a id="gap-f085"></a>[F085](03-界面功能与验收清单.md#f085) | 保留一份 | 待实现 | 缺少仅保留最近完整版本的策略。 | — |
| <a id="gap-f086"></a>[F086](03-界面功能与验收清单.md#f086) | 按天保留 | 待实现 | 缺少按日保留备份的分组。 | — |
| <a id="gap-f087"></a>[F087](03-界面功能与验收清单.md#f087) | 按周保留 | 待实现 | 缺少按周保留备份的分组。 | — |
| <a id="gap-f088"></a>[F088](03-界面功能与验收清单.md#f088) | 按月保留 | 待实现 | 缺少按月保留备份的分组。 | — |
| <a id="gap-f089"></a>[F089](03-界面功能与验收清单.md#f089) | 按年保留 | 待实现 | 缺少按年保留备份的分组。 | — |
| <a id="gap-f090"></a>[F090](03-界面功能与验收清单.md#f090) | 选择备份类型 | 待实现 | 缺少备份类型选择与摘要。 | — |
| <a id="gap-f091"></a>[F091](03-界面功能与验收清单.md#f091) | 备份新增文件 | 待实现 | 已有递归下载基础，需新增备份清单与增量判定。 | [DeviceFileManagerDialog.vue:293](../../src/pages/Device/DeviceFileManagerDialog.vue#L293) |
| <a id="gap-f092"></a>[F092](03-界面功能与验收清单.md#f092) | 移动到电脑 | 待实现 | 基础下载缺少校验、提交和安全移除原件的移动流程。 | [render.ts:211](../../electron/mapi/adb/render.ts#L211) |
| <a id="gap-f093"></a>[F093](03-界面功能与验收清单.md#f093) | 保存规则 | 待实现 | 缺少规则保存、版本和持久化。 | — |
| <a id="gap-f094"></a>[F094](03-界面功能与验收清单.md#f094) | 取消规则修改 | 待实现 | 缺少放弃规则草稿的操作。 | — |
| <a id="gap-f095"></a>[F095](03-界面功能与验收清单.md#f095) | 删除规则 | 待实现 | 缺少仅删规则并保留电脑文件的确认。 | — |
| <a id="gap-f096"></a>[F096](03-界面功能与验收清单.md#f096) | 规则遮罩交互 | 待验证 | 原版遮罩对未保存编辑的处理待验证。 | — |
| <a id="gap-f097"></a>[F097](03-界面功能与验收清单.md#f097) | 询问开机启动 | 待实现 | 有系统自启动能力，缺少首次添加备份的询问。 | [main.ts:406](../../electron/mapi/app/main.ts#L406) |
| <a id="gap-f098"></a>[F098](03-界面功能与验收清单.md#f098) | 允许开机启动 | 部分实现 | 已可设置登录启动，待接入首次备份的确认与回读。 | [main.ts:406](../../electron/mapi/app/main.ts#L406) |
| <a id="gap-f099"></a>[F099](03-界面功能与验收清单.md#f099) | 跳过开机启动 | 待实现 | 缺少跳过自启动询问并保留原值的备份流程。 | [main.ts:416](../../electron/mapi/app/main.ts#L416) |
| <a id="gap-f100"></a>[F100](03-界面功能与验收清单.md#f100) | 无线备份确认 | 待实现 | 已区分无线设备类型，需增加本轮备份同意与拒绝。 | [Device.ts:11](../../src/types/Device.ts#L11) |
| <a id="gap-f101"></a>[F101](03-界面功能与验收清单.md#f101) | 自动备份倒计时 | 待实现 | 缺少自动备份十秒倒计时与中止。 | — |
| <a id="gap-f102"></a>[F102](03-界面功能与验收清单.md#f102) | 开始和完成通知 | 待实现 | 缺少备份开始、完成和部分失败汇总。 | — |
| <a id="gap-f103"></a>[F103](03-界面功能与验收清单.md#f103) | 运行中等待 | 待实现 | 缺少运行锁及重复启动等待反馈。 | — |
| <a id="gap-f104"></a>[F104](03-界面功能与验收清单.md#f104) | 取消状态 | 待实现 | 缺少备份取消终态与可重试条目。 | — |
| <a id="gap-x007"></a>[X007](03-界面功能与验收清单.md#x007) | 等待设备连接和授权 | 部分实现 | 已区分连接中、在线、断开，备份待授权与恢复逻辑仍需补齐。 | [Device.ts:3](../../src/types/Device.ts#L3) |

[返回各页面统计](#overview)

<a id="group09"></a>

## 设置 · 28 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-s001"></a>[S001](03-界面功能与验收清单.md#s001) | 滚动设置页 | 部分实现 | 设置页按页签滚动，尚缺统一的连接与文件设置区。 | [Setting.vue:131](../../src/pages/Setting.vue#L131) |
| <a id="gap-s002"></a>[S002](03-界面功能与验收清单.md#s002) | 切换显示语言 | 已有 | 基础设置可从内置语言列表切换显示语言。 | [SettingBasic.vue:69](../../src/components/Setting/SettingBasic.vue#L69) |
| <a id="gap-s003"></a>[S003](03-界面功能与验收清单.md#s003) | 导入语言包 | 待实现 | 语言列表只提供已内置语言，缺少外部语言包导入与校验。 | [SettingBasic.vue:69](../../src/components/Setting/SettingBasic.vue#L69) |
| <a id="gap-s004"></a>[S004](03-界面功能与验收清单.md#s004) | 重启应用 | 部分实现 | 托盘可重启，设置页缺少需重启时显示的操作按钮。 | [tray.ts:50](../../electron/config/tray.ts#L50) |
| <a id="gap-s005"></a>[S005](03-界面功能与验收清单.md#s005) | 开机自动运行 | 部分实现 | 主进程已支持读取和设置登录自启，基础设置未接入开关。 | [main.ts:405](../../electron/mapi/app/main.ts#L405) |
| <a id="gap-s006"></a>[S006](03-界面功能与验收清单.md#s006) | 桌面悬浮图标 | 待实现 | 缺少独立的桌面悬浮图标开关。 | — |
| <a id="gap-s007"></a>[S007](03-界面功能与验收清单.md#s007) | 窗口置顶 | 部分实现 | 投屏窗已支持切换置顶，基础设置缺少主窗口置顶。 | [main.ts:334](../../electron/mapi/serve/main.ts#L334) |
| <a id="gap-s008"></a>[S008](03-界面功能与验收清单.md#s008) | 屏幕边缘缩起 | 待实现 | 缺少靠边缩起和恢复设置。 | — |
| <a id="gap-s009"></a>[S009](03-界面功能与验收清单.md#s009) | 窗口不透明度 | 待实现 | 缺少主窗口透明度滑块与重置。 | — |
| <a id="gap-s010"></a>[S010](03-界面功能与验收清单.md#s010) | 记住窗口位置与尺寸 | 待实现 | 缺少控制窗口尺寸及位置记忆的开关。 | — |
| <a id="gap-s011"></a>[S011](03-界面功能与验收清单.md#s011) | 连接后熄屏 | 已有 | 启动投屏按设备或全局配置传入熄屏参数。 | [device.ts:1128](../../src/store/modules/device.ts#L1128) |
| <a id="gap-s012"></a>[S012](03-界面功能与验收清单.md#s012) | USB 画质 | 部分实现 | 已有全局和单机码率配置，缺少 USB 专属档位。 | [DeviceDefaultSettingDialog.vue:169](../../src/pages/Device/DeviceDefaultSettingDialog.vue#L169) |
| <a id="gap-s013"></a>[S013](03-界面功能与验收清单.md#s013) | Wi-Fi 画质 | 部分实现 | 投屏使用统一码率，需增加按 Wi-Fi 自动切换的档位。 | [device.ts:1122](../../src/store/modules/device.ts#L1122) |
| <a id="gap-s014"></a>[S014](03-界面功能与验收清单.md#s014) | 最大屏幕分辨率 | 部分实现 | 可传自定义投屏参数，尚缺按长边上限选择的可视化档位。 | [device.ts:1147](../../src/store/modules/device.ts#L1147) |
| <a id="gap-s015"></a>[S015](03-界面功能与验收清单.md#s015) | 优先编码器 | 部分实现 | 可传自定义参数，缺少读取设备编码器及选择首选项的下拉框。 | [DeviceDefaultSettingDialog.vue:197](../../src/pages/Device/DeviceDefaultSettingDialog.vue#L197) |
| <a id="gap-s016"></a>[S016](03-界面功能与验收清单.md#s016) | 最大帧率 | 已有 | 预设含 30、60、90、120、144、240，允许手输 24 等自定义上限。 | [DeviceDefaultSettingDialog.vue:184](../../src/pages/Device/DeviceDefaultSettingDialog.vue#L184) |
| <a id="gap-s017"></a>[S017](03-界面功能与验收清单.md#s017) | 无限制档位 | 部分实现 | 默认使用 60 fps 并允许参数覆盖，缺少明确的分辨率和帧率无限制选项。 | [device.ts:1097](../../src/store/modules/device.ts#L1097) |
| <a id="gap-s018"></a>[S018](03-界面功能与验收清单.md#s018) | 硬件解码 | 待实现 | 缺投屏解码方式开关，Electron 界面硬件加速与此功能无关。 | — |
| <a id="gap-s019"></a>[S019](03-界面功能与验收清单.md#s019) | USB 连接保持唤醒 | 部分实现 | 投屏统一启用保持唤醒，缺少按 USB 独立控制的开关。 | [device.ts:1111](../../src/store/modules/device.ts#L1111) |
| <a id="gap-s020"></a>[S020](03-界面功能与验收清单.md#s020) | 发现已配置手机 | 部分实现 | 已有无线配对发现，缺少自动发现已配置设备的独立开关。 | [main.ts 基线第 189 行](../../electron/mapi/adb/main.ts) |
| <a id="gap-s021"></a>[S021](03-界面功能与验收清单.md#s021) | 安装 APK 开关 | 部分实现 | 已能主动安装 APK，缺少传入 APK 时切换普通上传与自动安装的设置。 | [DeviceAppInstallDialog.vue:20](../../src/pages/Device/DeviceAppInstallDialog.vue#L20) |
| <a id="gap-s022"></a>[S022](03-界面功能与验收清单.md#s022) | 保存截图到磁盘 | 部分实现 | 截图先送至图片编辑窗口，缺少自动落盘开关。 | [DeviceActionScreenshot.vue:19](../../src/pages/Device/DeviceActionScreenshot.vue#L19) |
| <a id="gap-s023"></a>[S023](03-界面功能与验收清单.md#s023) | 查看保存目录 | 待实现 | 下载时临时选择目录，缺少手机文件默认保存位置的只读展示。 | [DeviceFileManagerDialog.vue:246](../../src/pages/Device/DeviceFileManagerDialog.vue#L246) |
| <a id="gap-s024"></a>[S024](03-界面功能与验收清单.md#s024) | 更改保存目录 | 部分实现 | 已能为本次下载选目录，缺少跨任务记住默认目录。 | [DeviceFileManagerDialog.vue:246](../../src/pages/Device/DeviceFileManagerDialog.vue#L246) |
| <a id="gap-s025"></a>[S025](03-界面功能与验收清单.md#s025) | 恢复保存目录 | 待实现 | 缺少恢复手机文件默认保存位置的操作。 | — |
| <a id="gap-s026"></a>[S026](03-界面功能与验收清单.md#s026) | 打开保存目录 | 待实现 | 设置仅能打开自定义应用数据根目录，缺少单独打开手机下载目录的入口。 | [SettingBasic.vue:59](../../src/components/Setting/SettingBasic.vue#L59) |
| <a id="gap-s027"></a>[S027](03-界面功能与验收清单.md#s027) | 创建目录翻译文件 | 待实现 | 缺少创建目录名称翻译文件的选项。 | — |
| <a id="gap-s028"></a>[S028](03-界面功能与验收清单.md#s028) | 关闭设置 | 部分实现 | 设置采用页面切换，缺少设置面板独立关闭动作。 | [Setting.vue:115](../../src/pages/Setting.vue#L115) |

[返回各页面统计](#overview)

<a id="group10"></a>

## 帮助与快捷键 · 71 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-s029"></a>[S029](03-界面功能与验收清单.md#s029) | 有线连接帮助 | 已有 | 无设备页可展开 USB 调试、插线及文档入口。 | [DeviceEmpty.vue:21](../../src/pages/Device/DeviceEmpty.vue#L21) |
| <a id="gap-s030"></a>[S030](03-界面功能与验收清单.md#s030) | 无线连接帮助 | 已有 | 无线配对窗提供分步说明和注意事项。 | [DeviceWirelessPairingDialog.vue:309](../../src/pages/Device/DeviceWirelessPairingDialog.vue#L309) |
| <a id="gap-s031"></a>[S031](03-界面功能与验收清单.md#s031) | 连接问题 | 部分实现 | 投屏诊断可检查 ADB 与设备状态，需补连接问题分类和常见问答。 | [DeviceMirrorDiagnoseDialog.vue:248](../../src/pages/Device/DeviceMirrorDiagnoseDialog.vue#L248) |
| <a id="gap-s032"></a>[S032](03-界面功能与验收清单.md#s032) | 音频问题 | 待实现 | 缺少音频问题分类与处理说明。 | — |
| <a id="gap-s033"></a>[S033](03-界面功能与验收清单.md#s033) | 控制问题 | 待实现 | 缺少控制权限、键盘与输入异常帮助页。 | — |
| <a id="gap-s034"></a>[S034](03-界面功能与验收清单.md#s034) | 查看快捷键 | 部分实现 | 已有自定义快捷键设置页，缺镜像和文件快捷键对照说明。 | [Setting.vue:152](../../src/pages/Setting.vue#L152) |
| <a id="gap-s035"></a>[S035](03-界面功能与验收清单.md#s035) | 提交新问题 | 已有 | 配置反馈地址时可从关于页面进入工单反馈。 | [FeedbackTicketButton.vue:5](../../src/components/common/FeedbackTicketButton.vue#L5) |
| <a id="gap-s036"></a>[S036](03-界面功能与验收清单.md#s036) | 点击版本信息 | 待验证 | 关于页显示版本与构建号，AnLink 点击版本的结果待核实。 | [SettingAbout.vue:30](../../src/components/Setting/SettingAbout.vue#L30) |
| <a id="gap-s037"></a>[S037](03-界面功能与验收清单.md#s037) | 访问官网 | 已有 | 关于页有官网链接。 | [SettingAbout.vue:39](../../src/components/Setting/SettingAbout.vue#L39) |
| <a id="gap-s038"></a>[S038](03-界面功能与验收清单.md#s038) | 检查更新 | 已有 | 可主动检查更新并查看检查结果。 | [UpdaterButton.vue:24](../../src/components/common/UpdaterButton.vue#L24) |
| <a id="gap-s039"></a>[S039](03-界面功能与验收清单.md#s039) | 打开调试控制台 | 已有 | 设备工具菜单可打开命令行控制台。 | [Device.vue:368](../../src/pages/Device.vue#L368) |
| <a id="gap-s040"></a>[S040](03-界面功能与验收清单.md#s040) | 点击帮助标题 | 待验证 | AnLink 帮助标题点击行为待核实。 | — |
| <a id="gap-s041"></a>[S041](03-界面功能与验收清单.md#s041) | 关闭帮助 | 待实现 | 现有空状态提示展开后缺关闭帮助层的独立动作。 | [DeviceEmpty.vue:28](../../src/pages/Device/DeviceEmpty.vue#L28) |
| <a id="gap-s042"></a>[S042](03-界面功能与验收清单.md#s042) | 选择手机品牌 | 待实现 | 目前只有通用步骤，缺少手机品牌选择。 | [DeviceEmpty.vue:30](../../src/pages/Device/DeviceEmpty.vue#L30) |
| <a id="gap-s043"></a>[S043](03-界面功能与验收清单.md#s043) | 确认品牌 | 待实现 | 缺少选定品牌后载入对应向导的流程。 | — |
| <a id="gap-s044"></a>[S044](03-界面功能与验收清单.md#s044) | 退出品牌选择 | 待实现 | 缺少品牌选择页返回。 | — |
| <a id="gap-s045"></a>[S045](03-界面功能与验收清单.md#s045) | 下一步指引 | 待实现 | 现有说明同时展示，缺少图文向导的下一步。 | [DeviceEmpty.vue:30](../../src/pages/Device/DeviceEmpty.vue#L30) |
| <a id="gap-s046"></a>[S046](03-界面功能与验收清单.md#s046) | 上一步指引 | 待实现 | 缺少向导上一步及步骤状态保留。 | — |
| <a id="gap-s047"></a>[S047](03-界面功能与验收清单.md#s047) | 放大示意图 | 待实现 | 缺少配置向导示意图放大功能。 | — |
| <a id="gap-s048"></a>[S048](03-界面功能与验收清单.md#s048) | 开启开发者选项 | 部分实现 | 已有无线配对说明，缺未开启开发者选项的专用引导分支。 | [DeviceWirelessPairingDialog.vue:312](../../src/pages/Device/DeviceWirelessPairingDialog.vue#L312) |
| <a id="gap-s049"></a>[S049](03-界面功能与验收清单.md#s049) | 已开启开发者选项 | 部分实现 | 已提供配对码表单，缺少按开发者选项启用状态分流的帮助入口。 | [DevicePairingCodeDialog.vue:127](../../src/pages/Device/DevicePairingCodeDialog.vue#L127) |
| <a id="gap-s050"></a>[S050](03-界面功能与验收清单.md#s050) | 启用 Wi-Fi 连接 | 部分实现 | 设备菜单已有有线转无线功能，帮助页缺少按 Android 版本区分的入口。 | [DeviceActionWifiOn.vue:22](../../src/pages/Device/DeviceActionWifiOn.vue#L22) |
| <a id="gap-s051"></a>[S051](03-界面功能与验收清单.md#s051) | 退出无线说明 | 部分实现 | 无线配对说明可以随弹窗关闭，尚无回到无线帮助上一级的流程。 | [DeviceWirelessPairingDialog.vue:214](../../src/pages/Device/DeviceWirelessPairingDialog.vue#L214) |
| <a id="gap-s052"></a>[S052](03-界面功能与验收清单.md#s052) | 展开具体问题 | 待实现 | 诊断列表展示检查结果，缺少可展开的常见问题条目。 | [DeviceMirrorDiagnoseDialog.vue:240](../../src/pages/Device/DeviceMirrorDiagnoseDialog.vue#L240) |
| <a id="gap-s053"></a>[S053](03-界面功能与验收清单.md#s053) | 执行条目操作 | 部分实现 | 诊断可整组重试，缺少针对各个问题的定向操作按钮。 | [DeviceMirrorDiagnoseDialog.vue:308](../../src/pages/Device/DeviceMirrorDiagnoseDialog.vue#L308) |
| <a id="gap-s054"></a>[S054](03-界面功能与验收清单.md#s054) | 返回帮助菜单 | 待实现 | 缺问题页返回帮助菜单。 | — |
| <a id="gap-s055"></a>[S055](03-界面功能与验收清单.md#s055) | 输入命令 | 已有 | 设备终端接收键盘输入和回车。 | [DeviceAdbShellDialog.vue:31](../../src/pages/Device/DeviceAdbShellDialog.vue#L31) |
| <a id="gap-s056"></a>[S056](03-界面功能与验收清单.md#s056) | 发送命令 | 已有 | 回车可把输入送到当前终端执行。 | [DeviceAdbShellDialog.vue:34](../../src/pages/Device/DeviceAdbShellDialog.vue#L34) |
| <a id="gap-s057"></a>[S057](03-界面功能与验收清单.md#s057) | 发送至当前设备 | 已有 | 单机终端通过设备编号定向连接。 | [DeviceAdbShellDialog.vue:49](../../src/pages/Device/DeviceAdbShellDialog.vue#L49) |
| <a id="gap-s058"></a>[S058](03-界面功能与验收清单.md#s058) | 查看控制台输出 | 已有 | 终端持续显示标准输出和错误输出，可回看。 | [DeviceAdbShellDialog.vue:52](../../src/pages/Device/DeviceAdbShellDialog.vue#L52) |
| <a id="gap-s059"></a>[S059](03-界面功能与验收清单.md#s059) | 终止任务 | 部分实现 | 关闭终端会停止会话，缺少独立终止当前任务按钮。 | [DeviceAdbShellDialog.vue:70](../../src/pages/Device/DeviceAdbShellDialog.vue#L70) |
| <a id="gap-s060"></a>[S060](03-界面功能与验收清单.md#s060) | 清除输出 | 已有 | 通用控制台注册 clear 清屏命令。 | [DeviceShellDialog.vue:22](../../src/pages/Device/DeviceShellDialog.vue#L22) |
| <a id="gap-s061"></a>[S061](03-界面功能与验收清单.md#s061) | 退出控制台 | 已有 | 命令行工具可通过 exit 退出并关闭弹窗。 | [DeviceShellDialog.vue:24](../../src/pages/Device/DeviceShellDialog.vue#L24) |
| <a id="gap-s062"></a>[S062](03-界面功能与验收清单.md#s062) | 退出快捷键帮助 | 待实现 | 缺镜像及文件快捷键帮助页面和返回入口。 | — |
| <a id="gap-s067"></a>[S067](03-界面功能与验收清单.md#s067) | 亮屏 | 部分实现 | 已能切换屏幕电源，缺明确的 Ctrl+O 单向亮屏绑定及说明。 | [main.ts:348](../../electron/mapi/serve/main.ts#L348) |
| <a id="gap-s068"></a>[S068](03-界面功能与验收清单.md#s068) | 熄屏 | 部分实现 | 已能切换屏幕电源，缺明确的 Ctrl+I 单向熄屏绑定及说明。 | [main.ts:348](../../electron/mapi/serve/main.ts#L348) |
| <a id="gap-s069"></a>[S069](03-界面功能与验收清单.md#s069) | 增大音量 | 部分实现 | 可绑定音量加，未见 Ctrl+句点预置和帮助条目。 | [ShortcutEditDialog.vue:69](../../src/components/Setting/components/ShortcutEditDialog.vue#L69) |
| <a id="gap-s070"></a>[S070](03-界面功能与验收清单.md#s070) | 减小音量 | 部分实现 | 可绑定音量减，未见 Ctrl+逗号预置和帮助条目。 | [ShortcutEditDialog.vue:70](../../src/components/Setting/components/ShortcutEditDialog.vue#L70) |
| <a id="gap-s071"></a>[S071](03-界面功能与验收清单.md#s071) | 静音 | 待实现 | 面板动作未列出静音，缺 Ctrl+M 预置及帮助。 | [ShortcutEditDialog.vue:65](../../src/components/Setting/components/ShortcutEditDialog.vue#L65) |
| <a id="gap-s072"></a>[S072](03-界面功能与验收清单.md#s072) | 复制截图 | 部分实现 | 可配置截图动作，缺 Ctrl+[ 复制到电脑剪贴板的明确链路及帮助。 | [ShortcutEditDialog.vue:71](../../src/components/Setting/components/ShortcutEditDialog.vue#L71) |
| <a id="gap-s073"></a>[S073](03-界面功能与验收清单.md#s073) | 录屏 | 部分实现 | 已有录屏按钮，缺 Ctrl+] 录屏绑定及帮助。 | [DeviceActionRecord.vue:25](../../src/pages/Device/DeviceActionRecord.vue#L25) |
| <a id="gap-s074"></a>[S074](03-界面功能与验收清单.md#s074) | 展开通知栏 | 待实现 | 缺通知栏面板动作、Ctrl+N 预置与说明。 | [ShortcutEditDialog.vue:65](../../src/components/Setting/components/ShortcutEditDialog.vue#L65) |
| <a id="gap-s075"></a>[S075](03-界面功能与验收清单.md#s075) | 裁剪黑边 | 待验证 | 镜像交给外部 scrcpy，双击黑边裁剪需运行时核实，应用内缺操作说明。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-s076"></a>[S076](03-界面功能与验收清单.md#s076) | 返回或点亮 | 部分实现 | 已有返回与屏幕电源动作，右键联动需实测，缺手势帮助。 | [ShortcutEditDialog.vue:67](../../src/components/Setting/components/ShortcutEditDialog.vue#L67) |
| <a id="gap-s077"></a>[S077](03-界面功能与验收清单.md#s077) | 回到主屏 | 部分实现 | 已有主页动作，中键触发需实测，缺手势帮助。 | [ShortcutEditDialog.vue:66](../../src/components/Setting/components/ShortcutEditDialog.vue#L66) |
| <a id="gap-s078"></a>[S078](03-界面功能与验收清单.md#s078) | 应用切换 | 部分实现 | 已有最近任务动作，长按右键需实测，缺手势帮助。 | [ShortcutEditDialog.vue:68](../../src/components/Setting/components/ShortcutEditDialog.vue#L68) |
| <a id="gap-s079"></a>[S079](03-界面功能与验收清单.md#s079) | 剪切文本 | 待验证 | 手机文字剪切由外部投屏程序处理，Ctrl+X 需核实，缺帮助说明。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-s080"></a>[S080](03-界面功能与验收清单.md#s080) | 复制文本 | 待验证 | 手机文字复制由外部投屏程序处理，Ctrl+C 需核实，缺帮助说明。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-s081"></a>[S081](03-界面功能与验收清单.md#s081) | 粘贴内容 | 待验证 | Ctrl+V 对文本、文件、图片的支持需分别实测，缺投屏粘贴帮助。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-s082"></a>[S082](03-界面功能与验收清单.md#s082) | 拖入内容 | 部分实现 | 已能选文件上传，拖入投屏窗的处理需实测，缺拖放帮助。 | [DeviceFileManagerDialog.vue:236](../../src/pages/Device/DeviceFileManagerDialog.vue#L236) |
| <a id="gap-s083"></a>[S083](03-界面功能与验收清单.md#s083) | 缩放手势 | 待验证 | Ctrl 加左键拖动缩放需核查打包版投屏程序，缺手势说明。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-s084"></a>[S084](03-界面功能与验收清单.md#s084) | 全选文件 | 待实现 | 文件列表支持逐项勾选，缺 Ctrl+A 全选及其说明。 | [DeviceFileManagerDialog.vue:554](../../src/pages/Device/DeviceFileManagerDialog.vue#L554) |
| <a id="gap-s085"></a>[S085](03-界面功能与验收清单.md#s085) | 取消全选 | 待实现 | 缺 Esc 清除已选文件的键盘处理及帮助。 | [DeviceFileManagerDialog.vue:554](../../src/pages/Device/DeviceFileManagerDialog.vue#L554) |
| <a id="gap-s086"></a>[S086](03-界面功能与验收清单.md#s086) | 选择范围 | 待实现 | 列表点击用于打开文件，缺 Shift 范围选择和说明。 | [DeviceFileManagerDialog.vue:545](../../src/pages/Device/DeviceFileManagerDialog.vue#L545) |
| <a id="gap-s087"></a>[S087](03-界面功能与验收清单.md#s087) | 多选文件 | 部分实现 | 支持复选框多选，缺 Ctrl 单击、图标多选与说明。 | [DeviceFileManagerDialog.vue:554](../../src/pages/Device/DeviceFileManagerDialog.vue#L554) |
| <a id="gap-s088"></a>[S088](03-界面功能与验收清单.md#s088) | 有线连接无响应 | 部分实现 | 有 USB 调试、接线提示，缺数据线及驱动专项排障说明。 | [DeviceEmpty.vue:30](../../src/pages/Device/DeviceEmpty.vue#L30) |
| <a id="gap-s089"></a>[S089](03-界面功能与验收清单.md#s089) | 安装通用驱动 | 待实现 | 缺通用驱动安装指引与安装结果检查。 | — |
| <a id="gap-s090"></a>[S090](03-界面功能与验收清单.md#s090) | 反复连接无画面 | 待实现 | 缺反复连接无画面时的分辨率与编码器排查指引。 | — |
| <a id="gap-s091"></a>[S091](03-界面功能与验收清单.md#s091) | 多手机切换 | 待实现 | 可直接操作多台设备，帮助页缺少如何切换或选定设备的说明。 | [Device.vue:440](../../src/pages/Device.vue#L440) |
| <a id="gap-s092"></a>[S092](03-界面功能与验收清单.md#s092) | 同网无线连接失败 | 部分实现 | 配对窗提供网络注意事项，缺 AP 隔离专项排障。 | [DeviceWirelessPairingDialog.vue:329](../../src/pages/Device/DeviceWirelessPairingDialog.vue#L329) |
| <a id="gap-s093"></a>[S093](03-界面功能与验收清单.md#s093) | 连接卡顿 | 待实现 | 已有码率与帧率参数提示，缺按卡顿症状组织的排障步骤。 | [DeviceDefaultSettingDialog.vue:159](../../src/pages/Device/DeviceDefaultSettingDialog.vue#L159) |
| <a id="gap-s094"></a>[S094](03-界面功能与验收清单.md#s094) | 已连接但黑屏 | 待实现 | 缺黑屏时排查硬解、屏幕状态与码率的指引。 | — |
| <a id="gap-s095"></a>[S095](03-界面功能与验收清单.md#s095) | 后台服务启动失败 | 部分实现 | 已有 ADB 运行及端口占用诊断，缺防火墙及权限场景的集中指引。 | [DeviceMirrorDiagnoseDialog.vue:253](../../src/pages/Device/DeviceMirrorDiagnoseDialog.vue#L253) |
| <a id="gap-s096"></a>[S096](03-界面功能与验收清单.md#s096) | 无法点击或输入 | 待实现 | 缺触控和输入不可用时的品牌权限排障说明。 | — |
| <a id="gap-s097"></a>[S097](03-界面功能与验收清单.md#s097) | 部分快捷键失效 | 待实现 | 缺快捷键只部分生效时的输入法排查指引。 | — |
| <a id="gap-s098"></a>[S098](03-界面功能与验收清单.md#s098) | 持续按键卡顿 | 待实现 | 缺持续按键造成卡顿时的排查说明。 | — |
| <a id="gap-s099"></a>[S099](03-界面功能与验收清单.md#s099) | 蓝牙重复要求配对 | 待实现 | 缺蓝牙反复配对问题说明，现有音频走投屏转发。 | — |
| <a id="gap-s100"></a>[S100](03-界面功能与验收清单.md#s100) | 虚拟机音频失败 | 待实现 | 缺虚拟机音频兼容性说明，需结合本项目音频后端核实适用范围。 | — |
| <a id="gap-s101"></a>[S101](03-界面功能与验收清单.md#s101) | 通话没有声音 | 待实现 | 缺通话声音支持范围说明，需实测本项目投屏音频能力。 | — |
| <a id="gap-s102"></a>[S102](03-界面功能与验收清单.md#s102) | 蓝牙音频卡顿 | 待实现 | 缺蓝牙干扰及音频卡顿的专项排障说明。 | — |
| <a id="gap-s103"></a>[S103](03-界面功能与验收清单.md#s103) | 已连接无声音 | 待实现 | 已有投屏声音开关，缺连接后无声的检查流程。 | [DeviceDefaultSettingDialog.vue:127](../../src/pages/Device/DeviceDefaultSettingDialog.vue#L127) |

[返回各页面统计](#overview)

<a id="group11"></a>

## 版本更新 · 4 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-s063"></a>[S063](03-界面功能与验收清单.md#s063) | 查看版本过期说明 | 待实现 | 已有普通更新说明，缺单独的过期版本提示流程。 | [UpdateDialog.vue:85](../../src/components/common/UpdateDialog.vue#L85) |
| <a id="gap-s064"></a>[S064](03-界面功能与验收清单.md#s064) | 确认过期提示 | 待实现 | 普通下载入口可用，缺版本过期后的专用确认动作。 | [UpdateDialog.vue:194](../../src/components/common/UpdateDialog.vue#L194) |
| <a id="gap-s065"></a>[S065](03-界面功能与验收清单.md#s065) | 查看可选更新 | 已有 | 更新面板显示新版本特性和可滚动的发布说明。 | [UpdateDialog.vue:95](../../src/components/common/UpdateDialog.vue#L95) |
| <a id="gap-s066"></a>[S066](03-界面功能与验收清单.md#s066) | 跳过该版本 | 待实现 | 可切换启动检查，缺按版本跳过并持久化的操作。 | [UpdaterButton.vue:51](../../src/components/common/UpdaterButton.vue#L51) |

[返回各页面统计](#overview)

<a id="group12"></a>

## 分离窗口 · 6 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-m071"></a>[M071](03-界面功能与验收清单.md#m071) | 调整独立窗口大小 | 待验证 | 现由独立进程承载镜像，实测最小宽高和缩放后的触点位置。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-m091"></a>[M091](03-界面功能与验收清单.md#m091) | 键盘焦点 | 待验证 | 已按设备下发快捷键，实测两个独立镜像切换后的输入归属。 | [main.ts:220](../../electron/mapi/serve/main.ts#L220) |
| <a id="gap-m092"></a>[M092](03-界面功能与验收清单.md#m092) | 窗口失焦 | 待验证 | 按住方向键切换到其他窗口，验证旧镜像是否继续输入。 | [main.ts:248](../../electron/mapi/serve/main.ts#L248) |
| <a id="gap-m093"></a>[M093](03-界面功能与验收清单.md#m093) | 关闭窗口 | 部分实现 | 进程结束清理控制器并恢复设备预览，缺合并回原窗口的路径。 | [device.ts:975](../../src/store/modules/device.ts#L975) |
| <a id="gap-x001"></a>[X001](03-界面功能与验收清单.md#x001) | 无连接占位 | 待验证 | 断线时会进入进程清理，需确认独立窗是结束还是保留占位。 | [device.ts:995](../../src/store/modules/device.ts#L995) |
| <a id="gap-x014"></a>[X014](03-界面功能与验收清单.md#x014) | 分离后自动裁边 | 待验证 | 原生窗口裁边行为需要实测横竖屏切换及缩放后的点击。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |

[返回各页面统计](#overview)

<a id="group13"></a>

## 左右停靠 · 7 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-m072"></a>[M072](03-界面功能与验收清单.md#m072) | 左侧调整条 | 待实现 | 现有置顶参数可辅助显示，缺左侧调整条与工作区联动。 | [device.ts:1112](../../src/store/modules/device.ts#L1112) |
| <a id="gap-m073"></a>[M073](03-界面功能与验收清单.md#m073) | 右侧调整条 | 待实现 | 右缘停靠宽度拖动及跨屏工作区重算待补。 | [device.ts:1112](../../src/store/modules/device.ts#L1112) |
| <a id="gap-m079"></a>[M079](03-界面功能与验收清单.md#m079) | 关闭当前模式 | 待实现 | 待补退出停靠并交还原窗口的操作。 | [device.ts:1112](../../src/store/modules/device.ts#L1112) |
| <a id="gap-m080"></a>[M080](03-界面功能与验收清单.md#m080) | 键盘焦点 | 待实现 | 停靠窗口需要根据前台目标把按键路由到对应会话。 | [main.ts:248](../../electron/mapi/serve/main.ts#L248) |
| <a id="gap-m081"></a>[M081](03-界面功能与验收清单.md#m081) | 窗口失焦 | 待实现 | 待补停靠窗口失焦时的按键释放与输入暂停。 | [main.ts:248](../../electron/mapi/serve/main.ts#L248) |
| <a id="gap-m082"></a>[M082](03-界面功能与验收清单.md#m082) | 关闭窗口 | 待实现 | 停靠窗口关闭时应恢复工作区和原显示位置，明确镜像会话去留。 | [device.ts:975](../../src/store/modules/device.ts#L975) |
| <a id="gap-x002"></a>[X002](03-界面功能与验收清单.md#x002) | 无连接占位 | 待实现 | 待补停靠宿主及离线状态下的空画面与重连入口。 | — |

[返回各页面统计](#overview)

<a id="group14"></a>

## 全屏窗口 · 6 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-m075"></a>[M075](03-界面功能与验收清单.md#m075) | 无边框显示 | 部分实现 | 镜像支持无边框，摄像头另有全屏参数，普通镜像全屏切换与多屏恢复需核查。 | [device.ts:1115](../../src/store/modules/device.ts#L1115) |
| <a id="gap-m083"></a>[M083](03-界面功能与验收清单.md#m083) | 关闭当前模式 | 待验证 | 核实镜像进程能否退出全屏且继续投屏。 | [render.ts:159](../../electron/mapi/scrcpy/render.ts#L159) |
| <a id="gap-m084"></a>[M084](03-界面功能与验收清单.md#m084) | 键盘焦点 | 待验证 | 全屏下与主窗口切换时，检查按键接收方与设备是否一致。 | [main.ts:248](../../electron/mapi/serve/main.ts#L248) |
| <a id="gap-m085"></a>[M085](03-界面功能与验收清单.md#m085) | 窗口失焦 | 待验证 | 全屏切走或最小化时实测连按和拖动是否结束。 | [main.ts:248](../../electron/mapi/serve/main.ts#L248) |
| <a id="gap-m086"></a>[M086](03-界面功能与验收清单.md#m086) | 关闭窗口 | 待验证 | 当前有镜像进程结束处理，需实测全屏关闭是否结束整个会话。 | [device.ts:975](../../src/store/modules/device.ts#L975) |
| <a id="gap-x003"></a>[X003](03-界面功能与验收清单.md#x003) | 无连接占位 | 待验证 | 全屏断线后检查前一帧是否清除及重连去向。 | [device.ts:995](../../src/store/modules/device.ts#L995) |

[返回各页面统计](#overview)

<a id="group15"></a>

## 桌面嵌入 · 6 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-m074"></a>[M074](03-界面功能与验收清单.md#m074) | 嵌入区宽度 | 待实现 | 无边框参数已有，嵌入宿主的宽度调整条和坐标重算待补。 | [device.ts:1115](../../src/store/modules/device.ts#L1115) |
| <a id="gap-m087"></a>[M087](03-界面功能与验收清单.md#m087) | 关闭当前模式 | 待实现 | 桌面嵌入退出入口、普通窗位置与焦点恢复待补。 | [device.ts:1115](../../src/store/modules/device.ts#L1115) |
| <a id="gap-m088"></a>[M088](03-界面功能与验收清单.md#m088) | 键盘焦点 | 待实现 | 待补桌面嵌入获焦与桌面快捷键的输入边界。 | [main.ts:248](../../electron/mapi/serve/main.ts#L248) |
| <a id="gap-m089"></a>[M089](03-界面功能与验收清单.md#m089) | 窗口失焦 | 待实现 | 待补嵌入区域失焦时的连按停止和触点清理。 | [main.ts:248](../../electron/mapi/serve/main.ts#L248) |
| <a id="gap-m090"></a>[M090](03-界面功能与验收清单.md#m090) | 关闭窗口 | 待实现 | 待补嵌入容器关闭时的窗口恢复和会话清理。 | [device.ts:975](../../src/store/modules/device.ts#L975) |
| <a id="gap-x004"></a>[X004](03-界面功能与验收清单.md#x004) | 无连接占位 | 待实现 | 待补桌面嵌入的离线占位和重连恢复。 | — |

[返回各页面统计](#overview)

<a id="group16"></a>

## 悬浮图标 · 2 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-m069"></a>[M069](03-界面功能与验收清单.md#m069) | 双击图标 | 待验证 | 托盘支持打开主窗，悬浮图标双击目标仍需实测。 | [tray.ts:32](../../electron/config/tray.ts#L32) |
| <a id="gap-m070"></a>[M070](03-界面功能与验收清单.md#m070) | 移动图标 | 待验证 | 悬浮图标按下后的移动、贴边和位置保存规则待测。 | — |

[返回各页面统计](#overview)

<a id="group17"></a>

## 照片占位 · 1 条

| 编号 | 操作或状态 | 结论 | 已有能力与差距 | 核对位置 |
|---|---|---|---|---|
| <a id="gap-f105"></a>[F105](03-界面功能与验收清单.md#f105) | 照片页面占位 | 待实现 | 缺少照片页面，原版仅有隐藏入口与标题占位。 | — |

[返回各页面统计](#overview)
