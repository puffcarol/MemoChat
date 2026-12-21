import { pruneMedia } from './media.js'
export const CLEANUP_MIN_DAYS = 1
export const CLEANUP_MAX_DAYS = 3650
export function normalizeCleanupDays(raw) {
  const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
  if (typeof value !== 'number' || !Number.isInteger(value) || value < CLEANUP_MIN_DAYS || value > CLEANUP_MAX_DAYS) {
    return {
      ok: false,
      message: '清理保留天数必须是 ' + String(CLEANUP_MIN_DAYS) + '..' + String(CLEANUP_MAX_DAYS)
        + ' 的整数（0 表示永不自动删除，不能用于立即清理）。',
    }
  }
  return { ok: true, days: value }
}
export function pruneChatAndMedia({ chatLog, groupIds = [], projectDirFor, days, nowMs = Date.now() }) {
  const removed = { chat: 0, media: 0 }
  if (!(days > 0)) return removed
  try {
    if (chatLog !== null && typeof chatLog?.prune === 'function') { removed.chat = chatLog.prune(nowMs, days, groupIds) }
  } catch {}
  try {
    removed.media = pruneMedia({ groupIds, projectDirFor, nowMs, days })
  } catch {}
  return removed
}
