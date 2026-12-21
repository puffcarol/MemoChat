/** 只补本地日志，不经过消息闸门，也不发送消息。 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { toInternalEvent, toChatLogRecord } from './onebot/codec.js'
import { shanghaiDay } from '../model/chat-summaries.js'

export function createHistoryRecovery({ rootFor, chatLog, fetchPage, now = Date.now, onRecords = () => {} }) {
  const running = new Map()
  let stopped = false
  const file = id => join(rootFor(id), '.qq-relay', 'history', String(id) + '.json')
  /** 读取已覆盖区间 `{ from, through, inserted, exhausted }`；没有则 null。 */
  function coverage(id) {
    try {
      const state = JSON.parse(readFileSync(file(id), 'utf8'))
      return state !== null && typeof state === 'object' ? state : null
    } catch { return null }
  }
  /** 已覆盖到的时刻（毫秒）；0 表示还没补录过。 */
  function watermark(id) {
    return Number(coverage(id)?.through) || 0
  }
  async function recover(id, from) {
    const through = now()
    const collected = new Map()
    const cursors = new Set()
    let cursor = ''
    let done = false
    let exhausted = false
    for (let page = 0; page < 200; page++) {
      if (stopped) throw new Error('历史补录已停止')
      const messages = await fetchPage(id, cursor)
      if (stopped) throw new Error('历史补录已停止')
      if (!Array.isArray(messages)) throw new Error('历史消息响应格式错误')
      if (!messages.length) { done = true; exhausted = true; break }
      // QQ 没有更早消息时会原样返回游标那条：说明可返回的历史读完了，不是分页卡住。
      if (cursor !== '' && messages.every(raw => raw?.message_id != null && String(raw.message_id) === cursor)) { done = true; exhausted = true; break }
      let oldest = null
      for (const raw of messages) {
        if (!Number.isFinite(raw.time) || raw.message_id == null) throw new Error('历史消息缺少时间或消息 ID')
        const event = toInternalEvent({ ...raw, post_type: 'message', message_type: 'group', group_id: id })
        if (!oldest || event.timeMs < oldest.timeMs || (event.timeMs === oldest.timeMs && Number(raw.message_seq ?? raw.message_id) < Number(oldest.sequence))) {
          oldest = { timeMs: event.timeMs, messageId: event.messageId, sequence: raw.message_seq ?? raw.message_id }
        }
        if (event.timeMs >= from && event.timeMs <= through) collected.set(event.messageId, toChatLogRecord(event))
      }
      if (oldest.timeMs < from) { done = true; break }
      // 本机 NapCat 的 message_seq 接受短 message_id，内部会解析为 QQ msgId。
      const next = oldest.messageId
      if (!next || cursors.has(next)) throw new Error('历史分页没有前进，稍后重试')
      cursors.add(next)
      cursor = next
    }
    if (!done) throw new Error('历史分页达到上限，尚未补齐')
    const existing = new Set(chatLog.readRecent(id, from, through).map(item => item.messageId).filter(Boolean))
    const items = [...collected.values()].filter(item => !existing.has(item.messageId)).sort((a, b) => a.time - b.time)
    // 先标记报告失效，再写记录/水位；即使进程中断也不会永久复用旧报告。
    await onRecords(id, [...new Set(items.map(item => shanghaiDay(item.time)))])
    if (stopped) throw new Error('历史补录已停止')
    let inserted = 0
    for (const item of items) if (chatLog.append(id, item)) inserted++
    const target = file(id)
    mkdirSync(dirname(target), { recursive: true })
    // 覆盖起点取历史最小值：增量补录只往后拉，不会把已覆盖的旧区间丢掉。
    const coveredFrom = Math.min(Number(coverage(id)?.from) || from, from)
    writeFileSync(target + '.tmp', JSON.stringify({ through, from: coveredFrom, inserted, exhausted, note: exhausted ? '已读完 QQ 当前可返回的历史；更早消息可能不可用' : '' }) + '\n')
    renameSync(target + '.tmp', target)
    return { inserted, through, from: coveredFrom, exhausted }
  }
  return {
    watermark,
    coverage,
    sync(id, from) {
      const key = String(id)
      const active = running.get(key)
      if (active) return active.from <= from ? active.promise : active.promise.then(() => this.sync(id, from))
      const promise = recover(id, from).finally(() => running.delete(key))
      running.set(key, { from, promise })
      return promise
    },
    stop() { stopped = true },
  }
}
