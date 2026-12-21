/**
 * 跨群读聊天记录的运行时（v0.34.50）：把 `qq_group_chat` 工具的参数落到
 * `chatLog.readRecent()`，并在入口做权限校验。
 *
 * 权限链：工具来自哪个会话 → 会话绑定的群（mapping.sessionId）→
 * `config.crossGroupRead[读者群]` 是否包含目标群。任何一环缺失都拒绝，
 * 只读、不写、不投递消息。
 *
 * 认人（v0.34.50 补充）：关键词先在目标群的成员名册里解析成 QQ（`resolveMember`）：
 * - 只写人名（`群友甲`）→ 取这个人的全部发言，解决「群名片是 A、发言昵称是 B」搜不到的问题；
 * - 人名 + 主题词（`群友甲 恋爱`）→ 只按主题词搜，拿到「恋爱那几段」而不是她十小时里说的每句话。
 */

import { readableGroupIds, selectCrossGroupMessages, formatCrossGroupTranscript } from '../model/cross-group.js'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * @param options.chatLog - `createChatLog()` 的实例
 * @param options.getConfig - 返回当前规范化 config（未就绪返回 null）
 * @param options.groupForSession - `(sessionId) => 群号`（找不到返回 0）
 * @param options.readMembers - `(groupId) => 成员名册`（可选；缺省只按文本关键词匹配）
 * @param options.now - 时间源（单测可注入）
 */
export function createCrossGroupChatReader({ chatLog, getConfig, groupForSession, readMembers = null, now = () => Date.now() }) {
  function membersFor(groupId) {
    if (typeof readMembers !== 'function') return []
    try {
      const members = readMembers(groupId)
      return Array.isArray(members) ? members : []
    } catch {
      return []
    }
  }

  function read({ groupId, query, days, limit, offset = 0 }, sessionId) {
    const config = getConfig()
    if (config === null || typeof config !== 'object') throw new Error('relay 尚未启动，暂时读不了群聊天记录')
    const readerGroup = typeof groupForSession === 'function' ? Number(groupForSession(sessionId)) : 0
    if (!Number.isInteger(readerGroup) || readerGroup <= 0) {
      throw new Error('只有已绑定 QQ 群的会话才能读取群聊天记录')
    }
    const allowed = readableGroupIds(config, readerGroup)
    if (!allowed.includes(groupId)) {
      const hint = allowed.length > 0 ? '（本群可读：' + allowed.join(' / ') + '）' : '（本群没有配置可读的其他群）'
      throw new Error('本群不能读取群 ' + String(groupId) + ' 的聊天记录' + hint)
    }
    const at = now()
    let records = []
    try {
      records = chatLog.readRecent(groupId, at - days * DAY_MS, at)
    } catch (error) {
      throw new Error('读取聊天记录失败：' + String(error?.message ?? error))
    }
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
