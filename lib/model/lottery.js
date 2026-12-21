import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { RELAY_DIR_NAME } from './project.js'
export const LOTTERY_MIN_CHARS = 2
export const LOTTERY_MAX_CHARS = 60
export const LOTTERY_MAX_EXACT = 40
export const QUOTES_MAX_BYTES = 4 * 1024 * 1024
const TRIGGER_STRIP_RE = /[\s，。！？、,.!?~～…""''（）()【】\[\]「」]/gu
const NOT_A_QUOTE_RE = /(?:https?:\/\/|www\.|\[(?:图片|表情|文件|JSON消息|视频|语音))/iu
const SENSITIVE_RE = /政治|政府|主席|总统|书记|共产|国民党|选举|台湾|香港|澳门|新疆|西藏|宗教|民族|领土|南海|钓鱼岛|六四|文革|领导人/iu
export function normalizeLotteryText(text) {
  return String(text ?? '')
    .replace(/@[^\s]+/gu, '')
    .replace(TRIGGER_STRIP_RE, '')
    .trim()
}
export function parseLottery(text) {
  const value = normalizeLotteryText(text)
  if (value === '') return null
  const matched = /^(?:什么|what)([0-9]{1,2})?$/iu.exec(value)
  if (matched === null) return null
  const length = matched[1] === undefined ? 0 : Number(matched[1])
  if (length > LOTTERY_MAX_EXACT) return null
  return { kind: 'quote', length }
}
const WHO_WORD_RE = /(?:谁|哪位)/u
const WHO_EXISTENTIAL_RE = /谁(?:知道|会|能|可以|有|在|来|愿意|帮)/u
const WHO_QUESTION_RE = /[?？]|(?:吗|呢|么|嘛|没)[。.!！~～…\s]*$|(?:谁|哪位)(?:啊|呀|呢|嘛|吧|哦|噢|哈)?[。.!！~～…\s]*$|^谁(?:说|做|问|干|发|买|拿|要|叫|是|的)/u
const WHO_MAX_CHARS = 80
export function isWhoQuestion(text) {
  const value = String(text ?? '')
    .replace(/@[^\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  if (value === '' || value.length > WHO_MAX_CHARS) return false
  if (!WHO_WORD_RE.test(value)) return false
  if (WHO_EXISTENTIAL_RE.test(value)) return false
  return WHO_QUESTION_RE.test(value)
}
export function formatWhoAnswer(name) {
  const value = String(name ?? '').trim()
  return value === '' ? '' : '是' + value
}
const SELF_WHO_RE = /我(?:是|叫)(?:谁|什么|啥|哪位)|(?:知道|认得|认识|猜猜)我(?:是|叫)?(?:谁|什么|哪位)/u
export function isSelfWhoQuestion(text) {
  const value = String(text ?? '').replace(/@[^\s]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 80) return false
  return SELF_WHO_RE.test(value)
}
function selfFactAnswer(fact, index) {
  const value = fact.value
  if (fact.kind === 'gameId') {
    const forms = [ '你游戏ID是 ' + value + '呀', '你ID是 ' + value + ' 吧', '你游戏ID我记得是 ' + value, '你游戏ID是 ' + value + '，对吧', ]
    return forms[index % forms.length]
  }
  if (fact.kind === 'card') {
    const forms = [ '你是' + value + '呀', '你群名片是「' + value + '」呀', '你名片挂着「' + value + '」', '你群名片上写的是「' + value + '」', '我记得你是' + value, ]
    return forms[index % forms.length]
  }
  const forms = [ '你是' + value + '呀', '你就是' + value + '吧', '我记得你是' + value, value + '呀', '这还用问，你是' + value, '你是' + value + '嘛', ]
  return forms[index % forms.length]
}
function selfSecondClause(fact, index) {
  const value = fact.value
  if (fact.kind === 'gameId') {
    const forms = ['游戏ID是 ' + value, 'ID 是 ' + value, '游戏ID ' + value]
    return forms[index % forms.length]
  }
  if (fact.kind === 'card') {
    const forms = ['群名片是「' + value + '」', '名片上写着「' + value + '」']
    return forms[index % forms.length]
  }
  const forms = ['也叫' + value, '平时都喊你' + value, '还叫' + value]
  return forms[index % forms.length]
}
function selfPairAnswer(first, second, index) {
  const value = first.value
  const tail = selfSecondClause(second, index)
  if (first.kind === 'gameId') {
    const forms = [ (v, t) => '你游戏ID是 ' + v + '呀，' + t, (v, t) => '你ID是 ' + v + '，' + t, (v, t) => '你游戏ID我记得是 ' + v + '，' + t, ]
    return forms[index % forms.length](value, tail)
  }
  if (first.kind === 'card') {
    const forms = [ (v, t) => '你是' + v + '呀，' + t, (v, t) => '你群名片是「' + v + '」呀，' + t, (v, t) => '你名片挂着「' + v + '」，' + t, ]
    return forms[index % forms.length](value, tail)
  }
  const forms = [
    (v, t) => '你是' + v + '呀，' + t,
    (v, t) => v + '呀，' + t,
    (v, t) => '我记得你是' + v + '，' + t,
    (v, t) => '猜也知道你是' + v + '，' + t,
    (v, t) => '你是' + v + '吧，' + t,
    (v, t) => v + '嘛，' + t,
  ]
  return forms[index % forms.length](value, tail)
}
export function selfIdentityAnswer({ nicknames = [], gameIds = [], card = '' } = {}, { random = Math.random, variant = 0 } = {}) {
  const roll = (length) => {
    if (!Number.isFinite(length) || length <= 0) return 0
    const value = Number(random())
    const index = Number.isFinite(value) ? Math.floor(value * length) : 0
    return Math.min(length - 1, Math.max(0, index))
  }
  const facts = []
  const seen = new Set()
  const add = (kind, raw) => {
    const value = String(raw ?? '').trim()
    if (value === '') return
    const key = value.normalize('NFKC').toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    facts.push({ kind, value })
  }
  const nicknamePool = Array.isArray(nicknames) ? nicknames.filter((value) => typeof value === 'string' && value.trim() !== '') : []
  const gameIdPool = Array.isArray(gameIds) ? gameIds.filter((value) => typeof value === 'string' && value.trim() !== '') : []
  if (nicknamePool.length > 0) add('nickname', nicknamePool[roll(nicknamePool.length)])
  if (gameIdPool.length > 0) add('gameId', gameIdPool[roll(gameIdPool.length)])
  add('card', card)
  if (facts.length === 0) return ''
  const offset = Number.isFinite(Number(variant)) ? Math.abs(Math.trunc(Number(variant))) : 0
  if (facts.length === 1) return selfFactAnswer(facts[0], offset + roll(1))
  return selfPairAnswer(facts[0], facts[1], offset + roll(2))
}
const BOT_WHO_RE = /^(?:你|您)(?:到底|究竟)?(?:是|叫)?\s*(?:谁|哪位|什么(?:名字)?|叫啥)/u
export function isBotWhoQuestion(text) {
  const value = String(text ?? '').replace(/@[^\s]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 40) return false
  return BOT_WHO_RE.test(value)
}
const WHO_BEST_RE = /谁[^。！？!?\n]{0,16}(?:最(?:厉害|强|猛|牛|会|擅长)|比较厉害|厉害|强|猛|会玩|擅长|玩得(?:好|最好|最溜)|打得(?:好|最好))/u
export function isWhoBestQuestion(text) {
  const value = String(text ?? '').replace(/@[^\s]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 80) return false
  return WHO_BEST_RE.test(value)
}
export function whoBestSubject(text) {
  const value = String(text ?? '').replace(/@[^\s]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (value === '') return ''
  const patterns = [
    /谁(?:最会玩|最会打|最擅长玩|最擅长|最会|会玩|会打|主玩|玩|打|用)\s*([^，。！？!?~～、\s]{1,12}?)\s*(?:最|比较|更|很)?(?:厉害|强|猛|牛|会玩|擅长|玩得|打得)/u,
    /谁(?:的)?\s*([^，。！？!?~～、\s]{1,12}?)\s*(?:玩得|打得)(?:最好|最溜|最牛|最强)/u,
    /谁(?:最会玩|最会打|最擅长玩|最擅长|最会|会玩|会打|主玩|玩|打|用)\s*([^，。！？!?~～、\s]{1,12})/u,
  ]
  for (const pattern of patterns) {
    const matched = pattern.exec(value)
    if (matched === null) continue
    const subject = String(matched[1] ?? '').trim()
    if (subject !== '') return subject
  }
  return ''
}
export function findBestPlayer(memoryText, subject) {
  const value = String(memoryText ?? '')
  const key = String(subject ?? '').trim()
  if (value === '' || key === '') return ''
  for (const entry of memorySection(value, '玩什么').split(/[;；]/u)) {
    const pair = entry.split(/[=＝]/u)
    if (pair.length < 2) continue
    const name = pair[0].trim()
    if (name === '') continue
    const subjects = pair.slice(1).join('=').split(/[、,，/]/u).map((item) => item.trim()).filter((item) => item !== '')
    if (subjects.some((item) => item === key || (item.length >= 2 && key.includes(item)) || (key.length >= 2 && item.includes(key)))) { return name }
  }
  return ''
}
export function parseNicknames(memoryText) {
  const result = new Map()
  for (const person of parsePeople(memoryText)) { if (person.names.length > 0) result.set(person.qq, person.names) }
  const value = String(memoryText ?? '')
  const section = /绰号\s*[:：]([^\n]+)/u.exec(value)
  if (section !== null) {
    for (const entry of section[1].split(/[;；]/u)) {
      const pair = entry.split(/[=＝]/u)
      if (pair.length < 2) continue
      const id = pair[0].trim()
      if (id === '') continue
      const names = pair.slice(1).join('=').split(/[、,，/]/u).map((item) => item.trim()).filter((item) => item !== '')
      if (names.length > 0 && !result.has(id)) result.set(id, names)
    }
  }
  return result
}
export function parsePeople(memoryText) {
  const value = String(memoryText ?? '')
  const people = []
  if (value === '') return people
  const body = memorySection(value, '人物') || (/人物\s*[:：]([^\n]+)/u.exec(value)?.[1] ?? '')
  if (body === '') return people
  for (const entry of body.split(/[;；]/u)) {
    const pair = entry.split(/[=＝]/u)
    if (pair.length < 2) continue
    const qq = pair[0].trim()
    if (qq === '' || !/^\d+$/u.test(qq)) continue
    const rest = pair.slice(1).join('=').split(/[|｜]/u)
    const card = (rest[0] ?? '').trim()
    const names = (rest[1] ?? '').split(/[、,，/]/u).map((item) => item.trim()).filter((item) => item !== '')
    people.push({ qq, card, names })
  }
  return people
}
export function lookupPerson(memoryText, query) {
  const key = String(query ?? '').trim().toLowerCase()
  if (key === '') return null
  const exact = (names) => names.some((name) => name.toLowerCase() === key)
  const loose = (names) => names.some((name) => {
    const value = name.toLowerCase()
    if (value.length < 2 || key.length < 2) return false
    return key.includes(value) || value.includes(key)
  })
  const people = parsePeople(memoryText)
  for (const person of people) { if (exact(person.names)) return person }
  for (const person of people) { if (loose(person.names)) return person }
  const nicknames = parseNicknames(memoryText)
  for (const [qq, names] of nicknames) {
    if (exact(names)) return { qq, card: '', names }
  }
  for (const [qq, names] of nicknames) {
    if (loose(names)) return { qq, card: '', names }
  }
  return null
}
export function whoSubject(text) {
  let value = String(text ?? '').replace(/@[^\s]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (value === '') return ''
  value = value.replace(/^(?:请问|问一下|我想问|想问|那个|这个)\s*/u, '')
  value = value.replace(/^(?:你|您)(?:知道|认识|认得|了解|记得|猜猜|能|可以)(?:告诉我)?\s*/u, '')
  value = value.replace(/^(?:(?:联网|上网|网上)\s*)?(?:帮我\s*|给我\s*)?(?:搜索|搜一下|搜搜|搜|查一下|查查|查找|查|百度一下|百度|谷歌|google)\s*/iu, '')
  const clean = (raw) => String(raw ?? '').trim().replace(/[，。！？!?~～、\s]+$/u, '').replace(/^(?:请问|问一下|那个|这个)/u, '').trim()
  const patterns = [ /^(.{1,16}?)\s*(?:是谁|是哪位|是哪个|是啥)/u, /^谁\s*是\s*(.{1,16})/u, /^(.{1,16}?)\s*是谁啊/u, ]
  for (const pattern of patterns) {
    const matched = pattern.exec(value)
    if (matched === null) continue
    const subject = clean(matched[1])
    if (subject !== '' && !/^(?:我|你|他|她|它|这|那)/u.test(subject)) return subject
  }
  return ''
}
const BOT_ADDRESS_RE = /^(?:小?芋圆|圆子|圆宝|元宝|小泡芙|泡芙(?!鹅)|圆圆|圈圈|宝宝|宝贝|宝子)[，,、！!？?。~～\s]*/u
export function stripBotAddress(text) {
  let value = String(text ?? '').trim().replace(/^@[^\s]+\s*/u, '').trim()
  for (let i = 0; i < 3; i += 1) {
    const next = value.replace(BOT_ADDRESS_RE, '').trim()
    if (next === value) break
    value = next
  }
  return value
}
function memorySection(value, label) {
  const matched = new RegExp(label + '\\s*[:：]([\\s\\S]*)$', 'u').exec(value)
  if (matched === null) return ''
  return matched[1].split(/(?:人物|绰号|外号|介绍|玩什么|机器人|拉黑|回谁)\s*[:：]/u)[0]
}
export function parseAliases(memoryText) {
  const result = new Map()
  for (const entry of memorySection(String(memoryText ?? ''), '外号').split(/[;；]/u)) {
    const pair = entry.split(/[=＝]/u)
    if (pair.length < 2) continue
    const name = pair[0].trim()
    const desc = pair.slice(1).join('=').trim().replace(/[。.]+$/u, '')
    if (name === '' || desc === '' || name.length > 12 || desc.length > 60) continue
    if (!result.has(name)) result.set(name, desc)
  }
  return result
}
export function parseIntros(memoryText) {
  const result = new Map()
  const section = /介绍\s*[:：]([^\n]+)/u.exec(String(memoryText ?? ''))
  if (section === null) return result
  for (const entry of section[1].split(/[;；]/u)) {
    const pair = entry.split(/[=＝]/u)
    if (pair.length < 2) continue
    const qq = pair[0].trim()
    if (!/^\d+$/u.test(qq)) continue
    const rest = pair.slice(1).join('=').split(/[|｜]/u)
    const name = (rest[0] ?? '').trim()
    const text = (rest[1] ?? '').trim()
    if (name === '' || text === '' || Array.from(text).length > 60) continue
    if (!result.has(qq)) result.set(qq, { name, text })
  }
  return result
}
const WHO_EMOJI = ['🥰', '✨', '🌷', '🫧', '🧸', '🍰', '🫶', '🥺']
const WHO_KAOMOJI = ['(˶ᵔ ᵕ ᵔ˶)', '(◍•ᴗ•◍)', '(๑•̀ㅂ•́)و✧', 'ヽ(•‿•)ノ', '(｡◕‿◕｡)', '(´｡• ᵕ •｡`)']
function whoPhrase(asked, call, redundant, index) {
  const different = [ asked + '？' + call + '呀', '这不就是' + call + '嘛', '你说' + asked + '啊，' + call + '呀', asked + '是' + call + '呀', '问对人了，' + asked + '就是' + call, ]
  const same = [ call + '呀', '这不就是' + call + '嘛', '你说' + call + '啊', call + '本人呀', '问对人了，' + call, ]
  const list = redundant ? same : different
  return list[index % list.length]
}
export function whoIntroAnswer(subject, name, intro, variant = 0) {
  const asked = String(subject ?? '').trim()
  const call = String(name ?? '').trim()
  const detail = String(intro ?? '').trim()
  const index = Math.abs(Math.trunc(Number(variant) || 0))
  const redundant = asked === '' || asked === call || asked.includes(call) || call.includes(asked)
  const head = whoPhrase(asked, call, redundant, index)
  const body = detail.replace(/[。.]+$/u, '')
  const decorated = index % 5 !== 4
  const deco = !decorated
    ? ''
    : index % 2 === 0
      ? WHO_EMOJI[index % WHO_EMOJI.length]
      : WHO_KAOMOJI[index % WHO_KAOMOJI.length]
  const tail = body === '' ? '' : (deco === '' ? '。' : ' ' + deco)
  return head + '！' + body + tail
}
function botDeclarations(memoryText) {
  const body = memorySection(String(memoryText ?? ''), '机器人')
  const out = []
  if (body === '') return out
  for (const entry of body.split(/[;；]/u)) {
    const text = entry.trim()
    if (!/^\d{5,12}(?:\s|[=＝、,，]|$)/u.test(text)) continue
    const pair = text.split(/[=＝]/u)
    const head = pair[0]
    const ids = []
    for (const item of head.split(/[、,，\s/]+/u)) {
      const qq = item.trim()
      if (/^\d{5,12}$/u.test(qq)) ids.push(qq)
    }
    if (ids.length === 0) continue
    const names = pair.length > 1 ? pair.slice(1).join('=') : ''
    out.push({ ids, names })
  }
  return out
}
export function parseBots(memoryText) {
  const result = new Set()
  for (const declaration of botDeclarations(memoryText)) { for (const qq of declaration.ids) result.add(qq) }
  return result
}
export function parseBotNames(memoryText) {
  const names = []
  for (const declaration of botDeclarations(memoryText)) {
    if (declaration.names === '') continue
    for (const item of declaration.names.split(/[、,，/]/u)) {
      const name = item.split(/[（(。.！!？?]/u)[0].trim()
      if (name.length < 2 || name.length > 16) continue
      if (!/[\u4e00-\u9fa5A-Za-z]/u.test(name)) continue
      if (!names.includes(name)) names.push(name)
    }
  }
  return names
}
export function parseBlocks(memoryText) {
  const value = String(memoryText ?? '')
  const result = new Set()
  const body = memorySection(value, '拉黑').split(/[;；。]/u)[0]
  if (body === '') return result
  for (const item of body.split(/[、,，;；/\s]+/u)) {
    const qq = item.trim()
    if (/^\d{5,12}$/u.test(qq)) result.add(qq)
  }
  return result
}
export function parseReplies(memoryText) {
  const value = String(memoryText ?? '')
  const result = new Map()
  const body = memorySection(value, '回谁')
  if (body === '') return result
  for (const entry of body.split(/[;；]/u)) {
    const pair = entry.split(/[=＝]/u)
    if (pair.length < 2) continue
    const qq = pair[0].trim()
    const text = pair.slice(1).join('=').trim()
    if (/^\d{5,12}$/u.test(qq) && text !== '') result.set(qq, text)
  }
  return result
}
export function quotesPath(projectDir, groupId) { return join(projectDir, RELAY_DIR_NAME, 'quotes', String(groupId) + '.txt') }
export function normalizeQuote(text) {
  const value = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (value.length < LOTTERY_MIN_CHARS || value.length > LOTTERY_MAX_CHARS) return ''
  if (NOT_A_QUOTE_RE.test(value) || SENSITIVE_RE.test(value)) return ''
  if (!/[\u4e00-\u9fffA-Za-z0-9]/u.test(value)) return ''
  return value
}
export function readQuotes(projectDir, groupId) {
  try {
    const file = quotesPath(projectDir, groupId)
    if (!existsSync(file)) return []
    return readFileSync(file, 'utf8')
      .split('\n')
      .map(line => line.trim())
      .filter(line => line !== '')
  } catch { return [] }
}
export function appendQuote(projectDir, groupId, text) {
  const value = normalizeQuote(text)
  if (value === '') return false
  const file = quotesPath(projectDir, groupId)
  try {
    if (existsSync(file) && statSync(file).size >= QUOTES_MAX_BYTES) return false
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, value + '\n', 'utf8')
    return true
  } catch { return false }
}
export function pickQuote(quotes, { length = 0, random = Math.random } = {}) {
  const pool = []
  for (const raw of Array.isArray(quotes) ? quotes : []) {
    const value = String(raw ?? '').trim()
    if (value.length < LOTTERY_MIN_CHARS || value.length > LOTTERY_MAX_CHARS) continue
    if (length > 0 && value.length !== length) continue
    pool.push(value)
  }
  if (pool.length === 0) return ''
  return pool[Math.floor(random() * pool.length)]
}
