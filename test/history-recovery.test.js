import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHistoryRecovery } from '../lib/controller/history-recovery.js'
import { createChatLog } from '../lib/model/chat-log.js'

const msg = (id, time = 200) => ({ message_id: id, time, user_id: 20, message: [{ type: 'text', data: { text: `消息${id}` } }] })
function setup(t, fetchPage) {
  const root = mkdtempSync(join(tmpdir(), 'qq-recovery-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const chatLog = createChatLog({ dir: join(root, 'chat') })
  const options = { rootFor: () => root, chatLog, fetchPage, now: () => 400000 }
  return { root, chatLog, options, recovery: createHistoryRecovery(options) }
}
test('分页边界重叠、重复重连、已有实时记录均只保存一次；水位持久化', async t => {
  const cursors = []
  const { chatLog, options, recovery } = setup(t, async (group, cursor) => {
    cursors.push(cursor)
    return cursor ? [msg(2), msg(1, 50)] : [msg(3, 300), msg(2)]
  })
  chatLog.append(100, { messageId: '3', time: 300000, text: '实时' })
  const result = await recovery.sync(100, 100000)
  assert.equal(result.inserted, 1)
  assert.deepEqual(cursors, ['', '2'])
  assert.equal(chatLog.readRecent(100, 0).length, 2)
  await createHistoryRecovery(options).sync(100, 100000)
  assert.equal(chatLog.readRecent(100, 0).length, 2)
  assert.equal(createHistoryRecovery(options).watermark(100), 400000)
  assert.equal(chatLog.append(100, { messageId: '2', time: 200000, text: '晚到实时' }), null)
  assert.equal(chatLog.append(200, { messageId: '2', time: 200000, text: '另一个群' }).messageId, '2')
})
test('分页不前进则失败，不写水位或提交半份记录', async t => {
  const { recovery, chatLog } = setup(t, async () => [msg(3), msg(2)])
  await assert.rejects(recovery.sync(100, 1000), /分页/)
  assert.equal(recovery.watermark(100), 0)
  assert.equal(chatLog.readRecent(100, 0).length, 0)
})
test('游标页只返回游标那一条时视为读完可返回的历史（exhausted）', async t => {
  const { recovery, chatLog } = setup(t, async (group, cursor) => cursor ? [msg(2, 150)] : [msg(3, 300), msg(2, 150)])
  const result = await recovery.sync(100, 100000)
  assert.equal(result.exhausted, true)
  assert.equal(result.inserted, 2)
  assert.equal(chatLog.readRecent(100, 0).length, 2)
  assert.equal(recovery.coverage(100).exhausted, true)
  assert.match(recovery.coverage(100).note, /已读完/)
})
test('并发恢复合并；停止后不落盘', async t => {
  let release
  const { recovery, chatLog } = setup(t, () => new Promise(resolve => { release = resolve }))
  const first = recovery.sync(100, 100000)
  const second = recovery.sync(100, 100000)
  recovery.stop()
  release([msg(1, 50)])
  await assert.rejects(first, /停止/)
  await assert.rejects(second, /停止/)
  assert.equal(chatLog.readRecent(100, 0).length, 0)
})

test('并发请求更早范围时等待后继续补读，不把较窄结果冒充完整', async t => {
  let release
  let calls = 0
  const { recovery, chatLog } = setup(t, () => {
    calls++
    return calls === 1 ? new Promise(resolve => { release = resolve }) : Promise.resolve([msg(1, 50), msg(2, 150)])
  })
  const narrow = recovery.sync(100, 200000)
  const wide = recovery.sync(100, 100000)
  release([msg(2, 150)])
  await narrow
  await wide
  assert.equal(chatLog.readRecent(100, 0).length, 1)
  assert.equal(calls, 2)
})

test('增量补录只往后拉，覆盖起点取历史最小值（不重下已覆盖区间）', async t => {
  const { recovery } = setup(t, async (group, cursor) => cursor ? [msg(1, 50)] : [msg(3, 350), msg(2, 150)])
  await recovery.sync(100, 100000)
  assert.deepEqual(recovery.coverage(100), { through: 400000, from: 100000, inserted: 2, exhausted: false, note: '' })
  // 第二次从水位往后拉（395000）：记录都已在库里，覆盖起点不能跟着前移。
  const second = await recovery.sync(100, 395000)
  assert.equal(second.inserted, 0)
  assert.equal(second.from, 100000)
  assert.equal(recovery.coverage(100).from, 100000)
  assert.equal(recovery.watermark(100), 400000)
})

test('清理日志后仍可在本进程重新补录相同消息', t => {
  const { chatLog } = setup(t, async () => [])
  const row = { messageId: 'old', time: Date.parse('2026-10-01T12:00:00+08:00'), text: '可恢复' }
  chatLog.append(100, row)
  chatLog.prune(Date.parse('2026-11-11T12:00:00+08:00'), [100], 1)
  assert.ok(chatLog.append(100, row))
  assert.equal(chatLog.readRecent(100, row.time).length, 1)
})
