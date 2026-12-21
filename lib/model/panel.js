import { displayName } from './prompt.js'
export const PANEL_MESSAGES_DEFAULT_LIMIT = 20
export const PANEL_MESSAGES_MAX_LIMIT = 100
export const PANEL_MESSAGES_WINDOW_MS = 24 * 60 * 60 * 1000
export function normalizeMessagesQuery(query) {
  const rawGroupId = query?.groupId
  const groupId = typeof rawGroupId === 'string' && rawGroupId.trim() !== '' ? Number(rawGroupId) : rawGroupId
  if (!Number.isInteger(groupId) || groupId <= 0) {
    return { ok: false, message: 'groupId 必须是正整数。' }
  }
  const rawLimit = query?.limit === undefined || query?.limit === '' ? PANEL_MESSAGES_DEFAULT_LIMIT : Number(query.limit)
  if (!Number.isInteger(rawLimit) || rawLimit < 1) {
    return { ok: false, message: 'limit 必须是正整数。' }
  }
  return { ok: true, groupId, limit: Math.min(rawLimit, PANEL_MESSAGES_MAX_LIMIT) }
}
export function toPanelMessage(record) {
  if (record === null || typeof record !== 'object') return null
  const media = Array.isArray(record.media)
    ? record.media
      .filter((entry) => entry !== null && typeof entry === 'object')
      .map((entry) => ({
        kind: typeof entry.kind === 'string' ? entry.kind : '',
        status: typeof entry.status === 'string' ? entry.status : '',
        path: typeof entry.path === 'string' ? entry.path : '',
      }))
    : []
  return {
    messageId: typeof record.messageId === 'string' ? record.messageId : String(record.messageId ?? ''),
    time: Number.isFinite(record.time) ? record.time : 0,
    name: displayName(record),
    text: typeof record.text === 'string' ? record.text : '',
    mentionsSelf: record.mentionsSelf === true,
    replyToId: typeof record.replyToId === 'string' && record.replyToId !== '' ? record.replyToId : '',
    media,
  }
}
export function panelMessages(records, limit) {
  const list = Array.isArray(records) ? records : []
  const count = Number.isInteger(limit) && limit > 0 ? limit : PANEL_MESSAGES_DEFAULT_LIMIT
  return list.map(toPanelMessage).filter((message) => message !== null).slice(-count)
}
