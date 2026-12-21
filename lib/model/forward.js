import { qqFaceName } from './qq-face.js'
export const FORWARD_MAX_NODES = 100
export const FORWARD_TEXT_MAX = 200
export const FORWARD_TRANSCRIPT_MAX_CHARS = 8000
const CQ_FORWARD_RE = /\[CQ:forward,id=([^,\]]+)/u
const CQ_ANY_RE = /\[CQ:([a-zA-Z0-9_.-]+)((?:,[^\]]*)?)\]/gu
function asString(value) { return typeof value === 'string' ? value : '' }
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
function pad2(value) { return String(value).padStart(2, '0') }
function clockOf(ms) {
  const date = new Date(ms)
  return pad2(date.getHours()) + ':' + pad2(date.getMinutes()) + ':' + pad2(date.getSeconds())
}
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
function segmentsText(segments) {
  return segments
    .filter((segment) => segment.type === 'text' && typeof segment.data.text === 'string')
    .map((segment) => segment.data.text)
    .join('')
}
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
      media.push({ kind: 'face', status: 'metadata', text: asString(data.faceText) || asString(data.raw?.text) || asString(data.id), })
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
export function forwardNodeList(data) {
  if (Array.isArray(data)) return data
  if (data === null || typeof data !== 'object') return []
  if (Array.isArray(data.messages)) return data.messages
  if (Array.isArray(data.message)) return data.message
  if (Array.isArray(data.data)) return data.data
  return []
}
export function normalizeForwardNode(raw) {
  if (raw === null || typeof raw !== 'object') return null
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
  if (text === '' && typeof content === 'string' && !content.includes('[CQ:')) text = content.trim()
  text = text.replace(/\s+/gu, ' ').trim()
  const media = segmentsMedia(segments)
  if (text === '' && media.length === 0 && forwardId === '') return null
  return { userId: String(userId ?? ''), name, timeMs: toMs(node.time ?? node.timestamp), text, media, forwardId, }
}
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
    } else if (entry.kind === 'forward') { parts.push('[里面还有一段合并转发]') }
  }
  return parts.join('')
}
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
  if (truncated && shown < list.length) { lines.push('[后面的 ' + String(list.length - shown) + ' 条聊天记录太长，未展开]') }
  return lines.join('\n')
}
export function normalizeForward(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const id = asString(raw.id)
  const text = asString(raw.text)
  const count = Number.isFinite(raw.count) && raw.count > 0 ? Math.floor(raw.count) : 0
  if (id === '' && text === '') return null
  return { id, count, text, missing: raw.missing === true }
}
