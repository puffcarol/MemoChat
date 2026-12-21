export const DEFAULT_ROTATE = Object.freeze({
  enabled: true,
  hours: Object.freeze([6, 12, 18, 24]),
  groupHours: Object.freeze({}),
  idleMs: 10 * 60 * 1000,
  handoffChars: 1000,
})
export const HANDOFF_FILE_NAME = 'handoff'
export function handoffFileName(groupId) {
  const key = String(groupId ?? '').trim()
  return key === '' ? HANDOFF_FILE_NAME + '.md' : HANDOFF_FILE_NAME + '-' + key + '.md'
}
function positiveNumber(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : fallback
}
export function normalizeRotateConfig(raw) {
  const input = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const groupHours = Object.fromEntries(Object.entries(DEFAULT_ROTATE.groupHours).map(([key, hours]) => [key, [...hours]]))
  if (input.groupHours && typeof input.groupHours === 'object' && !Array.isArray(input.groupHours)) {
    for (const [key, hours] of Object.entries(input.groupHours)) {
      if (/^\d+$/.test(key) && Array.isArray(hours) && hours.length > 0 && hours.every(hour => Number.isInteger(hour) && hour >= 1 && hour <= 24)) {
        groupHours[key] = [...new Set(hours)].sort((a, b) => a - b)
      }
    }
  }
  return {
    groupHours,
    enabled: input.enabled === undefined ? DEFAULT_ROTATE.enabled : input.enabled === true,
    hours: Array.isArray(input.hours) && input.hours.length > 0 && input.hours.every(hour => Number.isInteger(hour) && hour >= 1 && hour <= 24)
      ? [...new Set(input.hours)].sort((a, b) => a - b) : [...DEFAULT_ROTATE.hours],
    idleMs: Math.round(Math.min(Math.max(positiveNumber(input.idleMs, DEFAULT_ROTATE.idleMs), 30 * 1000), 24 * 60 * 60 * 1000)),
    handoffChars: Math.round(Math.min(Math.max(positiveNumber(input.handoffChars, DEFAULT_ROTATE.handoffChars), 120), 2000)),
  }
}
export function rotateConfigForGroup(raw, groupId) {
  const config = normalizeRotateConfig(raw)
  return { ...config, hours: config.groupHours[String(groupId)] ?? config.hours }
}
export function rotationBoundary(now, hours = DEFAULT_ROTATE.hours) {
  const day = Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000
  return Math.max(...[-1, 0].flatMap(offset => hours.map(hour => day + offset * 86400000 + hour * 3600000 + 60000)).filter(at => at <= now))
}
export function rotationReason({ stats, now = Date.now(), config = DEFAULT_ROTATE } = {}) {
  const conf = normalizeRotateConfig(config)
  return conf.enabled && Number.isFinite(stats?.startedAt) && stats.startedAt < rotationBoundary(now, conf.hours) ? 'schedule' : ''
}
export function shouldRotate({ stats, now = Date.now(), config = DEFAULT_ROTATE, busy = false } = {}) {
  const conf = normalizeRotateConfig(config)
  const reason = rotationReason({ stats, now, config: conf })
  const idle = now - (Number(stats?.lastActivityAt) || Number(stats?.startedAt) || now) >= conf.idleMs
  return { rotate: reason !== '' && !busy && idle, reason, hard: false }
}
export function formatWindow(from, to) {
  const start = new Date(Number(from) || 0)
  const end = new Date(Number(to) || 0)
  const pad = (value) => String(value).padStart(2, '0')
  const day = (date) => date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
  const clock = (date) => pad(date.getHours()) + ':' + pad(date.getMinutes())
  if (day(start) === day(end)) return day(start) + ' ' + clock(start) + '–' + clock(end)
  return day(start) + ' ' + clock(start) + '–' + day(end) + ' ' + clock(end)
}
export function buildHandoffPrompt({ groupName = '', from, to, maxChars = DEFAULT_ROTATE.handoffChars, previous = '' } = {}) {
  const name = typeof groupName === 'string' && groupName.trim() !== '' ? groupName.trim() : '本群'
  const window = formatWindow(from, to)
  const cap = Math.max(120, Math.round(Number(maxChars) || DEFAULT_ROTATE.handoffChars))
  const floorChars = Math.max(120, Math.min(700, Math.floor(cap * 0.7)))
  const lines = [
    '[内部任务：会话交接。这一轮不要回群里、不要带表情 / 拉黑 / 跳过标记，只输出交接条正文。]',
    '你即将被换成一个新会话，新会话不记得这段时间的聊天。请把 ' + name + ' 在 ' + window + ' 发生的事，压成一条给「下一个你」看的交接条：目标 ' + String(floorChars) + '–' + String(cap) + ' 字，别写成一两句。',
    '固定按这七行写，每行短句，没有内容就写「无」：',
    '- 事件：这段时间主要聊了什么、做了什么（按时间顺序，一段一句）',
    '- 称呼与关系：谁被怎么叫、称呼变过没有、谁跟谁在闹',
    '- 人物近况：今晚谁讲了重要的事（感情 / 家里 / 学业工作 / 身体），一句说清结论，不要写成长故事',
    '- 没接完：还有谁的话没回、未完成约定（谁/做什么/何时）与待跟进；已完成要标出',
    '- 梗：这段时间新出 / 又在用的梗，一句说清来源',
    '- 基调：群里气氛偏什么（热闹 / 冷清 / 火气大 / 在安慰谁）',
    '- 别踩的线：谁今晚情绪不好、什么事别拿来开玩笑、什么话题要轻轻带过',
    '优先保留人物QQ/称呼、确切日期、约定与新进展；沿用上一段的事情标记「延续」，不要把旧事写成新发生。稳定信息注明来源与待核实状态。',
    '只写这七行，不要客套、不要复述原话、不要写「我记住了」这类话；不确定的宁可不写。',
    '涉及别人的私事只记「能让她接得上话」的程度：不写细节、不写评价、不写成段子。',
  ]
  if (typeof previous === 'string' && previous.trim() !== '') {
    lines.push('[上一份交接条（更早的事，可参考但不要重复）]')
    lines.push(previous.trim())
  }
  return lines.join('\n')
}
function cleanHandoffLines(text) {
  const out = []
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.replace(/\r/gu, '').trim()
    if (line === '') continue
    if (/^【.*】$/u.test(line)) continue
    if (/\[\[\s*(?:跳过|表情|拉黑)[^\]]*\]\]/u.test(line)) continue
    out.push(line)
  }
  return out
}
export function sanitizeHandoff(text, maxChars = DEFAULT_ROTATE.handoffChars) {
  const limit = Math.max(60, Number(maxChars) || DEFAULT_ROTATE.handoffChars)
  const lines = cleanHandoffLines(text)
  const seen = new Set()
  const kept = []
  for (const line of lines) {
    const key = line.replace(/\s+/gu, '')
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    kept.push(line)
  }
  let joined = kept.join('\n').trim()
  if (Array.from(joined).length <= limit) return joined
  const chars = Array.from(joined)
  const cut = chars.slice(0, limit).join('')
  const lastStop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('；'), cut.lastIndexOf('\n'))
  const trimmed = lastStop >= Math.floor(limit * 0.6)
    ? cut.slice(0, lastStop + 1)
    : cut.replace(/[，、；：,;:\s]+$/u, '') + '…'
  return trimmed.trim()
}
export function buildFallbackHandoff(records, { from, to, maxChars = DEFAULT_ROTATE.handoffChars, maxLines = 30 } = {}) {
  const list = Array.isArray(records) ? records.filter((item) => item !== null && typeof item === 'object') : []
  const limit = Math.max(60, Number(maxChars) || DEFAULT_ROTATE.handoffChars)
  const speakers = new Map()
  for (const item of list) {
    const name = String(item.card ?? '').trim() !== '' ? String(item.card).trim() : String(item.nickname ?? '').trim()
    if (name === '' || item.role === 'bot') continue
    speakers.set(name, (speakers.get(name) ?? 0) + 1)
  }
  const top = [...speakers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, count]) => name + '(' + String(count) + ')')
  const lines = []
  lines.push('- 事件：' + formatWindow(from, to) + ' 共 ' + String(list.length) + ' 条消息（摘要生成失败，以下为机械兜底）')
  if (top.length > 0) lines.push('- 称呼与关系：活跃 ' + top.join('、'))
  const recent = list.slice(-Math.max(1, Number(maxLines) || 30))
  if (recent.length > 0) {
    lines.push('- 没接完（最近原话）：')
    for (const item of recent) {
      const name = String(item.card ?? '').trim() !== '' ? String(item.card).trim() : String(item.nickname ?? '').trim()
      if (item.role === 'bot' || name === '') continue
      const text = String(item.text ?? '').replace(/\s+/gu, ' ').trim()
      if (text === '') continue
      const clock = new Date(Number(item.time) || 0)
      const pad = (value) => String(value).padStart(2, '0')
      lines.push('  ' + pad(clock.getHours()) + ':' + pad(clock.getMinutes()) + ' ' + name + '：' + Array.from(text).slice(0, 60).join(''))
    }
  }
  let joined = lines.join('\n')
  if (Array.from(joined).length > limit) joined = Array.from(joined).slice(0, limit).join('')
  return joined.trim()
}
export function formatHandoffNote({ from, to, text } = {}) {
  const body = typeof text === 'string' ? text.trim() : ''
  if (body === '') return ''
  return [
    '[上一个会话的交接条（' + formatWindow(from, to) + '，已被压缩，只作参考不要复述）]',
    body,
    '[交接条只补连续性：具体原话以聊天记录为准，忘了的就说不记得，不要照着交接条编细节。]',
  ].join('\n')
}
