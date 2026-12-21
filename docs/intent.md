# 入向意图编排（Intent Orchestration）

> 状态：2026-12-17 从 `lib/controller/relay.js` 的 `proceedInbound` 抽出为独立模块，**行为不变**。
> 纯判定在 `lib/model/intent.js`，编排器在 `lib/controller/intent.js`，单测 `test/intent.test.js`。
> 本文是该层的契约与边界；各关卡的业务由来见 [conversation.md](./conversation.md) /
> [commands.md](./commands.md) / [puff-policy.md](./puff-policy.md) / [changelog.md](./changelog.md)。

## 1. 要解决的问题

一条 QQ 群消息在进 DSH 会话（或闸门）之前，要按**固定优先级**过一串「意图关卡」：
静音指令、入向拦截器、拉黑、别的 bot 对话冷却、命令层、称呼判定、代答、
十来种宿主直答（花费 / 记忆 / 我是谁 / 人设 / 亲属 / 查人 …），最后才是直通或静默。

以前这套顺序写在 `relay.js` 的 `proceedInbound` 里（近 300 行），和发送、定时器、
共享 Map 搅在一起，只能靠整份 relay 集成测试验证。抽出来后：

- **顺序与路由**收进 `controller/intent.js`，一眼看清「先判什么、后判什么、被哪关拦下」；
- **不依赖状态的纯判定**收进 `model/intent.js`（称呼 / 跟别的 bot 说话 / 直通原因合并）；
- **副作用**（发消息、写记录、派发会话、闸门调度、定时器）仍留在 relay，通过 `deps` 注入。

分层纪律同全项目：`lib/controller/` 只依赖 `lib/model/`；`model/intent.js` 永不抛异常、
不碰定时器 / 消息 / 文件 / OneBot。

## 2. 路由结果

`createIntentOrchestrator(deps).proceed(event)` 异步返回四种结果之一：

| route | 含义 | 附带字段 | 谁来干活 |
|---|---|---|---|
| `ignored` | 不接这条消息（只落聊天日志） | `reason`：被哪一关拦下 | 无 |
| `handled` | 某个确定性意图已处理，不进模型 | `intent`：哪一种 | 对应 deps 回调已经执行完发送 / 写盘 |
| `bypass` | 交给直通缓冲，稍后进 DSH | `reason`：mention / reply / command / followup 等 | `deps.scheduleBypass(event, reason)` 已排期 |
| `proxy` | 交给「代答」直通 | — | `deps.scheduleProxyReply(event)` 已排期 |

`ignored.reason` 一览：`peak-hour`、`speech-control-not-owner`、`speech-control-not-mentioned`、
`speech-control-refused`、`muted`、`stopped`、`blocked`、`bot-directed`、`bot-cooldown`、
`command-role`、`digest-denied`、`not-addressed`、`kin-question`、`kin-who-warned`、
`quote-loop`、`mentions-others`、`no-route`。

`handled.intent` 一览：`speech-mute`、`speech-unmute`、`interceptor`、`command`、`owner-cost`、
`owner-memory`、`self-who`、`self-game-id`、`age`、`persona`、`bot-who`、`who-best`、`mother`、
`mentioned-who`、`known-who`、`kin-who-warn`。

relay 侧 `proceedInbound` 只是一行委托（`return intentOrchestrator.proceed(event)`），
`queueInbound` 的调用形状不变；返回值目前只供观察与单测，relay 不依赖它做分支。

## 3. 注入的依赖（deps）

`createIntentOrchestrator(deps)` 的键名即职责：

| 分组 | deps | 说明 |
|---|---|---|
| 基础 | `log` / `now` / `config` | 日志、时钟（高峰期 / 冷却用）、配置（`ownerQq` / `commandPrefixes` / `commands` / `gate.mentionBypass`） |
| 运行状态 | `isStopped` | relay 是否已停止（异步补全 `resolveQuoted` / `resolveForward` 后复查） |
| 数据源 | `memberDirectory` / `groupMemory` / `owKnowledge` / `interceptors` | 成员记忆写入、群记忆（bot 名单）、OW 百科判定、审批桥等入向拦截器 |
| 共享 Map | `botReplyAt` / `kinWarnedAt` / `bypassBuffers` | 别的 bot 冷却（每群 10 分钟）、亲属问句警告（24 小时）、直通缓冲（判断同一人是否已在缓冲里） |
| 静音 | `isSpeechMuted` / `setSpeechMuted` / `clearGroupSpeech` | 闭嘴状态读取、写入（返回 bool 是否成功）、清空本群待发发言 |
| 引用 / 转发 | `resolveQuoted` / `quotedImageRecords` / `resolveForward` | 反查被引用消息、从引用里取图片记录、拉转发内容 |
| 判定辅助 | `isBlockedUser` / `isBotMessage` / `isPuffFollowUp` | 拉黑期、消息是否 bot 发出（引用她 / 是 bot 引用）、40 秒追问窗口 |
| 路由能力 | `handleCommand` / `scheduleBypass` / `scheduleProxyReply` / `digestDenied` / `lotteryNoteFor` / `isQuoteLoop` | 命令分发、直通排期、代答排期、总结权限、抽签提示、同一人反复引用检测 |
| 固定问答 | `answerOwnerCostQuestion` / `handleOwnerMemoryCommand` / `answerSelfWhoQuestion` / `answerSelfGameIdQuestion` / `answerAgeQuestion` / `answerPersonaQuestion` / `answerBotWhoQuestion` / `answerWhoBestQuestion` / `answerMotherQuestion` / `answerMentionedWho` / `answerKnownWhoQuestion` | 各自返回 `Promise<boolean>`：`true` = 已认领并处理完 |
| 问句兜底 | `isGenericWhoQuestion` / `unknownWhoNote` | 泛泛的「这是谁」挂 `event.lookupNote` 后继续走直通 |
| 发送 | `sendChunk` / `enqueueSend` / `markSpoken` / `sendSystemReply` | 亲属问句回「这么说不礼貌吧」失败入队、记账；系统回复（张嘴 / 总结权限提示） |

新增关卡：能脱状态的判定放 `model/intent.js`（纯函数），副作用走新 deps 键并在 `relay.js`
注入，同时更新本文与 `test/intent.test.js`。

## 4. 关卡顺序

`proceed(event)` 严格按下列顺序判定，先命中先返回（迁移自 relay `proceedInbound`，顺序与日志文案不变）：

| # | 关卡 | 命中后 |
|---|---|---|
| 1 | **高峰时段过滤**：DeepSeek 高峰且没 @ 她、正文也没有「芋圆」 | `ignored('peak-hour')` |
| 2 | 成员记忆更新（写 `memberDirectory`，异常只记 warn 不拦） | 继续 |
| 3 | **口头静音指令**（仅群消息）：`parseSpeechControl` 认「闭嘴 / 张嘴」；非主人 / 没 @ 她 / 写盘失败各自拦下；闭嘴清空待发、张嘴回一条系统提示 | `ignored('speech-control-*')` 或 `handled('speech-mute' / 'speech-unmute')` |
| 4 | **闭嘴群**：群消息一律忽略 | `ignored('muted')` |
| 5 | **引用补全**：`resolveQuoted` 反查原消息，写回 `event.quoted` / `event.media`；停止则退出 | `ignored('stopped')` 或继续 |
| 6 | **转发补全**：@ 她或叫法命中且带转发 → `resolveForward` 写回 `event.forward`；停止则退出 | `ignored('stopped')` 或继续 |
| 7 | **入向拦截器**：依次调用，返回 `true` 即被消费（如审批桥）；异常只记 warn | `handled('interceptor')` |
| 8 | **冒犯拉黑**：`isBlockedUser` | `ignored('blocked')` |
| 9 | **跟别的 bot 说话**：发送者 / 被 @ 的是登记 bot，或正文含 bot 名字（正文有「芋圆」除外）。没喊她 → 不接；喊了但 10 分钟内已理过 → 冷却，否则记一次时间 | `ignored('bot-directed' / 'bot-cooldown')` 或继续 |
| 10 | **命令层**：`parseCommand` 认出 `/new /stop /status /help` 等；角色不足（`canRunCommand`）拦下，否则 `handleCommand` 异步执行 | `ignored('command-role')` 或 `handled('command')` |
| 11 | **称呼判定**：`classifyAddressing`（@她 / 正文喊她 / 引用她的消息 / 追问 / `/dsh` 前缀） | 算出 `addressing` |
| 12 | **总结权限**：`digestDenied`（被点名时回「这个只有妈咪能总结」） | `ignored('digest-denied')` |
| 13 | **没喊她**：先给代答机会（显式开启且命中 @名单里的人）；空闲时段再按 `shouldOffpeakJoin` 限频主动接话；否则静默 | `{ route: 'proxy' }`、`bypass('join')` 或 `ignored('not-addressed')` |
| 14 | **固定问答**（按序认领，返回 `true` 即止）：主人花费 → 主人「记住…」→ 我是谁 → 我的游戏ID → 人设 / 年龄 → 你是谁 → 谁玩 X 最厉害 → 问妈妈 → 亲属关系问句（`ignored('kin-question')`）→ @某人他是谁 → XX 是谁 | `handled(...)`（各自 intent 见 §2） |
| 15 | **泛问「这是谁」**：挂 `event.lookupNote` 后继续往下 | 继续 |
| 16 | **OW 百科问句**：没 @ 别人、是「是谁」类且 `owKnowledge.isQuery` 命中 | `scheduleBypass(event, 'mention')` → `bypass('mention')` |
| 17 | **亲属「是谁」**：24 小时内已警告过 → 不理；首次回「这么说不礼貌吧」（发送失败入队） | `ignored('kin-who-warned')` 或 `handled('kin-who-warn')` |
| 18 | **抽签提示**：`lotteryNoteFor` 非空写入 `event.lotteryNote` | 继续 |
| 19 | **直通**：`bypassReason`（@ / 引用她 / 命令前缀…）且 `gate.mentionBypass !== false`；正文没「芋圆」且原因 `reply` 但同一人反复引用（`isQuoteLoop`）→ 按循环不接；否则排期直通 | `ignored('quote-loop')` 或 `bypass(reason)` |
| 20 | **@ 了别人**：没 @ 她、@ 了别人且正文也没点名她 | `ignored('mentions-others')` |
| 21 | **已在直通缓冲**：同一人本批已在 `bypassBuffers` 里，按 `mention` 追加 | `bypass('mention')` |
| 22 | **点名她**：`addressing.addressedByName` 或 `isPuffCall` | `bypass('mention')` |
| 23 | **追问**：40 秒窗口内的 `followUp` | `bypass('followup')` |
| 24 | **兜底**：喊了她但没有可直通的内容 | `ignored('no-route')` |

事件写回字段：`event.quoted`（引用原消息）、`event.media`（原媒体 + 引用图片）、
`event.forward`（转发内容）、`event.lotteryNote`（抽签提示）、`event.lookupNote`（泛问查人提示）。

## 5. 纯判定 `lib/model/intent.js`

| 函数 | 作用 |
|---|---|
| `BYPASS_REASON_PRIORITY` | 直通原因合并优先级（高 → 低）：`mention` › `reply` › `command` › `proxy` › `poke` › `about` › `followup` › `join` |
| `pickBypassReason(reasons)` | 同一批直通消息的多个原因取优先级最高的当主原因；都不命中（或空 / 非数组）落到 `file`。relay 的 `flushBypassBuffer` 用它 |
| `classifyAddressing(event, { replyToSelf, followUp, commandPrefixed })` | 返回值 `{ literalName, addressedByName, replyToSelf, followUp, commandPrefixed, addressed }`。`literalName` = 正文含「芋圆」；`addressedByName` = 含「芋圆」或 `isPuffCall` 命中；`addressed` = `mentionsSelf` 或 `addressedByName / replyToSelf / commandPrefixed / followUp` 任一为真 |
| `isBotDirected(event, { botIds, botNames })` | 发送者 / 被 @ 的人在登记的 bot QQ 名单里，或正文包含登记的 bot 名字 |

## 6. 与周边层的关系

- **命令层**（[commands.md](./commands.md)）：关卡 10 只做解析 + 角色校验 + 调用 `handleCommand`；
  命令执行本身（建会话、发系统回复）仍在 relay。
- **闸门**（[gate.md](./gate.md)）：编排器只决定「直通（`scheduleBypass`）还是静默」，
  排期之后由 `controller/gate.js` 的快路 / 慢路处理；`scheduleBypass` 负责把消息放进
  `bypassBuffers[群:人]`，缓冲冲刷时用 `pickBypassReason` 合并主原因。
- **jev 分类器**：编排器不直接碰它；没被任何关卡拦下的普通消息本来就在关卡 13 之前被
  「没喊她」挡掉了（v0.34.4 起）。
- **固定问答**：`answer*` 系列实现仍在 `relay.js`（用到成员表、账本、会话等闭包），
  编排器只关心「按什么顺序问、谁认领了」。

## 7. 测试

`test/intent.test.js`（13 条，`pnpm test` 一并跑）：deps 全用假实现，不发消息、不落盘。

- `model/intent`：`pickBypassReason` 优先级合并与兜底；`classifyAddressing` 点名字 / 叫法 /
  @ / 引用 / 追问 / 命令前缀 / @别人+点名；`isBotDirected` 发言人是 bot / @ bot / 文本含 bot 名 / 叫芋圆不算。
- `controller/intent`：高峰时段、静音指令（主人 / 非主人 / 没 @ / 已闭嘴）、命令层与角色不足、
  没喊她与代答例外、拦截器 / 拉黑 / 跟别的 bot 说话 / bot 冷却、固定问答认领顺序、
  直通 mention / followup / 缓冲追加、引用她的消息与循环检测、引用补全写回事件与停止、
  泛问挂 `lookupNote`。
