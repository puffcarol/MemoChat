/**
 * 入向意图编排单测（docs/intent.md）：
 * - model/intent.js 的纯判定：称呼 / bot 对话 / 直通原因优先级
 * - controller/intent.js 的编排器：关卡顺序与路由结果（deps 全用假实现，不发消息、不落盘）
 * 运行：pnpm test == node --test test/*.test.js
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { classifyAddressing, isBotDirected, pickBypassReason } from '../lib/model/intent.js'
import { createIntentOrchestrator } from '../lib/controller/intent.js'

const OFF_PEAK = Date.parse('2026-12-17T14:00:00Z') // 北京周四 22:00，非高峰
const PEAK = Date.parse('2026-12-17T02:00:00Z') // 北京周四 10:00，高峰时段

const BASE_CONFIG = {
  ownerQq: 90000,
  commandPrefixes: ['/dsh'],
  commands: { enabled: true, bare: true, roles: ['owner', 'admin'] },
  gate: { mentionBypass: true },
}

function makeEvent(overrides = {}) {
  return {
    kind: 'group-message',
    groupId: 100,
    userId: 200,
    messageId: 'm-1',
    text: '大家好',
    sender: { role: 'member', card: '群友', nickname: '群友' },
    mentionsSelf: false,
    mentionsOthers: false,
    atTargets: [],
    replyToId: '',
    segments: [],
    rawMessage: '',
    media: [],
    ...overrides,
  }
}

function makeOrchestrator(overrides = {}) {
  const calls = { bypass: [], commands: [], systemReplies: [], mutedSet: [], cleared: [] }
  const deps = {
    log: { info() {}, warn() {}, error() {} },
    now: () => OFF_PEAK,
    config: BASE_CONFIG,
    isStopped: () => false,
    memberDirectory: { update() {} },
    groupMemory: { rawFor: () => '' },
    owKnowledge: { isQuery: () => false },
    interceptors: [],
    botReplyAt: new Map(),
    kinWarnedAt: new Map(),
    bypassBuffers: new Map(),
    isSpeechMuted: () => false,
    setSpeechMuted: (groupId, muted, userId) => { calls.mutedSet.push([groupId, muted, userId]); return true },
    clearGroupSpeech: (groupId) => { calls.cleared.push(groupId) },
    isActiveJoinEnabled: () => true,
    setActiveJoinEnabled: (groupId, enabled, userId) => { (calls.activeJoinSet ??= []).push([groupId, enabled, userId]); return true },
    resolveQuoted: async () => null,
    quotedImageRecords: () => [],
    resolveForward: async () => null,
    isBlockedUser: () => false,
    isBotMessage: () => false,
    isPuffFollowUp: () => false,
    handleCommand: (event, command) => { calls.commands.push(command) },
    scheduleBypass: (event, reason) => { calls.bypass.push(reason) },
    scheduleProxyReply: async () => false,
    digestDenied: () => false,
    lotteryNoteFor: async () => '',
    isQuoteLoop: () => false,
    answerOwnerCostQuestion: async () => false,
    handleOwnerMemoryCommand: async () => false,
    answerSelfWhoQuestion: async () => false,
    answerSelfGameIdQuestion: async () => false,
    answerAgeQuestion: async () => false,
    answerPersonaQuestion: async () => false,
    answerBotWhoQuestion: async () => false,
    answerWhoBestQuestion: async () => false,
    answerMotherQuestion: async () => false,
    answerMentionedWho: async () => false,
    answerKnownWhoQuestion: async () => false,
    isGenericWhoQuestion: () => false,
    unknownWhoNote: () => '',
    sendChunk: async () => ({ ok: true, messageId: 'sent-1' }),
    enqueueSend: () => {},
    markSpoken: () => {},
    sendSystemReply: async (...args) => { calls.systemReplies.push(args) },
    ...overrides,
  }
  return { orchestrator: createIntentOrchestrator(deps), calls, deps }
}

test('model/intent：pickBypassReason 按固定优先级合并同批原因', () => {
  assert.equal(pickBypassReason(['followup', 'reply']), 'reply')
  assert.equal(pickBypassReason(['join', 'mention']), 'mention')
  assert.equal(pickBypassReason(['command', 'proxy']), 'command')
  assert.equal(pickBypassReason(['followup', 'about']), 'about')
  assert.equal(pickBypassReason([]), 'file')
  assert.equal(pickBypassReason(['unknown']), 'file')
  assert.equal(pickBypassReason(undefined), 'file')
})

test('model/intent：classifyAddressing 认点名 / @ / 引用 / 追问 / 命令前缀', () => {
  assert.deepEqual(classifyAddressing(makeEvent()), {
    literalName: false,
    addressedByName: false,
    replyToSelf: false,
    followUp: false,
    commandPrefixed: false,
    addressed: false,
  })
  const literal = classifyAddressing(makeEvent({ text: '芋圆在吗' }))
  assert.equal(literal.literalName, true)
  assert.equal(literal.addressedByName, true)
  const byName = classifyAddressing(makeEvent({ text: '圆圆在吗' }))
  assert.equal(byName.literalName, false)
  assert.equal(byName.addressedByName, true)
  assert.equal(byName.addressed, true)
  assert.equal(classifyAddressing(makeEvent({ mentionsSelf: true })).addressed, true)
  assert.equal(classifyAddressing(makeEvent(), { replyToSelf: true }).addressed, true)
  assert.equal(classifyAddressing(makeEvent(), { followUp: true }).addressed, true)
  assert.equal(classifyAddressing(makeEvent(), { commandPrefixed: true }).addressed, true)
  // 同时 @ 了别人，正文点名她仍算点名（v0.34.38）
  const mixed = classifyAddressing(makeEvent({ text: '芋圆，他咋了', mentionsOthers: true }))
  assert.equal(mixed.addressedByName, true)
  assert.equal(mixed.addressed, true)
  // @ 了别人又没点名，不算找她
  assert.equal(classifyAddressing(makeEvent({ text: '他咋了', mentionsOthers: true })).addressed, false)
})

test('model/intent：isBotDirected 认出跟别的 bot 说话', () => {
  const bots = { botIds: new Set(['100000003']), botNames: ['示例机器人A'] }
  assert.equal(isBotDirected(makeEvent({ userId: 100000003 }), bots), true)
  assert.equal(isBotDirected(makeEvent({ atTargets: [100000003] }), bots), true)
  assert.equal(isBotDirected(makeEvent({ text: '示例机器人A你好' }), bots), true)
  assert.equal(isBotDirected(makeEvent({ text: '芋圆你好' }), bots), false)
  assert.equal(isBotDirected(makeEvent(), {}), false)
})

test('意图编排：高峰期没 @ 也没喊名字不接；@ 或喊名字照常走', async () => {
  const { orchestrator, calls } = makeOrchestrator({ now: () => PEAK })
  assert.deepEqual(await orchestrator.proceed(makeEvent({ text: '大家好' })), { route: 'ignored', reason: 'peak-hour' })
  assert.deepEqual(await orchestrator.proceed(makeEvent({ text: '你好', mentionsSelf: true })), { route: 'bypass', reason: 'mention' })
  assert.deepEqual(await orchestrator.proceed(makeEvent({ text: '芋圆在吗' })), { route: 'bypass', reason: 'mention' })
  assert.deepEqual(calls.bypass, ['mention', 'mention'])
})

test('意图编排：静音指令只认主人且必须 @；闭嘴群整群静默', async () => {
  const owner = makeOrchestrator()
  assert.deepEqual(
    await owner.orchestrator.proceed(makeEvent({ userId: 90000, text: '闭嘴', mentionsSelf: true })),
    { route: 'handled', intent: 'speech-mute' },
  )
  assert.deepEqual(owner.calls.mutedSet, [[100, true, 90000]])
  assert.deepEqual(owner.calls.cleared, [100])

  const notOwner = makeOrchestrator()
  assert.deepEqual(
    await notOwner.orchestrator.proceed(makeEvent({ userId: 200, text: '闭嘴', mentionsSelf: true })),
    { route: 'ignored', reason: 'speech-control-not-owner' },
  )

  const notMentioned = makeOrchestrator()
  assert.deepEqual(
    await notMentioned.orchestrator.proceed(makeEvent({ userId: 90000, text: '闭嘴' })),
    { route: 'ignored', reason: 'speech-control-not-mentioned' },
  )

  const muted = makeOrchestrator({ isSpeechMuted: () => true })
  assert.deepEqual(await muted.orchestrator.proceed(makeEvent({ text: '大家好' })), { route: 'ignored', reason: 'muted' })
})

test('意图编排：命令层命中即执行并返回 handled；角色不足不执行', async () => {
  const ok = makeOrchestrator()
  const result = await ok.orchestrator.proceed(makeEvent({ text: '/new 修一下', sender: { role: 'admin' } }))
  assert.deepEqual(result, { route: 'handled', intent: 'command' })
  assert.equal(ok.calls.commands.length, 1)
  assert.equal(ok.calls.commands[0].name, 'new')

  const denied = makeOrchestrator()
  const blocked = await denied.orchestrator.proceed(makeEvent({ text: '/new', sender: { role: 'member' } }))
  assert.deepEqual(blocked, { route: 'ignored', reason: 'command-role' })
  assert.equal(denied.calls.commands.length, 0)
})

test('意图编排：没喊她 → 代答可例外，否则静默', async () => {
  const plain = makeOrchestrator()
  assert.deepEqual(await plain.orchestrator.proceed(makeEvent({ text: '今天天气不错' })), { route: 'ignored', reason: 'not-addressed' })

  const proxy = makeOrchestrator({ scheduleProxyReply: async () => true })
  assert.deepEqual(await proxy.orchestrator.proceed(makeEvent({ text: '@小明 在吗', atTargets: [300] })), { route: 'proxy' })
})

test('意图编排：拦截器、跟别的 bot 说话各自拦下', async () => {
  const interceptor = makeOrchestrator({ interceptors: [() => true] })
  assert.deepEqual(await interceptor.orchestrator.proceed(makeEvent()), { route: 'handled', intent: 'interceptor' })

  const botTalk = makeOrchestrator({ groupMemory: { rawFor: () => '机器人：100000003=示例机器人A；' } })
  assert.deepEqual(await botTalk.orchestrator.proceed(makeEvent({ text: '示例机器人A你好' })), { route: 'ignored', reason: 'bot-directed' })

  const cooling = makeOrchestrator({
    groupMemory: { rawFor: () => '机器人：100000003=示例机器人A；' },
    botReplyAt: new Map([['100', OFF_PEAK]]),
  })
  assert.deepEqual(
    await cooling.orchestrator.proceed(makeEvent({ text: '示例机器人A你好', mentionsSelf: true })),
    { route: 'ignored', reason: 'bot-cooldown' },
  )
})

test('意图编排：空闲时段未点名可按 shouldOffpeakJoin 主动接话，高峰时段不接', async () => {
  const joined = makeOrchestrator({ shouldOffpeakJoin: () => true })
  assert.deepEqual(await joined.orchestrator.proceed(makeEvent({ text: '晚上吃什么呀？' })), { route: 'bypass', reason: 'join' })
  assert.deepEqual(joined.calls.bypass, ['join'])

  const peak = makeOrchestrator({ now: () => PEAK, shouldOffpeakJoin: () => true })
  assert.deepEqual(await peak.orchestrator.proceed(makeEvent({ text: '晚上吃什么呀？' })), { route: 'ignored', reason: 'peak-hour' })
})

test('意图编排：主人 @ 开关活跃接话模式，非主人或未 @ 拦截', async () => {
  let enabled = true
  const { orchestrator, calls } = makeOrchestrator({
    isActiveJoinEnabled: () => enabled,
    setActiveJoinEnabled: (groupId, next, userId) => {
      enabled = next
      ;(calls.activeJoinSet ??= []).push([groupId, next, userId])
      return true
    },
  })
  assert.deepEqual(
    await orchestrator.proceed(makeEvent({ userId: 200, mentionsSelf: true, text: '关闭活跃模式' })),
    { route: 'ignored', reason: 'active-join-not-owner' },
  )
  assert.deepEqual(
    await orchestrator.proceed(makeEvent({ userId: 90000, mentionsSelf: false, text: '关闭活跃模式' })),
    { route: 'ignored', reason: 'active-join-not-mentioned' },
  )
  assert.deepEqual(
    await orchestrator.proceed(makeEvent({ userId: 90000, mentionsSelf: true, text: '不要再随意接话' })),
    { route: 'handled', intent: 'active-join-disable' },
  )
  assert.equal(enabled, false)
  assert.deepEqual(
    await orchestrator.proceed(makeEvent({ userId: 90000, mentionsSelf: true, text: '可以在这个群随意接话了。' })),
    { route: 'handled', intent: 'active-join-enable' },
  )
  assert.equal(enabled, true)
  assert.equal(calls.systemReplies.length, 2)
})

test('意图编排：固定问答按关卡顺序认领，排在前面的优先', async () => {
  const self = makeOrchestrator({ answerSelfWhoQuestion: async () => true })
  assert.deepEqual(await self.orchestrator.proceed(makeEvent({ text: '芋圆 我是谁' })), { route: 'handled', intent: 'self-who' })

  const both = makeOrchestrator({ answerOwnerCostQuestion: async () => true, answerSelfWhoQuestion: async () => true })
  assert.deepEqual(await both.orchestrator.proceed(makeEvent({ text: '芋圆 我是谁' })), { route: 'handled', intent: 'owner-cost' })
})

test('意图编排：@ 她直通 mention；追问直通 followup；同批缓冲优先 mention', async () => {
  const mention = makeOrchestrator()
  assert.deepEqual(await mention.orchestrator.proceed(makeEvent({ text: '你好', mentionsSelf: true })), { route: 'bypass', reason: 'mention' })
  assert.deepEqual(mention.calls.bypass, ['mention'])

  const followUp = makeOrchestrator({ isPuffFollowUp: () => true })
  assert.deepEqual(await followUp.orchestrator.proceed(makeEvent({ text: '然后呢？' })), { route: 'bypass', reason: 'followup' })
  assert.deepEqual(followUp.calls.bypass, ['followup'])

  const buffered = makeOrchestrator({
    isPuffFollowUp: () => true,
    bypassBuffers: new Map([['100:200', { messages: [{ userId: '200' }] }]]),
  })
  assert.deepEqual(await buffered.orchestrator.proceed(makeEvent({ text: '然后呢？' })), { route: 'bypass', reason: 'mention' })
})

test('意图编排：引用她的消息直通 reply；同一人反复引用按循环先不接', async () => {
  const isBotMessage = (groupId, id) => id === 'bot-msg-1'
  const reply = makeOrchestrator({ isBotMessage })
  assert.deepEqual(await reply.orchestrator.proceed(makeEvent({ text: '真的吗', replyToId: 'bot-msg-1' })), { route: 'bypass', reason: 'reply' })

  const loop = makeOrchestrator({ isBotMessage, isQuoteLoop: () => true })
  assert.deepEqual(await loop.orchestrator.proceed(makeEvent({ text: '真的吗', replyToId: 'bot-msg-1' })), { route: 'ignored', reason: 'quote-loop' })
})

test('意图编排：引用 / 转发补全写回事件；停止后不再继续', async () => {
  const quoted = { messageId: 'q1', text: '原消息', media: [{ kind: 'image', status: 'saved', path: 'a.png' }] }
  const { orchestrator } = makeOrchestrator({
    resolveQuoted: async () => quoted,
    quotedImageRecords: (record) => record.media,
  })
  const event = makeEvent({ text: '你好', mentionsSelf: true, replyToId: 'q1' })
  assert.deepEqual(await orchestrator.proceed(event), { route: 'bypass', reason: 'mention' })
  assert.equal(event.quoted, quoted)
  assert.deepEqual(event.media, [{ kind: 'image', status: 'saved', path: 'a.png' }])

  const stopped = makeOrchestrator({ isStopped: () => true })
  assert.deepEqual(await stopped.orchestrator.proceed(makeEvent({ mentionsSelf: true })), { route: 'ignored', reason: 'stopped' })
})

test('意图编排：泛泛的「这是谁」挂 lookupNote 后继续走直通', async () => {
  const { orchestrator } = makeOrchestrator({ isGenericWhoQuestion: () => true, unknownWhoNote: () => '查人提示' })
  const event = makeEvent({ text: '芋圆 这是谁', mentionsSelf: true })
  assert.deepEqual(await orchestrator.proceed(event), { route: 'bypass', reason: 'mention' })
  assert.equal(event.lookupNote, '查人提示')
})
