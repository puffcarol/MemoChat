/**
 * 合并转发（QQ 聊天记录）解析（v0.34.17；v0.34.19 上限提到 100 条）。
 *
 * 背景：别人转发一段聊天记录后再引用它问芋圆，聊天日志里只有
 * `raw: "[CQ:forward,id=...]"`、`text: ""`，引用反查只看到空正文，芋圆就会回
 * 「引用过来是空的」。这里把 OneBot `get_forward_msg` 的返回整理成 prompt 可读的 transcript。
 *
 * 协议端差异都在这一层抹平（2026-10-31 NapCat 4.x / OneBot 11 实测）：
 * - 返回是 `data.messages`（NapCat）或 `data.message`（部分实现），元素是完整消息对象；
 * - 也有实现返回 `type: "node"` 包装、正文放在 `data.content`；
 * - 正文可能是消息段数组，也可能是 CQ 码字符串；
 * - 时间可能是秒或毫秒。
 *
 * 纯函数、零依赖、不读盘；下载图片由 relay 负责（见 `attachForwardImages`）。
 */

import { qqFaceName } from './qq-face.js'

/** 一次最多展开多少条转发消息（v0.34.19：40 → 100）。 */
export const FORWARD_MAX_NODES = 100
/** 单条转发消息正文最多保留多少字。 */
export const FORWARD_TEXT_MAX = 200
/** 整段 transcript 的字符上限（v0.34.19：4000 → 8000，让 100 条短消息不被字符上限提前截断）。 */
export const FORWARD_TRANSCRIPT_MAX_CHARS = 8000

const CQ_FORWARD_RE = /\[CQ:forward,id=([^,\]]+)/u
const CQ_ANY_RE = /\[CQ:([a-zA-Z0-9_.-]+)((?:,[^\]]*)?)\]/gu

function asString(value) {
  return typeof value === 'string' ? value : ''
}

function decodeCqEntities(text) {
  return String(text ?? '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

function toMs(value) {
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds <= 0) return 0
  return seconds > 1e12 ? seconds : seconds * 1000
}

function pad2(value) {
  return String(value).padStart(2, '0')
}

function clockOf(ms) {
  const date = new Date(ms)
  return pad2(date.getHours()) + ':' + pad2(date.getMinutes()) + ':' + pad2(date.getSeconds())
}

/** 从事件消息段 / raw_message 里找合并转发的 id（没有返回空串）。 */
export function detectForwardId(segments, rawMessage = '') {
  if (Array.isArray(segments)) {
    for (const segment of segments) {
      if (segment === null || typeof segment !== 'object') continue
      if (segment.type !== 'forward') continue
      const id = segment.data?.id
      if (typeof id === 'string' && id !== '') return id
      if (typeof id === 'number') return String(id)
    }
  }
  if (typeof rawMessage !== 'string' || rawMessage === '') return ''
  const match = CQ_FORWARD_RE.exec(rawMessage)
  return match === null ? '' : decodeCqEntities(match[1]).trim()
}

/** CQ 码字符串 → 消息段数组（只处理转发里常见的 text / image / face / 嵌套 forward）。 */
function parseCqSegments(raw) {
  const segments = []
  let last = 0
  CQ_ANY_RE.lastIndex = 0
  let match = CQ_ANY_RE.exec(raw)
  while (match !== null) {
    if (match.index > last) {
      segments.push({ type: 'text', data: { text: raw.slice(last, match.index) } })
    }
    const data = {}
    for (const piece of (match[2] ?? '').split(',')) {
      if (piece === '') continue
      const at = piece.indexOf('=')
      if (at <= 0) continue
      data[piece.slice(0, at)] = decodeCqEntities(piece.slice(at + 1))
    }
    segments.push({ type: match[1].toLowerCase(), data })
    last = CQ_ANY_RE.lastIndex
    match = CQ_ANY_RE.exec(raw)
  }
  if (last < raw.length) segments.push({ type: 'text', data: { text: raw.slice(last) } })
  return segments
}

/** 正文（数组 / 单个段 / CQ 字符串 / 纯文本）→ 消息段数组。 */
function contentSegments(content) {
  if (Array.isArray(content)) {
    return content
      .filter((segment) => segment !== null && typeof segment === 'object' && typeof segment.type === 'string')
      .map((segment) => ({
        type: segment.type,
        data: segment.data !== null && typeof segment.data === 'object' ? segment.data : {},
      }))
  }
  if (content !== null && typeof content === 'object' && typeof content.type === 'string') {
    return [{ type: content.type, data: content.data !== null && typeof content.data === 'object' ? content.data : {} }]
  }
  if (typeof content === 'string') {
    if (content.includes('[CQ:')) return parseCqSegments(content)
    if (content !== '') return [{ type: 'text', data: { text: content } }]
  }
  return []
}

/** 消息段里的文字（忽略 @ / 图片 / 表情等）。 */
function segmentsText(segments) {
  return segments
    .filter((segment) => segment.type === 'text' && typeof segment.data.text === 'string')
    .map((segment) => segment.data.text)
    .join('')
}

/** 一条转发消息里的媒体（保留 URL，供 relay 下载后回填 path）。 */
function segmentsMedia(segments) {
  const media = []
  for (const segment of segments) {
    const data = segment.data
    if (segment.type === 'image' || segment.type === 'mface') {
      media.push({
        kind: segment.type === 'mface' || String(data.sub_type) === '1' ? 'sticker' : 'image',
        status: 'metadata',
        url: asString(data.url),
        file: asString(data.file),
        summary: asString(data.summary),
        bytes: Number(data.file_size) || 0,
      })
    } else if (segment.type === 'face') {
      media.push({
        kind: 'face',
        status: 'metadata',
        text: asString(data.faceText) || asString(data.raw?.text) || asString(data.id),
      })
    } else if (segment.type === 'video') {
      media.push({ kind: 'video', status: 'metadata', url: asString(data.url), file: asString(data.file) })
    } else if (segment.type === 'record') {
      media.push({ kind: 'voice', status: 'metadata', url: asString(data.url), file: asString(data.file) })
    } else if (segment.type === 'file') {
      media.push({ kind: 'file', status: 'metadata', file: asString(data.name) || asString(data.file) })
    } else if (segment.type === 'forward') {
      media.push({ kind: 'forward', status: 'metadata', id: asString(data.id) })
    }
  }
  return media
}

/** OneBot get_forward_msg 的 data → 节点数组（兼容 messages / message / 裸数组）。 */
export function forwardNodeList(data) {
  if (Array.isArray(data)) return data
  if (data === null || typeof data !== 'object') return []
  if (Array.isArray(data.messages)) return data.messages
  if (Array.isArray(data.message)) return data.message
  if (Array.isArray(data.data)) return data.data
  return []
}

/** 单条节点 → `{ userId, name, timeMs, text, media, forwardId }`；无内容返回 null。 */
export function normalizeForwardNode(raw) {
  if (raw === null || typeof raw !== 'object') return null
  // 有的实现返回 { type: 'node', data: { ... } }，把真正的消息包在 data 里。
  const node = raw.type === 'node' && raw.data !== null && typeof raw.data === 'object' ? raw.data : raw
  const content = node.content ?? node.message ?? node.messages ?? ''
  const segments = contentSegments(content)
  const sender = node.sender !== null && typeof node.sender === 'object' ? node.sender : {}
  const userId = asString(sender.user_id ?? node.user_id) || (Number(sender.user_id ?? node.user_id) || '')
  const card = asString(sender.card).trim()
  const nickname = asString(sender.nickname).trim()
  const name = card !== '' ? card : (nickname !== '' ? nickname : String(userId ?? ''))
  const forwardId = detectForwardId(segments)
  let text = segmentsText(segments).trim()
  // 纯 CQ 字符串里没被解析成段的残余文本兜底。
  if (text === '' && typeof content === 'string' && !content.includes('[CQ:')) text = content.trim()
  // 聊天记录里的换行 / 连续空白压成一行：prompt 每条转发只占一行，好读也好截断。
  text = text.replace(/\s+/gu, ' ').trim()
  const media = segmentsMedia(segments)
  if (text === '' && media.length === 0 && forwardId === '') return null
  return {
    userId: String(userId ?? ''),
    name,
    timeMs: toMs(node.time ?? node.timestamp),
    text,
    media,
    forwardId,
  }
}

/** get_forward_msg 的 data → 节点数组；空内容 / 脏数据返回空数组。 */
export function collectForwardNodes(data) {
  const out = []
  for (const raw of forwardNodeList(data)) {
    const node = normalizeForwardNode(raw)
    if (node !== null) out.push(node)
  }
  return out
}

function truncateText(text, limit = FORWARD_TEXT_MAX) {
  const chars = Array.from(text)
  if (chars.length <= limit) return text
  return chars.slice(0, limit).join('') + '…'
}

/** 一条转发消息的媒体标记：图片尽量带落盘路径（模型可 read_image）。 */
function mediaMarker(media) {
  if (!Array.isArray(media) || media.length === 0) return ''
  const parts = []
  for (const entry of media.slice(0, 6)) {
    if (entry === null || typeof entry !== 'object') continue
    if (entry.kind === 'image') {
      parts.push(typeof entry.path === 'string' && entry.path !== '' ? '[图片：' + entry.path + ']' : '[图片]')
    } else if (entry.kind === 'sticker') {
      parts.push(typeof entry.path === 'string' && entry.path !== '' ? '[表情：' + entry.path + ']' : '[表情]')
    } else if (entry.kind === 'face') {
      const name = typeof entry.text === 'string' && entry.text !== '' ? entry.text : qqFaceName(entry.faceId)
      parts.push(name !== '' ? '[表情 ' + name + ']' : '[表情]')
    } else if (entry.kind === 'video') {
      parts.push('[视频]')
    } else if (entry.kind === 'voice') {
      parts.push('[语音]')
    } else if (entry.kind === 'file') {
      parts.push('[文件' + (typeof entry.file === 'string' && entry.file !== '' ? '：' + entry.file : '') + ']')
    } else if (entry.kind === 'forward') {
      parts.push('[里面还有一段合并转发]')
    }
  }
  return parts.join('')
}

/**
 * 节点数组 → prompt 里的 transcript（多行，首行是条数头）。
 *
 * 形如：
 *   [合并转发的聊天记录 · 3 条]
 *   [02:45:45] [QQ用户]：今天花了一块钱呗
 *   [02:45:52] [电气白兰地]：[图片：.qq-relay/media/...jpg]
 *
 * @param nodes - collectForwardNodes 的结果（media 上可带 relay 回填的 path）
 * @param options.maxNodes / maxChars / maxText - 截断上限（单测可调小）
 */
export function formatForwardTranscript(nodes, { maxNodes = FORWARD_MAX_NODES, maxChars = FORWARD_TRANSCRIPT_MAX_CHARS, maxText = FORWARD_TEXT_MAX } = {}) {
  const list = Array.isArray(nodes) ? nodes.filter((node) => node !== null && typeof node === 'object') : []
  if (list.length === 0) return ''
  const lines = ['[合并转发的聊天记录 · ' + String(list.length) + ' 条]']
  let chars = lines[0].length
  let shown = 0
  let truncated = false
  for (const node of list) {
    if (shown >= maxNodes) { truncated = true; break }
    const clock = node.timeMs > 0 ? '[' + clockOf(node.timeMs) + '] ' : ''
    const who = node.name !== undefined && node.name !== '' ? '[' + node.name + ']' : ''
    const marker = mediaMarker(node.media)
    let body = truncateText(asString(node.text).trim(), maxText)
    if (marker !== '') body = body !== '' ? marker + ' ' + body : marker
    if (body === '') body = node.forwardId !== undefined && node.forwardId !== '' ? '[里面还有一段合并转发]' : '（空消息）'
    const line = clock + who + '：' + body
    if (chars + line.length + 1 > maxChars) { truncated = true; break }
    lines.push(line)
    chars += line.length + 1
    shown += 1
  }
  if (truncated && shown < list.length) {
    lines.push('[后面的 ' + String(list.length - shown) + ' 条聊天记录太长，未展开]')
  }
  return lines.join('\n')
}

/** 归一化 `{ id, count, text, missing }`（prompt / 状态落盘共用，容忍脏数据）。 */
export function normalizeForward(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const id = asString(raw.id)
  const text = asString(raw.text)
  const count = Number.isFinite(raw.count) && raw.count > 0 ? Math.floor(raw.count) : 0
  if (id === '' && text === '') return null
  return { id, count, text, missing: raw.missing === true }
}
