/**
 * 跨群聊天记录读取（v0.34.50）。
 *
 * 背景：QQ 会话的工具白名单只有 `qq_send` / `web_search` / `web_fetch` /
 * `read_image` / `ow_remember`（`relay.js` 的 `tools.restrict`），芋圆根本读不到
 * 别的群的聊天文件。主人在 test 群说「总结一下 ow 群群友甲的恋爱故事」时，
 * 她只能说自己看不到。
 *
 * 现在由配置 `crossGroupRead` 显式授权「群 A 可以读群 B 的聊天记录」，只读、
 * 按群单向、默认关闭；A 里的芋圆通过 `qq_group_chat` 工具按关键词 + 天数取回
 * 压缩后的记录，由宿主做检索 / 截断 / 去噪，不把整天的 JSONL（一天几十万 token）
 * 塞进 prompt。
 *
 * 本文件只放纯函数：授权解析、摘要意图判断、记录筛选与格式化。
 */

import { resolveMember } from './member-directory.js'

/** 工具名（host 注册、relay 白名单、prompt 提示三处共用）。 */
export const CROSS_GROUP_CHAT_TOOL_NAME = 'qq_group_chat'

/** 最多回看几天（再久就让模型自己缩小范围，避免一次读太多）。 */
export const CROSS_GROUP_MAX_DAYS = 7
/** 默认回看天数。 */
export const CROSS_GROUP_DEFAULT_DAYS = 3
/** 单次最多返回的行数（成员查询只回本人发言，行数可以多给一些）。 */
export const CROSS_GROUP_MAX_LINES = 240
/** 默认返回行数：一次读一段几小时的聊天，不够就靠 offset 继续往前。 */
export const CROSS_GROUP_DEFAULT_LINES = 160
/**
 * 单次返回正文的字符预算。
 * 必须留在 DSH `tool-result-pruner` 的 8192 字符阈值以下（默认 head 4096 / tail 1024），
 * 否则中间那段会被中间省略号吃掉——跨群记录的价值恰恰在中间。
 */
export const CROSS_GROUP_MAX_CHARS = 7600
/** 单条消息正文最多保留的字符数（长粘贴截断，避免一条占满预算）。 */
export const CROSS_GROUP_MESSAGE_MAX_CHARS = 160
/** 关键词查询时，最多取多少个命中位置（再给上下文留位置）。 */
export const CROSS_GROUP_MAX_HITS = 300
/** 整理群消息时允许写到的字数（生成提示，不硬截断）。 */
export const CROSS_GROUP_DIGEST_CHARS = 300

/** 群 A 被授权读取的群号列表；没授权返回 []。 */
export function readableGroupIds(config, groupId) {
  const map = config !== null && typeof config === 'object' ? config.crossGroupRead : null
  if (map === null || typeof map !== 'object' || Array.isArray(map)) return []
  const list = map[String(groupId)]
  if (!Array.isArray(list)) return []
  return list.filter((id) => Number.isInteger(id) && id > 0)
}

/**
 * 「帮我整理 / 总结群消息」类请求：命中后生成提示放宽到 300 字。
 *
 * 只认同时出现「总结类动词」和「群聊语境」的句子：
 * `总结一下 ow 群群友甲的恋爱故事` / `整理一下群消息` / `总结今天的聊天记录` 都算；
 * `总结一下 ff14 前瞻` / `整理一下文档` 不算，仍按日常 100 字。
 */
export function isGroupChatDigestRequest(text) {
  const value = String(text ?? '')
  if (value === '') return false
  // 省略「总结」的口语问法同样属于即时群聊摘要。
  if (/(?:今天|今日|昨天|昨日|这周|本周|上周|刚才|最近|群里|群内|大家).{0,24}(?:聊了?什么|聊了?啥|说了?什么|说了?啥|讨论了?什么|讨论了?啥)/u.test(value)) return true
  if (/(?:给|帮|来|发|做|生成|要|看).{0,16}(?:群聊日报|群聊周报|群聊总结)/u.test(value)) return true
  if (!/总结|整理|汇总|概括|归纳|梳理|回顾|理一理|捋一捋/u.test(value)) return false
  return /群|聊天记录|聊天内容|发言|大家说的|上面说的/u.test(value)
}

/**
 * 给 prompt 的授权提示：告诉模型「可以读哪些群、什么时候读、怎么读」。
 * 只列群名与群号；群名缺省时用「群 <id>」。
 */
export function crossGroupNote(ids, nameFor = null) {
  if (!Array.isArray(ids) || ids.length === 0) return ''
  const parts = ids.map((id) => {
    let name = ''
    try {
      name = typeof nameFor === 'function' ? String(nameFor(id) ?? '').trim() : ''
    } catch {
      name = ''
    }
    return name !== '' ? name + '（' + String(id) + '）' : '群 ' + String(id)
  })
  return '可读取的其他群聊天记录：' + parts.join('、')
    + '。只有对方明确让你总结 / 整理 / 查看那个群的聊天时才调用 ' + CROSS_GROUP_CHAT_TOOL_NAME
    + '（groupId 传那个群号；query 传人名或关键词，问某人的某件事就写「人名 主题词」、例如「群友甲 恋爱」，多个人 / 词用空格分开；'
    + 'days 传要看几天，1-7：问今天 / 昨天传 1 / 2，问一段往事传 5-7）；整理群消息可以写到 300 字。'
    + '如果返回的头部写着还有更早的记录，就按 nextOffset 传 offset 再往前翻，别只总结最后一段。'
    + '没读到的事不要编，也不要把那个群的内容主动带到本群。'
}

function pad2(value) {
  return String(value).padStart(2, '0')
}

function displayName(record) {
  return String(record.card || record.nickname || record.userId || '').trim()
}

function isTextRecord(record) {
  return record !== null && typeof record === 'object'
    && typeof record.text === 'string' && record.text.trim() !== ''
    // 戳一戳 / 群文件不是聊天正文，别混进转录。
    && record.raw !== 'poke' && record.raw !== 'group_upload'
}

function oneLine(text) {
  return String(text).replace(/[\r\n\t]+/gu, ' ').replace(/\s{2,}/gu, ' ').trim()
}

/** 关键词拆词：空格 / 逗号 / 顿号 / 分号分隔，去空、去重、保序；「A的B」在两边都够长时也拆开。 */
export function splitQueryTokens(query) {
  const out = []
  for (const raw of oneLine(query).toLowerCase().split(/[\s,，、;；]+/u)) {
    if (raw === '') continue
    const parts = raw.includes('的') ? raw.split('的').filter((part) => part !== '') : [raw]
    const tokens = parts.length >= 2 && parts.every((part) => part.length >= 2) ? parts : [raw]
    for (const token of tokens) {
      if (!out.includes(token)) out.push(token)
    }
  }
  return out
}

/** 主题词的常见尾巴：「恋爱故事」→「恋爱」，「这件事」→「这」。 */
const TOPIC_SUFFIX_RE = /(?:故事|事情|经历|经过|内容|记录|聊天|消息|情况|八卦)$/u
const TOPIC_PREFIX_RE = /^(?:关于|有关|那个|这个|的)/u

function topicVariants(token) {
  const out = [token]
  const stripped = token.replace(TOPIC_PREFIX_RE, '')
  if (stripped !== token && stripped !== '') out.push(stripped)
  const trimmed = stripped.replace(TOPIC_SUFFIX_RE, '')
  if (trimmed !== stripped && trimmed.length >= 2) out.push(trimmed)
  return [...new Set(out)]
}

/**
 * 从聊天日志记录里挑出要交给模型的片段。
 *
 * @param records - `chatLog.readRecent()` 的结果（按时间升序）
 * @param options.query - 关键词；空格 / 逗号分隔的多个词按「任一命中」算
 * @param options.members - 目标群成员名册：能对上人的词当「查询对象」，对不上的词当「主题词」。
 *   只有人名时取这个人的发言；人名 + 主题词时按主题词搜（v0.34.50 补充，解决
 *   「名片是 A、发言昵称是 B」以及「只要恋爱那一段」的问题）
 * @param options.limit - 最多返回多少条
 * @param options.offset - 从最近一段往前翻的偏移（0 = 最新那段；配合返回的 nextOffset 继续读）
 * @returns `{ matched, messages: [{ time, name, text }], truncated, hasMore, nextOffset }`
 */
export function selectCrossGroupMessages(records, { query = '', members = [], limit = CROSS_GROUP_DEFAULT_LINES, offset = 0 } = {}) {
  const list = Array.isArray(records) ? records.filter(isTextRecord) : []
  const maxLines = Number.isInteger(limit) && limit > 0 ? Math.min(limit, CROSS_GROUP_MAX_LINES) : CROSS_GROUP_DEFAULT_LINES
  const tokens = splitQueryTokens(query)
  if (list.length === 0) return { matched: 0, messages: [], truncated: false, hasMore: false, nextOffset: 0 }

  // 把查询词分成「人」和「主题」：能解析成成员的当人，其余当关键词。
  const memberIds = new Set()
  const topicTokens = []
  for (const token of tokens) {
    const resolved = Array.isArray(members) && members.length > 0 ? resolveMember(members, token) : { ok: false }
    if (resolved.ok === true && resolved.person !== undefined) memberIds.add(String(resolved.person.qq))
    else topicTokens.push(token)
  }
  // 人名 + 主题词时以主题词为主（「群友甲 恋爱」→ 只要恋爱那几段），
  // 只有人名时才按人取全部发言。
  const byPerson = topicTokens.length === 0 && memberIds.size > 0
  const activeTokens = [...new Set(topicTokens.flatMap(topicVariants))]
  const skip = Number.isInteger(offset) && offset > 0 ? offset : 0

  if (!byPerson && activeTokens.length === 0) {
    // 没给关键词：按「最近在聊什么」取最近 N 条；offset 往前翻。
    return {
      matched: list.length,
      ...takeRecent(list, list.map((_, index) => index), skip, maxLines),
    }
  }

  const hitIndexes = []
  const picked = new Set()
  for (let index = 0; index < list.length; index += 1) {
    const text = list[index].text.toLowerCase()
    const name = displayName(list[index]).toLowerCase()
    const personHit = byPerson && memberIds.has(String(list[index].userId ?? ''))
    const textHit = activeTokens.some((token) => text.includes(token) || name.includes(token))
    if (!personHit && !textHit) continue
    hitIndexes.push(index)
    picked.add(index)
    // 本人发言本身就是要看的正文，不再额外带上下文；文本命中的别人的话才带前后各 1 条。
    if (textHit && !personHit) {
      if (index > 0) picked.add(index - 1)
      if (index + 1 < list.length) picked.add(index + 1)
    }
  }
  if (hitIndexes.length === 0) return { matched: 0, messages: [], truncated: false, hasMore: false, nextOffset: 0 }

  // 有关键词：以「最近」为主。群聊是突发的，问一段事时最新那串讨论才是正文；
  // 命中太多先取最近 300 个命中位置；被截断时只保留命中本身，不再补更早的上下文。
  const sampledHits = hitIndexes.slice(-CROSS_GROUP_MAX_HITS)
  const truncatedByHits = hitIndexes.length > sampledHits.length
  const indexes = truncatedByHits ? sampledHits : [...picked].sort((a, b) => a - b)
  return {
    matched: hitIndexes.length,
    ...takeRecent(list, indexes, skip, maxLines),
  }
}

/**
 * 从时间升序的 `indexes` 里取「最近的一段」，支持 offset 往前翻页。
 * 字符 / 行数超预算时丢掉更早的行，保证最新那段完整。
 */
function takeRecent(list, indexes, offset, maxLines) {
  const end = Math.max(0, indexes.length - offset)
  const messages = []
  let used = 0
  for (let cursor = end - 1; cursor >= 0; cursor -= 1) {
    const message = toMessage(list[indexes[cursor]])
    const cost = message.name.length + message.text.length + 24
    if (messages.length >= maxLines) break
    if (used + cost > CROSS_GROUP_MAX_CHARS && messages.length > 0) break
    used += cost
    messages.push(message)
  }
  messages.reverse()
  const hasMore = end - messages.length > 0
  return {
    messages,
    truncated: hasMore || offset > 0,
    hasMore,
    nextOffset: offset + messages.length,
  }
}

function toMessage(record) {
  const text = oneLine(record.text)
  return {
    time: Number.isFinite(record.time) ? record.time : 0,
    name: displayName(record) || '群友',
    text: text.length > CROSS_GROUP_MESSAGE_MAX_CHARS
      ? text.slice(0, CROSS_GROUP_MESSAGE_MAX_CHARS) + '…'
      : text,
  }
}

/** 渲染工具结果：一行头部 + 每条 `[MM-DD HH:mm] [名字] 正文`。 */
export function formatCrossGroupTranscript({ groupId, days, query = '', matched = 0, messages = [], truncated = false, hasMore = false, nextOffset = 0 }) {
  const more = hasMore
    ? '（还有更早的记录；需要就传 offset: ' + String(nextOffset) + ' 继续往前读）'
    : truncated ? '（已截断）' : ''
  const head = '群 ' + String(groupId) + ' · 最近 ' + String(days) + ' 天'
    + (query !== '' ? ' · 关键词「' + query + '」' : '')
    + ' · 命中 ' + String(matched) + ' 条，显示 ' + String(messages.length) + ' 条'
    + more
  if (!Array.isArray(messages) || messages.length === 0) {
    return head + '\n没有找到符合条件的聊天记录。'
  }
  const lines = messages.map((message) => {
    const date = new Date(message.time)
    const stamp = Number.isFinite(message.time) && message.time > 0
      ? pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) + ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes())
      : '--'
    return '[' + stamp + '] [' + oneLine(message.name) + '] ' + oneLine(message.text)
  })
  return head + '\n' + lines.join('\n')
}
