import { DEFAULT_JEV_ENDPOINT, DEFAULT_JEV_MODEL, DEFAULT_JEV_THRESHOLD } from './jev.js'
import { normalizeMediaRecords } from './media.js'
export const DEFAULT_GATE = Object.freeze({
  enabled: false,
  mentionBypass: true,
  fastWindow: 10 * 60 * 1000,
  fastMinReplyInterval: 45 * 1000,
  debounce: 5 * 1000,
  slowTimer: 2 * 60 * 60 * 1000,
  slowWindow: 2 * 60 * 60 * 1000,
  maxBatchMessages: 100,
  classifierTimeoutMs: 8000,
  model: DEFAULT_JEV_MODEL,
  jevEndpoint: DEFAULT_JEV_ENDPOINT,
  jevApiKeyEnv: 'OPENROUTER_API_KEY',
  jevApiKey: '',
  jevThreshold: DEFAULT_JEV_THRESHOLD,
})
export const GATE_KEYS = Object.freeze([
  'enabled',
  'mentionBypass',
  'fastWindow',
  'fastMinReplyInterval',
  'debounce',
  'slowTimer',
  'slowWindow',
  'maxBatchMessages',
  'classifierTimeoutMs',
  'model',
  'jevEndpoint',
  'jevApiKeyEnv',
  'jevApiKey',
  'jevThreshold',
])
const DURATION_RANGES = Object.freeze({
  fastWindow: [10 * 1000, 24 * 60 * 60 * 1000],
  fastMinReplyInterval: [0, 60 * 60 * 1000],
  debounce: [0, 60 * 1000],
  slowTimer: [60 * 1000, 48 * 60 * 60 * 1000],
  slowWindow: [60 * 1000, 48 * 60 * 60 * 1000],
  classifierTimeoutMs: [100, 60 * 1000],
})
export const JEV_API_KEY_MAX_CHARS = 256
export function resolveJevApiKey(gateConfig, env = process.env) {
  const direct = typeof gateConfig?.jevApiKey === 'string' ? gateConfig.jevApiKey.trim() : ''
  if (direct !== '') return { key: direct, source: 'config' }
  const envName = typeof gateConfig?.jevApiKeyEnv === 'string' && gateConfig.jevApiKeyEnv !== ''
    ? gateConfig.jevApiKeyEnv
    : DEFAULT_GATE.jevApiKeyEnv
  const fromEnv = env !== null && typeof env === 'object' && typeof env[envName] === 'string'
    ? env[envName].trim()
    : ''
  if (fromEnv !== '') return { key: fromEnv, source: 'env' }
  return { key: '', source: 'none' }
}
const DURATION_RE = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)$/i
const UNIT_MS = Object.freeze({ ms: 1, s: 1000, m: 60 * 1000, h: 60 * 60 * 1000 })
export function parseDuration(value) {
  if (typeof value === 'number') { return Number.isFinite(value) && value >= 0 ? Math.round(value) : null }
  if (typeof value !== 'string') return null
  const match = DURATION_RE.exec(value.trim())
  if (match === null) return null
  const amount = Number(match[1])
  const unit = UNIT_MS[match[2].toLowerCase()]
  if (!Number.isFinite(amount) || amount < 0) return null
  return Math.round(amount * unit)
}
function isPlainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) }
export function normalizeGateConfig(raw, problems = []) {
  const base = { ...DEFAULT_GATE }
  if (raw === undefined) return base
  if (!isPlainObject(raw)) {
    problems.push('gate 必须是对象')
    return base
  }
  for (const key of Object.keys(raw)) { if (!GATE_KEYS.includes(key)) problems.push('gate 里有未知配置项：' + key) }
  const enabled = raw.enabled ?? base.enabled
  const mentionBypass = raw.mentionBypass ?? base.mentionBypass
  if (typeof enabled !== 'boolean') problems.push('gate.enabled 必须是布尔值')
  if (typeof mentionBypass !== 'boolean') problems.push('gate.mentionBypass 必须是布尔值')
  const result = { ...base }
  result.enabled = typeof enabled === 'boolean' ? enabled : base.enabled
  result.mentionBypass = typeof mentionBypass === 'boolean' ? mentionBypass : base.mentionBypass
  for (const [key, [min, max]] of Object.entries(DURATION_RANGES)) {
    const rawValue = raw[key]
    if (rawValue === undefined) continue
    const ms = parseDuration(rawValue)
    if (ms === null || ms < min || ms > max) {
      problems.push('gate.' + key + ' 非法（需 ' + String(min) + '..' + String(max) + ' 毫秒，或 500ms / 45s / 10m / 2h 形式）')
      continue
    }
    result[key] = ms
  }
  if (raw.maxBatchMessages !== undefined) {
    const value = raw.maxBatchMessages
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 500) {
      problems.push('gate.maxBatchMessages 必须是 1..500 的整数')
    } else { result.maxBatchMessages = value }
  }
  if (raw.model !== undefined) {
    if (typeof raw.model !== 'string' || raw.model.trim() === '') problems.push('gate.model 必须是非空字符串（jev 模型 id）')
    else result.model = raw.model.trim()
  }
  if (raw.jevEndpoint !== undefined) {
    let url = null
    try { url = new URL(String(raw.jevEndpoint)) } catch {}
    if (url === null || url.protocol !== 'https:') problems.push('gate.jevEndpoint 必须是 https 地址')
    else result.jevEndpoint = url.toString()
  }
  if (raw.jevApiKeyEnv !== undefined) {
    if (typeof raw.jevApiKeyEnv !== 'string' || !/^[A-Z_][A-Z0-9_]*$/.test(raw.jevApiKeyEnv)) {
      problems.push('gate.jevApiKeyEnv 必须是环境变量名（大写字母 / 数字 / 下划线）')
    } else { result.jevApiKeyEnv = raw.jevApiKeyEnv }
  }
  if (raw.jevApiKey !== undefined) {
    if (typeof raw.jevApiKey !== 'string') {
      problems.push('gate.jevApiKey 必须是字符串（OpenRouter API key；留空表示不配置）')
    } else if (raw.jevApiKey.length > JEV_API_KEY_MAX_CHARS) {
      problems.push('gate.jevApiKey 最多 ' + String(JEV_API_KEY_MAX_CHARS) + ' 字符')
    } else if (/[\u0000-\u001f\u007f]/u.test(raw.jevApiKey)) {
      problems.push('gate.jevApiKey 不能包含控制字符')
    } else { result.jevApiKey = raw.jevApiKey.trim() }
  }
  if (raw.jevThreshold !== undefined) {
    const value = raw.jevThreshold
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
      problems.push('gate.jevThreshold 必须是 0..1 之间的数字')
    } else { result.jevThreshold = value }
  }
  return result
}
export function normalizeDecision(raw) {
  const reject = (reason) => ({ reply: false, confidence: 0, reason, targetMsgIds: [] })
  if (!isPlainObject(raw)) return reject('invalid-decision')
  if (typeof raw.reply !== 'boolean') return reject('invalid-decision:reply')
  if (typeof raw.confidence !== 'number' || !Number.isFinite(raw.confidence) || raw.confidence < 0 || raw.confidence > 1) {
    return reject('invalid-decision:confidence')
  }
  if (typeof raw.reason !== 'string') return reject('invalid-decision:reason')
  const targetMsgIds = Array.isArray(raw.targetMsgIds)
    ? raw.targetMsgIds.filter((id) => typeof id === 'string' && id !== '').slice(0, 20)
    : []
  return { reply: raw.reply, confidence: raw.confidence, reason: raw.reason, targetMsgIds }
}
export function createNullClassifier() {
  return {
    name: 'null',
    async classify() {
      return { reply: false, confidence: 0, reason: 'classifier-not-configured', targetMsgIds: [] }
    },
  }
}
export function buildBatch(records, { maxBatchMessages = 100 } = {}) {
  if (!Array.isArray(records)) return []
  const limit = Number.isInteger(maxBatchMessages) && maxBatchMessages > 0 ? maxBatchMessages : 100
  const out = []
  for (const record of records) {
    if (!isPlainObject(record)) continue
    out.push({
      messageId: String(record.messageId ?? ''),
      groupId: String(record.groupId ?? ''),
      userId: String(record.userId ?? ''),
      nickname: typeof record.nickname === 'string' ? record.nickname : '',
      card: typeof record.card === 'string' ? record.card : '',
      role: typeof record.role === 'string' ? record.role : '',
      text: typeof record.text === 'string' ? record.text : '',
      time: Number.isFinite(record.time) ? record.time : 0,
      mentionsSelf: record.mentionsSelf === true,
      replyToId: typeof record.replyToId === 'string' && record.replyToId !== ''
        ? record.replyToId
        : (record.replyToId === null ? '' : ''),
    })
    const media = normalizeMediaRecords(record.media)
    if (media.length > 0) out[out.length - 1].media = media
  }
  return out.slice(-limit)
}
export function fastPathActive({ now, lastBotSpeakAt, config }) {
  const last = Number(lastBotSpeakAt)
  if (!Number.isFinite(last) || last <= 0) return false
  const windowMs = Number(config?.fastWindow ?? DEFAULT_GATE.fastWindow)
  return now - last < windowMs
}
export function minIntervalRemaining({ now, lastReplyAt, config }) {
  const last = Number(lastReplyAt)
  if (!Number.isFinite(last) || last <= 0) return 0
  const interval = Number(config?.fastMinReplyInterval ?? DEFAULT_GATE.fastMinReplyInterval)
  const elapsed = now - last
  if (!Number.isFinite(elapsed) || elapsed >= interval) return 0
  return Math.max(0, interval - elapsed)
}
export function formatBatchPrompt(messages) {
  if (!Array.isArray(messages)) return ''
  const lines = []
  for (const message of messages) {
    if (!isPlainObject(message)) continue
    const text = typeof message.text === 'string' ? message.text.trim() : ''
    if (text === '') continue
    const name = typeof message.nickname === 'string' && message.nickname !== '' ? message.nickname : String(message.userId ?? '')
    lines.push(name !== '' ? '[' + name + '] ' + text : text)
  }
  return lines.join('\n')
}
