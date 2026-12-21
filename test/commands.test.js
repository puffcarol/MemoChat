/**
 * 命令层纯逻辑单测（v0.11.0）：解析 / 角色 / 文案。
 * 运行：pnpm test == node --test test/*.test.js
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  canRunCommand,
  formatActiveJoinControlReply,
  formatAgo,
  formatCommandHelp,
  formatDuration,
  formatNewSessionTitle,
  formatSpeechControlReply,
  formatStatusReply,
  isSpeechOwner,
  parseActiveJoinControl,
  parseCommand,
  parseSpeechControl,
} from '../lib/model/commands.js'

const PREFIXES = ['/dsh']
const parse = (text, options = {}) => parseCommand(text, { prefixes: PREFIXES, bare: true, ...options })

test('commands：裸写 / 前缀写法都能解析', () => {
  assert.deepEqual(parse('/new'), { name: 'new', args: '', form: 'bare', prefix: '/' })
  assert.deepEqual(parse(' /status '), { name: 'status', args: '', form: 'bare', prefix: '/' })
  assert.deepEqual(parse('/dsh new'), { name: 'new', args: '', form: 'prefix', prefix: '/dsh' })
  assert.deepEqual(parse('/dsh   stop'), { name: 'stop', args: '', form: 'prefix', prefix: '/dsh' })
  assert.deepEqual(parse('/new 修一下登录'), { name: 'new', args: '修一下登录', form: 'bare', prefix: '/' })
  assert.deepEqual(parse('/dsh new 发版'), { name: 'new', args: '发版', form: 'prefix', prefix: '/dsh' })
})

test('commands：别名与大小写', () => {
  assert.equal(parse('/NEW').name, 'new')
  assert.equal(parse('/reset').name, 'new')
  assert.equal(parse('/cancel').name, 'stop')
  assert.equal(parse('/info').name, 'status')
  assert.equal(parse('/菜单').name, 'help')
  assert.equal(parse('/?').name, 'help')
})

test('commands：只认白名单命令名，其余返回 null', () => {
  assert.equal(parse('/hello'), null)
  assert.equal(parse('你好 /new'), null)
  assert.equal(parse('/dsh'), null, '前缀后面没有命令名不算命令')
  assert.equal(parse('/dshnew'), null, '前缀后必须跟空白，不能粘着写')
  assert.equal(parse('/dsh 帮我看看这段代码'), null, '不是已知命令 → 交回直通')
  assert.equal(parse(''), null)
  assert.equal(parse(null), null)
  assert.equal(parse(undefined), null)
})

test('commands：bare=false 时只接受前缀写法', () => {
  assert.equal(parse('/new', { bare: false }), null)
  assert.equal(parse('/dsh new', { bare: false }).name, 'new')
})

test('commands：最长前缀优先', () => {
  const parsed = parseCommand('/dsh relay new', { prefixes: ['/dsh', '/dsh relay'], bare: false })
  assert.equal(parsed.name, 'new')
  assert.equal(parsed.prefix, '/dsh relay', '最长的前缀命中')
  const parsed2 = parseCommand('/dsh relay status', { prefixes: ['/dsh', '/dsh relay'], bare: false })
  assert.equal(parsed2.name, 'status')
  assert.equal(parsed2.prefix, '/dsh relay')
})

test('commands：角色校验只看群角色', () => {
  const event = (role) => ({ sender: { role } })
  assert.equal(canRunCommand(event('owner')), true)
  assert.equal(canRunCommand(event('admin')), true)
  assert.equal(canRunCommand(event('member')), false)
  assert.equal(canRunCommand(event('')), false)
  assert.equal(canRunCommand(null), false)
  assert.equal(canRunCommand(event('member'), ['member']), true)
})

test('commands：新会话标题（自定义 / 时间后缀）', () => {
  const now = new Date(2026, 0, 2, 3, 4, 5).getTime()
  assert.equal(formatNewSessionTitle('QQ群：测试群', { args: '  修 bug  ', now }), '修 bug')
  assert.equal(formatNewSessionTitle('QQ群：测试群', { now }), 'QQ群：测试群（03:04）')
  assert.equal(formatNewSessionTitle('QQ群：测试群', { args: 'x'.repeat(80), now }).length, 60)
})

test('commands：帮助文案带命令与前缀写法', () => {
  const text = formatCommandHelp({ prefixes: ['/dsh'] })
  for (const name of ['/new', '/stop', '/status', '/help']) assert.ok(text.includes(name), text)
  assert.ok(text.includes('/dsh new'), text)
})

test('commands：status 文案（有会话 / 无会话 / 闸门关）', () => {
  const now = new Date(2026, 0, 2, 3, 4, 5).getTime()
  const text = formatStatusReply({
    groupId: 100,
    groupName: '测试群',
    sessionTitle: 'QQ群：测试群',
    sessionId: 'session-1',
    projectDir: '/tmp/ws',
    gate: { enabled: true, jevThreshold: 0.7, debounceMs: 5000, fastMinReplyIntervalMs: 45000 },
    pendingMessages: 3,
    pendingGroups: 2,
    lastReplyAt: now - 5 * 60 * 1000,
    dshBusy: true,
    queue: 1,
    sendQueue: 2,
    now,
  })
  assert.ok(text.includes('【QQ relay 状态】'), text)
  assert.ok(text.includes('100（测试群）'), text)
  assert.ok(text.includes('session-1'), text)
  assert.ok(text.includes('阈值 0.70'), text)
  assert.ok(text.includes('去抖 5s'), text)
  assert.ok(text.includes('最小间隔 45s'), text)
  assert.ok(text.includes('待评估：3 条 / 2 批'), text)
  assert.ok(text.includes('最近发言：02:59:05（5 分钟前）'), text)
  assert.ok(text.includes('运行中：是'), text)

  const empty = formatStatusReply({ groupId: 100, gate: { enabled: false }, now })
  assert.ok(empty.includes('会话：未创建'), empty)
  assert.ok(empty.includes('闸门：关'), empty)
  assert.ok(empty.includes('最近发言：还没发过言'), empty)
})

test('commands：闭嘴 / 张嘴识别（容忍空白、标点、语气尾巴）', () => {
  for (const text of ['闭嘴', ' 闭嘴！', '闭 嘴。', '你给我闭嘴', '你闭嘴吧', '闭上嘴', '别说话', '安静点', '安静一会儿']) {
    assert.equal(parseSpeechControl(text), 'mute', text)
  }
  for (const text of ['张嘴', ' 张嘴！', '你张嘴', '可以说话了', '能说话了吗', '开口吧', '出来说话', '说话']) {
    assert.equal(parseSpeechControl(text), 'unmute', text)
  }
  // 不是指令：带别的内容 / 否定句 / 空值。
  assert.equal(parseSpeechControl('闭嘴 然后呢'), null)
  assert.equal(parseSpeechControl('不要闭嘴'), null)
  assert.equal(parseSpeechControl(''), null)
  assert.equal(parseSpeechControl(null), null)
})

test('commands：静音权限只认 ownerQq，不看群角色', () => {
  assert.equal(isSpeechOwner({ userId: 100000001 }, 100000001), true)
  assert.equal(isSpeechOwner({ userId: 100000001 }, 0), false)
  assert.equal(isSpeechOwner({ userId: 10001 }, 100000001), false)
  assert.equal(isSpeechOwner(null, 100000001), false)
  // 群主 / 管理员角色不是判定依据：函数根本不读 sender.role。
  assert.equal(isSpeechOwner({ userId: 10001, sender: { role: 'owner' } }, 100000001), false)
})

test('commands：张嘴回执 / 闭嘴保持静默', () => {
  assert.equal(formatSpeechControlReply('mute'), '')
  assert.equal(formatSpeechControlReply('unmute', { wasMuted: true }), '好，我回来啦')
  assert.equal(formatSpeechControlReply('unmute', { wasMuted: false }), '我一直能说话呀')
})

test('commands：时长与相对时间格式化', () => {
  assert.equal(formatDuration(5000), '5s')
  assert.equal(formatDuration(45000), '45s')
  assert.equal(formatDuration(2 * 60 * 60 * 1000), '2h')
  assert.equal(formatDuration(0), '0s')
  assert.equal(formatDuration(1500), '1.5s')
  assert.equal(formatAgo(100, 100 + 30 * 1000), '刚刚')
  assert.equal(formatAgo(100, 100 + 5 * 60 * 1000), '5 分钟前')
  assert.equal(formatAgo(100, 100 + 3 * 60 * 60 * 1000), '3 小时前')
  assert.equal(formatAgo(0), '')
})

test('commands：活跃接话开关解析与回执（开启 / 关闭）', () => {
  for (const text of [
    '可以在这个群随意接话了。',
    '可以在这个群随意接话',
    '可以在本群随意接话啦',
    '可以随意接话了',
    '开启活跃模式',
    '打开活跃模式',
    '在这个群开启活跃模式',
    '活跃模式开启',
  ]) {
    assert.equal(parseActiveJoinControl(text), 'enable', text)
  }
  for (const text of [
    '不要再随意接话',
    '不要再随意接话了',
    '不要接话了',
    '别接话了',
    '在这个群不要再随意接话了',
    '关闭活跃模式',
    '关掉活跃模式',
    '在这个群关闭活跃模式',
    '活跃模式关闭',
  ]) {
    assert.equal(parseActiveJoinControl(text), 'disable', text)
  }
  for (const text of ['今天怎么不接话啊', '随便聊聊', '闭嘴', '', null]) {
    assert.equal(parseActiveJoinControl(text), null, String(text))
  }
  assert.ok(formatActiveJoinControlReply('enable', { wasEnabled: false }).includes('活跃接话'))
  assert.ok(formatActiveJoinControlReply('disable', { wasEnabled: true }).includes('不主动接话'))
})
