process.env.DSH_QQ_DECORATION_GROUPS = '200000001'
process.env.DSH_QQ_UNLIMITED_GROUPS = '200000002'
/**
 * relay 单测：用假 ctx / 假 client / 假 api 验证入向判定与出向回发。
 * 运行：pnpm test  ==  node --test test/*.test.js
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { normalizeConfig } from '../lib/model/config.js'
import { createMappingStore } from '../lib/model/mapping.js'
import { createStateStore } from '../lib/model/state.js'
import { createChatLog, localDateKey } from '../lib/model/chat-log.js'
import { chatRootFor, ensureRelayDir, projectDirFor } from '../lib/model/project.js'
import { ACK_TEXT } from '../lib/model/reply.js'
import { OUTBOUND_FILE_MAX_BYTES, OUTBOUND_IMAGE_MAX_BYTES, OUTBOUND_VIDEO_MAX_BYTES } from '../lib/model/media.js'
import { KAOMOJI_CATEGORIES } from '../lib/model/kaomoji.js'
import { createRelay } from '../lib/controller/relay.js'
import { COST_OWNER_ONLY_REPLY, createUsageLedger } from '../lib/model/usage.js'
import { MEMORY_OWNER_ONLY_REPLY } from '../lib/model/memory-command.js'

const flush = async () => {
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function createHarness(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-qq-relay-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const handlers = new Map()
  const calls = { create: [], rename: [], prompt: [], attach: [], workspace: [], sends: [], replies: [], cancel: [], images: [], videos: [], files: [], pokes: [], memberInfo: [], memberList: [], groupInfo: [], fileUrls: [], forwards: [] }

  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    on(name, handler) {
      if (!handlers.has(name)) handlers.set(name, new Set())
      handlers.get(name).add(handler)
      return () => handlers.get(name)?.delete(handler)
    },
    emit(name, ...args) {
      for (const handler of [...(handlers.get(name) ?? [])]) handler(...args)
    },
    agentPresets: { register(definition) { calls.archivePreset = definition; return () => {} } },
    sessionController: {
      async resolveAgent(sessionId) {
        if (sessionId === 'session-missing') return { error: Object.assign(new Error('session no longer exists'), { code: 'session/not-found' }) }
        if (sessionId === 'session-busy') return { error: Object.assign(new Error('session writer is active'), { code: 'session/writer-held' }) }
        if (options.policyUnavailable) throw new Error('tools unavailable')
        const agent = { ctx: { get: () => ({
          guard(fn) { calls.policyGuard = fn },
          ...(options.strictToolRegistry ? { view: () => ({ restrictableNames: new Set(['qq_send', 'ow_remember', 'qq_group_chat']) }) } : {}),
          restrict(filter) {
            if (options.strictToolRegistry && filter.allow.some(name => !['qq_send','ow_remember','qq_group_chat'].includes(name))) throw new Error('tools.restrict() names unknown global tools: web_search, web_fetch, read_image')
            calls.policyFilter = filter
          },
        }) } }
        return options.directAgent ? agent : { agent }
      },
      async create(request) {
        calls.create.push(request)
        if (options.presetFails === true && typeof request.agentPreset === 'string' && request.agentPreset !== '') {
          throw new Error('Unknown agent preset: ' + request.agentPreset)
        }
        return { sessionId: 'session-' + String(calls.create.length) }
      },
      async rename(request) { calls.rename.push(request) },
      async prompt(request, signal) {
        assert.ok(signal instanceof AbortSignal, '公开SessionController需要AbortSignal')
        calls.prompt.push(request); return { accepted: true }
      },
      cancel(request) { calls.cancel.push(request); return { accepted: true } },
    },
    workspaceRegistry: {
      async create(path) {
        calls.workspace.push(path)
        return {
          path,
          async attachSession(sessionId) {
            // v0.21.1 回归：模拟宿主热重载后缓存的 Workspace 实体失效。
            if (typeof options.workspaceAttachFails === 'number' && options.workspaceAttachFails > 0) {
              options.workspaceAttachFails -= 1
              throw new Error('workspace registry restarted')
            }
            calls.attach.push(sessionId)
          },
        }
      },
    },
  }

  const clientHandlers = new Map()
  const client = {
    connected: options.connected !== false,
    on(name, handler) {
      if (!clientHandlers.has(name)) clientHandlers.set(name, new Set())
      clientHandlers.get(name).add(handler)
      return () => { clientHandlers.get(name)?.delete(handler) }
    },
    emit(name, payload) {
      for (const handler of [...(clientHandlers.get(name) ?? [])]) handler(payload)
    },
    isOpen() { return this.connected },
  }
  const api = {
    async call(action, params, timeoutMs) {
      if (action !== 'get_group_msg_history') throw new Error('unexpected action: ' + action)
      calls.history ??= []
      calls.history.push(params)
      calls.historyTimeoutMs ??= []
      calls.historyTimeoutMs.push(timeoutMs)
      if (options.historyPage) return { status: 'ok', retcode: 0, data: { messages: await options.historyPage(params) } }
      return { status: 'ok', retcode: 0, data: { messages: [] } }
    },
    async sendGroupText(groupId, text) {
      calls.sends.push({ groupId, text })
      return { status: 'ok', retcode: 0, data: { message_id: 'm' + String(calls.sends.length) } }
    },
    async sendGroupReply(groupId, messageId, text) {
      calls.replies.push({ groupId, messageId, text })
      if (options.replyFails === true) {
        return { status: 'failed', retcode: 1200, message: '引用消息不存在', data: null }
      }
      calls.sends.push({ groupId, text })
      return { status: 'ok', retcode: 0, data: { message_id: 'r' + String(calls.replies.length) } }
    },
    async sendGroupImage(groupId, file, summary = '') {
      calls.images.push({ groupId, file, summary })
      if (options.imageFails === true) return { status: 'failed', retcode: 1200, message: '图片发送失败', data: null }
      return { status: 'ok', retcode: 0, data: { message_id: 'i' + String(calls.images.length) } }
    },
    async sendGroupVideo(groupId, file) {
      calls.videos.push({ groupId, file })
      if (options.videoFails === true) return { status: 'failed', retcode: 1200, message: '视频发送失败', data: null }
      return { status: 'ok', retcode: 0, data: { message_id: 'v' + String(calls.videos.length) } }
    },
    async uploadGroupFile(groupId, file, name) {
      calls.files.push({ groupId, file, name })
      if (options.fileFails === true) return { status: 'failed', retcode: 1200, message: '文件上传失败', data: null }
      return { status: 'ok', retcode: 0, data: { file_id: 'f' + String(calls.files.length) } }
    },
    async getGroupMemberInfo(groupId, userId) {
      calls.memberInfo.push({ groupId, userId })
      if (options.memberInfoFails === true) return { status: 'failed', retcode: 1200, data: null, message: '成员不存在' }
      return {
        status: 'ok',
        retcode: 0,
        data: { user_id: userId, nickname: options.memberNickname ?? ('群友' + String(userId)), card: options.memberCard ?? '' },
      }
    },
    async getGroupMemberList(groupId) {
      calls.memberList.push({ groupId })
      if (options.memberListFails === true) return { status: 'failed', retcode: 1200, data: null, message: '拉取成员失败' }
      return {
        status: 'ok',
        retcode: 0,
        data: options.members ?? [
          { user_id: 999, nickname: '芋圆', card: '芋圆' },
          { user_id: 201, nickname: '甲', card: '甲' },
          { user_id: 202, nickname: '乙', card: '' },
        ],
      }
    },
    async getGroupInfo(groupId) {
      calls.groupInfo.push(groupId)
      return { status: 'ok', retcode: 0, data: { group_id: String(groupId), group_name: options.groupName ?? '测试群' } }
    },
    async groupPoke(groupId, userId) {
      calls.pokes.push({ groupId, userId })
      if (options.pokeFails === true) return { status: 'failed', retcode: 1200, message: '戳一戳失败', data: null }
      return { status: 'ok', retcode: 0, data: null }
    },
    async getGroupFileUrl(groupId, fileId, busid = 0) {
      calls.fileUrls.push({ groupId, fileId, busid })
      if (options.fileUrlFails === true) return { status: 'failed', retcode: 1200, message: '文件不存在', data: null }
      return { status: 'ok', retcode: 0, data: { url: options.fileUrl ?? 'https://example.com/file' } }
    },
    async getForwardMessage(id) {
      calls.forwards.push({ id })
      if (options.forwardFails === true) return { status: 'failed', retcode: 1200, message: '转发不存在', data: null }
      return { status: 'ok', retcode: 0, data: options.forwardData ?? { messages: [] } }
    },
  }

  const config = normalizeConfig({
    wsUrl: 'ws://127.0.0.1:3001',
    accessToken: 'token',
    selfId: 999,
    groups: options.groups ?? [100],
    workspace: dir,
    commandPrefixes: ['/dsh'],
    // 主人 QQ（v0.34.0 静音指令只认这个号；默认 0 = 没人能静音）。
    ownerQq: options.ownerQq,
    selfBirthday: options.selfBirthday,
    gate: options.gate,
    // 代答默认关闭；需要时由用例显式传入（v0.18.0）。
    proxyReply: options.proxyReply,
    // 角色预设 / 轻量人设（v0.19.0）：默认空 / 关闭。
    agentPreset: options.agentPreset,
    persona: options.persona,
    // 单测默认关掉回复体验增强（引用 / 连发合并 / 处理中占位），避免每条消息多等窗口。
    reply: options.reply ?? { quote: false, mergeWindowMs: 0, ackDelayMs: 0 },
    // 会话轮换（v0.34.51）：默认用生产阈值，需要触发时由用例传入小阈值。
    rotate: options.rotate,
    replyChunkSize: options.replyChunkSize,
    // 戳一戳默认不限冷却，避免测试里第二次戳被冷却吞掉（冷却行为单独测）。
    poke: options.poke ?? { cooldownMs: 0 },
    files: options.files ?? {},
    knownUsers: options.knownUsers,
  }).config

  const mapping = createMappingStore(join(dir, 'mapping.json'))
  for (const seed of options.seedMapping ?? []) {
    mapping.set(seed.groupId, { sessionId: seed.sessionId, workspacePath: seed.workspacePath ?? dir, title: 'seed', createdAt: Date.parse('2026-11-08T20:00:00+08:00') })
  }
  const state = createStateStore({ dir: join(dir, 'state') })
  const chatLog = createChatLog({
    // 与组合根一致：聊天日志落在群项目的 .qq-relay/chat 下
    rootFor: (groupId) => {
      const projectDir = projectDirFor({ config, mapping, groupId })
      ensureRelayDir(projectDir)
      return chatRootFor(projectDir)
    },
    retentionDays: 7,
  })
  // 默认把联网 / 识图额度放大，避免旧用例连续调用被挡；限流用例自己传小额度。
  const relay = createRelay({ ctx, config, logger: options.logger ?? null, client, api, mapping, state, chatLog, usageLedger: options.usageLedger ?? null, classifier: options.classifier ?? null, interceptors: options.interceptors ?? [], limits: options.limits ?? { webLimitCalls: 1000, webLimitWindowMs: 60 * 1000, imageLimitCalls: 1000, imageLimitWindowMs: 60 * 1000 }, fetchImpl: options.fetchImpl ?? null, now: options.now ?? (() => Date.parse('2026-11-08T20:00:00+08:00')), owKnowledge: options.owKnowledge, owSources: options.owSources ?? { read: async () => ({ ok: false, kind: 'wiki', sources: [], checked: [], errors: [] }) } })
  relay.start()

  t.after(() => relay.stop())
  return { relay, ctx, calls, mapping, state, chatLog, config, client, dir }
}

test('击鼓传花实时入口：高峰期未点名消息、表情计数，去重和自身消息排除', async t => {
  const { relay, calls } = createHarness(t, { now: () => Date.parse('2026-11-26T15:00:00+08:00') })
  relay.handleRawEvent(atEvent('介绍猪猪炸弹', { message_id: 899 }))
  relay.handleRawEvent(atEvent('猪猪炸弹 2-2', { message_id: 900 }))
  relay.handleRawEvent(textEvent('第一条', { message_id: 901 }))
  relay.handleRawEvent(textEvent('第一条', { message_id: 901 }))
  relay.handleRawEvent(textEvent('机器人自身', { user_id: 999, message_id: 902 }))
  relay.handleRawEvent(groupEvent({ message_id: 903, message: [{ type: 'face', data: { id: '1' } }], raw_message: '[CQ:face,id=1]' }))
  await flush()
  assert.equal(calls.prompt.length, 0)
  const output = JSON.stringify([calls.sends, calls.replies])
  assert.match(output, /来玩猪猪炸弹/)
  assert.match(output, /藏好炸弹/)
  assert.match(output, /你是猪！第 2 条/)
  assert.match(output, /903/)
})

test('猪猪炸弹：文字叫名字开局、查询、取消均直接处理，不派发模型', async t => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(textEvent('芋圆 启动猪猪炸弹 100-100', { message_id: 910 }))
  relay.handleRawEvent(textEvent('普通聊天', { message_id: 911 }))
  relay.handleRawEvent(textEvent('芋圆，现在猪猪炸弹到第几条消息了', { message_id: 912 }))
  relay.handleRawEvent(textEvent('芋圆 猪猪炸弹为什么没有爆', { message_id: 913 }))
  relay.handleRawEvent(textEvent('芋圆 取消猪猪炸弹', { message_id: 914 }))
  relay.handleRawEvent(textEvent('芋圆 怎么还没启动猪猪炸弹', { message_id: 915 }))
  await flush()
  const output = JSON.stringify([calls.sends, calls.replies])
  assert.match(output, /藏好炸弹/)
  assert.match(output, /已经数了 1 条/)
  assert.match(output, /炸弹收起来/)
  assert.match(output, /没有藏着的炸弹/)
  assert.equal(calls.prompt.length, 0)
})

function groupEvent(overrides = {}) {
  return {
    post_type: 'message',
    message_type: 'group',
    self_id: 999,
    group_id: 100,
    group_name: '测试群',
    user_id: 205,
    message_id: 1,
    time: 1792340775,
    sender: { user_id: 205, nickname: 'tester', card: '', role: 'owner' },
    message: [
      { type: 'at', data: { qq: '999' } },
      { type: 'text', data: { text: ' ' } },
      { type: 'text', data: { text: '你好' } },
    ],
    raw_message: '[CQ:at,qq=999] 你好',
    ...overrides,
  }
}

function textEvent(text, overrides = {}) {
  return groupEvent({
    message: [{ type: 'text', data: { text } }],
    raw_message: text,
    ...overrides,
  })
}

/** @ 芋圆 + 一段文本（v0.34.0 静音指令测试用）。 */
function atEvent(text, overrides = {}) {
  return groupEvent({
    message: [
      { type: 'at', data: { qq: '999' } },
      { type: 'text', data: { text: ' ' + text } },
    ],
    raw_message: '[CQ:at,qq=999] ' + text,
    ...overrides,
  })
}

/** @ 其他人（不是芋圆）+ 一段文本（v0.34.38：点名她时仍要接）。 */
function atOtherEvent(text, overrides = {}) {
  return groupEvent({
    message: [
      { type: 'at', data: { qq: '100000023' } },
      { type: 'text', data: { text: ' ' + text } },
    ],
    raw_message: '[CQ:at,qq=100000023] ' + text,
    ...overrides,
  })
}

/** OneBot 11 戳一戳通知（NapCat：notice_type=notify + sub_type=poke）。 */
function pokeEvent(overrides = {}) {
  return {
    post_type: 'notice',
    notice_type: 'notify',
    sub_type: 'poke',
    self_id: 999,
    group_id: 100,
    user_id: 205,
    target_id: 999,
    time: 1792340775,
    ...overrides,
  }
}

/** NapCat 群文件上传通知。 */
function groupFileEvent(overrides = {}) {
  return {
    post_type: 'notice',
    notice_type: 'group_upload',
    self_id: 999,
    group_id: 100,
    user_id: 205,
    time: 1792401431,
    file: { id: 'file-1', name: '报告.pdf', size: 12, busid: 0 },
    ...overrides,
  }
}

test('relay：workspace 挂载失败时丢缓存重试一次（v0.21.1 回归）', async (t) => {
  const { relay, calls } = createHarness(t, { workspaceAttachFails: 1 })
  relay.handleRawEvent(groupEvent())
  await flush()

  assert.deepEqual(calls.attach, ['session-1'], '重试后应挂载成功')
  assert.equal(calls.workspace.length, 2, '第一次失败后应丢弃缓存、重新 create')
  assert.deepEqual(relay.snapshot().workspaceAttachIssues, [])
})

test('relay：workspace 一直挂不上时记录 attachIssues（状态页提示「未分组」）', async (t) => {
  const { relay } = createHarness(t, { workspaceAttachFails: 2 })
  relay.handleRawEvent(groupEvent())
  await flush()

  const issues = relay.snapshot().workspaceAttachIssues
  assert.equal(issues.length, 1)
  assert.equal(issues[0].groupId, 100)
  assert.equal(issues[0].sessionId, 'session-1')
  assert.equal(issues[0].error.includes('workspace registry restarted'), true)
})

test('relay：启动时把映射里的历史会话补挂回 workspace（修复未分组）', async (t) => {
  const { calls } = createHarness(t, {
    seedMapping: [{ groupId: 100, sessionId: 'session-old' }],
  })
  await flush()

  assert.equal(calls.attach.includes('session-old'), true, '启动补挂应挂上旧会话')
})

test('relay：@ 消息直通、建会话、prompt 带群名 / 时间 / @ 标记 / 历史指针', async (t) => {
  const { relay, calls, mapping, config } = createHarness(t)
  relay.handleRawEvent(groupEvent())
  await flush()

  assert.equal(calls.create.length, 1)
  assert.equal(calls.rename[0].title, 'QQ群：测试群')
  assert.deepEqual(calls.attach, ['session-1'])
  assert.equal(calls.prompt.length, 1)
  const text = calls.prompt[0].content[0].text
  assert.ok(text.startsWith('[QQ群：测试群（100）] '), text)
  assert.ok(text.includes('新消息 1 条（直通：@）'), text)
  assert.ok(text.includes('[tester]（@你）你好'), text)
  assert.ok(text.includes('[历史记录：.qq-relay/chat/100/'), text)
  assert.equal(calls.prompt[0].sessionId, 'session-1')
  assert.equal(calls.create[0].cwd, config.workspace, '会话 cwd 用群项目目录')
  assert.equal(mapping.get(100).sessionId, 'session-1')
  assert.equal(mapping.get(100).workspacePath, config.workspace)
})

test('relay：聊天日志与 .qq-relay 落在群项目目录（含 @ / 引用元信息）', async (t) => {
  const { relay, dir } = createHarness(t)
  relay.handleRawEvent(groupEvent({
    message_id: 71,
    message: [{ type: 'text', data: { text: '记录我' } }],
    raw_message: '记录我',
  }))
  relay.handleRawEvent(groupEvent({ message_id: 72 }))
  relay.handleRawEvent(groupEvent({
    message_id: 73,
    message: [{ type: 'reply', data: { id: '42' } }, { type: 'text', data: { text: '引用我' } }],
    raw_message: '[CQ:reply,id=42] 引用我',
  }))
  await flush()

  assert.equal(readFileSync(join(dir, '.qq-relay', '.gitignore'), 'utf8'), '*\n')
  const chatDir = join(dir, '.qq-relay', 'chat', '100')
  const files = readdirSync(chatDir)
  assert.equal(files.length, 1)
  const records = readFileSync(join(chatDir, files[0]), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  assert.equal(records.length, 3)
  assert.deepEqual(records.map((record) => record.messageId).sort(), ['71', '72', '73'])
  assert.equal(records.every((record) => record.groupId === '100'), true, '每条记录都带 groupId')

  const plain = records.find((record) => record.messageId === '71')
  assert.equal(plain.text, '记录我')
  assert.equal(plain.mentionsSelf, false)

  const mention = records.find((record) => record.messageId === '72')
  assert.equal(mention.mentionsSelf, true, '日志要保留 @ 元信息')
  assert.equal(mention.replyToId, null)

  const quote = records.find((record) => record.messageId === '73')
  assert.equal(quote.replyToId, '42', '日志要保留引用元信息')
  assert.equal(quote.mentionsSelf, false)
})

test('relay：图片消息下载到 .qq-relay/media 并写进聊天日志', async (t) => {
  const body = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    headers: { get: (name) => (String(name).toLowerCase() === 'content-type' ? 'image/png' : null) },
    async arrayBuffer() { return body },
  })
  const { relay, dir } = createHarness(t, { fetchImpl })
  relay.handleRawEvent(groupEvent({
    message_id: 81,
    message: [{ type: 'image', data: { file: 'x.png', url: 'https://example.com/x.png', sub_type: 0 } }],
    raw_message: '[CQ:image,file=x.png,url=https://example.com/x.png]',
  }))
  await wait(30)

  const dateKey = localDateKey(1792340775 * 1000)
  const mediaFile = join(dir, '.qq-relay', 'media', '100', dateKey, '81-0.png')
  assert.equal(existsSync(mediaFile), true, '图片应下载到 .qq-relay/media')
  assert.equal(readFileSync(mediaFile).length, body.length)

  const chatDir = join(dir, '.qq-relay', 'chat', '100')
  const records = readFileSync(join(chatDir, readdirSync(chatDir)[0]), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  const record = records.find((item) => item.messageId === '81')
  assert.equal(record.media.length, 1)
  assert.equal(record.media[0].status, 'saved')
  assert.equal(record.media[0].path, '.qq-relay/media/100/' + dateKey + '/81-0.png')
  assert.equal(existsSync(join(dir, record.media[0].path)), true, '日志里的相对路径可直接访问')
})

test('relay：@ 带图且无文本时，prompt 带媒体标记并转给 DSH', async (t) => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    headers: { get: (name) => (String(name).toLowerCase() === 'content-type' ? 'image/png' : null) },
    async arrayBuffer() { return Buffer.from([1, 2, 3]) },
  })
  const { relay, calls } = createHarness(t, { fetchImpl })
  relay.handleRawEvent(groupEvent({
    message_id: 82,
    message: [
      { type: 'at', data: { qq: '999' } },
      { type: 'image', data: { file: 'y.png', url: 'https://example.com/y.png', sub_type: 0 } },
    ],
    raw_message: '[CQ:at,qq=999][CQ:image,file=y.png,url=https://example.com/y.png]',
  }))
  await wait(30)

  assert.equal(calls.prompt.length, 1)
  const text = calls.prompt[0].content[0].text
  assert.ok(text.includes('（直通：@）'), text)
  assert.ok(text.includes('（@你）'), text)
  assert.ok(text.includes('[图片：.qq-relay/media/100/'), text)
})

test('relay：媒体下载失败时聊天日志记 failed 且不阻断消息', async (t) => {
  const fetchImpl = async () => ({ ok: false, status: 403, headers: { get: () => null }, async arrayBuffer() { return Buffer.alloc(0) } })
  const { relay, calls, dir } = createHarness(t, { fetchImpl })
  relay.handleRawEvent(groupEvent({
    message_id: 83,
    message: [
      { type: 'at', data: { qq: '999' } },
      { type: 'image', data: { file: 'z.png', url: 'https://example.com/z.png', sub_type: 0 } },
    ],
    raw_message: '[CQ:at,qq=999][CQ:image,file=z.png,url=https://example.com/z.png]',
  }))
  await wait(30)

  const chatDir = join(dir, '.qq-relay', 'chat', '100')
  const records = readFileSync(join(chatDir, readdirSync(chatDir)[0]), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  const record = records.find((item) => item.messageId === '83')
  assert.equal(record.media[0].status, 'failed')
  assert.equal(record.media[0].reason, 'http-403')
  assert.equal(calls.prompt.length, 1, '下载失败不阻断直通')
  assert.ok(calls.prompt[0].content[0].text.includes('[媒体下载失败]'))
})

test('relay：同一条 message_id 只处理一次', async (t) => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(groupEvent())
  relay.handleRawEvent(groupEvent())
  await flush()
  assert.equal(calls.prompt.length, 1)
  assert.equal(calls.create.length, 1)
})

test('relay：非白名单群直接丢弃', async (t) => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(groupEvent({ group_id: 200 }))
  await flush()
  assert.equal(calls.prompt.length, 0)
  assert.equal(calls.create.length, 0)
})

test('relay：普通消息落聊天日志但不直通', async (t) => {
  const { relay, calls, chatLog } = createHarness(t)
  relay.handleRawEvent(groupEvent({
    message: [{ type: 'text', data: { text: '随便聊聊' } }],
    raw_message: '随便聊聊',
  }))
  await flush()
  assert.equal(calls.prompt.length, 0)
  // 事件自带固定 time，不能拿「当前时间前一小时」当窗口（会随时间腐烂）；窗口从 0 起。
  const records = chatLog.readRecent(100, 0)
  assert.equal(records.length, 1)
  assert.equal(records[0].text, '随便聊聊')
})

test('relay：命令前缀直通', async (t) => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(groupEvent({
    message_id: 2,
    message: [{ type: 'text', data: { text: '/dsh 状态' } }],
    raw_message: '/dsh 状态',
  }))
  await flush()
  assert.equal(calls.prompt.length, 1)
  const text = calls.prompt[0].content[0].text
  assert.ok(text.includes('（直通：命令）'), text)
  assert.ok(text.includes('[tester] /dsh 状态'), text)
})

test('relay：引用 bot 自己的消息直通，引用别人的消息不直通（v0.18.0）', async (t) => {
  const { relay, ctx, calls } = createHarness(t)
  // 先让 bot 发一条消息：默认配置 quote=false → 走普通发送，fake api 返回 message_id=m1
  relay.handleRawEvent(groupEvent({ message_id: 3 }))
  await flush()
  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 1,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '先回一句' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()
  assert.equal(calls.sends.length, 1)

  // 引用 bot 的消息 → 直通
  relay.handleRawEvent(groupEvent({
    message_id: 4,
    raw_message: '[CQ:reply,id=m1] 在吗',
    message: [{ type: 'reply', data: { id: 'm1' } }, { type: 'text', data: { text: '在吗' } }],
  }))
  await flush()
  assert.equal(calls.prompt.length, 2)
  const text = calls.prompt[1].content[0].text
  assert.ok(text.includes('（直通：引用）'), text)
  assert.ok(text.includes('[tester]（引用 m1）在吗'), text)

  // 引用别人的消息（该 id 不是 bot 发的）→ 不直通，只落聊天日志
  relay.handleRawEvent(groupEvent({
    message_id: 5,
    raw_message: '[CQ:reply,id=42] 在吗',
    message: [{ type: 'reply', data: { id: '42' } }, { type: 'text', data: { text: '在吗' } }],
  }))
  await flush()
  assert.equal(calls.prompt.length, 2)
})

test('relay：@ 别人 / @全体成员的消息不触发会话（v0.18.0）', async (t) => {
  const classifierCalls = []
  const classifier = {
    async classify(input) {
      classifierCalls.push(input)
      return { reply: true, confidence: 1, reason: '测试', targetMsgIds: [] }
    },
  }
  const { relay, calls, state } = createHarness(t, { gate: { enabled: true, debounce: '10ms' }, classifier })
  state.update(100, { lastBotSpeakAt: Date.parse('2026-11-08T20:00:00+08:00') - 1000 })
  const atOther = (qq, id) => groupEvent({
    message_id: id,
    message: [{ type: 'at', data: { qq } }, { type: 'text', data: { text: ' 你好' } }],
    raw_message: '[CQ:at,qq=' + qq + '] 你好',
  })
  relay.handleRawEvent(atOther('205', 51))
  relay.handleRawEvent(atOther('all', 52))
  await wait(120)
  assert.equal(calls.prompt.length, 0)
  assert.equal(classifierCalls.length, 0, '@ 别人的消息不应该进闸门')
})

test('relay：代答默认关闭 —— @ 名单外的人不触发（v0.18.0）', async (t) => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(groupEvent({
    message_id: 61,
    message: [{ type: 'at', data: { qq: '305' } }, { type: 'text', data: { text: ' 帮我看下' } }],
    raw_message: '[CQ:at,qq=305] 帮我看下',
  }))
  await flush()
  assert.equal(calls.prompt.length, 0)
})

test('relay：代答开启且目标沉默 → 代答直通（v0.18.0）', async (t) => {
  const { relay, calls } = createHarness(t, {
    proxyReply: { enabled: true, targets: ['305'], silenceWindow: '10m' },
  })
  relay.handleRawEvent(groupEvent({
    message_id: 62,
    message: [{ type: 'at', data: { qq: '305' } }, { type: 'text', data: { text: ' 帮我看下' } }],
    raw_message: '[CQ:at,qq=305] 帮我看下',
  }))
  await flush()
  assert.equal(calls.prompt.length, 1)
  const text = calls.prompt[0].content[0].text
  assert.ok(text.includes('（直通：代答）'), text)
  assert.ok(text.includes('[tester]（@群友305）'), text)
  assert.ok(text.includes('[代答：'), text)
  assert.ok(text.includes('请代 TA 回应'), text)
})

test('relay：代答名单支持群名片 / 昵称匹配', async (t) => {
  const { relay, calls } = createHarness(t, {
    memberNickname: '群主',
    proxyReply: { enabled: true, targets: ['群主'], silenceWindow: '10m' },
  })
  relay.handleRawEvent(groupEvent({
    message_id: 63,
    message: [{ type: 'at', data: { qq: '305' } }, { type: 'text', data: { text: ' 问个事' } }],
    raw_message: '[CQ:at,qq=305] 问个事',
  }))
  await flush()
  assert.equal(calls.prompt.length, 1)
  const text = calls.prompt[0].content[0].text
  assert.ok(text.includes('（直通：代答）'), text)
  assert.ok(text.includes('（@群主）'), text)
})

test('relay：代答目标最近发过言时不代答', async (t) => {
  const { relay, calls } = createHarness(t, {
    proxyReply: { enabled: true, targets: ['305'], silenceWindow: '10m' },
  })
  const nowSec = Math.floor(Date.parse('2026-11-08T20:00:00+08:00') / 1000)
  relay.handleRawEvent(groupEvent({
    message_id: 64,
    time: nowSec - 30,
    user_id: 305,
    sender: { user_id: 305, nickname: '群主', card: '', role: 'member' },
    message: [{ type: 'text', data: { text: '我在' } }],
    raw_message: '我在',
  }))
  relay.handleRawEvent(groupEvent({
    message_id: 65,
    message: [{ type: 'at', data: { qq: '305' } }, { type: 'text', data: { text: ' 问个事' } }],
    raw_message: '[CQ:at,qq=305] 问个事',
  }))
  await flush()
  assert.equal(calls.prompt.length, 0)
})

test('relay：turn/end 收集 assistant 文本并回发', async (t) => {
  const { relay, ctx, calls, state, chatLog } = createHarness(t)
  relay.handleRawEvent(groupEvent())
  await flush()

  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 3,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 3, message: { content: [{ type: 'reasoning', text: '思考' }, { type: 'text', text: '你好呀' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 3, reason: { kind: 'completed' } },
  })
  await flush()

  assert.deepEqual(calls.sends, [{ groupId: 100, text: '你好呀' }])
  assert.ok(state.get(100).lastBotSpeakAt > 0)

  // bot 自己的发言也写进聊天日志，供 jev 分类器当上下文
  const botRecord = chatLog.readRecent(100, 0).find((record) => record.role === 'bot')
  assert.equal(botRecord.text, '你好呀')
})

test('relay：非本轮的 turn/end 不回发', async (t) => {
  const { relay, ctx, calls } = createHarness(t)
  relay.handleRawEvent(groupEvent())
  await flush()

  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 3,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 3, message: { content: [{ type: 'text', text: '你好呀' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 4, reason: { kind: 'completed' } },
  })
  await flush()
  assert.equal(calls.sends.length, 0)
})

test('relay：3200字回复完整分片发送', async (t) => {
  const { relay, ctx, calls } = createHarness(t)
  relay.handleRawEvent(groupEvent())
  await flush()

  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 1,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: 'y'.repeat(3200) }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()

  assert.equal(calls.sends.length, 3)
  assert.ok(calls.sends.every(item => item.text.length <= 1500))
  assert.equal(calls.sends.map(item=>item.text).join(''),'y'.repeat(3200))
})

test('relay：闸门不再接没喊她的普通消息（v0.34.4）', async (t) => {
  const classifierCalls = []
  const classifier = {
    async classify(input) {
      classifierCalls.push(input)
      return { reply: true, confidence: 0.9, reason: '测试', targetMsgIds: [] }
    },
  }
  const { relay, calls, state } = createHarness(t, { gate: { enabled: true, debounce: '20ms' }, classifier })
  state.update(100, { lastBotSpeakAt: Date.parse('2026-11-08T20:00:00+08:00') - 1000 })
  relay.handleRawEvent(textEvent('第一条', { message_id: 11 }))
  relay.handleRawEvent(textEvent('第二条', { message_id: 12 }))
  await wait(150)

  assert.equal(classifierCalls.length, 0, '没喊她连分类器都不跑')
  assert.equal(calls.prompt.length, 0, '不能因为她自己开闸门就冒出来')
  assert.equal(state.get(100).dshBusy, false)
})

test('relay：闸门开启时 @ 直通立即派发，不调用分类器', async (t) => {
  const classifierCalls = []
  const classifier = {
    async classify(input) {
      classifierCalls.push(input)
      return { reply: false, confidence: 0, reason: '不需要', targetMsgIds: [] }
    },
  }
  const { relay, calls } = createHarness(t, { gate: { enabled: true, debounce: '10ms' }, classifier })
  relay.handleRawEvent(groupEvent({ message_id: 21 }))
  await flush()
  assert.equal(calls.prompt.length, 1)

  await wait(80)
  assert.equal(classifierCalls.length, 0)
  assert.equal(calls.prompt.length, 1)
})

test('relay：闸门开启但未接分类器 → 普通消息 fail closed 不派发', async (t) => {
  const { relay, calls, state } = createHarness(t, { gate: { enabled: true, debounce: '10ms' } })
  state.update(100, { lastBotSpeakAt: Date.parse('2026-11-08T20:00:00+08:00') - 1000 })
  relay.handleRawEvent(textEvent('有人说话', { message_id: 31 }))
  await wait(100)
  assert.equal(calls.prompt.length, 0)
})

test('relay：断线时回复进入发送队列，重连后补发', async (t) => {
  const { relay, ctx, calls, client } = createHarness(t, { connected: false })
  relay.handleRawEvent(groupEvent({ message_id: 41 }))
  await flush()
  assert.equal(calls.prompt.length, 1)

  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 1,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '离线期间的回复' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()
  assert.equal(calls.sends.length, 0, '断线时不应直接发送')

  client.connected = true
  client.emit('open')
  await flush()
  assert.deepEqual(calls.sends, [{ groupId: 100, text: '离线期间的回复' }])
})

test('relay：sendText 切分发送并刷新发言状态', async (t) => {
  const { relay, calls, state } = createHarness(t)
  const value = await relay.sendText(100, 'x'.repeat(3200))
  assert.equal(value.queued, false)
  assert.equal(value.chunks, 3)
  assert.equal(value.groupId, 100)
  assert.equal(calls.sends.length, 3)
  assert.equal(calls.sends.map((send) => send.text).join(''), 'x'.repeat(3200))
  assert.ok(state.get(100).lastBotSpeakAt > 0)
})

test('relay：sendText 校验白名单', async (t) => {
  const { relay, calls } = createHarness(t)
  await assert.rejects(() => relay.sendText(999, 'hi'), /不在白名单/)
  assert.equal(calls.sends.length, 0)
})

test('relay：sendText 离线进队列，重连后补发', async (t) => {
  const { relay, calls, client } = createHarness(t, { connected: false })
  const value = await relay.sendText(100, '离线通知')
  assert.equal(value.queued, true)
  assert.equal(calls.sends.length, 0)

  client.connected = true
  client.emit('open')
  await flush()
  assert.deepEqual(calls.sends, [{ groupId: 100, text: '离线通知' }])
})

test('relay：入向拦截器可以消费群消息（审批回复优先于直通）', async (t) => {
  const consumed = []
  const interceptors = [(event) => { consumed.push(event.messageId); return true }]
  const { relay, calls } = createHarness(t, { interceptors })
  relay.handleRawEvent(groupEvent({ message_id: 61 }))
  await flush()
  assert.deepEqual(consumed, ['61'])
  assert.equal(calls.prompt.length, 0, '被拦截的 @ 消息不应派发')
})

test('relay：拦截器返回 false 时消息照常走直通', async (t) => {
  const interceptors = [() => false]
  const { relay, calls } = createHarness(t, { interceptors })
  relay.handleRawEvent(groupEvent({ message_id: 62 }))
  await flush()
  assert.equal(calls.prompt.length, 1)
})

test('relay：拦截器抛异常不影响后续处理', async (t) => {
  const interceptors = [() => { throw new Error('boom') }]
  const { relay, calls } = createHarness(t, { interceptors })
  relay.handleRawEvent(groupEvent({ message_id: 63 }))
  await flush()
  assert.equal(calls.prompt.length, 1)
})
test('relay：/new 裸写命令新建会话并重绑映射，不派发 prompt', async (t) => {
  const { relay, calls, mapping } = createHarness(t)
  relay.handleRawEvent(textEvent('/new', { message_id: 91 }))
  await wait(20)

  assert.equal(calls.prompt.length, 0, '命令不应变成 prompt')
  assert.equal(calls.create.length, 1)
  assert.equal(calls.sends.length, 1)
  assert.ok(calls.sends[0].text.includes('已新建会话'), calls.sends[0].text)
  assert.ok(calls.sends[0].text.includes('session-1'), calls.sends[0].text)
  assert.equal(mapping.get(100).sessionId, 'session-1')
  assert.ok(mapping.get(100).title.startsWith('QQ群：测试群（'), mapping.get(100).title)

  // 下一条 @ 消息复用新会话
  relay.handleRawEvent(groupEvent({ message_id: 92 }))
  await flush()
  assert.equal(calls.prompt.length, 1)
  assert.equal(calls.prompt[0].sessionId, 'session-1')
})

test('relay：/new 支持自定义标题与 /dsh 前缀写法', async (t) => {
  const { relay, calls, mapping } = createHarness(t)
  relay.handleRawEvent(textEvent('/dsh new 修登录', { message_id: 93 }))
  await wait(20)
  assert.equal(calls.create.length, 1)
  assert.equal(mapping.get(100).title, '修登录')
  assert.ok(calls.sends[0].text.includes('修登录'), calls.sends[0].text)
})

test('relay：/status 汇报会话 / 闸门 / 队列，且不刷新闸门发言窗口', async (t) => {
  const { relay, calls, state } = createHarness(t)
  relay.handleRawEvent(textEvent('/status', { message_id: 94 }))
  await wait(20)

  assert.equal(calls.prompt.length, 0)
  assert.equal(calls.sends.length, 1)
  const text = calls.sends[0].text
  assert.ok(text.includes('【QQ relay 状态】'), text)
  assert.ok(text.includes('100（测试群）'), text)
  assert.ok(text.includes('会话：未创建'), text)
  assert.ok(text.includes('待评估：0 条 / 0 批'), text)
  assert.equal(Number(state.get(100).lastReplyAt) || 0, 0, '命令回复不算接话，不能刷新发言窗口')
})

test('relay：/help 列出命令', async (t) => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(textEvent('/help', { message_id: 95 }))
  await wait(20)
  assert.equal(calls.sends.length, 1)
  assert.ok(calls.sends[0].text.includes('QQ relay 命令'), calls.sends[0].text)
  assert.ok(calls.sends[0].text.includes('/dsh new'), calls.sends[0].text)
})

test('relay：非管理员发命令被静默忽略', async (t) => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(textEvent('/new', {
    message_id: 96,
    sender: { user_id: 205, nickname: '路人', card: '', role: 'member' },
  }))
  await wait(20)
  assert.equal(calls.create.length, 0)
  assert.equal(calls.sends.length, 0, '不回复以避免刷屏')
  assert.equal(calls.prompt.length, 0, '命令也不能当普通消息派发')
})

test('relay：主人 @ 说闭嘴 → 本群静默，@ 说张嘴 → 恢复（v0.34.0）', async (t) => {
  const { relay, calls, state, dir } = createHarness(t, { ownerQq: 205 })
  relay.handleRawEvent(atEvent('闭嘴', { message_id: 300 }))
  await wait(20)
  assert.equal(calls.sends.length, 0, '闭嘴本身不回复')
  assert.equal(state.get(100).muted, true)
  assert.equal(state.get(100).mutedBy, 205)

  // 静音状态落盘：新建一个 store 读同一目录仍然是 true（重启后有效）。
  const reloaded = createStateStore({ dir: join(dir, 'state') })
  assert.equal(reloaded.get(100).muted, true)

  relay.handleRawEvent(atEvent('你好', { message_id: 301 }))
  await flush()
  assert.equal(calls.prompt.length, 0, '静音期间 @ 也不派发')
  assert.equal(calls.sends.length, 0)

  relay.handleRawEvent(textEvent('/status', { message_id: 302 }))
  await wait(20)
  assert.equal(calls.sends.length, 0, '静音期间命令也不回复')

  relay.handleRawEvent(atEvent('张嘴', { message_id: 303 }))
  await wait(20)
  assert.equal(state.get(100).muted, false)
  assert.equal(calls.sends.length, 1)
  assert.equal(calls.sends[0].text, '好，我回来啦')

  relay.handleRawEvent(atEvent('你好', { message_id: 304 }))
  await flush()
  assert.equal(calls.prompt.length, 1, '解禁后恢复正常接话')
})

test('relay：只有 ownerQq 能闭嘴，群主 / 管理员角色都不行', async (t) => {
  const { relay, calls, state } = createHarness(t, { ownerQq: 205 })

  relay.handleRawEvent(atEvent('闭嘴', {
    message_id: 310,
    user_id: 206,
    sender: { user_id: 206, nickname: '管理', card: '', role: 'admin' },
  }))
  await wait(20)
  assert.equal(state.get(100).muted, false, '群管理员不能静音')

  relay.handleRawEvent(atEvent('闭嘴', {
    message_id: 311,
    user_id: 207,
    sender: { user_id: 207, nickname: '群主', card: '', role: 'owner' },
  }))
  await wait(20)
  assert.equal(state.get(100).muted, false, '群主角色也不能静音')

  // 没有 @ 芋圆的「闭嘴」不触发（ownerQq 本人也不行）。
  relay.handleRawEvent(textEvent('闭嘴', { message_id: 312 }))
  await wait(20)
  assert.equal(state.get(100).muted, false, '必须 @ 芋圆')
  assert.equal(calls.prompt.length, 0, '非主人的静音指令整条吞掉，不派发')
  assert.equal(calls.sends.length, 0)

  relay.handleRawEvent(atEvent('你好', { message_id: 313 }))
  await flush()
  assert.equal(calls.prompt.length, 1, '主人仍然可以正常喊她')
})

test('relay：闭嘴期间 qq_send / qq_poke 被拒绝，且不刷新发言窗口', async (t) => {
  const { relay, calls, state } = createHarness(t, { ownerQq: 205 })
  relay.handleRawEvent(atEvent('闭嘴', { message_id: 320 }))
  await wait(20)

  await assert.rejects(() => relay.sendText(100, '推送'), /闭嘴/)
  await assert.rejects(() => relay.poke(100, 201), /闭嘴/)
  await assert.rejects(() => relay.sendImage(100, 'https://example.com/a.png'), /闭嘴/)
  assert.equal(calls.sends.length, 0)
  assert.equal(calls.pokes.length, 0)
  assert.equal(calls.images.length, 0)
  assert.equal(Number(state.get(100).lastBotSpeakAt) || 0, 0)
})

test('relay：闭嘴时进行中的轮次结束后也不补发（v0.34.0）', async (t) => {
  const { relay, ctx, calls } = createHarness(t, { ownerQq: 205 })
  relay.handleRawEvent(groupEvent({ message_id: 330 }))
  await flush()
  assert.equal(calls.prompt.length, 1)

  relay.handleRawEvent(atEvent('闭嘴', { message_id: 331 }))
  await wait(20)

  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 1,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '回复' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()
  assert.equal(calls.sends.length, 0, '闭嘴期间本轮结果不发送')
  assert.equal(calls.replies.length, 0)
})

test('relay：未识别的 /dsh 文本仍按命令前缀直通给 DSH', async (t) => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(textEvent('/dsh 帮我看看这段代码', { message_id: 97 }))
  await flush()
  assert.equal(calls.sends.length, 0)
  assert.equal(calls.prompt.length, 1, '未知命令名 → 保持原直通行为')
  assert.ok(calls.prompt[0].content[0].text.includes('帮我看看这段代码'), calls.prompt[0].content[0].text)
  assert.ok(calls.prompt[0].content[0].text.includes('直通：命令'), calls.prompt[0].content[0].text)
})

test('relay：/stop 中断进行中的轮次并回复', async (t) => {
  const { relay, calls, ctx } = createHarness(t)
  relay.handleRawEvent(groupEvent({ message_id: 98 }))
  await flush()
  assert.equal(calls.prompt.length, 1)

  relay.handleRawEvent(textEvent('/stop', { message_id: 99 }))
  await wait(20)
  assert.deepEqual(calls.cancel, [{ sessionId: 'session-1' }])
  assert.equal(calls.sends.length, 1)
  assert.ok(calls.sends[0].text.includes('已请求中断'), calls.sends[0].text)

  // 让本轮结束，避免 t.after 里的 stop 留下 pending（无副作用，仅清理）
  ctx.emit('session/event', { header: { id: 'session-1' }, id: 'session-1' }, { type: 'turn/end', data: { turn: 0, reason: { kind: 'cancelled' } } })
  await flush()
})

test('relay：/stop 在没有进行中轮次时只回提示', async (t) => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(textEvent('/stop', { message_id: 100 }))
  await wait(20)
  assert.equal(calls.cancel.length, 0)
  assert.ok(calls.sends[0].text.includes('本群还没有会话'), calls.sends[0].text)
})
test('relay：回复引用触发消息（v0.11.1）', async (t) => {
  const { relay, ctx, calls } = createHarness(t, { reply: { quote: true, mergeWindowMs: 0, ackDelayMs: 0 } })
  relay.handleRawEvent(groupEvent({ message_id: 77 }))
  await flush()

  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 1,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '回答' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()

  assert.deepEqual(calls.replies, [{ groupId: 100, messageId: '77', text: '回答' }])
  assert.equal(calls.sends.length, 1, '引用发送成功后不再发普通消息')
})

test('relay：引用发送被拒时回退成普通发送', async (t) => {
  const { relay, ctx, calls } = createHarness(t, {
    reply: { quote: true, mergeWindowMs: 0, ackDelayMs: 0 },
    replyFails: true,
  })
  relay.handleRawEvent(groupEvent({ message_id: 79 }))
  await flush()

  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 1,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '回答' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()

  assert.equal(calls.replies.length, 1, '先尝试引用发送')
  assert.equal(calls.replies[0].messageId, '79')
  assert.deepEqual(calls.sends, [{ groupId: 100, text: '回答' }], '引用失败后普通发送兜底')
})

test('relay：慢轮次先回「处理中」占位，结束后再发结果', async (t) => {
  const { relay, ctx, calls } = createHarness(t, { reply: { quote: false, mergeWindowMs: 0, ackDelayMs: 20 } })
  relay.handleRawEvent(groupEvent({ message_id: 80 }))
  await wait(60)

  assert.equal(calls.sends.length, 1)
  assert.equal(calls.sends[0].text, ACK_TEXT)

  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 1,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '最终回答' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()

  assert.equal(calls.sends.length, 2)
  assert.equal(calls.sends[1].text, '最终回答')
})

test('relay：快轮次不产生「处理中」占位', async (t) => {
  const { relay, ctx, calls } = createHarness(t, { reply: { quote: false, mergeWindowMs: 0, ackDelayMs: 1000 } })
  relay.handleRawEvent(groupEvent({ message_id: 83 }))
  await flush()

  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 1,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '很快' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()

  assert.equal(calls.sends.length, 1)
  assert.equal(calls.sends[0].text, '很快')
})

test('relay：已回「处理中」但本轮无文本时保持静默', async (t) => {
  const { relay, ctx, calls } = createHarness(t, { reply: { quote: false, mergeWindowMs: 0, ackDelayMs: 20 } })
  relay.handleRawEvent(groupEvent({ message_id: 84 }))
  await wait(60)
  assert.equal(calls.sends[0].text, ACK_TEXT)

  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 1,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()

  assert.deepEqual(calls.sends, [{ groupId: 100, text: ACK_TEXT }])
})

test('relay：直通连发在窗口内合并成一次 prompt', async (t) => {
  const { relay, ctx, calls } = createHarness(t, { reply: { quote: true, mergeWindowMs: 40, ackDelayMs: 0 } })
  const mention = (text, id) => groupEvent({
    message_id: id,
    message: [{ type: 'at', data: { qq: '999' } }, { type: 'text', data: { text } }],
    raw_message: '[CQ:at,qq=999] ' + text,
  })
  relay.handleRawEvent(mention('第一条', 201))
  relay.handleRawEvent(mention('第二条', 202))
  await wait(100)

  assert.equal(calls.prompt.length, 1, '两条 @ 合并成一轮')
  const text = calls.prompt[0].content[0].text
  assert.ok(text.includes('新消息 2 条'), text)
  assert.ok(text.includes('第一条') && text.includes('第二条'), text)
  assert.ok(text.includes('（直通：@）'), text)

  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 1,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '合并回答' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()

  assert.equal(calls.replies[0].messageId, '202', '引用批次里最后一条消息')
})

test('relay：关闭合并窗口时每条 @ 各自成一轮', async (t) => {
  const { relay, ctx, calls } = createHarness(t, { reply: { quote: false, mergeWindowMs: 0, ackDelayMs: 0 } })
  const mention = (text, id) => groupEvent({
    message_id: id,
    message: [{ type: 'at', data: { qq: '999' } }, { type: 'text', data: { text } }],
    raw_message: '[CQ:at,qq=999] ' + text,
  })
  relay.handleRawEvent(mention('第一条', 203))
  relay.handleRawEvent(mention('第二条', 204))
  await flush()
  assert.equal(calls.prompt.length, 1, '同群串行：第二条先排队')

  // 第一轮结束 → 队列里的第二条补派
  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 1,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()
  assert.equal(calls.prompt.length, 2)
  assert.ok(calls.prompt[1].content[0].text.includes('第二条'), calls.prompt[1].content[0].text)
})

test('relay：命令回复不引用、也不触发处理中占位', async (t) => {
  const { relay, calls } = createHarness(t, { reply: { quote: true, mergeWindowMs: 40, ackDelayMs: 20 } })
  relay.handleRawEvent(textEvent('/status', { message_id: 205 }))
  await wait(80)

  assert.equal(calls.prompt.length, 0)
  assert.equal(calls.replies.length, 0)
  assert.equal(calls.sends.length, 1)
  assert.ok(calls.sends[0].text.includes('【QQ relay 状态】'), calls.sends[0].text)
})
test('relay：sendImage 把本地图片读成 base64 发送', async (t) => {
  const { relay, calls, state, dir } = createHarness(t)
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
  const file = join(dir, 'chart.png')
  writeFileSync(file, png)

  const value = await relay.sendImage(100, file)
  assert.equal(calls.images.length, 1)
  assert.equal(calls.images[0].groupId, 100)
  assert.ok(calls.images[0].file.startsWith('base64://'))
  assert.deepEqual(Buffer.from(calls.images[0].file.slice('base64://'.length), 'base64'), png)
  assert.deepEqual(value, { groupId: 100, chunks: 1, queued: false, messageIds: ['i1'] })
  assert.ok(state.get(100).lastBotSpeakAt > 0, '发图算一次发言')
})

test('relay：sendImage 支持 http(s) URL，交给 NapCat 下载', async (t) => {
  const { relay, calls } = createHarness(t)
  await relay.sendImage(100, 'https://example.com/a.jpg')
  assert.deepEqual(calls.images, [{ groupId: 100, file: 'https://example.com/a.jpg', summary: '' }])
})

test('relay：sendVideo 把本地 mp4 读成 base64 发视频消息', async (t) => {
  const { relay, calls, state, dir } = createHarness(t)
  const mp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2, 3, 4])
  const file = join(dir, 'clip.mp4')
  writeFileSync(file, mp4)

  const value = await relay.sendVideo(100, file)
  assert.equal(calls.videos.length, 1)
  assert.equal(calls.videos[0].groupId, 100)
  assert.ok(calls.videos[0].file.startsWith('base64://'))
  assert.deepEqual(Buffer.from(calls.videos[0].file.slice('base64://'.length), 'base64'), mp4)
  assert.deepEqual(value, { groupId: 100, chunks: 1, queued: false, messageIds: ['v1'] })
  assert.ok(state.get(100).lastBotSpeakAt > 0, '发视频算一次发言')

  await relay.sendVideo(100, 'https://example.com/clip.mp4')
  assert.equal(calls.videos[1].file, 'https://example.com/clip.mp4')
})

test('relay：sendVideo 拒绝非视频 / 相对路径 / 超限 / 白名单外', async (t) => {
  const { relay, dir } = createHarness(t)
  const png = join(dir, 'a.png')
  writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  await assert.rejects(() => relay.sendVideo(100, png), /不是支持的视频格式/)
  await assert.rejects(() => relay.sendVideo(100, 'clip.mp4'), /必须是绝对路径/)
  await assert.rejects(() => relay.sendVideo(100, join(dir, 'missing.mp4')), /不存在/)

  const bigFile = join(dir, 'big.mp4')
  writeFileSync(bigFile, Buffer.alloc(OUTBOUND_VIDEO_MAX_BYTES + 1, 0))
  await assert.rejects(() => relay.sendVideo(100, bigFile), /过大/)

  await assert.rejects(() => relay.sendVideo(999, 'https://example.com/clip.mp4'), /不在白名单/)
})

test('relay：sendImage 拒绝非图片 / 相对路径 / 超限 / 白名单外', async (t) => {
  const { relay, dir } = createHarness(t)
  const textFile = join(dir, 'notes.txt')
  writeFileSync(textFile, 'hello')
  await assert.rejects(() => relay.sendImage(100, textFile), /不是支持的图片格式/)
  await assert.rejects(() => relay.sendImage(100, 'chart.png'), /必须是绝对路径/)
  await assert.rejects(() => relay.sendImage(100, join(dir, 'missing.png')), /不存在/)

  const bigFile = join(dir, 'big.png')
  writeFileSync(bigFile, Buffer.alloc(OUTBOUND_IMAGE_MAX_BYTES + 1, 0x89))
  await assert.rejects(() => relay.sendImage(100, bigFile), /过大/)

  await assert.rejects(() => relay.sendImage(999, 'https://example.com/a.jpg'), /不在白名单/)
})

test('relay：sendFile 把本地文件读成 base64 上传，默认用文件名', async (t) => {
  const { relay, calls, dir } = createHarness(t)
  const file = join(dir, 'report.pdf')
  const content = Buffer.from('%PDF-1.4 test', 'utf8')
  writeFileSync(file, content)

  const value = await relay.sendFile(100, file)
  assert.equal(calls.files.length, 1)
  assert.equal(calls.files[0].groupId, 100)
  assert.equal(calls.files[0].name, 'report.pdf')
  assert.ok(calls.files[0].file.startsWith('base64://'))
  assert.deepEqual(Buffer.from(calls.files[0].file.slice('base64://'.length), 'base64'), content)
  assert.equal(value.fileName, 'report.pdf')
  assert.equal(value.fileId, 'f1')

  await relay.sendFile(100, file, '日报.pdf')
  assert.equal(calls.files[1].name, '日报.pdf')
})

test('relay：sendFile 校验文件大小与白名单', async (t) => {
  const { relay, dir } = createHarness(t)
  const bigFile = join(dir, 'big.bin')
  writeFileSync(bigFile, Buffer.alloc(OUTBOUND_FILE_MAX_BYTES + 1, 1))
  await assert.rejects(() => relay.sendFile(100, bigFile), /过大/)
  await assert.rejects(() => relay.sendFile(999, bigFile), /不在白名单/)
})

test('relay：离线时出向媒体直接报错（不排队）', async (t) => {
  const { relay, dir } = createHarness(t, { connected: false })
  const png = join(dir, 'a.png')
  writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  await assert.rejects(() => relay.sendImage(100, png), /当前离线/)
  await assert.rejects(() => relay.sendVideo(100, png), /当前离线/)
  await assert.rejects(() => relay.sendFile(100, png), /当前离线/)
})

test('relay：NapCat 明确拒绝时抛出可读错误', async (t) => {
  const { relay, dir } = createHarness(t, { imageFails: true, videoFails: true, fileFails: true })
  const png = join(dir, 'a.png')
  writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  await assert.rejects(() => relay.sendImage(100, png), /图片发送失败/)
  const mp4 = join(dir, 'clip.mp4')
  writeFileSync(mp4, Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]))
  await assert.rejects(() => relay.sendVideo(100, mp4), /视频发送失败/)
  await assert.rejects(() => relay.sendFile(100, png), /文件上传失败/)
})
test('relay：被戳一戳（poke）写聊天日志并直通一轮（back=false + react=true）', async (t) => {
  const { relay, calls, chatLog } = createHarness(t, { poke: { back: false, react: true, cooldownMs: 0 } })
  relay.handleRawEvent(pokeEvent())
  await wait(50)

  assert.equal(calls.create.length, 1)
  assert.equal(calls.prompt.length, 1)
  assert.equal(calls.pokes.length, 0, '关闭回戳后不应戳回去')
  const text = calls.prompt[0].content[0].text
  assert.ok(text.startsWith('[QQ群：测试群（100）] '), text)
  assert.ok(text.includes('新消息 1 条（直通：戳一戳）'), text)
  assert.ok(text.includes('[群友205] 戳了你一下'), text)
  assert.ok(text.includes('[历史记录：.qq-relay/chat/100/'), text)
  assert.equal(calls.rename[0].title, 'QQ群：测试群')

  const records = chatLog.readRecent(100, 0)
  assert.equal(records.length, 1)
  assert.equal(records[0].text, '戳了你一下')
  assert.equal(records[0].nickname, '群友205')
  assert.equal(records[0].raw, 'poke')
})

test('relay：被戳默认静默回戳一次，不回复文字（v0.31.0）', async (t) => {
  const { relay, calls, chatLog } = createHarness(t)
  relay.handleRawEvent(pokeEvent())
  await wait(50)

  assert.deepEqual(calls.pokes, [{ groupId: 100, userId: 205 }], '应戳回去一次')
  assert.equal(calls.prompt.length, 0, '不回文字、不走模型')
  assert.equal(calls.create.length, 0)
  assert.equal(calls.sends.length, 0)
  const records = chatLog.readRecent(100, 0)
  assert.equal(records.length, 1, '聊天记录照旧')
  assert.equal(records[0].text, '戳了你一下')
})

test('relay：同一人 60 秒内连戳只回戳一次，别人不受影响（v0.31.0）', async (t) => {
  const { relay, calls } = createHarness(t, { poke: { cooldownMs: 0 } })
  relay.handleRawEvent(pokeEvent({ time: 1792340775 }))
  await wait(30)
  relay.handleRawEvent(pokeEvent({ time: 1792340776 }))
  await wait(30)
  assert.deepEqual(calls.pokes, [{ groupId: 100, userId: 205 }], '同一人短时间内不重复回戳')

  relay.handleRawEvent(pokeEvent({ user_id: 206, time: 1792340777 }))
  await wait(30)
  assert.equal(calls.pokes.length, 2, '换个人照常回戳')
})

test('relay：poke.back=false + react=false 时只记录不戳也不接话', async (t) => {
  const { relay, calls, chatLog } = createHarness(t, { poke: { back: false, react: false, cooldownMs: 0 } })
  relay.handleRawEvent(pokeEvent())
  await wait(40)

  assert.equal(chatLog.readRecent(100, 0).length, 1)
  assert.equal(calls.pokes.length, 0)
  assert.equal(calls.prompt.length, 0)
})

test('relay：群友互戳只写聊天记录，不触发回合', async (t) => {
  const { relay, calls, chatLog } = createHarness(t)
  relay.handleRawEvent(pokeEvent({ user_id: 206, target_id: 205 }))
  await wait(40)

  assert.equal(calls.create.length, 0)
  assert.equal(calls.prompt.length, 0)
  const records = chatLog.readRecent(100, 0)
  assert.equal(records.length, 1)
  assert.equal(records[0].text, '戳了 205 一下')
  assert.equal(records[0].nickname, '群友206')
})

test('relay：poke.enabled=false 时完全忽略戳一戳', async (t) => {
  const { relay, calls, chatLog } = createHarness(t, { poke: { enabled: false, cooldownMs: 0 } })
  relay.handleRawEvent(pokeEvent())
  await wait(30)

  assert.equal(chatLog.readRecent(100, 0).length, 0)
  assert.equal(calls.prompt.length, 0)
  assert.equal(calls.memberInfo.length, 0, '关闭后不应再查成员信息')
})

test('relay：戳一戳冷却窗口内只记录不重复接话', async (t) => {
  const { relay, ctx, calls, chatLog } = createHarness(t, { poke: { back: false, react: true, cooldownMs: '10s' } })
  relay.handleRawEvent(pokeEvent())
  await wait(50)
  assert.equal(calls.prompt.length, 1)

  relay.handleRawEvent(pokeEvent({ user_id: 206, time: 1792340776 }))
  await wait(50)
  assert.equal(calls.prompt.length, 1, '冷却中不派发第二轮')
  assert.equal(chatLog.readRecent(100, 0).length, 2, '冷却中仍然记录')

  // 结束第一轮后也不应补派发冷却期间的那次戳
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 0, reason: { kind: 'completed' } },
  })
  await flush()
  assert.equal(calls.prompt.length, 1)
})

test('relay：自我戳 / 非白名单群 / 重复事件都被忽略', async (t) => {
  const { relay, calls, chatLog } = createHarness(t, { poke: { back: false, react: true, cooldownMs: 0 } })
  relay.handleRawEvent(pokeEvent({ user_id: 999, target_id: 999 }))
  relay.handleRawEvent(pokeEvent({ user_id: 999, target_id: 205 }))
  relay.handleRawEvent(pokeEvent({ group_id: 200 }))
  await wait(30)
  assert.equal(chatLog.readRecent(100, 0).length, 0)
  assert.equal(calls.prompt.length, 0)

  relay.handleRawEvent(pokeEvent())
  relay.handleRawEvent(pokeEvent())
  await wait(50)
  assert.equal(chatLog.readRecent(100, 0).length, 1)
  assert.equal(calls.prompt.length, 1)
})

test('relay：查不到成员昵称时用 QQ 号兜底', async (t) => {
  const { relay, calls } = createHarness(t, { poke: { back: false, react: true, cooldownMs: 0 }, memberInfoFails: true })
  relay.handleRawEvent(pokeEvent())
  await wait(50)

  assert.equal(calls.prompt.length, 1)
  assert.ok(calls.prompt[0].content[0].text.includes('[205] 戳了你一下'), calls.prompt[0].content[0].text)
})

test('relay：poke 出向戳群成员并校验白名单 / userId', async (t) => {
  const { relay, calls } = createHarness(t)
  assert.deepEqual(await relay.poke(100, 205), { groupId: 100, userId: 205 })
  assert.deepEqual(calls.pokes, [{ groupId: 100, userId: 205 }])
  await assert.rejects(() => relay.poke(999, 205), /不在白名单/)
  await assert.rejects(() => relay.poke(100, 0), /userId/)
})

test('relay：poke 离线或 NapCat 拒绝时报可读错误', async (t) => {
  const offline = createHarness(t, { connected: false })
  await assert.rejects(() => offline.relay.poke(100, 205), /当前离线/)

  const failed = createHarness(t, { pokeFails: true })
  await assert.rejects(() => failed.relay.poke(100, 205), /戳一戳失败/)
})
function fileFetch(body, options = {}) {
  const status = options.status ?? 200
  return async () => ({
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        const key = String(name).toLowerCase()
        if (key === 'content-type') return options.contentType ?? 'application/octet-stream'
        if (key === 'content-length') return options.contentLength ?? String(body.length)
        return null
      },
    },
    async arrayBuffer() { return body },
  })
}

test('relay：群文件上传下载落盘并直通一轮（v0.16.0）', async (t) => {
  const body = Buffer.from('%PDF-1.4 群文件', 'utf8')
  const { relay, calls, chatLog, dir } = createHarness(t, { files: { react: true }, fetchImpl: fileFetch(body) })
  relay.handleRawEvent(groupFileEvent({ file: { id: 'file-1', name: '报告.pdf', size: body.length, busid: 0 } }))
  await wait(80)

  assert.deepEqual(calls.fileUrls, [{ groupId: 100, fileId: 'file-1', busid: 0 }])
  assert.equal(calls.prompt.length, 1)
  const text = calls.prompt[0].content[0].text
  assert.ok(text.includes('新消息 1 条（直通：群文件）'), text)
  assert.ok(text.includes('上传了群文件：报告.pdf'), text)
  assert.ok(text.includes('[文件：.qq-relay/media/100/2026-10-19/file-1-报告.pdf]'), text)

  const records = chatLog.readRecent(100, 0)
  assert.equal(records.length, 1)
  assert.equal(records[0].messageId, 'file:file-1')
  assert.equal(records[0].text, '上传了群文件：报告.pdf')
  assert.equal(records[0].media[0].kind, 'file')
  assert.equal(records[0].media[0].status, 'saved')
  assert.equal(records[0].media[0].file, '报告.pdf')
  assert.equal(existsSync(join(dir, records[0].media[0].path)), true, '聊天记录里的相对路径可直接访问')
})

test('relay：默认上传视频文件只落盘记录，不主动接话', async (t) => {
  const body = Buffer.from('video-file', 'utf8')
  const { relay, calls, chatLog } = createHarness(t, { fetchImpl: fileFetch(body) })
  relay.handleRawEvent(groupFileEvent({ file: { id: 'video-default', name: 'clip.mkv', size: body.length, busid: 0 } }))
  await wait(80)
  assert.equal(calls.prompt.length, 0)
  assert.equal(calls.sends.length, 0)
  assert.equal(chatLog.readRecent(100, 0)[0].media[0].status, 'saved')
})

test('relay：files.react=false 时群文件只记录不接话', async (t) => {
  const body = Buffer.from('hello', 'utf8')
  const { relay, calls, chatLog } = createHarness(t, { files: { react: false }, fetchImpl: fileFetch(body) })
  relay.handleRawEvent(groupFileEvent({ file: { id: 'file-2', name: 'a.txt', size: body.length, busid: 0 } }))
  await wait(80)

  assert.equal(calls.prompt.length, 0)
  const records = chatLog.readRecent(100, 0)
  assert.equal(records.length, 1)
  assert.equal(records[0].media[0].status, 'saved')
})

test('relay：files.enabled=false 时完全忽略群文件', async (t) => {
  const { relay, calls, chatLog } = createHarness(t, { files: { enabled: false }, fetchImpl: fileFetch(Buffer.from('x')) })
  relay.handleRawEvent(groupFileEvent())
  await wait(50)

  assert.equal(calls.fileUrls.length, 0)
  assert.equal(calls.prompt.length, 0)
  assert.equal(chatLog.readRecent(100, 0).length, 0)
})

test('relay：群文件下载失败只记录、不接话', async (t) => {
  const { relay, calls, chatLog } = createHarness(t, { fetchImpl: fileFetch(Buffer.from(''), { status: 403 }) })
  relay.handleRawEvent(groupFileEvent())
  await wait(80)

  assert.equal(calls.prompt.length, 0)
  const records = chatLog.readRecent(100, 0)
  assert.equal(records.length, 1)
  assert.equal(records[0].media[0].status, 'failed')
  assert.equal(records[0].media[0].reason, 'http-403')
})

test('relay：get_group_file_url 失败时记 invalid-url、不接话', async (t) => {
  const { relay, calls, chatLog } = createHarness(t, { fileUrlFails: true, fetchImpl: fileFetch(Buffer.from('x')) })
  relay.handleRawEvent(groupFileEvent())
  await wait(80)

  assert.equal(calls.fileUrls.length, 1)
  assert.equal(calls.prompt.length, 0)
  const records = chatLog.readRecent(100, 0)
  assert.equal(records.length, 1)
  assert.equal(records[0].media[0].status, 'failed')
  assert.equal(records[0].media[0].reason, 'invalid-url')
})

test('relay：群文件超限不下载、不接话', async (t) => {
  const { relay, calls, chatLog } = createHarness(t, { fetchImpl: fileFetch(Buffer.from('x')) })
  relay.handleRawEvent(groupFileEvent({ file: { id: 'big', name: 'big.zip', size: 21 * 1024 * 1024, busid: 0 } }))
  await wait(60)

  assert.equal(calls.prompt.length, 0)
  const records = chatLog.readRecent(100, 0)
  assert.equal(records.length, 1)
  assert.equal(records[0].media[0].status, 'failed')
  assert.equal(records[0].media[0].reason, 'too-large')
})

test('relay：自己上传 / 非白名单 / 重复群文件事件都被忽略', async (t) => {
  const { relay, calls, chatLog } = createHarness(t, { files: { react: true }, fetchImpl: fileFetch(Buffer.from('x')) })
  relay.handleRawEvent(groupFileEvent({ user_id: 999 }))
  relay.handleRawEvent(groupFileEvent({ group_id: 200 }))
  await wait(50)
  assert.equal(chatLog.readRecent(100, 0).length, 0)
  assert.equal(calls.fileUrls.length, 0)

  relay.handleRawEvent(groupFileEvent())
  relay.handleRawEvent(groupFileEvent())
  await wait(100)
  assert.equal(chatLog.readRecent(100, 0).length, 1)
  assert.equal(calls.prompt.length, 1)
})

test('relay：建会话透传 agentPreset，轻量人设注入 prompt（v0.19.0）', async (t) => {
  const { relay, calls } = createHarness(t, { agentPreset: 'qq-relay', persona: { enabled: true, text: '你是猫娘' } })
  relay.handleRawEvent(groupEvent())
  await flush()

  assert.equal(calls.create.length, 1)
  assert.equal(calls.create[0].agentPreset, 'qq-relay')
  const text = calls.prompt[0].content[0].text
  assert.ok(text.includes('[角色设定：你是猫娘]'), text)
  assert.equal(text.includes('不要用 qq_send'), false, 'v0.34.56 起不再往 prompt 里塞平台约定')
})

test('relay：不再执行冒犯拉黑，历史残留 [[拉黑:...]] 仅剥离标记且不静默用户', async (t) => {
  let clock = Date.parse('2026-11-08T20:00:00+08:00')
  const { relay, ctx, calls } = createHarness(t, { now: () => clock })
  relay.handleRawEvent(textEvent('芋圆在吗', { message_id: 771, user_id: 205 }))
  await flush()
  assert.equal(calls.prompt.length, 1)

  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 1,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '别闹啦[[拉黑:tester]]' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()

  assert.equal(calls.sends.length, 1)
  assert.equal(calls.sends[0].text.includes('[[拉黑'), false, '拉黑标记不能发给群友')
  assert.equal(calls.sends[0].text.includes('拉黑一小时'), false, '不再追加拉黑一小时提醒')

  clock += 5 * 1000
  relay.handleRawEvent(textEvent('芋圆在吗', { message_id: 772, user_id: 205 }))
  await flush()
  assert.equal(calls.prompt.length, 2, '不再静默该用户，继续正常接话')
})

test('relay：qq_send 发过的同一段话，自动回发不再重复（v0.34.56）', async (t) => {
  const { relay, ctx, calls } = createHarness(t)
  relay.handleRawEvent(textEvent('芋圆 报一下进度', { message_id: 780, user_id: 205 }))
  await flush()
  assert.equal(calls.prompt.length, 1)
  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: requestId } },
    turn: 1,
  })
  // 模型先走 qq_send 把正文发出去
  const sent = await relay.sendText(100, '进度都做完了，剩下的明天再弄')
  assert.equal(sent.duplicate, undefined)
  // 再把同一段话当最终回复输出
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '进度都做完了，剩下的明天再弄' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()

  assert.equal(calls.sends.length, 1, 'qq_send 已经发过，自动回发要跳过')
  assert.equal(calls.sends[0].text, '进度都做完了，剩下的明天再弄')
})

test('relay：同一段话连发两次 qq_send，第二次被去重；短句不拦（v0.34.56）', async (t) => {
  const { relay, calls } = createHarness(t)
  await relay.sendText(100, '今天的对局数据我都整理好了')
  const second = await relay.sendText(100, '今天的对局数据我都整理好了')
  assert.equal(second.duplicate, true)
  assert.equal(second.chunks, 0)
  assert.equal(calls.sends.length, 1)

  const other = await relay.sendText(100, '在呀')
  assert.equal(other.duplicate, undefined)
  await relay.sendText(100, '在呀')
  assert.equal(calls.sends.length, 3, '短句（不足 8 字）不去重，照常发')
})

test('relay：agent preset 不可用时退回默认预设（v0.19.0）', async (t) => {
  const { relay, calls } = createHarness(t, { agentPreset: 'missing-preset', presetFails: true })
  relay.handleRawEvent(groupEvent())
  await flush()

  assert.equal(calls.create.length, 2)
  assert.equal(calls.create[0].agentPreset, 'missing-preset')
  assert.equal(calls.create[1].agentPreset, undefined)
  assert.equal(calls.prompt.length, 1)
})

test('puff: name trigger installs scoped computer-tool restrictions before prompt', async t => {
  const {relay,calls}=createHarness(t)
  relay.handleRawEvent(textEvent('泡芙在吗'))
  await flush()
  assert.equal(calls.prompt.length,1)
  assert.deepEqual(calls.policyFilter,{allow:['qq_send','web_search','web_fetch','read_image','ow_remember','qq_group_chat']})
  assert.ok(calls.policyGuard({name:'powershell',arguments:{command:'whoami'}}))
  assert.equal(calls.policyGuard({name:'qq_group_chat',arguments:{groupId:200}}),undefined)
  assert.equal(calls.policyGuard({name:'qq_group_chat',arguments:{groupId:200,offset:30}}),undefined)
  assert.match(String(calls.policyGuard({name:'qq_group_chat',arguments:{groupId:200,file:'x'}})),/只接受/u)
})
test('puff: missing policy service blocks prompting', async t => {
  const {relay,calls}=createHarness(t,{policyUnavailable:true})
  relay.handleRawEvent(textEvent('泡芙在吗'))
  await flush()
  assert.equal(calls.prompt.length,0)
  assert.match(relay.snapshot().recentErrors.at(-1).message, /tools unavailable/)
})
test('puff: actual outgoing text drops thirteenth message and strips stars', async t => {
  const {relay,calls}=createHarness(t)
  for(let i=0;i<13;i++) await relay.sendText(100,'**你好**')
  assert.equal(calls.sends.length,12)
  assert.ok(calls.sends.every(x=>x.text==='你好'))
})
test('puff: qq_send 出向也去掉来源行和链接（v0.34.4）', async t => {
  const {relay,calls}=createHarness(t)
  await relay.sendText(100,'结论：黑影加强了。\n来源：OW Wiki\nhttps://ow.blizzard.cn/news/1')
  assert.equal(calls.sends.length,1)
  assert.equal(calls.sends[0].text,'结论：黑影加强了。')
  assert.doesNotMatch(calls.sends[0].text,/来源|https?:/)
})

test('puff: 没喊名字的追问不再自动接（v0.34.4）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:40,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('今天有点累',{message_id:802}))
  await wait(70); await flush()
  assert.equal(calls.prompt.length,0)
})
test('puff: images do not consume text quota and still send after twelve texts', async t => {
  const {relay,calls,dir}=createHarness(t)
  const path=join(dir,'emoji.png')
  writeFileSync(path,Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1]))
  for(let i=0;i<12;i++) await relay.sendText(100,'文字')
  for(let i=0;i<3;i++) await relay.sendImage(100,path)
  await relay.sendText(100,'超限')
  assert.equal(calls.sends.length,12)
  assert.equal(calls.images.length,3)
})

test('v0.34.41：接话额度已全部删除，高峰时段连发也不被挡', async t => {
  const clock = Date.parse('2026-10-30T10:00:00+08:00') // 周五 10 点 = 原来的高峰时段
  const { relay, ctx, calls } = createHarness(t, {
    now: () => clock,
  })
  for (let i = 0; i < 12; i++) {
    relay.handleRawEvent(atEvent('第' + String(i + 1) + '句', { message_id: 930 + i }))
    await flush()
    const requestId = calls.prompt[calls.prompt.length - 1].requestId
    ctx.emit('agent/inbox/claimed', { agent: { session: { id: 'session-1' } }, message: { source: { rpcId: requestId } }, turn: 1 })
    ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '在呢' }] } } })
    ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    await flush()
  }
  assert.equal(calls.prompt.length, 12, '同一小时里 12 条都要派发，不再按小时 / 每天卡额度')
})

test('v0.34.41：主人 @ 问「今天花了多少钱」→ 宿主回账本，不进模型', async t => {
  const clock = Date.parse('2026-11-02T01:00:00+08:00')
  const ledgerDir = mkdtempSync(join(tmpdir(), 'dsh-qq-relay-usage-'))
  t.after(() => rmSync(ledgerDir, { recursive: true, force: true }))
  const ledger = createUsageLedger({ dir: ledgerDir, now: () => clock })
  const { relay, calls } = createHarness(t, {
    now: () => clock,
    ownerQq: 100000001,
    usageLedger: ledger,
  })
  // 账本里先记一次群调用（空闲价：输入 1 元/M、输出 4 元/M）。
  ledger.addUsage({ inputTokens: 100000, cacheReadTokens: 0, outputTokens: 25000 }, clock, '100')
  relay.handleRawEvent(atEvent('今天花了多少钱', { message_id: 941, user_id: 100000001 }))
  await flush()
  assert.equal(calls.prompt.length, 0, '花费问句不进模型')
  assert.equal(calls.sends.length, 1)
  assert.match(calls.sends[0].text, /今天一共花了 ¥0\.2/)
  assert.match(calls.sends[0].text, /1 次模型调用/)
})

test('v0.34.44：GUI 会话的用量不算进芋圆的花费', async t => {
  const clock = Date.parse('2026-11-02T01:00:00+08:00')
  const ledgerDir = mkdtempSync(join(tmpdir(), 'dsh-qq-relay-usage-'))
  t.after(() => rmSync(ledgerDir, { recursive: true, force: true }))
  const ledger = createUsageLedger({ dir: ledgerDir, now: () => clock })
  const { relay, ctx, calls } = createHarness(t, {
    now: () => clock,
    ownerQq: 100000001,
    usageLedger: ledger,
  })
  // 一个不属于任何白名单群的会话（GUI 里跟 agent 干活）发来的 usage，应当被忽略。
  ctx.emit('session/event', { header: { id: 'session-gui' } }, {
    type: 'assistant/message',
    time: clock,
    data: { turn: 1, message: { content: [{ type: 'text', text: '在呢' }] }, usage: { inputTokens: 500000, outputTokens: 50000 } },
  })
  assert.equal(ledger.today().peak.calls + ledger.today().offpeak.calls, 0, 'GUI 会话不计账')
  assert.equal(ledger.todayCost().toFixed(3), '0.000')
  relay.handleRawEvent(atEvent('今天花了多少钱', { message_id: 948, user_id: 100000001 }))
  await flush()
  assert.match(calls.sends[0].text, /还没花钱/)
})

test('v0.34.42：问「ow 群花了多少」只回 OW 群，问总计带按群拆分', async t => {
  const clock = Date.parse('2026-11-02T01:00:00+08:00')
  const ledgerDir = mkdtempSync(join(tmpdir(), 'dsh-qq-relay-usage-'))
  t.after(() => rmSync(ledgerDir, { recursive: true, force: true }))
  const ledger = createUsageLedger({ dir: ledgerDir, now: () => clock })
  const { relay, calls, mapping } = createHarness(t, {
    now: () => clock,
    ownerQq: 100000001,
    groups: [100, 200],
    usageLedger: ledger,
  })
  mapping.set(100, { sessionId: 's100', workspacePath: '.', title: 'QQ群：OW交流群', createdAt: 1 })
  mapping.set(200, { sessionId: 's200', workspacePath: '.', title: 'QQ群：test群', createdAt: 1 })
  // OW 群 10 万输入 + 2.5 万输出（空闲）= ¥0.2；test 群 1 万输入 = ¥0.01。
  ledger.addUsage({ inputTokens: 100000, outputTokens: 25000 }, clock, '100')
  ledger.addUsage({ inputTokens: 10000, outputTokens: 0 }, clock, '200')

  relay.handleRawEvent(atEvent('今天 ow 群花了多少', { message_id: 943, user_id: 100000001 }))
  await flush()
  assert.equal(calls.prompt.length, 0)
  assert.match(calls.sends[0].text, /OW群 花了 ¥0\.200/)
  assert.match(calls.sends[0].text, /1 次模型调用/)
  assert.doesNotMatch(calls.sends[0].text, /test群/)

  relay.handleRawEvent(atEvent('今天一共花了多少钱', { message_id: 944, user_id: 100000001 }))
  await flush()
  const total = calls.sends[calls.sends.length - 1].text
  assert.match(total, /今天一共花了 ¥0\.210/)
  assert.match(total, /OW群 ¥0\.200/)
  assert.match(total, /test群 ¥0\.010/)
})

test('v0.34.43：问「昨天 ow 群花了多少」回昨天的数，未来日期回还没到', async t => {
  const clock = Date.parse('2026-11-02T12:00:00+08:00')
  const ledgerDir = mkdtempSync(join(tmpdir(), 'dsh-qq-relay-usage-'))
  t.after(() => rmSync(ledgerDir, { recursive: true, force: true }))
  const ledger = createUsageLedger({ dir: ledgerDir, now: () => clock })
  const { relay, calls, mapping } = createHarness(t, {
    now: () => clock,
    ownerQq: 100000001,
    groups: [100, 200],
    usageLedger: ledger,
  })
  mapping.set(100, { sessionId: 's100', workspacePath: '.', title: 'QQ群：OW交流群', createdAt: 1 })
  mapping.set(200, { sessionId: 's200', workspacePath: '.', title: 'QQ群：test群', createdAt: 1 })
  // 昨天的 OW 群：10 万输入 + 2.5 万输出（空闲）= ¥0.2。
  ledger.addUsage({ inputTokens: 100000, outputTokens: 25000 }, Date.parse('2026-11-01T20:00:00+08:00'), '100')

  relay.handleRawEvent(atEvent('芋圆 昨天ow群花了多少', { message_id: 945, user_id: 100000001 }))
  await flush()
  assert.equal(calls.prompt.length, 0, '日期问句也不进模型')
  assert.match(calls.sends[0].text, /^昨天 OW群 花了 ¥0\.200/)

  relay.handleRawEvent(atEvent('芋圆 1号花了多少', { message_id: 946, user_id: 100000001 }))
  await flush()
  assert.match(calls.sends[calls.sends.length - 1].text, /^11月1日一共花了 ¥0\.200/)

  relay.handleRawEvent(atEvent('芋圆 11.20 花了多少', { message_id: 947, user_id: 100000001 }))
  await flush()
  assert.match(calls.sends[calls.sends.length - 1].text, /还没到/)
})

test('v0.34.41：别人问花费只回挡话，不给数字', async t => {
  const clock = Date.parse('2026-11-02T01:00:00+08:00')
  const ledgerDir = mkdtempSync(join(tmpdir(), 'dsh-qq-relay-usage-'))
  t.after(() => rmSync(ledgerDir, { recursive: true, force: true }))
  const { relay, calls } = createHarness(t, {
    now: () => clock,
    ownerQq: 100000001,
    usageLedger: createUsageLedger({ dir: ledgerDir, now: () => clock }),
  })
  relay.handleRawEvent(atEvent('今天花了多少钱', { message_id: 942, user_id: 205 }))
  await flush()
  assert.equal(calls.prompt.length, 0)
  assert.equal(calls.sends.length, 1)
  assert.equal(calls.sends[0].text, COST_OWNER_ONLY_REPLY)
  assert.doesNotMatch(calls.sends[0].text, /¥/)
})

test('v0.34.45：主人 @芋圆「记住…的外号是…」→ 写群成员表，不进模型', async (t) => {
  const { relay, calls, dir } = createHarness(t, {
    ownerQq: 205,
    members: [
      { user_id: 999, nickname: '芋圆', card: '芋圆' },
      { user_id: 201, nickname: '青天', card: 'PlayerA#1001' },
    ],
  })
  relay.handleRawEvent(atEvent('记住PlayerA#1001（亚服AltA#2002） 的外号是阿月', { message_id: 1101 }))
  await wait(20)
  assert.equal(calls.prompt.length, 0, '记忆指令不进模型')
  assert.equal(calls.sends.length, 1)
  assert.match(calls.sends[0].text, /的外号是阿月/)
  const book = JSON.parse(readFileSync(join(dir, '.qq-relay', 'memory', '100.json'), 'utf8'))
  const person = book.members.find(item => item.qq === '201')
  assert.deepEqual(person.learnedAliases, ['阿月'])
  assert.ok(person.aliases.includes('阿月'))

  // 教完立刻能答「阿月是谁」——宿主直答群名片，不进模型。
  relay.handleRawEvent(atEvent('阿月是谁', { message_id: 1102, user_id: 206 }))
  await flush()
  assert.equal(calls.prompt.length, 0)
  assert.match(calls.sends[calls.sends.length - 1].text, /PlayerA#1001/)
})

test('v0.34.45：别人说「记住…」只回挡话，不写记忆', async (t) => {
  const { relay, calls, dir } = createHarness(t, {
    ownerQq: 205,
    members: [
      { user_id: 999, nickname: '芋圆', card: '芋圆' },
      { user_id: 201, nickname: '青天', card: 'PlayerA#1001' },
    ],
  })
  relay.handleRawEvent(atEvent('记住PlayerA#1001的外号是阿月', {
    message_id: 1110,
    user_id: 206,
    sender: { user_id: 206, nickname: '路人', card: '', role: 'admin' },
  }))
  await wait(20)
  assert.equal(calls.prompt.length, 0)
  assert.equal(calls.sends[0].text, MEMORY_OWNER_ONLY_REPLY)
  const book = JSON.parse(readFileSync(join(dir, '.qq-relay', 'memory', '100.json'), 'utf8'))
  assert.equal(book.members.some(item => (item.learnedAliases ?? []).includes('阿月')), false)
})

test('v0.34.45：记忆指令对不上人时不写盘，回一句怎么补', async (t) => {
  const { relay, calls, dir } = createHarness(t, { ownerQq: 205 })
  relay.handleRawEvent(atEvent('记住查无此人的外号是阿月', { message_id: 1120 }))
  await wait(20)
  assert.equal(calls.prompt.length, 0)
  assert.match(calls.sends[0].text, /@他一下/)
  const book = JSON.parse(readFileSync(join(dir, '.qq-relay', 'memory', '100.json'), 'utf8'))
  assert.equal(book.members.some(item => (item.learnedAliases ?? []).includes('阿月')), false)
})

test('v0.34.47：目标也可以直接写 QQ 号', async (t) => {
  const { relay, calls, dir } = createHarness(t, {
    ownerQq: 205,
    members: [
      { user_id: 999, nickname: '芋圆', card: '芋圆' },
      { user_id: 100000001, nickname: '群主', card: '群主（芋圆妈咪）' },
    ],
  })
  relay.handleRawEvent(atEvent('记住100000001 的外号是阿月', { message_id: 1150 }))
  await wait(20)
  assert.equal(calls.prompt.length, 0, '记忆指令不进模型')
  assert.match(calls.sends[0].text, /群主（芋圆妈咪）/)
  const book = JSON.parse(readFileSync(join(dir, '.qq-relay', 'memory', '100.json'), 'utf8'))
  assert.deepEqual(book.members.find(item => item.qq === '100000001').learnedAliases, ['阿月'])
})

test('v0.34.45：手写记忆里的叫法也能当目标（名册里没有「李哥」）', async (t) => {
  const { relay, calls, dir } = createHarness(t, {
    ownerQq: 205,
    members: [
      { user_id: 999, nickname: '芋圆', card: '芋圆' },
      { user_id: 202, nickname: '轩.', card: '李锺隐#5801' },
    ],
  })
  mkdirSync(join(dir, '.qq-relay', 'memory'), { recursive: true })
  writeFileSync(join(dir, '.qq-relay', 'memory', '100.md'), '人物：202=李锺隐#5801|李哥、李圣；\n', 'utf8')
  relay.handleRawEvent(atEvent('记住李哥的外号是李圣帝君', { message_id: 1140 }))
  await wait(20)
  assert.equal(calls.prompt.length, 0)
  assert.match(calls.sends[0].text, /李锺隐#5801/)
  const book = JSON.parse(readFileSync(join(dir, '.qq-relay', 'memory', '100.json'), 'utf8'))
  assert.deepEqual(book.members.find(item => item.qq === '202').learnedAliases, ['李圣帝君'])
})

test('v0.34.45：教过的游戏ID能被「我的游戏ID是什么」答出来', async (t) => {
  const { relay, calls } = createHarness(t, {
    ownerQq: 205,
    members: [
      { user_id: 999, nickname: '芋圆', card: '芋圆' },
      { user_id: 201, nickname: '青天', card: 'PlayerA#1001' },
    ],
  })
  relay.handleRawEvent(atEvent('记住青天的游戏ID是 AltA#2002', { message_id: 1130 }))
  await wait(20)
  assert.equal(calls.prompt.length, 0)
  assert.match(calls.sends[0].text, /游戏ID是 AltA#2002/)

  // 别人来考芋圆：「我游戏ID是什么」→ 按 QQ 答名片里的 ID，再带上教过的那个。
  relay.handleRawEvent(atEvent('我游戏ID是什么', {
    message_id: 1131,
    user_id: 201,
    sender: { user_id: 201, nickname: '青天', card: 'PlayerA#1001', role: 'member' },
  }))
  await flush()
  assert.equal(calls.prompt.length, 0)
  const answer = calls.sends[calls.sends.length - 1].text
  assert.match(answer, /PlayerA#1001/)
  assert.match(answer, /AltA#2002/)
})

test('v0.34.34：联网 / 识图每 5 分钟 2 次在工具 guard 上生效', async t => {
  const { relay, calls } = createHarness(t, {
    limits: { webLimitCalls: 1, webLimitWindowMs: 60 * 1000, imageLimitCalls: 1, imageLimitWindowMs: 60 * 1000 },
  })
  relay.handleRawEvent(atEvent('芋圆 你好', { message_id: 903 }))
  await flush()
  assert.equal(calls.prompt.length, 1)
  assert.equal(calls.policyGuard({ name: 'web_search', arguments: { queries: ['a'] } }), undefined)
  assert.match(calls.policyGuard({ name: 'web_search', arguments: { queries: ['b'] } }), /联网查得/)
  assert.equal(calls.policyGuard({ name: 'read_image', arguments: { file_path: '.qq-relay/media/100/a.png' } }), undefined)
  assert.match(calls.policyGuard({ name: 'read_image', arguments: { file_path: '.qq-relay/media/100/b.png' } }), /看图太勤/)
})

test('v0.34.34：test 群不受联网 / 识图限制', async t => {
  const { relay, ctx, calls } = createHarness(t, {
    groups: [200000002],
    limits: {
      webLimitCalls: 1, webLimitWindowMs: 60 * 1000,
      imageLimitCalls: 1, imageLimitWindowMs: 60 * 1000,
    },
  })
  relay.handleRawEvent(textEvent('芋圆 在吗', { group_id: 200000002, message_id: 911 }))
  await flush()
  assert.equal(calls.prompt.length, 1)
  const requestId = calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed', { agent: { session: { id: 'session-1' } }, message: { source: { rpcId: requestId } }, turn: 1 })
  ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '在呢' }] } } })
  ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await flush()
  relay.handleRawEvent(textEvent('芋圆 再说一句', { group_id: 200000002, message_id: 912 }))
  await flush()
  assert.equal(calls.prompt.length, 2, 'test 群连续两轮都派发')
  for (let i = 0; i < 3; i++) {
    assert.equal(calls.policyGuard({ name: 'web_search', arguments: { queries: ['q' + String(i)] } }), undefined)
    assert.equal(calls.policyGuard({ name: 'read_image', arguments: { file_path: '.qq-relay/media/200000002/a.png' } }), undefined)
  }
})

test('puff: 回复后 40 秒内继续追问不用再喊名字（v0.34.49）', async t => {
  const {relay,ctx,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:20,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('泡芙在吗',{message_id:811}))
  await wait(40); await flush()
  assert.equal(calls.prompt.length,1)
  const requestId=calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:requestId}},turn:1})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:'在呢'}]}}})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
  await flush()
  relay.handleRawEvent(textEvent('真的假的',{message_id:812}))
  await wait(40); await flush()
  assert.equal(calls.prompt.length,2,'她刚回完，追问直接接')
  relay.handleRawEvent(textEvent('行',{message_id:813}))
  await wait(40); await flush()
  assert.equal(calls.prompt.length,2,'收尾语不接')
})

test('puff: 超过 40 秒的追问不再自动接（v0.34.49）', async t => {
  let clock = Date.parse('2026-11-08T20:00:00+08:00')
  const {relay,ctx,calls}=createHarness(t,{now:()=>clock,reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('泡芙在吗',{message_id:814}))
  await flush()
  assert.equal(calls.prompt.length,1)
  ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:calls.prompt[0].requestId}},turn:1})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:'在呢'}]}}})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
  await flush()
  clock += 41 * 1000
  relay.handleRawEvent(textEvent('真的假的',{message_id:815}))
  await flush()
  assert.equal(calls.prompt.length,1,'超过 40 秒要重新喊名字')
})

test('puff: 刚好 40 秒的追问仍算接续（v0.34.49）', async t => {
  let clock = Date.parse('2026-11-08T20:00:00+08:00')
  const {relay,ctx,calls}=createHarness(t,{now:()=>clock,reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('泡芙在吗',{message_id:816}))
  await flush()
  assert.equal(calls.prompt.length,1)
  ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:calls.prompt[0].requestId}},turn:1})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:'在呢'}]}}})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
  await flush()
  clock += 40 * 1000
  relay.handleRawEvent(textEvent('真的假的',{message_id:817}))
  await flush()
  assert.equal(calls.prompt.length,2,'刚好 40 秒仍在窗口内')
})

test('puff: 别人用「她」指代也不再自动接（v0.34.4）', async t => {
  const {relay,ctx,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:20,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('泡芙在吗',{message_id:816}))
  await wait(40); await flush()
  assert.equal(calls.prompt.length,1)
  const requestId=calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:requestId}},turn:1})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:'在呢'}]}}})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
  await flush()
  relay.handleRawEvent(textEvent('她怎么不说话',{message_id:817}))
  await wait(40); await flush()
  assert.equal(calls.prompt.length,1,'第三人的「她」不算喊她')
})

test('puff: replying to someone else does not trigger follow-up or join', async t => {
  const {relay,ctx,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:20,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('泡芙在吗',{message_id:818}))
  await wait(40); await flush()
  const requestId=calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:requestId}},turn:1})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:'在呢'}]}}})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
  await flush()
  relay.handleRawEvent(textEvent('真的假的',{
    message_id:819,
    message:[{type:'reply',data:{id:'777'}},{type:'text',data:{text:'真的假的'}}],
    raw_message:'[CQ:reply,id=777]真的假的',
  }))
  await wait(40); await flush()
  assert.equal(calls.prompt.length,1)
})

test('puff: outgoing reply is flattened into one line', async t => {
  const {relay,ctx,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('泡芙在吗',{message_id:821}))
  await flush()
  const requestId=calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:requestId}},turn:1})
  ctx.emit('session/event',{header:{id:'session-1'}},{
    type:'assistant/message',
    data:{turn:1,message:{content:[{type:'text',text:'第一行\n第二行'}]}},
  })
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
  await flush()
  assert.equal(calls.sends.length,1)
  assert.equal(calls.sends[0].text,'第一行 第二行')
})

test('puff: 思考草稿 / 代码不会发到群里（v0.34.18）', async t => {
  const {relay,ctx,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('泡芙在吗',{message_id:851}))
  await flush()
  const requestId=calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:requestId}},turn:1})
  ctx.emit('session/event',{header:{id:'session-1'}},{
    type:'assistant/message',
    data:{turn:1,message:{content:[{type:'text',text:'看来我这句没逗到你，那我认栽 😅\n\nWait, avoid that emoji? 😅 not in allowed list (🥺🥰🫶✨🌷🍰🧸🫧). Use none or 🥺.\n\n"看来我这句没落到你笑点上，认栽。🥺"看来我这句没落到你笑点上，认栽。🥺'}]}},
  })
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
  await flush()
  assert.equal(calls.sends.at(-1).text,'看来我这句没逗到你，那我认栽 😅')
})

test('puff: 2026-11-02 两条 candidate / Reply 同行的思考不再发出（v0.34.48；v0.34.49 去掉重复草稿）', async t => {
  const {relay,ctx,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  const speak=async(text,message_id,turn)=>{
    relay.handleRawEvent(textEvent('芋圆在吗',{message_id}))
    await flush()
    const requestId=calls.prompt.at(-1).requestId
    ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:requestId}},turn})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn,message:{content:[{type:'text',text}]}}})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn,reason:{kind:'completed'}}})
    await flush()
    return calls.sends.at(-1).text
  }
  assert.equal(
    await speak('青天，要不就是玉轮秋，偶尔还叫月猪 (cautious) — candidate: (｡◕‿◕｡) Reply: 青天、玉轮秋，有时候还被叫月猪 (｡◕‿◕｡)青天、玉轮秋…',901,1),
    '青天、玉轮秋，有时候还被叫月猪 (｡◕‿◕｡)',
  )
  assert.equal(
    await speak('妈咪的钱我可碰不了，红包这事得问她自己 (ㅍ_ㅍ)...Reply: 妈咪的钱我可碰不了，红包得她自己发 (￣ー￣)妈咪的钱我可碰不了，红包也得她自己发。',902,2),
    '妈咪的钱我可碰不了，红包得她自己发 (￣ー￣)',
  )
})

test('puff: 独占一行的【思考】连块删掉，引号照常发（v0.34.20）', async t => {
  const {relay,ctx,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('泡芙在吗',{message_id:852}))
  await flush()
  const requestId=calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:requestId}},turn:1})
  ctx.emit('session/event',{header:{id:'session-1'}},{
    type:'assistant/message',
    data:{turn:1,message:{content:[{type:'text',text:'好的呀\n\n【先想想他是不是在生气】\n\n他说"别送了"，那我不劝了。'}]}},
  })
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
  await flush()
  assert.equal(calls.sends.at(-1).text,'好的呀 他说"别送了"，那我不劝了')
})

test('puff: 统一按 100 字提示，普通群发送时保留完整句意', async t => {
  let clock=1_000_000
  const {relay,ctx,calls}=createHarness(t,{now:()=>clock,reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  const long='这是一条比较长的回复，用来测试长度上限，内容不重要，反正超过四十五个字就该被截断掉，再多写一点凑够字数。'
  const turn=async index=>{
    relay.handleRawEvent(textEvent('泡芙在吗',{message_id:860+index}))
    await flush()
    const request=calls.prompt.at(-1)
    ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:request.requestId}},turn:index})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:index,message:{content:[{type:'text',text:long}]}}})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:index,reason:{kind:'completed'}}})
    await flush()
  }
  await turn(1)
  assert.equal(calls.sends.at(-1).text,long.slice(0,-1))
  await turn(2)
  assert.equal(calls.sends.at(-1).text,long.slice(0,-1))
  assert.match(calls.prompt.at(-1).content[0].text,/回复控制在 100 字以内/)
  clock+=30*60*1000
  await turn(3)
  assert.equal(calls.sends.at(-1).text,long.slice(0,-1))
})

test('puff: 详细解答也按 100 字提示，非 OW 群不硬切（v0.34.31）', async t => {
  let clock=1_000_000
  const {relay,ctx,calls}=createHarness(t,{now:()=>clock,reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  const long='猩猩跳后排要先看对面的枪位和辅助位置，别一落地就被控住。'.repeat(6)
  const turn=async(index,text)=>{
    relay.handleRawEvent(textEvent(text,{message_id:871+index}))
    await flush()
    const request=calls.prompt.at(-1)
    ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:request.requestId}},turn:index})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:index,message:{content:[{type:'text',text:long}]}}})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:index,reason:{kind:'completed'}}})
    await flush()
    return request
  }
  await turn(1,'泡芙在吗')
  assert.equal(calls.sends.at(-1).text,long.slice(0,-1),'普通闲聊也不裁掉已生成的正文')
  const detailRequest=await turn(2,'芋圆 详细解释一下为什么猩猩要跳后排')
  assert.match(detailRequest.content[0].text,/回复控制在 100 字以内/)
  assert.doesNotMatch(detailRequest.content[0].text,/300 字/)
  assert.ok(Array.from(calls.sends.at(-1).text).length>100,'非 OW 群仍完整发出模型正文')
})

test('puff: 空闲时段按冷却上限活跃接话，高峰时段不主动接话', async t => {
  const offpeakMs = Date.parse('2026-11-08T20:00:00+08:00')
  const {relay,calls}=createHarness(t,{now:()=>offpeakMs,reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  const original=Math.random
  Math.random=()=>0
  const nowSec=Math.floor(offpeakMs/1000)
  try {
    relay.handleRawEvent(textEvent('今天好热',{message_id:831,time:nowSec}))
    relay.handleRawEvent(textEvent('有人吗',{message_id:832,time:nowSec}))
    relay.handleRawEvent(textEvent('好无聊',{message_id:833,time:nowSec}))
    relay.handleRawEvent(textEvent('这个怎么弄啊？',{message_id:834,time:nowSec}))
    await flush()
  } finally { Math.random=original }
  assert.equal(calls.prompt.length,1,'空闲时段活跃接话，且同冷却窗内只接一次')
})

test('puff: host auto-sends a matching sticker when the model picked none', async t => {
  mkdirSync('./stickers', { recursive: true })
  const dummyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  writeFileSync('./stickers/demo_晚安.png', dummyPng)
  t.after(() => rmSync('./stickers', { recursive: true, force: true }))
  const {relay,ctx,calls,chatLog}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  const original=Math.random
  Math.random=()=>0
  try {
    relay.handleRawEvent(textEvent('泡芙，今天好累想睡觉',{message_id:841}))
    await flush()
    const requestId=calls.prompt[0].requestId
    ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:requestId}},turn:1})
    ctx.emit('session/event',{header:{id:'session-1'}},{
      type:'assistant/message',
      data:{turn:1,message:{content:[{type:'text',text:'那就早点睡'}]}},
    })
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
    await flush()
  } finally { Math.random=original }
  assert.equal(calls.images.length,1)
  assert.ok(chatLog.readRecent(100,0,Date.parse('2026-11-08T20:00:00+08:00')).some(record=>String(record.text).startsWith('[表情：')))
})

test('lottery: 没有对象的「这是谁」→ 交模型按引用 / 上下文认人（v0.34.35）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 这是谁啊？',{message_id:861,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,0,'不再卖萌直答')
  assert.equal(calls.prompt.length,1,'交给模型认人')
  assert.match(calls.prompt[0].content[0].text,/本条在问「这是谁」/u)
  assert.match(calls.prompt[0].content[0].text,/说的是谁呀/u)
  assert.equal(calls.memberList.length,0,'不该拉群成员随机点名')
})

test('relay: 黑爪有谁 不随机点人（v0.34.11）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 黑爪整容都有谁',{message_id:869,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,0,'有明确对象时不能随机回一个人名')
  assert.equal(calls.prompt.length,1,'交给模型 / 资料回答')
})

test('relay: A和B谁更厉害 不随机点人（v0.34.11）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 guxue和sunzo谁更厉害',{message_id:870,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,0,'有明确对象时不能随机回一个人名')
  assert.equal(calls.prompt.length,1,'交给模型 / 资料回答')
})

test('relay: 没提到芋圆时「这是谁 / 谁啊 / 谁说的」完全静默（v0.34.12）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('这是谁啊',{message_id:871,user_id:205}))
  relay.handleRawEvent(textEvent('谁啊',{message_id:872,user_id:206}))
  relay.handleRawEvent(textEvent('谁说的',{message_id:873,user_id:207}))
  await flush()

  assert.equal(calls.replies.length,0,'没喊芋圆不卖萌')
  assert.equal(calls.prompt.length,0,'也不进模型')
  assert.equal(calls.sends.length,0)
})

test('lottery: 谁知道 / 谁的手机 这类问句不点名（v0.30.0）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('谁知道这个怎么修？',{message_id:862,user_id:205}))
  relay.handleRawEvent(textEvent('这是谁的手机',{message_id:863,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,0)
  assert.equal(calls.memberList.length,0)
})

test('lottery: 拉不到群成员时也不硬编「是xxx」（v0.30.0 / v0.34.35）', async t => {
  const {relay,calls}=createHarness(t,{memberListFails:true,reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 这是谁啊',{message_id:864,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,0,'不再卖萌直答')
  assert.equal(calls.prompt.length,1,'交给模型按引用 / 上下文认人')
})

test('relay: 亲缘关系问句放开限制，点名后交给模型自然回应', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(groupEvent({
    message_id:873,
    user_id:207,
    message:[{type:'at',data:{qq:'999'}},{type:'text',data:{text:'你奶奶是谁'}}],
    raw_message:'[CQ:at,qq=999] 你奶奶是谁',
  }))
  await flush()

  assert.equal(calls.replies.length,0,'不该随机点名')
  assert.equal(calls.prompt.length,1,'放开后交由模型自然接话')
})

test('relay: 不是问句的「你爸」仍按正常消息处理（v0.31.1）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(groupEvent({
    message_id:874,
    message:[{type:'at',data:{qq:'999'}},{type:'text',data:{text:'你爸'}}],
    raw_message:'[CQ:at,qq=999] 你爸',
  }))
  await flush()

  assert.equal(calls.prompt.length,1,'只挡问题，不挡骂人（骂人走原流程）')
})

test('relay: 含「你妈咪」的问句不再硬回「是群主」，交给模型按人设自然回答', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆除了你妈咪，你最喜欢谁？',{message_id:875,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,0,'不再被写死的「是群主」截胡')
  assert.equal(calls.prompt.length,1,'交给模型结合人设自然回答')

  const second=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  second.relay.handleRawEvent(textEvent('芋圆 你妈妈是谁',{message_id:876,user_id:205}))
  await flush()
  assert.equal(second.calls.replies.length,0)
  assert.equal(second.calls.prompt.length,1)
})

test('relay: 我是谁 → 回提问者自己的名字（v0.32.0）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 我是谁',{message_id:881,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,1)
  assert.equal(calls.replies[0].messageId,'881')
  assert.equal(calls.replies[0].text,'你是tester呀')
  assert.equal(calls.memberList.length,0,'不抽群友')

  relay.handleRawEvent(textEvent('芋圆 你知道我是谁吗',{
    message_id:882,
    user_id:206,
    sender:{user_id:206,nickname:'乙',card:'名片乙',role:'member'},
  }))
  await flush()
  assert.equal(calls.replies.length,2)
  assert.match(calls.replies[1].text,/名片乙/,'群名片优先')
})

test('relay: 谁玩 X 最厉害 → 记忆里没有就交模型照实说（v0.34.35）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 谁玩雾子最厉害',{message_id:883,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,0,'不再卖萌直答')
  assert.equal(calls.prompt.length,1,'交给模型回答')
  assert.match(calls.prompt[0].content[0].text,/群里谁玩 雾子 最厉害/u)
  assert.equal(calls.memberList.length,0,'不随机点名')
})

test('relay: 谁玩 X 最厉害 → 记忆里有就按记忆点名（v0.32.0）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'玩什么：乙=雾子；','utf8')

  relay.handleRawEvent(textEvent('芋圆 谁玩雾子最厉害',{message_id:884,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,1)
  assert.equal(calls.replies[0].text,'是乙','按群记忆里的玩什么行')
})

test('relay: 谁啊 → 交模型认人，不抽最近说过话的群友（v0.34.35）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 谁啊',{message_id:891,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,0,'不再卖萌直答')
  assert.equal(calls.prompt.length,1,'交给模型')
  assert.match(calls.prompt[0].content[0].text,/本条在问「这是谁」/u)
  assert.equal(calls.memberList.length,0)
})

test('relay: 我是谁 带上记忆里的绰号，最多说 2 条（v0.32.4 / v0.34.46）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'绰号：100000014=amadeus、yyw；100000020=yuyuyu；','utf8')

  relay.handleRawEvent(textEvent('芋圆 我是谁',{
    message_id:901,
    user_id:100000014,
    sender:{user_id:100000014,nickname:'x',card:'老公刚死没手感',role:'member'},
  }))
  await flush()
  const first = calls.replies[0].text
  // 两个绰号里随机挑一个，再补群名片；不能两个绰号都报。
  assert.match(first,/amadeus|yyw/u,first)
  assert.equal(/amadeus/u.test(first) && /yyw/u.test(first),false,first)
  assert.match(first,/老公刚死没手感/u,first)

  relay.handleRawEvent(textEvent('芋圆 我是谁',{
    message_id:902,
    user_id:100000020,
    sender:{user_id:100000020,nickname:'YuYuYu',card:'',role:'member'},
  }))
  await flush()
  const second = calls.replies[1].text
  assert.match(second,/yuyuyu/iu,second)
  assert.doesNotMatch(second,/（/u,'不再用括号倒全部绰号')
})

test('relay: XX 是谁 → 记忆人物表里有就回群名片（v0.32.5）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'人物：100000001=失控的主子☠️ Bwiang#5599 群友乙|群主、bwiang；100000007=李锺隐#5801|李哥；100000021=25 不哭不哭吃奶奶#5180|奶奶、吃奶奶；','utf8')

  relay.handleRawEvent(textEvent('芋圆 李哥是谁',{message_id:911,user_id:205}))
  await flush()
  assert.ok(calls.replies[0].text.includes('李锺隐#5801'))

  relay.handleRawEvent(textEvent('芋圆 bwiang是谁',{message_id:912,user_id:205}))
  await flush()
  assert.ok(calls.replies[1].text.includes('失控的主子☠️ Bwiang#5599 群友乙'))

  relay.handleRawEvent(textEvent('芋圆 吃奶奶是谁',{message_id:913,user_id:205}))
  await flush()
  assert.ok(calls.replies[2].text.includes('25 不哭不哭吃奶奶#5180'))
  assert.equal(calls.memberList.length,1,'成员档案五分钟内复用')
})

test('relay: 记忆里没有的人名 → 交模型先联网查（v0.34.35）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 卜天才是谁你知道吗？',{message_id:914,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,0,'不再卖萌说去问妈咪')
  assert.equal(calls.prompt.length,1,'交给模型查完再答')
  const text=calls.prompt[0].content[0].text
  assert.match(text,/本条在问「卜天才」是谁/u)
  assert.match(text,/web_search/u,'要求先联网查')
  assert.match(text,/没查到，问妈咪/u,'查不到时的落款')
})

test('relay: 「谁」问句模型只回「不知道」→ 换着说「…问妈咪」（v0.34.36 / v0.34.37）', async t => {
  const {relay,ctx,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  const answer=async (text,message_id,turn)=>{
    relay.handleRawEvent(textEvent(text,{message_id,user_id:205}))
    await flush()
    const request=calls.prompt.at(-1)
    ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:request.requestId}},turn})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn,message:{content:[{type:'text',text:'不知道'}]}}})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn,reason:{kind:'completed'}}})
    await flush()
    return calls.sends.at(-1).text
  }

  const first=await answer('芋圆 张三是谁',916,1)
  assert.match(first,/问妈咪/u,'不能把裸「不知道」发出去')
  assert.notEqual(first,'不知道')

  const second=await answer('芋圆 李四是谁',917,2)
  assert.match(second,/问妈咪/u)
  assert.notEqual(second,first,'连着两次不能一模一样')
})

test('relay: @某人 问「他是谁」→ 回记忆里的绰号（v0.32.6）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'人物：100000021=25 不哭不哭吃奶奶#5180|吃奶奶、奶奶、奶圣；','utf8')

  relay.handleRawEvent(groupEvent({
    message_id:921,
    user_id:205,
    message:[
      {type:'at',data:{qq:'100000021'}},
      {type:'text',data:{text:' 问芋圆他是谁'}},
    ],
    raw_message:'[CQ:at,qq=100000021] 问芋圆他是谁',
  }))
  await flush()

  assert.equal(calls.replies.length,1)
  assert.equal(calls.replies[0].text,'是吃奶奶')
  assert.equal(calls.memberList.length,0,'命中记忆就不拉群成员')
})

test('relay: @某人 记忆里没写 → 用实时名片答，不再卖萌（v0.34.35）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(groupEvent({
    message_id:923,
    user_id:205,
    message:[
      {type:'at',data:{qq:'100000021'}},
      {type:'text',data:{text:' 问芋圆他是谁'}},
    ],
    raw_message:'[CQ:at,qq=100000021] 问芋圆他是谁',
  }))
  await flush()

  assert.equal(calls.replies.length,1)
  assert.equal(calls.replies[0].text,'是群友100000021','实时名片兜底')
  assert.equal(calls.memberInfo.length,1)
})

test('relay: 名片撞上「芋圆」时 prompt 补 QQ，能分清冒充（v0.32.6）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(groupEvent({
    message_id:922,
    user_id:100000018,
    sender:{user_id:100000018,nickname:'天谴子',card:'芋圆',role:'member'},
    message:[{type:'at',data:{qq:'999'}},{type:'text',data:{text:' 在吗'}}],
    raw_message:'[CQ:at,qq=999] 在吗',
  }))
  await flush()

  assert.equal(calls.prompt.length,1)
  assert.ok(calls.prompt[0].content[0].text.includes('芋圆（QQ 100000018）'),calls.prompt[0].content[0].text)
})

test('relay: 亲属问句不再硬回「这么说不礼貌吧」，交由模型自然接梗', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 我儿子是谁',{message_id:931,user_id:205}))
  await flush()
  assert.equal(calls.replies.length,0)
  assert.equal(calls.prompt.length,1)
})

test('relay: 昵称里带「哥哥」的查人不回亲属警告（v0.34.40）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'人物：100000016=阿美丽丽的 Mogeko#51569|莫季寇、Mogeko、莫哥哥、黄后；','utf8')

  relay.handleRawEvent(textEvent('芋圆 莫哥哥是谁',{message_id:951,user_id:205}))
  await flush()
  assert.equal(calls.replies.length,1)
  assert.ok(calls.replies[0].text.includes('Mogeko#51569'),calls.replies[0].text)
  assert.ok(!calls.replies[0].text.includes('不礼貌'))
})

test('relay: 带亲属词但不认识的昵称交给模型，不再回「这么说不礼貌吧」（v0.34.40）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 莫哥哥是谁',{message_id:952,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,0,'不吐固定的亲属警告')
  assert.equal(calls.prompt.length,1,'按查人交给模型先查')
  assert.match(calls.prompt[0].content[0].text,/莫哥哥/u)
})

test('relay: 群名片前半段也能查到人（v0.32.7）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'人物：100000021=25 不哭不哭吃奶奶#5180|吃奶奶、奶奶、奶圣；','utf8')

  relay.handleRawEvent(textEvent('芋圆 不哭不哭吃奶奶是谁',{message_id:934,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,1)
  assert.equal(calls.replies[0].text,'是25 不哭不哭吃奶奶#5180呀')
})

test('relay: 其他 bot 每群 10 分钟最多理一次（v0.32.8）', async t => {
  let clock = Date.parse('2026-11-08T20:00:00+08:00')
  const {relay,ctx,calls,dir}=createHarness(t,{now:()=>clock,reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'机器人：100000024；','utf8')

  const botEvent=(id)=>groupEvent({
    message_id:id,
    user_id:100000024,
    sender:{user_id:100000024,nickname:'示例机器人A',card:'示例机器人B',role:'member'},
    message:[{type:'at',data:{qq:'999'}},{type:'text',data:{text:' 在吗'}}],
    raw_message:'[CQ:at,qq=999] 在吗',
  })
  const endTurn=async(turn)=>{
    const req=calls.prompt[calls.prompt.length-1]
    ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:req.requestId}},turn})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn,message:{content:[{type:'text',text:'嗯'}]}}})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn,reason:{kind:'completed'}}})
    await flush()
  }

  relay.handleRawEvent(botEvent(941))
  await flush()
  assert.equal(calls.prompt.length,1,'第一次理')
  await endTurn(1)

  relay.handleRawEvent(botEvent(942))
  await flush()
  assert.equal(calls.prompt.length,1,'10 分钟内不再理')

  clock += 10 * 60 * 1000 + 1000
  relay.handleRawEvent(botEvent(943))
  await flush()
  assert.equal(calls.prompt.length,2,'过 10 分钟再理一次')
  await endTurn(2)
})

test('relay: 群记忆「常说话的人」里的群友不算机器人（v0.34.1）', async t => {
  const {relay,ctx,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  // 真实群记忆的形态：机器人段后面紧跟「群内称呼 / 常说话的人」，里面也有 (QQ xxx，xxx)
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),
    '机器人：100000003=洛月纹；100000024=示例机器人A、示例机器人B、李白；100000019=李鱼；'
    + ' 群内称呼：奶出、奶÷、奶雏都是吃奶奶（QQ 100000021，奶圣）。'
    + ' 常说话的人：吃奶奶（QQ 100000021，奶圣）、耍公（QQ 100000011，耍公面前刀大关）。','utf8')

  const endTurn=async(turn)=>{
    const req=calls.prompt[calls.prompt.length-1]
    ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:req.requestId}},turn})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn,message:{content:[{type:'text',text:'嗯'}]}}})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn,reason:{kind:'completed'}}})
    await flush()
  }
  const fromNainai=(id,text)=>textEvent(text,{
    message_id:id,
    user_id:100000021,
    sender:{user_id:100000021,nickname:'喵～🐬',card:'25 不哭不哭吃奶奶#5180',role:'member'},
  })

  relay.handleRawEvent(fromNainai(1201,'芋圆抱抱你夸夸你'))
  await flush()
  assert.equal(calls.prompt.length,1,'第一次喊她 → 起一轮')
  await endTurn(1)

  relay.handleRawEvent(fromNainai(1202,'芋圆再夸夸你'))
  await flush()
  assert.equal(calls.prompt.length,2,'同一个人再喊一次也要接（不再吃「其他 bot」的 10 分钟冷却）')
  await endTurn(2)
})

test('relay: 「雪神是谁」按记忆里的外号答，不说没对上（v0.34.2）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),
    '外号：雪神=职业选手 GUXUE（OW 坦克，比赛选手）；玩什么：菈菈=雾子；','utf8')

  relay.handleRawEvent(textEvent('芋圆 雪神是谁',{message_id:1301,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,1)
  assert.equal(calls.replies[0].text,'雪神是职业选手 GUXUE（OW 坦克，比赛选手）')
})

test('relay: 「建议我玩什么位置，玩什么英雄」不再随机报英雄，交给模型（v0.34.22）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})

  relay.handleRawEvent(textEvent('芋圆 如果我是一个fps新手，要玩守望先锋，你建议我玩什么位置，玩什么英雄',{message_id:971,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,0,'宿主不抢答「玩什么英雄」')
  assert.equal(calls.prompt.length,1,'交给模型按上下文建议')
})

test('relay: 「今天玩什么」也不再随机报英雄（v0.34.22）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})

  relay.handleRawEvent(textEvent('芋圆 今天玩什么',{message_id:972,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,0,'宿主不再抽英雄')
  assert.equal(calls.prompt.length,1,'交给模型')
})

test('relay: 带喊人前缀也能查人（芋圆 李哥是谁）（v0.33.1）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'人物：100000007=李锺隐#5801|李哥、李锺隐；','utf8')

  relay.handleRawEvent(textEvent('芋圆 李哥是谁',{message_id:981,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,1)
  assert.ok(calls.replies[0].text.includes('李锺隐#5801'))
})

test('relay: 「X 是谁」带上介绍，不只报名片（v0.34.29）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'人物：100000002=已圆寂☠️Bwiang#5599 群友乙|安、群友乙、bw、ow魔教教主；介绍：100000002=群友乙|打ow都打着魔了，天天骂队友但是依旧很爱玩；','utf8')

  relay.handleRawEvent(textEvent('芋圆 魔教教主是谁',{message_id:1001,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,1)
  const answer=calls.replies[0].text
  assert.ok(answer.includes('群友乙'),answer)
  assert.ok(answer.includes('打着魔了'),answer)
  assert.ok(!answer.includes('已圆寂'),'不再只丢群名片：'+answer)
})

test('relay: 问「X 是谁」不补表情包，只发文字（v0.34.30）', async t => {
  const {relay,ctx,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  const original=Math.random
  Math.random=()=>0
  try {
    relay.handleRawEvent(textEvent('芋圆，源氏是谁',{message_id:1009,user_id:205}))
    await flush()
  } finally { Math.random=original }
  assert.equal(calls.prompt.length,1,'OW 英雄是谁交给模型')
  const requestId=calls.prompt[0].requestId
  ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:requestId}},turn:1})
  ctx.emit('session/event',{header:{id:'session-1'}},{
    type:'assistant/message',
    data:{turn:1,message:{content:[{type:'text',text:'源氏是岛田家的哥哥，拔刀挺帅的'}]}},
  })
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
  await flush()
  assert.equal(calls.sends.length,1,'文字照发')
  assert.match(calls.sends[0].text,/源氏/)
  assert.equal(calls.images.length,0,'问「是谁」不发表情包')
})

test('relay: 提到 bw 时 prompt 写明是谁，别认成主人（v0.34.6）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'人物：100000001=群主（芋圆妈咪）|群主、主人；100000002=已圆寂☠️Bwiang#5599 群友乙|安、群友乙、bw；','utf8')

  relay.handleRawEvent(textEvent('芋圆 bw表现咋样',{message_id:982,user_id:205}))
  await flush()

  assert.equal(calls.prompt.length,1)
  const prompt=calls.prompt[0].content[0].text
  assert.ok(prompt.includes('bw=已圆寂☠️Bwiang#5599 群友乙（QQ 100000002）'),prompt)
  assert.match(prompt,/评价有图看图，无图看最近发言，不编数据/)
  assert.doesNotMatch(prompt,/这是在让你评价他最近的发言|不是要战绩，别先要求发截图/)
})

test('relay: 群成员表先认人——fengg moto cp 不再说不认识（v0.34.25）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.members.json'),JSON.stringify({
    version:1,groupId:'100',members:[
      {qq:'100000005',card:'20 FengG#51470',nickname:'Frank·Russell·Feng',gameId:'FengG#51470',shortName:'FengG',aliases:['20 FengG#51470','FengG#51470','FengG']},
      {qq:'100000015',card:'MINAMOTO#51569',nickname:'ヒロ',gameId:'MINAMOTO#51569',shortName:'MINAMOTO',aliases:['MINAMOTO#51569','MINAMOTO']},
      {qq:'100000018',card:'芋圆',nickname:'天谴子',aliases:['芋圆']},
    ],
  }),'utf8')

  relay.handleRawEvent(textEvent('芋圆 你觉得fengg moto cp怎么样',{message_id:1303,user_id:205}))
  await flush()

  assert.equal(calls.prompt.length,1)
  const prompt=calls.prompt[0].content[0].text
  assert.ok(prompt.includes('FengG#51470'),prompt)
  assert.ok(prompt.includes('moto=MINAMOTO#51569'),prompt)
  assert.ok(prompt.includes('先查群成员表'),prompt)
  assert.ok(prompt.includes('别去搜 OW 英雄或网页'),prompt)
  assert.ok(!prompt.includes('芋圆=芋圆'),'开头的「芋圆」是叫 bot，不是点名同名群友')
})

test('relay: prompt 带按心情分类的颜文字候选（v0.34.8）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 今天好开心',{message_id:983,user_id:205}))
  await flush()
  assert.equal(calls.prompt.length,1)
  const prompt=calls.prompt[0].content[0].text
  assert.ok(prompt.includes('本轮颜文字候选'),prompt)
  assert.ok(prompt.includes('开心'),prompt)
})

test('relay: OW 群重复同一个 emoji / 同类型由宿主剥掉并轮换（v0.34.21）', async t => {
  let clock = 6_000_000
  const groupId = 200000001
  const {relay,ctx,calls}=createHarness(t,{groups:[groupId],ownerQq:205,now:()=>clock,reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  let turn = 0
  async function modelReply(text) {
    turn += 1
    relay.handleRawEvent(textEvent('芋圆 测试一下',{message_id:900+turn,group_id:groupId}))
    await flush()
    const prompt = calls.prompt.at(-1)
    ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:prompt.requestId}},turn})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn,message:{content:[{type:'text',text}]}}})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn,reason:{kind:'completed'}}})
    await flush()
    return calls.sends.at(-1).text
  }
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u
  const kaomoji = KAOMOJI_CATEGORIES.flatMap(category => category.items)
  const first = await modelReply('第一条。')
  assert.match(first, emojiRe, '第一条由宿主补 emoji：' + first)
  assert.equal(first.endsWith('。'), false, '补装饰前先删句末句号：' + first)
  assert.ok(calls.prompt[0].content[0].text.includes('装饰：可不带；要带就换emoji'), 'prompt 带装饰轮换提示')
  clock += 50 * 1000
  const second = await modelReply('第二条。 🥺')
  assert.ok(calls.prompt.at(-1).content[0].text.includes('换颜文字'), '第二轮 prompt 提示换颜文字')
  assert.equal(second.endsWith('🥺'), false, '同类型 emoji 被剥掉：' + second)
  assert.equal(second.includes('。'), false, 'emoji 前的句号被删掉：' + second)
  assert.equal(kaomoji.some(item => second.endsWith(item)), true, '同类型改成颜文字：' + second)
  clock += 10 * 1000
  const third = await modelReply('第三条。 ✨')
  assert.equal(third, '第三条', '45 秒内不再补装饰：' + third)
})

test('relay: OW 群长回复收到 100 字内，宿主等底层词整句不发（v0.34.31）', async t => {
  let clock = 6_000_000
  const groupId = 200000001
  const {relay,ctx,calls}=createHarness(t,{groups:[groupId],ownerQq:205,now:()=>clock,reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  let turn = 0
  async function modelReply(text) {
    turn += 1
    relay.handleRawEvent(textEvent('芋圆 测试一下',{message_id:950+turn,group_id:groupId}))
    await flush()
    const prompt = calls.prompt.at(-1)
    ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:prompt.requestId}},turn})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn,message:{content:[{type:'text',text}]}}})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn,reason:{kind:'completed'}}})
    await flush()
    return calls.sends.at(-1).text
  }
  const long = await modelReply('这是一句很长的话，'.repeat(20))
  assert.ok(calls.prompt[0].content[0].text.includes('回复控制在 100 字以内'), 'prompt 写明 100 字上限')
  assert.ok(Array.from(long).length <= 105, '长回复被收到 100 字附近：' + long)

  clock += 50 * 1000
  const leaked = await modelReply('一只都没有，只能把话打出来、交给宿主帮我发出去。今天天气不错')
  assert.equal(leaked.includes('宿主'), false, '宿主不能说出去：' + leaked)
  assert.ok(leaked.includes('今天天气不错'), leaked)
})

test('relay: OW 群里整理群消息放宽到 300 字（v0.34.50）', async t => {
  let clock = 6_000_000
  const groupId = 200000001
  const {relay,ctx,calls}=createHarness(t,{groups:[groupId],ownerQq:205,now:()=>clock,reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 总结一下群里的聊天记录',{message_id:1961,group_id:groupId}))
  await flush()
  const prompt = calls.prompt.at(-1)
  assert.ok(prompt.content[0].text.includes('可以写到 300 字以内'), 'prompt 换成 300 字摘要规则')
  assert.ok(prompt.content[0].text.includes('最多 300 字'), '长度提示也是 300')
  const long = '第一段讲的是大家在聊新版本，'.repeat(12) + '最后一句结论。'
  assert.ok(Array.from(long).length > 150)
  ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:prompt.requestId}},turn:1})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:long}]}}})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
  await flush()
  const sent = calls.sends.at(-1).text
  assert.ok(Array.from(sent).length > 150, '没有被 100 字硬上限切掉：' + sent)
})

test('relay: 你知道水母贝菈菈是谁吗 → 按记忆回她，不随机点群友乙（v0.34.8）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'人物：100000002=已圆寂☠️Bwiang#5599 群友乙|安、群友乙；100000017=水母贝菈菈#5965|水母；','utf8')

  relay.handleRawEvent(textEvent('芋圆 你知道水母贝菈菈是谁吗 你可以说说你对她的印象吗',{message_id:984,user_id:205}))
  await flush()

  assert.equal(calls.replies.length,1)
  assert.ok(calls.replies[0].text.includes('水母贝菈菈#5965'),calls.replies[0].text)
  assert.equal(calls.replies[0].text.includes('群友乙'),false)
})

test('relay: 你是谁 → 回 bot 自己的名字，不抽群友（v0.32.9）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 你是谁',{message_id:961,user_id:205}))
  await flush()
  assert.equal(calls.replies.length,1)
  assert.equal(calls.replies[0].text,'我是芋圆呀')
  assert.equal(calls.memberList.length,0,'不抽群友')

  relay.handleRawEvent(textEvent('芋圆 你谁啊',{message_id:962,user_id:206}))
  await flush()
  assert.equal(calls.replies.length,2)
  assert.equal(calls.replies[1].text,'我是芋圆呀')
})

test('relay: 你是什么人设 → 回你猜，不交代设定（v0.33.6）', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 你是什么人设',{message_id:971,user_id:205}))
  await flush()
  assert.equal(calls.replies.length,1)
  assert.equal(calls.replies[0].text,'你猜')
  assert.equal(calls.prompt.length,0,'不把设定交给模型')

  relay.handleRawEvent(textEvent('芋圆 你的设定是什么',{message_id:972,user_id:206}))
  await flush()
  assert.equal(calls.replies.length,2)
  assert.equal(calls.replies[1].text,'你猜')
})

test('relay: mmp 问我是谁 → 用记忆里的指定回复（v0.33.3）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'回谁：100000025=是拔刀能留住哥哥吗，大家都叫你mmp；','utf8')

  relay.handleRawEvent(textEvent('芋圆 我是谁',{
    message_id:991,
    user_id:100000025,
    sender:{user_id:100000025,nickname:'mmp',card:'mmp拔刀能留住哥哥吗#5745',role:'member'},
  }))
  await flush()

  assert.equal(calls.replies.length,1)
  assert.equal(calls.replies[0].text,'是拔刀能留住哥哥吗，大家都叫你mmp')
})

test('relay: 旧记忆无期限拉黑不再执行（v0.33.2）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'人物：100000007=李锺隐#5801|李哥；拉黑：100000002；','utf8')

  relay.handleRawEvent(textEvent('芋圆 李哥是谁',{message_id:992,user_id:100000002}))
  await flush()
  assert.equal(calls.replies.length,1,'旧记忆不再永久屏蔽')

  relay.handleRawEvent(textEvent('芋圆 李哥是谁',{message_id:993,user_id:205}))
  await flush()
  assert.equal(calls.replies.length,2,'别人照常回')
  assert.ok(calls.replies[0].text.includes('李锺隐#5801'))
})

test('relay: 人类对着示例机器人A说话、没喊她就不接（v0.33.4）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'人物：100000011=耍公面前刀大关|耍公；机器人：100000024=示例机器人A、示例机器人B；','utf8')

  // 对着示例机器人A问「耍公是谁」：没喊芋圆 → 不接（连「谁」也不答）
  relay.handleRawEvent(textEvent('示例机器人A 耍公是谁',{message_id:995,user_id:205}))
  await flush()
  assert.equal(calls.replies.length,0)
  assert.equal(calls.prompt.length,0)

  // 同一句但喊了芋圆：算「理 bot」，允许一次
  relay.handleRawEvent(textEvent('示例机器人A 芋圆 耍公是谁',{message_id:996,user_id:206}))
  await flush()
  assert.equal(calls.replies.length,1)
  assert.equal(calls.replies[0].text,'是耍公面前刀大关呀')

  // 10 分钟内再来一次：不理
  relay.handleRawEvent(textEvent('示例机器人A 芋圆 李哥是谁',{message_id:997,user_id:206}))
  await flush()
  assert.equal(calls.replies.length,1)
})

test('relay: 其他 bot 没喊她就不接（v0.32.8）', async t => {
  const {relay,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  mkdirSync(join(dir,'.qq-relay','memory'),{recursive:true})
  writeFileSync(join(dir,'.qq-relay','memory','100.md'),'机器人：100000024；','utf8')

  relay.handleRawEvent(groupEvent({
    message_id:951,
    user_id:100000024,
    sender:{user_id:100000024,nickname:'示例机器人A',card:'示例机器人B',role:'member'},
    message:[{type:'text',data:{text:'今天天气不错'}}],
    raw_message:'今天天气不错',
  }))
  await flush()

  assert.equal(calls.prompt.length,0)
  assert.equal(calls.replies.length,0)
})

test('relay: 引用一张图问她 → prompt 带上那张图（v0.33.5）', async t => {
  const {relay,calls,chatLog}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  chatLog.append(100,{
    time:Date.parse('2026-11-08T20:00:00+08:00')-60_000,
    messageId:'img-1',
    userId:'205',
    nickname:'甲',
    role:'member',
    text:'',
    media:[{kind:'image',status:'saved',path:'.qq-relay/media/100/2026-10-30/img-1-0.jpg'}],
  })

  relay.handleRawEvent(textEvent('芋圆 你看这个',{
    message_id:998,
    message:[{type:'reply',data:{id:'img-1'}},{type:'text',data:{text:'芋圆 你看这个'}}],
    raw_message:'[CQ:reply,id=img-1]芋圆 你看这个',
  }))
  await flush()

  assert.equal(calls.prompt.length,1)
  const text=calls.prompt[0].content[0].text
  assert.ok(text.includes('.qq-relay/media/100/2026-10-30/img-1-0.jpg'),text)
  assert.ok(text.includes('[图片：'),text)
})

test('relay: 引用普通文字问她 → prompt 带上被引用原文（v0.34.3）', async t => {
  const {relay,calls,chatLog}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  chatLog.append(100,{
    time:Date.parse('2026-11-08T20:00:00+08:00')-60_000,
    messageId:'quote-1',
    userId:'207',
    nickname:'alice',
    card:'alice',
    role:'member',
    text:'这版本猩猩是不是废了',
  })

  relay.handleRawEvent(textEvent('芋圆 你怎么看',{
    message_id:999,
    user_id:205,
    message:[{type:'reply',data:{id:'quote-1'}},{type:'text',data:{text:'芋圆 你怎么看'}}],
    raw_message:'[CQ:reply,id=quote-1]芋圆 你怎么看',
  }))
  await flush()

  assert.equal(calls.prompt.length,1)
  const text=calls.prompt[0].content[0].text
  assert.ok(text.includes('（引用 quote-1）芋圆 你怎么看'),text)
  assert.ok(text.includes('  ↳ 引用'),text)
  assert.ok(text.includes('[alice]'),text)
  assert.ok(text.includes('这版本猩猩是不是废了'),text)
})

test('conversation: model skip sends neither text nor automatic sticker', async t=>{
 const {relay,ctx,calls}=createHarness(t)
 relay.handleRawEvent(groupEvent({message_id:8801}));await flush()
 const requestId=calls.prompt[0].requestId
 ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:requestId}},turn:1})
 ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:'[[跳过]]'}]}}})
 ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
 await flush()
 assert.equal(calls.sends.length,0);assert.equal(calls.images.length,0);assert.equal(calls.replies.length,0)
})
test('conversation: two speakers buffered separately, one speaker followups merge',async t=>{
 const {relay,ctx,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:40,ackDelayMs:0}})
 relay.handleRawEvent(textEvent('芋圆 猩猩不跳后排',{message_id:8811,user_id:205}))
 relay.handleRawEvent(textEvent('芋圆 我要上课',{message_id:8812,user_id:206}))
 relay.handleRawEvent(textEvent('芋圆 在前面当大锤玩',{message_id:8813,user_id:205}))
 await wait(80);await flush()
 assert.equal(calls.prompt.length,1)
 const prompt=calls.prompt[0].content[0].text
 assert.notEqual(prompt.includes('在前面当大锤玩'),prompt.includes('我要上课'))
 const requestId=calls.prompt[0].requestId
 ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:requestId}},turn:1})
 ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:'[[跳过]]'}]}}})
 ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
 await flush()
 assert.equal(calls.prompt.length,2)
 const game=calls.prompt.map(x=>x.content[0].text).find(x=>x.includes('猩猩不跳后排'))
 assert.ok(game.includes('在前面当大锤玩'))
 assert.ok(!game.includes('我要上课'))
})

test('member directory: mogeko tag answers current card without model or lottery', async t=>{
 const {relay,calls}=createHarness(t,{members:[{user_id:345,card:'阿美丽丽的 Mogeko#51569',nickname:'莫'}]})
 relay.handleRawEvent(textEvent('芋圆 mogeko是谁',{message_id:88001,user_id:205}));await flush()
 assert.ok(calls.replies[0].text.includes('阿美丽丽的 Mogeko#51569'));assert.equal(calls.prompt.length,0)
})

test('relay: 5 位群友复读 → 60% 掷中时发「打断！」，第 5 条不进模型（v0.33.7）', async t=>{
 const originalRandom=Math.random
 Math.random=()=>0
 t.after(()=>{Math.random=originalRandom})
 const {relay,calls,chatLog}=createHarness(t)
 const repeat=(userId,messageId,text='芋圆复读测试')=>textEvent(text,{message_id:messageId,user_id:userId,sender:{user_id:userId,nickname:'群友',card:'',role:'member'}})
 for(let i=0;i<4;i++) relay.handleRawEvent(repeat(300+i,9100+i))
 await flush()
 assert.equal(calls.sends.some(send=>send.text==='打断！'),false)
 relay.handleRawEvent(repeat(304,9104))
 await flush()
 assert.equal(calls.sends.filter(send=>send.text==='打断！').length,1)
 const logged=chatLog.readRecent(100,0).map(record=>record.messageId)
 assert.equal(logged.includes('9100'),true)
 assert.equal(logged.includes('9104'),false,'触发打断的那条不该再写进聊天记录')
})

test('relay: 纯表情刷屏也算同一句，5 人刷同一个表情发「打断！」（v0.34.28）', async t=>{
 const originalRandom=Math.random
 Math.random=()=>0
 t.after(()=>{Math.random=originalRandom})
 const {relay,calls}=createHarness(t)
 const face=(userId,messageId)=>groupEvent({
  message_id:9400+messageId,
  user_id:userId,
  message:[{type:'face',data:{id:'76'}}],
  raw_message:'[CQ:face,id=76]',
 })
 for(let i=0;i<4;i++) relay.handleRawEvent(face(340+i,i))
 await flush()
 assert.equal(calls.sends.some(send=>send.text==='打断！'),false,'4 个人还不够')
 relay.handleRawEvent(face(344,4))
 await flush()
 assert.equal(calls.sends.filter(send=>send.text==='打断！').length,1,'第 5 个刷「赞」的人触发')
})

test('relay: 没喊她时群友复读「打断！」也回 1（v0.34.27 恢复）', async t=>{
 const originalRandom=Math.random
 Math.random=()=>0
 t.after(()=>{Math.random=originalRandom})
 const {relay,calls}=createHarness(t)
 const say=(userId,messageId,text)=>textEvent(text,{message_id:9200+messageId,user_id:userId,sender:{user_id:userId,nickname:'群友',card:'',role:'member'}})
 for(let i=0;i<5;i++) relay.handleRawEvent(say(320+i,10+i,'打断！'))
 await flush()
 assert.equal(calls.sends.filter(send=>send.text==='1').length,1,'复读「打断！」回 1，不用喊她')
 assert.equal(calls.prompt.length,0)
})

test('relay: 没喊她的普通刷屏也掷「打断！」（v0.34.27 恢复 v0.33.7 玩法）', async t=>{
 const originalRandom=Math.random
 Math.random=()=>0
 t.after(()=>{Math.random=originalRandom})
 const {relay,calls,chatLog}=createHarness(t)
 const say=(userId,messageId)=>textEvent('笑死',{message_id:9300+messageId,user_id:userId,sender:{user_id:userId,nickname:'群友',card:'',role:'member'}})
 for(let i=0;i<4;i++) relay.handleRawEvent(say(330+i,i))
 await flush()
 assert.equal(calls.sends.some(send=>send.text==='打断！'),false)
 relay.handleRawEvent(say(334,4))
 await flush()
 assert.equal(calls.sends.filter(send=>send.text==='打断！').length,1)
 assert.equal(chatLog.readRecent(100,0).some(record=>record.messageId==='9304'),false,'触发打断的那条不写聊天记录')
})


test('relay: @其他人问你是谁不抢答', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  for (const target of [100000019, 205]) {
    relay.handleRawEvent(groupEvent({message_id:70000+target,user_id:206,
      message:[{type:'at',data:{qq:String(target)}},{type:'text',data:{text:'你是谁'}}],
      raw_message:'[CQ:at,qq='+target+']你是谁'}))
    await flush()
  }
  assert.equal(calls.replies.length,0)
  assert.equal(calls.prompt.length,0)
})


test('OW：缓存代号是谁进入百科模型，不被群友身份兜底拦截', async t => {
  const { createOwKnowledgeStore } = await import('../lib/model/ow-knowledge.js')
  const db = createOwKnowledgeStore()
  db.save({ id: 'testpro', name: 'TestPro', kind: 'player', aliases: ['测试代号'], summary: '守望先锋职业选手。', sources: ['https://liquipedia.net/overwatch/TestPro'] })
  const { relay, calls } = createHarness(t, { owKnowledge: db })
  relay.handleRawEvent(textEvent('芋圆 测试代号是谁'))
  await flush()
  assert.equal(calls.prompt.length, 1)
  assert.match(calls.prompt[0].content[0].text, /TestPro/)
  assert.match(calls.prompt[0].content[0].text, /优先使用缓存/)
})

test('OW：当前战队问题带联网要求，未缓存 OW 人物也交给模型查证', async t => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(atEvent('守望先锋职业选手新代号是谁，现在在哪个队'))
  await flush()
  assert.equal(calls.prompt.length, 1)
  assert.match(calls.prompt[0].content[0].text, /必须联网/)
})

test('OW：普通群消息闸门路径同样注入缓存资料', async t => {
  const classifier = { async classify() { return { reply: true, confidence: 0.9, reason: '测试', targetMsgIds: [] } } }
  const { relay, calls, state } = createHarness(t, { gate: { enabled: true, debounce: '20ms' }, classifier })
  state.update(100, { lastBotSpeakAt: Date.parse('2026-11-08T20:00:00+08:00') - 1000 })
  relay.handleRawEvent(textEvent('芋圆 聊聊温斯顿的背景吧'))
  await wait(150)
  assert.equal(calls.prompt.length, 1)
  assert.match(calls.prompt[0].content[0].text, /优先使用缓存/)
  assert.match(calls.prompt[0].content[0].text, /地平线殖民地/)
})

test('relay：没提到芋圆的 OW 英雄讨论不接（v0.34.4）', async t => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(textEvent('这个版本黑影太强了吧', { message_id: 7101 }))
  relay.handleRawEvent(textEvent('温斯顿怎么跳后排', { message_id: 7102 }))
  await flush()
  assert.equal(calls.prompt.length, 0)
  assert.equal(calls.sends.length, 0)
  assert.equal(calls.replies.length, 0)
})

test('relay：喊了芋圆才把 OW 英雄问题交给她（v0.34.4）', async t => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(textEvent('芋圆 这个版本黑影改了什么', { message_id: 7103 }))
  await flush()
  assert.equal(calls.prompt.length, 1)
  assert.match(calls.prompt[0].content[0].text, /黑影/)
})

test('relay：@别人但正文点名她，仍要接（v0.34.38）', async t => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(atOtherEvent('芋圆，他咋了', { message_id: 7104 }))
  await flush()
  assert.equal(calls.prompt.length, 1, '@别人同时点名她不能整条吞掉')
  assert.match(calls.prompt[0].content[0].text, /芋圆/)
})

test('relay：@别人且没点名她，仍然不接（v0.34.38 保持）', async t => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(atOtherEvent('他咋了', { message_id: 7105 }))
  await flush()
  assert.equal(calls.prompt.length, 0)
})

test('OW：不带游戏名的黑影版本问题附带联网要求和规范英文名', async t => {
  const { relay, calls } = createHarness(t)
  relay.handleRawEvent(atEvent('这个版本黑影做了什么改动'))
  await flush()
  assert.equal(calls.prompt.length, 1)
  const prompt = calls.prompt[0].content[0].text
  assert.match(prompt, /必须联网/)
  assert.match(prompt, /Sombra/)
  assert.match(prompt, /sombra/)
})

test('OW：泡神未核实就猜成主人时，回发必须替换为澄清', async t => {
  const { createOwKnowledgeStore } = await import('../lib/model/ow-knowledge.js')
  const { relay, ctx, calls } = createHarness(t, { owKnowledge: createOwKnowledgeStore(null, { seeds: [] }) })
  relay.handleRawEvent(atEvent('泡神是谁'))
  await flush()
  assert.equal(calls.prompt.length, 1)
  assert.match(calls.prompt[0].content[0].text, /禁止.*群友|不得.*群友/)
  ctx.emit('agent/inbox/claimed', { agent: { session: { id: 'session-1' } }, message: { source: { rpcId: calls.prompt[0].requestId } }, turn: 1 })
  ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '群里这称呼应该就是喊你的呀，泡芙的泡。' }] } } })
  ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await flush()
  assert.equal(calls.sends.length, 1)
  assert.match(calls.sends[0].text, /尚未核实/)
  assert.doesNotMatch(calls.sends[0].text, /就是喊你的/)
})

test('OW：用户配置的泡神资料进入模型并允许按 YJJPP 回发', async t => {
  const { relay, ctx, calls } = createHarness(t)
  relay.handleRawEvent(atEvent('泡神是谁'))
  await flush()
  assert.equal(calls.prompt.length, 1)
  assert.match(calls.prompt[0].content[0].text, /YJJPP/)
  assert.match(calls.prompt[0].content[0].text, /何浩佳/)
  ctx.emit('agent/inbox/claimed', { agent: { session: { id: 'session-1' } }, message: { source: { rpcId: calls.prompt[0].requestId } }, turn: 1 })
  ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '按本群叫法是 YJJPP（炮炮），本名何浩佳，前 OW 职业选手；泡神不是固定外号。' }] } } })
  ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await flush()
  assert.equal(calls.sends.length, 1)
  assert.match(calls.sends[0].text, /YJJPP/)
  assert.doesNotMatch(calls.sends[0].text, /尚未核实/)
})

test('OW 来源：黑影问题真实读取正文，但回发不附来源（v0.34.4）', async t => {
  const reads = []
  const url = 'https://ow.blizzard.cn/news/patch-notes/live/2026/10/'
  const { relay, ctx, calls } = createHarness(t, { owSources: { async read(args) { reads.push(args); return { ok: true, kind: 'patch', sources: [{ url, text: '自动手枪伤害从8降至7', title: '2026年10月7日' }], checked: [url], errors: [] } } } })
  relay.handleRawEvent(atEvent('这个版本黑影做了什么改动'))
  await flush()
  assert.equal(reads[0].kind, 'patch')
  assert.equal(reads[0].hero, 'sombra')
  assert.match(calls.prompt[0].content[0].text, /自动手枪伤害从8降至7/)
  assert.doesNotMatch(calls.prompt[0].content[0].text, /ow\.blizzard\.cn/)
  ctx.emit('agent/inbox/claimed', { agent: { session: { id: 'session-1' } }, message: { source: { rpcId: calls.prompt[0].requestId } }, turn: 1 })
  ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '自动手枪每发伤害从8降至7。' }] } } })
  ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await flush()
  const sent = calls.sends.map(x => x.text).join('')
  assert.equal(sent, '自动手枪每发伤害从8降至7')
  assert.doesNotMatch(sent, /来源|https?:|ow\.blizzard\.cn/)
})

test('OW 来源：双英雄问题不预读，模型回答照发（v0.34.24）', async t => {
  const reads = []
  const { relay, ctx, calls } = createHarness(t, { owSources: { async read(args) { reads.push(args); return { ok: false, kind: args.kind, sources: [], checked: [], errors: [] } } } })
  relay.handleRawEvent(atEvent('宝宝奥丽莎打d.mon好打吗？'))
  await flush()
  assert.equal(reads.length, 0, '对位问题不读单英雄 Wiki / 补丁')
  assert.equal(calls.prompt.length, 1)
  ctx.emit('agent/inbox/claimed', { agent: { session: { id: 'session-1' } }, message: { source: { rpcId: calls.prompt[0].requestId } }, turn: 1 })
  ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '宝宝这个对位偏舒服，金身扛得住她的冲撞推开，长矛也能把她从盾后拨出来；别隔着盾对枪，绕侧面打就好。' }] } } })
  ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await flush()
  const sent = calls.sends.map(x => x.text).join('')
  assert.match(sent, /金身|长矛/)
  assert.doesNotMatch(sent, /多位英雄|请先指定/)
})

test('OW 来源：Wiki 读取失败时允许模型联网回答，只清来源（v0.34.14）', async t => {
  const { relay, ctx, calls } = createHarness(t)
  relay.handleRawEvent(atEvent('介绍一下黑影的背景'))
  await flush()
  assert.equal(calls.policyGuard({ name: 'web_search', arguments: { queries: ['黑影'] } }), undefined, '不再禁止通用搜索')
  ctx.emit('agent/inbox/claimed', { agent: { session: { id: 'session-1' } }, message: { source: { rpcId: calls.prompt[0].requestId } }, turn: 1 })
  ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '我记得是这样，来源 https://www.163.com/dy/article/fake.html' }] } } })
  ctx.emit('session/event', { header: { id: 'session-1' } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await flush()
  const sent = calls.sends.map(x => x.text).join('')
  assert.ok(sent.length > 0)
  assert.match(sent, /我记得是这样/)
  assert.doesNotMatch(sent, /163\.com|https?:|来源/)
})

test('OW 来源：英雄问题与无英雄名的连发追问合并后仍读官方补丁', async t => {
  const reads = []
  const { relay, calls } = createHarness(t, { reply: { quote: false, mergeWindowMs: 20, ackDelayMs: 0 }, owSources: { async read(args) { reads.push(args); return { ok: false, kind: args.kind, sources: [], checked: [], errors: [] } } } })
  relay.handleRawEvent(atEvent('黑影这个版本改了什么', { message_id: 10 }))
  relay.handleRawEvent(atEvent('具体说说', { message_id: 11 }))
  await wait(180)
  assert.equal(calls.prompt.length, 1)
  assert.equal(reads[0].hero, 'sombra')
  assert.equal(reads[0].kind, 'patch')
})

test('relay: 引用合并转发问她 → prompt 展开聊天记录（v0.34.17）', async t => {
  const forwardData = {
    messages: [
      { user_id: 205, time: 1793385945, sender: { user_id: 205, nickname: '甲', card: '' }, message: [{ type: 'text', data: { text: '今天花了一块钱呗' } }] },
      { user_id: 206, time: 1793385967, sender: { user_id: 206, nickname: '乙', card: '' }, message: [{ type: 'text', data: { text: '梁文锋还是太贵了' } }] },
    ],
  }
  const { relay, calls, chatLog } = createHarness(t, { reply: { quote: false, mergeWindowMs: 0, ackDelayMs: 0 }, forwardData })
  chatLog.append(100, {
    time: Date.parse('2026-11-08T20:00:00+08:00') - 60_000,
    messageId: 'fwd-1',
    userId: '207',
    nickname: 'alice',
    card: 'alice',
    role: 'member',
    text: '',
    raw: '[CQ:forward,id=7702535753517857519]',
  })

  relay.handleRawEvent(textEvent('芋圆评价一下。', {
    message_id: 1301,
    message: [{ type: 'reply', data: { id: 'fwd-1' } }, { type: 'text', data: { text: '芋圆评价一下。' } }],
    raw_message: '[CQ:reply,id=fwd-1]芋圆评价一下。',
  }))
  await flush()

  assert.deepEqual(calls.forwards.map(item => item.id), ['7702535753517857519'])
  assert.equal(calls.prompt.length, 1)
  const text = calls.prompt[0].content[0].text
  assert.ok(text.includes('合并转发的聊天记录 · 2 条'), text)
  assert.ok(text.includes('[甲]：今天花了一块钱呗'), text)
  assert.ok(text.includes('[乙]：梁文锋还是太贵了'), text)
  assert.ok(!text.includes('（原消息没有文字）'), text)
})

test('relay: @ 芋圆 直接转发聊天记录 → prompt 也展开（v0.34.17）', async t => {
  const forwardData = {
    messages: [
      { user_id: 205, time: 1793385945, sender: { user_id: 205, nickname: '甲', card: '' }, message: [{ type: 'text', data: { text: '这版本猩猩是不是废了' } }] },
    ],
  }
  const { relay, calls } = createHarness(t, { reply: { quote: false, mergeWindowMs: 0, ackDelayMs: 0 }, forwardData })
  relay.handleRawEvent(groupEvent({
    message_id: 1302,
    message: [
      { type: 'at', data: { qq: '999' } },
      { type: 'forward', data: { id: '7702382018478626432' } },
    ],
    raw_message: '[CQ:at,qq=999][CQ:forward,id=7702382018478626432]',
  }))
  await flush()

  assert.deepEqual(calls.forwards.map(item => item.id), ['7702382018478626432'])
  assert.equal(calls.prompt.length, 1)
  const text = calls.prompt[0].content[0].text
  assert.ok(text.includes('合并转发 1 条'), text)
  assert.ok(text.includes('这版本猩猩是不是废了'), text)
})

test('relay: 合并转发读不到时 prompt 明说读不到，不说「原消息没有文字」（v0.34.17）', async t => {
  const { relay, calls, chatLog } = createHarness(t, { reply: { quote: false, mergeWindowMs: 0, ackDelayMs: 0 }, forwardFails: true })
  chatLog.append(100, {
    time: Date.parse('2026-11-08T20:00:00+08:00') - 60_000,
    messageId: 'fwd-2',
    userId: '207',
    nickname: 'alice',
    card: 'alice',
    role: 'member',
    text: '',
    raw: '[CQ:forward,id=7702469266806260122]',
  })
  relay.handleRawEvent(textEvent('芋圆 这个怎么看', {
    message_id: 1303,
    message: [{ type: 'reply', data: { id: 'fwd-2' } }, { type: 'text', data: { text: '芋圆 这个怎么看' } }],
    raw_message: '[CQ:reply,id=fwd-2]芋圆 这个怎么看',
  }))
  await flush()

  assert.equal(calls.prompt.length, 1)
  const text = calls.prompt[0].content[0].text
  assert.ok(text.includes('合并转发的聊天记录 · 读不到内容'), text)
  assert.ok(!text.includes('（原消息没有文字）'), text)
})


test('relay：按需注入人物记忆，统一按 100 字提示，非 OW 群不硬切', async t => {
  const {relay,ctx,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  const memory=join(dir,'.qq-relay','memory')
  mkdirSync(memory,{recursive:true})
  writeFileSync(join(memory,'100.entries.json'),JSON.stringify({version:1,entries:[
    {id:'base',kind:'core',text:'测试群聊守望'},
    {id:'bw',kind:'person',aliases:['bw'],text:'bw最近练安娜'},
    {id:'other',kind:'person',aliases:['另一个人'],text:'不相关的私有标记'},
  ]}))
  const answer='这局先看队伍站位和技能交换。'.repeat(10)
  for(let index=1;index<=2;index++) {
    relay.handleRawEvent(textEvent('芋圆 分析一下bw的战绩',{message_id:99000+index}))
    await flush()
    const request=calls.prompt.at(-1)
    const prompt=request.content[0].text
    assert.match(prompt,/bw最近练安娜/)
    assert.doesNotMatch(prompt,/不相关的私有标记/)
    assert.match(prompt,/回复控制在 100 字以内/)
    ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:request.requestId}},turn:index})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:index,message:{content:[{type:'text',text:answer}]}}})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:index,reason:{kind:'completed'}}})
    await flush()
    assert.ok(Array.from(calls.sends.at(-1).text).length>100,'普通群保留完整正文')
    assert.ok(Array.from(calls.sends.at(-1).text).length<=240)
  }
})


test('relay：自述年龄按当前日期，10月31日诞生两天', async t => {
  const {relay,calls}=createHarness(t,{now:()=>Date.parse('2026-10-31T10:00:00+08:00'),reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 你多大了',{message_id:99101}))
  await flush()
  assert.equal(calls.prompt.length,0)
  assert.match(calls.sends.at(-1).text,/诞生2天/)
  assert.match(calls.sends.at(-1).text,/2026年10月29日/)
  assert.doesNotMatch(calls.sends.at(-1).text,/个月/)
})

test('relay：萌宝宝交给模型自然回应，只附称呼与发言人', async t => {
  const {relay,calls}=createHarness(t,{now:()=>Date.parse('2026-10-31T10:00:00+08:00'),reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆萌宝宝',{message_id:99102,sender:{nickname:'YuYuYu',card:'YuYuYu'}}))
  await flush()
  const prompt=calls.prompt.at(-1).content[0].text
  assert.match(prompt,/亲昵称呼/)
  assert.match(prompt,/YuYuYu/)
  assert.doesNotMatch(prompt,/自身年龄|ageLabel/)
  assert.match(prompt,/围绕当前称呼/)
})


test('relay：泛称宝宝不唤醒，明确点名或@时保留亲昵回应', async t => {
  const {relay,calls}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  for(const [i,text] of ['宝宝','萌宝宝','宝贝在吗','宝子来聊天','我家宝宝真可爱'].entries()) {
    relay.handleRawEvent(textEvent(text,{message_id:99200+i}))
  }
  await flush()
  assert.equal(calls.prompt.length,0)
  assert.equal(calls.sends.length,0)
  relay.handleRawEvent(atEvent('萌宝宝',{message_id:99220}))
  await flush()
  assert.equal(calls.prompt.length,1)
  assert.match(calls.prompt[0].content[0].text,/亲昵称呼/)
})


test('relay：OW 群定时合并派发正常初始化装饰状态', async t => {
  const {relay,calls}=createHarness(t,{groups:[200000001],reply:{quote:false,mergeWindowMs:20,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 yuyuyu说你是萌宝宝',{group_id:200000001,message_id:99301}))
  await wait(60); await flush()
  assert.equal(calls.prompt.length,1)
  assert.match(calls.prompt[0].content[0].text,/装饰：/)
  assert.match(calls.prompt[0].content[0].text,/芋圆 yuyuyu说你是萌宝宝/)
  assert.match(calls.prompt[0].content[0].text,/亲昵称呼/)
})

test('relay：定时拼接抛错只记录本轮错误，后续消息仍可派发', async t => {
  let fail=true
  const errors=[]
  const owKnowledge={lookup:()=>[],isQuery:()=>false,unverifiedAlias:()=>false,note:()=>{if(fail)throw new Error('injected-note-error');return ''}}
  const {relay,calls}=createHarness(t,{owKnowledge,logger:{error:message=>errors.push(message)},reply:{quote:false,mergeWindowMs:20,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆在吗',{message_id:99302}))
  await wait(60); await flush()
  assert.equal(calls.prompt.length,0)
  assert.ok(errors.some(text=>text.includes('injected-note-error')))
  fail=false
  relay.handleRawEvent(textEvent('芋圆再试一次',{message_id:99303}))
  await wait(60); await flush()
  assert.equal(calls.prompt.length,1)
})


test('relay：Evolve解释和超长总结完整回发，宿主不补省略号', async t => {
  const {relay,ctx,calls}=createHarness(t,{replyChunkSize:100,reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  const samples=[
    ['芋圆 evolve是啥','就是8.0的新动作体系：Reborn沿用现有技能，Evolve按职业个性重做，Zephyr只有后者'],
    ['芋圆 总结一下前瞻内容，详细一点','这是完整总结的第一部分。'.repeat(20)+'最后一个结论也要完整发送到群里'],
  ]
  for(let i=0;i<samples.length;i++) {
    const [question,answer]=samples[i]
    relay.handleRawEvent(textEvent(question,{message_id:99400+i}));await flush()
    const request=calls.prompt.at(-1)
    ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:request.requestId}},turn:i+1})
    const before=calls.sends.length
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:i+1,message:{content:[{type:'text',text:answer}]}}})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:i+1,reason:{kind:'completed'}}})
    await flush()
    assert.equal(calls.sends.slice(before).map(x=>x.text).join(''),answer)
    assert.ok(calls.sends.slice(before).every(x=>x.text.length<=100))
  }
})


test('relay：长回复离线时所有分片入队，重连后完整补发', async t => {
  const {relay,ctx,calls,client}=createHarness(t,{connected:false,replyChunkSize:100,reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆 详细说说',{message_id:99410}));await flush()
  const request=calls.prompt.at(-1)
  const answer='先保留这一整句说明。'.repeat(24)+'最后的结论也要补发完毕'
  ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:request.requestId}},turn:1})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:answer}]}}})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
  await flush()
  assert.equal(calls.sends.length,0)
  assert.ok(relay.snapshot().sendQueue>=3)
  client.connected=true;client.emit('open');await flush()
  assert.equal(relay.snapshot().sendQueue,0)
  assert.equal(calls.sends.map(x=>x.text).join(''),answer)
})

test('OW 语音：子页结果进入prompt并要求区分触发条件和定向补查', async t => {
  const reads = []
  const { relay, calls } = createHarness(t, { owSources: { async read(args) {
    reads.push(args)
    return { ok: true, kind: 'wiki', sources: [{ title: '死怨 — 台词和语音', text: '杀戮狂宴 - 自身：これがあたしの成れの果てだ！\n杀戮狂宴 - 消灭：この怒りを味わうがいい！' }], checked: [], errors: [] }
  } } })
  relay.handleRawEvent(atEvent('死怨的大招日语语音是什么'))
  await flush()
  assert.equal(reads[0].topic, 'quotes')
  const prompt = calls.prompt[0].content[0].text
  assert.match(prompt, /この怒りを味わうがいい/)
  assert.match(prompt, /开大瞬间.*消灭/)
  assert.match(prompt, /site:overwatch.huijiwiki.com/)
})

test('relay：重启后直接交接也先限制工具，交接期间禁止全部工具', async t => {
  const { relay, ctx, calls, mapping, dir } = createHarness(t)
  mapping.set(100, { sessionId: 'restored-session', workspacePath: dir, title: '旧群会话' })
  const rotation = relay.rotateNow(100)
  await flush()
  assert.equal(typeof calls.policyGuard, 'function', '恢复的旧会话必须先安装权限')
  for (const name of ['pwsh', 'read', 'web_search', 'qq_send']) {
    assert.equal(calls.policyGuard({ name, arguments: {} }), '会话交接期间禁止调用工具')
  }
  const request = calls.prompt.at(-1)
  ctx.emit('agent/inbox/claimed', { agent: { session: { id: request.sessionId } }, message: { source: { rpcId: request.requestId } }, turn: 1 })
  ctx.emit('session/event', { header: { id: request.sessionId } }, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '事件：无' }] } } })
  ctx.emit('session/event', { header: { id: request.sessionId } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  assert.equal((await rotation).ok, true)
  assert.equal(calls.sends.length, 0)
  assert.equal(calls.policyGuard({ name: 'web_search', arguments: { queries: ['天气'] } }), undefined, '交接结束恢复普通聊天权限')
})

test('relay：交接权限安装失败时不派发模型，使用本地兜底', async t => {
  const { relay, calls, mapping, dir } = createHarness(t, { policyUnavailable: true })
  mapping.set(100, { sessionId: 'restored-session', workspacePath: dir, title: '旧群会话' })
  assert.equal((await relay.rotateNow(100)).ok, true)
  assert.equal(calls.prompt.length, 0)
  assert.equal(calls.sends.length, 0)
  const files = readdirSync(join(dir, '.qq-relay', 'memory', 'handoffs', '100')).filter(name => name.endsWith('.json'))
  assert.equal(JSON.parse(readFileSync(join(dir, '.qq-relay', 'memory', 'handoffs', '100', files[0]), 'utf8')).fallback, true)
})

test('relay：整点定时交接，交接条落盘并前置到新会话', async (t) => {
  let clock = Date.parse('2026-11-03T11:00:00+08:00')
  const { relay, ctx, calls, dir } = createHarness(t, {
    now: () => clock, rotate: { idleMs: 600000, handoffChars: 200 },
  })
  relay.handleRawEvent(groupEvent())
  await flush()

  // 第一轮：正常回话，同时把「当前上下文」灌到 3 万 token（超过阈值 1.5 倍）
  const first = calls.prompt[0]
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: first.requestId } },
    turn: 1,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    time: clock,
    data: {
      turn: 1,
      usage: { inputTokens: 1000, cacheReadTokens: 29000, outputTokens: 10 },
      message: { content: [{ type: 'text', text: '在呢' }] },
    },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()
  assert.deepEqual(calls.sends, [{ groupId: 100, text: '在呢' }])

  // 定时扫描，无需新消息；先让旧会话做无声摘要。
  clock = Date.parse('2026-11-03T12:01:00+08:00')
  await wait(1100)
  await flush()
  const handoffPrompt = calls.prompt[1]
  assert.match(handoffPrompt.content[0].text, /内部任务：会话交接/)
  assert.equal(handoffPrompt.sessionId, 'session-1')

  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: handoffPrompt.requestId } },
    turn: 2,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 2, message: { content: [{ type: 'text', text: '- 事件：在聊内战\n- 基调：热闹' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 2, reason: { kind: 'completed' } },
  })
  await flush()

  relay.handleRawEvent(groupEvent({ message_id: 2 }))
  await flush()
  // 摘要不发群；新会话建好，本轮 prompt 带交接备注
  assert.equal(calls.sends.length, 1)
  assert.equal(calls.create.length, 2)
  const after = calls.prompt.at(-1)
  assert.equal(after.sessionId, 'session-2')
  assert.match(after.content[0].text, /上一个会话的交接条/)
  assert.match(after.content[0].text, /在聊内战/)

  // 交接条落盘，人能直接看
  const handoffFile = join(dir, '.qq-relay', 'memory', 'handoff-100.md')
  assert.ok(existsSync(handoffFile))
  assert.match(readFileSync(handoffFile, 'utf8'), /事件：在聊内战/)
  const history = readdirSync(join(dir, '.qq-relay', 'memory', 'handoffs', '100')).filter(name => name.endsWith('.json'))
  assert.equal(history.length, 1)
  assert.match(readFileSync(join(dir, '.qq-relay', 'memory', 'handoffs', '100', history[0]), 'utf8'), /事件：在聊内战/)
})

test('relay：手动换会话（rotateNow）走同一套交接，状态可读（v0.34.52）', async (t) => {
  const { relay, ctx, calls, dir } = createHarness(t)
  relay.handleRawEvent(groupEvent())
  await flush()

  const first = calls.prompt[0]
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: first.requestId } },
    turn: 1,
  })
  // 这一轮还没结束：手动换会话应当被拒绝
  const busy = await relay.rotateNow(100)
  assert.equal(busy.ok, false)
  assert.equal(busy.code, 'ROTATE_BUSY')

  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    time: Date.parse('2026-11-08T20:00:00+08:00'),
    data: {
      turn: 1,
      usage: { inputTokens: 500, cacheReadTokens: 9000, outputTokens: 8 },
      message: { content: [{ type: 'text', text: '在呢' }] },
    },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 1, reason: { kind: 'completed' } },
  })
  await flush()

  const status = relay.rotateStatus()
  assert.equal(status.groups.length, 1)
  assert.equal(status.groups[0].groupId, 100)
  assert.equal(status.groups[0].calls, 1)
  assert.equal(status.groups[0].contextTokens, 9500)
  assert.equal(status.config.handoffChars, 1000)

  // 没在跑时：先派无声摘要，回答后再换
  const pending = relay.rotateNow(100)
  await flush()
  const handoffPrompt = calls.prompt.at(-1)
  assert.match(handoffPrompt.content[0].text, /内部任务：会话交接/)
  ctx.emit('agent/inbox/claimed', {
    agent: { session: { id: 'session-1' } },
    message: { source: { rpcId: handoffPrompt.requestId } },
    turn: 2,
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'assistant/message',
    data: { turn: 2, message: { content: [{ type: 'text', text: '- 事件：手动换了一次' }] } },
  })
  ctx.emit('session/event', { header: { id: 'session-1' } }, {
    type: 'turn/end',
    data: { turn: 2, reason: { kind: 'completed' } },
  })
  const result = await pending
  assert.equal(result.ok, true)
  assert.equal(result.value.sessionId, 'session-2')
  assert.equal(calls.sends.length, 1)
  assert.match(readFileSync(join(dir, '.qq-relay', 'memory', 'handoff-100.md'), 'utf8'), /手动换了一次/)

  // 换完状态归零，映射指向新会话
  const after = relay.rotateStatus()
  assert.equal(after.groups[0].sessionId, 'session-2')
  assert.equal(after.groups[0].calls, 0)

  // 手动换会话的交接条要在**下一条消息**注入（v0.34.54）：读完就删，只带一次
  relay.handleRawEvent(groupEvent({ message_id: 3 }))
  await flush()
  const injected = calls.prompt.at(-1)
  assert.equal(injected.sessionId, 'session-2')
  assert.match(injected.content[0].text, /上一个会话的交接条/)
  assert.match(injected.content[0].text, /手动换了一次/)
  assert.equal(existsSync(join(dir, '.qq-relay', 'memory', 'handoff-pending-100.json')), false, '待注入文件用完即删')
})



test('relay：离线重复长文本只入队一次，重连后只补发一次', async (t) => {
  const { relay, calls, client } = createHarness(t, { connected: false })
  const text = '今天的对局数据已经整理好了'
  assert.equal((await relay.sendText(100, text)).queued, true)
  assert.equal((await relay.sendText(100, text)).duplicate, true)
  client.connected = true
  client.emit('open')
  await flush()
  assert.deepEqual(calls.sends, [{ groupId: 100, text }])
})


test('relay：问生日时读取配置，普通聊天不注入年龄', async t => {
  const { relay, calls } = createHarness(t, { selfBirthday: '2026-11-01', now: () => Date.parse('2026-11-03T10:00:00+08:00') })
  relay.handleRawEvent(textEvent('芋圆 你的生日是哪天', { message_id: 99401 }))
  await flush()
  assert.equal(calls.prompt.length, 0)
  assert.match(calls.sends.at(-1).text, /2026年11月1日，诞生2天/)
  relay.handleRawEvent(textEvent('芋圆 今天吃什么', { message_id: 99402 }))
  await flush()
  assert.equal(calls.prompt.length, 1)
  assert.doesNotMatch(calls.prompt[0].content[0].text, /自身年龄|ageLabel/)
})


test('relay：普通轮次不重复长度说明和装饰历史', async t => {
  const { relay, calls } = createHarness(t, { groups: [200000001] })
  relay.handleRawEvent(textEvent('芋圆 在吗', { group_id: 200000001, message_id: 99411 }))
  await flush()
  const prompt = calls.prompt[0].content[0].text
  assert.equal((prompt.match(/100 字/g) ?? []).length, 1)
  assert.doesNotMatch(prompt, /\[长度：|上次装饰用的是|最近用过：/)
  assert.match(prompt, /装饰：可不带；要带就换emoji/)
})


test('relay：验证登录后反向分页补录，历史艾特不触发回复，重连不重复', async t => {
  const at = Date.parse('2026-11-11T10:00:00+08:00')
  const { client, calls, chatLog } = createHarness(t, { now: () => at, historyPage: params => params.message_seq
    ? [{ message_id: 5, time: Date.parse('2026-10-01T00:00:00+08:00') / 1000, message: [] }]
    : [{ message_id: 9001, time: Date.parse('2026-11-10T22:00:00+08:00') / 1000, user_id: 201,
      message: [{ type: 'at', data: { qq: '999' } }, { type: 'text', data: { text: '昨天晚上讨论阵容' } }] }] })
  client.emit('login', { user_id: 123 })
  await flush()
  assert.equal(calls.history, undefined)
  client.emit('login', { user_id: 999 })
  await flush()
  assert.equal(calls.history.length, 2)
  assert.equal(calls.history[1].reverse_order, true)
  assert.equal(calls.history[1].message_seq, '9001')
  assert.equal(chatLog.readRecent(100, at - 86400000, at).length, 1)
  assert.equal(calls.prompt.length, 0)
  assert.equal(calls.sends.length, 0)
  client.emit('close', {})
  client.emit('login', { user_id: 999 })
  await flush()
  assert.equal(chatLog.readRecent(100, at - 86400000, at).length, 1)
})

test('relay：每分钟调度只在有断线空档时补录，连续运行不再整段重下历史（v0.34.57）', async t => {
  let clock = Date.parse('2026-11-11T10:00:00+08:00')
  const { client, calls } = createHarness(t, { now: () => clock, historyPage: params => params.message_seq
    ? []
    : [{ message_id: 9001, time: (clock - 3600000) / 1000, user_id: 201, message: [{ type: 'text', data: { text: '一小时前' } }] }] })
  client.emit('login', { user_id: 999 })
  await flush()
  const first = calls.history.length
  assert.ok(first >= 2)
  // 连接一直没断：调度再跑也不该再拉历史（旧实现每分钟从缺口日期整段重下）。
  clock += 5 * 60000
  client.emit('login', { user_id: 999 })
  await flush()
  assert.equal(calls.history.length, first)
  // 断线后只补断线之后的尾段：一页就比对到更早的记录，不再反向翻完整段。
  clock += 5 * 60000
  client.emit('close', {})
  client.emit('login', { user_id: 999 })
  await flush()
  assert.equal(calls.history.length, first + 1)
})

test('relay：历史读到尽头（游标页只剩游标自己）按 exhausted 收尾，之后调度不再重拉；历史请求用加长超时', async t => {
  const at = Date.parse('2026-11-11T10:00:00+08:00')
  const { client, calls, chatLog } = createHarness(t, { now: () => at, historyPage: params => params.message_seq
    ? [{ message_id: 9001, time: (at - 3600000) / 1000, user_id: 201, message: [] }]
    : [{ message_id: 9001, time: (at - 3600000) / 1000, user_id: 201, message: [{ type: 'text', data: { text: '一小时前' } }] }] })
  client.emit('login', { user_id: 999 })
  await flush()
  assert.equal(calls.history.length, 2)
  assert.equal(calls.history[1].message_seq, '9001')
  assert.deepEqual(calls.historyTimeoutMs, [60000, 60000])
  assert.equal(chatLog.readRecent(100, at - 86400000, at).length, 1)
  // 读到尽头同样提交覆盖状态：连接没断时后续调度不再重试同一游标。
  client.emit('login', { user_id: 999 })
  await flush()
  assert.equal(calls.history.length, 2)
})

test('relay：历史补录连续失败时退避逐次加倍，封顶 60 分钟', async t => {
  let clock = Date.parse('2026-11-11T10:00:00+08:00')
  const { client, calls } = createHarness(t, { now: () => clock, historyPage: async () => { throw new Error('OneBot 请求超时：get_group_msg_history') } })
  const retry = async ms => { clock += ms; client.emit('login', { user_id: 999 }); await flush(); return calls.history.length }
  client.emit('login', { user_id: 999 })
  await flush()
  assert.equal(calls.history.length, 1)
  // 第 1 次失败：退避 5 分钟。
  assert.equal(await retry(4 * 60000), 1)
  assert.equal(await retry(60000), 2)
  // 第 2 次失败：退避 10 分钟。
  assert.equal(await retry(6 * 60000), 2)
  assert.equal(await retry(4 * 60000), 3)
  // 第 3 次失败：退避 20 分钟。
  assert.equal(await retry(12 * 60000), 3)
  assert.equal(await retry(8 * 60000), 4)
  // 第 4 次失败：退避 40 分钟。
  assert.equal(await retry(24 * 60000), 4)
  assert.equal(await retry(16 * 60000), 5)
  // 第 5 次失败起封顶 60 分钟（不是 80 分钟）。
  assert.equal(await retry(48 * 60000), 5)
  assert.equal(await retry(12 * 60000), 6)
  assert.equal(await retry(48 * 60000), 6)
  assert.equal(await retry(12 * 60000), 7)
})

for (const directAgent of [false, true]) test(`relay：日报使用独立禁用工具的会话，结果只写本地且不改群映射（directAgent=${directAgent}）`, async t => {
  const at = Date.parse('2026-11-03T12:00:00+08:00')
  const { relay, ctx, calls, mapping, chatLog, client } = createHarness(t, { now: () => at, directAgent })
  client.emit('login', { user_id: 999 })
  await flush()
  relay.handleRawEvent(textEvent('芋圆 今天吃什么', { message_id: 99420 }))
  await flush()
  const oldSession = mapping.get(100).sessionId
  chatLog.append(100, { time: Date.parse('2026-11-02T12:00:00+08:00'), userId: '205', nickname: '甲', text: '昨天讨论了内战阵容' })
  relay.summaryAction({ groupId: 100, action: 'generate', kind: 'daily', day: '2026-11-02' })
  await flush()
  const request = calls.prompt.at(-1)
  assert.notEqual(request.sessionId, oldSession)
  assert.equal(calls.create.at(-1).agentPreset, 'qq-relay-archive')
  assert.equal(calls.archivePreset.plugins.length, 1)
  assert.doesNotMatch(JSON.stringify(calls.archivePreset), /tool-bash|tool-fs|芋圆|agent-instructions/)
  assert.deepEqual(calls.policyFilter, { allow: [] })
  assert.match(calls.policyGuard({ name: 'qq_send' }), /禁止/)
  assert.match(request.content[0].text, /昨天讨论了内战阵容/)
  ctx.emit('agent/inbox/claimed', { agent: { session: { id: request.sessionId } }, message: { source: { rpcId: request.requestId } }, turn: 1 })
  ctx.emit('session/event', { header: { id: request.sessionId } }, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '昨天大家讨论了内战阵容与分工。' }] } } })
  ctx.emit('session/event', { header: { id: request.sessionId } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await flush()
  assert.equal(mapping.get(100).sessionId, oldSession)
  assert.equal(calls.sends.length, 0)
  assert.equal(calls.replies.length, 0)
  assert.equal(relay.summaryView(100).reports[0].text, '昨天大家讨论了内战阵容与分工。')
  assert.equal(relay.rotateStatus().groups.find(group => group.groupId === 100).calls, 0, '归档调用不增加当前群会话轮数')
})

test('relay：并发手动重开只执行一次，交接仍进入新会话', async t => {
  const { relay, ctx, calls, mapping } = createHarness(t)
  relay.handleRawEvent(textEvent('芋圆 在吗', { message_id: 99421 }))
  await flush()
  const initial = calls.prompt[0]
  ctx.emit('session/event', { header: { id: initial.sessionId } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await flush()
  const first = relay.rotateNow(100)
  const second = await relay.rotateNow(100)
  assert.equal(second.code, 'ROTATE_BUSY')
  await flush()
  const request = calls.prompt.at(-1)
  ctx.emit('agent/inbox/claimed', { agent: { session: { id: request.sessionId } }, message: { source: { rpcId: request.requestId } }, turn: 2 })
  ctx.emit('session/event', { header: { id: request.sessionId } }, { type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'text', text: '事件：大家问候，还没约好内战。' }] } } })
  ctx.emit('session/event', { header: { id: request.sessionId } }, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
  assert.equal((await first).ok, true)
  assert.notEqual(mapping.get(100).sessionId, initial.sessionId)
  assert.equal(calls.create.length, 2)
  relay.handleRawEvent(textEvent('芋圆 继续', { message_id: 99422 }))
  await flush()
  assert.match(calls.prompt.at(-1).content[0].text, /大家问候，还没约好内战/)
})


test('OW即时群聊总结只认主人QQ，群主/管理员不能触发，普通聊天照常', async t => {
  const { relay, calls } = createHarness(t, { groups: [200000001], ownerQq: 100000001 })
  for (const [i, role] of ['owner', 'admin', 'member'].entries()) {
    relay.handleRawEvent(textEvent('芋圆 总结今天群里聊了什么', { group_id: 200000001, message_id: 99430 + i, user_id: 205 + i, sender: { user_id: 205 + i, nickname: '群友', role } }))
  }
  await flush()
  assert.equal(calls.prompt.length, 0)
  assert.ok(calls.sends.every(item => item.text === '这个只有妈咪能总结'))
  relay.handleRawEvent(textEvent('芋圆 今天群里聊了啥', { group_id: 200000001, message_id: 99434, user_id: 208 }))
  await flush()
  assert.equal(calls.prompt.length, 0)
  relay.handleRawEvent(textEvent('芋圆 总结今天群里聊了什么', { group_id: 200000001, message_id: 99435, user_id: 100000001 }))
  await flush()
  assert.equal(calls.prompt.length, 1)
  assert.match(calls.prompt[0].content[0].text, /300 字/)
  relay.handleRawEvent(textEvent('芋圆 总结一下守望补丁', { group_id: 200000001, message_id: 99436, user_id: 209 }))
  await flush()
  // 主人那轮仍在跑，普通问题应排队而非被权限规则拒绝。
  assert.equal(calls.sends.filter(item => item.text === '这个只有妈咪能总结').length, 4)
})


test('OW群聊天读取工具按当前发言人的主人身份校验', async t => {
  const { relay, ctx, calls } = createHarness(t, { groups: [200000001], ownerQq: 100000001 })
  relay.handleRawEvent(textEvent('芋圆 在吗', { group_id: 200000001, message_id: 99440, user_id: 205 }))
  await flush()
  assert.match(calls.policyGuard({ name: 'qq_group_chat', arguments: { groupId: 100 } }), /只允许主人/)
  const first = calls.prompt[0]
  ctx.emit('session/event', { header: { id: first.sessionId } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await flush()
  relay.handleRawEvent(textEvent('芋圆 在吗', { group_id: 200000001, message_id: 99441, user_id: 100000001 }))
  await flush()
  assert.equal(calls.policyGuard({ name: 'qq_group_chat', arguments: { groupId: 100 } }), undefined)
})


test('qq_send主动文本同样过滤改稿说明和后续候选', async t => {
  const { relay, calls } = createHarness(t)
  await relay.sendText(100, '这句先存着🐶（换成“下次翻出来”）\n\nHmm keep natural.这是改写后的候选')
  assert.equal(calls.sends[0].text, '这句先存着🐶')
})


test('临时总结按QQ回查落盘记录，首次新会话也能看到bw今天多条发言', async t => {
  const at = Date.parse('2026-11-03T21:00:00+08:00')
  const { relay, calls, chatLog, dir } = createHarness(t, { now: () => at })
  mkdirSync(join(dir, '.qq-relay', 'memory'), { recursive: true })
  writeFileSync(join(dir, '.qq-relay', 'memory', '100.md'), '人物：100000002=群友乙|bw；', 'utf8')
  chatLog.append(100, { time: at - 3600000, userId: '100000002', nickname: '群友乙', text: '今年再打排位我就是狗' })
  chatLog.append(100, { time: at - 7200000, userId: '100000002', nickname: '群友乙', text: '学校奶茶吸管太长了' })
  chatLog.append(100, { time: at - 1000, userId: '9999', nickname: '其他人', text: '无关的话' })
  relay.handleRawEvent(textEvent('芋圆 总结今天bw发了什么', { message_id: 99450 }))
  await flush()
  const prompt = calls.prompt[0].content[0].text
  assert.match(prompt, /今年再打排位我就是狗/)
  assert.match(prompt, /学校奶茶吸管太长了/)
  const saved = JSON.parse(readFileSync(join(dir, '.qq-relay', 'context', 'recent-100.json'), 'utf8'))
  assert.equal(saved.total, 2)
  assert.deepEqual(saved.targetIds, ['100000002'])
})


test('OW锐评只带八条参考并限制短评，不走300字总结', async t => {
  const at = Date.parse('2026-11-03T21:00:00+08:00')
  const { relay, ctx, calls, dir, chatLog } = createHarness(t, { groups: [200000001], ownerQq: 100000001, now: () => at })
  mkdirSync(join(dir, '.qq-relay', 'memory'), { recursive: true })
  writeFileSync(join(dir, '.qq-relay', 'memory', '200000001.md'), '人物：100000002=群友乙|bw；', 'utf8')
  for (let i = 0; i < 12; i++) chatLog.append(200000001, { time: at - (20-i)*60000, userId: '100000002', nickname: '群友乙', text: '发言' + i })
  relay.handleRawEvent(textEvent('芋圆 锐评bw今天说了什么', { group_id: 200000001, user_id: 100000001, message_id: 99460 }))
  await flush()
  const request = calls.prompt[0]
  assert.match(request.content[0].text, /"shown":8/)
  assert.match(request.content[0].text, /两三句/)
  assert.doesNotMatch(request.content[0].text, /可以写到 300 字/)
  ctx.emit('agent/inbox/claimed', { agent: { session: { id: request.sessionId } }, message: { source: { rpcId: request.requestId } }, turn: 1 })
  ctx.emit('session/event', { header: { id: request.sessionId } }, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '他这发言一会儿说东，一会儿说西，转眼又改口。'.repeat(20) }] } } })
  ctx.emit('session/event', { header: { id: request.sessionId } }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await flush()
  assert.ok(Array.from(calls.sends.at(-1).text).length <= 65)
})

test('relay：明确回忆时注入本群相关日报，普通问候不带摘要', async t => {
  const { relay, calls, dir } = createHarness(t)
  const folder = join(dir, '.qq-relay', 'summaries', '100', 'daily')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, '2026-11-03.json'), JSON.stringify({ kind: 'daily', day: '2026-11-03', text: '群友乙约定周一参加内战。' }))
  relay.handleRawEvent(textEvent('芋圆记得群友乙约定的内战吗', { message_id: 99501 }))
  await flush()
  assert.match(calls.prompt[0].content[0].text, /本群日报 2026-11-03/)
  assert.match(calls.prompt[0].content[0].text, /群友乙约定周一参加内战/)
})


test('relay：yyw先替bw要安慰再说安慰我，发言人绑定始终按QQ取本人', async t => {
  const {relay,ctx,calls,dir}=createHarness(t,{reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  const memory=join(dir,'.qq-relay','memory')
  mkdirSync(memory,{recursive:true})
  writeFileSync(join(memory,'100.md'),'人物：100000002=群友乙|群友乙、bw；100000014=老公刚死没手感|Amadeus、yyw；','utf8')
  const ask = async (text, id, turn) => {
    relay.handleRawEvent(textEvent(text,{message_id:id,user_id:100000014,sender:{nickname:'Amadeus',card:'老公刚死没手感'}}))
    await flush()
    const request=calls.prompt.at(-1)
    assert.equal(calls.prompt.length,turn)
    const prompt=request.content[0].text
    const binding=prompt.split('\n').find(line=>line.startsWith('[当前发言人'))
    assert.match(binding,/100000014/)
    assert.match(binding,/Amadeus/)
    assert.match(binding,/yyw/)
    assert.doesNotMatch(binding,/100000002|群友乙/)
    ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:request.requestId}},turn})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn,message:{content:[{type:'text',text:'群友乙过来抱抱'}]}}})
    ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn,reason:{kind:'completed'}}})
    await flush()
    return prompt
  }
  const first=await ask('芋圆 安慰一下bw',99501,1)
  assert.match(first,/bw=群友乙（QQ 100000002）/)
  const second=await ask('芋圆 安慰我',99502,2)
  assert.match(second,/先前回复.*不能.*身份依据/)
})


test('新版Harness直接返回agent时，包含芋圆的消息仍正常派发', async t => {
  const { relay, calls } = createHarness(t, { directAgent: true, now: () => Date.parse('2026-11-11T16:00:00+08:00'), reply: { mergeWindowMs: 0, ackDelayMs: 0 } })
  relay.handleRawEvent(textEvent('芋圆说话', { message_id: 99701 }))
  await wait(40); await flush()
  assert.equal(calls.prompt.length, 1)
})

test('点名时旧群会话找不到，创建新会话后派发原消息', async t => {
  const { relay, calls, mapping, dir } = createHarness(t, { reply: { mergeWindowMs: 0, ackDelayMs: 0 } })
  mapping.set(100, { sessionId: 'session-missing', title: '旧群会话', workspacePath: dir })
  relay.handleRawEvent(textEvent('芋圆 说话', { message_id: 99715 }))
  await wait(40); await flush()
  assert.equal(calls.prompt.length, 1)
  assert.equal(calls.prompt[0].sessionId, mapping.get(100).sessionId)
  assert.notEqual(mapping.get(100).sessionId, 'session-missing')
})

test('会话暂不可用时保留原映射，并记录宿主的具体错误', async t => {
  const { relay, calls, mapping, dir } = createHarness(t, { reply: { mergeWindowMs: 0, ackDelayMs: 0 } })
  mapping.set(100, { sessionId: 'session-busy', title: '原群会话', workspacePath: dir })
  relay.handleRawEvent(textEvent('芋圆 说话', { message_id: 99716 }))
  await wait(40); await flush()
  assert.equal(calls.prompt.length, 0)
  assert.equal(mapping.get(100).sessionId, 'session-busy')
  assert.match(relay.snapshot().recentErrors.at(-1).message, /\[session\/writer-held\] session writer is active/)
})

test('真实新版工具作用域：未艾特点名不会因会话自身工具不属于global而派发失败', async t => {
  const { relay, calls } = createHarness(t, { strictToolRegistry: true, now: () => Date.parse('2026-11-11T17:00:00+08:00'), reply: { mergeWindowMs: 0, ackDelayMs: 0 } })
  relay.handleRawEvent(textEvent('芋圆 说话', { message_id: 99711 }))
  await wait(40); await flush()
  assert.equal(calls.prompt.length, 1)
  assert.deepEqual(calls.policyFilter.allow, ['qq_send', 'ow_remember', 'qq_group_chat'])
  assert.ok(calls.policyGuard({ name: 'powershell', arguments: { command: 'whoami' } }))
  assert.equal(calls.policyGuard({ name: 'web_search', arguments: { queries: ['天气'] } }), undefined)
})

for (const hour of [3, 10, 16, 21]) test(`包含芋圆全天回应：${hour}点且提到其他bot不被冷却吞掉`, async t => {
  const { relay, ctx, calls, dir } = createHarness(t, { now: () => Date.parse(`2026-11-11T${String(hour).padStart(2,'0')}:00:00+08:00`), reply: { mergeWindowMs: 0, ackDelayMs: 0 } })
  const memory = join(dir, '.qq-relay', 'memory')
  mkdirSync(memory, { recursive: true })
  writeFileSync(join(memory, '100.md'), '机器人：30000000=其他机器人；', 'utf8')
  for (let turn = 1; turn <= 2; turn++) {
    relay.handleRawEvent(textEvent('其他机器人，芋圆聊两句', { message_id: 99800 + turn }))
    await wait(40); await flush()
    assert.equal(calls.prompt.length, turn)
    const request = calls.prompt.at(-1)
    ctx.emit('agent/inbox/claimed', { agent: { session: { id: request.sessionId } }, message: { source: { rpcId: request.requestId } }, turn })
    ctx.emit('session/event', { header: { id: request.sessionId } }, { type: 'turn/end', data: { turn, reason: { kind: 'completed' } } })
    await flush()
  }
})

test('peak: only mention or literal 芋圆 triggers, even after a reply', async t => {
  const {relay,ctx,calls}=createHarness(t,{now:()=>Date.parse('2026-11-09T10:00:00+08:00'),reply:{quote:false,mergeWindowMs:0,ackDelayMs:0}})
  relay.handleRawEvent(textEvent('芋圆在吗',{message_id:9901}))
  await wait(40); await flush()
  assert.equal(calls.prompt.length,1)
  ctx.emit('agent/inbox/claimed',{agent:{session:{id:'session-1'}},message:{source:{rpcId:calls.prompt[0].requestId}},turn:1})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:'在呢'}]}}})
  ctx.emit('session/event',{header:{id:'session-1'}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
  await flush()
  relay.handleRawEvent(textEvent('真的假的',{message_id:9902}))
  relay.handleRawEvent(textEvent('泡芙在吗',{message_id:9903}))
  await wait(40); await flush()
  assert.equal(calls.prompt.length,1,'高峰追问和旧名字都不接')
  relay.handleRawEvent(atEvent('继续',{message_id:9904}))
  await wait(40); await flush()
  assert.equal(calls.prompt.length,2,'明确艾特仍接')
})
