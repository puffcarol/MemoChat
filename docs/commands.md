# QQ 侧命令层（v0.11.0）

> 状态：v0.11.0 已实现（2026-10-19），待真机验收。实现在 `lib/model/commands.js`（纯逻辑）
> 与 `lib/controller/relay.js`（执行 + 发送）；本文是该层的契约与边界。
> v0.34.0 追加「闭嘴 / 张嘴」口头静音指令（§4.1）；v0.34.45 追加「记住 …」群友资料记忆（§4.3）；
> v0.34.46 追加「我是谁」最多说 2 条的回答规则（§4.4）。

## 1. 要解决的问题

群里能 @ 机器人、能看到它接话，但**没法从 QQ 侧控制会话本身**：长任务跑飞了只能等，
上下文太长了没法开新会话，想知道闸门现在什么状态得回 GUI。v0.11.0 加一层命令，让群主 /
管理员直接在群里操作。

触发场景（2026-10-19 真机）：在群里发 `/new`，被当成普通消息转给了 agent，agent 回
「我这里没有新建会话的能力」——命令在 relay 层就该被截住。

## 2. 命令清单

| 命令 | 别名 | 作用 | 说明 |
|---|---|---|---|
| `/new [标题]` | `/newchat`、`/reset` | 新建 DSH 会话并重绑本群 | 旧会话留在 GUI，不删除；给了「标题」就用它（≤60 字），否则用 `sessionTitle` 模板 + 本地时间后缀（如 `QQ群：示例群（14:25）`） |
| `/stop` | `/cancel` | 中断当前正在跑的轮次 | 没有进行中的轮次时只回一句提示；中断由 `sessionController.cancel({ sessionId })` 完成，已产生的部分文本仍按原逻辑回发 |
| `/status` | `/info` | 查看会话 / 闸门 / 队列状态 | 只读，不改变任何状态 |
| `/help` | `/?`、`/菜单` | 显示帮助 | 文案见 `formatCommandHelp()` |

## 3. 解析规则

支持两种写法，都按「首个 token」识别，大小写不敏感：

1. **前缀式**：`<命令前缀> <命令>`，前缀取 `commandPrefixes`（默认 `/dsh`），例如 `/dsh new`。
   最长前缀优先；前缀与命令之间**必须有空白**（`/dshnew` 不算）。
2. **裸写式**：`/new`，等价于 `<默认前缀> new`；`commands.bare: false` 时关闭。

只认上表里的命令名（含别名）。以下一律**不算命令**、保持原行为：

- 不认识的命令名：`/dsh 帮我看看这段代码` → 仍按「命令前缀直通」转给 DSH；
- 前缀后面没有命令：`/dsh` 单独一条；
- 不是命令开头的文本：`你好 /new`、`/hello`。

判定顺序（`relay.proceedInbound`）：**审批拦截器 → 命令层 → 直通（@ / 引用 / 命令前缀）→ 闸门**。
命令被截住后既不会变成 prompt，也不会进闸门。

## 4. 权限

- 默认只允许群主（`owner`）与管理员（`admin`），由 `commands.roles` 控制，语义与
  [approval.md](./approval.md) 的角色校验一致。
- 非授权成员发命令：**静默忽略**（不回复、不派发、不进闸门），只记一条 relay 日志，避免刷屏。
- 命令只能从群聊进来（`group-message`）；私聊支持随 P3 私聊一起做。

## 4.1 口头静音：@芋圆 说「闭嘴 / 张嘴」（v0.34.0）

| 指令 | 同一意思的说法 | 作用 |
|---|---|---|
| @芋圆 闭嘴 | 闭上嘴 / 闭麦 / 别说话 / 安静 / 安静点（可带「吧 / 啦 / 啊 / 呀」等语气尾巴） | 本群停止一切发言，直到主人说「张嘴」 |
| @芋圆 张嘴 | 开口 / 说话 / 讲话 / 出声 / 出来说话 / 可以说话了 | 恢复本群发言 |

规则：

- **必须 @ 芋圆**。只发「闭嘴」两个字不触发，避免把普通聊天误当指令。
- **只认主人**：比对配置里的 `ownerQq`，不看群角色。群主 / 管理员发同样的话无效（静默吞掉，
  不回复）；配置里没有「管理员名单」，群内也没有任何命令能增加 / 删除有权限的人。
- 闭嘴后本群**所有出向**都停：@ / 引用 / 昵称触发 / 闸门接话 / `/new` `/stop` `/status` `/help` /
  审批回执 / 群文件 / 戳一戳回戳 / `qq_send` / `qq_poke` 全部不执行或拒绝；已在队列里的接话与
  回复会被清掉，解禁后不会补发。
- 闭嘴指令本身**不回复**（按字面意思保持静默）；「张嘴」恢复后回一句「好，我回来啦」，
  本来没闭嘴时回「我一直能说话呀」。
- 状态按群保存在 `state/<群号>.json` 的 `muted` / `mutedAt` / `mutedBy`，重启 Harness 仍然有效。
- 只影响被静音的那个群；其他白名单群照常。
- 判定顺序：静音指令在**审批拦截器之前**处理；闭嘴期间其余入向消息在审批 / 拉黑 / 命令 /
  直通 / 闸门之前就整条返回。

## 4.2 查花费：@芋圆 问「今天 / 昨天 / 1 号 / 11.1 花了多少钱」（v0.34.41；v0.34.42 分群；v0.34.43 认日期）

| 问法 | 例子 | 回复 |
|---|---|---|
| 日期 + 花 / 消费 / 成本 / 开支 + 多少 | @芋圆 今天花了多少钱 / 昨天ow群花了多少 / 1号花了多少 / 11.1花了多少 | 主人：那天的账本数字；非主人：一句挡话 |
| 上面再加群名 / 本群 | @芋圆 昨天 ow 群花了多少 / 今天本群花了多少 | 主人：那个群 + 那天的数字 |

规则：

- **只有主人**：按 `ownerQq` 判定（同「闭嘴」），别人问只回「这个只有妈咪能问呀」，**不给数字**，
  也不把问题转给模型（避免模型自己编一个花费）。
- **不进模型**：命中后宿主直接读账本回话，不派发 prompt、不花 token。
- **日期**（`resolveCostDate()`）：
  - 今天 / 今日 / 当天 → 今天；昨天 / 昨日 → 昨天；前天、大前天同理。
  - `11.1` / `11月1日` / `10/31` → 今年那天；今年的这天还差半年以上没到就用去年，只差几天回「还没到」。
  - 只写 `1号` / `30号`：号数 ≤ 今天 → 本月；号数 > 今天 → 上个月
    （11-02 问 30 号 = 10 月 30 日；31 号当天问 31 号 = 本月 31 号）。
  - 不存在的日期（2 月 30 日、35 号）回「没有这一天呀」。
- **分群**：`resolveCostGroupId()` 先看「本群 / 这个群 / 这里」→ 当前群；否则用群名和群名里的英文词
  （`ow`、`demo`、`test`）匹配问句。问具体群只回那一个群，问总计时先回总数、第二行按群拆分。
- **只算 QQ 群**（v0.34.44）：只有属于白名单群的会话（`sessionByGroup` / 正在跑的派发）才记账；
  DSH 里 GUI 对话、子代理等没有群号的会话一律不算——否则总数会把主人自己干活的消耗也算进去。
- **总数 = 各群之和**：账本里只存 `groups[群号]` 和 `unattributed`，总计由两者求和算出（不单独存总数）。
  旧格式（v0.34.43 及更早，顶层还存了一份总数）读到时就以 `groups` 为准，把顶层总数当残留忽略；
  问总计时如果 `unattributed` 里真有东西，拆分行会多一项「其他 ¥x」。
- 文案形如「今天一共花了 ¥0.544，105 次模型调用，输入 1264 万 / 输出 7360 token」
  第二行「test群 ¥0.064 · OW群 ¥0.480」；问单个群是「昨天 OW群 花了 ¥0.116，…」；
  当天还没调用过模型时回「今天还没花钱呢，一次模型都没调」。
- 账本：`~/.dsh/storages/dsh-qq-relay/usage/<YYYY-MM-DD>.json`（北京时间按天切），
  总计一份、`groups[群号]` 再各记一份；每次模型调用累加 `inputTokens` / `cacheReadTokens` /
  `cacheWriteTokens` / `outputTokens`，`web_search` / `web_fetch` 各记一次联网并归到该群。
  **只存用量不存金额**，金额按 `lib/model/usage.js` 里的 DeepSeek 官方价现算（空闲 / 高峰）× 联网次数单价。
- **0 点结账**：北京时间每天 0 点过 5 秒把前一天的账本标成 `finalized`（带 `finalizedAt`）；
  当天数字随聊随记，查一次看到的就是当下最新的。进程睡过 0 点也没关系，记账按日期键自然分文件。
- 边界：**必须被 @ 或点名**（走正常「只接找她的话」闸门），普通聊天里问「今天花了多少钱」不会触发；
  账本从 2026-10-29 开始有记录（历史已按会话回填），更早的日子回「那天我还没开始记账呢」；
  群名靠问句里的关键字匹配，改群名后要等会话标题更新（或直接用「本群」）。
- 实现：`lib/model/usage.js`（`isCostQuestion()` / `resolveCostDate()` / `resolveCostGroupId()` /
  `createUsageLedger()` / `formatUsageReply()`）与 `lib/controller/relay.js` 的
  `answerOwnerCostQuestion()` / `scheduleMidnightFinalize()`；测试见 `test/usage.test.js` 与 `test/relay.test.js`。

## 4.3 教芋圆记人：@芋圆 记住 … 的外号 / 游戏ID 是 …（v0.34.45）

| 指令 | 例子 | 作用 |
|---|---|---|
| 记住<谁>的外号是<叫法> | @芋圆 记住PlayerA#1001（亚服AltA#2002） 的外号是阿月 | 叫法写进群成员表的 `learnedAliases` / `aliases` |
| 记住<谁>的游戏ID是<ID> | @芋圆 记住李哥的游戏ID是 PlayerB#3003 | ID 写进 `learnedGameIds` / `aliases`，名册没有 `gameId` 时一并补上 |

同义说法：

- 触发词：记住 / 记一下 / 记着 / 记牢 / 记得 / 记录 / 存一下（可带「请 / 帮我 / 给我」）。
- 叫法字段：外号 / 别名 / 叫法 / 称呼 / 绰号 / 昵称。
- ID 字段：游戏ID / 游戏号 / 游戏账号 / OW ID / 亚服 ID / 国服 ID / ID / 账号。
- 动词：是 / 叫 / 为 / 叫成 / 改成 / 记成 / 记作 / `:` / `=`；「的」可省。
- **「谁」也可以直接写 QQ 号**：`@芋圆，记住100000001 的外号是阿月`（`QQ 100000001` /
  `qq号100000001` / `QQ：100000001` 都行；名片会改、QQ 不会）。
- 正文开头的「@芋圆」「芋圆，」以及逗号 / 冒号 / 空格会先清掉，`@芋圆，记住…` 直接能用。

规则：

- **只有主人**：按 `ownerQq` 判定（同「闭嘴 / 花费」）。别人说同一句只回「这个只有妈咪能记呀」，
  不写盘、不派发；群主 / 管理员角色无效。没有「授权名单」命令。
- **不进模型**：命中后由宿主解析 + 写 `<群项目>/.qq-relay/memory/<群号>.json` 的 `members`，
  不派发 prompt、不花 token。写入是原子替换，`entries` 与其余顶层字段保留。
- **认人**（`resolveMember()`）：**QQ 号优先**（纯 5–12 位数字、`QQ 100000001`、
  `qq号100000001`、`QQ：100000001`，按 `members[].qq` 精确匹配）→ 原样 → 去括号注释
  （`名字#数字（亚服…）`）→ 去引号 → 抠 `#数字` → 去尾部的「的」；都对不上时用同一条
  消息里 @ 的人兜底（`@某人`）。只命中一个才写，重名会回「这个名字对上了好几位…」让主人挑。
  写入前会按 5 分钟节流刷新一次全群成员名册（`get_group_member_list`），没在本会话说过话的人
  也能登记。名册里没抄的手写叫法（`青天`、`李哥` 这类只写在 `.md` 人物行里的）会再按群记忆的
  人物表反查 QQ，然后按 QQ 落盘。数字不是群成员时照旧回「没在群成员表里对上是哪个」。
- **上限**：叫法 ≤40 字、游戏 ID 必须是 `名字#数字` 且 ≤60 字；换行 / 控制字符拒绝。
  重复教同一条是幂等的（回「这个外号我记着呀」）。
- **成员刷新不丢**：`mergeMembers()` 会把 `learnedAliases` / `learnedGameIds` 带到新名册；
  名片改名、重新同步全群成员都不影响。
- **教完立刻生效**：`aliases` 参与 `findMembers()` / `findMemberMentions()`——「阿月是谁」
  宿主直答群名片（引用原消息），prompt 里也会标注被点到的人；`我是谁` 会把教过的叫法当绰号候选
  （v0.34.46 起最多说 2 条，优先绰号 → 游戏ID → 群名片，随机挑、每次换说法）；
  「我的游戏ID是什么」按 QQ 直答（名片 ID + 教过的 ID），没记到就照实说。
- **不做**：忘掉 / 删除、模型自动写记忆、改手写的 `.md` 人物行（那些继续手工维护）。
- 实现：`lib/model/memory-command.js`（解析 / 校验 / 回执）与 `lib/model/member-directory.js`
  的 `resolveMember()` / `createMemberDirectory().remember()`；接线在
  `lib/controller/relay.js` 的 `handleOwnerMemoryCommand()` / `answerSelfGameIdQuestion()`。
  测试见 `test/memory-command.test.js`、`test/member-directory.test.js`、`test/relay.test.js`。

## 4.4 「我是谁」的回答：最多 2 条，优先绰号 / 游戏ID / 群名片（v0.34.46）

| 问法 | 例子 | 回复 |
|---|---|---|
| 我是谁 / 我叫什么 / 你知道我是谁吗 / 猜猜我是谁 | @芋圆 你知道我是谁吗 | 从绰号、游戏ID、群名片里最多挑 2 条说，随机挑绰号、每次换说法 |

规则：

- **候选来源**：手写记忆的 `人物：` / `绰号：` 里的叫法、主人用「记住 …」教过的 `learnedAliases`、
  名册的 `gameId` / `learnedGameIds`、当前群名片（没名片时用 QQ 名）。
- **最多 2 条**：优先级 绰号 → 游戏ID → 群名片；有绰号 + 游戏ID 时不再报群名片；
  同值去重（绰号等于群名片时只说一次）；不会再把全部别名一次倒出来。
- **随机 + 轮换**：多个绰号随机挑一个；说法在 `你是…呀` / `…呀，…` / `我记得你是…` /
  `猜也知道你是…` / `…吧` / `…嘛` 之间轮换（`selfWhoVariant` 每答一次 +1），
  第二句按类型换（`游戏ID是 X` / `ID 是 X` / `群名片是「X」` / `名片上写着「X」`）。
- **例外不变**：记忆里 `回谁：QQ=原话` 指定回复的人（例如 mmp）仍原样发那一句；
  `X 是谁` 走另一条（`answerKnownWhoQuestion()`），本条不影响。
- 实现：`lib/model/lottery.js` 的 `selfIdentityAnswer()` 与 `lib/controller/relay.js` 的
  `answerSelfWhoQuestion()`；测试见 `test/lottery.test.js` 与 `test/relay.test.js`。
  不进模型、不花 token。

## 5. 与既有链路的关系

- **命令回复走独立发送路径**（`sendSystemReply`）：切分发送但**不调 `markSpoken`**。
  否则一条 `/status` 会刷新闸门的「bot 刚说过话」窗口与 2 小时冷却，让 bot 白白沉默两小时。
- 用户发的命令仍按普通消息写进聊天日志（它确实是群里的对话）；**命令的回复不写聊天日志**，
  避免把 `/status` 的大段输出喂给 jev 做上下文。
- 命令消息如果带图，媒体照常先落盘再执行命令（实现上复用同一条入向链路）。
- `/new` 复用首次建会话的同一段逻辑（`createSessionForGroup`）：项目目录、workspace attach、
  重命名、写映射都一致；差别只是**覆盖**旧映射而不是沿用。
- `/new` 在「本群还有一轮在跑」时拒绝并提示先 `/stop`，避免同一群两个 turn 抢 inbox。
- 连接不可用时命令回复进发送队列，重连后补发（与普通回复一致）。

## 6. 实现位置

| 位置 | 职责 |
|---|---|
| `lib/model/commands.js` | 纯逻辑：`parseCommand` / `canRunCommand` / `formatCommandHelp` / `formatNewSessionTitle` / `formatStatusReply` / `formatDuration` / `formatAgo`；v0.34.0 起含 `parseSpeechControl` / `isSpeechOwner` / `formatSpeechControlReply` |
| `lib/controller/relay.js` | `proceedInbound` 里先接静音指令、再接命令；`handleCommand` 分发；`runNewCommand` / `runStopCommand` / `runStatusCommand`；`createSessionForGroup` 复用建会话逻辑；`sendSystemReply` 独立发送；出向 `sendReply` / `sendSystemReply` / `sendText` / `sendImage` / `sendVideo` / `sendFile` / `poke` 与 `sendChunkOnce` 兜底拦截静音群 |
| `lib/controller/gate.js` | `snapshot()`：给 `/status` 提供待评估条数 / 批数；`clearGroup()`：闭嘴时清掉该群 pending 与定时器 |
| `lib/model/config.js` | `commands` 配置段默认值与校验（静音权限用顶层 `ownerQq`） |
| `lib/model/state.js` | 每群状态新增 `muted` / `mutedAt` / `mutedBy`（v0.34.0，落盘持久化） |
| `lib/model/memory-command.js` | v0.34.45：`parseMemoryCommand` / `validateMemoryValue` / `formatMemoryCommandReply`（主人记忆指令的纯逻辑） |
| `lib/model/member-directory.js` | v0.34.45：`resolveMember` 认人 + `createMemberDirectory().remember()` 落盘（`learnedAliases` / `learnedGameIds`） |

## 7. `/status` 输出示例

~~~text
【QQ relay 状态】
群：10002（示例群）
会话：QQ群：示例群（session-…）
项目：/path/to/qq-relay-ws
闸门：开 · 阈值 0.70 · 去抖 5s · 最小间隔 10s
待评估：2 条 / 1 批
最近发言：14:25:31（3 分钟前）
运行中：否 · 等待派发：0 条 · 待发送：0 条
~~~

- 会话未创建时显示「会话：未创建（收到消息后自动建）」；
- 闸门关闭时显示「闸门：关（普通消息不接话，@ / 引用 / 命令仍直通）」；
- 没发过言时显示「最近发言：还没发过言」。

## 8. 配置

```yaml
- id: dsh-qq-relay
  config:
    commandPrefixes: ['/dsh']
    ownerQq: 123456789       # 主人 QQ；只有这个号能执行「闭嘴 / 张嘴」，0 = 无人可执行
    commands:
      enabled: true          # 关闭后 /new /stop /status /help 不再截获（恢复成普通消息）
      bare: true             # 是否接受裸写的 /new；false 时只认 <前缀> new
      roles: ['owner', 'admin']  # 允许执行命令的群角色（不含静音指令）
```

- `commandPrefixes` / `commands` 目前是 **patch 只读**配置，配置页没有入口；改完需重启 profile 的 GUI。
- `ownerQq` 写在 `settings.json`（配置页不提交它）；换主人只能改这个文件并重启，群内没有任何命令能改。
- `enabled: false` 只关命令层，不影响 @ / 引用 / 命令前缀直通与闸门；也不影响「闭嘴 / 张嘴」。

## 9. 边界与后续

- 不做 `/model`、`/permission` 这类会话内设置命令（要动 DSH 的会话级配置，先评估）。
- 不做群内「管理员名单」或授权 / 撤销命令：静音权限固定比对 `ownerQq`，群内无法增加或删除有权限的人。
- 同一分钟内多次 `/new` 且没给标题 → 标题重复；用 `/new 自定义标题` 区分。
- `/new` 不删除旧会话、不迁移上下文；聊天记录（`.qq-relay/chat/`）仍在项目里，新会话照样能读到。
- 后续可加：私聊命令、`/status` 带最近决策、`/new` 附带模型选择、命令审计日志、
  配置页「命令层」开关。


2026-11-04：周末全天按低谷计价；历史周末账本中高峰桶会在读取时合并到低谷桶，不改 token 总量与联网次数。
