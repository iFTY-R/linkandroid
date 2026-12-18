# AnLink 3.10｜客户端静态调查结项与独立实现规格

2026-12-17 · Windows 商店版 3.10.0.0 x86 · 不运行目标、不连接设备

**决策摘要**：如果自研第一版必须能在 Windows 上操作用户自己的 Android 手机，先验证授权连接、首帧、旋转与窗口切换。不要从重画安装器或开发文件管理器开始。控制和投屏应分别协商能力；录制与蓝牙不是镜像启动的前置条件。

这份报告补充 `00-AnLink首轮静态调查与自研路线.md`。首轮只有独立安装器；本轮直接读取已安装商店包。项目原有 `../AnLink-3.10-研究报告.html` 用于定位样本并比较结论，未改写。下文的 **实证** 为本轮看到的文件、对象或方法；**推断** 为多项证据支持但缺少运行观测；**建议** 是自研选择。未恢复原始源码。

## 一、功能解释

### 1.1 从用户任务理解布局

```text
主窗口设计客户区 1024 × 720                         [U1]
┌─────────┬───────────────────────────────┬─────────┐
│ 镜像     │                               │ 设备动作 │
│ 文件     │  镜像页：RemoteCanvas          │ 截图     │
│ 备份     │  或：文件列表 / 备份规则         │ 录制等   │
│          │  键位编辑使用独立配置组件         │         │
│          ├───────────────────────────────┴─────────┤
│ 设置等   │ 镜像状态与会话操作：窗口、连接、音频等      │
└─────────┴─────────────────────────────────────────┘
```

这是控件关系示意。右栏和下栏属于镜像页，不能假设在文件与备份页仍显示。`RemoteCanvas` 是 944 × 680 的设计模板，按客户区填充，不能与主窗、左栏宽度简单相加。照片和网页按钮都带显式隐藏标志；读取控件名后不能将二者算作默认可用模块。[U1–U2]

| 用户任务 | 已核实的产品设计 | 自研应保留的行为 |
|---|---|---|
| 接入手机 | USB 与 Wi-Fi 质量独立设置；无线配对有端口、配对码和错误提示。[U4、L1] | 连接与配对分状态；显示设备、当前方式、失败原因、重新选择入口。不要把历史文章中的“必须先插线”当作全局要求。 |
| 镜像与多窗口 | `RemoteCanvas` 为 TImage，画布、右侧动作区、底部状态区分开；另有分离、停靠、全屏、桌面嵌入窗体。[U2–U3] | 让会话独立于窗口，切窗只更换显示目标，不重建连接。 |
| 画质与兼容 | 最高帧率、编码器与硬件解码设置；手机侧编码分辨率可以在特定失败条件下降低。[U4、L2、D2] | 设置中分开显示用户目标值与实际协商值；将硬件解码失败与手机编码失败区分。 |
| 键位编辑 | 有方案选择、添加、保存、删除、类型、移动纵横比和点按抖动设置。[U5、L3] | 独立编辑模式，保存归一化位置；窗口失焦退出交互态；无控制授权时只能查看。 |
| 音频 | 配对提示、媒体音频限制、Windows 音频连接类与蓝牙类相互印证。[A1、L4] | 独立音频状态；无声或断连不影响看屏。不把通话录音作为功能。 |
| 截图与录屏 | 两个动作入口；存在封装输出、编码接口和损坏提示。[U2、M1、L5] | 截图取已显示帧；录制以临时文件写入，完成封装后再发布，磁盘不足时保留可恢复内容。 |
| 文件与备份 | 传输入口、备份配置名、规则类型和频率、全部开始和停止、Wi-Fi 询问和取消提示。[F1、U6、L6] | 文件传输与规则调度分离；明确源、目的、覆盖和保留策略，默认不删源文件。 |

### 1.2 底层架构：哪些部分已经可以串起来

```text
Windows 商店版                                        Android 侧
AnLink.exe / FMX 窗体   ── 设备接入候选 ald.exe ──→   an-link / classes.dex
       │                      [B1]                       │
       │                                    画面裁剪、旋转、尺寸对齐 [D1]
       │                                      Surface → MediaCodec AVC [D2]
       │                                                  │
       ├─ FFmpeg 解码与缩放接口 [M1] ←──── 视频通道 ───────┤
       ├─ 显示与交互层 [U2]         ←──── 控制通道 ───────┘ [D3]
       ├─ 录制分支：存在写封装和编码能力，实际分支未证实
       └─ 音频分支：Windows 蓝牙媒体接收线索 [A1]，并非已证实与视频共用传输
```

图上的跨进程箭头是基于组件和数据方向的推断，不是运行调用栈。主程序有 `ald.exe`、`an-link` 与手机端入口类字符串；`ald.exe` 有 Android Debug Bridge 标识，导入设备枚举接口。这比安装器中的文件名证据更强，但不能证明它等同于某个原版 adb 构建。[B1]

**画面从哪里来。** 手机端有显示投影配置、编码器输入 Surface、`video/avc` 编码和视频帧元信息写入路径。桌面有压缩包送入、取出解码帧、硬件帧传输及缩放接口。最合理的解释是手机编码、电脑解码显示；尚未追到 FFmpeg 输出帧到 `RemoteCanvas` 的最后一次绘制。[D2、M1、U2]

**为什么分辨率与手机不一样。** 计算先求裁剪矩形与屏幕交集，再将宽高向下对齐到 8。若长边超限，取指定长边，按比例计算短边并舍入到邻近的 8 倍数。例如 1080 × 2400、长边上限 1920，输出 864 × 1920；将 1920 直接称作宽度就会误导竖屏用户。这个例子不代表某个菜单文案固定映射到 1920。[D1]

**首帧前的兼容措施。** 捕获特定编码器参数或状态异常、允许降档且未发出有效视频帧时，从 2560、1920、1600、1280、1024、800 中找严格低于当前长边的第一档，设置新上限后重建。1920 会降到 1600；800 已无下一档。这是启动失败的恢复路径，不是传输中的网络自适应码率。[D2]

**旋转与输入。** 手机端先逆转位置，再比较事件携带的画面尺寸与当前尺寸；不同则返回空，匹配才按比例换算并加上裁剪区偏移。这样能抑制横竖切换后的迟到点击。仅比较宽高无法区分同尺寸的两次会话，建议自研额外携带画面代次。[D4]

**音频和录屏不要混为一谈。** 蓝牙提示和 `AudioPlaybackConnection` 支持独立媒体接收的判断。DLL 存在不能证明手机音频编码格式、是否与画面合流、是否写入录像。桌面程序同时导入写封装和编码接口，也不足以断定所有录屏都不重编码。[A1、M1]

## 二、证据清单

### 2.1 样本身份与复核方式

文件根：`C:/Program Files/WindowsApps/ECOLINK.AnLink_3.10.0.0_x86__6nqsq1n47svzt/`。系统登记为 Store、状态 Ok；`AppxManifest.xml` 的 `Identity` 指明 `3.10.0.0`、`x86`，`Application` 指向 `AnLink.exe`，`StartupTask.Enabled=false` 为清单初值，不是当前用户的设置。

| 文件 | SHA-256 |
|---|---|
| `AnLink.exe`（15,253,504 字节） | `133849E4002201CB3D081AF1B090A61E31C19AB2BE5B84ECA8C104EC35CE7B3C` |
| `ald.exe`（5,991,936 字节） | `9ADD9301608C0EE4C46E4A297761E027931F7DBC8675FA766760ABD09AD75904` |
| `an-link` | `8D19F4448C911AB693AD5A31C4B3C1AAFF58D5CDF33D3316BD014B069A72B8D0` |
| `an-link!/classes.dex`（86,276 字节） | `3132025C1E0CB3879B8FE914DF6D3D91116DF5F4CDDB37014EE1F8D0013B0F69` |
| `lang/简体中文.lang` | `1E461F1159FB17C579EE5BF2B2BD70C0A4F37F02AA94FD7B64212E326F923B73` |

工作区独立安装器 `AnLinkSetup.exe`：42,699,264 字节，CRC32 `113CE6F3`，SHA-256 见首轮报告第二节（前缀 `43B9E1FF3883286F`）。它与商店版是两种渠道，不能凭同名或版本日期断言内部文件完全相同。

### 2.2 Windows 文件偏移索引

除特别注明外均为 `AnLink.exe` 的十六进制文件偏移，不是内存地址。窗体读的是 RCDATA 的 `TPF0` 对象流；导入项按 PE 普通导入目录解析；普通字符串不提高为导入证据。

| ID | 锚点与原始短标记 |
|---|---|
| U1 | `0x3D1044 FMX.Forms`；17 个 TPF0 资源。`0xB9512C TMAINFORM`、`0xB95828 LeftPanel`、`0xB95D9F RemoteBtn`、`0xB9662A FilesBtn`、`0xB97FFA BackupBtn`、`0xB98899 SettingsBtn`。照片和网页按钮的显式 `07 Visible 08` 在 `0xB975FF`、`0xB97EA9`；检查精确属性名以排除 `DirectUIVisible`。 |
| U2 | `0xBE97B4 TREMOTEFRAME`，`0xBE9959 RemoteStatusPanel/MostBottom`，`0xBED9AB RemoteControlPanel/Right`，`0xBF5212 TImage/RemoteCanvas/Client`，`0xBF1C43 ScreenshotBtn`，`0xBF2509 RecordingVideoBtn`，`0xBF606D WindowModeSplitButton`。 |
| U3 | `0xC04444 TSPLITREMOTEFORM`、`0xB50088 TDOCKERREMOTEFORM`、`0xB7B930 TFULLREMOTEFORM`、`0xB50B0C TEMBEDREMOTEFORM`。是否移动同一个画布实例未知。 |
| U4 | `0xBFA81C TSETTINGFRAME`；General、Connection、File 面板分别在 `0xBFD2E9/0xBFF90D/0xC02568`；USB、Wi-Fi 滑块 `0xC00E83/0xC0104D`；最大帧率 `0xC019E2`。 |
| U5 | `0xB8D6C0 TKEYMAPFRAME`、`0xB8E710 KeymapTypeComboBox`、`0xB8E8D8 AddKeymapBtn`、`0xB9078A KeymapPlanSaveBtn`、`0x9111B3 KeymapPlanDeleteBtnClick`、`0xB919C5 FPSMoveAspectRatioTrackBar`、`0xB92023 TapJitterTrackBar`。 |
| U6 | `0xB43C8C TBACKUPFRAME`、`0xB4BDA4 BackupStartAllBtn`、`0xB4C077 BackupStopAllBtn`（`0xB4C24B Visible=false`）、`0xB4C34E AddRuleBtn`、`0xB4D204 BackupDetailFreqCombobox`、`0xB4D3C8 BackupDetailTypeComboBox`。 |
| B1 | 主程序 UTF-16LE：`0x8BAE44 ald.exe`、`0x95F850 an-link`、`0x95FCDA ink.anl.Server`。另在 **ald.exe**：`0x467510 Android Debug Bridge`、`0x55A4FA AdbWinApi.dll!AdbEnumInterfaces`。 |
| M1 | FFmpeg 导入：解码 `0x9CDA4C avcodec_send_packet`、`0x9CDA22 avcodec_receive_frame`；硬件 `0x9CAAF2 av_hwdevice_ctx_create`、`0x9CAA50 av_hwframe_transfer_data`；缩放 `0x9CD7F8 sws_scale`；编码 `0x9CDA0C avcodec_send_frame`、`0x9CD98A avcodec_receive_packet`；写封装 `0x9CD884 avformat_write_header`、`0x9CD8AA av_write_frame`、`0x9CD850 av_write_trailer`。 |
| A1 | `0x67E45C Windows.Media.Audio.AudioPlaybackConnection`、`0x6935EA System.Bluetooth.TBluetoothDevice`、`0x965591 LAudioPlaybackConnection` 为字符串证据。 |
| F1 | `0x8D907C FileTransferButtonClick`、`0x8D36C8 backups.cfg`、`0x8C7E75 StartAutoBackup`、`0x8D33CB WriteBackups`。 |

### 2.3 手机端方法与语言文件

`an-link` 的 ZIP 目录只有 `classes.dex`，格式 DEX 035。类定义共 63 个，筛选 `ink.anl` 得 55 个应用类、418 个定义方法。以下行号是本次反编译视图，不是原始源码行号；可复核定位为上述 DEX 指纹、包 `ink.anl`、类与方法名。生成器不同会导致行号变化。

| ID | 位置与判断依据 |
|---|---|
| D1 | `ScreenInfo.java:55–69,76–99`，`computeScreenInfo`、`computeVideoSize`：`rect2.intersect(rect)`、`i & (-8)`、短边计算。`105–119` 为方向计算。 |
| D2 | `ScreenEncoder.java:27,84,105–106,174,196–203,231`：`MAX_SIZE_FALLBACK`、`writeFrameMeta`、`MediaCodec.createEncoderByType("video/avc")`、显示投影配置。`internalStreamScreen` 常规反编译不完整，另核对指令视图 `98–108,144–167` 的异常条件与重建分支。默认配置 60 fps、I 帧间隔 10 秒不等于实际帧率。 |
| D3 | `DesktopConnection.java:19–27,84–91`：`videoSocket`、`controlSocket` 独立字段和关闭流程。不能据此确定所有功能都通过这两条通道。 |
| D4 | `Position.java:30–34`、`Device.java:132–141`：`getPhysicalPoint` 比较 `unlockedVideoSize` 与旋转后的 `getScreenSize()`；`Device.java:226` 有文本相等判断。 |

语言文件 `lang/简体中文.lang`：L1 第 169–170、212–216、229–232 行；L2 第 34、269–283 行；L3 第 236–248、309 行；L4 第 123、182–188、205–211 行（“目前只支持传输媒体音频”）；L5 第 84、295、317–321 行；L6 第 132、323–333、345–355、371 行。翻译条目可以说明产品曾设计相应选项或错误提示，不能证明当前功能一定可达。

### 2.4 续查：与 scrcpy 发行版的独立对照

**结论：在对照的三个历史版本中，商店版手机端与 scrcpy 1.24 最接近。** 直接读取 Genymobile 官方发布页对应的 `scrcpy-server-v版本号` 发行件。按官方资产 ID 取回原始字节，不运行任何发行件。四份 DEX 的长度、内部 SHA-1 与 Adler-32 均通过一致性检查；这是完整性核对，并非发行者数字签名。

| 版本及发布页 | 资产 ID / 字节数 | 共同应用类 / AnLink | 共同方法签名 / AnLink | 参照版定义方法总数 |
|---|---:|---:|---:|---:|
| [1.22](https://github.com/Genymobile/scrcpy/releases/tag/v1.22) | 55292671 / 40,955 | 54 / 55 | 410 / 418 | 414 |
| [1.23](https://github.com/Genymobile/scrcpy/releases/tag/v1.23) | 57639731 / 41,123 | 54 / 55 | 412 / 418 | 416 |
| [1.24](https://github.com/Genymobile/scrcpy/releases/tag/v1.24) | 63939984 / 41,159 | 54 / 55 | 416 / 418 | 418 |

统计口径：解析 `class_defs` 和 `class_data_item` 中的直接及虚方法，只统计目标包内定义的方法，不把外部引用算入。将 `ink.anl` 和 `com.genymobile.scrcpy` 统一成相同前缀，再以所属类、方法名、有序参数类型和返回类型为键。四份文件共同的签名有 410 个。

**为什么偏向 1.24？** 类名重合数完全相同，没有区分力。AnLink 中另有四个签名只在三者中的 1.24 匹配：`Options.getPowerOn`、`Options.setPowerOn`、`Controller` 的一组构造参数及 `wrappers.InputManager` 的一组构造参数。与 1.24 双方各剩两个不匹配项：AnLink 的 `Server.anlink` 和编译器生成的 `Position$$ExternalSyntheticBackport0.m`，对照包的 `Server.scrcpy` 和 `R` 构造方法。

**不能把 416/418 当成代码复用率。** 举例：`DesktopConnection.open` 的签名一致，但 DEX 代码项中指令长度分别为 76 与 73 个 16 位单位。编译器差异也能改变长度，因此不能单凭长度证明具体功能被改动。技术选型可将 scrcpy 作为独立适配器的候选参照，不能据此锁死为 1.24，也不能推断 Windows 客户端的源码来源。

**第二条证据：逐文件对照。** 使用 JADX 1.5.5 处理四份 DEX，各自在目标包下生成 42 个 Java 文件，每组有 41 个相同相对路径。统一包名前缀、移除加载路径注释、空行和行首尾空白后，全文完全相同的文件数为 **1.22：17/41；1.23：17/41；1.24：20/41**。共同例子有 `DisplayInfo.java`、`ControlMessage.java`、`KeyComposition.java` 和 `wrappers/SurfaceControl.java`；1.24 额外匹配 `Options.java`、`wrappers/InputManager.java`、`wrappers/ServiceManager.java`。AnLink、1.22、1.23、1.24 分别有 5、1、2、2 个方法未完整反编译，这些方法均不属于上述匹配文件。反编译文本不是原始源码，未匹配的文件也不必然是人工修改。

两条证据共同支持手机端存在同源实现，复现了项目原报告第 17–24 行的匹配数字。对自研而言，可将分辨率、旋转和首帧行为写成验收用例，但需要独立设计设备授权、客户端适配和录制流程。

参照发行件 SHA-256（外层归档）：

- 1.22：`c05d273eec7533c0e106282e0254cf04e7f5e8f0c2920ca39448865fab2a419b`
- 1.23：`2a913fd47478c0b306fca507cb0beb625e49a19ff9fc7ab904e36ef5b9fe7e68`
- 1.24：`ae74a81ea79c0dc7250e586627c278c0a9a8c5de46c9fb5c38c167fb1a36f056`

## 三、局限与未知

| 问题 | 调查结论 | 如何补证 |
|---|---|---|
| 与 scrcpy 的关系 | 续查已从官方发布资产取得三个版本，确认 1.24 在本次参照组内最接近，详见 §2.4。不能断言精确上游提交、代码复用百分比或桌面程序同源。 | 若要确定确切起点，需版本历史或权利方确认。 |
| 硬解、录屏、音频 | 可以确认能力与选项，不能断言实际硬解后端、每次是否重编码、音频格式以及是否录入声音。 | 独立改变一个变量，比较导出媒体流、设备负载和启用状态。 |
| 安装包与商店版 | 安装器 PAK 目录头加密，未解包；本轮所有主程序结论都绑定商店版。 | 对可信独立版安装目录做逐文件哈希对照。 |
| 界面与性能 | 未运行程序、未连接手机；设计值不是截图像素，未测端到端延迟。 | 经单独确认后再进行隔离环境动态测试，录制无敏感内容的测试页。 |

## 四、重建建议

### 4.1 先做能更换窗口的单设备镜像

若首版必须有用户授权的键鼠控制，优先把开源投屏方案封装为独立适配器，用其公开支持的能力验证需求；不依赖 AnLink 私有二进制或固定某个历史协议。若普通用户不能开启调试，使用 Android 系统投屏同意流程开发只读镜像，另行评估合法可用的交互能力。两种模式都不要把同意看屏当作同意控制、同步剪贴板或传输文件。

| 自研模块 | 必须负责 | 不应负责 |
|---|---|---|
| `DeviceSession` | 设备选择、等待同意、能力列表、会话代次、断开与释放 | 窗口布局和录像写盘 |
| `VideoPipeline` | 解码、帧时间、首帧事件、有界队列、解码降级 | 用户导航和自动备份 |
| `MirrorHost` | 适配客户区、DPI、方向、全屏与分离窗口、内容矩形 | 重启设备连接 |
| `InputMapper` | 校验授权、画面代次、边界与方向，返回目标位置或拒绝 | 操作未知设备或复用过期事件 |
| `CaptureService` | 截图、录制、异常收尾、保存目标 | 阻塞实时帧显示 |
| `AudioSession` | 蓝牙或系统授权音频适配、静音与失败状态 | 持有镜像会话的生命周期 |
| `TransferQueue` | 显式选择文件、进度、取消、重试、冲突报告 | 主动扫描用户文件 |
| `BackupRules` | 用户指定范围、运行时机、保留策略、生成传输任务 | 直接删除源文件或默认开启开机任务 |

共享状态：`未选择 → 等待设备同意 → 建立会话 → 等待首帧 → 显示中`。可恢复断线必须重新检查设备与授权；主动停止或撤权直接释放资源、清空画面，不静默恢复。窗口切换保留会话；旋转、DPI 改变、切设备时递增画面代次。录制与备份分别维护状态，不能用一个全局 `connected` 布尔值决定所有按钮可用性。

### 4.2 离线复算结果与验收

2026-12-17：13 条断言全部通过，进程退出码 0。1–8 为基于静态逻辑的独立计算；9–13 为自研坐标模型，不是对原程序的测试。列出输入及预期，便于作为后续项目单元测试基线。

| 编号 | 输入 | 实算结果 |
|---|---|---|
| 1–3 | 1080×2400 限 1920；2400×1080 限 1920；1080×2400 限 1280 | 864×1920；1920×864；576×1280 |
| 4–5 | 1081×2407 不限长边；720×1280 限 1920 | 1080×2400；720×1280，不放大 |
| 6–8 | 当前长边 2400、1920、800，分别求下一档 | 1920、1600、无下一档 |
| 9–10 | 画面左上 (100,40)，大小 540×1200；目标 1080×2400。点 (370,640)、(100,40) | (540,1200)、(0,0) |
| 11–13 | 同上，点 (99,40)、(640,1240)、上一代画面的 (370,640) | 分别因黑边、右下开区间、代次失效被拒绝 |

### 4.3 开发顺序和完成标准

1. **会话与镜像**：用可控测试画面完成同意、拒绝、首帧、断线、主动结束。可观察首帧耗时、解码队列长度及错误原因。
2. **布局与控制**：主窗、独立窗和全屏复用会话；每次旋转、跨屏 DPI 变更复算画面矩形；边界不误触。先通过上表，再实测四角和失焦。
3. **影音**：截图和无音轨录屏先行；加入音频、硬解回退与意外中断收尾。验收录像可播放、时长正确、无声源不阻断视频。
4. **文件与规则**：先实现用户发起的单次传输，后加规则、重试和保留策略。取消、重名、断线、空间不足时不得损坏原文件。
5. **实机性能与兼容性**：同一设备同一场景对比 USB/Wi-Fi、横竖屏和软硬解。报告首帧、端到端延迟中位数/P95、丢帧、CPU/GPU 和内存；无测量前不作性能承诺。

参考：[Android 系统屏幕共享](https://developer.android.com/media/grow/media-projection)、[播放音频捕获](https://developer.android.com/media/platform/av-capture)、[scrcpy 项目](https://github.com/Genymobile/scrcpy)、[AnLink 中文产品说明](https://cn.anlinksoft.com/)。
