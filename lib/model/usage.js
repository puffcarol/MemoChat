/**
 * 用量账本（v0.34.40）：按天累计 token 用量与联网次数，主人问「今天花了多少钱」时现算。
 *
 * 价格取 DeepSeek 官方「模型 & 价格」页（2026-11 抓取）：
 *   deepseek-flash   输入（缓存命中）空闲 0.02 / 高峰 0.04 元每百万
 *                    输入（缓存未命中）空闲 1 / 高峰 2 元每百万
 *                    输出             空闲 4 / 高峰 8 元每百万
 *   Search / Fetch   5 元 / 1000 次成功请求（2026-11-01 00:00 起计费）
 * 高峰时段 = 北京时间工作日（周一至周五，不含法定节假日）9:00–12:00、14:00–18:00，
 * 其余时间（含周末）为空闲时段，空闲价是高峰价的一半。节假日没有单独判断，按工作日算，
 * 结果只会算多、不会算少。
 *
 * 账本只记用量、不记价格：价格改了以后同一份账本重新算出来的金额会跟着变。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { puffBeijingParts } from './puff-policy.js'

/** 默认模型的价格表（元 / 百万 token）；表里没有的模型按 default 算。 */
export const DEEPSEEK_PRICES = {
  'deepseek-flash': {
    peak: { cacheHit: 0.04, cacheMiss: 2, output: 8 },
    offpeak: { cacheHit: 0.02, cacheMiss: 1, output: 4 },
  },
  default: {
    peak: { cacheHit: 0.04, cacheMiss: 2, output: 8 },
    offpeak: { cacheHit: 0.02, cacheMiss: 1, output: 4 },
  },
}

/** 联网：Search / Fetch 都是 5 元 / 1000 次。 */
export const SEARCH_PRICE_PER_CALL = 0.005

/** 别人问花费时的挡话（只有主人能问出数字）。 */
export const COST_OWNER_ONLY_REPLY = '这个只有妈咪能问呀 (˶ᵔ ᵕ ᵔ˶)'

/** 北京时间高峰时段：工作日 9:00–12:00、14:00–18:00。 */
export function isDeepSeekPeakHour(ms = Date.now()) {
  const parts = puffBeijingParts(ms)
  if (parts.weekday === 'Sat' || parts.weekday === 'Sun') return false
  return (parts.hour >= 9 && parts.hour < 12) || (parts.hour >= 14 && parts.hour < 18)
}

/** 北京时间的日期键，例如 2026-11-02。 */
export function usageDayKey(ms = Date.now()) {
  const parts = puffBeijingParts(ms)
  return String(parts.year) + '-' + String(parts.month).padStart(2, '0') + '-' + String(parts.day).padStart(2, '0')
}

function emptyBucket() {
  return { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }
}

/**
 * 一天的账本骨架（v0.34.44）。
 *
 * **只按群记账**：`groups[群号]` 是唯一数据源，`unattributed` 收容确实说不清是哪个群的调用；
 * 总计永远由「各群求和 + unattributed」算出来，不再单独存一份总数——这样总数天然等于
 * 各群之和，不会出现「1.21 ≠ 0.48 + 0.064」的对不上。
 */
export function emptyUsageDay(date) {
  return {
    date: String(date),
    groups: {},
    unattributed: { peak: emptyBucket(), offpeak: emptyBucket(), searchCalls: 0 },
    finalized: false,
    finalizedAt: 0,
    updatedAt: 0,
  }
}

function normalizeBucket(raw) {
  const bucket = emptyBucket()
  if (raw === null || typeof raw !== 'object') return bucket
  for (const key of Object.keys(bucket)) {
    const value = Number(raw[key])
    bucket[key] = Number.isFinite(value) && value > 0 ? value : 0
  }
  return bucket
}

function addBuckets(into, from) {
  for (const key of Object.keys(into)) into[key] += from[key] ?? 0
  return into
}

/**
 * 把一份日志里的 day 字段还原成完整结构（坏字段按 0 处理）。
 *
 * 兼容 v0.34.43 及更早的文件（只有顶层 peak/offpeak 总数 + groups）：
 * 只要有 `groups`，就以 groups 为准、把顶层总数当历史残留忽略——否则旧进程写回去的
 * 那份「含非 QQ 群会话」的总数会一直让总数对不上各群之和。
 */
export function normalizeUsageDay(raw, date) {
  const base = emptyUsageDay(date)
  if (raw === null || typeof raw !== 'object') return base
  const groups = {}
  if (raw.groups !== null && typeof raw.groups === 'object') {
    for (const key of Object.keys(raw.groups)) {
      const item = raw.groups[key]
      if (item === null || typeof item !== 'object') continue
      groups[key] = {
        peak: normalizeBucket(item.peak),
        offpeak: normalizeBucket(item.offpeak),
        searchCalls: Number(item.searchCalls) > 0 ? Number(item.searchCalls) : 0,
        // v0.34.51：当天见过的最大单轮输入 token（input + 缓存命中 + 缓存写入）。
        // 只用于「这个会话已经很大了、该换会话了」的判断与面板展示，不参与计费。
        // v0.34.54：带 contextSessionId——换过会话后旧会话的量不算到新会话头上。
        contextTokens: Number(item.contextTokens) > 0 ? Math.round(Number(item.contextTokens)) : 0,
        contextSessionId: typeof item.contextSessionId === 'string' ? item.contextSessionId : '',
      }
    }
  }
  const dateKey = typeof raw.date === 'string' && raw.date !== '' ? raw.date : date
  const weekend = /^\d{4}-\d{2}-\d{2}$/u.test(String(dateKey)) && [0, 6].includes(new Date(dateKey + 'T12:00:00+08:00').getUTCDay())
  const moveWeekend = item => {
    if (!weekend) return
    addBuckets(item.offpeak, item.peak)
    item.peak = emptyBucket()
  }
  for (const item of Object.values(groups)) moveWeekend(item)
  const hasGroups = Object.keys(groups).length > 0
  let unattributed
  if (raw.unattributed !== null && typeof raw.unattributed === 'object') {
    unattributed = {
      peak: normalizeBucket(raw.unattributed.peak),
      offpeak: normalizeBucket(raw.unattributed.offpeak),
      searchCalls: Number(raw.unattributed.searchCalls) > 0 ? Number(raw.unattributed.searchCalls) : 0,
    }
  } else if (hasGroups) {
    // 旧格式：顶层总数里混着没人认领的调用，直接丢掉，只信 groups。
    unattributed = { peak: emptyBucket(), offpeak: emptyBucket(), searchCalls: 0 }
  } else {
    // 更旧的文件只有总数、没有 groups：整体当作「没归到群」。
    unattributed = {
      peak: normalizeBucket(raw.peak),
      offpeak: normalizeBucket(raw.offpeak),
      searchCalls: Number(raw.searchCalls) > 0 ? Number(raw.searchCalls) : 0,
    }
  }
  moveWeekend(unattributed)
  const total = {
    peak: normalizeBucket(unattributed.peak),
    offpeak: normalizeBucket(unattributed.offpeak),
    searchCalls: Number(unattributed.searchCalls) || 0,
  }
  for (const item of Object.values(groups)) {
    addBuckets(total.peak, item.peak)
    addBuckets(total.offpeak, item.offpeak)
    total.searchCalls += Number(item.searchCalls) || 0
  }
  return {
    date: typeof raw.date === 'string' && raw.date !== '' ? raw.date : base.date,
    peak: total.peak,
    offpeak: total.offpeak,
    searchCalls: total.searchCalls,
    groups,
    unattributed,
    finalized: raw.finalized === true,
    finalizedAt: Number(raw.finalizedAt) > 0 ? Number(raw.finalizedAt) : 0,
    updatedAt: Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : 0,
  }
}

function bucketOfGroup(day, groupId) {
  const key = String(groupId)
  const groups = day.groups ?? {}
  if (groups[key] === undefined) {
    groups[key] = { peak: emptyBucket(), offpeak: emptyBucket(), searchCalls: 0, contextTokens: 0, contextSessionId: '' }
  }
  return groups[key]
}

/**
 * 把一次模型调用的 usage 记到当天的账本上（纯函数，返回新对象）。
 *
 * usage 形如 `{ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens }`；
 * `inputTokens` 是**未命中缓存**的输入，缓存的命中量单独在 cacheReadTokens。
 * **只写进 `groups[群号]`**；没有群号的调用进 `unattributed`，总数由两者求和得出。
 */
export function addUsageToDay(day, usage, at = Date.now(), groupId = '', sessionId = '') {
  const next = normalizeUsageDay(day, usageDayKey(at))
  const input = Number(usage?.inputTokens)
  const cacheRead = Number(usage?.cacheReadTokens)
  const cacheWrite = Number(usage?.cacheWriteTokens)
  const output = Number(usage?.outputTokens)
  const peak = isDeepSeekPeakHour(at)
  const key = String(groupId ?? '').trim()
  const target = key === '' ? next.unattributed : bucketOfGroup(next, key)
  const bucket = peak ? target.peak : target.offpeak
  bucket.calls += 1
  if (Number.isFinite(input) && input > 0) bucket.input += input
  if (Number.isFinite(cacheRead) && cacheRead > 0) bucket.cacheRead += cacheRead
  if (Number.isFinite(cacheWrite) && cacheWrite > 0) bucket.cacheWrite += cacheWrite
  if (Number.isFinite(output) && output > 0) bucket.output += output
  // v0.34.51：记下当天见过的最大单轮上下文，供会话轮换判断（不参与计费）。
  // v0.34.54：连 sessionId 一起记——换过会话之后，旧会话的「最大值」不能被新会话当成自己的。
  if (key !== '') {
    const size = (Number.isFinite(input) ? input : 0)
      + (Number.isFinite(cacheRead) ? cacheRead : 0)
      + (Number.isFinite(cacheWrite) ? cacheWrite : 0)
    const owner = String(sessionId ?? '').trim()
    if (owner !== '' && target.contextSessionId !== owner) {
      // 换会话了：上下文从新会话自己的量重新开始算。
      target.contextSessionId = owner
      target.contextTokens = 0
    }
    if (size > 0 && size > (target.contextTokens ?? 0)) target.contextTokens = Math.round(size)
  }
  next.updatedAt = Number(at) || 0
  return normalizeUsageDay(next, next.date)
}

/** 加一次联网调用（Search / Fetch 各算一次）。 */
export function addSearchToDay(day, at = Date.now(), times = 1, groupId = '') {
  const next = normalizeUsageDay(day, usageDayKey(at))
  const count = Number(times)
  const add = Number.isFinite(count) && count > 0 ? count : 1
  const key = String(groupId ?? '').trim()
  const target = key === '' ? next.unattributed : bucketOfGroup(next, key)
  target.searchCalls += add
  next.updatedAt = Number(at) || 0
  return normalizeUsageDay(next, next.date)
}

/** 取某群当天的用量桶（没有就返回空桶，不改账本）。 */
export function groupUsageOfDay(day, groupId) {
  const normalized = normalizeUsageDay(day, '')
  const item = normalized.groups[String(groupId)]
  if (item === undefined) return { peak: emptyBucket(), offpeak: emptyBucket(), searchCalls: 0, contextTokens: 0 }
  return item
}

function priceOf(model) {
  const key = String(model ?? '').trim()
  if (Object.prototype.hasOwnProperty.call(DEEPSEEK_PRICES, key)) return DEEPSEEK_PRICES[key]
  return DEEPSEEK_PRICES.default
}

function bucketCost(bucket, price) {
  return (bucket.input * price.cacheMiss
    + bucket.cacheRead * price.cacheHit
    + bucket.cacheWrite * price.cacheMiss
    + bucket.output * price.output) / 1000000
}

/** 一段用量（总计或某群）的费用（元）：高峰 + 空闲 token 费用 + 联网次数费用。 */
export function costOfUsage(usage, model = 'deepseek-flash') {
  const price = priceOf(model)
  const peak = usage?.peak ?? emptyBucket()
  const offpeak = usage?.offpeak ?? emptyBucket()
  const searchCalls = Number(usage?.searchCalls) || 0
  return bucketCost(peak, price.peak) + bucketCost(offpeak, price.offpeak) + searchCalls * SEARCH_PRICE_PER_CALL
}

/** 一天的总花费（元）。 */
export function costOfDay(day, model = 'deepseek-flash') {
  return costOfUsage(normalizeUsageDay(day, ''), model)
}

/** 某一个群当天的花费（元）。 */
export function costOfGroupDay(day, groupId, model = 'deepseek-flash') {
  return costOfUsage(groupUsageOfDay(day, groupId), model)
}

/** 一天的总 token（输入 + 缓存 + 输出）。 */
export function tokensOfDay(day) {
  return totalOf(normalizeUsageDay(day, ''))
}

function totalOf(usage) {
  const sum = bucket => bucket.input + bucket.cacheRead + bucket.cacheWrite + bucket.output
  return sum(usage.peak) + sum(usage.offpeak)
}

/** 金额：不到 1 元留三位小数，超过 1 元留两位。 */
export function formatCny(amount) {
  const value = Number(amount)
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value < 1) return value.toFixed(3)
  return value.toFixed(2)
}

function tenThousand(value) {
  const number = Number(value) || 0
  if (number < 10000) return String(Math.round(number))
  return (number / 10000).toFixed(number >= 100000 ? 0 : 1) + ' 万'
}

/**
 * 群名的短写法：OW 群 / test 群 / 前 8 个字。
 */
export function shortGroupName(name) {
  const raw = String(name ?? '').replace(/^QQ群[：:]/u, '').trim()
  if (raw === '') return '本群'
  if (/ow/iu.test(raw)) return 'OW群'
  if (/test/iu.test(raw)) return 'test群'
  return raw.length > 8 ? raw.slice(0, 8) + '…' : raw
}

function normalizeGroupAlias(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/^qq群[：:]/u, '')
    .replace(/[\s（()）·#*_-]/gu, '')
}

/** 一个群名能拿来问的写法：整名 + 里面的英文 / 数字词（ow、demo、test…）。 */
function groupAliases(name) {
  const normalized = normalizeGroupAlias(name)
  const aliases = new Set()
  if (normalized.length >= 2) aliases.add(normalized)
  for (const token of normalized.match(/[a-z0-9]{2,}/gu) ?? []) aliases.add(token)
  return [...aliases]
}

/**
 * 问题里点的是哪个群（v0.34.42）。返回群号字符串，空串 = 没说具体群、问总计。
 *
 * 「本群 / 这个群 / 这里」指当前群；否则用群名 / 群名里的英文词匹配（ow群、test群）。
 */
export function resolveCostGroupId(text, groups = [], currentGroupId = '') {
  const value = String(text ?? '').toLowerCase()
  if (value === '') return ''
  if (/(?:本群|这个群|这群|咱们群|咱群|这里|这儿)/u.test(value)) {
    return currentGroupId === '' || currentGroupId === undefined ? '' : String(currentGroupId)
  }
  for (const group of groups) {
    for (const alias of groupAliases(group?.name)) {
      if (alias !== '' && value.includes(alias)) return String(group.id)
    }
  }
  return ''
}

/**
 * 主人问「今天 / 昨天 / 11 月 1 日花了多少钱」时的回复文案（v0.34.42 分群；v0.34.43 带日期）。
 *
 * - 问总计：`今天一共花了 ¥0.18，53 次模型调用，输入 508 万 / 输出 3462 token`
 *   第二行 `OW群 ¥0.17 · test群 ¥0.009`
 * - 问某个群：`昨天 OW群 花了 ¥1.32，120 次模型调用，输入 800 万 / 输出 9000 token`
 */
export function formatUsageReply(day, options = {}) {
  const normalized = normalizeUsageDay(day, '')
  const model = options.model ?? 'deepseek-flash'
  const groups = Array.isArray(options.groups) ? options.groups : []
  const scopedId = String(options.groupId ?? '').trim()
  const scoped = scopedId !== '' ? groupUsageOfDay(day, scopedId) : null
  const usage = scoped ?? normalized
  const label = typeof options.label === 'string' && options.label !== '' ? options.label : '今天'
  const cost = formatCny(costOfUsage(usage, model))
  const calls = usage.peak.calls + usage.offpeak.calls
  const input = usage.peak.input + usage.offpeak.input
  const cacheRead = usage.peak.cacheRead + usage.offpeak.cacheRead
  const output = usage.peak.output + usage.offpeak.output
  const searchCalls = Number(usage.searchCalls) || 0

  if (calls === 0 && searchCalls === 0) {
    if (scopedId === '') return label === '今天' ? '今天还没花钱呢，一次模型都没调' : label + '没记账呢，那天一次模型都没调'
    return label + ' ' + shortGroupName(options.groupName) + ' 没花钱呢'
  }

  const head = scopedId === ''
    ? label + '一共花了 ¥' + cost
    : label + ' ' + shortGroupName(options.groupName) + ' 花了 ¥' + cost
  const parts = [head]
  if (calls > 0) parts.push(String(calls) + ' 次模型调用')
  if (input + cacheRead > 0) {
    parts.push('输入 ' + tenThousand(input + cacheRead) + ' / 输出 ' + tenThousand(output) + ' token')
  }
  if (searchCalls > 0) parts.push('联网 ' + String(searchCalls) + ' 次')
  const lines = [parts.join('，')]

  // 问总计时补一行按群拆分；只列当天真的花过钱 / 联过网的群。
  if (scopedId === '' && groups.length > 0) {
    const items = []
    for (const group of groups) {
      const item = groupUsageOfDay(day, group.id)
      const used = item.peak.calls + item.offpeak.calls + item.searchCalls
      if (used === 0) continue
      items.push(shortGroupName(group.name) + ' ¥' + formatCny(costOfUsage(item, model)))
    }
    const unattributed = normalized.unattributed
    const otherUsed = unattributed === undefined
      ? 0
      : unattributed.peak.calls + unattributed.offpeak.calls + unattributed.searchCalls
    if (otherUsed > 0) items.push('其他 ¥' + formatCny(costOfUsage(unattributed, model)))
    if (items.length > 0) lines.push(items.join(' · '))
  }
  return lines.join('\n')
}

/**
 * 问题里问的是哪一天（v0.34.43）。
 *
 * 规则：
 * - 今天 / 今日 / 当天 / 现在 → 今天
 * - 昨天 / 昨日 / 昨儿 → 昨天；前天 → 前天；大前天 → 3 天前
 * - `11.1` / `11月1日` / `11/1` / `11-1` → 今年那个日期（今年还没到就用去年）
 * - `1号` / `30号`：号数 ≤ 今天 → 本月；号数 > 今天 → 上个月（用户 2026-11-02 定的规则）
 * - 没写日期 → 今天
 *
 * 返回 `{ key, label, error }`；`error` 为 `'future'`（那天还没到）或 `'invalid'`（没有这一天）。
 */
export function resolveCostDate(text, now = Date.now()) {
  const value = String(text ?? '')
  const todayKey = usageDayKey(now)
  const today = dateFromKey(todayKey)
  const todayNo = today.getUTCDate()
  const todayMonth = today.getUTCMonth() + 1
  const todayYear = today.getUTCFullYear()

  if (/(?:大前天)/u.test(value)) return dayFromOffset(today, -3)
  if (/(?:前天)/u.test(value)) return dayFromOffset(today, -2)
  if (/(?:昨天|昨日|昨儿|昨晚)/u.test(value)) return dayFromOffset(today, -1)
  if (/(?:今天|今日|当天|现在|这半天|今早|今晚)/u.test(value)) return dayFromDate(today, '今天')

  // 11.1 / 11月1日 / 11/1 / 11-1
  const full = value.match(/(\d{1,2})\s*(?:月|[.\-/])\s*(\d{1,2})\s*(?:日|号|天)?/u)
  if (full !== null) {
    const month = Number(full[1])
    const day = Number(full[2])
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      let year = todayYear
      // 今年的这天还没到：差得远（半年以上，比如 1 月问 12.25）按去年算；
      // 只差几天（11 月问 11.20）就老实说还没到。
      const sameYear = dateFromParts(year, month, day)
      if (sameYear > today && sameYear - today > 180 * 86400000) year -= 1
      const candidate = dateFromParts(year, month, day)
      if (Number.isNaN(candidate.getTime())) return { key: '', label: '', error: 'invalid' }
      if (candidate > today) return { key: '', label: '', error: 'future' }
      return dayFromDate(candidate, month + '月' + day + '日', true)
    }
    return { key: '', label: '', error: 'invalid' }
  }

  // 1号 / 30号
  const dayOnly = value.match(/(\d{1,2})\s*(?:号|日)/u)
  if (dayOnly !== null) {
    const day = Number(dayOnly[1])
    if (day < 1 || day > 31) return { key: '', label: '', error: 'invalid' }
    const monthOffset = day <= todayNo ? 0 : -1
    const target = new Date(Date.UTC(todayYear, todayMonth - 1 + monthOffset, day))
    if (target.getUTCDate() !== day) return { key: '', label: '', error: 'invalid' }
    const label = (target.getUTCMonth() + 1) + '月' + day + '日'
    return dayFromDate(target, label, true)
  }

  return dayFromDate(today, '今天')
}

function dateFromKey(key) {
  const [year, month, day] = String(key).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day))
}

function dateFromParts(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return new Date(NaN)
  return date
}

function dayFromOffset(today, offset) {
  const date = new Date(today.getTime() + offset * 86400000)
  const label = offset === -1 ? '昨天' : offset === -2 ? '前天' : '大前天'
  return dayFromDate(date, label)
}

function dayFromDate(date, label, explicit = false) {
  const key = String(date.getUTCFullYear()) + '-'
    + String(date.getUTCMonth() + 1).padStart(2, '0') + '-'
    + String(date.getUTCDate()).padStart(2, '0')
  return { key, label, error: '', explicit }
}

/**
 * 「花了多少钱」类问句判定（v0.34.40；v0.34.43 不再要求写「今天」）。
 *
 * 要求花费词 + 数量词，并排除「花了多少时间 / 打了多少把」这类非金额问法。
 * 没写日期就按今天算（日期由 `resolveCostDate()` 解析）。
 */
export function isCostQuestion(text) {
  const value = String(text ?? '').trim()
  if (value === '') return false
  // 「你刚才说花了多少」这类追问也归到这里，免得模型凭印象乱报数字。
  if (/(?:刚才|刚刚|你刚|上一条)/u.test(value) && /(?:多少|几块|几元)/u.test(value) && /(?:花|钱|费用|成本)/u.test(value)) {
    return true
  }
  if (!/(?:花|花费|消费|成本|费用|开支|花销|账单|账本|用了|用掉|烧)/u.test(value)) return false
  if (!/(?:多少|几块|几元|几毛|啥|什么|几个钱)/u.test(value)) return false
  // 「花了多少时间 / 打了多少把 / 说了多少句」不是问钱。
  return !/(?:时间|分钟|小时|把|局|句|条|次|个|页|字|岁|斤|公里|度)/u.test(value)
}

/** 账本：按天落盘到 `<dir>/<YYYY-MM-DD>.json`，进程重启后接着累加。 */
export function createUsageLedger({ dir, now = Date.now, model = 'deepseek-flash' } = {}) {
  const root = typeof dir === 'string' ? dir : ''
  const cache = new Map()
  let lastWriteAt = 0

  function fileFor(date) {
    return join(root, String(date) + '.json')
  }

  function load(date) {
    if (cache.has(date)) return cache.get(date)
    let day = normalizeUsageDay(emptyUsageDay(date), date)
    try {
      if (root !== '' && existsSync(fileFor(date))) {
        const raw = JSON.parse(readFileSync(fileFor(date), 'utf8'))
        day = normalizeUsageDay(raw, date)
      }
    } catch {
      day = normalizeUsageDay(emptyUsageDay(date), date)
    }
    cache.set(date, day)
    return day
  }

  function save(date, day) {
    if (root === '') return
    try {
      mkdirSync(root, { recursive: true })
      const target = fileFor(date)
      const temp = target + '.tmp'
      writeFileSync(temp, JSON.stringify(day, null, 2), 'utf8')
      renameSync(temp, target)
      lastWriteAt = Date.now()
    } catch {
      // 落盘失败不影响聊天：内存里继续累加，下次写入再试。
    }
  }

  function dayOf(dateKey) {
    const key = String(dateKey ?? '')
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(key)) return null
    if (cache.has(key)) return cache.get(key)
    if (root === '' || !existsSync(fileFor(key))) return null
    return load(key)
  }

  function report(options = {}, at = now()) {
    const dateKey = String(options.dateKey ?? '').trim() || usageDayKey(at)
    const day = dayOf(dateKey)
    const label = typeof options.label === 'string' && options.label !== '' ? options.label : '今天'
    if (day === null) {
      // 今天还没记账文件：按 0 说；更早的日子没有文件就是真的没记账。
      if (dateKey === usageDayKey(at)) return formatUsageReply(emptyUsageDay(dateKey), { ...options, label, model })
      return label + '我还没开始记账呢，那天没有记录'
    }
    return formatUsageReply(day, { ...options, label, model })
  }

  return {
    /** 记一次模型调用的 usage（给了 groupId 就同时记到该群名下；sessionId 用于区分换会话前后的上下文）。 */
    addUsage(usage, at = now(), groupId = '', sessionId = '') {
      const date = usageDayKey(at)
      const next = addUsageToDay(load(date), usage, at, groupId, sessionId)
      cache.set(date, next)
      save(date, next)
      return next
    },
    /** 记一次联网调用。 */
    addSearch(times = 1, at = now(), groupId = '') {
      const date = usageDayKey(at)
      const next = addSearchToDay(load(date), at, times, groupId)
      cache.set(date, next)
      save(date, next)
      return next
    },
    /** 今天的账本。 */
    today(at = now()) {
      return load(usageDayKey(at))
    },
    /** 某一天的账本；`null` = 那天没有账本文件（还没开始记账）。 */
    dayOf,
    /**
     * 某一天的花费文案（v0.34.43）。
     *
     * @param options.dateKey - 哪一天（默认今天）
     * @param options.groupId - 给了就只算这个群；`groupName` 用来显示
     * @param options.groups - 问总计时按群拆分的名单 `[{ id, name }]`
     * @param options.label - 文案里的日期说法（今天 / 昨天 / 11月1日）
     */
    report,
    /**
     * 结账（v0.34.43）：把某一天标成已结账并落盘。
     *
     * 0 点之后调用，用来固定前一天的最终数字；之后就算有迟到的调用
     * （跨分钟才落盘的 usage）也能再改写，所以只是标记，不是冻结。
     */
    finalize(dateKey, at = now()) {
      const key = String(dateKey ?? '')
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(key)) return null
      const day = load(key)
      if (day.finalized === true) return day
      const next = { ...day, finalized: true, finalizedAt: Number(at) || Date.now() }
      cache.set(key, next)
      save(key, next)
      return next
    },
    /** 今天的花费文案。 */
    summary(options = {}, at = now()) {
      return report({ ...options, dateKey: options.dateKey ?? usageDayKey(at) }, at)
    },
    /** 只想看数字时用：今天的总花费（元）；给 groupId 就是那个群的。 */
    todayCost(at = now(), groupId = '') {
      const day = load(usageDayKey(at))
      return groupId === '' ? costOfDay(day, model) : costOfGroupDay(day, groupId, model)
    },
    /** 上次落盘时间（调试 / 面板用）。 */
    get lastWriteAt() {
      return lastWriteAt
    },
  }
}
