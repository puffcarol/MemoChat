import { KAOMOJI_CATEGORIES } from './kaomoji.js'
export const DECORATION_TYPES = Object.freeze(['emoji', 'kaomoji', 'sticker'])
export const DECORATION_LABELS = Object.freeze({ emoji: 'emoji', kaomoji: '颜文字', sticker: '表情包' })
export const DEFAULT_DECORATION_RULE = Object.freeze({ every: 1, minGapMs: 45 * 1000, types: DECORATION_TYPES, })
export const DECORATION_RULES = Object.freeze(
  Object.fromEntries(
    String(process.env.DSH_QQ_DECORATION_GROUPS ?? '')
      .split(',')
      .map(id => id.trim())
      .filter(Boolean)
      .map(id => [id, DEFAULT_DECORATION_RULE])
  )
)
const EMOJI = Object.freeze(['✨', '🌷', '🍰', '🧸', '🫧', '🥰'])
const SOFT_EMOJI = Object.freeze(['🥺', '🫶'])
const SERIOUS_RE = /去世|生病|住院|医院|分手|吵架|自杀|抑郁|伤心|难过|哭|委屈|压力好大|崩溃/u
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u
const EMOJI_TAIL_RE = /(?:[\p{Extended_Pictographic}\uFE0F\u200D\u{1F3FB}-\u{1F3FF}\u20E3]+\s*)$/u
const KAOMOJI_ITEMS = KAOMOJI_CATEGORIES.flatMap((category) => category.items)
const KAOMOJI_BY_LENGTH = [...KAOMOJI_ITEMS].sort((left, right) => right.length - left.length)
export function isDecorated(text) {
  const value = String(text ?? '')
  if (EMOJI_RE.test(value)) return true
  return KAOMOJI_ITEMS.some((item) => value.includes(item))
}
export function pickDecoEmojis(text, { random = Math.random, avoid = [], count = 3 } = {}) {
  const value = String(text ?? '')
  const base = SERIOUS_RE.test(value) ? SOFT_EMOJI : EMOJI
  const blocked = new Set((Array.isArray(avoid) ? avoid : []).map(item => String(item)))
  const filtered = base.filter(item => !blocked.has(item))
  const pool = filtered.length > 0 ? filtered : [...base]
  const copy = [...pool]
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1))
    const swap = copy[index]
    copy[index] = copy[target]
    copy[target] = swap
  }
  return copy.slice(0, Math.min(count, copy.length))
}
export function pickDecoEmoji(text, { random = Math.random, avoid = [] } = {}) {
  return pickDecoEmojis(text, { random, avoid, count: 1 })[0]
}
export function nextDecoType(lastType, types = DECORATION_TYPES) {
  const list = Array.isArray(types) && types.length > 0 ? types : DECORATION_TYPES
  const index = list.indexOf(lastType)
  return index < 0 ? list[0] : list[(index + 1) % list.length]
}
export function createDecorationState() {
  return { count: 0, lastAt: 0, lastType: '', lastValue: '', history: [] }
}
export function recordDecoration(state, kind, value, at = 0) {
  if (state === null || typeof state !== 'object') return
  const when = Number(at) || 0
  if (when > 0) state.lastAt = when
  state.lastType = String(kind ?? '')
  state.lastValue = String(value ?? '')
  const history = Array.isArray(state.history) ? state.history : []
  state.history = [
    ...history.filter(item => !(item.kind === kind && item.value === value)),
    { kind, value },
  ].slice(-8)
}
export function recentDecorations(state, count = 3) {
  const history = Array.isArray(state?.history) ? state.history : []
  return history.slice(-Math.max(0, count))
}
export function avoidedDecorations(state, kind) {
  const history = Array.isArray(state?.history) ? state.history : []
  return history.filter(item => item.kind === kind).map(item => item.value)
}
export function takeTrailingDecoration(value) {
  const text = String(value ?? '')
  if (text === '') return { text, kind: '', value: '' }
  for (const item of KAOMOJI_BY_LENGTH) {
    if (!text.endsWith(item)) continue
    const stripped = text.slice(0, text.length - item.length).trimEnd()
    if (stripped !== '') return { text: stripped, kind: 'kaomoji', value: item }
  }
  const emoji = text.match(EMOJI_TAIL_RE)
  if (emoji !== null && emoji.index > 0) {
    const stripped = text.slice(0, emoji.index).trimEnd()
    if (stripped !== '') return { text: stripped, kind: 'emoji', value: emoji[0].trim() }
  }
  return { text, kind: '', value: '' }
}
export function takeTrailingDecorations(value) {
  let text = String(value ?? '')
  const decorations = []
  while (text !== '') {
    const item = takeTrailingDecoration(text)
    if (item.kind === '') break
    decorations.unshift({ kind: item.kind, value: item.value })
    text = item.text
  }
  return { text, decorations }
}
export function decorationRuleFor(groupId) {
  const key = String(groupId)
  if (DECORATION_RULES[key]) return DECORATION_RULES[key]
  const envGroups = String(process.env.DSH_QQ_DECORATION_GROUPS ?? '').split(',').map(s => s.trim()).filter(Boolean)
  return envGroups.includes(key) ? DEFAULT_DECORATION_RULE : null
}
export function isOwGroup(groupId) { return decorationRuleFor(groupId) !== null }
