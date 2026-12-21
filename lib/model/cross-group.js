import { resolveMember } from './member-directory.js'
export const CROSS_GROUP_CHAT_TOOL_NAME = 'qq_group_chat'
export const CROSS_GROUP_MAX_DAYS = 7
export const CROSS_GROUP_DEFAULT_DAYS = 3
export const CROSS_GROUP_MAX_LINES = 240
export const CROSS_GROUP_DEFAULT_LINES = 160
export const CROSS_GROUP_MAX_CHARS = 7600
export const CROSS_GROUP_MESSAGE_MAX_CHARS = 160
export const CROSS_GROUP_MAX_HITS = 300
export const CROSS_GROUP_DIGEST_CHARS = 300
export function readableGroupIds(config, groupId) {
  const map = config !== null && typeof config === 'object' ? config.crossGroupRead : null
  if (map === null || typeof map !== 'object' || Array.isArray(map)) return []
  const list = map[String(groupId)]
  if (!Array.isArray(list)) return []
  return list.filter((id) => Number.isInteger(id) && id > 0)
}
export function isGroupChatDigestRequest(text) {
  const value = String(text ?? '')
  if (value === '') return false
  if (/(?:今天|今日|昨天|昨日|这周|本周|上周|刚才|最近|群里|群内|大家).{0,24}(?:聊了?什么|聊了?啥|说了?什么|说了?啥|讨论了?什么|讨论了?啥)/u.test(value)) return true
  if (/(?:给|帮|来|发|做|生成|要|看).{0,16}(?:群聊日报|群聊周报|群聊总结)/u.test(value)) return true
  if (!/总结|整理|汇总|概括|归纳|梳理|回顾|理一理|捋一捋/u.test(value)) return false
  return /群|聊天记录|聊天内容|发言|大家说的|上面说的/u.test(value)
}
export function crossGroupNote(ids, nameFor = null) {
  if (!Array.isArray(ids) || ids.length === 0) return ''
  const parts = ids.map((id) => {
    let name = ''
    try {
      name = typeof nameFor === 'function' ? String(nameFor(id) ?? '').trim() : ''
    } catch { name = '' }
    return name !== '' ? name + '（' + String(id) + '）' : '群 ' + String(id)
  })
  return '可读取的其他群聊天记录：' + parts.join('、')
    + '。只有对方明确让你总结 / 整理 / 查看那个群的聊天时才调用 ' + CROSS_GROUP_CHAT_TOOL_NAME
    + '（groupId 传那个群号；query 传人名或关键词，问某人的某件事就写「人名 主题词」、例如「群友甲 恋爱」，多个人 / 词用空格分开；'
    + 'days 传要看几天，1-7：问今天 / 昨天传 1 / 2，问一段往事传 5-7）；整理群消息可以写到 300 字。'
    + '如果返回的头部写着还有更早的记录，就按 nextOffset 传 offset 再往前翻，别只总结最后一段。'
    + '没读到的事不要编，也不要把那个群的内容主动带到本群。'
}
function pad2(value) { return String(value).padStart(2, '0') }
function displayName(record) { return String(record.card || record.nickname || record.userId || '').trim() }
function isTextRecord(record) {
  return record !== null && typeof record === 'object'
    && typeof record.text === 'string' && record.text.trim() !== ''
    && record.raw !== 'poke' && record.raw !== 'group_upload'
}
function oneLine(text) {
  return String(text).replace(/[\r\n\t]+/gu, ' ').replace(/\s{2,}/gu, ' ').trim()
}
export function splitQueryTokens(query) {
  const out = []
  for (const raw of oneLine(query).toLowerCase().split(/[\s,，、;；]+/u)) {
    if (raw === '') continue
    const parts = raw.includes('的') ? raw.split('的').filter((part) => part !== '') : [raw]
    const tokens = parts.length >= 2 && parts.every((part) => part.length >= 2) ? parts : [raw]
    for (const token of tokens) { if (!out.includes(token)) out.push(token) }
  }
  return out
}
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
export function selectCrossGroupMessages(records, { query = '', members = [], limit = CROSS_GROUP_DEFAULT_LINES, offset = 0 } = {}) {
  const list = Array.isArray(records) ? records.filter(isTextRecord) : []
  const maxLines = Number.isInteger(limit) && limit > 0 ? Math.min(limit, CROSS_GROUP_MAX_LINES) : CROSS_GROUP_DEFAULT_LINES
  const tokens = splitQueryTokens(query)
  if (list.length === 0) return { matched: 0, messages: [], truncated: false, hasMore: false, nextOffset: 0 }
  const memberIds = new Set()
  const topicTokens = []
  for (const token of tokens) {
    const resolved = Array.isArray(members) && members.length > 0 ? resolveMember(members, token) : { ok: false }
    if (resolved.ok === true && resolved.person !== undefined) memberIds.add(String(resolved.person.qq))
    else topicTokens.push(token)
  }
  const byPerson = topicTokens.length === 0 && memberIds.size > 0
  const activeTokens = [...new Set(topicTokens.flatMap(topicVariants))]
  const skip = Number.isInteger(offset) && offset > 0 ? offset : 0
  if (!byPerson && activeTokens.length === 0) {
    return { matched: list.length, ...takeRecent(list, list.map((_, index) => index), skip, maxLines), }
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
    if (textHit && !personHit) {
      if (index > 0) picked.add(index - 1)
      if (index + 1 < list.length) picked.add(index + 1)
    }
  }
  if (hitIndexes.length === 0) return { matched: 0, messages: [], truncated: false, hasMore: false, nextOffset: 0 }
  const sampledHits = hitIndexes.slice(-CROSS_GROUP_MAX_HITS)
  const truncatedByHits = hitIndexes.length > sampledHits.length
  const indexes = truncatedByHits ? sampledHits : [...picked].sort((a, b) => a - b)
  return { matched: hitIndexes.length, ...takeRecent(list, indexes, skip, maxLines), }
}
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
  return { messages, truncated: hasMore || offset > 0, hasMore, nextOffset: offset + messages.length, }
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
export function formatCrossGroupTranscript({ groupId, days, query = '', matched = 0, messages = [], truncated = false, hasMore = false, nextOffset = 0 }) {
  const more = hasMore
    ? '（还有更早的记录；需要就传 offset: ' + String(nextOffset) + ' 继续往前读）'
    : truncated ? '（已截断）' : ''
  const head = '群 ' + String(groupId) + ' · 最近 ' + String(days) + ' 天'
    + (query !== '' ? ' · 关键词「' + query + '」' : '')
    + ' · 命中 ' + String(matched) + ' 条，显示 ' + String(messages.length) + ' 条'
    + more
  if (!Array.isArray(messages) || messages.length === 0) { return head + '\n没有找到符合条件的聊天记录。' }
  const lines = messages.map((message) => {
    const date = new Date(message.time)
    const stamp = Number.isFinite(message.time) && message.time > 0
      ? pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) + ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes())
      : '--'
    return '[' + stamp + '] [' + oneLine(message.name) + '] ' + oneLine(message.text)
  })
  return head + '\n' + lines.join('\n')
}
