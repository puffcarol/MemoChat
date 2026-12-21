/** 群记忆：完整原文供宿主查询，结构化条目按本轮问题检索注入。 */

import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { RELAY_DIR_NAME } from './project.js'
import { stripBotAddress } from './lottery.js'
import { findMemberMentions } from './member-directory.js'

/** 记忆目录名（在 `.qq-relay/` 下）。 */
export const GROUP_MEMORY_DIR = 'memory'

/** 注入文本上限（字符数）；超出截断并补省略号。v0.32.2：800 → 2000；v0.32.6：2000 → 2600。 */
export const GROUP_MEMORY_MAX_CHARS = 2600

/** 历史群聊观察（`observation-*`）的自动注入保鲜期（天）：超期后仅在当前话题明确命中时按需召回。 */
export const OBSERVATION_FRESH_DAYS = 14
/** 同一条历史观察在同一群内的自动重复注入冷却（毫秒）：避免连续多轮围绕同一旧事反复提。 */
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

/**
 * 某个群的记忆文件路径。
 *
 * @param projectDir - 群项目目录
 * @param groupId - 群号
 */
export function groupMemoryPath(projectDir, groupId) {
  return join(projectDir, RELAY_DIR_NAME, GROUP_MEMORY_DIR, String(groupId) + '.md')
}

/**
 * 归一化记忆文本：去 Markdown 标题行 / 空行，折成一段，超长截断。
 *
 * @param text - 文件原文
 * @param maxChars - 上限（默认 {@link GROUP_MEMORY_MAX_CHARS}）
 */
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

/**
 * 名册里的人被点到时现生成的一条资料（名片 / QQ 名 / 游戏ID，重复的不写两遍）。
 *
 * @param mention - {@link findMemberMentions} 的命中项
 */
export function memberFactText(mention) {
  const card = String(mention?.card || mention?.name || '')
  const nickname = String(mention?.nickname ?? '')
  const gameId = String(mention?.gameId ?? '')
  const parts = ['群成员「' + card + '」']
  if (nickname !== '' && nickname !== card) parts.push('QQ 名「' + nickname + '」')
  if (gameId !== '' && gameId !== card && gameId !== nickname) parts.push('游戏ID「' + gameId + '」')
  return parts.join('；')
}

/**
 * 记忆读取器（带 mtime/size 缓存）。
 *
 * @param options.projectDirFor - `(groupId) => 项目目录`（空串表示无法解析）
 * @param options.maxChars - 注入上限
 * @param options.membersFor - 可选 `(groupId) => 成员表数组`：名册里被点到的人按名册现生成资料，
 *   不再往 `.entries.json` 批量复制（v0.34.32）
 * @param options.logger - 可选 `{ warn }`
 * @returns `{ noteFor(groupId) }`：返回可直接放进 prompt notes 的文本，无记忆时返回空串
 */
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

  // 原文与结构化条目单独缓存，检索结果随每次问题计算。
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
  /** 同群历史观察的近期注入时间：避免连续多轮对同一个人反复翻同一件旧事。 */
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
    // v0.34.32：名册是唯一数据源。被点到的人现生成一条人物资料，已有人物条目的 QQ 以条目为准，
    // 这样 `.entries.json` 不用抄一份名册，名片 / QQ 名改了也不会留下旧副本。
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
    for (const entry of entries) {
      if ((entry.aliases ?? []).some(contains)) for (const id of entry.subjects ?? []) targets.add(id)
    }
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
