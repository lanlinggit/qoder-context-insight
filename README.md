# Qoder 上下文洞察（qoder-context-insight）

一个 Qoder 插件：在 Qoder 右侧面板展示本机 Qoder 会话的**上下文组成、上下文时间线、文件与命令活动、代理与任务调度视图，以及 Token 与积分消耗**。

参考了两个开源项目的数据口径与界面设计：

- [vibe-cafe/vibe-usage](https://github.com/vibe-cafe/vibe-usage)：Qoder IDE `local.db` 与 CLI/应用 JSONL 转录的解析约定（表结构、字段含义、去重与加密内容的处理边界）。
- [bowenliang123/dsh-context](https://github.com/bowenliang123/dsh-context)：上下文洞察的视图组织（总览 KPI、组成环图、时间线、事件、文件活动、命令执行、代理网络与任务）。

所有数据都来自本机文件的**只读**读取，不联网、不上传，也不读取加密的消息正文。

## 功能

### 总览

- KPI：会话数、积分消耗（CLI / 应用会话）、Token 消耗（精确或 `≈` 估算）、缓存命中率（精确 prompt 统计）、工具调用 / 命令执行数、活跃跨度。
- 每日用量柱形图（Token 与积分双轴，点击按日期筛选）、最近 8 周活跃度热力图。
- 当前上下文组成环图（各会话最新状态，来自 IDE 上下文报告或 CLI 转录估算）。
- 工具调用、命令执行、技能加载排行。
- 会话卡片：搜索、按项目筛选、排序（最近更新 / 积分 / Token / 上下文占用），点击进入会话详情。
- 过滤器：时间范围（今天 / 近 7 天 / 近 30 天 / 全部）、来源（应用 / CLI 与 IDE）、版本（Qoder CN / Qoder）。

### 会话

- 会话概览：轮次、步数、工具调用、命令执行、子代理、活跃跨度。
- 当前上下文：对上下文窗口的占用条与分类占比（IDE 报告 / CLI 估算 / 压缩记录推算窗口）。
- Token 统计：组成环图与图例、积分、缓存命中。
- 上下文时间线：按模型请求逐步堆叠（总览模式），标注上下文压缩点（`⇣`），点击柱形查看该步明细（模型、耗时、上下文、积分、输出、工具、分类）。
- 上下文事件：用户输入、注入上下文、技能注入、压缩、模型切换、任务、委派、询问。
- 文件活动：读取 / 写入 / 编辑 / 搜索筛选、搜索框、行数增减，展开查看每次操作。
- 命令执行：程序、命令、成功 / 失败状态、耗时，可搜索。
- 任务、子代理委派与子代理卡片。

### 调度

- 代理网络：主会话及其子代理卡片（积分、Token、步数、上下文占用、运行状态）。
- 任务看板：待处理 / 进行中 / 已完成 / 已取消，点击跳转到对应会话。
- 调度事件流：委派、任务、压缩、模型切换。
- 会话活动泳道：每行一个会话，圆点为模型步骤、方块为任务、三角为压缩、圆环为委派。

## 数据来源

| 来源 | 位置 | 提供内容 |
| --- | --- | --- |
| Qoder IDE 数据库 | `%APPDATA%\QoderCN\SharedClientCache\cache\db\local.db`（macOS `~/Library/Application Support/QoderCN/...`，Linux `~/.config/QoderCN/...`；国际版为 `Qoder`） | `chat_message.token_info`（真实 prompt / cached / completion tokens）、`model_info`、`chat_session`（标题、项目）、`chat_record.extra`（`contextUsageReport` 上下文分类、`ai-coding/turn-info` 耗时）、`chat_working_space_file`（文件改动行数） |
| CLI / 应用转录 | `~/.qoder-cn/projects/**/*.jsonl` 与 `~/.qoder/projects/**/*.jsonl`（含 `<session>/subagents/agent-*.jsonl`） | 每步 `usage`（`credits`、`context_usage_ratio`）、内容块（thinking / text / tool_use）、工具结果、`compact_boundary`（压缩前后 tokens）、`attachment`（注入内容）、`runtime-config`（模型与上下文窗口）、任务与委派工具调用 |

口径说明：

- **积分**来自 CLI / 应用转录的 `usage.credits` 与压缩调用 `compactUsage.credits`，是 Qoder 的实际计费单位；IDE 数据库不记录积分。
- **Token**：IDE 会话为精确值（`prompt_tokens` 含缓存，拆分为未缓存输入 + 缓存输入，加输出）；CLI / 应用会话为信用计费、token 字段为 0，按字符估算（CJK 字符约 1 token，其他字符约 4 字符 = 1 token，标记 `≈`）。上下文占用优先使用 `context_usage_ratio × 上下文窗口`（窗口来自 `runtime-config.contextWindow`，缺失时由压缩记录 `preTokens / context_usage_ratio` 推算）。
- **上下文分类**：IDE 使用 `chat_record.extra.contextUsageReport`（系统提示词 / 工具定义 / 技能 / 规则 / 消息）；CLI 按消息内容块估算分类，实际占用与文本估算的差额归入「系统提示词」。
- 环境变量 `QODER_CONFIG_DIR` / `QODERCN_CONFIG_DIR` / `QODER_HOME` / `QODER_CN_HOME` 会被尊重；Qoder CN 会同时设置 `QODER_CONFIG_DIR`，插件会自动避免把同一目录重复归属到两个版本。

## 安装与使用

### 通过 Qoder 导入本地插件 ZIP

将插件目录打包为 ZIP（根目录需直接包含 `.qoder-plugin/plugin.json` 与 `.mcp.json`），在 Qoder 的插件/扩展管理中导入本地插件 ZIP。仓库内已附带 `scripts/check.mjs` 校验。

### 使用

1. 打开任意会话，点击右侧会话应用菜单（`+`）中的「上下文洞察」，在 Qoder 右侧打开面板；或在左侧「更多」菜单打开「用量总览」。
2. 也可以直接在对话中让模型调用 `open_context_insight` 打开右侧面板，或调用 `context_insight_summary` 获取用量摘要。
3. 面板每 30 秒静默刷新当前视图；右侧顶部的「刷新」会忽略缓存重新读取本机数据。

## 隐私与边界

- 只读读取本机 Qoder 数据，不联网、不上传、不修改任何文件。
- 不读取加密的消息正文：IDE 数据库只选择 token、模型、时间与会话元数据列；CLI 转录只读取结构化的用量、工具调用与内容块估算。
- 只读打开 SQLite；遇到 WAL 无 `-wal` 或数据库被写锁占用时，使用临时副本查询，不触碰源数据库及其伴随文件。
- 估算值以 `≈` 标注；无法归类的差额与服务端未提供的数据不会编造。

## 架构

```text
.qoder-plugin/plugin.json     插件清单
.mcp.json                     MCP 服务声明（${QODER_NODE_RUNTIME} + ${QODER_PLUGIN_ROOT}/server/index.mjs）
server/
  index.mjs                   stdio MCP 服务：initialize / tools / resources
  roots.mjs                   Qoder CN / Qoder 数据目录解析
  sqlite.mjs                  node:sqlite 只读访问与快照回退
  ide.mjs                     IDE local.db 读取与归一化
  transcripts.mjs             CLI / 应用 JSONL 转录解析（含子代理）
  session.mjs, estimate.mjs   统一会话模型、Token 估算与分类
  queries.mjs                 overview / session / fleet / summary 聚合与缓存
  format.mjs                  服务端文本格式化
app/
  index.html, app.css         页面骨架与主题（明 / 暗）
  charts.js                   自绘 SVG 图表（环图、柱形图、热力图、堆叠时间线、泳道）
  i18n.js                     中 / 英文案
  app.js                      主机协议握手与三个视图的渲染、筛选与交互
assets/                       light / dark 入口图标
skills/qoder-context-insight/SKILL.md  模型使用说明
scripts/                      check.mjs（静态 + 协议 + 数据校验）、gen-icon.mjs、preview.mjs（本地预览宿主）
```

MCP 工具：

| 工具 | 用途 |
| --- | --- |
| `open_context_insight` | 模型可调用：打开右侧面板并返回用量摘要 |
| `open_context_insight_thread` | 右侧会话应用菜单入口（thread，app 可见） |
| `open_context_insight_global` | 左侧「更多」菜单入口（global，app 可见） |
| `context_insight_query` | 面板数据查询（overview / session / fleet） |
| `context_insight_summary` | 模型可调用的用量与上下文文本摘要 |

## 开发与校验

```bash
node scripts/check.mjs           # 静态清单 + MCP 协议 + 本机真实数据校验
node scripts/test-fixtures.mjs   # 合成转录夹具：子代理、委派、任务、压缩、文件/命令活动与空数据
node scripts/preview.mjs         # 本地预览宿主（模拟 Qoder MCP Apps 协议），默认 http://127.0.0.1:4319
```

需要 Node.js 22.5+（`node:sqlite`）。Qoder 0.6.12 内置运行时为 Node 24.22，已实测可用。

## License

MIT
