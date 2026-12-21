import test from 'node:test'
import assert from 'node:assert/strict'

import {
  DECORATION_RULES,
  avoidedDecorations,
  createDecorationState,
  decorationRuleFor,
  isDecorated,
  nextDecoType,
  pickDecoEmoji,
  pickDecoEmojis,
  recentDecorations,
  recordDecoration,
  takeTrailingDecoration,
  takeTrailingDecorations,
} from '../lib/model/decoration.js'
import { KAOMOJI_CATEGORIES, pickKaomojiForText } from '../lib/model/kaomoji.js'

test('decoration：默认无硬编码群规则，未配置群返回 null', () => {
  assert.equal(typeof DECORATION_RULES, 'object')
  assert.equal(decorationRuleFor(100), null)
})

test('decoration：已有 emoji / 颜文字时不重复加', () => {
  assert.equal(isDecorated('好耶✨'), true)
  assert.equal(isDecorated('好耶(￣▽￣)'), true)
  assert.equal(isDecorated('好耶'), false)
})

test('decoration：emoji 按语气挑，严肃话题不用开心脸', () => {
  assert.ok(['✨', '🌷', '🍰', '🧸', '🫧', '🥰'].includes(pickDecoEmoji('今天好开心', { random: () => 0 })))
  assert.ok(['🥺', '🫶'].includes(pickDecoEmoji('今天有点难过', { random: () => 0 })))
  const kaomoji = pickKaomojiForText('今天好开心', { random: () => 0 })
  assert.equal(typeof kaomoji, 'string')
  assert.ok(kaomoji.length > 0)
})

test('decoration：挑 emoji 时避开最近用过的', () => {
  const picked = pickDecoEmojis('今天好开心', { random: () => 0, avoid: ['✨', '🌷'] })
  assert.equal(picked.length, 3)
  assert.equal(picked.includes('✨'), false)
  assert.equal(picked.includes('🌷'), false)
  assert.equal(new Set(picked).size, picked.length)
  assert.equal(pickDecoEmoji('今天有点难过', { random: () => 0, avoid: ['🥺'] }), '🫶')
  const kaomoji = pickKaomojiForText('今天好开心', { random: () => 0, avoid: ['(￣▽￣)'] })
  assert.notEqual(kaomoji, '(￣▽￣)')
})

test('decoration：类型按 emoji → 颜文字 → 表情包轮换', () => {
  assert.equal(nextDecoType(''), 'emoji')
  assert.equal(nextDecoType('emoji'), 'kaomoji')
  assert.equal(nextDecoType('kaomoji'), 'sticker')
  assert.equal(nextDecoType('sticker'), 'emoji')
})

test('decoration：句尾 emoji / 颜文字能剥出来，正文中间的不动', () => {
  assert.deepEqual(takeTrailingDecoration('好耶✨'), { text: '好耶', kind: 'emoji', value: '✨' })
  assert.deepEqual(takeTrailingDecoration('好耶 ✨'), { text: '好耶', kind: 'emoji', value: '✨' })
  assert.equal(takeTrailingDecoration('好耶(￣▽￣)').kind, 'kaomoji')
  assert.equal(takeTrailingDecoration('好耶(￣▽￣)').text, '好耶')
  assert.equal(takeTrailingDecoration('好耶(￣▽￣)').value, '(￣▽￣)')
  assert.equal(takeTrailingDecoration('好耶( ˘ ³˘)♥').value, '( ˘ ³˘)♥', '以 ♥ 结尾的颜文字按整条剥')
  assert.equal(takeTrailingDecoration('好耶( ˘ ³˘)♥').text, '好耶')
  assert.equal(takeTrailingDecoration('✨').kind, '', '整条只有装饰时不剥')
  assert.equal(takeTrailingDecoration('今天✨好耶').kind, '', '正文中间的 emoji 不剥')
})

test('decoration：连续装饰一次剥完，按原顺序返回', () => {
  const parsed = takeTrailingDecorations('好耶 (￣▽￣)✨')
  assert.equal(parsed.text, '好耶')
  assert.deepEqual(parsed.decorations, [
    { kind: 'kaomoji', value: '(￣▽￣)' },
    { kind: 'emoji', value: '✨' },
  ])
})

test('decoration：装饰记账保留最近用过的值与类型', () => {
  const state = createDecorationState()
  recordDecoration(state, 'emoji', '🥺', 1000)
  recordDecoration(state, 'kaomoji', '(￣▽￣)', 2000)
  assert.equal(state.lastType, 'kaomoji')
  assert.equal(state.lastValue, '(￣▽￣)')
  assert.equal(state.lastAt, 2000)
  assert.deepEqual(avoidedDecorations(state, 'emoji'), ['🥺'])
  assert.deepEqual(recentDecorations(state, 1), [{ kind: 'kaomoji', value: '(￣▽￣)' }])
  recordDecoration(state, 'emoji', '🥺', 3000)
  assert.equal(state.history.length, 2, '同一个值不重复记两条')
  assert.equal(state.history.at(-1).value, '🥺')
})

test('decoration：颜文字库没有会被出向过滤打碎的字符', () => {
  const bad = KAOMOJI_CATEGORIES.flatMap(category => category.items)
    .filter(item => item.includes('*') || item.includes('`') || item.includes('\\') || item.includes('[') || item.includes(']'))
  assert.deepEqual(bad, [])
})
