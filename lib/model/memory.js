import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { RELAY_DIR_NAME } from './project.js'
import { stripBotAddress } from './lottery.js'
import { findMemberMentions } from './member-directory.js'
export const GROUP_MEMORY_DIR = 'memory'
export const GROUP_MEMORY_MAX_CHARS = 2600
export const OBSERVATION_FRESH_DAYS = 14
export const OBSERVATION_COOLDOWN_MS = 2 * 60 * 60 * 1000
const OBSERVATION_BOILERPLATE_RE = /历史群聊观察（用于理解语境）[：:]?|历史群聊观察[：:]?|用于理解语境|QQ\s*\d+|性别[：:]\s*(?:男|女|未知)/giu
function isObservationEntry(entry) {
  const id = String(entry?.id ?? '')
  const text = String(entry?.text ?? '')
  return id.startsWith('observation-') || text.startsWith('历史群聊观察')
}
function observationSubstantiveText(entry) {
  let body = String(entry?.text ?? '').replace(OBSERVATION_BOILERPLATE_RE, ' ')
  for (const alias of entry?.aliases ?? []) {
    const needle = String(alias ?? '').trim()
    if (needle.length >= 2) body = body.split(needle).join(' ')
  }
  return body.normalize('NFKC').toLowerCase()
}
function isObservationStale(entry, nowMs) {
  const raw = typeof entry?.checkedAt === 'string' && /^\d{4}-\d{2}-\d{2}/u.test(entry.checkedAt)
    ? entry.checkedAt.slice(0, 10)
    : ''
  if (raw === '') return false
  const checkedMs = Date.parse(raw + 'T00:00:00+08:00')
  if (!Number.isFinite(checkedMs)) return false
  return (nowMs - checkedMs) > OBSERVATION_FRESH_DAYS * 24 * 60 * 60 * 1000
}
export function groupMemoryPath(projectDir, groupId) { return join(projectDir, RELAY_DIR_NAME, GROUP_MEMORY_DIR, String(groupId) + '.md') }
export function normalizeGroupMemory(text, maxChars = GROUP_MEMORY_MAX_CHARS) {
  if (typeof text !== 'string') return ''
  const lines = []
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    lines.push(line)
  }
  let out = lines.join(' ').replace(/\s+/gu, ' ').trim()
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : GROUP_MEMORY_MAX_CHARS
  if (Array.from(out).length > limit) out = Array.from(out).slice(0, limit).join('').trimEnd() + '…'
  return out
}
export function memberFactText(mention) {
  const card = String(mention?.card || mention?.name || '')
  const nickname = String(mention?.nickname ?? '')
  const gameId = String(mention?.gameId ?? '')
  const parts = ['群成员「' + card + '」']
  if (nickname !== '' && nickname !== card) parts.push('QQ 名「' + nickname + '」')
  if (gameId !== '' && gameId !== card && gameId !== nickname) parts.push('游戏ID「' + gameId + '」')
  return parts.join('；')
}
export function createGroupMemoryReader({ projectDirFor, maxChars = GROUP_MEMORY_MAX_CHARS, membersFor = null, logger = null } = {}) {
  const cache = new Map()
  function noteFor(groupId) {
    const key = String(groupId)
    try {
      const projectDir = typeof projectDirFor === 'function' ? projectDirFor(key) : ''
      if (typeof projectDir !== 'string' || projectDir === '') return ''
      const file = groupMemoryPath(projectDir, key)
      let stat
      try {
        stat = statSync(file)
      } catch {
        cache.delete(key)
        return ''
      }
      const stamp = String(stat.mtimeMs) + ':' + String(stat.size)
      const hit = cache.get(key)
      if (hit !== undefined && hit.stamp === stamp) return hit.text
      const text = normalizeGroupMemory(readFileSync(file, 'utf8'), maxChars)
      cache.set(key, { stamp, text })
      return text
    } catch (error) {
      try {
        logger?.warn?.('[relay] 读取群记忆失败（按无记忆处理）：' + String(error?.message ?? error))
      } catch {}
      return ''
    }
  }
  const files = new Map()
  function read(groupId, suffix) {
    try {
      const root = projectDirFor?.(String(groupId))
      if (!root) return ''
      const file = join(root, RELAY_DIR_NAME, GROUP_MEMORY_DIR, String(groupId) + suffix)
      const stat = statSync(file)
      if (stat.size > 2 * 1024 * 1024) return ''
      const stamp = `${stat.mtimeMs}:${stat.size}`
      if (files.get(file)?.stamp === stamp) return files.get(file).text
      const text = readFileSync(file, 'utf8')
      files.set(file, { stamp, text })
      return text
    } catch { return '' }
  }
  const rawFor = groupId => read(groupId, '.md')
  const recentObservations = new Map()
  function retrieveFor(groupId, messages = [], { maxChars: budget = 1200, now = Date.now() } = {}) {
    const currentNow = Number.isFinite(now) && now > 0 ? now : Date.now()
    let entries
    let bookMembers = []
    try {
      const data = JSON.parse(read(groupId, '.json') || read(groupId, '.entries.json'))
      if (data.version !== 1 || !Array.isArray(data.entries)) throw new Error('invalid memory')
      bookMembers = Array.isArray(data.members) ? data.members : []
      entries = data.entries.filter(e => e && typeof e.id === 'string' && ['core', 'person', 'event', 'fact'].includes(e.kind)
        && typeof e.text === 'string' && e.text.length <= 800
        && ['aliases', 'subjects', 'keywords'].every(k => e[k] === undefined || (Array.isArray(e[k]) && e[k].length <= 50 && e[k].every(v => typeof v === 'string' && v.length <= 100))))
        .slice(0, 2000)
    } catch {
      entries = rawFor(groupId).split(/\r?\n/u).filter(line => line.trim() && !line.startsWith('#'))
        .flatMap(line => line.split(/[；;]/u)).map((text, i) => ({ id: String(i), kind: 'fact', text }))
    }
    const text = messages.map(m => stripBotAddress(String(m?.text ?? ''))).join('\n').normalize('NFKC').toLowerCase()
    const roster = typeof membersFor === 'function' ? membersFor(String(groupId)) : bookMembers
    if (Array.isArray(roster) && roster.length > 0 && text !== '') {
      const covered = new Set(entries.filter(entry => entry.kind === 'person').flatMap(entry => entry.subjects ?? []).map(String))
      for (const mention of findMemberMentions(roster, text)) {
        const qq = String(mention.qq)
        if (covered.has(qq)) continue
        covered.add(qq)
        entries.push({ id: 'member-' + qq, kind: 'person', subjects: [qq], aliases: [mention.name], text: memberFactText(mention) })
      }
    }
    const focus = String(messages.at(-1)?.userId ?? '')
    const tokens = [...new Set(text.match(/[a-z0-9_]{2,}|[\p{Script=Han}]{2,}/gu) ?? [])]
    const terms = tokens.flatMap(token => /^[\p{Script=Han}]+$/u.test(token) ? Array.from({length: token.length - 1}, (_, i) => token.slice(i, i + 2)) : [token])
    const contains = alias => {
      const needle = alias.normalize('NFKC').toLowerCase()
      if (!needle) return false
      let pos = text.indexOf(needle)
      while (pos >= 0) {
        if ((!/^[a-z0-9]/u.test(needle) || !/[a-z0-9]/u.test(text[pos - 1] ?? ''))
          && (!/[a-z0-9]$/u.test(needle) || !/[a-z0-9]/u.test(text[pos + needle.length] ?? ''))) return true
        pos = text.indexOf(needle, pos + 1)
      }
      return false
    }
    const targets = new Set(messages.flatMap(m => m.atTargets ?? []).map(String))
    for (const entry of entries) { if ((entry.aliases ?? []).some(contains)) for (const id of entry.subjects ?? []) targets.add(id) }
    const subjects = targets.size ? targets : new Set(focus ? [focus] : [])
    const ranked = entries.map((entry, index) => {
      const exact = (entry.aliases ?? []).some(contains)
      const speaker = (entry.subjects ?? []).some(id => subjects.has(id))
      const keyword = (entry.keywords ?? []).filter(contains).length
      const overlap = entry.kind === 'person' ? 0 : terms.filter(t => contains(t) && entry.text.toLowerCase().includes(t)).length
      if (!exact && entry.subjects?.length && !speaker) return { entry, index, score: 0 }
      if (isObservationEntry(entry)) {
        const body = observationSubstantiveText(entry)
        const topicHit = keyword > 0 || terms.some(t => body.includes(t))
        const stale = isObservationStale(entry, currentNow)
        const recentAt = recentObservations.get(String(groupId) + ':' + entry.id) ?? 0
        const cooling = recentAt > 0 && currentNow >= recentAt && (currentNow - recentAt) < OBSERVATION_COOLDOWN_MS
        if ((stale || cooling) && !topicHit) return { entry, index, score: 0 }
      }
      return { entry, index, score: (exact ? 100 : 0) + (speaker ? 50 : 0) + keyword * 10 + overlap }
    }).filter(item => item.entry.kind === 'core' || item.score > 0)
    const candidates = [...ranked.filter(x => x.entry.kind === 'core').slice(0, 2),
      ...ranked.filter(x => x.entry.kind !== 'core').sort((a,b) => b.score - a.score || a.index - b.index).slice(0, 6)]
    const selected = []
    const seen = new Set()
    const limit = Number.isFinite(budget) && budget > 0 ? Math.floor(budget) : 1200
    for (const { entry } of candidates) {
      if (seen.has(entry.id)) continue
      const date = typeof entry.checkedAt === 'string' && /^\d{4}-\d{2}-\d{2}/u.test(entry.checkedAt) ? entry.checkedAt.slice(0, 10) : ''
      const line = JSON.stringify({ type: entry.kind, text: entry.text, ...(entry.subjects?.length ? { subjects: entry.subjects } : {}), ...(date ? { checkedAt: date } : {}) })
      if (Array.from([...selected, line].join('\n')).length > limit) continue
      selected.push(line)
      seen.add(entry.id)
      if (isObservationEntry(entry)) recentObservations.set(String(groupId) + ':' + entry.id, currentNow)
    }
    return selected.join('\n')
  }
  return { noteFor, rawFor, retrieveFor }
}
