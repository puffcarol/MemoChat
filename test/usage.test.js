/**
 * 花费账本单测（v0.34.40）：问句判定、峰谷价格、按天累加与跨天重置。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  COST_OWNER_ONLY_REPLY,
  DEEPSEEK_PRICES,
  SEARCH_PRICE_PER_CALL,
  addUsageToDay,
  costOfDay,
  costOfGroupDay,
  createUsageLedger,
  emptyUsageDay,
  formatCny,
  formatUsageReply,
  groupUsageOfDay,
  isCostQuestion,
  isDeepSeekPeakHour,
  resolveCostGroupId,
  shortGroupName,
  usageDayKey,
  resolveCostDate,
  normalizeUsageDay,
} from '../lib/model/usage.js'

test('花费问句判定（v0.34.40；v0.34.43 不再要求写「今天」）', () => {
  for (const text of [
    '今天花了多少钱',
    '芋圆 今天花了多少钱',
    '今天花了多少',
    '今天的成本是多少',
    '芋圆，今天用掉多少钱了',
    '今天消费多少',
    '今天烧了多少钱呀',
    '今日开支多少',
    '昨天ow群花了多少', // v0.34.43：带日期也不要求「今天」
    '昨天花了多少',
    '1号花了多少钱',
    '11.1花了多少',
    '花了多少钱',
    '你刚才说花了多少',
  ]) assert.equal(isCostQuestion(text), true, text)
  for (const text of [
    '今天花了多少时间',
    '今天打了多少把',
    '今天说了多少句',
    '今天天气怎么样',
    '今天吃了多少',
    '这个皮肤多少钱',
  ]) assert.equal(isCostQuestion(text), false, text)
  assert.equal(isCostQuestion(''), false)
})

test('峰谷时段按北京时间（v0.34.40）', () => {
  assert.equal(isDeepSeekPeakHour(Date.parse('2026-10-30T09:00:00+08:00')), true, '周五 9 点高峰')
  assert.equal(isDeepSeekPeakHour(Date.parse('2026-10-30T11:59:00+08:00')), true)
  assert.equal(isDeepSeekPeakHour(Date.parse('2026-10-30T12:00:00+08:00')), false, '午休空闲')
  assert.equal(isDeepSeekPeakHour(Date.parse('2026-10-30T14:00:00+08:00')), true, '周五下午高峰')
  assert.equal(isDeepSeekPeakHour(Date.parse('2026-10-30T18:00:00+08:00')), false, '18 点后空闲')
  assert.equal(isDeepSeekPeakHour(Date.parse('2026-10-31T10:00:00+08:00')), false, '周六全天空闲')
  assert.equal(usageDayKey(Date.parse('2026-11-02T00:30:00+08:00')), '2026-11-02')
  assert.equal(usageDayKey(Date.parse('2026-11-01T16:30:00Z')), '2026-11-02', 'UTC 跨日按北京时间算')
})

test('deepseek-flash 价格：高峰是空闲的两倍（v0.34.40）', () => {
  const price = DEEPSEEK_PRICES['deepseek-flash']
  assert.equal(price.offpeak.cacheHit, 0.02)
  assert.equal(price.offpeak.cacheMiss, 1)
  assert.equal(price.offpeak.output, 4)
  assert.equal(price.peak.cacheHit, price.offpeak.cacheHit * 2)
  assert.equal(price.peak.cacheMiss, price.offpeak.cacheMiss * 2)
  assert.equal(price.peak.output, price.offpeak.output * 2)
  assert.equal(SEARCH_PRICE_PER_CALL, 0.005)
  // 空闲：10 万未命中输入 + 2.5 万输出 = 0.1 + 0.1 = 0.2 元
  const offpeak = addUsageToDay(emptyUsageDay('2026-11-02'), { inputTokens: 100000, outputTokens: 25000 }, Date.parse('2026-11-02T01:00:00+08:00'))
  assert.equal(costOfDay(offpeak).toFixed(3), '0.200')
  // 高峰同量翻倍 = 0.4 元
  const peak = addUsageToDay(emptyUsageDay('2026-11-02'), { inputTokens: 100000, outputTokens: 25000 }, Date.parse('2026-11-02T10:00:00+08:00'))
  assert.equal(costOfDay(peak).toFixed(3), '0.400')
  // 缓存命中走便宜价：100 万命中 = 0.02 元（空闲）
  const cached = addUsageToDay(emptyUsageDay('2026-11-02'), { inputTokens: 0, cacheReadTokens: 1000000, outputTokens: 0 }, Date.parse('2026-11-02T01:00:00+08:00'))
  assert.equal(costOfDay(cached).toFixed(3), '0.020')
})

test('金额文案：不到 1 元留三位，超过 1 元留两位（v0.34.40）', () => {
  assert.equal(formatCny(0), '0')
  assert.equal(formatCny(0.0123), '0.012')
  assert.equal(formatCny(1.234), '1.23')
  assert.equal(formatCny(12.3456), '12.35')
})

test('账本按天累加、跨天重置、重启后接着算（v0.34.40）', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-qq-relay-usage-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let clock = Date.parse('2026-11-02T01:00:00+08:00')
  const ledger = createUsageLedger({ dir, now: () => clock })
  ledger.addUsage({ inputTokens: 1000, cacheReadTokens: 2000, outputTokens: 500 }, clock)
  ledger.addUsage({ inputTokens: 1000, cacheReadTokens: 2000, outputTokens: 500 }, clock)
  ledger.addSearch(3, clock)
  const today = ledger.today()
  assert.equal(today.offpeak.calls, 2)
  assert.equal(today.offpeak.input, 2000)
  assert.equal(today.offpeak.cacheRead, 4000)
  assert.equal(today.offpeak.output, 1000)
  assert.equal(today.searchCalls, 3)
  assert.match(ledger.summary(), /^今天一共花了 ¥0\.\d+/)
  assert.match(ledger.summary(), /2 次模型调用/)
  assert.match(ledger.summary(), /联网 3 次/)
  // 落盘后换一个进程（新 ledger）还能读回来（没群号的调用落在 unattributed）
  const raw = JSON.parse(readFileSync(join(dir, '2026-11-02.json'), 'utf8'))
  assert.equal(raw.unattributed.offpeak.calls, 2)
  const reopened = createUsageLedger({ dir, now: () => clock })
  assert.equal(reopened.today().offpeak.calls, 2)
  // 跨天：第二天从 0 开始
  clock = Date.parse('2026-11-03T01:00:00+08:00')
  assert.equal(reopened.today().offpeak.calls, 0)
  assert.match(reopened.summary(), /还没花钱/)
})

test('空账本文案与挡话文案（v0.34.40）', () => {
  assert.equal(formatUsageReply(emptyUsageDay('2026-11-02')), '今天还没花钱呢，一次模型都没调')
  assert.match(COST_OWNER_ONLY_REPLY, /妈咪/)
  assert.doesNotMatch(COST_OWNER_ONLY_REPLY, /¥|元/)
})

test('日期解析：今天 / 昨天 / 几号 / 11.1（v0.34.43）', () => {
  const now = Date.parse('2026-11-02T12:00:00+08:00')
  assert.deepEqual(
    [resolveCostDate('今天花了多少', now).key, resolveCostDate('今天花了多少', now).label],
    ['2026-11-02', '今天'],
  )
  assert.equal(resolveCostDate('昨天ow群花了多少', now).key, '2026-11-01')
  assert.equal(resolveCostDate('昨天ow群花了多少', now).label, '昨天')
  assert.equal(resolveCostDate('前天花了多少', now).key, '2026-10-31')
  // 号数 ≤ 今天 → 本月；> 今天 → 上个月（用户 2026-11-02 定的规则）
  assert.equal(resolveCostDate('1号花了多少', now).key, '2026-11-01')
  assert.equal(resolveCostDate('2号花了多少', now).key, '2026-11-02')
  assert.equal(resolveCostDate('30号花了多少', now).key, '2026-10-30')
  assert.equal(resolveCostDate('30号花了多少', now).label, '10月30日')
  // 31 号当天问 31 号 → 本月
  const endOfMonth = Date.parse('2026-10-31T20:00:00+08:00')
  assert.equal(resolveCostDate('31号花了多少', endOfMonth).key, '2026-10-31')
  // 显式日期
  assert.equal(resolveCostDate('11.1 花了多少', now).key, '2026-11-01')
  assert.equal(resolveCostDate('11月1日花了多少', now).key, '2026-11-01')
  assert.equal(resolveCostDate('10/31 花了多少', now).key, '2026-10-31')
  assert.equal(resolveCostDate('11.1走了多远', now).label, '11月1日')
  // 未来 / 不存在的日期
  assert.equal(resolveCostDate('11.20花了多少', now).error, 'future')
  assert.equal(resolveCostDate('2月30日花了多少', now).error, 'invalid')
  assert.equal(resolveCostDate('35号花了多少', now).error, 'invalid')
  // 没写日期 → 今天
  assert.equal(resolveCostDate('花了多少钱', now).key, '2026-11-02')
  // 跨月「昨天」：11 月 1 日问昨天 = 10 月 31 日
  const firstDay = Date.parse('2026-11-01T09:00:00+08:00')
  assert.equal(resolveCostDate('昨天花了多少', firstDay).key, '2026-10-31')
})

test('账本按群拆分（v0.34.42）', () => {
  const at = Date.parse('2026-11-02T01:00:00+08:00')
  let day = emptyUsageDay('2026-11-02')
  day = addUsageToDay(day, { inputTokens: 100000, outputTokens: 25000 }, at, '200000001')
  day = addUsageToDay(day, { inputTokens: 10000, outputTokens: 0 }, at, '200000002')
  day = addUsageToDay(day, { inputTokens: 1000, outputTokens: 0 }, at) // 没归属的只进总计
  const ow = groupUsageOfDay(day, '200000001')
  assert.equal(ow.offpeak.calls, 1)
  assert.equal(costOfGroupDay(day, '200000001').toFixed(3), '0.200')
  assert.equal(costOfGroupDay(day, '200000002').toFixed(3), '0.010')
  assert.equal(costOfDay(day).toFixed(3), '0.211', '总计含未归属的一千输入')
  assert.equal(costOfGroupDay(day, '999').toFixed(3), '0.000')

  const groups = [
    { id: '200000001', name: 'QQ群：OW交流群' },
    { id: '200000002', name: 'QQ群：test群' },
  ]
  assert.match(
    formatUsageReply(day, { groups }),
    /今天一共花了 ¥0\.211/,
  )
  const total = formatUsageReply(day, { groups })
  assert.match(total, /OW群 ¥0\.200/)
  assert.match(total, /test群 ¥0\.010/)
  const onlyOw = formatUsageReply(day, { groups, groupId: '200000001', groupName: groups[0].name })
  assert.match(onlyOw, /今天 OW群 花了 ¥0\.200/)
  assert.doesNotMatch(onlyOw, /test群/)
})

test('问句里的群名解析（v0.34.42）', () => {
  const groups = [
    { id: '200000001', name: 'QQ群：OW交流群' },
    { id: '200000002', name: 'QQ群：test群' },
  ]
  assert.equal(resolveCostGroupId('今天 ow 群花了多少', groups, '200000002'), '200000001')
  assert.equal(resolveCostGroupId('今天test群花了多少钱', groups, '200000001'), '200000002')
  assert.equal(resolveCostGroupId('今天本群花了多少钱', groups, '200000001'), '200000001')
  assert.equal(resolveCostGroupId('今天这个群花了多少钱', groups, '200000002'), '200000002')
  assert.equal(resolveCostGroupId('今天一共花了多少钱', groups, '200000001'), '')
  assert.equal(resolveCostGroupId('今天花了多少钱', [], ''), '')
  // 群名里的完整中文名也认
  assert.equal(resolveCostGroupId('今天 demo交流群ow分部 花了多少', groups, '200000002'), '200000001')
})

test('过去某天可查 + 0 点结账（v0.34.43）', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-qq-relay-usage-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let clock = Date.parse('2026-11-02T12:00:00+08:00')
  const ledger = createUsageLedger({ dir, now: () => clock })
  // 昨天的两笔：OW 群 0.2 元、test 群 0.01 元（空闲价）
  ledger.addUsage({ inputTokens: 100000, outputTokens: 25000 }, Date.parse('2026-11-01T20:00:00+08:00'), '200000001')
  ledger.addUsage({ inputTokens: 10000, outputTokens: 0 }, Date.parse('2026-11-01T21:00:00+08:00'), '200000002')
  const groups = [
    { id: '200000001', name: 'QQ群：OW交流群' },
    { id: '200000002', name: 'QQ群：test群' },
  ]
  const yesterday = ledger.report({ dateKey: '2026-11-01', label: '昨天', groups })
  assert.match(yesterday, /^昨天一共花了 ¥0\.210/)
  assert.match(yesterday, /OW群 ¥0\.200/)
  assert.match(yesterday, /test群 ¥0\.010/)
  const yesterdayOw = ledger.report({ dateKey: '2026-11-01', label: '昨天', groups, groupId: '200000001', groupName: groups[0].name })
  assert.match(yesterdayOw, /^昨天 OW群 花了 ¥0\.200/)
  // 没有账本文件的更早日期
  assert.match(ledger.report({ dateKey: '2026-10-25', label: '10月25日' }), /还没开始记账/)
  // 0 点结账
  const finalized = ledger.finalize('2026-11-01', clock)
  assert.equal(finalized.finalized, true)
  const raw = JSON.parse(readFileSync(join(dir, '2026-11-01.json'), 'utf8'))
  assert.equal(raw.finalized, true)
  assert.ok(raw.finalizedAt > 0)
  // 重复结账不覆盖时间
  const again = ledger.finalize('2026-11-01', clock + 1000)
  assert.equal(again.finalizedAt, finalized.finalizedAt)
  // 今天仍然是未结账
  assert.equal(ledger.today().finalized, false)
})

test('旧格式总数对不上各群之和时以各群为准（v0.34.44）', () => {
  // v0.34.43 及更早的文件：顶层 peak/offpeak 是总数（含 GUI 会话），groups 只有 QQ 群。
  const legacy = {
    date: '2026-11-02',
    peak: { calls: 5, input: 500, cacheRead: 0, cacheWrite: 0, output: 50 },
    offpeak: { calls: 10, input: 1000, cacheRead: 0, cacheWrite: 0, output: 100 },
    groups: {
      100: { peak: { calls: 2, input: 200, cacheRead: 0, cacheWrite: 0, output: 20 }, offpeak: { calls: 3, input: 300, cacheRead: 0, cacheWrite: 0, output: 30 }, searchCalls: 0 },
      200: { peak: { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, offpeak: { calls: 1, input: 100, cacheRead: 0, cacheWrite: 0, output: 10 }, searchCalls: 0 },
    },
  }
  const day = normalizeUsageDay(legacy, '2026-11-02')
  assert.equal(day.peak.calls + day.offpeak.calls, 6, '只算两个群的 6 次，不认顶层 15 次')
  assert.equal(day.peak.input + day.offpeak.input, 600)
  assert.equal(day.unattributed.peak.calls, 0)
  // 总计 = 各群之和，永远对得上
  assert.equal(costOfDay(day).toFixed(3), costOfDay({
    peak: day.peak, offpeak: day.offpeak, searchCalls: day.searchCalls,
  }).toFixed(3))
})

test('新格式：unattributed 里的调用仍算进总数（v0.34.44）', () => {
  const day = normalizeUsageDay({
    date: '2026-11-02',
    groups: { 100: { peak: { calls: 1, input: 1000, cacheRead: 0, cacheWrite: 0, output: 0 }, offpeak: { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, searchCalls: 0 } },
    unattributed: { peak: { calls: 2, input: 2000, cacheRead: 0, cacheWrite: 0, output: 0 }, offpeak: { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, searchCalls: 1 },
  }, '2026-11-02')
  assert.equal(day.peak.calls, 3)
  assert.equal(day.searchCalls, 1)
})

test('群名短写法（v0.34.42）', () => {
  assert.equal(shortGroupName('QQ群：OW交流群'), 'OW群')
  assert.equal(shortGroupName('QQ群：test群'), 'test群')
  assert.equal(shortGroupName('一个很长很长的群名字'), '一个很长很长的群…')
  assert.equal(shortGroupName(''), '本群')
})

test('contextTokens 跟着会话走：换会话后旧会话的最大值不算到新会话头上（v0.34.54）', () => {
  const at = new Date('2026-11-02T10:00:00+08:00').getTime()
  let day = addUsageToDay(emptyUsageDay('2026-11-02'), { inputTokens: 0, cacheReadTokens: 480000, outputTokens: 10 }, at, '100', 'session-a')
  assert.equal(day.groups['100'].contextTokens, 480000)
  assert.equal(day.groups['100'].contextSessionId, 'session-a')

  // 同一个会话继续变大 → 取最大值
  day = addUsageToDay(day, { inputTokens: 0, cacheReadTokens: 520000, outputTokens: 10 }, at + 1000, '100', 'session-a')
  assert.equal(day.groups['100'].contextTokens, 520000)

  // 换到 session-b：上下文从头算，不继承 52 万
  day = addUsageToDay(day, { inputTokens: 0, cacheReadTokens: 9000, outputTokens: 10 }, at + 2000, '100', 'session-b')
  assert.equal(day.groups['100'].contextSessionId, 'session-b')
  assert.equal(day.groups['100'].contextTokens, 9000)

  // 落盘再读回来也要保住 sessionId
  const roundTrip = normalizeUsageDay(JSON.parse(JSON.stringify(day)), '2026-11-02')
  assert.equal(roundTrip.groups['100'].contextSessionId, 'session-b')
  assert.equal(roundTrip.groups['100'].contextTokens, 9000)
})

test('周末全天低谷，历史周末高峰桶重归低谷且不会重复累加', () => {
  for (const day of ['2026-11-07', '2026-11-08']) {
    for (let hour = 0; hour < 24; hour++) assert.equal(isDeepSeekPeakHour(Date.parse(day + 'T' + String(hour).padStart(2, '0') + ':00:00+08:00')), false)
    const legacy = emptyUsageDay(day)
    delete legacy.unattributed
    legacy.peak = { calls: 1, input: 1000000, output: 0, cacheRead: 0, cacheWrite: 0 }
    assert.equal(costOfDay(legacy), 1)
    const once = addUsageToDay(legacy, {}, Date.parse(day + 'T12:00:00+08:00'))
    assert.equal(costOfDay(once), 1)
  }
})
