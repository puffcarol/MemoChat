import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { CHAT_FILE_RE, localDateKey, readJsonlRange } from './chat-log.js'
const DAY_MS = 24 * 60 * 60 * 1000
function normalizeRecord(record) {
  if (record === null || typeof record !== 'object') return null
  return {
    time: Number.isFinite(record.time) ? record.time : Date.now(),
    groupId: Number.isInteger(record.groupId) && record.groupId > 0 ? record.groupId : 0,
    trigger: record.trigger === 'slow' ? 'slow' : 'fast',
    batch: Number.isInteger(record.batch) && record.batch >= 0 ? record.batch : 0,
    reply: record.reply === true,
    confidence: Number.isFinite(record.confidence) ? record.confidence : 0,
    reason: typeof record.reason === 'string' ? record.reason : '',
    costMs: Number.isFinite(record.costMs) ? record.costMs : 0,
    messageIds: Array.isArray(record.messageIds) ? record.messageIds.filter((id) => typeof id === 'string').slice(-20) : [],
  }
}
export function createGateLog({ dir, retentionDays = 7 } = {}) {
  if (typeof dir !== 'string' || dir === '') throw new Error('createGateLog 需要 dir')
  return {
    dir,
    retentionDays,
    fileFor(ms = Date.now()) { return join(dir, localDateKey(ms) + '.jsonl') },
    append(record) {
      const normalized = normalizeRecord(record)
      if (normalized === null) return null
      mkdirSync(dir, { recursive: true })
      appendFileSync(this.fileFor(normalized.time), JSON.stringify(normalized) + '\n', 'utf8')
      return normalized
    },
    readRecent(sinceMs = 0, nowMs = Date.now()) {
      return readJsonlRange(dir, sinceMs, nowMs, normalizeRecord)
    },
    prune(nowMs = Date.now(), days = this.retentionDays) {
      const cutoff = nowMs - days * DAY_MS
      let removed = 0
      if (!existsSync(dir)) return 0
      for (const file of readdirSync(dir)) {
        if (!CHAT_FILE_RE.test(file)) continue
        const dayMs = new Date(file.slice(0, 10) + 'T00:00:00').getTime()
        if (Number.isFinite(dayMs) && dayMs < cutoff) {
          try {
            rmSync(join(dir, file), { force: true })
            removed += 1
          } catch {}
        }
      }
      return removed
    },
  }
}
