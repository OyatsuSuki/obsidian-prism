# Changelog / 更新日志

All notable changes to **Obsidian Prism** are documented in this file.
This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) and [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

本项目遵循语义化版本（SemVer）规范，记录各正式版本的新增功能、架构变更、安全加固与缺陷修复。

## [1.3.0-oyatsu.9] - 2026-12-28

> **Oyatsu 精选维护版 `v1.3.0-oyatsu.9`** 统一模型选择器 Orchestrator 一级行与二级子菜单内 Claude 模型（如 `Claude Opus 5.5`）的推理强度字体配色，与主菜单行保持完全一致。

### 模型选择器配色一致性修复
- **统一 Claude 菜单行强度配色**：`vendor/effort-slider/slider-coexist.js` 在计算 Orchestrator L1/L2 菜单行推理强度颜色时统一传 `isClaude = false`（与主菜单 `upstream-client.js` 一致），修复 `Claude Opus 5.5 中` 在二级菜单中因落入 Claude 滑块灰蓝起点而偏灰的问题。

## [1.3.0-oyatsu.8] - 2026-12-28

> **Oyatsu 精选维护版 `v1.3.0-oyatsu.8`** 补齐模型选择器 Orchestrator 二级子菜单（L2 规划模型列表）内各模型推理强度标签的分级着色，并精简配额悬停提示卡的冗余说明文案。

### 模型选择器与配额提示卡微调
- **补齐 L2 规划模型行强度配色**：`vendor/effort-slider/slider-coexist.js` 新增 `tintOrchL2`，为 Orchestrator 次级菜单（`[data-testid="orchestrator-picker-row"]` / `[data-ag-cs-orch-l2="1"]`）中的独立推理强度 `<span>` 按模型族与档位同步着色（支持 `mono` 强调色回退与禁用/卸载对称清理），与一级菜单模型行保持完全一致。
- **精简配额悬停提示卡文案**：`vendor/pulse-dashboard/quota-pace-view.js` 移除「应余」行下方的冗余解释副文（如“匀速用到重置时，此刻该剩这么多”及其多语种对应行），提示卡更紧凑直观。

## [1.3.0-oyatsu.7] - 2026-12-28

> **Oyatsu 精选维护版 `v1.3.0-oyatsu.7`** 同步模型选择器「查看用量」二级浮层的匀速配额视图，收紧模型选择器尺寸并补齐 Orchestrator 行推理强度分级着色，推出全新动态「织流（Loom）」Orchestrator 推理强度滑块，同时将首页模型用量柱形图升级为按模型合并、点击展开同色系明度阶梯视图。

### 模型选择器「查看用量」卡片同步
- **全模式实时同步**：`vendor/pulse-dashboard/quota-pace-view.js` 新增 `watchModelQuota`（接入 `telemetry-popover-fusion.js` 生命周期，`telemetry-bar.js` 零改动），在 `native` 与 `classic` 两种遥测弹窗模式下均自动为模型选择器内的 `[data-testid="model-quota-panel"]` 注入匀速参考线、进度条、状态徽章与悬停提示卡；classic 定时刷新不再误清该浮层。
- **卡内排版与四向避让提示卡**：浮层 `max-height` 提至 `440px`、倒计时单行省略、兼容超额用量提示条结构；提示卡新增 `avoid` 避让与稳态边界计算，避免在入场缩放期压住用量卡右缘或遮挡模型列表。同步在 `src/compat/host-selectors.cjs` 登记 `modelQuotaPanel` 可选锚点。

### 模型选择器尺寸收紧与 Orchestrator 强度着色
- **防抖紧凑宽度与垂直节奏**：`vendor/effort-slider/upstream-client.js` 与 `src/frontend/style.css` 将外层稳态宽度由 `384px` 收紧至 `348px`（保持固定宽度消除 `!w-max` 拖拽抖动，窄屏下优先压缩 Orchestrator 行徽章），菜单行高由 `30px` 降至 `28px`、滑块区由 `75px` 收紧至 `67px`。
- **Orchestrator 行推理强度分级着色**：`vendor/effort-slider/slider-coexist.js` 在 React 托管节点外侧安全拆分并着色 `[data-testid="model-selector-orchestrator-model"]` 内的推理强度词（`极高`/`高`/`中`/`低` 及英文等效词），与常规模型行及底部触发器视觉一致，卸载时对称还原。

### Orchestrator「织流（Loom）」推理强度滑块重设计
- **全新织流视觉与动态脉冲**：`src/frontend/crystal-prism-core.js` 重写 WebGL2 片段着色器与 2D 降级绘制，以 1–4 条等亮度分叉织线直观映射推理档位（Auto 锁定态为四线道岔式两次上下穿插汇入右端蚀刻锁，窄轨道下四关节与织线统一横坐标精确对齐），搭配 26px 四点白色旋钮与按压缩放，与 Codex 星尘、Claude 像素滑块形成统一家族语言。
- **独立于氛围光的常驻动效与拖拽跟手**：移除 `src/frontend/style.css` 在关闭氛围光时对 `.ag-cs-orch-canvas` 的隐藏规则，将织流脉冲、唤醒扫光与指针近场动效解耦至 `motionLevel` 驱动（`ambient=0` 时保持清晰可见且丝滑流动，与 Codex/Claude 滑块一致），并在 `src/frontend/model-glyph-crystal.js` 监听 `--ces-fill` 变化即时重绘，同时补齐 CSS 保底填充。

### 首页模型用量柱形图按模型合并与展开
- **按模型聚合与点击展开**：`src/runtime/home-studio-storage.js` 与 `src/frontend/home-studio-panel.js` 将同一模型的不同推理强度变体合并为统一模型条目与固定基线堆叠顺序；点击模型行或柱图分段即可原地展开该模型（不重播柱图生长动画，其他模型柔和退灰，当前模型落底对齐基线），以行内比例条展示各强度占比，支持再点细分单档、点击空白收起及 `Escape` 逐级返回。
- **同色系 OKLCH 明度阶梯与重选基色**：展开后按推理强度高低以 OKLCH 相对颜色生成等间距同色相明度阶梯（深色越强越亮、浅色越强越深），并按 OKLab 色差重选 Gemini/Claude 组基色、将静止柱图不透明度由 `.74` 调至 `.92`，兼顾收起辨识度与展开可读性；同步将概览页「最常用模型」卡片对齐为合并模型名与主力档位副标题，并清理 `usage-core.js` / `style.css` 冗余配色死代码。

## [1.3.0-oyatsu.6] - 2026-12-27

> **Oyatsu 精选维护版 `v1.3.0-oyatsu.6`** 移除整窗容量推算、未计入用量插值与“按平时作息推算”，三处配额界面统一回归与 BakaCode 一致的纯时间匀速进度，同时修复 Linux 热更新校验旧守护进程失败与覆盖源码路径的问题。

### 配额进度简化为纯时间匀速模型
- **移除容量估算与作息加权**：删除 `src/daemon/quota-intelligence.mjs` 及其全部校准、插值和 48 时段作息统计逻辑，并登记至 `DEFAULT_OBSOLETE_PATHS` 供热更新自动清理旧文件；`src/daemon/telemetry-external.mjs` 恢复为专供 Home Studio 使用的只读外部用量汇总。
- **三端统一纯匀速进度**：原生弹层、液柱卡片与 Home Studio 配额页统一按窗口剩余时间比例计算 `匀速应余`，保留色条、匀速竖线、状态徽章与自绘动效提示卡，不再显示“整窗容量 / 还在推算 / 按作息应余”。同时保留账户隔离校验、未过期周配额回退保护与冷启动本机作用域验证。

### Linux 热更新修复
- **兼容 Node `--max-old-space-size` 守护进程验签**：`src/platform/process-probe.cjs` 允许识别带有 `--max-old-space-size=<N>` 参数的守护进程命令行，修复 Linux 下热更新调用 `install-plugin.cjs --install` 停止旧守护进程时报错退出（`Cannot verify live PID owner`）的问题。
- **热更新保留现有配置与仓库指向**：`src/daemon/linux-release-updater.mjs` 在静默安装参数中附加 `--preserve-existing`，避免临时解压目录覆盖 `repo-meta.json`。

## [1.3.0-oyatsu.5] - 2026-12-27

> **Oyatsu 精选维护版 `v1.3.0-oyatsu.5`** 将外部用量接入配额容量自校准引擎，把三处配额界面的主显容量统一改为直观的原始总 Token，并为容量与匀速估算补齐深度加权历史基线、新窗口平滑收缩与成本模型择优等自学习机制，同时修复重启后未打开 Home Studio 时本机作用域延迟验证的问题。

### 外部用量接入与实时采集修复
- **外部用量并入配额引擎**：`src/daemon/telemetry-external.mjs` 与 `src/daemon/quota-intelligence.mjs` 在已验证的本机作用域下接入 `~/.gemini/config/obsidian-prism-external-usage/`（如 `bakacode.json`、`antigravity-cli.json`），历史部分按分小时调用与当前已逝时间精确折算窗口重叠并排除桌面端重复会话，运行期间新增的外部用量直接按精确到达时刻落入当前 `5h` / `weekly` 窗口并同步补入 48 槽作息分布；外部回调或删除记录时仅退回外部增量，不误删桌面端新记录。
- **冷启动自动验证本机作用域与实时采集**：`src/daemon/telemetry-cache.mjs` 在本机 `store` 首次建立时即挂载轻量 `onTrajectory` 捕获桌面实时会话，不必等待打开 Home Studio；`src/daemon/telemetry-scope.mjs` 在 `GetAllCascadeTrajectories` 确认本机作用域后自动置位 `_usageScopeVerified`，重启守护进程后直接生效。

### 容量自学习与三端统一总 Token 显示
- **原始总 Token 主显**：`vendor/pulse-dashboard/quota-pace-view.js` 与 `src/frontend/home-studio-quotas.js` 统一以原始总 Token 作为三处界面的主显示容量（与首页 Usage 口径一致，不再附带 `eq` 后缀），加权等效值保留在悬停与明细中对照；混合旧历史缺少原始容量时自动保持前后比较口径统一；缺乏可测降幅或历史参照时本机占比如实显示 `—`。
- **抗延迟分段与自学习收敛**：对 Antigravity 连续浮点余量放宽低可信度冷启动门槛至已用 `0.5%`，并将细粒度分段校准收紧至 `>= 2%`、累计洁净扣减未达 `5%` 前一律以整窗累计推算，避免服务端延迟批量入账制造假分段；历史保留上限扩至 `5h` 16 期 / `weekly` 12 期并按使用深度、本机占比与可信度加权定锚；已有可靠历史基线后，新窗口前期按已用深度向基线平滑收缩，推进至 `15%+` 后切换为纯当窗观测；累计多段后自动比较原始总 Token 与加权等效 Token 的离散度（CV），择优驱动内部插值与高可信度判定。

## [1.3.0-oyatsu.4] - 2026-12-27

> **Oyatsu 精选维护版 `v1.3.0-oyatsu.4`** 统一了原生弹层、液柱卡片和 Home Studio 的配额进度。现在可以对照官方余量和匀速刻度，判断用量是否偏快，也能查看整个配额窗口的估算容量和历史变化。

### 匀速进度与整窗容量自校准
- **容量估算**　`src/daemon/quota-intelligence.mjs` 和 `usage-keys.mjs` 按用量类型加权计算等效 Token（`eq. tok`），保留原始 Token 供对照。官方余量按大步长更新时，系统根据本机用量在两次读数之间插值，收到新读数后再校准。疑似来自其他设备的扣费不参与容量校准。
- **每周匀速线**　工作日和周末各按 24 个小时统计，共 48 个时段。历史不足时按时间均摊，数据积累后逐步按作息调整每周应余。各账号分别保存历史窗口，匿名会话彼此隔离，记录不写入磁盘。
- **用量同步**　`usage.mjs`、`usage-disk-worker.mjs`、`telemetry-cache.mjs` 和 `metrics-delta.mjs` 在 SQLite 冷启动首次读取完成后通过回调补齐配额数据。后续增量等事务提交成功后再合入，避免重复计数或只计入一部分用量。

### 三处配额界面与自绘提示卡
- **配额条与刻度**　三个界面统一用鼠尾草绿、琥珀色和珊瑚红表示用量状态，不受主题强调色影响。原生弹层隐藏宿主圆环，改用整宽横条，也兼容只有一个配额桶的分组。只要重置倒计时已经开始，即使余量仍为 100%，也会显示刻度和应余比例。
- **双列配额与历史对比**　`classic-card-style.js` 和 `telemetry-popover-fusion.js` 精简了液柱卡片上的重复信息，将 `5h` 和“周”并排展示。`home-studio-quotas.js` 在 Home Studio 配额页对比当前估算容量与近期窗口的中位数，并用纯 CSS 柱状图展示变化。
- **提示卡动效**　`quota-pace-view.js` 在 Shadow DOM 中绘制提示卡。卡片从所指行的方向展开，离开时朝原处收回。指针跨行时卡片平移跟随，退场途中移回可从当前画面继续展开。同一行刷新数据时只更新内容。轻微动效只保留淡入淡出，关闭动效或启用系统“减弱动态效果”时立即显隐。

### 兼容性与缺陷修复
- **切换会话后周配额消失**　`store.mjs` 确认账号和服务器都未变化后，继续使用有效的 `redux-cache` 配额数据，恢复液柱卡片的双窗口显示。
- **“极速”标签裁字**　`src/runtime/permission-icons.js` 取消了权限标签的纵向裁剪，保留横向宽度限制。

## [1.3.0-oyatsu.3] - 2026-12-27

> **Oyatsu 精选维护版 `v1.3.0-oyatsu.3`**：新增本地外部用量汇总接入（`obsidian-prism-external-usage`）以便在首页仪表盘聚合第三方会话 Token 统计；同步上游 `RMvdesi/obsidian-prism` **`v1.1.2` / `v1.1.3`（至 `f4de4e9c`）** 面向 **Antigravity `2.43.1`** 的全部高价值遥测、模型占位符解析、原生多语言兼容、配额刻度与稳定性修复，完整保留精简 11 通道与 53 键 Schema 架构。

### 外部用量汇总接入（Home Studio / Telemetry）
- **新增只读外部用量加载器（`src/daemon/telemetry-external.mjs`）**：从 `~/.gemini/config/obsidian-prism-external-usage/` 读取并校验外部来源的会话用量快照（单文件 `8 MiB`、最多 `16` 文件、单文件 `8,000` 条、总量 `16,000` 条上限，防符号链接穿越与敏感路径过滤），按本地作用域自动合并至首页仪表盘统计与热力图，同时在 `sidecars/daemon/sensitive-path-rules.json` 登记隔离规则并附带完整单元测试（`test/telemetry-external.test.mjs`）。

### Antigravity `2.43.1` 遥测、模型别名与配额加固（上游 `v1.1.2`–`v1.1.3` 精选同步）
- **23 组 `2.43.1` `MODEL_PLACEHOLDER_*` 全量解析与 UI 兜底（`#533`）**：在 `context.mjs`、`metrics.mjs`、`usage.mjs`、`usage-core.js` 与 `telemetry-popover-fusion.js` 同步全部 23 组已核验占位符别名（含 `Claude Opus/Sonnet 5.5`、`Gemini Neon/Carbon/Helium/Hydrogen/Flash Next` 与 `Orchestrator (Neon/Carbon)`）及 `resolveDisplayModel`，避免原始占位符枚举泄漏至卡片与统计列表。
- **云端切片回退、`rawCount` 分页防漂移与重负载实时上下文保留**：新增 `cloud-slice-fallback.mjs` 在云端 `getCascadeTrajectory` 返回 `unimplemented` 时只读投影 `AgentManager` 内存切片；在 `renderer-rpc-adapter.mjs`、`client.mjs`、`trajectory-reader.mjs`、`telemetry-scope.mjs` 与 `telemetry-service.mjs` 统一按 `rawCount` 推进分页并修正过滤后 `numTotalGeneratorMetadata`；在 `context-resolver.mjs` 区分 `stepCount` 与 `numTotalSteps` 并识别 `CORTEX_STEP_TYPE_23` / `type === 23` 检查点。
- **周配额重置锚点与线性预期余量刻度（`#516` / `#517`）**：抽离 `quota-fallback.mjs` 结合已知重置锚点与 `windowDuration`/`period`/`bucketId` 准确区分 5h 与周配额窗口；在 `usage-core.js` 新增 4 语言 `quotaPaceMeta`，并在首页仪表盘配额条渲染线性预期余量参考刻度（`.ag-cs-qbar-mark`）。

### 原生多语言兼容、样式修复与稳定性加固
- **Antigravity `2.43+` 原生多语言兼容**：在 `vendor/effort-slider/{slider-coexist.js,upstream-client.js}` 与 `src/compat/host-selectors.cjs` 支持无括号中英推理等级、全角括号、本地化模型选择前缀及 `编辑模型` 守卫，并保护初始化重渲染时的已记忆推理等级；在 `vendor/thought-translator/thought-client.js` 识别原生非英文宿主界面与中文前缀工具摘要以跳过冗余步骤翻译；在 `src/frontend/host-workbench-enhancer.js` 补齐 `language/语言/語言` 设置导航识别、多语言轮次圆点解析与大纲浮层跨桥接区 `pointerleave` 防闪烁（`#524`）。
- **Antigravity `2.43.1` 节日帽与界面交互修复**：在 `src/frontend/style.css` 排除 `live-docked` 内联胶囊误样式（`#513`）并豁免 `holiday-hat-button` 动效覆盖（保持 `style.css` 精确零字节增长）；点击节日帽或重置配额按钮后防抖自动刷新配额；内联 Diff 改用 `data-ag-bypass-inline-diff="1"` 放行原生点击（`#506`），提示建议器改用 Lexical 离散更新，Git 状态缓存增加 20ms mtime 容差。
- **Windows Junction 与静默更新守卫（`#505` / `#531`）**：在 `src/utils/fs-safe.cjs` 支持受信任的 `~/.gemini` 根级 NTFS Junction；新增 `sidecars/daemon/update-installer-watch.mjs` 捕获 Windows 静默更新子进程快速失败并防止重入启动。

## [1.3.0-oyatsu.2] - 2026-12-24

> **Oyatsu 精选维护版 `v1.3.0-oyatsu.2`**：因 Antigravity `2.43.0` 已上线官方原生语言切换，彻底移除 Ch4 宿主界面汉化组件并升级 Prism 自动语言跟随原生 `<html lang>`；同时修复网页搜索及折叠工具步骤展开后标题文本仍被单行截断的问题。

### 冗余语言组件清理与自动语言跟随
- **彻底移除 Ch4 宿主界面汉化（`hostI18n` / `hostLocalization`）**：删除 `vendor/host-i18n/{host-i18n-runtime.js,reverse-patterns.js,zh-CN.json}`、`src/channels/builders-i18n.cjs` 与 `src/daemon/isolated-host-i18n.mjs` 并登记至 `DEFAULT_OBSOLETE_PATHS`，同步移除相关配置项、设置面板开关、守护进程与 C#/Swift 安装器引用（按需通道收敛为 **11 通道**，`CONFIG_SCHEMA` 收敛为 **53 键**，`Ch1[auto]` 保持 `384,943 B` 低于 `390,000 B` 预算）。
- **兼容升级与平滑清理**：保留 Prism 自身 4 语言界面（`zh-CN`/`en`/`ja`/`de`）与 Ch5 思考流翻译（`thought-translator`）；旧配置中残留的 `"hostLocalization"` 字段可静默兼容加载，热重注入与卸载路径自动销毁旧版 `__agPrismHostI18n` 全局对象并刷新轻量语言 shim（`__isLiteShim`）。
- **Prism `language: 'auto'` 动态跟随宿主原生 `<html lang>`**：自动识别宿主在运行时通过原生语言设置切换的 `<html lang>`（初始英文壳层保留 `navigator.language` 回退，观察到非英文语言后支持显式切回英文、隐藏窗口切回与固定语言切回自动模式，显式指定 Prism 语言保持最高优先级）；将仪表盘文案随 Home Studio 通道下发，无需先打开设置即可实时切换语言。

### 折叠步骤展开文本修复
- **修复搜索/工具折叠步骤展开后仍被 `...` 截断**：新增独立模块化样式文件 `src/frontend/step-expand.css`（保持 `src/frontend/style.css` 字节零增长，0 `:has()`、0 通配 `*`、100% ASCII，纳入 Ch1 编译缓存与安装包清单），精准作用于 `[data-step-rows]` / `[data-step-list]` / `[data-testid="progress-updates-timeline"]` 内展开态 `L0` 折叠步骤（`div.group[role="button"][aria-expanded="true"]:not([aria-haspopup])`），在展开时解除 `kJ`/`M0` 的单行截断并自动换行展示完整查询/命令文本（兼容无域名搜索、带域名搜索、带前缀步骤与 shimmer 运行态，折叠态保持单行截断不变），同时折叠无搜索结果时 `sRd` 残留的空容器占位。

## [1.3.0-oyatsu.1] - 2026-12-23

> **Oyatsu 精选维护版 `v1.3.0-oyatsu.1`**：面向 **Antigravity `2.43.0`**（Electron `44.9.1` / Chrome `152`）深度精简与原生接口优化，同时精选同步上游 `RMvdesi/obsidian-prism` **`v1.1.1`（至 `19c1e03f`）** 全部高价值安全、网络、归档、Windows Junction 与遥测/模型路由修复，完整保留精简 12 通道架构、双样式遥测卡片及全部视觉外观功能。

### Antigravity `2.43.0` 冗余清理与原生接口优化
- **退役已由 `2.43.0` 原生覆盖的 `markdown-single-tilde-guard`**：经实机包体核验，Antigravity `2.43.0` 全部 3 条 `remark-gfm` 解析管线均已原生传入 `{ singleTilde: false }`。移除 `src/runtime/markdown-single-tilde-guard.js` 及其测试与 `globalThis['remark-gfm']` 拦截器，并在热升级/卸载链路中清理旧版残留 `__agPrismStGuard` 与访问器，同步将旧路径登记至 `DEFAULT_OBSOLETE_PATHS`（`Ch1[auto]` 净缩减至 `385,261 B`，保留 `4,739 B` 余量）。
- **修正 `overviewPanelHost` 探针作用域与 `2.43.0` 失同步检测**：适配 `2.43.0` 在首页无活跃会话时省略 `overview-panel-host`（返回空 Fragment）的行为，将 `overviewPanelHost` 调整为 `conversation` 作用域并在首页延迟判定（`scripts/probe-host-compat.mjs --live --fail-on-fallback` 恢复 `OK`）；同时将 `src/runtime/overlay-scrollbar-clip.js` 升级为同时识别 `2.43.0` `bjc.Provider` React Context / `[data-overview-gutter-reserve="true"]` 与旧版 CSS 变量，避免失同步自愈失效。
- **原生 i18n 自动让位（Ch4）与自定义协议守卫（Ch2）**：在 `vendor/host-i18n/host-i18n-runtime.js` 检测并持续监听 `document.documentElement[lang]` 与 `[data-testid="auto-locale-butter-bar"]`，当宿主启用原生多语言（`enable-i18n`）时在 `auto` 模式下自动让位并还原文本；在 `vendor/omni-viewer/omni-client.js` 放行 `agy-mcp-app://`、`agy-browser-stream://`、`agy-favicon://` 与 `plugin://` 内部协议链接。
- **交互与样式微调**：收紧最大化侧边 Pane 被遮挡区域 `app-region: drag` 复位选择器至 `[data-main-content-header]` 内部；放开激活录音/暂停态 `[data-testid="voice-live-pill"]` 的宽高锁定，保留空闲态 28px 圆形外观。

### 上游 `v1.1.1` 精选同步与架构加固（跳过 Borealis / Dock / DLC 等排除通道）
- **2.42+ 自定义协议全面阻断、启动令牌脱敏与 `wcvBrowser` 主题同步（`d717393a` / `d1db4a44`）**：在全链路 5 处 JS 守卫及 C#/Swift 原生目标过滤器中阻断 `agy-mcp-app://`、`agy-browser-stream://`、`agy-favicon://`；对 `csrf`、`_workstationAccessToken`、`_cloudshellAccessToken` 及 `#t=`/`&t=` 片段实施日志脱敏；在 `src/runtime/titlebar-overlay.js` 同步 `wcvBrowser.setThemeColor`。
- **双栈 DNS Happy Eyeballs 固定查询（`595e67b3`）**：在 `src/security/net-guard.mjs` 新增 `normalizePinnedAddresses` / `createPinnedLookup` 并接入直连代理与翻译服务，消除双栈 DNS 超时同时保持零 DNS 重绑定与本分支更严格的私网明文 HTTP 策略（`fc855765`）。
- **归档 EXDEV 提交前实时校验、macOS 内存压力误报抑制与 Windows Junction 支持（`cca0b847` / `ed13ff7d` / `ade46d08` / `98c21f30`）**：离线归档循环探针节流至 250ms 并在 EXDEV 跨设备提交前强制执行无缓存进程实检（绕过 Windows 500ms 快速缓存）；在可用内存 `>= 2.5 GiB` 且宿主指标健康时抑制 macOS `vm_pressure_level=2` 误报；支持受信任的 Windows `~/.gemini/{config,antigravity,antigravity-cli}` NTFS Junction；守护进程启动参数加入 `--max-old-space-size=768`（`86b77211`）。
- **Antigravity 2.42/2.43 模型路由、Helium 支持与遥测/配额容错（`72be70aa` / `f264799f` / `2268a35b` / `425ec749` / `0c0b1d6b`）**：新增 `M427` / `M535` / `Gemini Helium` / `tiered` / `default` 模型解析与上下文容量对齐；抽离 `src/daemon/telemetry-cache-reader.mjs` 与 `vendor/pulse-dashboard/sidecars/panel/renderer-rpc-normalizers.mjs` 实施原子用量缓存读取、持续读失败下有界内存回收（维持 4,000/8,000 上限）及内嵌配额有效性校验与冷启动本地 API-Key 手刷保护。
- **选区动作焦点恢复与桌宠抚摸手势（`02470bd0` / `76893d27`）**：允许 `selection-quote-button` / `selection-btw-button` 恢复输入框焦点，并为桌宠新增来回悬停摸头交互。

## [1.2.0-oyatsu.10] - 2026-12-20

> **Oyatsu 精选维护版 `v1.2.0-oyatsu.10`**：修复最大化侧边 Pane 后第二个及后续标签页被底层标题栏 `app-region: drag` 拦截导致无法点击与误拖窗口的问题，并加固 `listSummaries` 畸形载荷校验与冷分桶防重复统计保护。

### 交互与稳定性修复
- **修复最大化侧边 Pane 标签页无法点击**：在 `src/frontend/style.css` 中对 `[data-split-overlaid="true"]` 内遗留的 `[data-main-content-header]` 与 `[style*="app-region"]` 强制复位 `app-region: none`（消除底层隐藏主标题栏向 Chromium 泄漏原生窗口拖拽区），同时将 `.agy-aux-tab`、`[data-testid="side-panel-tab-strip-scroller"]`、`[data-testid="side-panel-custom-extra-header"]` 与 `[data-testid="side-panel-custom-trailing-tabs"]` 显式设为 `no-drag`（保留 `side-panel-drag-spacer` 空白拖拽区），并补充 `test/css-and-layout.test.mjs` 回归测试。
- **加固 `listSummaries` 载荷校验与冷分桶防重复计数**：在 `src/frontend/home-studio-panel.js` 中校验每条摘要记录均含有效 `id`/`cascadeId` 后才允许修剪缓存，并在降级态仍保留冷分桶时暂缓插入缺失记录以避免与冷分桶重复计入 Token；补齐 `test/telemetry-and-usage.test.mjs` 回归覆盖。

## [1.2.0-oyatsu.9] - 2026-12-20

> **Oyatsu 精选维护版 `v1.2.0-oyatsu.9`**：收紧 `listSummaries` 缓存修剪准入条件并抽离摘要元数据合并逻辑，补齐离线降级磁盘缓存与空响应回归测试。

### 稳定性与可维护性加固
- **收紧 `listSummaries` 缓存修剪准入**：在 `src/frontend/home-studio-panel.js` 中要求 `sr.ok === true`、`!sr.degraded` 且 `summaries` 为合法数组/对象后才允许修剪缓存与写入刷新冷却，防止空响应 `{}` 在空列表状态下误清冷/热缓存。
- **抽离 `mergeSummaryMeta` 辅助函数**：将摘要元数据合并迁移至 `src/runtime/home-studio-storage.js`（逐行单条件与可读变量名），保持 `home-studio-panel.js` 位于 Law 2 单体预算内。
- **增强降级态与空响应回归测试**：在 `test/telemetry-and-usage.test.mjs` 中为离线降级用例写入磁盘缓存并验证返回记录不带 `archived: true`，并新增空 `{}` 响应保缓存与不锁冷却测试。

## [1.2.0-oyatsu.8] - 2026-12-20

> **Oyatsu 精选维护版 `v1.2.0-oyatsu.8`**：修复 Orchestrator 推理等级滑动条拖动导致的模型选择器浮层宽度抖动，以及冷启动配额/会话并发竞态与 1,200 条缓存硬上限造成的主界面 Token 用量统计及热力图数据丢失。

### 界面稳定与用量统计修复
- **消除 Orchestrator 推理等级滑条宽度抖动**：在 `vendor/effort-slider/upstream-client.js` 中为模型选择器宿主 `.agy-overlay`（排除二级菜单与 `body`）加注 `data-ces-panel-host="1"`，并在 `@layer utilities` 内覆盖 Tailwind v4 `.!w-max`（以 `min(410px, var(--available-width, calc(100vw - 16px)))` 配合宿主 `max-w-80` / `max-w-[410px]` 锁定稳定宽度），在 `vendor/effort-slider/slider-coexist.js` 与 `src/channels/teardown.cjs` 补齐卸载清理，并补充 `test/css-and-layout.test.mjs` 回归测试。
- **修复冷启动 `list-summaries` 竞态与降级态缓存保护**：在 `src/daemon/telemetry-service.mjs` 中为 `renderer_context_replaced` / `rendererCacheOwner` 竞态增加受控重试并在仍失败时如实返回 `ok: false, degraded: true`（降级态不给磁盘缓存误标 `archived: true`）；在 `src/frontend/home-studio-panel.js` 中对降级响应跳过冷缓存修剪、跳过覆盖已有真实用量与错误归档标记，且不锁死刷新冷却窗口，同时补充 `test/telemetry-and-usage.test.mjs` 回归测试。
- **放宽用量缓存条数硬上限**：在 `src/daemon/constants.mjs` 将 `USAGE_CACHE_MAX_PER_SCOPE` 提升至 `4000`、`USAGE_CACHE_MAX_TOTAL_RECORDS` 提升至 `8000`（维持 `4 MiB` 磁盘体积硬预算），并在 `src/runtime/home-studio-storage.js` 将默认 `maxRecords` 提升至 `4000`（维持 `72 KB` `localStorage` 预算），避免活跃 + 归档会话超过 1,200 条时持续淘汰历史记录。

## [1.2.0-oyatsu.7] - 2026-12-20

> **Oyatsu 精选维护版 `v1.2.0-oyatsu.7`**：全面适配 **Antigravity `2.42.0-1`**、完成全仓死代码清理与架构加固、并精选移植上游 **`v1.1.0-beta.6`** 的全部高价值修复（`#448`/PR #461、`#460`/PR #459、`#437`、`#453`/PR #454、分片编译缓存恢复与 `#465`），完整保留本分支精简 12 通道架构与个人定制。

### Antigravity `2.42.0-1` 深度适配与活体兼容性修复
- **共享宿主选择器契约与探针校正**：重构 `src/compat/host-selectors.cjs` 与 `scripts/probe-host-compat.mjs`，修复 `conversationView` 误匹配侧边栏会话行、`mainContentBody` 指向 `[data-main-content-body]`、`composerEditor` 锚定 Lexical 编辑器、`hoverCardPortal` 识别 `[data-hover-card-popup]`、`modelSelectorTrigger` 支持 `menu` 回退，并拆分 `stepPlan` 与 `thinkingTrigger`；修复 `scripts/profile-live-perf.mjs` 在 0 帧样本下误报 `HEALTHY` 的问题。
- **配额新鲜度、作用域与跨账号隔离**：在 `renderer-rpc-adapter.mjs`、`store.mjs`、`quota-guard.mjs`、`telemetry-scope.mjs` 与 `telemetry-cache.mjs` 中完整保留 Redux `fulfilledTimeStamp` / `scope` / `readFailed` / `refreshCapable` 元数据，修正扁平桶冷却与时间戳溢出保护，根治切号与冷缓存下的跨账号配额及远端会话摘要串号问题。
- **v2.42 界面、汉化与 9 大 Vendor 适配**：
  - `host-i18n` 补齐侧边栏 `Projects`/`Conversations`/`Settings` 汉化，修复 React 复用文本节点卸载还原旧文案问题并启用低优先级节流。
  - `thought-translator` 与 `ui-runtime.js` 支持 v2.42 合并工具调用文案（`Preparing tool calls (#)` / `ephemeral-tool-status`，排除 `tool-group-elapsed`），并根治同代重扫饿死与 4ms 并发测试抖动。
  - `prompt-suggester` 与 `ui-runtime.js` 增加对 v2.42 原生预测徽标（`suggested-input-tab-badge`）与 typeahead 菜单的 Tab/Enter 共存保护。
  - 适配 v2.42 `send-button` 发射动画、`running-items-card`、`[data-plugin-theme-wallpaper]` 主页与会话壁纸包裹层、`artifact-pdf-fallback`/`artifact-no-preview` 回退，以及 Linux 原生 sidecar 二进制名 `antigravity-app` 识别。

### 稳定性、安全加固与性能/体积优化
- **归档完整性、安装清单与保数据卸载**：全状态 manifest 恢复前预检完整 SQLite 组与 UUID 一致性；`EXDEV` 跨设备脑目录移动改用同盘隔离重命名并支持失败自动回挂；拆分 watcher 与 plugin 两套独立安装清单杜绝 `style.css` 自删与哈希错配；支持 `--preserve-existing` 字节级无损热同步，并在 `DEFAULT_OBSOLETE_PATHS` 清理 29 个已退役 vendor 孤儿文件；修复降级卸载器 `AG_PRISM_PURGE_DATA=0` 误递归删用户目录。
- **守护进程单实例、通道哈希与渲染循环根治**：引入独占文件锁与生命周期代际守卫消除双启动与关停后定时器/会话/服务泄漏；修复 Windows `getDefaultWindowsAppStoragePath` 导出名错误；修复 Ch13/Ch15 通道哈希错配消除每轮 153 KB 重复注入；消除 Pulse 原生弹窗无限 `MutationObserver → rAF` 重绘循环，并统一共享 Metrics Hub 与跨重注单调请求序号；补齐 Workbench Studio 隔离夹具、日志脱敏、流式响应体限流与 Inline Diff 同步异常重试。
- **死代码清理与体积优化**：删除全仓核验后的冗余/废弃实现（`TranscriptReader`、废弃 Swarm 发现分支、`cleanupObsoletePathsInDir`、`installedAgentExecutable`、重复原子文件实现等），通过 Ch1 共享 packed-data 解码器回收 **~2.56 KB**（`Ch1 auto = 386,583 B`），`Ch15` 与 `telemetry-bar.js` 同步保持充裕预算余量。

### 上游 `v1.1.0-beta.6` 精选移植
- **热自愈版本失配熔断与版本文件延后落盘（`#448` / PR #461）**：在 `src/daemon/session-heal.mjs` 连续 3 次版本失配时自动熔断重注入，并在 `src/platform/install-manifest.cjs` 保持新增依赖优先的同时将 `plugin.json`/`install-manifest.json`/`package.json` 延后至阶段末提交（244/244 中间态与回滚态 ESM 链接验证通过）。
- **桌宠半空抓取恢复与失焦 FX 显存释放（`#460` / PR #459）**：在 `src/frontend/dual-mascot-rig.js` 引入 `flightOwner` 防止半空重抓残留 `ballisticActive`，窗口失焦时抑制星光粒子并释放 FX 画布显存。
- **局域网私有 IPv4 明文 HTTP 模型端点按配置直连（`#437`）**：在 `src/security/net-guard.mjs` 新增 `isLanModelEndpoint()` 并接入 `translator-service.mjs` 与 `suggester-service.mjs`，支持显式开启的私网 HTTP（含 80 端口）直连并自动绕过代理，公网仍强制 HTTPS 与 SSRF 防护。
- **Windows 归档两段式进程过滤（`#453` / PR #454）**：抽离 `sidecars/daemon/archive-win-tasklist.mjs` 并接入 `archive-process-gate.mjs` / `archive-storage-probe.mjs`，避免 `tasklist /V` 卡顿并严格校验 CSV 行。
- **分片编译缓存 stat 纪元与写入确认**：抽离 `src/compiler/bundle-source-stats.cjs`，在 `bundle-cache.cjs` / `bundle-cache-io.cjs` / `channel-orchestrator.mjs` 中保留同步校验期内的 `_selfStatMemo` 并强化分片写入确认与损坏自愈。
- **历史会话双色调权限图标自动恢复（`#465`）**：在 `src/frontend/host-workbench-enhancer.js` 中监听权限触发器与 SVG 重挂并自动补染。

## [1.2.0-oyatsu.6] - 2026-12-16

> **Oyatsu 精选维护版 `v1.2.0-oyatsu.6`**：选择性移植上游 `v1.0.9..v1.1.0-beta.5` 中的高价值修复与 Antigravity `2.40.0 / 2.40.1` 兼容适配，完整保留本分支精简 12 通道架构与全部个人定制。

### 上游高价值修复与 Antigravity 2.40.0 / 2.40.1 适配
- **配额周窗口重置阈值修正（`#443`）**：在 `vendor/pulse-dashboard/sidecars/panel/store.mjs` 的 `fallbackQuotaFromUserStatus` 中，当 `quotaInfo.window` 缺省时依据 `resetTime - now > 6h` 识别为 `weekly` 窗口，避免 6–12 小时内重置的周配额被误判为 `5h`。
- **2.40.0 / 2.40.1 界面与词典适配（`#446`、`#429`、`#419`）**：
  - 在 `src/frontend/style.css` 为 2.40.1 侧栏自动化角标（`sidecar-workspace-overlay`）补全悬停不透明遮底，并在模型选择器文本上补充 `overflow: clip visible` + `line-height: 18px` + `text-box: normal` 修复 `Extra High` 下伸笔画裁切；同时将设置面板专属 `[data-ag-cs-hi-warn]` 样式迁回 Ch9（`src/frontend/settings-panel.js`），保持 `Ch1[auto]` 净缩减。
  - 在 `src/frontend/host-workbench-enhancer.js` 与 `src/runtime/mascot-scroll-yield.js` 中区分 2.40.0+ 顶部「滚动到顶部」与底部「回到底部」按钮，防止点击顶滚钮误触发快速回底或悬停顶滚钮误淡出底部桌宠。
  - 在 `vendor/host-i18n/zh-CN.json` 补齐 `"Instructions and tools"`（`指令与工具`）与 `"Scroll to Top"`（`滚动到顶部`）译词（精确词条 4,806 条）。
- **离线归档活跃父会话子代理豁免（`#417`）**：在 `sidecars/daemon/conversation-archive.mjs` 扫描阶段保护运行中、已排除或近期受保护主会话所属的子代理，避免离线归档误收活跃任务上下文。
- **Omni 辅助预览防劫持 Markdown / Plan Artifact（`PR #430`）**：在 `vendor/omni-viewer/omni-client.js` 的 `extractAuxFileRef` 中优先读取 React Fiber 文件引用，并跳过正文/链接/内联胶囊内的 `[data-file-uri]` / `[data-uri]`，防止文档中嵌套的 `.html` 链接误触发整个 Artifact 面板自动切换为 HTML 预览。
- **Linux 静默自更新 `targetDir` 透传加固（`#354`）**：在 `src/daemon/update-storage-subsystem.mjs`、`sidecars/daemon/update-service.mjs` 与 `src/daemon/linux-release-updater.mjs` 中将当前安装目录 `rootDir` 作为 `--target` 显式透传给 `.tar.gz` 升级安装器。

## [1.2.0-oyatsu.5] - 2026-12-09

> **Oyatsu 精选维护版 `v1.2.0-oyatsu.5`**：修复 Fork 会话（含顶部「Forked from ...」横幅）中「回到底部」按钮（`.agy-scroll-bottom`）与滚动视口向下溢出 29px 并被输入框遮挡错位的问题。

### Fork 会话「回到底部」按钮错位修复（Channel 1 CSS）
- **滚动舞台容器纵向 Flex 布局修正**：在 `src/frontend/style.css` 中将 `[data-testid="conversation-view"] > div.self-stretch.min-h-0` 从块级布局改为纵向 Flex 布局（`display: flex; flex-flow: column`），顶部横幅保持 `flex-shrink: 0`，滚动视口包裹层（`[data-autoscroll-overlay-host]` / `[data-ag-cs-vp-wrap="1"]`）改为 `height: auto; flex: 1` 精确占满剩余高度，彻底消除 Fork 会话下 `h-full` 视口向下溢出 29px 导致 `.agy-scroll-bottom` 沉入输入框后方与底部内容被裁切的问题，零 `:has()`、零通配符 `*`、非 Fork 会话零视觉变化。

## [1.2.0-oyatsu.4] - 2026-12-08

> **Oyatsu 精选维护版 `v1.2.0-oyatsu.4`**：修复 Antigravity v2.38+ 首页「模型配额」因移除 `ls.retrieveUserQuotaSummary` 导致长期降级、缺失周配额并凭空拆出独立 Argon 池的问题；并为首页「模型」标签页新增鼠标悬停预览与点击锁定高亮、其余模型显灰及逐日用量提示词联动功能。

### 首页「模型」标签页交互高亮与显灰（Channel 12）
- **悬停预览 + 点击锁定**：在首页 Studio 面板的「模型」标签页中，未锁定状态下悬停任意模型行即可实时高亮统计图中该模型对应的色段，并将其余色段、未包含该模型的日期柱、总趋势曲线与列表中的其他行统一显灰弱化；点击模型行或直接点击统计图中的对应色段可锁定选中态（支持再次点击、点击图表空白处或按 `Esc` 取消，并支持键盘 `Enter` / `Space` 切换）。
- **逐日模型用量提示联动**：高亮或锁定特定模型时，统计图各日期柱的悬停提示动态切换为「日期 · 模型名: 该模型用量 / 当日总用量」，取消后恢复总量提示；全部通过属性切换在 `runGuardedMut` 中原位完成，零 DOM 重建、明暗主题自适应且不使用高开销 `filter`。
- **模块化拆分与通道预算对齐**：将纯配色分配与模型高亮控制器拆分至 `src/runtime/home-studio-storage.js`，保持 `src/frontend/home-studio-panel.js` 严格低于体积棘轮，并将 `homeStudio`（Ch12）通道预算同步至 `64 KiB`。

### 首页「模型配额」适配 Antigravity v2.38+（Channel 12 & Daemon）
- **直读 Redux `modelQuotaApi` 真实配额池**：在 `vendor/pulse-dashboard/sidecars/panel/renderer-rpc-adapter.mjs` 中提取共用 `findReduxStore()` 并新增 `findReduxQuota()`；当宿主 `activeLs.retrieveUserQuotaSummary` 不存在时，直接只读读取 Redux `modelQuotaApi.queries` 中完整的 5 小时窗口与周配额分组（统一 `Gemini` 池与 `Claude / GPT` 池），与原生遥测弹窗保持 1:1 一致。
- **修复 Proto3 空 `window` 与消除降级幽灵 Argon 池**：修复 `renderer-rpc-adapter.mjs` 与 `metrics.mjs` 将 proto3 默认空串 `window: ""` 误判为显式无效窗口的问题，兼容带空格/限额后缀的窗口名与扁平 `buckets`；移除 `store.mjs` 降级逻辑中将 `Orchestrator (Argon)` 拆成独立 `Gemini (Argon)` 池的旧规则，在 `usage-core.js` 与 `quota-guard.mjs` 中补齐 `neon` / `orchestrator` 与多格式窗口识别。

## [1.2.0-oyatsu.3] - 2026-12-08

> **Oyatsu 精选维护版 `v1.2.0-oyatsu.3`**：完成全应用 13 处隐式状态机的显式有限状态机（Explicit FSM）重构，同步提升交互可靠性（UX）、可维护性（DX）与运行时可观测性（AX）；顺手修复悬浮经典卡片拖出边界误关、壁纸快速切换旧 Blob 竞态覆盖与努力滑块卸载后残留按键响应等隐性缺陷，并在全部 12 通道预算内实现 `Ch1[auto]` 净缩减 61 字节。

### 全应用显式状态机重构（13/13 子系统，UX + DX + AX 协同升级）
- **交互浮层与硬件渲染核心（Ch13 / Ch7 / Ch1）**：
  - **经典遥测浮卡（`telemetry-popover-fusion.js`）**：收敛 32 种原始布尔组合为 7 态显式 FSM（`CLOSED → OPENING → HOVER_OPEN ⇄ PINNED ⇄ DRAGGING → CLOSING → CLOSED` + 终态 `DISPOSED`），修复未钉住悬浮卡片拖动越过边缘时误触发关闭计时器的交互缺陷，并暴露 `data-fsm-state` 与 `getFsmState()`。
  - **WebGL2 物理液柱（`vial-core.js`）**：收敛为 6 态显式 FSM（`INIT → WEBGL_ACTIVE ⇄ WEBGL_SETTLED → CONTEXT_LOST → FALLBACK_2D → DISPOSED`），彻底锁死销毁后迟到调用。
  - **壁纸媒体与 Blob 降级（新增 `vendor/wallpaper/wallpaper-fsm.js` + 重构 `wallpaper-client.js`）**：引入单调代际号 `mediaGen` 与 7 态显式 FSM，根除快速切换壁纸时旧 `getMediaBlob` 异步回写覆盖新壁纸的竞态，同时将 `wallpaper-client.js` 体积缩减 25%。
  - **OffscreenCanvas 波纹/光晕 Worker（`ripple-worker.js`）与 Ch1/Ch10 GPU 渲染器（`home-ripple-host.js`、`conv-aura.js`、`dual-mascot-rig.js`）**：消除 7 个零散通道/渲染布尔标记并暴露统一 `getFsmState()` / `fsmState`，同时使 `Ch1[auto]` 净缩减 61 B。
- **高频交互模块与守护协调器（Ch6 / Ch11 / Ch14 / Ch9 / Ch15 / Ch12 / Ch5 / Ch2 / L3）**：
  - **行内 Diff 预览（`inline-diff-client.js`）**：双层客户端 + 卡片显式 FSM，关闭动画期间重开可精确恢复 `open`/`expanded` 态并拦截过期 RPC。
  - **幽灵提示词建议器（`suggester-client.js`）与推理努力滑块（`upstream-client.js`）**：收敛 `OFF / IDLE / SETTLING / FETCHING / SHOWING_GHOST / DISPOSED` 与 `IDLE / DRAGGING / SNAPPING / DISPOSED`，补齐滑块卸载后按键/指针拦截。
  - **守护进程更新协调器（新增 `src/daemon/repo-update-fsm.mjs` + `repo-update-coordinator.mjs`）**：对齐 `session-fsm.mjs` 架构，引入 9 态显式更新状态机与单调 `checkGen` 防过期检查覆写。
  - **设置面板（`settings-panel.js`）、工作台大纲（`host-workbench-enhancer.js`）、Studio 首页（`home-studio-panel.js`）、思考翻译（`thought-client.js`）与 Omni 预览（`omni-client.js`）**：以统一 `actionFsm`（含软/硬失败 `'error'` 收敛）替代 5 个分散 `*Busy` 布尔锁，并全面接入 `getFsmState()` 与 `data-fsm-state`；新增领域测试套件 `test/explicit-fsms.test.mjs`（9/9 PASS）。

## [1.2.0-oyatsu.2] - 2026-12-08

> **Oyatsu 精选维护版 `v1.2.0-oyatsu.2`**：新增「遥测弹窗样式」双模式切换（默认经典 WebGL2 物理光学玻璃液柱浮卡 / 原生双栏极简融合 + 4 档零 RPC 配额节奏提示，支持设置面板零重启实时切换），升级基于近期真实消耗的滚动配额预估算法，修复从新建会话切入普通对话时 Overview Panel 右侧留白塌陷问题，并将 300Hz 体验红线与可读性防混淆棘轮固化为自动化门禁。

### 遥测弹窗双样式切换与近期消耗配额预估（Channel 9 & Channel 13）
- **新增 `telemetryPopoverStyle` 设置项（默认 `classic`）**：位于设置面板「模块」分组的底栏指标下方（`telemetryModule: 'off'` 时自动置灰），支持四语（中/英/日/德）、Windows C# / macOS Swift 安装器全链路对齐及实时热切换，无需重启。
- **样式一：`classic`（经典 WebGL2 液柱卡片，默认）**：完整还原独立 Shadow DOM 磨砂光学玻璃浮卡（`#ag-prism-pulse-card-portal`）与原版 WebGL2 硼硅玻璃物理液柱引擎（拆分为 `vial-shader.js`、`vial-2d.js`、`vial-core.js`，含 24 节点浅水波动、标题栏拖拽晃液、上升微气泡、`128k / 256k / 384k` 激光刻度及悬停分段高光）。采用底边锚定定位消除首开位置跳动、340ms 悬浮防误触延迟、`@keyframes ag-cc-in` / `ag-cc-out` 丝滑进出动画与关闭后先卸载 `<canvas>` 再释放 WebGL 上下文的零白屏销毁，100% 不触碰宿主原生上下文圆环与弹窗。
- **样式二：`native`（原生双栏极简 + 4 档配额状态徽章）**：保持纯粹双栏 `.ag-pt-row` 键值遥测行（零液柱、零 `/compact`、零额外配额 RPC），并在右侧 `model-quota-panel` 各模型组标题空白处右对齐叠加与经典卡片完全一致的 4 档状态胶囊（`待命` / `充裕` / `偏紧` / `提前耗尽 · 约 X天Y时`，自动适配深/浅色主题对比度）。
- **滚动近期消耗配额预估算法（经典 / 原生共用）**：以 `localStorage['ag_prism_quota_hist_v1']` 记录各组与周期（`5h` / `weekly`）滚动采样点，优先按近期真实消耗斜率与累计速率动态加权、静默期自动回落为 `充裕`、周窗口冷启动结合同组 `5h` 平稳态避免误报，并在预计提前耗尽时给出具体预估剩余时间。

### 修复与工程门禁加固
- **修复切入普通会话时右侧异常留白（Overview Panel `oYd` 失同步自愈）**：针对 Antigravity 宿主从新建会话切入已有对话时外层网格展开但内层面板（`oYd`）延迟挂载/脱节导致主对话偏左的问题，在 `src/frontend/host-workbench-enhancer.js`（Ch15）新增零侵入自愈守护。
- **新增 300Hz 体验红线、防字节混淆棘轮与面向智能体文档精简**：在 `test/gates/performance-fitness.test.mjs` 新增第 29 项门禁（锁死 0 `steps()`、0 `perf-busy/stream-active` 毛玻璃闪屏、0 默认 `win-blur` 冻死、`content-visibility: auto` 严格白名单与 0 全局 `dom-bus characterData`）；在 `test/gates/architecture-fitness.test.mjs` 新增超长单行可读性棘轮；精简冗余/失真的面向智能体文档（`AGENTS.md` 锁定 `<= 2 KiB`）。

## [1.2.0-oyatsu.1] - 2026-12-08

> **Oyatsu 精选维护版 `v1.2.0-oyatsu.1`**：原生融合上游 `v1.0.9-beta.9` 核心遥测外观与底层优化——在 Antigravity v2.38 单一原生上下文/配额弹窗内嵌入 512K 光学玻璃液瓶、一体化三联 KPI 条、临界 `/compact` 胶囊与按模型组零 RPC 配额节奏预测徽章；同时合入上游网络代理、自定义 `baseUrl`、离线归档模块化、防输入框抢焦与桌宠回底让位等高价值改进。

### 原生融合遥测升级（Channel 13）
- **左侧 512K 光学玻璃液瓶（Canvas 2D）**：新增 `vendor/pulse-dashboard/telemetry-popover-fusion.js`，在原生双栏弹窗左侧无缝扩展 108px 光学玻璃液瓶画布（默认展开，读取原生 `Instructions and tools / Conversation` 构成绘制分层波浪液面、玻璃高光与 85% 琥珀虚线阈值，≥85% 自动切换琥珀临界色）。
- **右上角原生标题栏控制与零销毁原地修补**：在原生 `Context Window` 标题栏嵌入上游同款发光圆点「液瓶 / 精简条」切换胶囊（记忆到 `localStorage`）与 ≥85% `/compact` 快捷填充按钮；改用原地 DOM 修补并阻断 `pointerdown`/`mousedown` 冒泡，彻底杜绝原生刷新流式抖动期间吞点击问题。
- **一体化三联 KPI 条与按组配额预测**：将遥测区升级为上游同款一体化三列玻璃条（`速率`｜`首字`｜`缓存`，含缓存断崖分级底色）与 `输出 / 思考`、`子代理分摊` 圆角胶囊；原生 `model-quota-panel` 按模型组标题无侵入叠加四语节奏预测徽章（`配额充裕` / `配速偏紧` / `提前耗尽` + 耗尽倒计时，保持零额外配额 RPC）。
- **切会话瞬时刷新上下文**：切换对话时自动触发 `freshContext: true` 立即同步最新上下文与遥测快照。

### 上游核心修复与体验增强合入（同步至 `origin/main` `v1.0.9-beta.9`）
- **防输入框自动抢焦与桌宠回底让位**：合入 `src/runtime/strict-input-focus.js`（Ch15，默认开启并放行 `/compact` 快捷回焦）与 PR `#297` `src/runtime/mascot-scroll-yield.js`（Ch10，指针悬停 `.agy-scroll-bottom` 时桌宠自动半透明并穿透点击）。
- **网络、代理与模型配置修复**：合入 `proxy-fetch.mjs` 更新器代理支持、`net-guard.mjs` TUN/fake-IP 与跨进程配置锁、`#347` 自定义 AI `baseUrl` 保留原始路由不强拼 `/v1`、`#350` Studio 首页 68px 顶部留白。
- **遥测、归档与运行期性能优化**：合入 `context-resolver.mjs`（`[200K]`/`[1M]` 窗口精度）、`#336` 无工作区本地用量校验与 Swarm 防刷保护、`#335` 手动配额刷新防锁死、`#333` OS 可用内存探测、离线归档 5 项模块化拆分与 macOS/POSIX 救援、`5dad337` 运行期监听器/目标泄漏修复以及 `203ad9d` `ResizeObserver` 布局缓存失效。

## [1.1.0-oyatsu.3] - 2026-12-08

> **Oyatsu 精选维护版 `v1.1.0-oyatsu.3`**：修复 Antigravity 将双单波浪线（`~...~`）误渲染为删除线的 Markdown 解析缺陷，并升级首页 Token 用量书目换算为德国古典哲学与哲学史精选书单（支持点击随机切书）。

### 修复内容
- **根治单波浪线 `~...~` 误触发删除线**：针对 Antigravity 宿主调用 `remark-gfm` 时未传 `{ singleTilde: false }` 导致的 `~20~30`、`~500ms~1s` 等范围/约数表达被错误套上 `<del>` 删除线的问题，新增 `src/runtime/markdown-single-tilde-guard.js` 实施双层无侵入修复——优先在宿主加载阶段为 `remarkGfm` 注入 `{ singleTilde: false }`，并对已挂载窗口提供实时 DOM/HAST 精准回退恢复（严格保留合法双波浪线 `~~...~~` 删除线与代码块/公式内容）。

### 体验增强
- **首页 Token 用量哲学精选书单与点击切书**：在 `src/frontend/usage-core.js` 将首页趣味换算书库替换为 67 部按原著语言文本量实测校准 Token 的哲学经典与学术研究著作（覆盖康德、费希特早中晚期、谢林早中晚期、黑格尔早中晚期、德国古典哲学重要二手研究、欧陆/马哲经典及全集与词典，支持中/英/日/德四语及单本「本/冊」与全集「套/セット」量词区分）；并在 `src/frontend/home-studio-panel.js` 为换算行新增点击/键盘（`Enter`/`Space`）随机切书交互。

## [1.1.0-oyatsu.2] - 2026-12-05

> **Oyatsu 精选维护版 `v1.1.0-oyatsu.2`**：根治热重载与会话切换时底栏遥测条偶发重复渲染及已销毁实例被误复用的问题。

### 修复内容
- **根治底栏遥测条重复渲染**：在 `vendor/pulse-dashboard/telemetry-bar.js` 新增全局代际号自毁守卫（`window.__agPrismTelGen`），旧控制器实例在任意回调发现代际过期即自动清理自身监听、定时器与 DOM；同时在 `mountFooters()` 挂载时强制清除同一 `.agy-composer-footer` 中非当前实例持有的残留 `[data-ag-prism-pulse-bar]` 节点，严格保证单底栏唯一实例。
- **杜绝热重载复用僵尸实例**：`destroy()` 主动清除自身 `window.__agPrismTelemetry` 引用并暴露 `isDestroyed()`，`src/channels/builders-runtime.cjs` 复用通道前增加 `!existing.isDestroyed?.()` 校验，避免守护进程重启交接后遥测条消失或残留。

## [1.1.0-oyatsu.1] - 2026-12-04

> **Oyatsu 精选维护版 `v1.1.0-oyatsu.1`**：面向 Antigravity v2.38+ 的深度原生融合与全面瘦身版本。移除已被宿主覆盖的冗余模块与通道，重构多窗格底栏遥测条与原生双列上下文/用量弹窗，集中合入 18 个上游高价值 PR，并将前端目录与测试体系全面收敛。

### 核心重构与 v2.38 融合
- **全面移除被 Antigravity v2.38 原生覆盖的冗余模块**：下线 Periodic Picker（周期表选模器）、Sidebar Studio、Project Partitions、Swarm i18n、Pulse Vial / 独立胶囊卡片布局及土耳其语等冗余包，仓库净精简 15.5 万行代码，显著降低冷启与注入体积。
- **模型与思考图标原生对齐**：常规模型完全交还 Antigravity v2.38 原生图标（消除两列重复图标与空白占位），仅保留并重绘与新版图标语言一致的 Orchestrator 专属晶体徽章；恢复宿主原生思考状态图标，同时补齐子代理与 `/btw` 旁路对话面板的图标与遥测覆盖。
- **前端源码目录规整**：将全部核心前端运行时模块统一迁入 `src/frontend/`，并同步更新打包、安装器（Windows C# / macOS Swift）与 Channel Registry 映射。

### 遥测与交互优化
- **原生上下文与用量弹窗双列融合**：全新 Shadow DOM 底栏遥测条（`vendor/pulse-dashboard/telemetry-bar.js`）深度融合至宿主原生 `[data-testid="context-usage-indicator"]` 弹窗——左列承载 Context Window + Prism 实时遥测，右列展示 Usage 额度，移除冗余 `/compact` 按钮，并修复冷启动从 `.agy-home` 切入会话时的状态死锁与空快照渲染问题。
- **纯点击开关与对称开关动画**：去除容易与原生 Base UI Popover 打架的悬停弹出机制，回归稳定可靠的点击开关（底栏遥测条采用 `window` 捕获阶段外部按压拦截，点开/点关零闪烁）；修正 `transform-origin` 对齐底部触发锚点，配对 `ag-pt-pop-in`（190ms 浮起）与 `ag-pt-pop-out`（150ms 回落淡出）平滑动画。
- **遥测精度与子代理分摊稳定性提升**：按模型分桶采用近期持续生成速率（过滤短采样异常尖峰）、区分最新与会话均值 TTFT，并对子代理分摊数据进行会话级稳态缓存，避免流式切换期间偶发消失。

### 上游 PR 合入
- **遥测准确度与视觉体验**：合入上游 PR `#249`（全量输出解码速度、5 步滑窗与缓存骤降分级告警）、`#274`（权限模式彩色图标）、`#186`（xterm 终端字体同步）、`#229/#254/#257/#263/#266/#269`（热重载、侧栏与渲染稳定性修复），并主动排除会导致 v2.38 320px 模型菜单溢出的 `#278` 固定宽度规则。
- **跨平台发现与安全隐私加固**：合入上游 PR `#209`（Windows 零 PowerShell 原生 CDP 发现）、`#250/#255/#258/#259/#275/#277/#284`（本地路径与宿主边界防线、防原型污染、会话清理与隐私隔离加固）。

### 架构与测试收敛
- **测试体系收敛（89 → 30 文件）**：将分散的历史波次测试重构合并为 30 个按领域内聚的测试套件，全量 537 项用例与 28 项架构/性能/安全门禁全部绿灯（`style.css <= 202 KB`、`telemetry-bar.js` `27.2 KB < 31 KB`、`Ch1 < 390 KB`、`Biome 0 errors`）。

## [1.0.9-oyatsu.2] - 2026-12-02

> **Oyatsu 精选维护版 `v1.0.9-oyatsu.2`**：修复最大化侧边栏编辑器/预览器后收缩悬浮输入框的胶囊错位与圆角异常，以及多远端 Git 仓库同步错选 `origin` 报错。

### 修复内容
- **修复最大化侧边栏后收缩悬浮输入框胶囊布局与圆角错位**：在 `style.css` 为 `.agy-floating-composer-pill` 补充专用规则，恢复原生 `44px / 22px`（状态栏展开时 `18px`）外框与 `42px / row / 21px`（状态栏展开时 `17px`）横向单行内框，解决 `Ask anything` 与麦克风按钮纵向错位及高度翻倍问题。
- **修复多远端 Git 开发仓库同步报错**：在 `src/daemon/repo-update-coordinator.mjs` 优先读取当前分支追踪的 `branch.<name>.remote` 与 `branch.<name>.merge`，避免 `release/oyatsu` 等分支误向 `origin` 拉取报错；同步补齐 Channel 13 错误边界格式。

## [1.0.9-oyatsu.1] - 2026-12-02

> **Oyatsu 精选维护版 `v1.0.9-oyatsu.1`**（基于上游 `v1.0.9-beta.2`）：同步上游最新全部稳定性、防白屏卡死、SSH/多窗额度隔离与长 PDF 校准修复，保留 Oyatsu 全量自定义体验增强，并新增悬浮滚动条视口裁剪防侵入修复。

### 新增修复
- **修复展开执行/思考步骤时悬浮滚动条侵入输入框与像素宠物区**：在 Channel 15 新增 `src/runtime/overlay-scrollbar-clip.js`，当宿主 `body > [data-testid="overlay-scrollbar"].fixed`（`z-index: 51`）垂直越出所属 `[data-testid="autoscroll-viewport"]` 时，通过动态 `clip-path: inset(...)` 精确裁切至视口边界，同时零误伤侧栏、输入框与弹窗的独立滚动条；单 rAF 节流、空闲 0 轮询、卸载 100% 清理。

### 同步上游 `v1.0.9-beta.2` 与保留特性
- **上游 `v1.0.9-beta.2` 全部更新**：包含大 HTML 文件 Omni 预览防白屏卡死（`#220`）、Windows 归档锁 PID 复用防死锁、SSH/多窗 5h 额度隔离与非活跃分屏胶囊皮肤（`#199/#217/#219`）、长 PDF 多模态上下文用量校准（`#221`）、Windows 原生标题栏覆盖层同步（`#129/#218`）、Chat 模式 MCP 兼容（`#214`）及粘贴图删除键/平滑光标/行内 diff/窄布局/Toast/AutoScroll 等全部修复。
- **完整保留 Oyatsu 定制功能与自动更新**：保留首页仪表盘底栏精修（`#181`）、聊天呼吸灯模式切换（`#167`）、存储归档提醒关闭与模块卡片（`#168`）、输入框底栏指标自定义与 Pulse 卡片三层拖拽排版（`#169/#171`）、设置面板多卡片分组（`#170`）、工作台 XSS 消毒加固以及 `OyatsuSuki/obsidian-prism` Windows/Linux 静默热更新。

## [1.0.9-beta.2] - 2026-12-01

### English Summary

Obsidian Prism `v1.0.9-beta.2` upgrades the Windows release pipeline to **SignPath Foundation `@v3.2` two-step code signing** (test-signing verification pass before production certificate issuance) and lands a focused batch of Class-A stability, crash, telemetry, and UI fixes.

#### Security, Signing & Reliability
- **SignPath Foundation `@v3.2` Two-Step Windows Signing Pipeline**: Upgraded `.github/workflows/release.yml` to pinned `signpath/github-action-submit-signing-request@v3.2` (`github-artifact-id` + `actions/upload-artifact@v7`) with strict two-step signing (`obsidian-prism-watcher.exe` signed first, embedded into the payload, then `obsidian-prism-installer.exe` signed). *(Note: `v1.0.9-beta.2` runs the SignPath `test-signing` verification policy prior to switching to the production SignPath Foundation certificate.)*
- **Fix P0 Omni Large HTML Window Freeze (#220)**: Moved Ch2 Omni auxiliary preview bars and iframes into an isolated `#ag-prism-overlay-portal` layer (zero mutation of React-managed containers), added post-`await` `isConnected` guards, short-circuited subtree `textContent` probes (`<= 12` children), capped automatic HTML/SVG double-iframe preview at `128 KB` (manual preview button above limit), and excluded `commentable-content` in `host-i18n-runtime.js`.
- **Prevent Windows PID-Reuse Archive Lock Deadlock**: Added `archive-lock-guard.mjs` and matching C# Watcher verification (20-minute TTL + `node`/`antigravity`/`agy` process-name check) so stale `.archive-task-active.json` locks can never deadlock when Windows recycles PIDs to unrelated apps.
- **Clear CodeQL Alert #46**: Switched `src/channels/builders-core.cjs` locale serialization to `serializeJsonForEval` (`0 Open` CodeQL alerts).

#### Bug Fixes & Polish
- **SSH / Multi-Window 5h Quota Isolation (#199 / PR #217 + PR #219)**: Isolated metrics routing and quota cooldown per window/account scope (hardened with exported `clearQuota` and preserved 60s `GetUserStatus` TTL throttling), and retained static capsule glass skins on inactive split panes.
- **Accurate Multimodal PDF Context Usage (#221)**: Calibrated non-compacted context usage in `metrics.mjs` via `Math.max(estimatedTokensUsed, chatModel.usage)` so long PDF inputs are no longer underestimated.
- **Windows Native Titlebar Overlay Sync (#129 / PR #218)**: Synced `window.electronNative.setTitleBarOverlay` across theme switches, focus, and DPI resets (pure official API, zero `app.asar` changes, clean teardown).
- **Chat Mode MCP Compatibility (#214)**: Stopped injecting deprecated tool names and dynamic MCP names into `customAgentConfig.toolNames` in Ch3 `sidebar-client.js`.
- **UI, Caret, Scroll & CI Fixes**: Fixed pasted-image remove button `×` replaced by `+` (#224), fixed smooth caret left-shift before quote chips (#210), guarded against AutoScroll residual `min-height` bottom blackouts (PR #215), fixed 4px filename clipping on merged inline-diff chips (PR #222), fixed narrow-layout model selector icon alignment (PR #226), fixed bottom-right toast stacking gaps (PR #227), and fixed cross-day CI drift in `home-studio-storage-budget.test.mjs` (PR #228).

---

### 中文更新摘要

`v1.0.9-beta.2` 正式接入 **SignPath Foundation `@v3.2` 两步双签流水线**（先跑通测试证书策略验证，验收通过后切换正式开源签名证书），并集中合入一批纯 A 类防卡死、遥测与界面修复：

- **SignPath `@v3.2` 两步双签上线**：升级 `release.yml` 至锁定 40 位 SHA 的 `@v3.2` + `github-artifact-id` 模式，严格先签 `watcher.exe`、再嵌包签 `installer.exe`（本版使用 `test-signing` 测试策略跑通验证，下一步切换正式证书）。
- **根治 P0 大型 `.html` 触发整窗白屏卡死（`#220`）**：将 Omni 辅助工具条与 iframe 迁出 React 托管容器改走独立 `#ag-prism-overlay-portal`、补齐 `await` 后 `isConnected` 守卫、短路大子树 `textContent` 扫描、对 `> 128 KB` HTML/SVG 关闭自动双层 iframe 改手动按钮，并在 `host-i18n` 豁免 `commentable-content`。
- **归档锁防 Windows PID 复用永久死锁 & 清零 CodeQL `#46`**：新增 20 分钟 TTL 与进程名校验（同步更新 C# Watcher），根治重启后 PID 被无关软件复用导致清理按钮卡死；`builders-core.cjs` 改用 `serializeJsonForEval` 恢复 CodeQL `0 Open`。
- **多窗/SSH 5h 额度隔离与长 PDF 上下文校准（`#199/#217/#219/#221`）**：加固吸收窗口/账号级额度隔离（补齐 `clearQuota` 导出并守住 60s RPC 节流）、非活跃分屏保留胶囊皮肤、多模态 PDF 上下文用量不再低估 5 倍。
- **多项高感知小 Bug 一并修齐**：官方 `setTitleBarOverlay` 同步修复 Windows 标题栏白块（`#129/#218`）、Chat 模式勾选 MCP 报错（`#214`）、粘贴图片移除按钮 `×` 变 `+`（`#224`）、引用后平滑光标左偏（`#210`）、AutoScroll 残留底部黑屏（`#215`）、行内 diff 文件名 4px 裁剪（`#222`）、窄布局模型图标居中（`#226`）、Toast 堆叠空框（`#227`）及跨日测试必红（`#228`）。

## [1.0.9-beta.1] - 2026-11-29

> **Pre-release Beta Train (`v1.0.9-beta.1`)**: First batched Beta release of the `v1.0.9` transition cycle. Fixes Turkish host localization settings mounting ([#207](https://github.com/RMvdesi/obsidian-prism/issues/207)), hardens Windows sidecar offline archive fast-fail & cross-platform CI parity ([PR #206](https://github.com/RMvdesi/obsidian-prism/pull/206)), and publishes the `v1.0.9` construction freeze zones & `Ch18+` reserved channel table (`docs/ROADMAP.md`). **`v1.0.8` remains the active Stable release**; this pre-release does **not** ship an AGY Dock `.zip` package (stable releases only).
>
> **预发布 Beta 班车（`v1.0.9-beta.1`）**：`v1.0.9` 架构转轨周期首趟 Beta 班车。根治土耳其语宿主本地化设置面板不挂载问题（[#207](https://github.com/RMvdesi/obsidian-prism/issues/207)），加固 Windows sidecar 无 Watcher 离线归档快速失败与跨平台 CI 一致性（[PR #206](https://github.com/RMvdesi/obsidian-prism/pull/206)），并上线 `docs/ROADMAP.md` 施工冻结区与 `Ch18+` 通道预留表。**`v1.0.8` 仍为当前最新正式版**；按发版铁律，Beta 预发布版不构建 AGY Dock 托管 `.zip` 包。

### Fixes & Cross-Platform Hardening / 缺陷修复与跨平台加固

- **Turkish Host Localization Settings Mount Fix ([#207](https://github.com/RMvdesi/obsidian-prism/issues/207), thanks [@ColorTR](https://github.com/ColorTR))**:
  - Adds `'Görünüm'` to `settings-panel.js` `targetTitles` and stamps a stable, locale-agnostic `data-prism-anchor="appearance"` attribute in `vendor/host-i18n/host-i18n-runtime.js` when translating the host Appearance heading (cleaned up symmetrically on rollback/teardown, while keeping `host-i18n-runtime.js` within its monolith ratchet via `isFn` helper extraction), with regression coverage in `test/host-i18n.test.mjs` and `test/thought-and-settings.test.mjs`.
  - **土耳其语宿主本地化设置面板挂载双保险根治（#207，致谢 @ColorTR）**：为 `settings-panel.js` 补全 `'Görünüm'` 标题匹配，并在 `vendor/host-i18n/host-i18n-runtime.js` 翻译 Appearance 标题时写入与语种无关的稳定锚点 `data-prism-anchor="appearance"`（回退与卸载时自动清除），同时补充回归单测。
- **Windows Sidecar Archive Guard & Cross-Platform CI Parity ([PR #206](https://github.com/RMvdesi/obsidian-prism/pull/206), thanks [@Kaankrby](https://github.com/Kaankrby))**:
  - Adds `isWindowsHostSidecarJobObject()` in `src/daemon/storage-guard-actions.mjs` using `path.win32.basename` for identical behavior across Linux, macOS, and Windows CI runners; fails fast with `WATCHER_REQUIRED_WIN32_SIDECAR` (`watcherRequired: true` across `storage-guard-actions.mjs` / `storage-guard-coordinator.mjs`) and 9-locale guidance in `src/utils/service-messages-storage.cjs` whenever a Windows host sidecar lacks an external out-of-job `obsidian-prism-watcher.exe` (`test/storage-archive-workbench.test.mjs`).
  - Also includes daemon & AGY Dock cross-platform `execPath` basename and POSIX symlink CLI entrypoint hardening.
  - **Windows Sidecar 无 Watcher 快速失败与跨平台加固（PR #206，致谢 @Kaankrby）**：新增 `isWindowsHostSidecarJobObject()`（采用 `path.win32.basename` 保证三端 CI 行为一致），在无独立外部 Watcher 时快速失败返回 `WATCHER_REQUIRED_WIN32_SIDECAR`、透传 `watcherRequired` 并补齐 9 语种本地化引导，同步包含 daemon 与 AGY Dock 跨平台入口加固。

### Roadmap, Freeze Zones & Community Governance / 路线图、冻结区与社区治理

- **`v1.0.9` Construction Freeze Zones & `Ch18+` Slot Registry (`docs/ROADMAP.md` · [Discussions #205](https://github.com/RMvdesi/obsidian-prism/discussions/205))**:
  - Establishes the `v1.0.9` transition charter ("architecture realignment + honoring pre-`v1.0.8` scheduled backlog PRs" under default-off + hideable tab rules); freezes new features in legacy `settings-panel.js` (`Ch9`, critical bug fixes only) ahead of the unified right-hand Prism Sidebar Dock (`prismDock`); documents Wallpaper (`Ch7`) sidebar consolidation and future official DLC decoupling for heavy themes & the 3D periodic picker; locks `Ch18–Ch22+` reserved slots; and updates Issue/PR templates plus [`docs/CONTRIBUTORS.md`](./docs/CONTRIBUTORS.md).
  - **上线 `v1.0.9` 施工冻结区与 `Ch18+` 预留表（`docs/ROADMAP.md` · Discussions #205）**：确立 `v1.0.9`“架构转轨 + 守诺清旧账”周期定位，宣布旧版 `settings-panel.js`（`Ch9`）进入功能冻结（仅收关键修复），推进右侧统一可隐藏棱镜设置栏、Wallpaper 转正与重型主题/3D 周期表 DLC 剥离，公开锁定 `Ch18–Ch22+` 通道槽位并同步更新模板与贡献者致谢表。

## [1.0.8] - 2026-11-29

> **Obsidian Prism `v1.0.8` (Stable)** consolidates all `v1.0.8-beta.1` through `v1.0.8-beta.6` milestones together with final release stabilization: a **default pure-DOM 2D Flat Periodic Model Picker (`Ch8`, -80%+ payload, 0 resident WebGL2) with selectable 3D Keyboard Mode**, **full-stack Class-A 300Hz zero-degradation performance engineering & tiered `localStorage` (`1.44 MB -> 68.7 KB`) + IndexedDB storage**, **microkernel architecture (17 on-demand channels `Ch2–Ch17`, `Ch1 < 390 KB`)**, **9 first-class UI languages with English-primary docs & language hot-switch sync**, **AGY Dock managed plugin packaging (`rmvdesi.obsidian-prism-v1.0.8.zip`)**, **4-layer zero-risk `language_server` memory governance**, **native Linux support**, **four-species pixel companions & 3D Parallax Obsidian Star Tavern Pixel Stage**, **Antigravity `v2.34–v2.36` compatibility**, **10.5x faster Kaspersky-clean installers**, and **35+ absorbed community PRs**.
>
> **Obsidian Prism `v1.0.8` 正式版**汇总 `v1.0.8-beta.1` 至 `v1.0.8-beta.6` 全部能力与发版收口打磨：默认启用 **纯 DOM 2D 扁平元素周期表模型选择器（`Ch8` 载荷降幅超 80%、0 常驻 WebGL2）并保留可选 3D 机械键盘模式**、**全链路 A 类 300Hz 无损性能根治与 `localStorage`（`1.44 MB -> 68.7 KB`）+ IndexedDB 分级存储**、**声明式微内核架构（`Ch2–Ch17` 17 条按需通道，`Ch1 < 390 KB`）**、**英文主站点与全栈 9 语种补齐及语言热切换同步**、**AGY Dock 官方托管插件包（`rmvdesi.obsidian-prism-v1.0.8.zip`）**、**4 层零风控 `language_server` 内存治理**、**完整 Linux 原生支持**、**四物种像素桌宠与 3D 视差黑曜石星辰酒馆像素舞台**、**Antigravity `v2.34–v2.36` 全方位兼容**、**卡巴斯基零误报 10.5x 安装提速**，以及 **35+ 项社区 PR 深度融合与安全加固**。
>
> **Design Provenance & License Notice / 3D 元素周期表协议归属说明**：The Channel 8 3D periodic-table model picker integrated in this release originates from the author's separate design study repository **[RMvdesi/prism-periodic-console](https://github.com/RMvdesi/prism-periodic-console)** (`All Rights Reserved`) and is implemented and released here by the original author under `obsidian-prism`'s **GPL-3.0** license.
> *本版包含基于原作者另一仓库 [RMvdesi/prism-periodic-console](https://github.com/RMvdesi/prism-periodic-console)（该设计稿仓库采用 `All Rights Reserved`）视觉与交互方案在本仓库独立集成实现的 Channel 8 元素周期表模块，并按 `obsidian-prism` 的 **GPL-3.0** 协议开源发布。*

### Upgrade & Installation Notes / 升级与安装温馨提示

- **Seamless Upgrade from `v1.0.7` or `v1.0.8-beta.1 ~ beta.6`**: Standalone installer users can upgrade seamlessly via in-app update or by running the new `v1.0.8` installer directly over the existing installation—your `config.json`, `custom.css`, `wallpapers/`, `project-partitions.json`, and telemetry archives are strictly preserved.
  - **独立安装包用户**：从 `v1.0.7` 或 `v1.0.8-beta.1 ~ beta.6` 可通过设置面板自动/一键升级或直接运行新版安装包覆盖升级，所有用户配置、自定义样式、壁纸与归档账本均完整保留。
- **Git Source Users**: Run `git pull --ff-only` (or click Sync in **Settings → About**) and **restart Antigravity once** so the updated `v1.0.8` background daemon and `src/**` modules take over cleanly (the daemon also includes hot-upgrade ESM drift detection and graceful self-restart, [#187](https://github.com/RMvdesi/obsidian-prism/issues/187) / [PR #194](https://github.com/RMvdesi/obsidian-prism/pull/194)).
  - **Git 源码安装用户**：执行 `git pull`（或在设置页点击同步）后**重启一次 Antigravity** 即可让新版后台守护进程与全量模块平滑接管（内置热升级 ESM 漂移自检测与优雅自启重启）。
- **Zero-`.exe` CLI Alternative & AGY Dock Package**: For strict endpoint antivirus environments (e.g., Kaspersky), skip the C# `.exe` installer and deploy directly from source with zero binaries via `npm run install:plugin` (`node tools/install-plugin.cjs --install`, Node.js >= 22 required). Managed AGY Dock users can install `rmvdesi.obsidian-prism-v1.0.8.zip` directly from Release assets.
  - **免 `.exe` CLI 安装与 AGY Dock 插件包**：在严格杀软环境下可跳过 `.exe` 安装包，直接使用 `npm run install:plugin`（`node tools/install-plugin.cjs --install`，零二进制、需 Node.js >= 22）；AGY Dock 托管用户可直接使用本版 Release 附件 `rmvdesi.obsidian-prism-v1.0.8.zip`。

### 2D Flat Periodic Model Picker (Default) & 3D Keyboard Mode (`Ch8`) / 默认 2D 扁平元素周期表与可选 3D 模式

- **Default Pure-DOM 2D Flat Periodic Model Picker ([#191](https://github.com/RMvdesi/obsidian-prism/issues/191))**:
  - Expands `periodicModelPicker` to a tri-state setting (`"standard" | "keyboard3d" | "off"`, defaulting to `"standard"` with backward-compatible legacy alias migration across `schema.cjs`, `ui-runtime.js`, `settings-panel.js`, `CdpClient.cs`, and `CdpClient.swift`).
  - Splits Channel 8 conditional bundling with an independent `periodicPicker2d` disk-cache slot: the default **2D Flat Periodic Picker** reduces Ch8 payload by **>80%** (`~160 KB vs ~831 KB`), spawns **0 resident WebGL2 contexts**, **0 AudioContexts**, and **0 continuous `rAF` loops**, while preserving live Orchestrator sub-model badges ([PR #157](https://github.com/RMvdesi/obsidian-prism/pull/157)), dynamic model visibility, native effort-slider click passthrough, composer top prism reflection mirroring, paired drawer transitions, 4-tier `motionLevel` linkage, obsidian mist tray, and astrolabe hover spotlight. Switch back to **3D Keyboard Mode** (`keyboard3d`) anytime in Settings with symmetric hot-switch teardown.
  - **默认 2D 扁平元素周期表（#191）**：将 `periodicModelPicker` 升级为三态（`standard | keyboard3d | off`，默认 `standard` 2D 扁平版并三端同步）；`Ch8` 按需分包使载荷锐减 **80%+**（0 常驻 WebGL2 / 0 AudioContext / 0 持续 rAF），保留实时 Orchestrator 徽标（PR #157）、4 档 `motionLevel` 联动、星盘悬停光斑、黑曜雾面托盘与冷启动点击穿透，并支持随时热切回 **3D 机械键盘模式**。

### 300Hz Zero-Degradation Performance & Tiered Storage (`Wave P3` + Class-A) / 300Hz 无损性能根治与分级存储

- **Zero-Reflow Hot Paths & Runtime Bus Zero-Amplification ([#151](https://github.com/RMvdesi/obsidian-prism/issues/151) · [#189](https://github.com/RMvdesi/obsidian-prism/issues/189) · [PR #120](https://github.com/RMvdesi/obsidian-prism/pull/120) · [PR #126](https://github.com/RMvdesi/obsidian-prism/pull/126) · [PR #127](https://github.com/RMvdesi/obsidian-prism/pull/127) · [PR #130](https://github.com/RMvdesi/obsidian-prism/pull/130) · [PR #138](https://github.com/RMvdesi/obsidian-prism/pull/138) · [PR #153](https://github.com/RMvdesi/obsidian-prism/pull/153) · [PR #180](https://github.com/RMvdesi/obsidian-prism/pull/180) · [PR #182](https://github.com/RMvdesi/obsidian-prism/pull/182) · [PR #188](https://github.com/RMvdesi/obsidian-prism/pull/188) · [PR #192](https://github.com/RMvdesi/obsidian-prism/pull/192) · [PR #193](https://github.com/RMvdesi/obsidian-prism/pull/193))**:
  - **Full Class-A 300Hz Engineering**: Keeps frosted glass (`backdrop-filter`), smooth GPU animations, and dual-screen background run indicators intact in default `balanced`/`quality` tiers, while lifting live mouse-sweep responsiveness from `92.7 fps (max 220.0ms)` to **`300.0 fps (max 3.6ms, 0% >4ms, 0 LongTasks)`** (Renderer CPU -69%, GPU -63%).
  - **Zero Runtime `:has()` / `universal-via-:is` / `*` Selectors**: Expands top-level `:is()` selectors at compile time (`230 → 0` `universal-via-:is`, `-85.93%` universal rules, `-58%–63%` `RecalcStyle`), eliminates all 15 `:has()` and 4 residual `*` selectors, decouples `win-blur` / `resizing` CSS gates to `data-ag-cs-blur-p` (eco-only) & direct leaf `[data-ag-cs-rz="1"]` (eliminating `35–88ms` full-page recalcs, [#189](https://github.com/RMvdesi/obsidian-prism/issues/189) / [PR #193](https://github.com/RMvdesi/obsidian-prism/pull/193)), isolates `overview-panel` `backdrop-filter` onto static `::before`, and removes residual whole-turn / `<pre>` `content-visibility: auto` outside the bottom 16 turns.
  - **Hot-Path Micro-Optimizations & Quiet-Idle Pruning**: Eliminates `84–111ms` hover long frames in `host-i18n-runtime.js`; isolates overlay menus in `#ag-prism-overlay-portal` (fixing `156ms` `<body>` invalidation); adds zero-regex `sse-delta-scanner.mjs` with `56ms` coalescing and `noThink` rejection cache ([PR #130](https://github.com/RMvdesi/obsidian-prism/pull/130)); tunes WebGL2/Canvas (`OffscreenCanvas` `ripple-worker.js`, `lmix()` + 3-channel TPDF anti-banding shader [PR #167](https://github.com/RMvdesi/obsidian-prism/pull/167), `TANH_LUT`, gradient caches, `0.5x` conv glow, `.cancel()` `opacity: 0.04` switch fix); prunes `dual-mascot-rig.js` quiet-sleep 10Hz evals with 0ms event wake-up; throttles `omni-client` `>=256` highlight pruning; and adds `dom-bus.replayRecords()` + `compile-cache-guard.mjs`.
  - **全栈 300Hz 无损性能优化**：默认档完整保留毛玻璃与 GPU 丝滑动画及双屏运行圈；鼠标扫过帧率从 `92.7 → 300.0 fps`（最大帧时 `220.0ms → 3.6ms`）；编译期展开顶层 `:is()`（`230 → 0`）、全仓清零 `:has()` 与 `*` 通用选择器、解耦 `win-blur` / `resizing` 根属性消除 `35–88ms` 重算（#189/PR #193）、消除 `host-i18n` `84–111ms` 悬停长帧、落地 WebGL2 `OffscreenCanvas` Worker 与线性光消色带（PR #167）、零正则同步 SSE 扫描器（PR #130）、`dual-mascot` 静默 10Hz 剪枝与 `0ms` 唤醒，以及版本化 RPC 缓存（`49 KB → 283 B`）。
- **Home Studio Tiered `localStorage` (`1.44 MB → 68.7 KB`) + IndexedDB Persistence**:
  - Extracts `src/runtime/home-studio-storage.js` implementing 6-tier `localStorage` compaction (`<= 72,000 chars / <80 KB`, cutting `1.44 MB → 68.7 KB`) + lossless `_cold` buckets + async **IndexedDB** full-ledger persistence and cold-start hydration + `cacheDirty` write guard, preserving 100% of [#40](https://github.com/RMvdesi/obsidian-prism/issues/40) historical/archived session token totals while keeping `Ch12` within `57,344 B`.
  - **Home Studio `localStorage` 分级瘦身 + IndexedDB**：将 `localStorage` 从 `1.44 MB` 压降至 `68.7 KB`（6 级压缩 + 无损冷桶），全量历史账本异步落盘 **IndexedDB** 并冷启动水合，100% 保留已删除/归档会话真实 Token 统计（#40）。
- **Low-End Hardware Auto-Adaptation & 60Hz VSync Calibration ([#95](https://github.com/RMvdesi/obsidian-prism/issues/95) · [#123](https://github.com/RMvdesi/obsidian-prism/issues/123) · [PR #126](https://github.com/RMvdesi/obsidian-prism/pull/126))**:
  - Adds read-only zero-AV-risk hardware detection across JS / Windows C# / macOS Swift to auto-select `performance` mode on low-end devices, plus 3-tier `performanceMode` (`balanced` / `performance` / `quality`) and 60Hz VSync frame calibration.
  - **低配自适应与 60Hz VSync 校准**：三端零风控只读硬件探测自动匹配省电档，新增三档 `performanceMode` 并修复 60Hz 半帧与 2D 降级 CPU 尖峰。

### Microkernel Architecture, AGY Dock Packaging & 17 On-Demand Channels / 微内核架构、AGY Dock 市场包与 17 按需通道

- **Layered Microkernel (`src/`) & 17 On-Demand Channels (`Ch2–Ch17`, `Ch1 < 390 KB`)**:
  - Decomposes `cdp.js` and `sidecars/daemon/main.mjs` into an acyclic `src/{config,utils,cdp,compat,compiler,channels,platform,runtime,security,daemon}` hierarchy with explicit `session-fsm.mjs` state machine, `host-selectors.cjs`, compile-time CSS flattening, and `src/utils/sync-manifest.cjs` (`src/**` completeness fix for online Git upgrades, [#134](https://github.com/RMvdesi/obsidian-prism/issues/134) / [PR #137](https://github.com/RMvdesi/obsidian-prism/pull/137)).
  - Registers all **17 on-demand channels (`Ch2–Ch17`)** in `src/channels/registry.cjs` (`0 B` compiled/injected/resident when off), including offloading `crystal-prism-core.js` to **Channel 14** (`effortSlider`) and keeping Channel 1 well below the `390,000 B` budget (`~378 KB`).
  - **声明式微内核与 17 按需通道**：完成 `src/` 单向无环分层与 `session-fsm.mjs` 状态机重构，统一 17 条按需通道注册（关闭态 0 编译/0 注入/0 内存）、迁移 `crystal-prism-core` 至 Ch14、修复老版 Git 在线升级漏拷 `src/**`（#134/PR #137），`Ch1` 主包体积压至 `~378 KB`。
- **AGY Dock Managed Plugin Package (`rmvdesi.obsidian-prism-v1.0.8.zip`)**:
  - Adds `scripts/agy-dock-entry.mjs`, `scripts/build-agy-dock-zip.mjs`, `test/agy-dock-zip.test.mjs`, and Release CI integration so stable releases automatically build, checksum (`SHA256SUMS.txt`), and publish `rmvdesi.obsidian-prism-v1.0.8.zip` for AGY Dock with zero host-shortcut modification, zero relaunch prompts, and clean `--daemon` / `--stop` lifecycle isolation.
  - **AGY Dock 官方市场插件包**：正式版自动构建并附带 SHA-256 校验发布 `rmvdesi.obsidian-prism-v1.0.8.zip`，提供完全由 AGY Dock 托管的 `--daemon` / `--stop` 隔离生命周期。
- **Sidebar Project Partitions (`Ch17 projectPartitions`, [PR #113](https://github.com/RMvdesi/obsidian-prism/pull/113))**:
  - Opt-in on-demand module (`0 B` when off) adding a 3-level project partition hierarchy with custom partition CRUD, native project menu integration, `project-partitions.json` atomic cross-restart persistence, and prototype-safe `Object.create(null)` hardening.
  - **侧栏三级项目分区（Ch17 `projectPartitions`，PR #113）**：默认关闭 0 开销，开启后支持自定义项目分区管理、原生菜单归类与跨重启原子持久化。

### Internationalization (English Home + 9 First-Class Locales) / 全面国际化（英文主场 + 全栈 9 语种）

- **English Primary Home & Full 9-Locale Completeness (`en`, `zh-CN`, `zh-TW`, `ja`, `ko`, `es`, `fr`, `de`, `tr`)**:
  - Promotes `README.md` to English primary home (with [`docs/README.zh-CN.md`](./docs/README.zh-CN.md) for Simplified Chinese) and bilingualizes community governance docs.
  - Adds **Turkish (`tr`)** as the 9th first-class locale ([PR #117](https://github.com/RMvdesi/obsidian-prism/pull/117), including `vendor/host-i18n/tr.json` with 4,763 exact + 406 patterns and `swarm-tr.json`) and completes **9-locale coverage** across all frontend UI modules (`P0-1~P1-6`), backend services, daemon guards, archive CLI, and installer self-check summary (`0` CJK characters in non-CJK locales).
  - Fixes Ch8 3D single-locale slice invalidation and aligns `Ch3/Ch8` `cfgSig` on live language hot-switching, alongside `0ms` v2.35/v2.36 tool-step localization, Base UI portal zero-flash sidebar localization ([PR #133](https://github.com/RMvdesi/obsidian-prism/pull/133)), scoped model-panel localization ([PR #145](https://github.com/RMvdesi/obsidian-prism/pull/145)), Swarm OOPIF pure-CDP localization ([#18](https://github.com/RMvdesi/obsidian-prism/issues/18)), and reversible native-English restoration.
  - **英文主站点与全 9 语种补齐/热切修复**：`README.md` 升级为英文主页（双语文档联动）；接入第 9 语种土耳其语（PR #117）并完成前端 UI、后台守护、归档 CLI 与安装自检全 9 语覆盖（非 CJK 零汉字）；修复 Ch8 3D 单语切片失效与 Ch3/Ch8 语言热切换 `cfgSig` 对齐；集成 0ms 工具步骤条与侧栏/Swarm 面板无损按需本地化。

### New Features, Visuals & Thought Translation / 新功能、桌面舞台、壁纸与思考翻译

- **Four-Species Pixel Companions, 11 Day/Night Habitat Props & 3D Parallax Obsidian Star Tavern Pixel Stage ([#109](https://github.com/RMvdesi/obsidian-prism/issues/109) · [#162](https://github.com/RMvdesi/obsidian-prism/issues/162) · [#175](https://github.com/RMvdesi/obsidian-prism/issues/175) · [PR #45](https://github.com/RMvdesi/obsidian-prism/pull/45) · [PR #111](https://github.com/RMvdesi/obsidian-prism/pull/111) · [PR #114](https://github.com/RMvdesi/obsidian-prism/pull/114) · [PR #152](https://github.com/RMvdesi/obsidian-prism/pull/152) · [PR #163](https://github.com/RMvdesi/obsidian-prism/pull/163) · [PR #178](https://github.com/RMvdesi/obsidian-prism/pull/178))**:
  - Adds **GPT White Dragon** & **DeepSeek Blue Whale** mascots, 11 day/night pixel habitat props with 3-layer zero-rAF GPU ambient lighting, and an on-demand WebGL2 **3D Parallax Obsidian Star Tavern Pixel Stage** in Channel 9 (`0x0` + context reclaim when closed); fixes mini-crab stacking/sprints, closed-eye `loaf`/`sleep` resting, click-to-wake, continuous typing write animation, and spatial home top-toolbar runway avoidance.
  - **四物种像素桌宠、11 款昼夜摆件与 3D 视差黑曜石星辰酒馆像素舞台**：新增白龙与蓝鲸桌宠、三层 GPU 环境光摆件及 Channel 9 按需星辰酒馆舞台，修复迷你蟹叠高与唤醒、长按打字书写与首页空间跑道避让。
- **Multi-Pane Split View, Conversation Matrix Ripple (`convRipple`), `homeGlow` Toggle, Custom Fonts & `ignoreReducedMotion` ([#62](https://github.com/RMvdesi/obsidian-prism/issues/62) · [#63](https://github.com/RMvdesi/obsidian-prism/issues/63) · [#98](https://github.com/RMvdesi/obsidian-prism/issues/98) · [#101](https://github.com/RMvdesi/obsidian-prism/issues/101) · [#149](https://github.com/RMvdesi/obsidian-prism/issues/149))**:
  - Full Split View support (1px sashes, per-pane telemetry/rim/effort/picker/thought-badge isolation, shared WebGL2 `convRipple` 4-tier backdrop); decouples standalone `homeGlow` toggle across all 56 `CONFIG_SCHEMA` keys and native clients; adds custom chat/code fonts (dropping `.xterm` `!important` overrides so built-in terminal box-drawing grid alignment stays intact, [#200](https://github.com/RMvdesi/obsidian-prism/issues/200)) and `ignoreReducedMotion`.
  - **多分屏隔离、对话页字符波纹、`homeGlow` 拆开关、自定义字体与 `ignoreReducedMotion`**：全面适配多栏分屏；解耦 `homeGlow` 与波纹开关；新增对话/代码自定义字体（移除 `.xterm` `!important` 覆写修复终端框线错位 #200）与忽略系统减少动画开关。
- **Video Wallpaper 403 Fix & `convOverlay` Scrim Slider ([#59](https://github.com/RMvdesi/obsidian-prism/issues/59) · [#165](https://github.com/RMvdesi/obsidian-prism/issues/165)) · Thought Translation & Prompt Suggester (`Ch11`) ([#184](https://github.com/RMvdesi/obsidian-prism/issues/184) · [PR #42](https://github.com/RMvdesi/obsidian-prism/pull/42) · [PR #88](https://github.com/RMvdesi/obsidian-prism/pull/88) · [PR #119](https://github.com/RMvdesi/obsidian-prism/pull/119) · [PR #139](https://github.com/RMvdesi/obsidian-prism/pull/139) · [PR #156](https://github.com/RMvdesi/obsidian-prism/pull/156))**:
  - Fixes dynamic MP4 video wallpaper 403 on `no-cors` `Sec-Fetch-Dest: video|image` while preserving loopback `Host` & 256-bit token checks; adds `convOverlay` (`0%..100%`) scrim slider; adds Google GTX ⇄ Bing dual-live free MT with UTF-16 surrogate-safe chunking, GPT-5/o-series `max_completion_tokens`, concise 9-locale English tool-summary prompts, `dirtyStyle` preset persistence, `scanTimer` bus deadlock fix + `4ms` slicing + `#184` v2.36.0 collapsed-thought 9-locale notice; adds Channel 11 Prompt Suggester (Beta) and dark horizon `prism`/`neon` aura presets ([PR #74](https://github.com/RMvdesi/obsidian-prism/pull/74)).
  - **视频壁纸 403 根治与蒙版滑块、双活思考翻译与 `Ch11`**：修复视频壁纸 403 并新增 `0%..100%` `convOverlay`；思考翻译落地 Google⇄Bing 双活、UTF-16 安全分块、GPT-5 适配、`scanTimer` 死锁修复与 `v2.36.0` 折叠提示（#184）。
- **Quota Cards, 47-Key Settings Export/Import Sync, Inline Diff & Sidebar Polish ([#146](https://github.com/RMvdesi/obsidian-prism/issues/146) · [#176](https://github.com/RMvdesi/obsidian-prism/issues/176) · [#196](https://github.com/RMvdesi/obsidian-prism/issues/196) · [PR #115](https://github.com/RMvdesi/obsidian-prism/pull/115) · [PR #172](https://github.com/RMvdesi/obsidian-prism/pull/172) · [PR #183](https://github.com/RMvdesi/obsidian-prism/pull/183) · [PR #197](https://github.com/RMvdesi/obsidian-prism/pull/197) · [PR #198](https://github.com/RMvdesi/obsidian-prism/pull/198))**:
  - Adds compact 5h/weekly quota chips, recalibrated `750px` `tok/s` breakpoints (#146), structured quota-pool classification (#176), 1:1 47-key settings export/import parity with live `settings-ext-beta4` sync (#196/PR #197), scroll-position stability on conversation enter & work-detail expand (PR #172), selected vs background running sidebar row hierarchy (PR #183), and inline-diff single-scrollbar / 28px thumb / `.bleed-contain` gutter / `L<line>` hunk anchor polish (PR #198).
  - **配额卡片、47 键导入导出对齐、行内对比与侧栏精修**：5h/周配额卡、750px `tok/s` 校准、47 键全量同步、进会话位置稳定（PR #172）、选中/后台运行行层级（PR #183）及行内 Diff 单滚动条与 `L<line>` 锚点（PR #198）。

### Memory Governance, Cross-Platform Installers & Security Hardening / 内存治理、跨平台安装与安全加固

- **4-Layer `language_server` Memory Governance & Storage Workbench ([#40](https://github.com/RMvdesi/obsidian-prism/issues/40) · [#47](https://github.com/RMvdesi/obsidian-prism/issues/47) · [PR #41](https://github.com/RMvdesi/obsidian-prism/pull/41) · [PR #48](https://github.com/RMvdesi/obsidian-prism/pull/48) · [PR #56](https://github.com/RMvdesi/obsidian-prism/pull/56) · [PR #66](https://github.com/RMvdesi/obsidian-prism/pull/66) · [PR #177](https://github.com/RMvdesi/obsidian-prism/pull/177))**:
  - Adds idle-only Storage Guard banner (with `nothing-archivable` suppression, PR #177), optional exit subagent auto-archiving, optional `GOMEMLIMIT`, About-sheet Storage Details & Lossless Archive Workbench (Top-5 ranking, multi-batch restore, `>14d` preset), isolated `agy acp` process filtering (PR #66), and self-referential `rootConversationId` repair.
  - **4 层内存治理与存储工作台**：无感空闲守护、About 存储明细与无损归档工作台、孤立 `agy acp` 过滤及无可归档误报拦截。
- **10.5x Kaspersky-Clean Windows Installer, macOS Launch Guard/FD Fix & Full Linux Native Support ([#38](https://github.com/RMvdesi/obsidian-prism/issues/38) · [#44](https://github.com/RMvdesi/obsidian-prism/issues/44) · [#71](https://github.com/RMvdesi/obsidian-prism/issues/71) · [#89](https://github.com/RMvdesi/obsidian-prism/issues/89) · [#144](https://github.com/RMvdesi/obsidian-prism/issues/144) · [#147](https://github.com/RMvdesi/obsidian-prism/issues/147) · [PR #61](https://github.com/RMvdesi/obsidian-prism/pull/61) · [PR #68](https://github.com/RMvdesi/obsidian-prism/pull/68) · [PR #92](https://github.com/RMvdesi/obsidian-prism/pull/92) · [PR #148](https://github.com/RMvdesi/obsidian-prism/pull/148))**:
  - Eliminates all hidden PowerShell `-EncodedCommand`, WMI `Win32_Process`, and `WScript.Shell` across JS & C# via pure-Node/C# MS-SHLLINK `.lnk` codecs, PEB probing, and `MoveFileExW` (`55.95s → 5.31s`, **10.5x** faster under Kaspersky `klif.sys` with 0 alerts); resolves registry-redirected Windows Desktop shortcuts (#144) and Windows tray quit `Browser.close` validation (PR #61).
  - Ships macOS `LaunchGuard.swift` + lossless launcher, fixes macOS Watcher subprocess pipe FD leaks via `CdpHelper.readProcessOutput(_:)` (#147/PR #148), and adds full native Linux portable `.tar.gz` packaging with rootless XDG `.desktop` shadow overrides and `SIGHUP` shutdown (#44).
  - **跨平台安装器与守护加固**：JS + C# 清零 WMI/隐藏 PowerShell 并实现卡巴斯基 `klif.sys` 10.5x 提速；修复 Windows 重定向桌面扫描（#144）与 macOS Watcher 管道句柄泄漏（#147/PR #148）；新增完整 Linux 便携包支持（#44）。
- **Prototype Pollution Defense, CodeQL Zero & GitHub Governance Phase 1 ([PR #70](https://github.com/RMvdesi/obsidian-prism/pull/70) · [PR #86](https://github.com/RMvdesi/obsidian-prism/pull/86) · [PR #201](https://github.com/RMvdesi/obsidian-prism/pull/201) · [PR #202](https://github.com/RMvdesi/obsidian-prism/pull/202))**:
  - Hardens `home-studio-storage.js` and `projectPartitions` with null-prototype maps and `__proto__`/`constructor`/`prototype` guards; resolves all CodeQL High alerts; pins SignPath Action to commit SHA (PR #201); adds repo-wide `.catch()` / linear-regex / `Number.isNaN` hardening (PR #202); adds `ROADMAP.md`, AI policy, YAML issue/discussion forms, `AGENTS.md`, `docs/adr/`, deterministic CI workflows, and `test/gates/` fitness gates.
  - **原型污染防护、CodeQL 清零与 GitHub 治理 Phase 1**：加固存储与分区映射原型安全、清零 CodeQL 告警、锁定 SignPath Action SHA（PR #201）、补齐全局异步容错（PR #202）并落地 `ROADMAP.md`、YAML 表单、零抖动 CI 与自动化架构门禁。

### Acknowledgements / 社区致谢（Community Credits）

- Heartfelt thanks to every contributor and diagnostician who shaped **Obsidian Prism `v1.0.8`** (all PR authors carry `Co-authored-by` attribution and are permanently credited in [`docs/CONTRIBUTORS.md`](./docs/CONTRIBUTORS.md)):
  - **Code Contributors (PRs)**: **[@OyatsuSuki](https://github.com/OyatsuSuki)** ([PR #41](https://github.com/RMvdesi/obsidian-prism/pull/41) · [#43](https://github.com/RMvdesi/obsidian-prism/pull/43) · [#48](https://github.com/RMvdesi/obsidian-prism/pull/48) · [#60](https://github.com/RMvdesi/obsidian-prism/pull/60) · [#61](https://github.com/RMvdesi/obsidian-prism/pull/61) · [#67](https://github.com/RMvdesi/obsidian-prism/pull/67) · [#68](https://github.com/RMvdesi/obsidian-prism/pull/68) · [#70](https://github.com/RMvdesi/obsidian-prism/pull/70) · [#75](https://github.com/RMvdesi/obsidian-prism/pull/75) · [#76](https://github.com/RMvdesi/obsidian-prism/pull/76) · [#77](https://github.com/RMvdesi/obsidian-prism/pull/77) · [#127](https://github.com/RMvdesi/obsidian-prism/pull/127) · [#128](https://github.com/RMvdesi/obsidian-prism/pull/128) · [#167](https://github.com/RMvdesi/obsidian-prism/pull/167) · [#172](https://github.com/RMvdesi/obsidian-prism/pull/172) · [#198](https://github.com/RMvdesi/obsidian-prism/pull/198) · [#201](https://github.com/RMvdesi/obsidian-prism/pull/201) · [#202](https://github.com/RMvdesi/obsidian-prism/pull/202)), **[@tone-leh](https://github.com/tone-leh)** ([PR #53](https://github.com/RMvdesi/obsidian-prism/pull/53) · [#54](https://github.com/RMvdesi/obsidian-prism/pull/54) · [#55](https://github.com/RMvdesi/obsidian-prism/pull/55) · [#56](https://github.com/RMvdesi/obsidian-prism/pull/56) · [#92](https://github.com/RMvdesi/obsidian-prism/pull/92) · [#100](https://github.com/RMvdesi/obsidian-prism/pull/100) · [#137](https://github.com/RMvdesi/obsidian-prism/pull/137)), **[@DDykarc](https://github.com/DDykarc)** ([PR #79](https://github.com/RMvdesi/obsidian-prism/pull/79) · [#114](https://github.com/RMvdesi/obsidian-prism/pull/114) · [#115](https://github.com/RMvdesi/obsidian-prism/pull/115) · [#135](https://github.com/RMvdesi/obsidian-prism/pull/135) · [#193](https://github.com/RMvdesi/obsidian-prism/pull/193) · [#194](https://github.com/RMvdesi/obsidian-prism/pull/194)), **[@SuzumiyaHaruhi719](https://github.com/SuzumiyaHaruhi719)** ([PR #120](https://github.com/RMvdesi/obsidian-prism/pull/120) · [#153](https://github.com/RMvdesi/obsidian-prism/pull/153)), **[@Gruu6y](https://github.com/Gruu6y)** ([PR #45](https://github.com/RMvdesi/obsidian-prism/pull/45) · [#111](https://github.com/RMvdesi/obsidian-prism/pull/111) · [#163](https://github.com/RMvdesi/obsidian-prism/pull/163) · [#164](https://github.com/RMvdesi/obsidian-prism/pull/164) · [#178](https://github.com/RMvdesi/obsidian-prism/pull/178)), **[@World-false](https://github.com/World-false)** ([PR #138](https://github.com/RMvdesi/obsidian-prism/pull/138) · [#139](https://github.com/RMvdesi/obsidian-prism/pull/139) · [#179](https://github.com/RMvdesi/obsidian-prism/pull/179) · [#180](https://github.com/RMvdesi/obsidian-prism/pull/180)), **[@yzd05](https://github.com/yzd05)** ([PR #42](https://github.com/RMvdesi/obsidian-prism/pull/42) · [#66](https://github.com/RMvdesi/obsidian-prism/pull/66)), **[@Aflydream](https://github.com/Aflydream)** ([PR #182](https://github.com/RMvdesi/obsidian-prism/pull/182) · [#188](https://github.com/RMvdesi/obsidian-prism/pull/188)), **[@allen2life](https://github.com/allen2life)** ([PR #139](https://github.com/RMvdesi/obsidian-prism/pull/139) · [#180](https://github.com/RMvdesi/obsidian-prism/pull/180)), **[@Antonioxv](https://github.com/Antonioxv)** ([PR #135](https://github.com/RMvdesi/obsidian-prism/pull/135) · [#140](https://github.com/RMvdesi/obsidian-prism/pull/140) · [#174](https://github.com/RMvdesi/obsidian-prism/pull/174)), **[@bileizhen](https://github.com/bileizhen)** ([PR #96](https://github.com/RMvdesi/obsidian-prism/pull/96) · [#145](https://github.com/RMvdesi/obsidian-prism/pull/145)), **[@qhchen31](https://github.com/qhchen31)** ([PR #156](https://github.com/RMvdesi/obsidian-prism/pull/156) · [#160](https://github.com/RMvdesi/obsidian-prism/pull/160)), **[@itsKyze](https://github.com/itsKyze)** ([PR #152](https://github.com/RMvdesi/obsidian-prism/pull/152) · [#154](https://github.com/RMvdesi/obsidian-prism/pull/154)), **[@hukun01](https://github.com/hukun01)** ([PR #49](https://github.com/RMvdesi/obsidian-prism/pull/49) · [#50](https://github.com/RMvdesi/obsidian-prism/pull/50)), **[@kspinfps](https://github.com/kspinfps)** ([PR #117](https://github.com/RMvdesi/obsidian-prism/pull/117)), **[@Cace-ggg](https://github.com/Cace-ggg)** ([PR #113](https://github.com/RMvdesi/obsidian-prism/pull/113)), **[@liuye0209](https://github.com/liuye0209)** ([PR #130](https://github.com/RMvdesi/obsidian-prism/pull/130)), **[@L-yifan](https://github.com/L-yifan)** ([PR #197](https://github.com/RMvdesi/obsidian-prism/pull/197)), **[@xiu-cpu](https://github.com/xiu-cpu)** ([PR #192](https://github.com/RMvdesi/obsidian-prism/pull/192)), **[@Trmachel](https://github.com/Trmachel)** ([PR #183](https://github.com/RMvdesi/obsidian-prism/pull/183)), **[@Johnbjoseph-cybersec](https://github.com/Johnbjoseph-cybersec)** ([PR #119](https://github.com/RMvdesi/obsidian-prism/pull/119)), **[@Wlaeg](https://github.com/Wlaeg)** ([PR #126](https://github.com/RMvdesi/obsidian-prism/pull/126)), **[@luck-caicai](https://github.com/luck-caicai)** ([PR #133](https://github.com/RMvdesi/obsidian-prism/pull/133)), **[@ellislrving](https://github.com/ellislrving)** ([PR #148](https://github.com/RMvdesi/obsidian-prism/pull/148)), **[@Aperfish](https://github.com/Aperfish)** ([PR #157](https://github.com/RMvdesi/obsidian-prism/pull/157)), **[@AaronWu77](https://github.com/AaronWu77)** ([PR #150](https://github.com/RMvdesi/obsidian-prism/pull/150)), **[@WANGSHUISHUI2725](https://github.com/WANGSHUISHUI2725)** ([PR #166](https://github.com/RMvdesi/obsidian-prism/pull/166)), **[@Kaankrby](https://github.com/Kaankrby)** ([PR #177](https://github.com/RMvdesi/obsidian-prism/pull/177)), **[@PeterNiu7403](https://github.com/PeterNiu7403)** ([PR #102](https://github.com/RMvdesi/obsidian-prism/pull/102)), **[@sundaysebasidian-byte](https://github.com/sundaysebasidian-byte)** ([PR #103](https://github.com/RMvdesi/obsidian-prism/pull/103)), **[@dengshu2](https://github.com/dengshu2)** ([PR #108](https://github.com/RMvdesi/obsidian-prism/pull/108)), **[@xiaozhaodong](https://github.com/xiaozhaodong)** ([PR #88](https://github.com/RMvdesi/obsidian-prism/pull/88)), **[@ZaneColinSD](https://github.com/ZaneColinSD)** ([PR #74](https://github.com/RMvdesi/obsidian-prism/pull/74)), **[@alanheverton](https://github.com/alanheverton)** ([PR #86](https://github.com/RMvdesi/obsidian-prism/pull/86)), and **[@zmzwynzj](https://github.com/zmzwynzj)** ([PR #51](https://github.com/RMvdesi/obsidian-prism/pull/51)).
  - **Issue Reporters & Verification Partners**: **[@orbitoo](https://github.com/orbitoo)** ([#200](https://github.com/RMvdesi/obsidian-prism/issues/200)), **[@123456789-code](https://github.com/123456789-code)** ([#191](https://github.com/RMvdesi/obsidian-prism/issues/191)), **[@LianHe-BI](https://github.com/LianHe-BI)** ([#189](https://github.com/RMvdesi/obsidian-prism/issues/189)), **[@Daizhdd](https://github.com/Daizhdd)** ([#187](https://github.com/RMvdesi/obsidian-prism/issues/187)), **[@Carefreeeeee](https://github.com/Carefreeeeee)** ([#184](https://github.com/RMvdesi/obsidian-prism/issues/184)), **[@KitaHare](https://github.com/KitaHare)** ([#142](https://github.com/RMvdesi/obsidian-prism/issues/142) · [#143](https://github.com/RMvdesi/obsidian-prism/issues/143) · [#144](https://github.com/RMvdesi/obsidian-prism/issues/144) · [#176](https://github.com/RMvdesi/obsidian-prism/issues/176)), **[@ChenYueC](https://github.com/ChenYueC)** ([#146](https://github.com/RMvdesi/obsidian-prism/issues/146)), **[@Michael-IT001](https://github.com/Michael-IT001)** ([#149](https://github.com/RMvdesi/obsidian-prism/issues/149)), **[@yuaniyuan](https://github.com/yuaniyuan)** ([#59](https://github.com/RMvdesi/obsidian-prism/issues/59) · [#165](https://github.com/RMvdesi/obsidian-prism/issues/165)), **[@yaoguaiLYG](https://github.com/yaoguaiLYG)** ([#109](https://github.com/RMvdesi/obsidian-prism/issues/109) · [#162](https://github.com/RMvdesi/obsidian-prism/issues/162)), **[@zzirui321-rgb](https://github.com/zzirui321-rgb)** ([#175](https://github.com/RMvdesi/obsidian-prism/issues/175)), **[@Folozz](https://github.com/Folozz)** ([#95](https://github.com/RMvdesi/obsidian-prism/issues/95)), **[@fenzsen](https://github.com/fenzsen)** ([#161](https://github.com/RMvdesi/obsidian-prism/issues/161)), **[@IASUI](https://github.com/IASUI)** ([#58](https://github.com/RMvdesi/obsidian-prism/issues/58) · [#62](https://github.com/RMvdesi/obsidian-prism/issues/62)), **[@VehideX](https://github.com/VehideX)** ([#63](https://github.com/RMvdesi/obsidian-prism/issues/63)), **[@water707](https://github.com/water707)** ([#64](https://github.com/RMvdesi/obsidian-prism/issues/64)), **[@Xinbeok](https://github.com/Xinbeok)** ([PR #60](https://github.com/RMvdesi/obsidian-prism/pull/60)), **[@wanghaoyi216](https://github.com/wanghaoyi216)** ([#44](https://github.com/RMvdesi/obsidian-prism/issues/44)), **[@legegeCoder](https://github.com/legegeCoder)** ([#57](https://github.com/RMvdesi/obsidian-prism/issues/57)), **[@neavo](https://github.com/neavo)** ([#98](https://github.com/RMvdesi/obsidian-prism/issues/98)), **[@miles2542](https://github.com/miles2542)** ([#101](https://github.com/RMvdesi/obsidian-prism/issues/101)), **[@LnGXi](https://github.com/LnGXi)** ([#107](https://github.com/RMvdesi/obsidian-prism/issues/107)), **[@test886660-cell](https://github.com/test886660-cell)** ([#110](https://github.com/RMvdesi/obsidian-prism/issues/110)), **[@xiaojiang233](https://github.com/xiaojiang233)** ([#112](https://github.com/RMvdesi/obsidian-prism/issues/112)), **[@Wenzi1911](https://github.com/Wenzi1911)** ([#72](https://github.com/RMvdesi/obsidian-prism/issues/72) · [#73](https://github.com/RMvdesi/obsidian-prism/issues/73)), **[@zxyzx0430](https://github.com/zxyzx0430)** ([#78](https://github.com/RMvdesi/obsidian-prism/issues/78)), **[@peco331](https://github.com/peco331)** ([#80](https://github.com/RMvdesi/obsidian-prism/issues/80) · [#81](https://github.com/RMvdesi/obsidian-prism/issues/81)), and **[@uwu9039](https://github.com/uwu9039)** ([#80](https://github.com/RMvdesi/obsidian-prism/issues/80)).

## [1.0.7] - 2026-11-24

> **Obsidian Prism `v1.0.7` 正式版**汇总了自 `v1.0.6` 以来的全部 Beta 阶段迭代与最终打磨，涵盖 **Smoked Obsidian 视觉打磨与桌面双宠光学交互**、**模块化按需加载架构与 45x 冷启动提速**、**思考过程与新会话标题自动翻译 / 一键诊断**、**中英双语 Windows & macOS 安装器与更新后自动恢复**、**10 个社区 PR 融合**以及**修复全部 CodeQL 安全告警**。

### Visual Polish, Desktop Companions & UX / 视觉打磨、桌面双宠与交互体验

- **统一 Smoked Obsidian 烟熏黑曜切面与细节打磨**：
  - 全面重塑用户消息气泡、文件变更条、Artifact 卡片与石墨键帽风格「允许执行」按钮，消除行内文件芯片双层边框，增强底部卡片二次反光与嵌套滚动条阶梯错位，上下文烧杯置顶显示并加入 80% 迟滞告警；
  - 移除 Home Studio 浅色模式“头发丝”背景椭圆轨道弧线，保持首页 KPI 与热力图通透清爽；**仅**将子代理/后台运行中图标核心恢复为居中 `7px × 2px` 发光短横线（主会话保持 `4px × 4px` 发光圆点）；
  - 强化问答选项卡（`ask_question`）已选选项与手写项在深浅双主题及全 Accent 下的高亮对比度（命中 Antigravity v2.34 `.bg-secondary.border-border`），同时通过 Phase 1/2 零回流布局避让防止遮挡「提交」按钮。
  - *Unified Smoked Obsidian Facets & UI Polish*: Refines chat bubbles, file strips, Artifact cards, keycap "Allow" buttons, single-frame chips, and pinned context vials; strips hairline orbital arcs from Home Studio; restores `7px × 2px` luminous dash cores for subagent spinners only; and boosts `ask_question` selected contrast & zero-reflow Submit clearance.
- **桌面双宠（Clawd & 小紫猫）防遮挡探头、棱镜环境反光、首页穿透与像素微剧场（[#39](https://github.com/RMvdesi/obsidian-prism/issues/39)）**：
  - 接通 `yieldMode: 'peek'` 趴边探头姿态并抬高构图（`body` / 眼睛 / 猫耳上移，抓边小爪稳按输入框顶边）：问答卡、排队/运行卡、斜杠菜单或模型菜单打开时自动切换 `peek` 态，严格位于 `棱镜边 (7) < peek 桌宠 (8) < 卡片 (12) < 菜单 (60)` 层级并启用 `pointer-events: none !important` 全穿透，既不被棱镜边横穿也不挡卡片点击；
  - **新增输入框棱镜边环境反光**：鼠标靠近输入框顶边点亮棱镜光边时，联动 `prism-rim-canvas` 热点位置、光强与 6 套调色盘/深浅主题，在桌宠像素剪影内（`source-atop`）投射底部漫反射与 1 格贴边反光（零溢光、不染影子、离地衰减、量化去重且绝不唤醒 `0fps` 休眠）；
  - 修复首页新会话界面底部工具栏空白区挡住桌宠主体拖拽与点击的问题（[#39](https://github.com/RMvdesi/obsidian-prism/issues/39)）；新增 `0fps` 像素栖息地摆件、投喂彩蛋与 9 大 Slash 命令微剧场。
  - *Desktop Mascots Elevated `peek`, Prism Rim Ambient Bounce Light, Home Pass-Through (#39) & Pixel Micro-Theaters*: Elevates `peek` geometry above the prism rim (`z: 8`) behind overlays (`z: 12+`) with full pointer pass-through; adds `source-atop` silhouette-contained bottom ambient rim bounce lighting synced with the 6 prism palettes while preserving `0fps` sleep; fixes home toolbar occlusion (#39); and adds `0fps` habitat props, feeding easter eggs, and 9 slash micro-theaters.
- **设置中心双栏重塑、全配置端到端实效与「跨模型记住推理档位」开关（[#9](https://github.com/RMvdesi/obsidian-prism/issues/9) · [#11](https://github.com/RMvdesi/obsidian-prism/issues/11)）**：
  - 升级为双栏大弹窗布局、10 项滑动拇指开关与 5 色光学强调圆点；新增 `sidebarNavFold`（侧栏导航折叠）、`scrollBottomMotion`（滚底动效）与独立开关 **`effortMemory`（跨模型记住推理档位，默认开启）**——即使关闭「模型推理等级滑块」，仍以零 UI/零 CSS 轻量守卫跨会话记住各普通模型与 Orchestrator 的推理档位（关闭开关则 100% 退回原生无记忆行为）；全部 **34 项**设置端到端完整生效；
  - 新增设置内「Beta 内容」分类与实验性功能提示横幅，将自定义背景壁纸迁入该分类明确实验定位。
  - *Two-Column Settings Overhaul, Independent `effortMemory` Toggle (#9/#11) & Beta Tab*: Redesigns settings with 10 thumb switches and 5 accent dots; adds `sidebarNavFold`, `scrollBottomMotion`, and `effortMemory` (default `on`, remembers per-model & Orchestrator effort even when the effort slider is off); and organizes experimental items under a clearly labeled "Beta" tab.

### Modular Architecture, Translation & Performance / 模块化架构、思考翻译与性能优化

- **独立按需加载模块、零-`eval` LZSS 与统一磁盘缓存（冷启 45x 提速）**：
  - 将思考过程翻译（关闭态 `0 B` 注入）、代码行内 Diff 展开预览与自定义本地静态/动态视频背景壁纸（Beta，支持 `JPG/PNG/WebP/GIF/AVIF/MP4/WebM`、纯本机 `127.0.0.1` 流式读取、失焦/最小化/对话中 `0fps` 自动暂停与 Browser Hole 避让，默认关闭零开销）拆分为按需独立模块；
  - 引入 **统一磁盘缓存（`.bundle-cache.json`）** 将跨进程冷启动编译压至 `~26 ms`；结合零-`eval` 同步 UTF-16 LZSS 与内置无损压缩器优化，在大幅扩充功能的前提下仍将核心主包稳守在 **`~684 KB`**（低于 `685,000 B` 门禁）；落地 Canvas VRAM `0x0` 休眠回收、左栏运行态零蓝闪、右栏拖拽防风暴与 60fps 小螃蟹拖甩。
  - *On-Demand Modules, Zero-`eval` LZSS & Unified Disk Cache (45x Cold Start)*: Splits Thought Translator (`0 B` when off), Inline Diff Preview, and local static/video Wallpapers (Beta, off by default) into on-demand modules with `.bundle-cache.json` (`~26 ms` cold start), Canvas VRAM `0x0` sleep reclamation, and the core bundle kept under `685,000 B`.
- **思考过程与新会话标题自动翻译、一键诊断 & 系统/手动代理（[#14](https://github.com/RMvdesi/obsidian-prism/issues/14) · [#27](https://github.com/RMvdesi/obsidian-prism/issues/27)）**：
  - 修复思考翻译 5 处偶发失效根因，新增零依赖异步 OS 系统代理自动检测（Windows/macOS）、手动 HTTP/HTTPS/SOCKS5 代理地址栏、可选「工具摘要批量翻译」与 5 语「一键诊断」状态灯；
  - 新增可选「会话标题自动翻译」（`translateTitles`，默认关闭），支持侧栏、历史列表、面包屑末段以及**新会话异步生成标题**的自动无损翻译（仅定向监听侧栏标题与面包屑节点，物理排除聊天流输出，自有译文写入零循环，关闭/卸载 100% 还原原标题）。
  - *Thought & Async New-Conversation Title Translation, 1-Click Diagnose & Proxy Support (#14/#27)*: Resolves 5 intermittent translator root causes; adds async OS proxy detection, manual HTTP/HTTPS/SOCKS5 proxy config, opt-in tool-summary batch translation, 5-locale 1-Click Diagnose, and opt-in `translateTitles` with targeted MutationObserver support for asynchronously generated new conversation titles (excluding chat streams, lossless restore on disable).
- **推理等级滑动条 60fps 重构与多项交互修复（[#31](https://github.com/RMvdesi/obsidian-prism/issues/31) · [#11](https://github.com/RMvdesi/obsidian-prism/issues/11) · [#15](https://github.com/RMvdesi/obsidian-prism/issues/15) · [#16](https://github.com/RMvdesi/obsidian-prism/issues/16)）**：
  - 重构推理等级滑块为缓存轨道尺寸 + 单帧 `rAF` 合并 + GPU `translate3d` 与预计算色表 `fillRect` Canvas，消除 60fps 拖拽掉帧与回流；
  - 修复 React 19 多文本节点切档异常（[#11](https://github.com/RMvdesi/obsidian-prism/issues/11)）、中文界面「中等 ↔ Medium」乒乓与文字下坠闪动（[#16](https://github.com/RMvdesi/obsidian-prism/issues/16) · [#31](https://github.com/RMvdesi/obsidian-prism/issues/31)）、右侧栏全屏挤压、深浅模式原生 `<select>` 对比度（[#15](https://github.com/RMvdesi/obsidian-prism/issues/15)）以及 `/btw` 捕获阶段右键菜单与 v2.34 原生斜杠指令芯片双写问题（`/compact/compact`）。
  - *60fps Effort Slider Refactor & Core Interaction Fixes (#11/#15/#16/#31)*: Eliminates per-frame reflows during slider drags; fixes React 19 multi-HostText switching (#11), bilingual label flicker/drop (#16/#31), side-pane maximize squeeze, native `<select>` contrast (#15), capture-phase `/btw` menus, and v2.34 `/compact` double-insert.

### Bilingual Installers, Localization & Post-Update Resilience / 双语安装器、汉化控制与更新持久性

- **Windows & macOS 安装器/托盘中英双语化 + 内置汉化即时回滚（[#37](https://github.com/RMvdesi/obsidian-prism/issues/37)）**：
  - Windows（C# Setup / Watcher）与 macOS（Swift Setup / Watcher）全面接入 `InstallerI18n`，自动随系统语言切换完整英文/中文界面与日志（支持 `--lang en|zh` 与 `AG_PRISM_LANG` 覆盖），同步补齐滑块弹窗与 Pulse 面板英文文案；
  - 修复关闭内置汉化（`hostLocalization: 'off'` 或 `auto` + 非简体中文）时的回滚滞后与脱离复用节点漏还原问题，并在检测到外部汉化插件或 `app.asar` 汉化补丁接管时显示醒目的五语琥珀色提示条；补齐 Antigravity 内置 Swarm 宿主卡片与技能词条（[#18](https://github.com/RMvdesi/obsidian-prism/issues/18) 层 A）。
  - *Bilingual Win/macOS Installers, Instant Host-i18n Rollback & External Patch Notice (#37 / #18 Layer A)*: Localizes all C#/Swift installer wizards, tray menus, and logs with `--lang` overrides; completes English UI strings; ensures instant lossless `host-i18n` teardown with an amber external-patch notice pill; and adds built-in Swarm host card strings (#18 Layer A).
- **Antigravity 更新后持久性加固 + 修复 macOS 重开丢调试端口与新增无损启动器（[#38](https://github.com/RMvdesi/obsidian-prism/issues/38)）**：
  - 修复 macOS「立即重开」后丢失 `--remote-debugging-port=0`：`cdp.js` 与 `CdpClient.swift` 统一归一化 `.app` 路径、使用 `on run argv` 优雅退出、等待主进程/全部 Helper/`SingletonLock` 彻底释放、剥离 `ELECTRON_RUN_AS_NODE` 并以 `open -na` 拉起；新增可选无损包装启动器 `~/Applications/Antigravity Prism.app`（不改动 `/Applications/Antigravity.app` 签名，支持安装向导默认勾选与 CLI `--create-launcher` / `--no-launcher`）；
  - 双端安装器与 Watcher 全面加固：实测探活 `DevToolsActivePort` 识别死端口、放行 CompactOS `WOF` / OneDrive `Cloud` / `Dedup` 同时真 Fail-Closed 拦截符号链接/Junction、只读清理与 PE `.old` 绕锁失败自动回滚、精确命令行白名单防误杀无关 `node` 进程、结构化失败诊断与 macOS `O_NOFOLLOW` `0o600` 原子写。
  - *Post-Update Persistence Hardening & macOS Relaunch / Lossless Launcher (#38)*: Fixes macOS relaunches dropping `--remote-debugging-port=0` via normalized `.app` paths, Helper/`SingletonLock` waits, `ELECTRON_RUN_AS_NODE` stripping, `open -na`, and an optional signature-safe `~/Applications/Antigravity Prism.app` launcher; hardens Win/macOS/CLI installers against stale ports, safe reparse tags (WOF/Cloud/Dedup), file locks, and PID reuse.

### Community PRs & Security Hardening / 社区 PR 融合与安全加固

- **完整吸收并加固 10 个社区 PR 与关键缺陷修复**：
  - [PR #10](https://github.com/RMvdesi/obsidian-prism/pull/10)（[@yzd05](https://github.com/yzd05)）：修复 Orchestrator L1/L2 菜单悬停过快关闭与冗余 L3 子菜单；
  - [PR #12](https://github.com/RMvdesi/obsidian-prism/pull/12)（[@DDykarc](https://github.com/DDykarc)）：修复中文界面推理强度「中等 ↔ Medium」闪烁；
  - [PR #13](https://github.com/RMvdesi/obsidian-prism/pull/13)（[@yzd05](https://github.com/yzd05)）：深化后台服务 UNC/NT 路径拦截、Fail-Closed `Host` 校验、内存预写 SHA-256 校验与顶层 `mainFrame` 门禁；
  - [PR #17](https://github.com/RMvdesi/obsidian-prism/pull/17)（[@SuzumiyaHaruhi719](https://github.com/SuzumiyaHaruhi719)）：修复 Home Studio 外部 `agPulseHost` 空配额时回退 Prism 自带桥接；
  - [PR #19](https://github.com/RMvdesi/obsidian-prism/pull/19)（[@Kazaorus](https://github.com/Kazaorus)）：修复软链 / Windows Junction 下 CLI 入口路径判定；
  - [PR #20](https://github.com/RMvdesi/obsidian-prism/pull/20) / [PR #21](https://github.com/RMvdesi/obsidian-prism/pull/21) / [PR #22](https://github.com/RMvdesi/obsidian-prism/pull/22) / [PR #23](https://github.com/RMvdesi/obsidian-prism/pull/23) / [PR #29](https://github.com/RMvdesi/obsidian-prism/pull/29)（[@yzd05](https://github.com/yzd05)）：会话导轨独立 `☰` 大纲入口、地平线波浪相位连续与 450ms 语义混色、跨端口用量持久化（叠加本机/Remote-SSH 隔离）、动态图标 WeakMap 与首页波纹 `rAF` 合并、浅色覆层与宿主配色子菜单可读性修复（[#26](https://github.com/RMvdesi/obsidian-prism/issues/26)）；
  - [PR #30](https://github.com/RMvdesi/obsidian-prism/pull/30)（[@zzirui321-rgb](https://github.com/zzirui321-rgb) · [#28](https://github.com/RMvdesi/obsidian-prism/issues/28)）：修复 Windows 200% 高 DPI 安装器裁剪；
  - [PR #33](https://github.com/RMvdesi/obsidian-prism/pull/33)（[@zzirui321-rgb](https://github.com/zzirui321-rgb) · [#32](https://github.com/RMvdesi/obsidian-prism/issues/32)）：修复 Antigravity v2.34 首页概览 Protobuf `BigInt` 崩溃卡骨架屏并补齐 `WeakRef` Redux 摘要回退；
  - [PR #35](https://github.com/RMvdesi/obsidian-prism/pull/35)（[@zzirui321-rgb](https://github.com/zzirui321-rgb) · [#34](https://github.com/RMvdesi/obsidian-prism/issues/34)）：阻止点击模型菜单「View Usage / 查看用量」弹层误切模型至 `Orchestrator`（$O(n)$ 零 ReDoS 剥离）；
  - **修复 `/compact` 后底部 `Ctx %` 与实体试管水位自动刷新**（[#36](https://github.com/RMvdesi/obsidian-prism/issues/36) · [@zzirui321-rgb](https://github.com/zzirui321-rgb)）：接入 v2.34 原生 `contextWindowUsage` / `compactedAtStepIndices` / `CortexStepCheckpoint` 与零原文泄露纯内存探针 `PeekContextState`，秒级刷新压缩后水位。
- **修复全部 CodeQL 安全告警 & 三端 Node 22 CI 全绿**：
  - 修复全部 GitHub Security CodeQL 告警（`#32`–`#37`）；强化行内 Diff Git 沙箱边界、壁纸单 `fd` TOCTOU/魔数复核、NTFS 8.3 短名拦截与中文 IME 回车保护；修复 `translator-service.mjs` Node 22 unref 定时器排空与跨平台测试竞态，全量测试规模扩充至 **`584 pass / 0 fail`**。
  - *Zero CodeQL Alerts & All-OS Node 22 CI Green*: Resolves all CodeQL alerts (`#32`–`#37`), sandboxes inline-diff Git RPCs and wallpaper single-`fd` reads, fixes Node 22 timer/SIGTERM CI races, and expands automated tests to **`584 pass / 0 fail`**.

### Acknowledgements / 社区致谢（Community Credits）

- 衷心感谢通过 PR、深度根因分析、复现视频与细心建议推动 `v1.0.7` 正式版落地的每一位社区伙伴（PR 贡献者均已保留 `Co-authored-by` 署名并永久收录于 [`docs/CONTRIBUTORS.md`](./docs/CONTRIBUTORS.md)）：
  - **代码贡献（PR）**：**[@yzd05](https://github.com/yzd05)**（PR #10 / #13 / #20 / #21 / #22 / #23 / #29）、**[@zzirui321-rgb](https://github.com/zzirui321-rgb)**（PR #30 / #33 / #35 & #28 / #32 / #34 / #36）、**[@Kazaorus](https://github.com/Kazaorus)**（PR #19）、**[@DDykarc](https://github.com/DDykarc)**（PR #12）、**[@SuzumiyaHaruhi719](https://github.com/SuzumiyaHaruhi719)**（PR #17）。
  - **问题定位与社区反馈**：**[@boy14204367](https://github.com/boy14204367)**（#9 / #11 / #14 / #15）、**[@nanpi8633-spec](https://github.com/nanpi8633-spec)**（#38）、**[@yanzhem02](https://github.com/yanzhem02)**（#37）、**[@awasllll0317](https://github.com/awasllll0317)**（#39）、**[@baihao2006](https://github.com/baihao2006)**（#31）、**[@fenzsen](https://github.com/fenzsen)**（#27）、**[@L-yifan](https://github.com/L-yifan)**（#26）、**[@Gruu6y](https://github.com/Gruu6y)**（#18）、**[@Freezecatmeow](https://github.com/Freezecatmeow)**（#16）。
  - *Special thanks to all PR authors and issue reporters who shaped `v1.0.7`: [@yzd05](https://github.com/yzd05), [@zzirui321-rgb](https://github.com/zzirui321-rgb), [@Kazaorus](https://github.com/Kazaorus), [@DDykarc](https://github.com/DDykarc), [@SuzumiyaHaruhi719](https://github.com/SuzumiyaHaruhi719), [@boy14204367](https://github.com/boy14204367), [@nanpi8633-spec](https://github.com/nanpi8633-spec), [@yanzhem02](https://github.com/yanzhem02), [@awasllll0317](https://github.com/awasllll0317), [@baihao2006](https://github.com/baihao2006), [@fenzsen](https://github.com/fenzsen), [@L-yifan](https://github.com/L-yifan), [@Gruu6y](https://github.com/Gruu6y), and [@Freezecatmeow](https://github.com/Freezecatmeow).*

## [1.0.6] - 2026-11-21

### Performance / 全链路性能优化（#2 / #3 / #4 / #5 / #7 / PR #6）

- **宿主汉化引擎重构与交互零卡顿**：内置 327 条正则规则快速索引与 `2048` 容量的有界正/负向缓存（冷启动提速 **3.2x**、未命中负缓存提速 **25.9x**）；消除弹窗/悬停 `pointerenter` 递归深扫（0 重扫），引入 `5ms` 帧预算时间切片。
  - *Host Localization Engine Overhaul*: Adds 327-regex fast indexing and `2048`-entry bounded positive/negative caches (**3.2x** faster cold start, **25.9x** faster negative-cache lookups), eliminates `pointerenter` recursive DOM rescans (0 rescans), and adds `5ms` frame-budget time slicing.
- **移除顶层 `:has()` 与设置面板零回流**：移除 `style.css` 顶层 `:has()` 选择器，改由精准属性标记（`data-ag-cs-aux-dual`、`data-ag-cs-model-menu`）驱动，压降 Blink `RecalcStyle` 开销约 **80%**；设置面板实行折叠态懒构建与 Read-then-Write 批量读写，消除 238 次点击强制回流与 600 按钮全量扫描。
  - *Zero Top-Level `:has()` & Zero-Reflow Settings Panel*: Eliminates all top-level `:has()` selectors in `style.css` via targeted `O(1)` attributes (reducing Blink `RecalcStyle` by ~80%), and introduces collapsed lazy-building plus Read-then-Write updates in `settings-panel.js` (eliminating 238 click-time layout reflows and 600-button full scans).
- **桌面双宠 RLE Canvas 批处理与真 `0fps` 休眠**：桌面像素双宠改为水平行程编码（RLE）`fillRect` 批处理与 2D 上下文缓存（CPU 占用 **-90%**）；完善高刷屏与 macOS 失焦（`data-ag-cs-win-blur="1"`）下的真 `0fps` / 0 RPC 休眠与获焦瞬时唤醒。
  - *Mascot RLE Canvas Batching & True `0fps` Blur Hibernation*: Batches pixel draws via horizontal RLE `fillRect` + `lastFill` skip + cached 2D context (**-90%** CPU), and honors `data-ag-cs-win-blur="1"` for true `0fps` / zero-RPC hibernation on macOS and high-refresh displays.
- **`v2.34.0` `renderer-proxy` 分级缓存与 Daemon / 安装包瘦身**：`vendor/pulse-dashboard/` 引入 `WeakRef` Language Server 包装器缓存、并发请求合并（in-flight coalescing）与分级 TTL 缓存；Daemon 常驻堆内存降低 **35.5 MiB**，安装器打包自动排除宣传图体积瘦身至 **~1.6 MB（-85%）**。
  - *`v2.34.0` `renderer-proxy` Tiered Caching, Daemon Heap & Installer Slimming*: Caches LS wrapper via `WeakRef` with request coalescing and tiered TTLs; trims daemon resident heap by **35.5 MiB** and excludes promo screenshots from installer bundles (**~1.6 MB**, **-85%**).

### Fixed / 关键稳定性与界面修复（#8 等）

- **修复 CDP 主 Frame 失联问题**：修复 `Page.getFrameTree` 超时导致 `mainFrameId === null` 进而使全部 CDP Privileged Binding（含 AI 思考转译）失效的问题。
  - *Fix P0 `mainFrameId === null` CDP Binding Paralysis*: Resolves `Page.getFrameTree` timeouts that permanently disabled all privileged CDP bindings (including Thought Translator).
- **修复窗口滚动条与界面细节回归**：修复 Windows 下 `autoscroll-viewport` 同时渲染原生与自定义双滚动条及底部原生箭头外露问题（[#8](https://github.com/RMvdesi/obsidian-prism/issues/8)）；修复遥测栏子代理文字截断、排队消息按钮 3 齿轮误替换，以及从 `XHigh` 切换至 `Carbon` 时残留紫色 `Extra` 徽章的问题。
  - *Fix Scrollbars & UI Regressions*: Fixes Windows dual scrollbars and exposed native arrows ([#8](https://github.com/RMvdesi/obsidian-prism/issues/8)), telemetry subagent label truncation, queued-message 3-gear button mis-replacement, and stale purple `Extra` badge when switching from `XHigh` to `Carbon`.

### Compatibility & Release Channels / 生态兼容与双更新通道

- **13 家主流汉化插件礼让与防误翻免疫**：内置 GitHub Top 13 家主流活跃汉化插件精准指纹识别自动礼让、零 `Map.prototype` 劫持免疫、5 项反向防误翻豁免属性，以及中英双语模型名称与思考强度解析。
  - *13-Provider Localization Coexistence & Hardening*: Adds fingerprinting to politely yield to the top 13 active community localization plugins on GitHub, zero `Map.prototype` hijacking immunity, 5 anti-mistranslation exemption attributes, and bilingual model/effort parsing.
- **正式版 / Beta 双更新通道与社区讨论模板**：设置面板扩展至 **30 项**可校验配置，上线「正式版（Stable）/ Beta 尝鲜版」双更新通道（`updateChannel`）与 CI 自动 `--prerelease` 标签识别；新增社区「讨论」Issue 模板（`.github/ISSUE_TEMPLATE/discussion.md`）。
  - *Stable / Beta Update Channels & Discussion Template*: Expands validated settings to **30** keys with `updateChannel` (`stable` / `beta`), automatic CI `--prerelease` tagging, and a new community Discussion issue template.

### Acknowledgements / 社区致谢

- 特别感谢 **[PR #6](https://github.com/RMvdesi/obsidian-prism/pull/6)** 作者 **[@TheSixPasserby](https://github.com/TheSixPasserby)**（ハチケイ，已通过 `Co-authored-by` 正式纳入 Contributors 榜单）对 Blink `:has()`、RLE Canvas、macOS `0fps` 休眠与 `v2.34.0` `renderer-proxy` 缓存的重大贡献，以及提交深度剖析与缺陷反馈的社区贡献者 **[@Gruu6y](https://github.com/Gruu6y)**（[#2](https://github.com/RMvdesi/obsidian-prism/issues/2) / [#3](https://github.com/RMvdesi/obsidian-prism/issues/3) / [#8](https://github.com/RMvdesi/obsidian-prism/issues/8)）、**[@Gyf0402](https://github.com/Gyf0402)**（[#4](https://github.com/RMvdesi/obsidian-prism/issues/4)）、**[@TheSixPasserby](https://github.com/TheSixPasserby)**（[#5](https://github.com/RMvdesi/obsidian-prism/issues/5)）和 **[@boy14204367](https://github.com/boy14204367)**（[#7](https://github.com/RMvdesi/obsidian-prism/issues/7)）。
  - *Special thanks to [@TheSixPasserby](https://github.com/TheSixPasserby) (PR #6, credited via `Co-authored-by`) and community contributors [@Gruu6y](https://github.com/Gruu6y) (#2/#3/#8), [@Gyf0402](https://github.com/Gyf0402) (#4), [@TheSixPasserby](https://github.com/TheSixPasserby) (#5), and [@boy14204367](https://github.com/boy14204367) (#7) for their profiling, PRs, and actionable bug reports.*

## [1.0.5] - 2026-11-21

### Added / 新增特性

- **内置宿主汉化包（按需加载模块）**：不修改官方 `app.asar`，通过独立按需模块（`vendor/host-i18n/`）注入而不占用主包体积，内置 `3,361` 精确词条与 `327` 正则规则。设置面板提供三态开关（`自动 / 开启 / 关闭`，默认 `自动`），并集成四层通用外部汉化自动礼让机制与防死循环熔断器（`3000ms` 乒乓冲突熔断）；基于 `WeakRef` / `WeakMap` 零泄漏快照实现 `0fps` 失焦休眠与 100% 无损原文还原。
  - *Built-in Host Localization (On-Demand Runtime Module)*: Zero modification to official `app.asar`; injected on-demand via an isolated runtime module (`vendor/host-i18n/`) with zero static main-bundle overhead, shipping `3,361` exact entries and `327` regex rules. Exposes a tri-state setting (`auto` / `on` / `off`, defaulting to `auto`), a universal 4-layer auto-yield and `3000ms` ping-pong circuit breaker for external localization plugins, `WeakRef`/`WeakMap`-backed zero-leak snapshots, `0fps` blur hibernation, and 100% lossless original-text restoration.

### Fixed / 核心缺陷修复

- **修复 GitHub Issue #1（窄屏或侧栏打开时底部栏拥挤与抽搐）**：落地 5 阶流体折叠动效（Tier 1 优先优雅收起模型名并保留图标/配额/箭头，逐级收拢至 `26×26` 磨砂玻璃上下文圆环）、`0-Reflow` `ResizeObserver` 与 GPU `transform: scale(1.27)` 平滑缩放，并新增相对容器宽度 `min(332px, 46%)` 右侧分栏防坍缩保护（完全兼容最大化面板）。
  - *Fix GitHub Issue #1 (Narrow-Screen & Side-Panel Bottom Bar Crowding / Jitter)*: Introduces 5-tier fluid collapse choreography (Tier 1 gracefully collapses the model name first while retaining icon, quota, and chevron, progressively compacting down to a `26×26` frosted-glass context ring), `0-Reflow` `ResizeObserver` sizing with GPU `transform: scale(1.27)`, and container-relative `min(332px, 46%)` right-pane anti-collapse protection (compatible with maximized panels).
- **双桌宠（Cat + Clawd）侧栏推拉吸附、防抖抛物线回弹 & 模型选择器保留交接动画**：优化窄屏及侧栏开合/拖拽过程中双宠避让与接管动画，支持滑行期抓宠不瞬移、宽屏精准落点、迷你蟹叠塔对齐，以及点击穿透不拦截模型菜单关闭。
  - *Dual-Mascot (Cat + Clawd) Side-Panel Snap, Debounced Parabolic Rebound & Model-Selector Handoff Animation*: Eliminates teleportation when grabbing sliding mascots, stabilizes wide-screen landing positions, aligns mini-crab totem stacks, and ensures click-through never blocks model-menu dismissal.

### Security & Quality / 安全与质量加固

- **CodeQL 告警修复与安全稳定性审计收口**：消除 CodeQL Alerts #30/#31 与正则多项式回溯隐患，完成多轮专项安全与稳定性审计并修复全部 27 项问题。
  - *CodeQL & Security Audit Hardening*: Resolves CodeQL Alerts #30/#31 and polynomial regex backtracking risks, closing all 27 security and stability findings identified during audits.

### Acknowledgements / 开源致谢

- 明确致谢 **[yiheng8023/antigravity-chinese](https://github.com/yiheng8023/antigravity-chinese)**（`v3.3.19`, `MIT License`, `Copyright (c) 2026 Antigravity Chinese Localization Contributors`）提供的中文本地化词库与前端 DOM 翻译匹配思路参考。
  - *Acknowledgements*: Gratefully acknowledges **[yiheng8023/antigravity-chinese](https://github.com/yiheng8023/antigravity-chinese)** (`v3.3.19`, `MIT License`, `Copyright (c) 2026 Antigravity Chinese Localization Contributors`) for the Chinese localization dictionary and frontend DOM translation pattern reference.

## [1.0.4] - 2026-11-21

### Added / 新增特性

- **插件自动检测更新、可选自动更新开关（默认关闭 `autoUpdate: "off"`）与热加载更新**：新增独立 Node 后端 `sidecars/daemon/update-service.mjs`（零前端外网请求，启动 `45s` 首检 + `6h` 周期，手动检查 `10s` 冷却），仅信任 GitHub 官方域名白名单（`api.github.com` / `github.com` / `objects.githubusercontent.com` / `release-assets.githubusercontent.com`）与最多 5 跳逐跳重定向校验、`64 MiB` 流式下载限流及 **SHA-256 强制 Fail-Closed 校验**（无 `digest` 或 `SHA256SUMS.txt` 直接拒绝执行）；CI 发布工作流（`.github/workflows/release.yml`）同步自动生成并上传 `SHA256SUMS.txt`。设置面板扩展至 **28 项**配置键（覆盖全 5 语种），在 **设置 → 关于** 提供检测状态、标题角标、一键热加载更新及「支持热加载即时生效，部分核心/样式或后台服务变更需强刷页面（`Ctrl+R` / `Cmd+R`）或重启」提示；Windows 支持静默原地升级并热注入所有已开窗口，源码仓支持 `git pull --ff-only` 热推并标注底层变更，macOS 提供官方 `.dmg` 下载链接引导。
  - *Auto-Update Check, Optional Auto-Update Toggle (`autoUpdate: "off"` by Default) & Hot-Reload Upgrades*: Adds an isolated Node-side `sidecars/daemon/update-service.mjs` (zero outbound requests from renderer code; `45s` startup check + `6h` interval, `10s` manual cooldown) enforcing strict GitHub host allowlists with hop-by-hop redirect validation, a `64 MiB` download cap, and **mandatory fail-closed SHA-256 verification** against release `digest` / `SHA256SUMS.txt` (simultaneously generated and uploaded by `.github/workflows/release.yml`). Expands the settings schema to **28** validated keys across all 5 languages, adding status badges, one-click hot-reload updates, and reload/restart guidance in **Settings → About**; supports silent in-place upgrades with live multi-window hot-reinject on Windows, `git pull --ff-only` hot-sync with core-change notices for source repos, and official `.dmg` release links on macOS.
- **设置页「一键卸载（可选清除数据）」与遥测磁盘 LRU 治理**：在 **设置 → 关于** 新增带内联二次确认的卸载入口（默认不勾选清除数据，自动将 `config.json` 备份至 `~/.gemini/config/obsidian-prism-config.backup.json` 并在重装时自动恢复）；勾选清除数据（统一 `--purge-data` 标识覆盖 Windows / macOS / CLI）可精准清理插件配置、缓存、12 个自有 `localStorage` 键及 `telemetry/` 目录，三端强制拦截符号链接/重解析点、`AG_PRISM_TELEMETRY_DIR` 环境变量归属校验及三大用户数据红线目录及其任意子目录（`conversations_archive`、`prism-knowledge-space`、`Antigravity-Spark`）。为 `history.mjs` 与 `usage.mjs` 新增跳过并发活跃文件的 LRU 磁盘容量上限自动修剪（`UsageLedger` 默认上限 `256` 文件）。
  - *In-Settings One-Click Uninstall (Optional Data Purge) & Telemetry Disk LRU Governance*: Adds an inline-confirmed uninstall workflow in **Settings → About** (data purge unchecked by default; automatically backs up `config.json` to `~/.gemini/config/obsidian-prism-config.backup.json` and restores it on reinstall). Opting into purge (`--purge-data` across Windows, macOS, and CLI) cleanly removes plugin configs, caches, 12 Prism `localStorage` keys, and `telemetry/`, while strictly blocking symlinks/reparse points, unowned `AG_PRISM_TELEMETRY_DIR` overrides, and user-data redline directories (`conversations_archive`, `prism-knowledge-space`, `Antigravity-Spark`) and their descendants. Adds active-file-safe LRU disk pruning to `history.mjs` and `usage.mjs` (`UsageLedger` defaults to `256` files).

### Fixed / 核心缺陷修复

- **修复多套餐与跨版本「选择模型卡住」问题**：重写推理滑块点击捕获为严格 **Fail-Open** 机制，全面覆盖 **Jio / Free**（单档位 `Claude 4.6 (Thinking)`、`GPT-OSS 120B`、`Gemini 3.8 Flash (Minimal)`）、**Pro**（无 Carbon 及禁用态模型行）、**Ultra 20x** 以及 `v2.33`/`v2.34`/未来未知版本（React Fiber 失效时 100% 放行原生点击）。原生二级菜单隐藏规则受 `html[data-ces-slider-ready='1']` 条件门控并在关闭面板瞬间立即清理（修复 `justClosed` 漏清理与闭屏 `localStorage` 缓存失效）；消除双 `MutationObserver` 互激并将 Orchestrator WebGL2 首帧挂载延后 1 帧 `rAF`。
  - *Eliminate Multi-Tier & Cross-Version Model-Selector Deadlocks*: Rewrites effort-slider click interception as strictly **Fail-Open**, covering **Jio / Free** (single-tier `Claude 4.6 (Thinking)`, `GPT-OSS 120B`, `Gemini 3.8 Flash (Minimal)`), **Pro** (disabled/non-Carbon rows), **Ultra 20x**, and `v2.33`/`v2.34`/future hosts (100% native click pass-through whenever React Fiber lookup misses). Gates native submenu hiding behind `html[data-ces-slider-ready='1']` and clears it immediately on menu close (fixing `justClosed` cleanup and closed-state `localStorage` cache misses), eliminates dual `MutationObserver` feedback loops, and defers Orchestrator WebGL2 mount by one `rAF` frame.
- **修复思考翻译「中英混排中途停翻」并打通 5 国目标语种全链路**：重构前后端 `isAlreadyTargetLang` 判定逻辑，避免含中文片段的中英混排推理被误判跳过；修复 `res.skipped === true` 污染本地缓存与锁死渲染态的缺陷，统一 `zh-HK`/`zh-MO -> yue` 规范化与短文本边界判定，全面打通简中（`zh-CN`）、繁中（`zh-TW`）、粤语（`yue`）、英文（`en`）、日文（`ja`）目标语种提示词、机翻映射与按语种隔离缓存。
  - *Fix Mid-Stream Mixed-Language Translation Halts & End-to-End 5-Locale Support*: Refactors client/server `isAlreadyTargetLang` heuristics so mixed Chinese/English reasoning is no longer skipped prematurely, stops `res.skipped === true` from poisoning local caches or locking render state, normalizes `zh-HK`/`zh-MO -> yue` and short-text boundaries, and wires locale-isolated caching, prompts, and machine-translation targets across `zh-CN`, `zh-TW`, `yue`, `en`, and `ja`.

### Security & Compliance / 安全与 Google Antigravity 风控加固

- **降频防风控、去除原生原型链篡改与编译产物零外联**：拖动思考力度滑块改为仅松手（`pointerup`）提交 `1` 次请求；移除 `HTMLElement.prototype.focus` / `Element.prototype.focus` 全局原型链覆盖；`reserveSession` 缓存 `startCascade` 协议阶段消除重复试探报错；移除渲染进程直连 `translate.googleapis.com`（确保编译产物零 Google 翻译 / GitHub API 外网请求）；提高配额悬停冷却至 `20s` / 手动刷新冷却 `5s`，并将历史步骤批量折叠改为 `rAF` 分帧执行；全套单测扩展至 **297 项**，默认静态主包控制在 **`692,096 B`（`675.88 KiB` < `680 KiB` 硬上限）**。
  - *Rate-Limit & Anti-Detection Hardening, Zero Prototype Patching & Zero Renderer Outbound Calls*: Effort slider drags now commit once on `pointerup`; removes all `HTMLElement.prototype.focus` / `Element.prototype.focus` prototype overrides; caches `startCascade` protocol stage in `reserveSession` to eliminate repeated probing errors; removes direct renderer calls to `translate.googleapis.com` (guaranteeing zero Google Translate / GitHub API outbound requests in compiled bundles); increases quota hover cooldown to `20s` / manual cooldown to `5s` and slices historical step folding across `rAF` frames; expands automated tests to **297** cases while keeping the default static main bundle at **`692,096 B` (`675.88 KiB` < `680 KiB` hard cap)**.

### Platform Testing Note / 平台测试说明

> **Important / 重要说明**：本次 `v1.0.4` 的所有 Windows 安装包、守护进程、热更新、卸载及 Antigravity `v2.34.0` 真机功能均已完成编译与实测验证；macOS 端相关变更（`installer/macos/Setup/main.swift`、`installer/macos/Common/CdpClient.swift` 及 macOS 更新引导）由于当前为 Windows 开发环境，尚未在真实 macOS 设备上进行编译与实机测试，将在 GitHub Actions macOS CI 构建后进一步验证，macOS 用户如遇问题欢迎提交 Issue 反馈。
>
> All Windows installer, daemon, hot-update, uninstall, and live Antigravity `v2.34.0` features in `v1.0.4` have been compiled and verified on Windows. Because this release was prepared in a Windows development environment, macOS-specific changes (`installer/macos/Setup/main.swift`, `installer/macos/Common/CdpClient.swift`, and macOS update prompts) have not yet been compiled or tested on physical macOS hardware and will be verified on GitHub Actions macOS CI; macOS users are welcome to report any issues via GitHub Issues.

## [1.0.3] - 2026-11-21

### Fixed / Antigravity Desktop `v2.34.0+` 紧急兼容适配

- **修复推理等级滑块锁死、Orchestrator 专属「生长水晶 × 液态晶床」WebGL2 棱镜滑块与 Claude 图标联动**：适配 Antigravity `v2.34.0` 将 `selectorCtx.effortIndex` 索引键由展示名（如 `Gemini 4 Neon`）切换为 kebab-case slug（如 `gemini-4-neon`、`claude-opus-5-5`、`gemini-3.8-flash`）的变化，新增 `normalizeEffortIndex` 与统一 slug 归一化查表，全面恢复 7 组多档位模型的滑块拖动与准确档位着色。针对 `v2.34.0` 新增的可自选底层规划模型的 Orchestrator，保留原生右侧二级子菜单（Neon / Carbon / Argon / Claude Opus 5.5），同时以无框极简布局直接融入菜单，打造专属 WebGL2 棱镜推理滑块：**左侧**为随档位生长的凸起高光泽切割水晶（立体切面 + 顶面锐利玻璃反光丝 + 105px 近场色散 + 4 路星芒），**右侧**为凹陷的深冷晶床原胚底槽与轻柔慢流的类液体待结晶母液光晕（拖满 `Extra` / 减动效 / 关闭氛围光 / 关闭菜单自动回到 `0fps` 休眠），配 **`2×8px`** 双态光刻档位刻度与**深冷钛灰缎面游标**（外缘搭载与输入框同源、32px 小半径的鼠标跟随光谱棱镜边）；旧版不可调宿主则无损回退带微雕锁的静态 `Auto` 棱镜条。当 Orchestrator 选用 Claude 规划模型时，底部模型触发按钮自动切换为 Claude 品牌图标并同步阵营态。
  - *Effort Slider Unlock, Living-Crystal Orchestrator Prism Bar & Claude Icon Sync*: Adapts to Antigravity `v2.34.0`'s shift from display-name keys to kebab-case slugs in `selectorCtx.effortIndex` (`gemini-4-neon`, `claude-opus-5-5`, `gemini-3.8-flash`) via `normalizeEffortIndex` and unified slug lookup, restoring unlocked multi-tier dragging and accurate tier badges across all 7 model groups. For `v2.34.0`'s selectable-planner Orchestrator, keeps the native submenu while seamlessly blending a frameless WebGL2 prism slider into the menu: the **active left side** renders polished, glossy cut crystal (crisp facet depth, top glass specular ribbon, 105px spectral dispersion, and 4-anchor glints), while the **inactive right side** recesses into an etched crystal-bed channel with subtle slow-flowing precursor liquid caustics (automatically sleeping at `0fps` when full, reduced-motion, ambient-off, or menu-closed), paired with **`2×8px`** dual-contrast etched detent ticks and a **gunmetal titanium-grey knob** ringed by a compact 32px mouse-tracking composer prism rim (falling back to the laser-etched locked `Auto` bar on legacy hosts). Selecting a Claude planner under Orchestrator automatically shows the Claude brand icon and camp state on the composer trigger.
- **恢复遥测悬浮栏与 512K 上下文液瓶（只读宿主渲染器 `lsWrapper` 代理回退，0 B 主包增量）**：针对 Antigravity `v2.34.0` 的 `language_server` 取消命令行 `--csrf_token` 参数（改为 stdin 注入）导致本地直连遥测停摆的问题，新增纯 Node 侧只读回退适配器 `vendor/pulse-dashboard/sidecars/panel/renderer-rpc-adapter.mjs`（保留 `v2.33.x` 及更早版本直连通道 100% 不变）。仅当无 CLI 凭据时自动切入 `renderer-proxy` 模式，复用宿主已认证的 `lsWrapper` 并严格限制 5 个只读 RPC 白名单与 UUID 校验；在渲染器端原地剥离所有 `systemPrompt`、`messagePrompts`、会话摘要正文、工具输出与 `tokenBreakdown` 子树，仅跨 CDP 传输数 KB 纯数字/时间戳结构，并将 Protobuf-ES `Timestamp`、`Duration`、oneof `remaining`、数字 `apiProvider` 枚举及 `step.case` 归一化为标准遥测协议，完整恢复实时速率（TPS）、首字延迟（TTFT）、缓存命中率、5h/weekly 额度组与 512K 实体试管。
  - *Telemetry Bar & 512K Context Vial Recovery (Read-Only Renderer `lsWrapper` Fallback, 0 B Main-Bundle Cost)*: Restores live telemetry on Antigravity `v2.34.0` where `language_server` no longer passes `--csrf_token` on the command line. Adds a Node-side read-only fallback (`renderer-rpc-adapter.mjs`) while keeping the direct HTTP path 100% intact for `v2.33.x` and earlier. Enforces a 5-method read-only allowlist and strict UUID validation, projects numeric/timestamp telemetry in-renderer while stripping all prompts, snippets, tool payloads, and token breakdown trees before crossing CDP, and normalizes Protobuf-ES `Timestamp`, `Duration`, oneof `remaining`, numeric `apiProvider`, and `step.case` fields back into live TPS, TTFT, cache hit rate, quota buckets, and 512K vial metrics.
- **恢复首页/面板用量统计（Usage Rollup）全量会话、步数、24 小时分布与子代理归属**：适配 `v2.34.0` 渲染器移除 `getAllCascadeTrajectories` 的变化，在 `renderer-proxy` 模式下通过只读 `discoverLocalConversations` 补齐 `searchConversations` 遗漏的本地 `.db` 会话 ID；`fetchUsageRollupBatch` 直接复用含完整 `steps[i].metadata.createdAt` 与 `invokeSubagent` 的投影轨迹，并修正 `usage-core.js` 对 `summaryObj.stepCount === 0` 的判定，修复步数归零、24 小时调用分布坍缩到单小时及子代理漏统的问题。
  - *Usage Rollup Full History, Step Counts, 24h Distribution & Subagent Recovery*: Compensates for the removal of `getAllCascadeTrajectories` in `v2.34.0` by supplementing `searchConversations` with read-only local `.db` ID discovery via `discoverLocalConversations`, reusing projected trajectories with full `steps[i].metadata.createdAt` and `invokeSubagent` links inside `fetchUsageRollupBatch`, and fixing `stepCount === 0` precedence in `usage-core.js` to restore accurate step counts, hourly distribution, and subagent attribution.
- **恢复 `v2.34.0` 正文流式动效与离线上下文估算选择器**：适配 `v2.34.0` 将回答正文容器由 `[data-testid="planner-response-text"]` 变更为 `[data-testid="agent-response"] [data-markdown-root]`，`stream-choreography.js` 与 `vendor/pulse-dashboard/inline-fallback.js` 同步扩展双版本选择器，全面恢复流式分段淡入、逐词水墨羽化与代码扫描动效。
  - *Streaming Prose Choreography & Fallback Selector Adaptation*: Extends `stream-choreography.js` and `vendor/pulse-dashboard/inline-fallback.js` to match both legacy `[data-testid="planner-response-text"]` and `v2.34.0` `[data-testid="agent-response"] [data-markdown-root]`, restoring streaming fade-ins and code-scan animations.

### Changed & Optimized / 性能优化、模型目录补全与测试稳定化

- **消除 `renderer-proxy` 模式每 15 秒重复扫描进程开销**：将 `AntigravityClient.discover()` 在 `renderer-proxy` 模式下的缓存周期由 `15s` 延长至 `120s`（错误时立即强刷），消除 `v2.34.0` 后台周期性拉起 PowerShell/netstat 寻找 `--csrf_token` 的 CPU 尖峰；同步在 `renderer-proxy` 模式下跳过依赖直连 CSRF 的后台 worker 线程，并将代理投影上限对齐 `8 MiB`。
  - *Eliminate 15s Process-Discovery Churn in `renderer-proxy` Mode*: Extends `AntigravityClient.discover()` cache TTL from `15s` to `120s` under `renderer-proxy` (still refreshing immediately on error) to stop periodic PowerShell/netstat scans, skips direct-CSRF background worker spawning in proxy mode, and aligns the projected trajectory budget to `8 MiB`.
- **补全 Gemini 4 系列与 Orchestrator 变体识别、稳定化跨平台 CI 与主包预算控制**：完善 `usage.mjs`、`context.mjs`、`model-glyph-crystal.js` 对 `Gemini 4 Neon / Carbon / Argon / Hydrogen` 与 `Orchestrator (Neon|Carbon|Argon)` 的家族和展示名识别；加固 `renderer-rpc-adapter.mjs` 对字符串型 `modelOrAlias.choice.value` 防 `NaN` 保护与按修改时间降序截断；稳定化 `test/vendor-coexist.test.mjs` 在 macOS CI 下的异步回调轮询时序；零新增 WebGL2 Uniform 完成滑块分区着色器升级，默认静态主包控制在 **`684,659 B`（`668.61 KiB`）**（严格低于 `670 KiB` / `686,080 B` 硬红线，余量 **`+1,421 B`**），新增 `test/v234-compat.test.mjs` 回归套件使全仓自动化测试扩展至 **276 项**。
  - *Gemini 4 / Orchestrator Catalog Updates, CI Stability & Main-Bundle Discipline*: Adds `Gemini 4 Neon / Carbon / Argon / Hydrogen` and `Orchestrator (Neon|Carbon|Argon)` recognition across `usage.mjs`, `context.mjs`, and `model-glyph-crystal.js`, guards non-numeric `modelOrAlias.choice.value` against `NaN` and sorts summaries by recency before truncation in `renderer-rpc-adapter.mjs`, replaces a fixed-delay wait in `test/vendor-coexist.test.mjs` with bounded polling for macOS CI stability, upgrades the prism slider shader with zero new WebGL2 uniforms while keeping the default static bundle at **`684,659 B` (`668.61 KiB`)** (`+1,421 B` headroom under `670 KiB`), and adds `test/v234-compat.test.mjs` (bringing the suite to **276** tests).

## [1.0.2] - 2026-11-21

### Added / 新增特性

- **Chat 对话模式（Beta · 默认关闭，`sidebarStudio`）**：在 **设置 → 外观 → Beta 内容** 中新增 `Chat 对话模式 (Beta)` 实验性开关（默认关闭 `"off"`，支持运行期无感热开/热关，扩展外观控制中心至 **27 项**配置键并覆盖全 5 语种）。关闭态不编译客户端、不注册 CDP 绑定、不拉起后台服务；开启后通过独立按需模块注入 Code / Chat 双极工作台：
  - **Pure 纯对话隔离与动态白名单**：基于单会话级 `CustomAgentSpec` 实现默认零工具/零 MCP/零钩子隔离，在输入框提供内联策略胶囊（联网搜索、图片与文件、保留用户规则、`zeroTools` 零工具模式），并支持动态识别已安装插件与 MCP 配置单会话白名单，100% 保持全局 Code 权限零写入（`globalPermissionWrites === 0`）。
  - **Spark 单目录工作区与安全导入**：支持为单个目录创建隔离的 Spark 对话空间，内置跨平台原生目录选择器与文件夹浏览器，支持拖入/选择文件安全导入、自动冲突重命名与退出还原基线；跨平台共享目录识别兼容 Win32 大小写/尾斜杠、UNC、WSL `/mnt/<drive>/...` 与底层 File ID（`dev:ino`）。
  - **侧栏整理、批量操作与精简对话视图**：支持文件夹 CRUD、按时间分桶与会话拖拽归类、置顶/重命名/归档/还原/删除及多选批量操作（自动跳过运行中会话且绝不触碰 Code 会话）；运行态对话页提供顶栏快捷条（置顶、重命名、导出 Markdown、新建）、带推理档位（Low/Medium/High/XHigh）的 Gemini 模型菜单、`data-ag-chat-minimal` 极简 Pulse 轻卡片与启动提示词芯片。
  - *Chat Mode (Beta · Off by Default, `sidebarStudio`)*: Adds an experimental `Chat Mode (Beta)` toggle under **Settings → Appearance → Beta** (`"off"` by default, hot-toggleable without restart, expanding the validated settings schema to **27** keys across all 5 languages). In the off state, the client is never compiled, no CDP binding is registered, and no background service starts. When enabled via an isolated on-demand module, it adds a Code / Chat dual-mode workspace featuring: (1) **Pure** per-session `CustomAgentSpec` isolation with inline policy toggles (web search, images/files, user rules, `zeroTools`) and dynamic plugin/MCP allowlists while keeping global Code permissions untouched (`globalPermissionWrites === 0`); (2) **Spark** single-directory workspaces with native folder pickers, safe file drag-and-drop import, and cross-platform Win32/UNC/WSL/`dev:ino` shared-directory detection; (3) sidebar folder drag-and-drop grouping, multi-select batch actions (skipping running/Code sessions), chat topbar actions (pin, rename, Markdown export, new chat), Gemini reasoning-tier model menu, minimal Pulse cards, and starter chips.
- **对话库体积体检与离线安全归档工具（`npm run archive:conversations`）**：在 **设置 → 关于** 中自动体检本地对话库体积与历史隐藏子代理占比（5 语种界面），支持一键生成离线安全归档与无损还原脚本，缓解大量历史子代理会话堆积导致的 `language_server` 内存膨胀。归档全程**只移动不删除**，将 `.db` + `.db-wal` + `.db-shm` 三件套捆绑移入带 `manifest.json` 的独立批次目录，完整保留主对话与活跃子代理并支持一键无损还原与异常批次恢复。
  - *Conversation Storage Health & Offline Archiver (`npm run archive:conversations`)*: Adds 5-language local conversation DB diagnostics in **Settings → About** and one-click offline archive/restore script generation to curb `language_server` memory bloat from accumulated hidden subagent `.db` files. Strictly move-only (never deletes), bundling `.db` + `.db-wal` + `.db-shm` sets into manifest-tracked batches while preserving main conversations and active subagents, with lossless restore and recovery support.
- **Windows & macOS 交互式安装确认流程**：双端图形安装器（`installer/setup/Program.cs` 与 `installer/macos/Setup/main.swift`）打开后改为先做只读环境预检（检测 Antigravity Desktop 路径/版本/调试端口及现有安装态，零文件写入），由用户显式点击 **「立即安装」/「重新安装 / 升级」**、**「卸载并恢复原版」** 或 **「取消」** 后才执行操作，不再双击即自动静默安装；命令行 `--silent` 自动化链路保持完全兼容。
  - *Interactive GUI Install Confirmation (Windows & macOS)*: Both desktop installers now run a read-only environment preflight on launch (zero writes) and wait for explicit user choice (**Install / Reinstall & Upgrade**, **Uninstall & Restore**, or **Cancel**) instead of auto-installing immediately; `--silent` CLI automation remains fully compatible.
- **本地可视化光学与 `/studio` 预览工作台（`npm run workbench`）**：随开源仓库提供完整的本地 `workbench/` 工程预览台，支持 Single / Split / Quad / Matrix 四模式实时调参及隔离沙盒化的 `/studio` 双极 Chat 交互预览与项目级权限审计抽屉；全仓自动化测试扩展至 **270 项**，覆盖 Ubuntu 24.04 / Windows / macOS 三平台 CI 与 CodeQL 安全门禁。
  - *Local Optical & `/studio` Preview Workbench (`npm run workbench`)*: Includes the local `workbench/` visual preview suite (Single / Split / Quad / Matrix optical inspector plus sandboxed `/studio` Chat preview with project-scoped permission audit drawer), backed by **270** automated tests across Ubuntu 24.04, Windows, and macOS CI plus CodeQL security gates.

### Changed & Optimized / 架构与性能优化

- **Host Turbo 运行态减负与 GPU 纹理显存回收**：新增非侵入式 Host Turbo 优化——将宿主重复内联注入的 `alert.css` 去重为 `<head>` 单例（保留 React 原节点仅置 `disabled=true`，卸载时无损还原）；为对话图片自动补齐 `decoding="async"` 与 `loading="lazy"`；窗口失焦 `1.2s` 后暂停呼吸/旋转/Shimmer 动画并在恢复焦点或交互时 **`0ms` 瞬时唤醒**；侧栏折叠态与隐藏（`0×0`）扩展面板 iframe 自动跳过样式采样与主题推送并由 `ResizeObserver` 在显露时即时补推；已完成的历史 `<pre>` 代码块缓存短路跳过子节点重扫；`ag-v2-chroma-fx` 粒子画布在空闲及动画结束后自动回收至 `0×0` 释放 GPU 纹理显存。
  - *Host Turbo Runtime Relief & GPU Texture Reclamation*: Deduplicates repeated inline host `alert.css` `<style>` tags into a `<head>` singleton (restored losslessly on teardown), applies `decoding="async"` / `loading="lazy"` to images, pauses ambient/shimmer animations `1.2s` after window blur with `0ms` instant wake on focus/input, skips style reads and `postMessage` for collapsed/hidden extension iframes (syncing via `ResizeObserver` on reveal), short-circuits sealed `<pre>` code-block scans, and reclaims idle `ag-v2-chroma-fx` particle canvases to `0×0` to free GPU memory.
- **后台遥测引擎与 Daemon 内存/轮询瘦身**：`vendor/pulse-dashboard/` 改用持久化 HTTP Keep-Alive 连接池（`maxSockets: 2`）并在 `GetCascadeTrajectoryGeneratorMetadata` 默认传入 `includeMessages: false`；`TrajectoryJson` 为被 Schema 丢弃的超大字段引入零分配丢弃快路径；多级内存与轮询预算全面收紧（`trajectory-reader` `4 MiB`、`store` `32` 会话 LRU 并保护处理中后台任务、`delegated-usage` `2 MiB`、Worker 老生代上限收紧至 `48 MB` / `32 MB` 并补充 OOM 诊断字段）；思考转译内存缓存上限收敛至 `400` 条；Daemon 支持 `telemetryModule === 'off'` 或闲置 `120s` 自动释放遥测客户端，并延长后台摘要缓存至 `15s`。
  - *Background Telemetry & Daemon Memory Slimming*: Switches `vendor/pulse-dashboard/` to persistent Keep-Alive HTTP pooling (`maxSockets: 2`) with `includeMessages: false`, adds a zero-allocation discard fast path in `TrajectoryJson`, tightens memory/polling budgets (`4 MiB` reader, `32`-session LRU protecting active background jobs, `2 MiB` delegated usage, `48 MB` / `32 MB` worker old-space caps with OOM diagnostics), trims translator in-memory cache to `400` entries, and releases idle telemetry clients in Daemon after `120s` (or when `telemetryModule === 'off'`).
- **Chat 列表节流与静态主包无损压缩（`662.15 KiB < 670 KiB`）**：`live-host-adapter.mjs` 实施 `lastKnownById`（`<= 2000`）与已删会话 tombstone（`<= 1000` / 5 分钟 TTL）封顶，`sidebar-client.js` 引入确定性时间戳、隐藏页签跳过同步与渲染签名短路防无效 DOM 重建；`cdp.js` 落地带严格接口/关键字/预处理保护的 `minifyGlsl` 局部变量压缩、声明值安全 6→3 位 Hex 色值压缩与安全成员访问池化，`thought-settings-ui.js` 精简 5 语种字典表并整数化品牌 SVG 坐标，使默认静态主包收敛至 **`678,046 B`（`662.15 KiB`）**，留足 **`+8,034 B`** 安全余量。
  - *Chat Throttling & Lossless Main Bundle Slimming (`662.15 KiB < 670 KiB`)*: Bounds `lastKnownById` (`<= 2000`) and deleted tombstones (`<= 1000` / 5m TTL), adds deterministic timestamp parsing and render-signature DOM diff skipping in `sidebar-client.js`, and adds interface-safe `minifyGlsl` local-identifier shortening, safe 6-to-3 hex CSS compaction, compact 5-language dictionaries, and integer SVG coordinates—bringing the default static bundle down to **`678,046 B` (`662.15 KiB`)** with `+8,034 B` headroom.

### Security / 纵深安全加固

- **Thought Translator 全量 IPv6 SSRF 防护与凭据防泄漏**：`translator-service.mjs` 新增完整 IPv4 / 8 段 IPv6 解析，严格拦截未指定地址、链路本地（`169.254.0.0/16`、`fe80::/10`）、云元数据（`fd00:ec2::/32`、`100.100.100.200`、`.metadata.google.internal`）以及 IPv4-mapped、IPv4-translated、IPv4-compatible、NAT64、6to4 变体封装，收紧无密钥本地 ULA 前缀正则防止公网域名误放行；自定义 `baseUrl` 被安全规则拦截时直接拒绝发请求并报错，杜绝静默回退至 `api.openai.com` 导致第三方 API Key 泄漏。
  - *Full IPv6 SSRF Defense & API Key Leak Prevention*: Adds complete IPv4 / 8-hextet IPv6 parsing in `translator-service.mjs` to block link-local, unspecified, cloud-metadata, IPv4-mapped/translated/compatible, NAT64, and 6to4 bypasses, tightens keyless local ULA prefix matching against public-domain spoofing, and rejects blocked custom `baseUrl` values outright rather than silently falling back to `api.openai.com` with third-party credentials.
- **Chat Beta 后端硬门禁、Fail-Closed 隔离与沙盒防护**：`inject.js` 与 `sidecars/daemon/main.mjs` 对 `SIDEBAR_BINDING` 实施关闭态零注册 + `JSON.parse` 前置硬拦截、主 Frame 与文档代际强校验及销毁撤权、基于标准化动作的 `Buffer.byteLength` 载荷上限（`128 KiB` / `12 MiB`）与 `setPrefValue(s)` 客户端拒载；`sidebar-client.js` 在 Chat 隔离构包失败时强制 fail-closed 拒发绝不回退无隔离参数，关闭态零监听零轮询并对称解绑；`sidebar-service.mjs` 与 `live-host-adapter.mjs` 加固 `sandboxRoot` 复核、扩大危险导入扩展名拦截清单、阻断原型污染键并全面采用零 Shell 拼接参数数组调用。
  - *Chat Beta Backend Gating, Fail-Closed Isolation & Sandbox Hardening*: Enforces disabled-state zero binding registration and pre-parse gating on `SIDEBAR_BINDING`, main-frame/document-generation verification with teardown revocation, normalized-action `Buffer.byteLength` payload caps (`128 KiB` / `12 MiB`), and client `setPrefValue(s)` rejection; enforces fail-closed Chat message send/creation isolation and zero-listener disabled state in `sidebar-client.js`; hardens `sandboxRoot` verification, blocked import extensions, prototype-pollution filtering, and zero-shell native picker invocations.
- **双端安装器、归档器与守护进程文件系统安全加固**：`installer/setup/Program.cs` 新增 Zip Slip 路径前缀边界校验、重解析点/符号链接链拦截、系统与用户根目录防误删护栏、PID 命令行身份复核，并以 `powershell.exe -EncodedCommand` + 环境变量替代 `cmd.exe` 字符串拼接；`conversation-archive.mjs` 升级全平台 `language_server` / 宿主进程检测（涵盖 Windows 平台后缀进程且查询异常 fail-closed）、CLI 非法数值参数 fail-closed 拒绝、逐级防符号链接与 `0o700` 辅助脚本权限；`main.mjs`、`tools/install-plugin.cjs` 与 `cdp.js` 全面对齐 `O_EXCL ('wx')` 排他原子写、`0o600` 权限、双向防符号链接及跳过 `.daemon.pid` / `*.log` / `*.tmp`。
  - *Installer, Archiver & Daemon Filesystem Hardening*: Adds Zip Slip prefix checks, reparse-point chain blocking, protected system/user root uninstall guards, PID identity checks, and `powershell.exe -EncodedCommand` (replacing `cmd.exe`) in `Program.cs`; hardens `conversation-archive.mjs` with full-platform `language_server` / host process detection (fail-closed on query error), strict CLI numeric validation, symlink-chain rejection, and `0o700` helper scripts; aligns `main.mjs`, `install-plugin.cjs`, and `cdp.js` on `O_EXCL ('wx')` atomic writes, `0o600` permissions, and symlink defenses.
- **Workbench、Omni、Host Bridge 硬化与 CodeQL 告警修复**：`workbench/server.cjs` 补齐 `fs.realpathSync` 根目录校验及回环 Host / Origin / `Sec-Fetch-Site` / `X-Studio-Token`（`timingSafeEqual`）核验；`workbench/app.js` 收敛 DOM 属性白名单，`main.mjs` 补全 `SIDEBAR_BINDING` 数值转义屏障，修复全部 CodeQL 告警；`workbench-page.mjs` 移除 `postMessage` 本地完整路径并锁定 `targetOrigin`；`host-workbench-enhancer.js` 限制扩展面板 iframe 主题 `postMessage` 仅放行 `plugin://`、`vscode-webview://` 及本地回环源。
  - *Workbench, Omni & Host Bridge Hardening (0 CodeQL Alerts)*: Adds `fs.realpathSync` containment and loopback Host/Origin/`Sec-Fetch-Site`/`X-Studio-Token` (`timingSafeEqual`) checks in `workbench/server.cjs`, allowlists DOM attributes in `workbench/app.js` and sanitizes `SIDEBAR_BINDING` eval IDs in `main.mjs` (bringing open CodeQL alerts to **0**), strips local full paths from `workbench-page.mjs` `postMessage`, and restricts extension iframe theme `postMessage` to `plugin://`, `vscode-webview://`, and loopback origins.

### Fixed / 缺陷修复

- **消除虚拟滚动切换会话误闪烁与双极切换干扰**：`stream-choreography.js` 改用真实会话标识（`data-cascade-id` / `href`）替代易随虚拟滚动漂移的列表下标 `selIdx` 判定会话切换，并新增 `suppressEntryMotion` 与 Chat 模式宠物让位逻辑。
  - *Virtual-Scroll Session Flicker & Dual-Mode Transition Fixes*: Tracks real session IDs (`data-cascade-id` / `href`) instead of shifting virtual-scroll DOM indices in `stream-choreography.js`, adding `suppressEntryMotion` and Chat-mode mascot clearance.
- **修复样式自愈指纹、Beta 分栏持久化与生命周期并发竞态**：对齐 `data-ag-cs-flat` 长度指纹自愈及热刷新清除逻辑；修复设置面板重启后丢失 **Beta 内容** 分栏状态的问题并去重内联 Repo 桥接；`ui-runtime.js` `teardownCore()` 清理游离 `220ms` 脉冲条校准定时器；`main.mjs` 将 `verifyAndHealEntry` 纳入 `_runEntryExclusive` 串行队列并修复 `_handleStorageAction` `NaN` 索引时间跳过刷新及 `ensureLsClient` 并发释放问题；清理多处未引用死代码与冗余 CSS。
  - *Style Self-Healing, Beta Tab Persistence & Concurrency Fixes*: Aligns `data-ag-cs-flat` length-fingerprinted self-healing, fixes **Beta** sub-tab persistence in `settings-panel.js`, cancels pending `220ms` pulse-bar timers on `teardownCore()`, serializes `verifyAndHealEntry` via `_runEntryExclusive`, fixes `NaN` storage-index refresh and `_telemetryInFlight` protection in `_handleStorageAction`, and removes dead helpers/CSS.
- **修复 macOS 跨平台兼容性与全链路版本/协议元数据**：`conversation-archive.mjs` 兼容 macOS 系统根符号链接（`/var -> private/var`、`/tmp -> private/tmp`）同时严格拒绝其他任意符号链接，并修正大小写不敏感 APFS 下的路径共享断言；统一全仓版本号与许可证标识为 **`1.0.2`** / **`GPL-3.0`**（含 `package.json`、`plugin.json`、`CITATION.cff`、`app.manifest`、`workbench/app.js`、Issue 模板与安装器兜底）。
  - *macOS Compatibility & Version/License Alignment*: Allows macOS system root links (`/var`, `/tmp`) in `conversation-archive.mjs` while keeping all other symlinks blocked, fixes case-insensitive APFS path assertions in tests, and aligns `1.0.2` / `GPL-3.0` metadata across all manifests, templates, installers, and workbench views.

## [1.0.1] - 2026-11-18

### Added / 新增特性

- **Omni 宿主原生右侧内置浏览器联动与 `v2.33.0+` 官方优先礼让 (`omniModule` / `linkTarget`)**：对宿主原生 `<a href="http...">` 链接 100% 礼让官方内置路由、页内搜索、外链确认窗与原生右键菜单，同时对纯文本裸 URL / `localhost` 端口与思考转译内链接直连宿主原生右侧可拖拽拉伸、多标签可关闭的内置 Browser Tab（基于宿主隔离 `wcvBrowser` 真内核渲染与 `browser-hole-ancestor` 全链路透明视口穿透，同步兼容 `v2.33.0+` 宿主右侧面板签名）。
  - *Omni Native Right-Pane Browser Tab Integration & `v2.33.0+` Stock-First Yielding (`omniModule` / `linkTarget`)*: Yields 100% of stock `<a href="http...">` clicks and context menus to the host's native `defaultLinkOpenTarget`, in-page search, and confirmation modals, while routing bare URLs, `localhost` ports, and translated links into native resizable, multi-tab closable host Browser Tabs (`wcvBrowser` isolated views with `browser-hole-ancestor` transparent viewport pass-through and `v2.33.0+` right-pane scope compatibility).
- **零悬停干扰纯右键操作菜单**：日常阅读保持零悬停浮条干扰，仅在右键点击（`contextmenu`）裸链接、文件药丸、Artifact 卡片、代码块路径头或 Mermaid 图表时弹出操作菜单，支持内外部浏览器/检视台打开、在文件夹中定位选中、复制绝对/相对路径、作为 `@引用` 填入输入框及 Mermaid 图表无损缩放。
  - *Right-Click Context Menu (Zero Hover Clutter)*: Keeps reading surfaces free of hover toolbars; surfaces actions strictly on `contextmenu` over bare links, file pills, Artifact cards, code headers, and Mermaid diagrams (open in side-pane/default app, reveal in folder, copy absolute/relative paths, insert as `@mention` into composer, and zoom Mermaid diagrams).
- **本地 `127.0.0.1` 流式媒体网关与超限文件自动接管检视台**：内置仅绑定本地回环接口的随机令牌鉴权 HTTP `206 Range` 流式网关，对宿主正常支持的 `<= 200MB` 音视频及原生 CSV/PDF/HTML 预览 100% 礼让官方预览器，仅当宿主右侧边栏报体积超限（`> 20MB` / `> 200MB`）或无预览时自动原位接管为五大流式检视台（切回正常文件自动卸载还原）：① 大体积视频逐帧步进（`1/30s`）、倍速、`A-B` 区间循环与当前帧无损 PNG 截图；② 音频实时波形渲染与毫秒级时间码打点；③ SVG 与透明图像棋盘格无损缩放画布及 `1x/2x/4x` PNG 光栅化导出；④ 本地 HTML 响应式视口沙盒与 PDF 原生流式阅读；⑤ `CSV/TSV/JSONL` 冻结表头检索排序分页与 `TTF/OTF/WOFF2` 字体多字号瀑布流样张预览。
  - *Loopback HTTP `206 Range` Streaming Gateway & Unsupported-File Auto-Upgrade*: Adds a loopback-only (`127.0.0.1`) token-authenticated streaming server that yields cleanly to native host viewers (`<= 200MB` media, CSV, PDF, HTML, images) and automatically upgrades `> 20MB` / `> 200MB` size-limit or unsupported views in-place into five workbenches: (1) frame-stepped (`1/30s`) large video inspection, `A-B` loop, and lossless PNG frame capture; (2) real-time audio waveform rendering with millisecond markers; (3) checkerboard SVG/transparent-image zoom canvas with `1x/2x/4x` PNG export; (4) responsive local HTML sandboxes and streaming PDF reader; (5) frozen-header `CSV/TSV/JSONL` table search/sorting/pagination and `TTF/OTF/WOFF2` font waterfall specimens.
- **`CSS.highlights` 零 DOM 篡改逐词水墨羽化流式淡入与裸链接激活**：采用 CSS Custom Highlight API 实现主对话与原生思考流的五级 `::highlight(ag-stream-f0..f4)` 逐词水墨羽化淡入（配合思考转译 Smooth Token Pacer 柔焦步进引擎，完结即归零至 `0fps`），并无损激活对话与终端内的裸 `http(s)://`、`localhost` 端口与本地文件路径，零 `replaceChild` 节点拆分，100% 保持宿主 React 19 `HostText` 节点完整。
  - *Zero-DOM-Mutation Ink-Feather Streaming Fade & Bare URL/Path Activation (`CSS.highlights`)*: Delivers 5-stage `::highlight(ag-stream-f0..f4)` word-level ink-feather streaming fade-ins across main responses and native thinking blocks (paired with a Smooth Token Pacer soft-focus engine in Thought Translator that settles to `0fps` on completion), while activating bare URLs, `localhost` ports, and local file paths without splitting or detaching host React 19 `HostText` nodes.
- **工作台与扩展面板适配、26 项设置扩展与思考转译增强**：新增 `plugin://*` 扩展面板四主题变量实时同步桥、已完成长代码块（`>= 48` 行）Sticky 吸顶与手动折叠、左侧会话导轨章节刻度与悬停大纲过滤（含 `Alt+↑/↓` 轮次跳转）、三态 `0fps` 静态语义边缘余晖；设置中心扩充至 **26 项**可校验配置键（含 `omniModule`、`linkTarget`、5 档强调色含纯银钛单色 `mono`、3 档圆角、4 档代码字体与连字、环境光浓度、双语对照视图），提供三档场景预设（完整光效 / 专注编码 / 静默省电）、脱敏 JSON 导入/导出备份与已存翻译 API Key 一键清除按钮；思考转译新增 `file://` 行号药丸还原、本地免密 Ollama/LM Studio/vLLM 直连与并发限流队列；双端独立安装器支持直接部署完整本地插件树。
  - *Host Workbench Integration, 26-Key Settings Center & Thought Translator Upgrades*: Adds real-time four-theme token syncing for `plugin://*` extension iframes, sticky headers with manual folding for completed code blocks (`>= 48` lines), conversation rail outline filtering with `Alt+↑/↓` navigation, and three-state `0fps` semantic edge cues; expands the settings schema to **26** validated keys with three scene presets (Full Visuals / Deep Focus / Silent Eco), sanitized JSON config backup/restore, and one-click stored API key clearing; adds `file://` line-number jump pills, keyless local LLM endpoints, concurrency queuing, and full local plugin deployment in Windows/macOS installers.

### Changed & Optimized / 架构重构与优化

- **`ui-runtime.js` 微内核拆分**：将原单体运行时重构为轻量微内核加 6 个独立控制器模块（`home-studio-panel.js`、`home-ripple-host.js`、`model-glyph-crystal.js`、`stream-choreography.js`、`prism-rim-canvas.js`、`host-workbench-enhancer.js`）。
  - *Microkernel Runtime Split*: Decomposes `ui-runtime.js` into a compact microkernel orchestrating 6 independent controller modules.
- **全局共享字符串池编译与按需动态注入**：`cdp.js` 引入跨模块共享字符串池、GLSL 着色器预压缩与内嵌 CSS 常量折叠，静态主包体积收敛至 **`669.08 KiB`**（低于 `670 KiB` / `680 KiB` 门限），Omni 客户端通过独立按需模块注入；增量配置刷新构建耗时降至 **`< 3.6ms`**，并在 300Hz 高刷屏下将稳态背景极光限频至 `~30fps`、空闲 `1.2s` 转入 `0fps` 休眠。
  - *Shared-Pool Compiler & On-Demand Injection*: Upgrades `cdp.js` with a cross-module shared string pool, GLSL minification, and CSS constant folding (`669.08 KiB < 670 KiB` static main bundle, plus on-demand Omni client injection); reduces warm config refresh builds to `< 3.6ms` and enforces `~30fps` steady-state throttling with `0fps` idle sleep on 300Hz displays.
- **长会话运行态零损性能优化与思考缓存零阻塞重构（`52.5×` 流式帧率跃升）**：对核心渲染管线与全模块实施 `O(1)` 缓存与批量读写分离（含 `smooth-caret` 选区快筛后置滚动读取、`prism-rim-canvas` 几何缓存读写拆相、双流 `CSS.highlights` 同名桶零冲突共享及阻断外部 Pulse 2s 重注入回流死锁）；全链路重构思考转译存储缓存，采用 `checkVisibility()` 拦截外层折叠组幽灵 DOM 水合、视口 `800px` 捕获滚动懒水合、消除折叠块 `preload` 缓存命中重复大正则、L1 热窗口空闲防抖刷盘、`custom` 风格标签首帧命中与 Daemon 单飞异步原子落盘，在 `34k+` 节点超长活跃会话流式并发压测下帧数提升 **`52.5×`**、帧间隔 P50 降至 **`3.30ms`**、满缓存流式耗时比空缓存反降 **`74.5%`**，且 100% 保留全部光学与动效细节。
  - *Zero-Visual-Loss Long-Session Optimization & Lock-Free Thought-Cache Overhaul (`52.5×` Streaming FPS Boost)*: Implements `O(1)` caching and strict DOM write/read phase separation across all runtime modules (`smooth-caret` fast-path selection gating, two-phase `prism-rim-canvas` geometry reads, conflict-free shared `CSS.highlights` buckets, and external Pulse re-injection deadlock prevention); overhauls Thought Translator storage caching with `checkVisibility()` hidden-ancestor ghost-DOM suppression, `800px` viewport-band lazy hydration on captured scroll, `O(1)` folded-preload regex/hash elimination, L1 hot-window idle-debounced flushes, first-frame persisted `custom` style-tag hits, and Daemon single-flight async atomic disk writes—delivering a `52.5×` streaming frame-rate boost (`3.30ms` P50 frame interval, `0.00ms` forced synchronous layout, and `74.5%` lower task time under full cache) in `34k+`-node sessions.
- **遥测引擎对齐 `v0.9.1`、饱满光学配额条与 1:1 原版像素点阵滑块**：`vendor/pulse-dashboard/` 对齐上游 `ATtacK030130/antigrative-dashboard` `v0.9.1`（MIT），重塑饱满实心光学渐变配额条，支持主会话与 Swarm/子代理 Token 消耗拆分、Cache 命中率与基于 CDP 进程族谱的多实例归属；Windows 平台采用 `NtQueryInformationProcess` 零 WMI 内核直读快车道（`< 520ms`），内置胶囊采用独立 `#ag-prism-pulse-bar` 宿主标识并在新建会话首页自动隐退，上下文试管卡片收敛为黄金紧凑比例且右边界向内对齐主输入框；推理等级滑块 1:1 忠实还原原版 Claude / Gemini 高对比像素方块点阵、档位刻度圆点与 `High` 档发光细边框，并支持 `mono` 纯银钛与全局动效档位联动。
  - *Telemetry `v0.9.1` Alignment, Solid Optical Quota Bars & 1:1 Pixel-Matrix Effort Slider*: Aligns `vendor/pulse-dashboard/` with `ATtacK030130/antigrative-dashboard` `v0.9.1` (MIT) with redesigned solid optical-gradient quota bars, main vs. Swarm/subagent token attribution, cache hit rate, and CDP process-lineage discovery; introduces a zero-WMI `NtQueryInformationProcess` fast path on Windows (`< 520ms`), dedicated `#ag-prism-pulse-bar` host isolation (auto-hidden on New Conversation home screens) with compact right-aligned context vial cards, and 1:1 faithful Claude / Gemini pixel-dot matrix, detent dots, and `High`-tier luminous border rendering on the effort slider.
- **冗余配置键与遗留文件清理**：清退 3 个零前端消费者的历史配置键（`ringMode`、`effortSliderStyle`、`effortAccent`），移除 `vendor/pulse-dashboard/compat/` 下 8 个无引用的遗留文件，并清理未引用的多语言死词条、冗余精灵表与废弃 CSS 样式。
  - *Legacy Key & Dead-File Cleanup*: Retires 3 unreferenced legacy config keys (`ringMode`, `effortSliderStyle`, `effortAccent`), removes 8 unused legacy files under `vendor/pulse-dashboard/compat/`, and prunes unused localization entries, sprite tables, and stale CSS rules.

### Security / 纵深安全加固

- **本地 HTML 预览单目录 HMAC 子令牌与沙盒隔离**：`/sandbox` 挂载采用 `HMAC-SHA256(secret, mountId)` 派生的单目录只读子令牌（严禁访问 `/meta`、`/stream`、`/viewer` 等其他路由，带滑动 TTL 淘汰），预览容器剥离 `allow-same-origin` 以不透明源（opaque origin）沙盒运行。
  - *Per-Directory HMAC Sub-Tokens & Opaque Sandbox Isolation*: Protects local HTML preview mounts with `HMAC-SHA256(secret, mountId)` read-only sub-tokens (isolated from `/meta`, `/stream`, and `/viewer` with sliding TTL eviction) inside opaque `sandbox` iframes without `allow-same-origin`.
- **CDP 特权绑定顶层主 Frame 上下文校验**：守护进程与跨平台 Watcher 追踪顶层 `mainFrameId` 与主世界执行上下文 ID，拒绝任何子 `<iframe>` 发起的 `__agPrism*` CDP Binding 越权调用。
  - *Top-Level Frame Verification on CDP Bindings*: Enforces top-level `mainFrameId` and main-world context validation across all `__agPrism*` CDP bindings, rejecting sub-`<iframe>` RPC calls.
- **敏感凭据文件双重拦截与远程 UNC 阻断**：本地流式网关在 `realpath` 解析前后双重拦截敏感凭据文件（`.env*`、`.ssh`、`.aws`、私钥证书、浏览器凭据库及本地翻译密钥配置等），并阻断远程 Windows UNC 网络路径（防范 NetNTLMv2 哈希泄露）与危险可执行快捷方式。
  - *Sensitive Credential & Remote UNC Blocking*: Applies pre- and post-`realpath` denylists for `.env*`, `.ssh`, `.aws`, private keys, browser credential stores, and local translator config files, while blocking remote Windows UNC paths (preventing NetNTLMv2 hash leakage) and executable shortcuts.
- **跨站请求防护、线性白名单 SVG 净化与 CodeQL 全链路硬化**：流式网关强制校验 `Host` 头与 `Sec-Fetch-Site`、显式钳制切片读取上界并下发严格 `CSP` 与 `Referrer-Policy: no-referrer`；检视台采用 `O(n)` 线性指针词法白名单与 `createElementNS` 构建干净 SVG 节点树（零 `innerHTML` / `DOMParser` Sink）；全量 CDP 动态回调载荷统一经 `serializeJsonForEval` 转义，路径分词采用互斥字符类消除 ReDoS 回溯；思考转译请求设置 `redirect: 'error'` 并拦截云元数据网段、`0.0.0.0` 及高危端口。
  - *Cross-Site Guards, Linear Allowlist SVG Builder & CodeQL Hardening*: Enforces `Host`, `Sec-Fetch-Site`, explicit slice allocation bounds, strict `CSP`, and `Referrer-Policy: no-referrer`; builds sanitized SVG DOM trees via an `O(n)` lexical allowlist scanner and `createElementNS` (zero `innerHTML` / `DOMParser` sinks); escapes all dynamic CDP callback payloads via `serializeJsonForEval`, eliminates ReDoS backtracking in path tokenizers, and blocks redirects/cloud-metadata IPs in translator requests.

### Fixed / 缺陷修复

- **修复快速连点设置回弹与脚本句柄泄漏**：引入会话级 `pendingAckEpoch` 与单飞合并广播队列，串行化启动脚本替换并过滤过期快照，确保 26 项设置连续快速切换零回弹、零句柄泄漏。
  - *Single-Flight Config Broadcast & `pendingAckEpoch` Guard*: Eliminates UI state rebound during rapid consecutive setting toggles and prevents startup script handle leaks via session-scoped `pendingAckEpoch` tracking and single-flight broadcast coalescing.
- **修复思考转译流式 `appendData` 零闪烁、V8 原生绑定断路与假降级徽章**：采用原生 `TextNode.appendData` 保持存活 `CSS.highlights` Range 零坍缩，配合流式行尾半成品 Markdown 缓冲与块级增量复用消除流式重绘闪烁；打通前端经 `window.__agPrismThoughtBridge.call` 调用后端缓存统计、清空磁盘缓存与队列取消的完整链路，并修复 AI 转译成功时误显「机翻降级」徽章。
  - *Thought Translator Zero-Flicker `appendData` Streaming, V8 Binding & Badge Fixes*: Preserves live `CSS.highlights` ranges via `TextNode.appendData` with incomplete-Markdown tail buffering and block-level DOM reuse for zero streaming flicker; connects cache stats, disk cache clearing, and queue cancellation through `window.__agPrismThoughtBridge.call`, and fixes false fallback badges on AI responses.
- **原生兼容 `Antigravity v2.33.0+` 双层端口自愈、双端免 Node 本地守护自举与开机 PID 复用保护**：针对 `Antigravity v2.33.0+` 按需开启调试桥接的机制，自动无损维护桌面/开始菜单/任务栏 `Antigravity.lnk` 启动参数 `--remote-debugging-port=0`（卸载时精准剥离还原），并在客户端 `quitAndInstall` 在线升级裸启后提供跨进程单次去重确认提示与单实例锁安全重开恢复；Windows `.exe` 与 macOS `.dmg/.app` 安装器无需系统 `node` 即可借力宿主自带 Electron 运行时（`ELECTRON_RUN_AS_NODE=1`）静默自举完整本地后台 `Daemon`，配齐 `NtQueryInformationProcess` / `ps` 100% 强制命令行核验、断电重启陈旧 `.daemon.pid` 自愈与 Swarm Full View（`Untitled Conversation`）防误拆护栏。
  - *`Antigravity v2.33.0+` Dual-Layer Port Self-Healing, Zero-Node Daemon Bootstrap & Stale-PID Guard*: Automatically maintains `--remote-debugging-port=0` on `Antigravity.lnk` shortcuts for `Antigravity v2.33.0+` (cleanly stripped on uninstall) and offers deduplicated single-prompt safe relaunch recovery after `quitAndInstall` auto-updates; bootstraps the full local background `Daemon` via bundled Electron (`ELECTRON_RUN_AS_NODE=1`) without system Node.js, enforces 100% command-line signature checks (`NtQueryInformationProcess` / `ps`) with stale `.daemon.pid` self-healing, and prevents false style teardown in Swarm Full View (`Untitled Conversation`).
- **修复 Windows 代码字体/连字回退、`mono` 纯银钛同步与浅色对比度**：补齐 Windows 平台 `SF Mono -> Consolas` 字体栈与编程连字回退；对齐水试管、配额条与推理滑块的 `mono` 纯银钛单色表现；校准底栏遥测弹出卡片与像素宠物舞台的堆叠上下文层级；修复 `mascot: "minis"` 持久化、WebGL 上下文丢失 2D 自动回退，并将浅色模式检视台对比度提升至 WCAG AA 标准（`>= 4.87:1`）。
  - *Font Fallbacks, Monochrome Token Sync & WCAG AA Contrast*: Adds Windows `Consolas` fallback for `SF Mono` and code ligatures; aligns the context vial, quota bars, and effort slider with `mono` silver-titanium tokens; calibrates stacking context layering between bottom telemetry popover cards and the pixel mascot stage; fixes `mascot: "minis"` persistence, `webglcontextlost` 2D fallback, and light-mode workbench contrast (`>= 4.87:1` WCAG AA).

## [1.0.0] - 2026-11-17

### Added / 初始正式版发布

- **四套深浅光学主题**：发布深空黑曜（`obsidian`）、暖炭玄岩（`warm`）、白昼冷晶（`crystal`）与暖白画册（`alabaster`）四套配色方案，支持跟随宿主亮暗模式自动切换与简/繁/粤/英/日 5 语种界面。
  - *Four Dark/Daylight Themes*: Initial release with `obsidian`, `warm`, `crystal`, and `alabaster` palettes, automatic host light/dark tracking, and 5 UI languages (`zh-CN`, `zh-TW`, `yue`, `en`, `ja`).
- **弹簧动画、WebGL2 背景与像素宠物**：内置 4 档二阶阻尼弹簧物理引擎、底部地平线着色器与字符波纹矩阵、读写分离编辑器光标跟随及可开关的输入框桌面像素宠物。
  - *Spring Motion, WebGL2 Shaders & Pixel Mascots*: Introduces 4-tier damped spring physics, WebGL2 horizon and glyph wavefields, read/write-separated smooth caret tracking, and optional composer pixel mascots.
- **智能共存遥测、推理滑块与双模思考转译**：集成 512K 浅水波上下文胶囊、模型菜单推理等级滑块（检测到独立外部插件时自动礼貌避让 Auto-Yield）及支持机器翻译/OpenAI 兼容接口的思考转译模块，提供 Windows `.exe` 与 macOS Universal `.dmg` 独立安装器及 `GPL-3.0-only` + `NOTICE` 开源合规体系。
  - *Smart-Coexisting Telemetry, Effort Slider & Dual-Mode Thought Translator*: Ships the 512K shallow-water context vial, model-menu effort slider with Auto-Yield coexistence, dual-mode thought translation, standalone Windows/macOS installers, and `GPL-3.0-only` + `NOTICE` compliance metadata.
