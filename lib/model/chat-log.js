import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { RELAY_DIR_NAME, ensureRelayDir } from './project.js'
import { normalizeMediaRecords } from './media.js'
const DAY_MS = 24 * 60 * 60 * 1000
export const CHAT_FILE_RE = /^\d{4}-\d{2}-\d{2}\.jsonl$/
export const CHAT_MIGRATION_MARKER = 'chat-migration.json'
function localDateKey(ms) {
  const date = new Date(ms)
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return y + '-' + m + '-' + d
}
function normalizeRecord(record) {
  if (record === null || typeof record !== 'object') return null
  const out = {
    time: Number.isFinite(record.time) ? record.time : Date.now(),
    groupId: String(record.groupId ?? ''),
    messageId: String(record.messageId ?? ''),
    userId: String(record.userId ?? ''),
    nickname: typeof record.nickname === 'string' ? record.nickname : '',
    card: typeof record.card === 'string' ? record.card : '',
    role: typeof record.role === 'string' ? record.role : '',
    text: typeof record.text === 'string' ? record.text : '',
    mentionsSelf: record.mentionsSelf === true,
    replyToId: typeof record.replyToId === 'string' && record.replyToId !== '' ? record.replyToId : null,
    raw: typeof record.raw === 'string' ? record.raw : '',
  }
  const media = normalizeMediaRecords(record.media)
  if (media.length > 0) out.media = media
  return out
}
export function readJsonlRange(dir, sinceMs, nowMs, normalize) {
  const out = []
  const startDay = new Date(Math.min(sinceMs, nowMs))
  startDay.setHours(0, 0, 0, 0)
  const endDay = new Date(nowMs)
  endDay.setHours(0, 0, 0, 0)
  for (let cursor = startDay.getTime(); cursor <= endDay.getTime();) {
    const file = join(dir, localDateKey(cursor) + '.jsonl')
    if (existsSync(file)) {
      try {
        const text = readFileSync(file, 'utf8')
        for (const line of text.split('\n')) {
          if (line === '') continue
          try {
            const record = normalize(JSON.parse(line))
            if (record !== null && record.time >= sinceMs) out.push(record)
          } catch {}
        }
      } catch {}
    }
    const next = new Date(cursor)
    next.setDate(next.getDate() + 1)
    cursor = next.getTime()
  }
  out.sort((a, b) => a.time - b.time)
  return out
}
export function createChatLog({ dir = '', rootFor = null, retentionDays = 7 } = {}) {
  const resolveRoot = typeof rootFor === 'function' ? rootFor : () => dir
  const messageIds = new Map()
  function rootOf(groupId) {
    const root = resolveRoot(groupId)
    if (typeof root !== 'string' || root === '') throw new Error('聊天日志根目录未配置')
    return root
  }
  function groupDir(groupId) { return join(rootOf(groupId), String(groupId)) }
  function fileFor(groupId, ms = Date.now()) { return join(groupDir(groupId), localDateKey(ms) + '.jsonl') }
  function pruneDir(targetDir, cutoff) {
    let removed = 0
    if (!existsSync(targetDir)) return 0
    for (const file of readdirSync(targetDir)) {
      if (!CHAT_FILE_RE.test(file)) continue
      const dayMs = new Date(file.slice(0, 10) + 'T00:00:00').getTime()
      if (Number.isFinite(dayMs) && dayMs < cutoff) {
        try {
          const target = join(targetDir, file)
          rmSync(target, { force: true })
          messageIds.delete(target)
          removed += 1
        } catch {}
      }
    }
    return removed
  }
  return {
    dir,
    retentionDays,
    rootFor: resolveRoot,
    fileFor,
    append(groupId, record) {
      const normalized = normalizeRecord({ ...record, groupId: record?.groupId ?? String(groupId) })
      if (normalized === null) throw new Error('chat log record 非法')
      const targetDir = groupDir(groupId)
      mkdirSync(targetDir, { recursive: true })
      const file = fileFor(groupId, normalized.time)
      if (!messageIds.has(file)) {
        const ids = new Set()
        if (existsSync(file)) for (const line of readFileSync(file, 'utf8').split('\n')) {
          try { const item = JSON.parse(line); if (item.messageId) ids.add(String(item.messageId)) } catch {}
        }
        if (messageIds.size >= 64) messageIds.delete(messageIds.keys().next().value)
        messageIds.set(file, ids)
      }
      const ids = messageIds.get(file)
      if (normalized.messageId && ids.has(normalized.messageId)) return null
      appendFileSync(file, JSON.stringify(normalized) + '\n', 'utf8')
      if (normalized.messageId) ids.add(normalized.messageId)
      return normalized
    },
    readRecent(groupId, sinceMs, nowMs = Date.now()) {
      return readJsonlRange(groupDir(groupId), sinceMs, nowMs, normalizeRecord)
    },
    prune(nowMs = Date.now(), days = retentionDays, groupIds = null) {
      const keepDays = Number.isFinite(days) ? days : retentionDays
      if (!(keepDays > 0)) return 0
      const cutoff = nowMs - keepDays * DAY_MS
      let removed = 0
      if (Array.isArray(groupIds)) {
        for (const groupId of groupIds) {
          try {
            removed += pruneDir(groupDir(groupId), cutoff)
          } catch {}
        }
        return removed
      }
      if (dir === '' || !existsSync(dir)) return 0
      for (const group of readdirSync(dir, { withFileTypes: true })) {
        if (!group.isDirectory()) continue
        removed += pruneDir(join(dir, group.name), cutoff)
      }
      return removed
    },
  }
}
export function migrateLegacyChatLogs({ legacyDir, markerPath, resolveProjectDir, logger = null, now = () => Date.now() }) {
  const summary = { done: false, migrated: {}, skipped: 0, failures: [] }
  if (typeof legacyDir !== 'string' || legacyDir === '' || typeof markerPath !== 'string' || markerPath === '') { return summary }
  const log = (level, message) => { try { logger?.[level]?.(message) } catch {} }
  if (existsSync(markerPath)) {
    try {
      const marker = JSON.parse(readFileSync(markerPath, 'utf8'))
      if (marker !== null && typeof marker === 'object' && marker.done === true) {
        return { ...summary, done: true, migrated: marker.moved ?? {} }
      }
    } catch {}
  }
  if (!existsSync(legacyDir)) return { ...summary, done: true }
  for (const entry of readdirSync(legacyDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue
    const groupId = entry.name
    let projectDir
    try {
      projectDir = resolveProjectDir(groupId)
    } catch (error) {
      summary.failures.push(groupId + '：' + String(error?.message ?? error))
      continue
    }
    if (typeof projectDir !== 'string' || projectDir === '') {
      summary.failures.push(groupId + '：没有可用的项目目录')
      continue
    }
    const targetDir = join(projectDir, RELAY_DIR_NAME, 'chat', groupId)
    let moved = 0
    let files = []
    try {
      ensureRelayDir(projectDir, { logger })
      files = readdirSync(join(legacyDir, groupId))
    } catch (error) {
      summary.failures.push(groupId + '：' + String(error?.message ?? error))
      continue
    }
    for (const file of files) {
      if (!CHAT_FILE_RE.test(file)) continue
      const source = join(legacyDir, groupId, file)
      const target = join(targetDir, file)
      try {
        mkdirSync(targetDir, { recursive: true })
        if (existsSync(target)) {
          summary.skipped += 1
          continue
        }
        try {
          renameSync(source, target)
        } catch {
          copyFileSync(source, target)
          unlinkSync(source)
        }
        moved += 1
      } catch (error) { summary.failures.push(groupId + '/' + file + '：' + String(error?.message ?? error)) }
    }
    if (moved > 0) summary.migrated[groupId] = moved
    try {
      if (readdirSync(join(legacyDir, groupId)).length === 0) rmdirSync(join(legacyDir, groupId))
    } catch {}
  }
  summary.done = summary.failures.length === 0
  try {
    mkdirSync(dirname(markerPath), { recursive: true })
    writeFileSync(markerPath, JSON.stringify({
      done: summary.done,
      at: now(),
      moved: summary.migrated,
      skipped: summary.skipped,
      failures: summary.failures,
    }) + '\n', 'utf8')
  } catch (error) { log('warn', '[relay] 写入聊天日志迁移标记失败：' + String(error?.message ?? error)) }
  if (summary.failures.length > 0) {
    log('warn', '[relay] 聊天日志迁移有 ' + String(summary.failures.length) + ' 项失败（下次启动重试）：'
      + summary.failures.slice(0, 3).join('；'))
  }
  return summary
}
export { localDateKey }
