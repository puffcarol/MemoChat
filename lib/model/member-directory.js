import { readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'

import { MEMORY_ALIAS_MAX_CHARS, MEMORY_GAME_ID_MAX_CHARS } from './memory-command.js'

export function gameIdentity(card) {
  const match = /([\p{L}\p{N}_·.-]+)#(\d+)(?!\d)/u.exec(String(card ?? ''))
  return match ? { gameId: match[0], shortName: match[1], inferred: true } : null
}

/** 从 `名字#数字` 里取简称；没有 `#数字` 就返回空串。 */
export function gameShortName(value) {
  const match = /([\p{L}\p{N}_·.-]+)#\d+/u.exec(String(value ?? ''))
  return match ? match[1].trim() : ''
}

/**
 * 合并 OneBot 成员快照与本地名册。
 *
 * v0.34.45：主人用「记住 … 的外号是 …」教过的叫法与游戏 ID 存在
 * `learnedAliases` / `learnedGameIds` 里，成员刷新时必须原样带过去——否则下次
 * 拉一次全群成员，刚教的东西就没了。
 */
export function mergeMembers(previous, members) {
  const result = new Map((previous ?? []).map(person => [person.qq, person]))
  for (const member of members) {
    const qq = String(member.user_id ?? member.qq ?? '')
    if (!/^\d+$/u.test(qq)) continue
    const old = result.get(qq)
    const card = String(member.card || member.nickname || old?.card || '')
    const nickname = String(member.nickname || old?.nickname || '')
    const identity = gameIdentity(card)
    // 手动登记的游戏ID（inferred: false）在名片没带 #数字 时保留，不被成员刷新抹掉；
    // 名片里出现了新的 #数字 就以名片为准。
    const manual = identity === null && old?.inferred === false && old?.gameId
      ? { gameId: old.gameId, shortName: old.shortName, inferred: false }
      : null
    const resolved = identity ?? manual
    const learnedAliases = (Array.isArray(old?.learnedAliases) ? old.learnedAliases : [])
      .filter(value => typeof value === 'string' && value !== '')
    const learnedGameIds = (Array.isArray(old?.learnedGameIds) ? old.learnedGameIds : [])
      .filter(value => typeof value === 'string' && value !== '')
    result.set(qq, {
      qq,
      card,
      nickname,
      ...(resolved ?? {}),
      ...(learnedAliases.length > 0 ? { learnedAliases } : {}),
      ...(learnedGameIds.length > 0 ? { learnedGameIds } : {}),
      aliases: [...new Set([...(old?.aliases ?? []), card, nickname, resolved?.gameId, resolved?.shortName, ...learnedAliases, ...learnedGameIds].filter(Boolean))],
    })
  }
  return [...result.values()]
}

/**
 * 「谁」的各种写法 → 依次尝试的查询串（v0.34.45）。
 *
 * 主人在群里写的称呼常常带括号注释或引号：`PlayerA#1001（亚服AltA#2002）`、
 * `「李哥」`。按「原样 → 去括号 → 去引号 → 抠 #数字 → 去尾部的的」依次查。
 *
 * @param query - 主人写的称呼
 * @returns 去重保序的候选串（第一项是原样）
 */
export function targetVariants(query) {
  const tries = []
  const push = (value) => {
    const text = String(value ?? '').trim()
    if (text !== '' && !tries.includes(text)) tries.push(text)
  }
  const raw = String(query ?? '').trim()
  push(raw)
  push(raw.replace(/[（(][^（）()]*[）)]/gu, ' ').replace(/\s+/gu, ' ').trim())
  push(raw.replace(/^[「『“"‘'《]+/u, '').replace(/[」』”"’'》]+$/u, '').trim())
  const tagged = /([\p{L}\p{N}_·.-]+#\d+)(?!\d)/u.exec(raw)
  if (tagged !== null) push(tagged[1])
  push(raw.replace(/的+$/u, '').trim())
  return tries
}

/**
 * 「谁」写成 QQ 号的识别（v0.34.47）。
 *
 * 认人最省事的写法其实是 QQ 号：`100000001`、`QQ 100000001`、`qq号100000001`。
 * 名片会改名、游戏 ID 会换，QQ 不会。只认 5–12 位数字，避免把别的数字当成人。
 *
 * @param value - 主人写的称呼
 * @returns QQ 字符串；不像 QQ 号时返回空串
 */
export function qqNumber(value) {
  const text = String(value ?? '').trim()
  if (text === '') return ''
  const plain = /^(\d{5,12})$/u.exec(text)
  if (plain !== null) return plain[1]
  const prefixed = /^(?:qq|扣扣|q)\s*(?:号码?|号)?\s*[:：]?\s*(\d{5,12})$/iu.exec(text)
  return prefixed === null ? '' : prefixed[1]
}

/**
 * 把一条「谁」解析成名册里的一个人（v0.34.45；v0.34.47 认 QQ 号）。
 *
 * 先按 {@link targetVariants} 依次查名册（QQ 号直接按 QQ 匹配），
 * 全都对不上再用 @ 的 QQ 兜底；只有一个才算命中，多个交回去让主人选。
 *
 * @param members - 名册数组
 * @param query - 主人写的称呼（名字 / 游戏ID / QQ 号都行）
 * @param options.atQq - 消息里 @ 的 QQ（不包括 bot 自己）
 * @returns `{ ok: true, person }` 或 `{ ok: false, reason, candidates? }`
 */
export function resolveMember(members, query, { atQq = '' } = {}) {
  const list = Array.isArray(members) ? members : []
  let ambiguous = null
  for (const needle of targetVariants(query)) {
    const qq = qqNumber(needle)
    if (qq !== '') {
      const person = list.find(item => String(item.qq) === qq)
      if (person !== undefined) return { ok: true, person }
    }
    const matches = findMembers(list, needle)
    if (matches.length === 1) return { ok: true, person: matches[0] }
    if (matches.length > 1 && ambiguous === null) ambiguous = matches
  }
  const qq = String(atQq ?? '').trim()
  if (/^\d+$/u.test(qq)) {
    const person = list.find(item => String(item.qq) === qq)
    if (person !== undefined) return { ok: true, person }
  }
  if (ambiguous !== null) return { ok: false, reason: 'ambiguous', candidates: ambiguous }
  return { ok: false, reason: 'not-found' }
}

export function findMembers(members, query) {
  const normalize = value => String(value ?? '').trim().normalize('NFKC').toLowerCase()
  const teasingKey = value => normalize(value).replace(/([\p{L}\p{N}])[出÷雏]$/u, '$1÷')
  const key = normalize(query)
  if (!key) return []
  const exact = members.filter(person => [person.card, person.nickname, ...(person.aliases ?? [])].some(name => normalize(name) === key))
  if (exact.length) return exact
  // Only substitute a registered teasing alias; never guess who an unknown prefix refers to.
  const teasing = members.filter(person => (person.aliases ?? []).some(name => teasingKey(name) === teasingKey(key)))
  if (teasing.length) return teasing
  // 唯一后缀（v0.34.25）：MINAMOTO → moto 这种常见缩写；前缀 / 歧义后缀不猜。
  const minLength = /^[a-z0-9]+$/u.test(key) ? 4 : 2
  if (key.length >= minLength) {
    const suffix = members.filter(person => (person.aliases ?? []).some(name => {
      const value = normalize(name)
      return value.length > key.length && value.endsWith(key)
    }))
    if (suffix.length === 1) return suffix
  }
  return []
}

/** 只做「文本里出现成员别名」的扫描，供 prompt 标注；不用于确定性认人，也不猜未知前缀。 */
export function findMemberMentions(members, text) {
  const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
  const includesAlias = (hay, needle) => {
    let index = hay.indexOf(needle)
    while (index >= 0) {
      const end = index + needle.length
      const before = hay[index - 1] ?? ''
      const after = hay[end] ?? ''
      // 拉丁字母 / 数字别名要求词边界，避免 Frank 命中 frankly。
      if ((!/^[a-z0-9]/u.test(needle) || !/[a-z0-9]/u.test(before)) && (!/[a-z0-9]$/u.test(needle) || !/[a-z0-9]/u.test(after))) return true
      index = hay.indexOf(needle, index + 1)
    }
    return false
  }
  const hay = normalize(text)
  if (hay === '') return []
  const list = Array.isArray(members) ? members : []
  const found = []
  const seen = new Set()
  const add = (name, person) => {
    const qq = String(person.qq ?? '')
    if (qq === '' || seen.has(qq)) return
    seen.add(qq)
    found.push({
      name,
      card: person.card || person.nickname || person.gameId || '',
      qq,
      nickname: String(person.nickname ?? ''),
      gameId: String(person.gameId ?? ''),
    })
  }
  for (const person of list) {
    const names = [...new Set([person.card, person.nickname, person.gameId, person.shortName, ...(person.aliases ?? [])].filter(Boolean))]
    const name = names.find(item => {
      const needle = normalize(item)
      return needle.length >= 2 && includesAlias(hay, needle)
    })
    if (name !== undefined) add(name, person)
  }
  // 唯一后缀也补进 prompt：fengg moto cp → moto=MINAMOTO#51569。
  const tokens = [...new Set(hay.match(/[a-z0-9]{4,}/gu) ?? [])]
  for (const token of tokens) {
    const matches = findMembers(list, token)
    if (matches.length !== 1) continue
    add(token, matches[0])
  }
  return found
}

export function identityAnswer(card, variant = 0) {
  const formats = [name => '是' + name + '呀', name => name + '呀，就是这位', name => '你说的是' + name, name => '群名片是「' + name + '」', name => '就是' + name + '啦']
  return formats[variant % formats.length](card)
}

/** Read the unified book; legacy files are consumed only until the first update. */
export function readGroupBook(path) {
  const load = file => {
    try { return JSON.parse(readFileSync(file, 'utf8')) }
    catch (error) { if (error.code === 'ENOENT') return null; throw error }
  }
  const current = load(path)
  if (current) return current
  const stem = path.slice(0, -5)
  return { ...(load(stem + '.members.json') ?? {}), ...(load(stem + '.entries.json') ?? {}), version: 1,
    members: load(stem + '.members.json')?.members ?? [], entries: load(stem + '.entries.json')?.entries ?? [] }
}

export function writeGroupBook(path, book) {
  const text = JSON.stringify(book, null, 2) + '\n'
  let unchanged = false
  try { unchanged = readFileSync(path, 'utf8') === text } catch {}
  if (!unchanged) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path + '.tmp', text, 'utf8')
  renameSync(path + '.tmp', path)
  }
  // Only remove legacy sources after the unified book has been persisted.
  const stem = path.slice(0, -5)
  for (const suffix of ['.members.json', '.entries.json']) {
    try { unlinkSync(stem + suffix) } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}

export function createMemberDirectory(rootFor) {
  const pathFor = groupId => join(rootFor(groupId), '.qq-relay', 'memory', String(groupId) + '.json')
  const read = groupId => {
    try { return readGroupBook(pathFor(groupId)).members ?? [] } catch { return [] }
  }

  /**
   * 主人教的叫法 / 游戏ID 写进 `<群号>.json` 的 members（v0.34.45）。
   *
   * 叫法进 `learnedAliases` + `aliases`（查人、prompt 标注、「我是谁」都认）；
   * 游戏ID 进 `learnedGameIds` + `aliases`，名册里原本没有游戏ID时顺手补 `gameId`，
   * 已经有一条（名片里的 `#数字`）就只记成「还记着的另一个 ID」，不覆盖名片。
   *
   * @returns `{ ok: true, person, already? }` 或 `{ ok: false, reason, candidates? }`
   */
  function remember(groupId, { query = '', alias = '', gameId = '', atQq = '' } = {}) {
    const path = pathFor(groupId)
    let book
    try { book = readGroupBook(path) } catch { return { ok: false, reason: 'write-failed' } }
    const members = Array.isArray(book.members) ? book.members : []
    const resolved = resolveMember(members, query, { atQq })
    if (resolved.ok !== true) return resolved
    const target = resolved.person
    const cleanAlias = String(alias ?? '').trim()
    const cleanGameId = String(gameId ?? '').trim()

    if (cleanAlias !== '') {
      if (Array.from(cleanAlias).length > MEMORY_ALIAS_MAX_CHARS) return { ok: false, reason: 'invalid' }
      const known = new Set([target.card, target.nickname, target.gameId, target.shortName,
        ...(target.aliases ?? []), ...(target.learnedAliases ?? [])].filter(Boolean).map(String))
      if (known.has(cleanAlias)) return { ok: true, person: target, already: true }
    }
    if (cleanGameId !== '') {
      if (Array.from(cleanGameId).length > MEMORY_GAME_ID_MAX_CHARS || !/#\d+(?!\d)/u.test(cleanGameId)) {
        return { ok: false, reason: 'invalid' }
      }
      const known = new Set([target.gameId, ...(target.learnedGameIds ?? [])].filter(Boolean).map(String))
      if (known.has(cleanGameId)) return { ok: true, person: target, already: true }
    }
    if (cleanAlias === '' && cleanGameId === '') return { ok: false, reason: 'invalid' }

    const learnedAliases = [...new Set([...(target.learnedAliases ?? []), ...(cleanAlias !== '' ? [cleanAlias] : [])])]
    const learnedGameIds = [...new Set([...(target.learnedGameIds ?? []), ...(cleanGameId !== '' ? [cleanGameId] : [])])]
    const shortName = cleanGameId !== '' ? gameShortName(cleanGameId) : ''
    const updatedPerson = {
      ...target,
      ...(cleanGameId !== '' && !target.gameId ? { gameId: cleanGameId, shortName: shortName || cleanGameId, inferred: false } : {}),
      ...(learnedAliases.length > 0 ? { learnedAliases } : {}),
      ...(learnedGameIds.length > 0 ? { learnedGameIds } : {}),
      aliases: [...new Set([...(target.aliases ?? []), cleanAlias, cleanGameId, shortName].filter(Boolean))],
    }
    const updated = members.map(person => person.qq === target.qq ? updatedPerson : person)
    try {
      writeGroupBook(path, { ...book, version: 1, groupId: String(groupId), members: updated, entries: book.entries ?? [] })
    } catch {
      return { ok: false, reason: 'write-failed' }
    }
    return { ok: true, person: updatedPerson }
  }

  return {
    read,
    remember,
    /** 兼容旧调用：只教一个叫法。 */
    rememberAlias(groupId, query, alias) {
      return remember(groupId, { query, alias })
    },
    update(groupId, members) {
      const path = pathFor(groupId)
      const book = readGroupBook(path)
      const merged = mergeMembers(book.members, members)
      writeGroupBook(path, { ...book, version: 1, groupId: String(groupId), members: merged, entries: book.entries ?? [] })
      return merged
    },
  }
}
