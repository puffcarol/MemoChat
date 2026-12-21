# OW 指定来源正文查询

2026-10-30，用户要求真正读取 Wiki 和官方补丁，禁止只用通用搜索提示代替。

## 实际实现

lib/model/ow-sources.js 提供 createOwSourceReader().read，host 在 promptGroup 派发前自动调用，而不是等待模型自愿选工具。两条派发路径均在此汇合。每轮 pending 保存本次实际读取结果，数据写入模型 prompt；同轮 web_search、web_fetch 被 guard 禁止，避免普通新闻替换指定来源。

- 单一英雄的介绍、背景、定位：读取灰机 Wiki MediaWiki parse API 的正文，失败尝试英文 wiki.gg 的 mw-parser-output 正文，再尝试 Fandom 的公开 MediaWiki parse API 正文。引用对应 Wiki 页面，结果额外记录 fetchedUrl。三个入口均失败就明确读取失败，不退回新闻。
- 版本、补丁、技能数值、加强削弱：只读取 https://ow.blizzard.cn/news/patch-notes/live/YYYY/MM/ 。默认查当前月及前两个月；明确年月只查该月。按 PatchNotesHeroUpdate-name 精确匹配英雄，保留补丁标题与最近 h4 章节。不是搜索引擎摘要。
- 只描述已读范围；不能声称查遍整个赛季。通用错误修复中随文提到英雄的句子不作为专属英雄更新提取；没有匹配时明确未提取到，不断言没有改动。
- 只有明确一个英雄时才由宿主预读 Wiki / 补丁；同时提到两个及以上英雄（对位、比较、群像、多人改动）时不再预读、不再请用户先指定，直接交给模型按关键词联网搜。合并连发整批识别，短追问保留上一条英雄和查询意图。

## 来源约束

成功结果包括实际读取的 url、fetchedUrl（Wiki API）、title、section、text、readAt；失败保留错误，不伪造成功来源。v0.34.4 起**回发不再附来源链接 / 来源列表**：`enforceOwSources` 只保留回答本身。v0.34.14 起自动读取 Wiki / 补丁失败不再整段替换模型回答，也不再禁止 `web_search` / `web_fetch`；OW 英雄 / 职业选手可以自己联网搜索后总结，只有模型完全没答出来时才用芋圆口气的随机失败提示。v0.34.24 起多英雄问题不触发宿主预读，也不再有多英雄澄清覆盖模型回答。模型自己写的 http(s) 链接和「来源：…」行由出向 `puffPlainText` 统一清掉；「，来源 https://…」这种没写冒号的写法也会连来源词一起删。来源 URL 仅用于 host 内部定位正文和记录，不再进入群消息。回答摘要仍由模型生成，正文读取不等于对每个自然语言结论进行独立语义证明。

固定站点与固定 URL 模板，不接受用户提供任意 URL，拒绝重定向；单请求超时 12 秒、最大 2 MiB，取消信号联动；网页仅作为资料。补丁摘录总量最多 32000 字符、16 个片段，Wiki 最多 16000 字符。实际每个请求都消耗本群每 5 分钟 2 次的联网额度（v0.34.34；test 群不限），识图另算（每 5 分钟 2 张）。不新增定时抓取或全站下载。

## 真实网络验证

同一 Node.js 读取器实际请求黑影 2026 年 10 月补丁：成功提取 2026 年 10 月 7 日“英雄重做”（1239 字符）和“英雄判定体积”（47 字符），来源为官方补丁页。灰机 Wiki 实际返回 HTTP 403，wiki.gg 返回 HTTP 401；这是首次实现时的外部访问限制。后续已增加 Fandom 公开 API 与 Windows 系统代理支持，见下方复验；不删除此前失败记录。

## 生效与验收

需要用户重启 DSH；本次未自行重启，未向 QQ 实际发消息。来源单测覆盖正文、403、空页、模式章节、额度、任意路径拒绝；relay 集成覆盖官方正文进入 prompt、回发不附来源、Wiki 失败替换及连发合并。全量测试的既有失败独立记录，不能说全量全绿。


## Wiki 可用入口与系统代理修复

2026-10-30 复验：Fandom 网页返回403，但公开 api.php?action=parse&page=Sombra&prop=text&format=json 能返回正文。原 Node 原生 fetch 没有使用 Windows 系统代理，直连报 UND_ERR_CONNECT_TIMEOUT；Python 使用系统代理可读。新增 lib/model/ow-proxy.js，OW 固定 HTTPS 来源可沿用已启用的 Windows ProxyServer（HTTP CONNECT），不改代理设置；系统代理配置只读、缓存60秒，不支持PAC/SOCKS认证代理。非Windows或没有受支持系统代理时沿用原生fetch。仅允许四个固定来源域名，TLS仍验证目标证书，拒绝任意URL与重定向，取消信号和2MiB上限保留。

同一生产读取器 createOwSourceReader 在 Node 下真实复验：wiki查询成功，来源 https://overwatch.fandom.com/wiki/Sombra ，实际请求 https://overwatch.fandom.com/api.php?action=parse&page=Sombra&prop=text&format=json ，抽取16000字符；包含Olivia Colomar、Hacker、Dorado等百科资料。灰机403、wiki.gg401仍保留在errors中，未规避站点挑战。官方黑影2026/10补丁同一读取器仍成功，英雄重做1239字符、判定体积47字符。Wiki用于英雄基础资料，不保证旧Wiki包含最新版本数据，版本始终走官方补丁。


## 2026-10-31：语音子页检索

原实现对「死怨的大招的日语语音是什么」只读英雄主页；真实复现中灰机403、wiki.gg401，Fandom主页成功但没有目标日语台词。此次未取得当次线上模型的完整工具轨迹，以上是读取器可复现的缺口。

sourceRequest 识别台词、语音、日语、日文、开大喊什么等意图，返回 wiki + topic=quotes；大招／技能问题另带 focus=skills。所有已知单英雄适用，不写死死怨的答案。灰机使用「英雄/台词和语音」，英文备用源使用「Hero/Quotes」，不再用主页充当语音资料。查询子页成功后，技能问题按 h2 提取技能／Abilities 章节再截取16000字符，保留子标题、日文、读音与自身／友方／消灭等条件。没有技能章节则视为未取得目标内容，继续备用源。固定站点、额度、超时、正文上限保持原约束。

relay 注入语音专用规则：区分开大瞬间与击杀语音；若受限或备用页缺句，以中文子页标题、技能名、日语或原句进行 site:overwatch.huijiwiki.com 定向搜索。该补查由模型调用联网工具，并非宿主保证执行；摘要不能冒充完整正文。灰机仍403，不能声称已恢复直读。

真实复验：生产读取器成功读取 Shion/Quotes 的 Abilities，取得「これがあたしの成れの果てだ！」及 self and hostile、allies 分类，正文约800字符；此备用页未含「この怒りを味わうがいい！」。用户提供的中文Wiki将后一句列在杀戮狂宴消灭语音下，不能用来替换开大启动语音。

回归覆盖意图、追问、中文子页、长前言不遮住技能、英文备用子页和relay提示注入。未向QQ发测试消息；修改需用户重启DSH加载。
