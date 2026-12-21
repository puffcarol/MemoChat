import { readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { MEMORY_ALIAS_MAX_CHARS, MEMORY_GAME_ID_MAX_CHARS } from './memory-command.js'
export function gameIdentity(card) {
  const match = /([\p{L}\p{N}_·.-]+)#(\d+)(?!\d)/u.exec(String(card ?? ''))
  return match ? { gameId: match[0], shortName: match[1], inferred: true } : null
}
export function gameShortName(value) {
  const match = /([\p{L}\p{N}_·.-]+)#\d+/u.exec(String(value ?? ''))
  return match ? match[1].trim() : ''
}
export function mergeMembers(previous, members) {
  const result = new Map((previous ?? []).map(person => [person.qq, person]))
  for (const member of members) {
    const qq = String(member.user_id ?? member.qq ?? '')
    if (!/^\d+$/u.test(qq)) continue
    const old = result.get(qq)
    const card = String(member.card || member.nickname || old?.card || '')
    const nickname = String(member.nickname || old?.nickname || '')
    const identity = gameIdentity(card)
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
export function qqNumber(value) {
  const text = String(value ?? '').trim()
  if (text === '') return ''
  const plain = /^(\d{5,12})$/u.exec(text)
  if (plain !== null) return plain[1]
  const prefixed = /^(?:qq|扣扣|q)\s*(?:号码?|号)?\s*[:：]?\s*(\d{5,12})$/iu.exec(text)
  return prefixed === null ? '' : prefixed[1]
}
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
  const teasing = members.filter(person => (person.aliases ?? []).some(name => teasingKey(name) === teasingKey(key)))
  if (teasing.length) return teasing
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
export function findMemberMentions(members, text) {
  const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
  const includesAlias = (hay, needle) => {
    let index = hay.indexOf(needle)
    while (index >= 0) {
      const end = index + needle.length
      const before = hay[index - 1] ?? ''
      const after = hay[end] ?? ''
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
    found.push({ name, card: person.card || person.nickname || person.gameId || '', qq, nickname: String(person.nickname ?? ''), gameId: String(person.gameId ?? ''), })
  }
  for (const person of list) {
    const names = [...new Set([person.card, person.nickname, person.gameId, person.shortName, ...(person.aliases ?? [])].filter(Boolean))]
    const name = names.find(item => {
      const needle = normalize(item)
      return needle.length >= 2 && includesAlias(hay, needle)
    })
    if (name !== undefined) add(name, person)
  }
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
