# 群记忆按需检索

路径：`<群项目>/.qq-relay/memory/<群号>.json`。

```json
{"version":1,"entries":[
  {"id":"group","kind":"core","text":"本群主要聊游戏"},
  {"id":"person-a","kind":"person","subjects":["10001"],"aliases":["阿甲"],"text":"阿甲常玩安娜","checkedAt":"2026-10-31"},
  {"id":"event-a","kind":"event","keywords":["内战"],"text":"周末内战尚待确认","checkedAt":"2026-10-31"}
]}
```

core 为群背景，person 为人物资料，event 为事件，fact 为其他事实。subjects 是成员 QQ 标识字符串；aliases 与 keywords 用于匹配本轮文本，英文遵循单词边界。同名候选保留，不合并身份。显式提及人物会扩展到其关联记录并限定人物范围；无显式对象时优先当前发言人相关记录；普通事实支持中文双字词和英文关键词匹配。最多2条背景及6条相关记录，总计1200 Unicode字符，按完整条目选择，不在截断处制造半条事实。日期随条目注入。

`createGroupMemoryReader()` 提供 `rawFor(groupId)` 完整原文、`retrieveFor(groupId,messages)` 按需资料，以及兼容旧调用的 `noteFor(groupId)`。直通和闸门共用检索；宿主身份快捷查询用 rawFor。文件按路径和 mtime/size 缓存，删除后停止提供，缺失或损坏时回退 Markdown 行级检索。单文件读取上限2MiB。

现有 `.md` 保留宿主解析的人物、介绍、机器人、游戏ID等机器字段，`<群号>.json` 的 `members` 继续维护成员实时名片。`<群号>.json` 的 `entries` 是人工维护的事实快照；名片更新、事实更正需要同步修改相关条目。此版本没有模型自动写入群记忆，也没有跨群检索。

生成参考篇幅由 reply-policy.js 提供：闲聊45、查询160、分析/总结240、详细300字；明确短答或更小字数要求写入提示。发送正文完整保留，超过单条传输长度时按句子或分句分片，不裁掉后文、不添加省略号。

验证：`node --test test/memory.test.js test/reply-policy.test.js` 以及 relay 集成测试覆盖注入和实际发送。

2026-11-04：检索结果 JSON 保留非空 `subjects`（所属 QQ），人物资料不再只有描述文字。当前发言人另按入站 QQ 绑定，与正文提及的人物分开。
