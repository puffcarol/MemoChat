import test from 'node:test'
import assert from 'node:assert/strict'

import {
  DEFAULT_ROTATE,
  buildFallbackHandoff,
  buildHandoffPrompt,
  formatHandoffNote,
  formatWindow,
  normalizeRotateConfig,
  rotateConfigForGroup,
  rotationReason,
  sanitizeHandoff,
  shouldRotate,
} from '../lib/model/session-rotate.js'

const HOUR = 3600 * 1000
const now = new Date('2026-11-03T12:01:00+08:00').getTime()

test('按群配置每日午夜交接一次，其他群保持默认四个时点，轮数与 token 不触发切换', () => {
  const config = normalizeRotateConfig({ groupHours: { '200000002': [24] } })
  const daily = rotateConfigForGroup(config, 200000002)
  assert.deepEqual(daily.hours, [24])
  assert.deepEqual(rotateConfigForGroup(config, 200000001).hours, [6, 12, 18, 24])
  const startedAt = Date.parse('2026-11-04T00:02:00+08:00')
  const stats = { startedAt, lastActivityAt: startedAt, calls: 999999, contextTokens: 99999999 }
  for (const hour of [6, 12, 18, 23]) {
    assert.equal(shouldRotate({ stats, now: startedAt + hour * HOUR, config: daily }).rotate, false)
  }
  const midnight = Date.parse('2026-11-05T00:01:00+08:00')
  assert.equal(shouldRotate({ stats, now: midnight, config: daily }).rotate, true)
  assert.equal(shouldRotate({ stats: { ...stats, startedAt: midnight, lastActivityAt: midnight }, now: midnight + HOUR, config: daily }).rotate, false)
})

test('整点列表规整，旧阈值丢弃', () => {
  assert.deepEqual(normalizeRotateConfig(), { ...DEFAULT_ROTATE })
  assert.deepEqual(normalizeRotateConfig({ hours: [24, 6, 6] }).hours, [6, 24])
  for (const hours of [[], [0], [25], [6.5], '6']) assert.deepEqual(normalizeRotateConfig({ hours }).hours, [6, 12, 18, 24])
  assert.equal(normalizeRotateConfig({ maxCalls: 10 }).maxCalls, undefined)
})

test('整点前不交接，整点到达与跨午夜均交接，巨量 token 不触发', () => {
  const stats = { startedAt: now - HOUR, calls: 999999, contextTokens: 999999 }
  assert.equal(rotationReason({ stats, now: now - 1 }), '')
  assert.equal(rotationReason({ stats, now }), 'schedule')
  assert.equal(rotationReason({ stats: { startedAt: now }, now }), '')
  assert.equal(rotationReason({ stats, now, config: { enabled: false } }), '')
  const midnight = Date.parse('2026-11-04T00:01:00+08:00')
  assert.equal(rotationReason({ stats: { startedAt: midnight - HOUR }, now: midnight }), 'schedule')
})

test('到点且安静切换，忙或持续发言一直顺延，无硬切', () => {
  const stats = { startedAt: now - HOUR, lastActivityAt: now - 600000 }
  assert.equal(shouldRotate({ stats, now }).rotate, true)
  assert.equal(shouldRotate({ stats, now, busy: true }).rotate, false)
  assert.equal(shouldRotate({ stats: { ...stats, lastActivityAt: now - 1 }, now }).rotate, false)
  assert.deepEqual(shouldRotate({ stats: { ...stats, startedAt: now - 30 * HOUR, lastActivityAt: now - 1 }, now }), { rotate: false, reason: 'schedule', hard: false })
})

test('formatWindow：同一天只写一次日期，跨天两端都带日期', () => {
  const a = new Date('2026-11-02T12:00:00+08:00').getTime()
  const b = new Date('2026-11-02T18:30:00+08:00').getTime()
  const c = new Date('2026-11-03T02:00:00+08:00').getTime()
  assert.equal(formatWindow(a, b), '2026-11-02 12:00–18:30')
  assert.equal(formatWindow(a, c), '2026-11-02 12:00–2026-11-03 02:00')
})

test('buildHandoffPrompt：带时间窗、七个固定字段，能接上一份交接条', () => {
  const prompt = buildHandoffPrompt({ groupName: '游戏交流群', from: now - 6 * HOUR, to: now, maxChars: 400 })
  assert.match(prompt, /游戏交流群/)
  assert.match(prompt, /目标 280–400 字/)
  for (const field of ['事件：', '称呼与关系：', '人物近况：', '没接完：', '梗：', '基调：', '别踩的线：']) {
    assert.match(prompt, new RegExp(field))
  }
  assert.match(prompt, /七行/)
  assert.match(prompt, /不写细节/)

  const withPrevious = buildHandoffPrompt({ from: now - HOUR, to: now, previous: '- 事件：更早的事' })
  assert.match(withPrevious, /上一份交接条/)
  assert.match(withPrevious, /更早的事/)
})

test('交接条默认上限 1000 字（v0.34.52 由 500 放宽）', () => {
  assert.equal(DEFAULT_ROTATE.handoffChars, 1000)
  assert.equal(normalizeRotateConfig({}).handoffChars, 1000)
  assert.equal(normalizeRotateConfig({ handoffChars: 3000 }).handoffChars, 2000)
})

test('sanitizeHandoff：丢掉草稿行与标记，去空行去重，超字数在句末截断', () => {
  const raw = [
    '【草稿：先想想】',
    '- 事件：下午在打内战',
    '',
    '- 事件：下午在打内战',
    '- 梗：芋圆王 [[表情:自嘲熊_探头]]',
    '[[跳过]]',
    '- 基调：热闹',
  ].join('\n')
  const text = sanitizeHandoff(raw)
  assert.doesNotMatch(text, /草稿/)
  assert.doesNotMatch(text, /\[\[/)
  assert.equal(text.split('\n').filter(line => line.includes('下午在打内战')).length, 1)
  assert.match(text, /基调：热闹/)

  // 句末截断：长句里本来就有句号时，截在最后一个完整句上
  const long = '- 事件：' + '打内战。'.repeat(120)
  const cut = sanitizeHandoff(long, 200)
  assert.ok(Array.from(cut).length <= 200)
  assert.ok(cut.endsWith('。'))

  // 一直没标点：硬截并补省略号，不留半句话的错觉
  const noStop = '- 事件：' + '一'.repeat(500)
  const hard = sanitizeHandoff(noStop, 200)
  assert.ok(hard.endsWith('…'))
})

test('buildFallbackHandoff：摘要失败时用聊天记录拼骨架，且不超字数', () => {
  const records = [
    { time: now - 3 * HOUR, nickname: 'A', card: '耍公', role: 'member', text: '来打内战' },
    { time: now - 2 * HOUR, nickname: 'B', card: '群主', role: 'owner', text: '芋圆呢' },
    { time: now - 2 * HOUR, nickname: 'bot', card: '', role: 'bot', text: '我在' },
    { time: now - 1 * HOUR, nickname: 'A', card: '耍公', role: 'member', text: '芋圆喊妈' },
  ]
  const text = buildFallbackHandoff(records, { from: now - 6 * HOUR, to: now, maxChars: 500 })
  assert.match(text, /共 4 条消息/)
  assert.match(text, /耍公\(2\)/)
  assert.match(text, /芋圆喊妈/)
  assert.doesNotMatch(text, /^.*我在/m)

  const tiny = buildFallbackHandoff(records, { from: now - 6 * HOUR, to: now, maxChars: 80 })
  assert.ok(Array.from(tiny).length <= 80)
})

test('formatHandoffNote：空正文不产出备注，有正文就带时间窗与「不要复述」', () => {
  assert.equal(formatHandoffNote({ from: now - HOUR, to: now, text: '   ' }), '')
  const note = formatHandoffNote({ from: now - HOUR, to: now, text: '- 事件：打内战' })
  assert.match(note, /上一个会话的交接条/)
  assert.match(note, /2026-11-03 11:01–12:01/)
  assert.match(note, /不要复述/)
  assert.match(note, /打内战/)
})

test('四个时点统一延后一分，整点仍不交接', () => {
  for (const time of ['2026-11-04T06:00', '2026-11-04T12:00', '2026-11-04T18:00', '2026-11-05T00:00']) {
    const at = Date.parse(time + ':00+08:00')
    const stats = { startedAt: at - 3600000 }
    assert.equal(rotationReason({ stats, now: at }), '')
    assert.equal(rotationReason({ stats, now: at + 60000 }), 'schedule')
  }
})
