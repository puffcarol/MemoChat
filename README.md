# MemoChat

面向多人群聊场景的对话与记忆管理 Agent，基于 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai) 与 [dsh-qq-relay](https://github.com/FablerTan/dsh-qq-relay)（MIT）二次开发，通过 OneBot 11 / WebSocket 接入 QQ 群聊，支持分层接话决策、多用户上下文防串话、三级记忆与会话轮换交接、以及受限工具调用与权限治理。

## 核心架构

```mermaid
flowchart TD
    OB[OneBot 11 / WebSocket] --> Buf[按群与发送者聚合 · Debounce]
    Buf --> Gate{分层接话决策}
    Gate -->|显式指令 / @ / 点名 / 引用| Fast[快速路径]
    Gate -->|群聊互动游戏状态机| Game[按群隔离状态机]
    Gate -->|空闲时段普通消息| Join[频控与语义接话判断]
    Fast --> Ctx[多用户上下文选择器]
    Join --> Ctx
    Ctx --> Mem[三级记忆注入 · 短期窗口 / 交接摘要 / 群档案]
    Mem --> DSH[DeepSeek Harness 会话]
    DSH <--> Guard[Tool Restriction + 执行前 Guard]
    Guard --> Tools[联网检索 / 识图 / 群记录只读 / 表情发送]
    DSH --> Out[出向净化与分片发送]
    DSH -.定时安静轮换.-> Handoff[跨会话交接摘要 + 日报 / 周报归档]
```

## 主要特性

| 模块 | 核心设计 | 关键代码 |
|---|---|---|
| **分层接话决策与防误插话** | 区分显式指令、直接提及/引用、追问窗口与空闲时段自主接话；按发送者合并连发（Debounce），并结合每群冷却与频控减少无效 LLM 调用。 | [lib/controller/relay.js](lib/controller/relay.js), [lib/controller/intent.js](lib/controller/intent.js), [lib/model/puff-policy.js](lib/model/puff-policy.js) |
| **多用户上下文工程** | 面向多人并发对话的上下文污染问题，按群与发送者隔离消息缓冲区，结合 5 分钟滑动窗口、发送者关联与显式引用链（向上追溯）动态筛选历史消息并注入引用原文。 | [lib/model/conversation.js](lib/model/conversation.js), [lib/model/prompt.js](lib/model/prompt.js) |
| **三级记忆与会话轮换** | 构建「短期会话窗口 → 跨会话交接摘要 → 长期群聊档案（日报/周报 + 原始 JSONL 回查）」三级记忆体系；支持按群独立配置定时安静轮换，并在轮换期间禁止工具调用，防止上下文无限膨胀。 | [lib/model/session-rotate.js](lib/model/session-rotate.js), [lib/controller/chat-summaries.js](lib/controller/chat-summaries.js), [lib/model/member-directory.js](lib/model/member-directory.js) |
| **工具调用与权限治理** | 接入联网检索、视觉理解、记忆写入、只读跨群检索等工具；通过 `tools.restrict` 与执行前 Guard 实施会话级白名单，强制校验调用者身份、媒体文件目录边界、目标群号隔离与分群独立限流。 | [lib/controller/tools.js](lib/controller/tools.js), [lib/model/puff-policy.js](lib/model/puff-policy.js), [lib/model/cross-group.js](lib/model/cross-group.js) |
| **确定性多轮任务状态机** | 群聊互动小游戏（如击鼓传花）采用按群隔离的确定性状态机处理开局、计数、查进度与单次结算，避免模型计数漂移或重复结算。 | [lib/model/drum-game.js](lib/model/drum-game.js) |
| **入向中和与出向净化** | 入向对伪造的系统标记（如 `[im_start]`、`<<SYS>>`、伪造宿主行）做全角中和；出向剥离模型草稿/思考片段、敏感凭据与元信息泄漏。 | [lib/model/prompt.js](lib/model/prompt.js), [lib/model/puff-policy.js](lib/model/puff-policy.js) |

## 上下文窗口离线回放评测

在 2,511 条包含显式引用的真实群聊历史消息上离线回放 `selectConversationContext`，对比不同历史条数上限 `max` 对引用原文保留率与历史正文 Token（`o200k_base` 估算）的影响：

| 上限 `max` | 命中被引用原文 | 保留率 | 平均选中条数 | 平均历史正文 Token |
|---:|---:|---:|---:|---:|
| 4 | 1,736 | 69.14% | 2.47 | 23.81 |
| **8（默认）** | **1,767** | **70.37%** | **3.84** | **35.35** |
| 12 | 1,771 | 70.53% | 4.59 | 41.35 |
| 20 | 1,772 | 70.57% | 5.13 | 45.66 |

相比 20 条上限，默认 8 条上限在平均历史正文 Token 开销降低 **22.6%** 的同时，引用原文保留率仅下降 **0.2 个百分点**（仅少命中 5 条）。

## 快速开始

### 环境要求

- Node.js >= 22
- pnpm（可选，仅前端配置面板构建时需要）
- DeepSeek Harness (DSH) 与 OneBot 11 协议端（如 NapCat）

### 运行测试与语法检查

本仓库核心模型与控制器测试完全基于 Node.js 内置测试运行器，无需外部服务即可本地运行：

```bash
# 语法、元数据与架构/安全/工作流契约不变量自检
node scripts/check-syntax.mjs
node scripts/check-invariants.mjs

# 文档链接与 skill 引用完整性
node scripts/check-docs.mjs

# 运行全部单元测试（含行为不变量与变异测试）
node --test test/*.test.js
```

### 可选环境变量配置

所有与特定群聊或本地路径相关的策略均已解耦为配置项 / 环境变量，仓库内不含任何硬编码群号、QQ 号或本机路径：

| 环境变量 | 说明 | 默认值 |
|---|---|---|
| `DSH_QQ_STICKER_DIR` | 预选表情包目录路径（包含 `index.json`） | `./stickers/` |
| `DSH_QQ_UNLIMITED_GROUPS` | 豁免联网/识图频控的测试群号（逗号分隔） | 空 |
| `DSH_QQ_DECORATION_GROUPS` | 启用 emoji / 颜文字 / 表情包轮换策略的群号（逗号分隔） | 空 |
| `DSH_QQ_FAST_STICKER_GROUPS` | 缩短表情冷却至 6 分钟的群号（逗号分隔） | 空 |

设计约束（仅保留代码中无法推断的运维边界与实测取舍）请参见 [DESIGN.md](docs/DESIGN.md)。

## 致谢与协议

本项目基于 [FablerTan/dsh-qq-relay](https://github.com/FablerTan/dsh-qq-relay) 进行二次开发与功能扩展，遵循 **MIT License**，详见 [LICENSE](LICENSE)。
