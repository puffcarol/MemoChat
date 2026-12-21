import { readableGroupIds, selectCrossGroupMessages, formatCrossGroupTranscript } from '../model/cross-group.js'
const DAY_MS = 24 * 60 * 60 * 1000
export function createCrossGroupChatReader({ chatLog, getConfig, groupForSession, readMembers = null, now = () => Date.now() }) {
  function membersFor(groupId) {
    if (typeof readMembers !== 'function') return []
    try {
      const members = readMembers(groupId)
      return Array.isArray(members) ? members : []
    } catch { return [] }
  }
  function read({ groupId, query, days, limit, offset = 0 }, sessionId) {
    const config = getConfig()
    if (config === null || typeof config !== 'object') throw new Error('relay 尚未启动，暂时读不了群聊天记录')
    const readerGroup = typeof groupForSession === 'function' ? Number(groupForSession(sessionId)) : 0
    if (!Number.isInteger(readerGroup) || readerGroup <= 0) { throw new Error('只有已绑定 QQ 群的会话才能读取群聊天记录') }
    const allowed = readableGroupIds(config, readerGroup)
    if (!allowed.includes(groupId)) {
      const hint = allowed.length > 0 ? '（本群可读：' + allowed.join(' / ') + '）' : '（本群没有配置可读的其他群）'
      throw new Error('本群不能读取群 ' + String(groupId) + ' 的聊天记录' + hint)
    }
    const at = now()
    let records = []
    try {
      records = chatLog.readRecent(groupId, at - days * DAY_MS, at)
    } catch (error) { throw new Error('读取聊天记录失败：' + String(error?.message ?? error)) }
    const members = membersFor(groupId)
    const picked = selectCrossGroupMessages(records, { query, limit, members, offset })
    return {
      groupId,
      days,
      offset,
      matched: picked.matched,
      shown: picked.messages.length,
      truncated: picked.truncated,
      hasMore: picked.hasMore,
      nextOffset: picked.nextOffset,
      text: formatCrossGroupTranscript({
        groupId,
        days,
        query,
        matched: picked.matched,
        messages: picked.messages,
        truncated: picked.truncated,
        hasMore: picked.hasMore,
        nextOffset: picked.nextOffset,
      }),
    }
  }
  return { read }
}
