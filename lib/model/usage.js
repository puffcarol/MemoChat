import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { puffBeijingParts } from './puff-policy.js'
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
export const SEARCH_PRICE_PER_CALL = 0.005
export const COST_OWNER_ONLY_REPLY = '这个只有妈咪能问呀 (˶ᵔ ᵕ ᵔ˶)'
export function isDeepSeekPeakHour(ms = Date.now()) {
  const parts = puffBeijingParts(ms)
  if (parts.weekday === 'Sat' || parts.weekday === 'Sun') return false
  return (parts.hour >= 9 && parts.hour < 12) || (parts.hour >= 14 && parts.hour < 18)
}
export function usageDayKey(ms = Date.now()) {
  const parts = puffBeijingParts(ms)
  return String(parts.year) + '-' + String(parts.month).padStart(2, '0') + '-' + String(parts.day).padStart(2, '0')
}
function emptyBucket() {
  return { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }
}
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
    unattributed = { peak: emptyBucket(), offpeak: emptyBucket(), searchCalls: 0 }
  } else {
    unattributed = { peak: normalizeBucket(raw.peak), offpeak: normalizeBucket(raw.offpeak), searchCalls: Number(raw.searchCalls) > 0 ? Number(raw.searchCalls) : 0, }
  }
  moveWeekend(unattributed)
  const total = { peak: normalizeBucket(unattributed.peak), offpeak: normalizeBucket(unattributed.offpeak), searchCalls: Number(unattributed.searchCalls) || 0, }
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
  if (key !== '') {
    const size = (Number.isFinite(input) ? input : 0)
      + (Number.isFinite(cacheRead) ? cacheRead : 0)
      + (Number.isFinite(cacheWrite) ? cacheWrite : 0)
    const owner = String(sessionId ?? '').trim()
    if (owner !== '' && target.contextSessionId !== owner) {
      target.contextSessionId = owner
      target.contextTokens = 0
    }
    if (size > 0 && size > (target.contextTokens ?? 0)) target.contextTokens = Math.round(size)
  }
  next.updatedAt = Number(at) || 0
  return normalizeUsageDay(next, next.date)
}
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
export function costOfUsage(usage, model = 'deepseek-flash') {
  const price = priceOf(model)
  const peak = usage?.peak ?? emptyBucket()
  const offpeak = usage?.offpeak ?? emptyBucket()
  const searchCalls = Number(usage?.searchCalls) || 0
  return bucketCost(peak, price.peak) + bucketCost(offpeak, price.offpeak) + searchCalls * SEARCH_PRICE_PER_CALL
}
export function costOfDay(day, model = 'deepseek-flash') { return costOfUsage(normalizeUsageDay(day, ''), model) }
export function costOfGroupDay(day, groupId, model = 'deepseek-flash') { return costOfUsage(groupUsageOfDay(day, groupId), model) }
function totalOf(usage) {
  const sum = bucket => bucket.input + bucket.cacheRead + bucket.cacheWrite + bucket.output
  return sum(usage.peak) + sum(usage.offpeak)
}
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
function groupAliases(name) {
  const normalized = normalizeGroupAlias(name)
  const aliases = new Set()
  if (normalized.length >= 2) aliases.add(normalized)
  for (const token of normalized.match(/[a-z0-9]{2,}/gu) ?? []) aliases.add(token)
  return [...aliases]
}
export function resolveCostGroupId(text, groups = [], currentGroupId = '') {
  const value = String(text ?? '').toLowerCase()
  if (value === '') return ''
  if (/(?:本群|这个群|这群|咱们群|咱群|这里|这儿)/u.test(value)) { return currentGroupId === '' || currentGroupId === undefined ? '' : String(currentGroupId) }
  for (const group of groups) {
    for (const alias of groupAliases(group?.name)) { if (alias !== '' && value.includes(alias)) return String(group.id) }
  }
  return ''
}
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
  if (input + cacheRead > 0) { parts.push('输入 ' + tenThousand(input + cacheRead) + ' / 输出 ' + tenThousand(output) + ' token') }
  if (searchCalls > 0) parts.push('联网 ' + String(searchCalls) + ' 次')
  const lines = [parts.join('，')]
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
  const full = value.match(/(\d{1,2})\s*(?:月|[.\-/])\s*(\d{1,2})\s*(?:日|号|天)?/u)
  if (full !== null) {
    const month = Number(full[1])
    const day = Number(full[2])
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      let year = todayYear
      const sameYear = dateFromParts(year, month, day)
      if (sameYear > today && sameYear - today > 180 * 86400000) year -= 1
      const candidate = dateFromParts(year, month, day)
      if (Number.isNaN(candidate.getTime())) return { key: '', label: '', error: 'invalid' }
      if (candidate > today) return { key: '', label: '', error: 'future' }
      return dayFromDate(candidate, month + '月' + day + '日', true)
    }
    return { key: '', label: '', error: 'invalid' }
  }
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
export function isCostQuestion(text) {
  const value = String(text ?? '').trim()
  if (value === '') return false
  if (/(?:刚才|刚刚|你刚|上一条)/u.test(value) && /(?:多少|几块|几元)/u.test(value) && /(?:花|钱|费用|成本)/u.test(value)) { return true }
  if (!/(?:花|花费|消费|成本|费用|开支|花销|账单|账本|用了|用掉|烧)/u.test(value)) return false
  if (!/(?:多少|几块|几元|几毛|啥|什么|几个钱)/u.test(value)) return false
  return !/(?:时间|分钟|小时|把|局|句|条|次|个|页|字|岁|斤|公里|度)/u.test(value)
}
export function createUsageLedger({ dir, now = Date.now, model = 'deepseek-flash' } = {}) {
  const root = typeof dir === 'string' ? dir : ''
  const cache = new Map()
  let lastWriteAt = 0
  function fileFor(date) { return join(root, String(date) + '.json') }
  function load(date) {
    if (cache.has(date)) return cache.get(date)
    let day = normalizeUsageDay(emptyUsageDay(date), date)
    try {
      if (root !== '' && existsSync(fileFor(date))) {
        const raw = JSON.parse(readFileSync(fileFor(date), 'utf8'))
        day = normalizeUsageDay(raw, date)
      }
    } catch { day = normalizeUsageDay(emptyUsageDay(date), date) }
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
      if (dateKey === usageDayKey(at)) return formatUsageReply(emptyUsageDay(dateKey), { ...options, label, model })
      return label + '我还没开始记账呢，那天没有记录'
    }
    return formatUsageReply(day, { ...options, label, model })
  }
  return {
    addUsage(usage, at = now(), groupId = '', sessionId = '') {
      const date = usageDayKey(at)
      const next = addUsageToDay(load(date), usage, at, groupId, sessionId)
      cache.set(date, next)
      save(date, next)
      return next
    },
    addSearch(times = 1, at = now(), groupId = '') {
      const date = usageDayKey(at)
      const next = addSearchToDay(load(date), at, times, groupId)
      cache.set(date, next)
      save(date, next)
      return next
    },
    today(at = now()) { return load(usageDayKey(at)) },
    dayOf,
    report,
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
    summary(options = {}, at = now()) {
      return report({ ...options, dateKey: options.dateKey ?? usageDayKey(at) }, at)
    },
    todayCost(at = now(), groupId = '') {
      const day = load(usageDayKey(at))
      return groupId === '' ? costOfDay(day, model) : costOfGroupDay(day, groupId, model)
    },
    get lastWriteAt() { return lastWriteAt },
  }
}
