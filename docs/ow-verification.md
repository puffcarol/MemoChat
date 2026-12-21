# OW 接入验证记录

运行命令：pnpm test、pnpm check、node --test test/ow-knowledge.test.js、node --test --test-name-pattern="OW：|雪神是谁" test/relay.test.js。

专项验证 14 项通过（10 项知识仓库及工具、4 项 relay，含原有雪神外号回归）。
语法及类型检查通过。当前源码目录无 .git，check:docs 输出 0 个变更，已人工同步 README 与相关文档。

## 原有失败

- apply：OneBot 没配好时也能先保存 WebUI token（v0.25.4 草稿保存）
- apply：rebind 删除群映射并重建（下次消息按新项目建会话）
- apply：启动时把旧全局聊天日志迁移到群项目 .qq-relay
- apply：插件预设 CRUD（v0.20.0）
- apply：注册 qq_send / qq_poke 工具，离线时返回 queued / 报错
- apply：清空全部映射
- apply：立即清理按 body 的保留天数删除过期聊天与媒体
- apply：配置页路由注册、状态快照、保存校验与重连
- apply：面板数据——闸门每群状态 / 最近消息 / 解除绑定
- env controller：docker 直连失败时自动改用 colima context
- env controller：一键修复按现状补缺（写 compose → 启动容器）
- env controller：一键修复逐步补全（确认后安装 → 启动引擎 → compose → 启动 NapCat）
- env controller：写 OneBot 时 token 双空自动生成并随后回填
- env controller：动作没有推进时跳过它，继续后面的步骤
- env controller：探测 / 写 OneBot / 回填 / open-webui / 确认制
- prompt：@ 其他人标记与代答说明（v0.18.0）
- prompt：轻量人设与平台约定（v0.19.0）
- prompt：闸门批次格式（群名 / 时间 / 条数 / 行 / 历史指针）
- puff: name trigger installs scoped computer-tool restrictions before prompt
- relay: @某人 问「他是谁」→ 回记忆里的绰号（v0.32.6）
- relay: 亲属问句第一次回「这么说不礼貌吧」，之后同一人不再理（v0.32.7）
- relay: 人类对着示例机器人A说话、没喊她就不接（v0.33.4）
- relay: 群名片前半段也能查到人（v0.32.7）
- relay: 谁玩 X 最厉害 → 记忆里有就按记忆点名（v0.32.0）
- relay：代答名单支持群名片 / 昵称匹配
- relay：代答开启且目标沉默 → 代答直通（v0.18.0）
- relay：回复引用触发消息（v0.11.1）
- relay：引用发送被拒时回退成普通发送
- relay：直通连发在窗口内合并成一次 prompt
- settings：ownerQq / knownUsers / reply 可覆盖，保存时不抹掉（v0.29.7）

## 本次全量结果

ℹ tests 432
ℹ pass 402
ℹ fail 30

新增失败：[]

代码复核发现并修复缓存超过读取上限后重启丢失的问题。新增容量与代词追问测试均通过。DSH profile 已链接本源码目录，需要用户重启后生效，未进行 QQ 实际发消息验证。
