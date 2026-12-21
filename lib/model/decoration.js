/**
 * 群装饰节奏（v0.34.15；v0.34.21 由宿主强制轮换）。
 *
 * OW 群里按最小间隔给回复补一个 emoji / 颜文字 / 表情包。模型自己带了装饰也走同一套
 * 记账：上一轮用了 emoji，这一轮就换颜文字 / 表情包；同一个 emoji、同一种类型连着用，
 * 或距上次装饰不到 `minGapMs`，都由宿主剥掉重补。表情包受原有同群 6 分钟贴纸冷却限制，
 * 冷却中降级成 emoji。
 *
 * 规则按群号配置；可通过环境变量 `DSH_QQ_DECORATION_GROUPS`（逗号分隔群号）启用，默认为空。
 */

import { KAOMOJI_CATEGORIES } from './kaomoji.js'

/** 装饰类型轮换顺序：emoji → 颜文字 → 表情包 → emoji。 */
export const DECORATION_TYPES = Object.freeze(['emoji', 'kaomoji', 'sticker'])

/** 给 prompt / 日志看的类型名。 */
export const DECORATION_LABELS = Object.freeze({ emoji: 'emoji', kaomoji: '颜文字', sticker: '表情包' })

export const DEFAULT_DECORATION_RULE = Object.freeze({
  every: 1,
  minGapMs: 45 * 1000,
  types: DECORATION_TYPES,
})

/** `every` = 每几条回复参与一次；`minGapMs` = 两次装饰的最小间隔。 */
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
/**
 * 句尾 emoji 片段：Extended_Pictographic 覆盖 ☠️ / ✨ / 🥺 等，再带上变体选择符、
 * ZWJ、肤色修饰和键帽组合。只用来剥句尾装饰，正文中间的 emoji 不动。
 */
const EMOJI_TAIL_RE = /(?:[\p{Extended_Pictographic}\uFE0F\u200D\u{1F3FB}-\u{1F3FF}\u20E3]+\s*)$/u
const KAOMOJI_ITEMS = KAOMOJI_CATEGORIES.flatMap((category) => category.items)
const KAOMOJI_BY_LENGTH = [...KAOMOJI_ITEMS].sort((left, right) => right.length - left.length)

/** 回复里是否已经有 emoji / 颜文字（避免宿主重复加）。 */
export function isDecorated(text) {
  const value = String(text ?? '')
  if (EMOJI_RE.test(value)) return true
  return KAOMOJI_ITEMS.some((item) => value.includes(item))
}

/** 按语气选一组温和 emoji；严肃话题只用安抚类，并避开最近用过的。 */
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

/** 按语气选一个温和 emoji；严肃话题只用安抚类。 */
export function pickDecoEmoji(text, { random = Math.random, avoid = [] } = {}) {
  return pickDecoEmojis(text, { random, avoid, count: 1 })[0]
}

/** 下一个该用的装饰类型：没记录时从 emoji 开始，之后按 types 顺序轮换。 */
export function nextDecoType(lastType, types = DECORATION_TYPES) {
  const list = Array.isArray(types) && types.length > 0 ? types : DECORATION_TYPES
  const index = list.indexOf(lastType)
  return index < 0 ? list[0] : list[(index + 1) % list.length]
}

/** 每群一份的装饰记账：最后一次时间 / 类型 / 值，以及最近用过的装饰。 */
export function createDecorationState() {
  return { count: 0, lastAt: 0, lastType: '', lastValue: '', history: [] }
}

/** 记一次实际发出的装饰（模型自己带的也算），供下一轮轮换和去重。 */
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

/** 最近用过的装饰（新的在后）。 */
export function recentDecorations(state, count = 3) {
  const history = Array.isArray(state?.history) ? state.history : []
  return history.slice(-Math.max(0, count))
}

/** 某一类最近用过的值，用于避开重复。 */
export function avoidedDecorations(state, kind) {
  const history = Array.isArray(state?.history) ? state.history : []
  return history.filter(item => item.kind === kind).map(item => item.value)
}

/**
 * 剥掉句尾一个 emoji / 颜文字装饰；正文只有装饰本身时不剥（返回空 kind）。
 * @returns {{ text: string, kind: string, value: string }}
 */
export function takeTrailingDecoration(value) {
  const text = String(value ?? '')
  if (text === '') return { text, kind: '', value: '' }
  // 颜文字优先：`( ˘ ³˘)♥` 这类条目本身以 ♥ 结尾，先按整条颜文字剥，避免只剩半截。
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

/** 连续剥掉句尾的所有 emoji / 颜文字，返回正文与按原顺序排列的装饰。 */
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

/** 该群是否配置了装饰节奏。 */
export function decorationRuleFor(groupId) {
  const key = String(groupId)
  if (DECORATION_RULES[key]) return DECORATION_RULES[key]
  const envGroups = String(process.env.DSH_QQ_DECORATION_GROUPS ?? '').split(',').map(s => s.trim()).filter(Boolean)
  return envGroups.includes(key) ? DEFAULT_DECORATION_RULE : null
}

/** 是否是配置了装饰/长度策略的群。 */
export function isOwGroup(groupId) {
  return decorationRuleFor(groupId) !== null
}
