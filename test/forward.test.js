/**
 * 合并转发解析单测（node:test，零依赖）：id 识别、NapCat / 标准两种返回形状、
 * transcript 格式与截断、图片路径回填。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  collectForwardNodes,
  detectForwardId,
  FORWARD_MAX_NODES,
  FORWARD_TRANSCRIPT_MAX_CHARS,
  formatForwardTranscript,
  normalizeForward,
} from '../lib/model/forward.js'

/** 用本地时间构造，避免断言依赖运行时区。 */
const T = new Date(2026, 9, 31, 2, 45, 45).getTime()

test('forward：从消息段 / raw_message 识别合并转发 id', () => {
  assert.equal(detectForwardId([{ type: 'forward', data: { id: '7702306454657402003' } }]), '7702306454657402003')
  assert.equal(detectForwardId([], '[CQ:forward,id=7702382018478626432]'), '7702382018478626432')
  assert.equal(detectForwardId([{ type: 'forward', data: { id: 123 } }]), '123')
  assert.equal(detectForwardId([{ type: 'text', data: { text: '[CQ:forward,id=1]' } }], '普通文本'), '')
  assert.equal(detectForwardId([], '普通文本'), '')
})

test('forward：NapCat 返回的 data.messages → 节点', () => {
  const nodes = collectForwardNodes({
    messages: [
      {
        user_id: 100000006,
        time: 1793385945,
        sender: { user_id: 100000006, nickname: 'QQ用户', card: '' },
        message: [{ type: 'text', data: { text: '今天花了一块钱呗' } }],
      },
      {
        user_id: 100000001,
        time: 1793385982,
        sender: { user_id: 100000001, nickname: '电气白兰地', card: 'momo' },
        message: [{ type: 'image', data: { url: 'https://example.com/a.jpg', file: 'a.jpg', sub_type: 0 } }],
      },
      {
        user_id: 205,
        time: 1793385990,
        sender: { user_id: 205, nickname: '甲', card: '' },
        message: [
          { type: 'face', data: { id: '14', faceText: '/微笑' } },
          { type: 'text', data: { text: '笑死' } },
        ],
      },
    ],
  })
  assert.equal(nodes.length, 3)
  assert.equal(nodes[0].name, 'QQ用户')
  assert.equal(nodes[0].text, '今天花了一块钱呗')
  assert.equal(nodes[0].timeMs, 1793385945000)
  assert.equal(nodes[1].name, 'momo', '群名片优先')
  assert.equal(nodes[1].text, '')
  assert.equal(nodes[1].media[0].kind, 'image')
  assert.equal(nodes[1].media[0].url, 'https://example.com/a.jpg')
  assert.equal(nodes[2].media[0].kind, 'face')
  assert.equal(nodes[2].text, '笑死')
})

test('forward：type=node 包装 / content 为 CQ 字符串也能读', () => {
  const nodes = collectForwardNodes({
    messages: [{
      type: 'node',
      data: {
        user_id: 7,
        nickname: '旧实现',
        time: 1793385945000,
        content: '看这个[CQ:image,file=x.jpg,url=https://example.com/x.jpg]好看',
      },
    }],
  })
  assert.equal(nodes.length, 1)
  assert.equal(nodes[0].text, '看这个好看')
  assert.equal(nodes[0].media[0].kind, 'image')
  assert.equal(nodes[0].media[0].url, 'https://example.com/x.jpg')
  assert.equal(nodes[0].timeMs, 1793385945000)
})

test('forward：transcript 带条数 / 时间 / 作者 / 图片路径', () => {
  const text = formatForwardTranscript([
    { name: 'QQ用户', timeMs: T, text: '今天花了一块钱呗', media: [] },
    { name: '电气白兰地', timeMs: T + 5000, text: '', media: [{ kind: 'image', status: 'saved', path: '.qq-relay/media/100/fwd-1-2.jpg' }] },
    { name: '甲', timeMs: T + 9000, text: '笑死', media: [{ kind: 'face', status: 'metadata', text: '/微笑' }] },
  ])
  const lines = text.split('\n')
  assert.equal(lines[0], '[合并转发的聊天记录 · 3 条]')
  assert.equal(lines[1], '[02:45:45] [QQ用户]：今天花了一块钱呗')
  assert.equal(lines[2], '[02:45:50] [电气白兰地]：[图片：.qq-relay/media/100/fwd-1-2.jpg]')
  assert.equal(lines[3], '[02:45:54] [甲]：[表情 /微笑] 笑死')
})

test('forward：transcript 截断（条数 / 单条长度 / 总长度）', () => {
  const many = Array.from({ length: 5 }, (_, index) => ({ name: '甲', timeMs: T, text: '消息' + String(index), media: [] }))
  const byNodes = formatForwardTranscript(many, { maxNodes: 2 })
  assert.ok(byNodes.includes('消息0'), byNodes)
  assert.ok(!byNodes.includes('消息2'), byNodes)
  assert.ok(byNodes.includes('[后面的 3 条聊天记录太长，未展开]'), byNodes)

  const long = formatForwardTranscript([{ name: '甲', timeMs: T, text: '长'.repeat(30), media: [] }], { maxText: 10 })
  assert.ok(long.includes('长'.repeat(10) + '…'), long)
  assert.ok(!long.includes('长'.repeat(11)), long)

  const byChars = formatForwardTranscript(many, { maxChars: 60 })
  assert.ok(byChars.includes('未展开'), byChars)
})

test('forward：默认上限 100 条 / 整段 8000 字（v0.34.19）', () => {
  assert.equal(FORWARD_MAX_NODES, 100)
  assert.equal(FORWARD_TRANSCRIPT_MAX_CHARS, 8000)
  const nodes = Array.from({ length: 100 }, (_, index) => ({ name: '甲', timeMs: T, text: '消息' + String(index), media: [] }))
  const full = formatForwardTranscript(nodes)
  assert.ok(full.includes('消息0'), full)
  assert.ok(full.includes('消息99'), full)
  assert.ok(!full.includes('未展开'), full)
  assert.ok(full.includes('[合并转发的聊天记录 · 100 条]'), full)

  const over = formatForwardTranscript([...nodes, { name: '甲', timeMs: T, text: '消息100', media: [] }])
  assert.ok(over.includes('消息99'), over)
  assert.ok(!over.includes('消息100'), over)
  assert.ok(over.includes('[后面的 1 条聊天记录太长，未展开]'), over)
})

test('forward：normalizeForward 容忍脏数据', () => {
  assert.equal(normalizeForward(null), null)
  assert.equal(normalizeForward({}), null)
  assert.deepEqual(normalizeForward({ id: '1', count: 3, text: '[合并转发的聊天记录 · 3 条]' }), {
    id: '1', count: 3, text: '[合并转发的聊天记录 · 3 条]', missing: false,
  })
  assert.deepEqual(normalizeForward({ id: '2', missing: true }), { id: '2', count: 0, text: '', missing: true })
})
