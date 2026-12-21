/**
 * 跨群读聊天记录（v0.34.50）单测：配置校验 / 授权解析 / 摘要意图 /
 * 记录筛选与渲染 / 工具参数 / 权限链。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeConfig } from '../lib/model/config.js'
import {
  CROSS_GROUP_CHAT_TOOL_NAME,
  CROSS_GROUP_DIGEST_CHARS,
  crossGroupNote,
  formatCrossGroupTranscript,
  isGroupChatDigestRequest,
  readableGroupIds,
  selectCrossGroupMessages,
  splitQueryTokens,
} from '../lib/model/cross-group.js'
import { replyPolicyFor } from '../lib/model/reply-policy.js'
import { createQqGroupChatTool } from '../lib/controller/tools.js'
import { createCrossGroupChatReader } from '../lib/controller/cross-group-chat.js'

const baseConfig = {
  wsUrl: 'ws://127.0.0.1:3001',
  accessToken: 'token',
  selfId: 999,
  groups: [100, 200],
  workspace: 'C:/tmp/qq-ws',
}

function record(time, name, text, extra = {}) {
  return { time, groupId: '200', messageId: String(time), userId: '1', nickname: name, card: '', role: 'member', text, ...extra }
}

test('config：crossGroupRead 只接受白名单群之间的单向授权', () => {
  const ok = normalizeConfig({ ...baseConfig, crossGroupRead: { '100': [200] } })
  assert.equal(ok.ok, true, ok.problems.join('；'))
  assert.deepEqual(ok.config.crossGroupRead, { '100': [200] })

  const self = normalizeConfig({ ...baseConfig, crossGroupRead: { '100': [100] } })
  assert.equal(self.ok, false)
  assert.match(self.problems.join('；'), /不能读自己/u)

  const outside = normalizeConfig({ ...baseConfig, crossGroupRead: { '100': [300] } })
  assert.equal(outside.ok, false)
  assert.match(outside.problems.join('；'), /不在白名单/u)

  const badShape = normalizeConfig({ ...baseConfig, crossGroupRead: { '100': '200' } })
  assert.equal(badShape.ok, false)

  const none = normalizeConfig(baseConfig)
  assert.deepEqual(none.config.crossGroupRead, {})
})

test('readableGroupIds：只按读者群返回授权列表', () => {
  const config = { crossGroupRead: { '100': [200], '200': [] } }
  assert.deepEqual(readableGroupIds(config, 100), [200])
  assert.deepEqual(readableGroupIds(config, 200), [])
  assert.deepEqual(readableGroupIds(config, 300), [])
  assert.deepEqual(readableGroupIds(null, 100), [])
})

test('crossGroupNote：没有授权就不产生提示，有授权则带群名和群号', () => {
  assert.equal(crossGroupNote([]), '')
  const note = crossGroupNote([200], () => '游戏交流群')
  assert.match(note, /游戏交流群（200）/u)
  assert.match(note, new RegExp(CROSS_GROUP_CHAT_TOOL_NAME, 'u'))
  assert.match(note, /300 字/u)
  const unnamed = crossGroupNote([200], () => '')
  assert.match(unnamed, /群 200/u)
})

test('isGroupChatDigestRequest：总结群消息才算，普通总结不算', () => {
  for (const text of [
    '芋圆，你能给我总结一下ow群 群友甲的恋爱故事吗',
    '帮我整理一下群消息',
    '总结今天的聊天记录',
    '把上面大家的发言汇总一下',
    '梳理一下群里昨天聊了什么',
  ]) assert.equal(isGroupChatDigestRequest(text), true, text)
  for (const text of [
    '总结一下ff14最新更新的前瞻内容',
    '整理一下这个文档',
    '分析一下这份斯普拉顿的数据',
    '',
  ]) assert.equal(isGroupChatDigestRequest(text), false, text)
})

test('reply-policy：整理群消息放宽到 300 字，其它仍是 100 / 45', () => {
  const digest = replyPolicyFor([{ text: '芋圆，你能给我总结一下ow群 群友甲的恋爱故事吗' }])
  assert.equal(digest.kind, 'digest')
  assert.equal(digest.targetChars, CROSS_GROUP_DIGEST_CHARS)
  assert.match(digest.note, /300 字/u)

  const normal = replyPolicyFor([{ text: '总结一下ff14前瞻' }])
  assert.equal(normal.targetChars, 100)

  const short = replyPolicyFor([{ text: '简短总结一下群消息' }])
  assert.equal(short.targetChars, 45)

  const explicit = replyPolicyFor([{ text: '整理一下群消息，最多 200 字' }])
  assert.equal(explicit.targetChars, 200)
})

test('selectCrossGroupMessages：关键词命中带上下文，无关键词取最近几条', () => {
  const records = [
    record(1, '甲', '普通聊天'),
    record(2, '乙', '群友甲今天来了'),
    record(3, '丙', '接一句'),
    record(4, '丁', '无关'),
    record(5, '戊', '群友甲又说话了'),
  ]
  const hit = selectCrossGroupMessages(records, { query: '群友甲', limit: 20 })
  assert.equal(hit.matched, 2)
  assert.deepEqual(hit.messages.map(m => m.text), ['普通聊天', '群友甲今天来了', '接一句', '无关', '群友甲又说话了'])
  assert.equal(hit.truncated, false)

  const latest = selectCrossGroupMessages(records, { query: '', limit: 2 })
  assert.deepEqual(latest.messages.map(m => m.text), ['无关', '群友甲又说话了'])
  assert.equal(latest.truncated, true)

  const miss = selectCrossGroupMessages(records, { query: '不存在的人' })
  assert.equal(miss.matched, 0)
  assert.deepEqual(miss.messages, [])

  // 空文本（纯图片）不进转录，避免整段变成空行。
  const empty = selectCrossGroupMessages([record(1, '甲', '  ')], { query: '甲' })
  assert.equal(empty.matched, 0)
})

test('selectCrossGroupMessages：命中太多时保留最近的对话并标截断', () => {
  const records = []
  for (let i = 0; i < 400; i += 1) records.push(record(i + 1, '甲', '恋爱故事 ' + String(i)))
  const picked = selectCrossGroupMessages(records, { query: '恋爱', limit: 30 })
  assert.equal(picked.matched, 400)
  assert.ok(picked.messages.length <= 30)
  assert.equal(picked.truncated, true)
  assert.match(picked.messages[picked.messages.length - 1].text, /399$/u, '保留最近一条')
  const first = Number(picked.messages[0].text.replace('恋爱故事 ', ''))
  assert.ok(first > 300, '最早的命中不再占预算（首条是 ' + String(first) + '）')
  assert.equal(picked.hasMore, true)
  assert.ok(picked.nextOffset > 0)

  // offset 往前翻：接着读更早的一段，不重复。
  const older = selectCrossGroupMessages(records, { query: '恋爱', limit: 30, offset: picked.nextOffset })
  assert.equal(older.messages.at(-1).text, '恋爱故事 ' + String(first - 1))
  assert.ok(older.nextOffset > picked.nextOffset)
})

test('selectCrossGroupMessages：成员 QQ 命中该人的所有发言（名片 / 昵称不一致也算）', () => {
  const records = [
    record(1, '群友甲昵称', '我谈恋爱了', { userId: '42' }),
    record(2, '别人', '接一句', { userId: '7' }),
    record(3, '群友甲昵称', '然后分了', { userId: '42' }),
  ]
  const members = [{ qq: '42', card: '群友甲#5279', nickname: '群友甲昵称', aliases: ['群友甲'] }]
  const picked = selectCrossGroupMessages(records, { query: '群友甲', members, limit: 20 })
  assert.equal(picked.matched, 2)
  assert.equal(picked.messages.length, 2, '本人发言不额外带上下文')
  assert.ok(picked.messages.some(m => m.text === '我谈恋爱了'))
})

test('splitQueryTokens：人名 + 长主题词按「的」拆开，普通词不误拆', () => {
  assert.deepEqual(splitQueryTokens('群友甲的恋爱故事'), ['群友甲', '恋爱故事'])
  assert.deepEqual(splitQueryTokens('目的'), ['目的'])
  assert.deepEqual(splitQueryTokens('ow群 今天'), ['ow群', '今天'])
})

test('selectCrossGroupMessages：人名 + 主题词时只取主题相关的那几段', () => {
  const records = [
    record(1, '群友甲昵称', '今天打排位', { userId: '42' }),
    record(2, '群友甲昵称', '我想谈恋爱了', { userId: '42' }),
    record(3, '别人', '那就复合', { userId: '7' }),
    record(4, '群友甲昵称', '不打游戏', { userId: '42' }),
    record(5, '别人', '恋爱脑', { userId: '8' }),
  ]
  const members = [{ qq: '42', card: '群友甲#5279', nickname: '群友甲昵称', aliases: ['群友甲'] }]
  const picked = selectCrossGroupMessages(records, { query: '群友甲的恋爱故事', members, limit: 20 })
  const texts = picked.messages.map(m => m.text)
  assert.equal(picked.matched, 2, '只有带主题词的 2 条算命中')
  assert.ok(texts.includes('我想谈恋爱了'))
  assert.ok(texts.includes('那就复合'), '上下文带上别人的回应')
  assert.ok(texts.includes('恋爱脑'))
})

test('formatCrossGroupTranscript：头部带群号 / 天数 / 命中数，正文压缩成一行', () => {
  const text = formatCrossGroupTranscript({
    groupId: 200,
    days: 3,
    query: '群友甲',
    matched: 2,
    messages: [
      { time: Date.parse('2026-11-03T02:05:00+08:00'), name: '甲', text: '第一行\n第二行' },
      { time: Date.parse('2026-11-03T02:06:00+08:00'), name: '乙', text: '然后呢' },
    ],
    truncated: true,
  })
  assert.match(text, /群 200 · 最近 3 天/u)
  assert.match(text, /关键词「群友甲」/u)
  assert.match(text, /命中 2 条，显示 2 条（已截断）/u)
  assert.match(text, /\[11-03 02:05\] \[甲\] 第一行 第二行/u)
})

test('qq_group_chat 工具：参数收敛、render 输出转录、sessionId 透传', async () => {
  const calls = []
  const tool = createQqGroupChatTool({
    readChat: async (args, sessionId) => {
      calls.push({ args, sessionId })
      return { groupId: args.groupId, days: args.days, matched: 1, shown: 1, truncated: false, text: '转录' }
    },
  })
  assert.equal(tool.name, 'qq_group_chat')
  const value = await tool.execute({ groupId: 200, query: '群友甲', days: 2, limit: 30 }, { agent: { session: { id: 'session-1' } } })
  assert.deepEqual(calls[0], {
    args: { groupId: 200, query: '群友甲', days: 2, limit: 30, offset: 0 },
    sessionId: 'session-1',
  })
  assert.equal(value.text, '转录')
  assert.deepEqual(tool.output.render({}, value), [{ type: 'text', text: '转录' }])

  // 字符串群号也认（模型常把数字写成字符串）。
  await tool.execute({ groupId: '200' }, { agent: { session: { id: 's' } } })
  assert.equal(calls[1].args.groupId, 200)
  assert.equal(calls[1].args.days, 3)
  assert.equal(calls[1].args.limit, 160)
  assert.equal(calls[1].args.offset, 0)

  await assert.rejects(() => tool.execute({}, {}), /groupId/u)
  await assert.rejects(() => tool.execute({ groupId: 200, days: 8 }, {}), /days/u)
  await assert.rejects(() => tool.execute({ groupId: 200, limit: 0 }, {}), /limit/u)
  await assert.rejects(() => tool.execute({ groupId: 200, offset: -1 }, {}), /offset/u)
  await assert.rejects(() => tool.execute({ groupId: 200, query: 'x'.repeat(101) }, {}), /query/u)
})

test('cross-group reader：未授权 / 非群会话都拒绝，授权后只读目标群', () => {
  const calls = []
  const makeReader = (config, groupForSession = () => 100) => createCrossGroupChatReader({
    chatLog: {
      readRecent(groupId, since, at) {
        calls.push({ groupId, since, at })
        return [record(at - 1000, '甲', '群友甲来了'), record(at - 500, '乙', '然后呢')]
      },
    },
    getConfig: () => config,
    groupForSession,
    now: () => Date.parse('2026-11-03T12:00:00+08:00'),
  })

  assert.throws(
    () => makeReader({ crossGroupRead: {} }, () => 0).read({ groupId: 200, query: '', days: 3, limit: 20 }, 'missing'),
    /已绑定 QQ 群/u,
  )
  assert.throws(
    () => makeReader({ crossGroupRead: {} }).read({ groupId: 200, query: '', days: 3, limit: 20 }, 'session-100'),
    /不能读取群 200/u,
  )

  const allowed = makeReader({ crossGroupRead: { '100': [200] } })
  const value = allowed.read({ groupId: 200, query: '群友甲', days: 3, limit: 20 }, 'session-100')
  assert.equal(value.groupId, 200)
  assert.equal(value.matched, 1)
  assert.equal(value.shown, 2)
  assert.equal(calls.length, 1)
  assert.match(value.text, /群 200 · 最近 3 天/u)
})

test('cross-group reader：关键词先按成员名册解析成 QQ，名片与昵称不一致也能搜到', () => {
  const records = [
    record(1, '群友甲昵称', '我谈恋爱了', { userId: '42' }),
    record(2, '别人', '接一句', { userId: '7' }),
  ]
  const reader = createCrossGroupChatReader({
    chatLog: { readRecent: () => records },
    getConfig: () => ({ crossGroupRead: { '100': [200] } }),
    groupForSession: () => 100,
    readMembers: () => [{ qq: '42', card: '群友甲#5279', nickname: '群友甲昵称', aliases: ['群友甲'] }],
    now: () => Date.parse('2026-11-03T12:00:00+08:00'),
  })
  const value = reader.read({ groupId: 200, query: '群友甲', days: 3, limit: 20 }, 'session-100')
  assert.equal(value.matched, 1)
  assert.match(value.text, /我谈恋爱了/u)
})


test('即时摘要识别省略总结的问法及长消息，不误伤游戏总结', () => {
  for (const text of ['芋圆 今天群里聊了啥', '芋圆 刚才大家说了什么', '给我一份群聊周报', '请总结今天的群聊记录' + '。'.repeat(600)]) {
    assert.equal(isGroupChatDigestRequest(text), true, text.slice(0, 40))
  }
  for (const text of ['总结一下今天更新的守望补丁', '芋圆 今天吃什么', '我今天写周报好累']) {
    assert.equal(isGroupChatDigestRequest(text), false, text)
  }
})
