# DSH → QQ 工具：`qq_send` 主动推送 / `qq_poke` 戳一戳

> 状态：**`qq_send` 已实现（2026-10-19，P3；v0.12.0 起支持出向图片 / 文件，
> v0.22.0 起支持出向视频）；`qq_poke` v0.15.0 已实现**。host 半身注册，
> 属于 profile 装配面——装上后需重启该 profile 的 GUI 才生效。
> 设计取舍见 [architecture.md](./architecture.md)，媒体细节见 [media.md](./media.md)，
> 戳一戳行为见 [poke.md](./poke.md)，协议端事实见 [onebot-channel.md](./onebot-channel.md)。

## 1. 用途与边界

- 让**任意 DSH 会话**（不只 QQ 触发的会话）把文本、图片、视频、文件主动推到白名单 QQ 群：
  任务完成通知、定时提醒、跨会话转告、把生成的图表 / 文档 / 视频发回群里等。
- 与 relay 共用同一条 OneBot WS 连接和出向发送队列——不额外建连、不重复登录。
- v0.34.50 起另有**只读**的 `qq_group_chat`：QQ 群会话在 `crossGroupRead` 授权范围内读另一个群的聊天记录，
  默认关闭、单向、不写日志；详见 §3.1 与 [chat-context.md](./chat-context.md) §13。
- 不做：私聊、@ 指定成员、Markdown 渲染（QQ 不渲染）、语音发送；
  `qq_poke` 只戳白名单群成员，不自动回戳。

## 2. 工具契约

| 字段 | 内容 |
|---|---|
| `name` | `qq_send` |
| `parameters` | `text`（string，可选）、`images`（string[]，可选：本地绝对路径或 http(s) URL，最多 4 张）、`videos`（string[]，可选：本地绝对路径或 http(s) URL，最多 1 个）、`file`（string，可选：本地绝对路径）、`fileName`（string，可选：文件显示名）、`groupId`（integer，可选：唯一白名单群时可省略）。`text / images / videos / file` 至少给一个 |
| `output.schema` | `{ groupId, chunks, queued, messageIds }`（必填）+ `duplicate?: boolean`（同段文本刚发过、本次跳过）+ `media?: { images: number, videos: number, file: string }`（发了图片 / 视频 / 文件时才有） |
| 调用方式 | PTC mode 下在 `run_code` 程序里 `await tools.qq_send({ ... })` |

execute 语义：

1. 校验内容：`text / images / videos / file` 至少要有一个；文本 ≤ 20000 字符、图片 ≤ 4 张、
   视频 ≤ 1 个；`exec.signal` 已中止则直接失败；
2. 解析群号：显式 `groupId` → 校验白名单；省略 → 唯一白名单群；多群 / 无群 → 报错；
3. 发送顺序：文本 → 图片 → 视频 → 文件；文本交给 relay 切分（`replyChunkSize`）并发送，
   连接不可用时整段进入发送队列，返回 `queued: true`（队列上限 50 条 / 保留 30 分钟）；
4. 图片 / 视频 / 文件由 relay 校验本地路径、大小与格式后转 base64 发送：
   图片 ≤ 10 MiB、视频 ≤ 30 MiB（MP4 / MOV / WEBM / FLV / AVI / MKV，走 NapCat 的 video 段内联播放）、
   文件 ≤ 30 MiB；**离线时直接报错不排队**；
5. 发送成功与 relay 回复一样刷新 `lastBotSpeakAt`、清空闸门 pending
   （图片 / 视频算发言，文件上传不算发言）。

错误语义（模型可见）：内容为空 / 文本过长 / 图片过多 / 视频过多、群不在白名单、多群未指定、relay 未启动、
本地文件不存在 / 不是绝对路径 / 超限 / 不是支持的图片或视频格式、NapCat 明确失败（retcode）。

## 3. `qq_poke` 工具（v0.15.0）

| 字段 | 内容 |
|---|---|
| `name` | `qq_poke` |
| `parameters` | `userId`（integer，必填：被戳者 QQ 号）、`groupId`（integer，可选：唯一白名单群时可省略） |
| `output.schema` | `{ groupId, userId }` |
| 调用方式 | PTC mode 下在 `run_code` 程序里 `await tools.qq_poke({ userId: 10003 })` |

execute 语义：

1. 校验 `userId` 为正整数；`exec.signal` 已中止则直接失败；
2. 解析群号：显式 `groupId` → 校验白名单；省略 → 唯一白名单群；多群 / 无群 → 报错（与 `qq_send` 一致）；
3. 调 relay 的 `poke(groupId, userId)` → OneBot `group_poke`（NapCat 扩展 action）；
4. **离线直接报错**（不排队）；NapCat 明确失败（retcode / message）原样带回给模型；
5. 戳不算「发言」：不刷新 `lastBotSpeakAt`、不清闸门 pending、不写聊天记录。

错误语义（模型可见）：`userId` 非法、群不在白名单、多群未指定、relay 未启动、relay 离线、
协议端不支持 `group_poke`、NapCat 明确失败。

## 3.1 `qq_group_chat` 工具（v0.34.50，只读）

| 字段 | 内容 |
|---|---|
| `name` | `qq_group_chat` |
| `parameters` | `groupId`（integer，必填：可读群号）、`query`（string，可选：人名 / 关键词 / 「人名 主题词」）、`days`（integer，1..7，默认 3）、`limit`（integer，1..240，默认 160）、`offset`（integer，0..5000，默认 0） |
| `output.schema` | `{ groupId, days, offset, matched, shown, truncated, hasMore, nextOffset, text }` |
| 调用方式 | 仅由 QQ 群会话按 prompt 里的授权提示调用；GUI / 子代理会话没有群映射，会被拒绝 |

execute 语义：

1. 校验参数范围（群号 / 关键词长度 / days / limit / offset）；
2. 用 `exec.agent.session.id` → `mapping.sessionId` 反查**读者群**；
3. 读者群必须在 `config.crossGroupRead` 里显式包含目标群，否则报错并列出可读群；
4. 用 `chatLog.readRecent()` 取目标群最近 `days` 天的记录，按关键词 / 成员名册筛选
   （人名 → 本人发言；人名 + 主题词 → 按主题词搜），带上下文、截断、渲染成
   `[MM-DD HH:mm] [名字] 正文`；单次输出 ≤ 7600 字（低于宿主 `tool-result-pruner` 的 8192
   阈值，避免中间被省略），更早的记录用 `offset = nextOffset` 翻页；
5. **只读**：不写聊天日志、不发消息、不改状态；戳一戳 / 群文件记录不进转录。

错误语义（模型可见）：参数非法、relay 未启动、非 QQ 群会话、本群未授权该群、读文件失败。

## 4. 安全与限流

- **群白名单**：工具层先挡一次（错误信息可读），relay 侧再挡一次（最终防线）。
- 单次文本上限 20000 字符；超长自动切分为多条（顺序保留）。
- 出向图片 ≤ 10 MiB / 视频 ≤ 30 MiB / 文件 ≤ 30 MiB；本地文件先读成 base64（NapCat 在 Docker 里看不到宿主路径）。
- 与自动回复共享发送队列与风控退避，不会绕过频率限制。
- 工具只做「发消息 / 图片 / 视频 / 文件 / 戳一戳」，以及 v0.34.50 的**只读** `qq_group_chat`
  （默认关闭、按 `crossGroupRead` 单向授权），不提供成员管理 / 写操作。

## 4.1 重复发送去重（v0.34.56）

`qq_send` 与自动回发共用一张出向文本表（`lib/controller/relay.js` 的 `recentOutbound`，
每群最近 20 条 / 10 分钟），用来替代 v0.19.0 起写在 prompt 里的「不要用 `qq_send` 往本群发」：

- 比对键：NFKC + 去空白；**完全一致**或**一段是另一段的前缀**都算重复——后者盖住
  「工具发了正文、自动回发又给正文补了 emoji / 颜文字」这种半重复；
- 不足 8 个字的短句不参与去重，免得把「在呀」「好」这类正常重复吞掉；
- `qq_send` 撞上重复 → 不发送，返回 `duplicate: true`（render 显示「刚才已经发过同样内容，本次跳过」）；
- 自动回发撞上重复 → 整条跳过（引用、表情包也一并跳过），只记一条 info 日志；
- 已知取舍：8 字以上的同一段文本 10 分钟内只发一次；主动重发同一段通知要改字或等窗口过期。

## 5. 注册与生命周期

- 组合根在 `ctx.inject(['tools'])` 子 fiber 里注册（`lib/index.js` ③）；宿主没有 tools 服务时
  **静默跳过**，relay 与配置页照常工作。
- 工具定义手写为普通 `ToolDefinition` 形状对象（`lib/controller/tools.js`），**不 import
  `@deepseek-ai/dsh-tools`**——保持本插件运行时零外部依赖；参数校验由本模块自己负责。
- 工具在 profile 的**所有会话**可见；改 host 半身后需重启该 profile 的 GUI。

## 6. 验证

- 单测：`test/tools.test.js`（`qq_send` / `qq_poke` 的参数 / 群解析 / 输出 / render，含 v0.22.0 的
  `videos` 用例）、`test/cross-group.test.js`（v0.34.50：`qq_group_chat` 参数 / 权限链 / 检索与渲染）、
  `test/relay.test.js`（切分发送、白名单、离线队列补发、戳一戳与视频出向）、
  `test/apply.test.js`（注册四个工具 + 离线行为）。
- 真机：重启 dwdev 后，在任意会话里让 agent 调 `qq_send`（或在 `run_code` 里直接
  `await tools.qq_send({ text: '测试推送' })`），到群里确认收到；离线时返回值应为
  `queued: true`，重连后自动补发。
- 出向媒体真机：工作区里放一张图片，`await tools.qq_send({ images: ['/abs/path/a.png'] })`
  （v0.21.1 起 `runtime.js` 的包装已转发 `sendImage` / `sendFile`；更早版本会报 `sendImage is not a function`）
  确认群里收到图片；再放一个 pdf，`await tools.qq_send({ file: '/abs/path/a.pdf', fileName: '报告.pdf' })`
  确认群文件里出现该文件；放一个 mp4，`await tools.qq_send({ videos: ['/abs/path/a.mp4'] })`
  （v0.22.0 起 `sendVideo` / `api.sendGroupVideo` 已接）确认群里收到内联视频消息。
- 回戳真机：`await tools.qq_poke({ userId: <群友 QQ 号> })`，确认对方收到戳一戳；
  NapCat 离线时应报「当前离线」；非法 userId / 非白名单群应由工具层直接拒绝。

## 7. 未决

- 敏感推送是否要接审批（与 P3 的 QQ 侧审批方案一起定）。
- 是否支持 @ 指定成员（媒体已在 v0.12.0 支持）。
- 出向媒体是否也走发送队列（当前离线直接报错）。
- 是否限制某些会话可用该工具（按 agent scope 限制，`ctx.tools.restrict`）。
- `qq_poke` 是否要支持私聊戳（等私聊会话映射定案）、是否要有主动回戳策略。

## 2026-11-03：发送实现收拢

`qq_send` 的 `sendText` 与自动回复的 `sendReply` 统一调用 `deliverText`，共用去重、首片引用、分片发送、失败入队和发言记录。自动回复在调用前处理内容与装饰，重复或入队后直接返回，不再追加表情包。入队也登记去重，避免离线期间重复排队；媒体工具契约不变。
