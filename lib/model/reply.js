export const ACK_TEXT = '收到，处理中…'
export function buildReplyChunks(text, chunkSize = 1500) {
  if (typeof text !== 'string') return []
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\u0000/g, '')
  const trimmed = normalized.replace(/\n{3,}/g, '\n\n').trim()
  if (trimmed === '') return []
  const size = Number.isInteger(chunkSize) && chunkSize > 0 ? chunkSize : 1500
  const chunks = []
  let current = ''
  const pushCurrent = () => {
    if (current !== '') chunks.push(current)
    current = ''
  }
  for (const line of trimmed.split('\n')) {
    if (line.length > size) {
      pushCurrent()
      for (const piece of hardSplit(line, size)) chunks.push(piece)
      continue
    }
    if (current === '') {
      current = line
    } else if (current.length + 1 + line.length <= size) {
      current += '\n' + line
    } else {
      pushCurrent()
      current = line
    }
  }
  pushCurrent()
  return chunks.filter((chunk) => chunk.trim() !== '')
}
function hardSplit(line, size) {
  const out = []
  let remaining = line
  while (remaining.length > size) {
    let end = size
    if (/[\uD800-\uDBFF]/u.test(remaining[end - 1]) && /[\uDC00-\uDFFF]/u.test(remaining[end])) end -= 1
    if (end === 0) end = 2
    const head = remaining.slice(0, end)
    const min = Math.ceil(size / 2)
    const boundary = pattern => [...head.matchAll(pattern)].map(match => match.index + match[0].length).filter(at => at >= min).at(-1)
    end = boundary(/[。！？!?；;]/gu) ?? boundary(/[，,、]/gu) ?? end
    out.push(remaining.slice(0, end))
    remaining = remaining.slice(end)
  }
  if (remaining !== '') out.push(remaining)
  return out
}
export function nextBackoff(attempt, { minMs = 1000, maxMs = 30000 } = {}) {
  const base = Number.isInteger(minMs) && minMs > 0 ? minMs : 1000
  const cap = Number.isInteger(maxMs) && maxMs >= base ? maxMs : 30000
  const index = Math.max(0, Math.floor(attempt))
  return Math.min(cap, base * 2 ** index)
}
export function shouldRetryTransport(attempt, maxAttempts = 3) { return Math.max(0, Math.floor(attempt)) + 1 < Math.max(1, maxAttempts) }
export const SEND_QUEUE_MAX = 50
export const SEND_QUEUE_MAX_AGE_MS = 30 * 60 * 1000
const FREQUENCY_RE = /频率|频繁|限制|风控|风险|太快|过于频繁|too\s*(fast|frequent)|frequency|rate\s*limit/i
export function classifySendFailure(response) {
  const text = [response?.wording, response?.message]
    .filter((item) => typeof item === 'string' && item !== '')
    .join(' ')
  const retcode = response?.retcode === undefined ? '?' : String(response.retcode)
  const detail = text !== '' ? text : 'retcode=' + retcode
  if (FREQUENCY_RE.test(detail)) return { kind: 'frequency', message: detail }
  return { kind: 'fatal', message: detail }
}
