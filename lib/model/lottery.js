/**
 * 群友原话抽签（v0.28.0）：`什么` / `what` 随机引一句群友原话，
 * `什么7` / `what7` 只从「正好 N 个字」的消息里抽。v0.34.12 删掉「谁 / who」随机点名。
 *
 * 数据：`<群项目>/.qq-relay/quotes/<群号>.txt`，一行一句原话（由导入脚本从历史记录生成，
 * 运行中新入群消息也会追加，超过 4 MB 停止追加）。
 *
 * 纪律：纯函数 + 同步读；触发只在被喊到时生效（判断在 controller/relay.js）。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { RELAY_DIR_NAME } from './project.js'

/** 引用的长度范围（字符）。 */
export const LOTTERY_MIN_CHARS = 2
export const LOTTERY_MAX_CHARS = 60

/** `什么N` 允许的最大 N。 */
export const LOTTERY_MAX_EXACT = 40

/** 抽签语料文件上限：超过就不再追加，避免无限增长。 */
export const QUOTES_MAX_BYTES = 4 * 1024 * 1024

const TRIGGER_STRIP_RE = /[\s，。！？、,.!?~～…""''（）()【】\[\]「」]/gu
const NOT_A_QUOTE_RE = /(?:https?:\/\/|www\.|\[(?:图片|表情|文件|JSON消息|视频|语音))/iu
const SENSITIVE_RE = /政治|政府|主席|总统|书记|共产|国民党|选举|台湾|香港|澳门|新疆|西藏|宗教|民族|领土|南海|钓鱼岛|六四|文革|领导人/iu

/** 去掉 @、空白和标点，只留触发词本身。 */
export function normalizeLotteryText(text) {
  return String(text ?? '')
    .replace(/@[^\s]+/gu, '')
    .replace(TRIGGER_STRIP_RE, '')
    .trim()
}

/**
 * 解析抽签指令。
 *
 * @returns `null`（不是抽签）或 `{ kind: 'quote', length }`（length 0 = 任意长度）
 */
export function parseLottery(text) {
  const value = normalizeLotteryText(text)
  if (value === '') return null
  const matched = /^(?:什么|what)([0-9]{1,2})?$/iu.exec(value)
  if (matched === null) return null
  const length = matched[1] === undefined ? 0 : Number(matched[1])
  if (length > LOTTERY_MAX_EXACT) return null
  return { kind: 'quote', length }
}

/**
 * 谁-问句（v0.30.0）：不用喊人，只要在问「这是谁 / 谁啊 / 谁说的」就直接点名。
 *
 * 判定 = 含「谁 / 哪位」+ 问句形态：
 *  - 有问号，或句尾是问句语气词（吗 / 呢 / 么 / 嘛 / 没）；
 *  - 或句尾就是「谁 / 哪位」（可带啊 / 呀 / 呢 / 嘛 / 吧），或以「谁说 / 谁做 / 谁的…」开头。
 * 排除「谁知道 / 谁会 / 谁有 / 谁在」这类不是问「某个人是谁」的问句——回「是某某」没意义。
 */
const WHO_WORD_RE = /(?:谁|哪位)/u
const WHO_EXISTENTIAL_RE = /谁(?:知道|会|能|可以|有|在|来|愿意|帮)/u
const WHO_QUESTION_RE = /[?？]|(?:吗|呢|么|嘛|没)[。.!！~～…\s]*$|(?:谁|哪位)(?:啊|呀|呢|嘛|吧|哦|噢|哈)?[。.!！~～…\s]*$|^谁(?:说|做|问|干|发|买|拿|要|叫|是|的)/u
const WHO_MAX_CHARS = 80

/** 一条消息是不是「谁」-问句（纯函数，供 controller 判定要不要直接点名）。 */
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

/** 谁-问句的回答文本：`是群名片`（v0.30.0；v0.30.0 修订去掉书名号）。 */
export function formatWhoAnswer(name) {
  const value = String(name ?? '').trim()
  return value === '' ? '' : '是' + value
}

/* ---------------- 「我是谁」/「谁玩 X 最厉害」（v0.32.0） ---------------- */

const SELF_WHO_RE = /我(?:是|叫)(?:谁|什么|啥|哪位)|(?:知道|认得|认识|猜猜)我(?:是|叫)?(?:谁|什么|哪位)/u

/** 「我是谁 / 我叫什么 / 你知道我是谁吗」——回提问者自己的名字，不抽群友。 */
export function isSelfWhoQuestion(text) {
  const value = String(text ?? '').replace(/@[^\s]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 80) return false
  return SELF_WHO_RE.test(value)
}

/* ---------------- 「我是谁」的回答（v0.34.46） ---------------- */

/**
 * 单条事实的说法：同一条资料也有几种说法，按 `index` 轮换。
 *
 * v0.34.46：以前直接把「你是名字（全部绰号…）呀」一次倒完，读着像查户口；
 * 现在最多说 2 条，且每次换说法。
 */
function selfFactAnswer(fact, index) {
  const value = fact.value
  if (fact.kind === 'gameId') {
    const forms = [
      '你游戏ID是 ' + value + '呀',
      '你ID是 ' + value + ' 吧',
      '你游戏ID我记得是 ' + value,
      '你游戏ID是 ' + value + '，对吧',
    ]
    return forms[index % forms.length]
  }
  if (fact.kind === 'card') {
    const forms = [
      '你是' + value + '呀',
      '你群名片是「' + value + '」呀',
      '你名片挂着「' + value + '」',
      '你群名片上写的是「' + value + '」',
      '我记得你是' + value,
    ]
    return forms[index % forms.length]
  }
  const forms = [
    '你是' + value + '呀',
    '你就是' + value + '吧',
    '我记得你是' + value,
    value + '呀',
    '这还用问，你是' + value,
    '你是' + value + '嘛',
  ]
  return forms[index % forms.length]
}

/** 第二条事实的说法（跟在第一句后面）。 */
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

/** 两条事实的说法；第一句按 first 的类型换开头，别硬套「你是」。 */
function selfPairAnswer(first, second, index) {
  const value = first.value
  const tail = selfSecondClause(second, index)
  if (first.kind === 'gameId') {
    const forms = [
      (v, t) => '你游戏ID是 ' + v + '呀，' + t,
      (v, t) => '你ID是 ' + v + '，' + t,
      (v, t) => '你游戏ID我记得是 ' + v + '，' + t,
    ]
    return forms[index % forms.length](value, tail)
  }
  if (first.kind === 'card') {
    const forms = [
      (v, t) => '你是' + v + '呀，' + t,
      (v, t) => '你群名片是「' + v + '」呀，' + t,
      (v, t) => '你名片挂着「' + v + '」，' + t,
    ]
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

/**
 * 「我是谁」的回答（v0.34.46）：最多说 2 条，优先绰号 → 游戏ID → 群名片。
 *
 * - 绰号有多个时随机挑一个（不把全部别名倒出来）；
 * - 再补一条游戏ID，没有游戏ID才轮到群名片；
 * - 相同的值不重复说（绰号 == 群名片时只算一条）；
 * - 说法按 `variant` 轮换，`random` 只决定挑哪个绰号 / 游戏ID。
 *
 * @param person.nicknames - 绰号候选（手写记忆 + 主人教过的）
 * @param person.gameIds - 游戏ID候选（名册里的 + 主人教过的）
 * @param person.card - 群名片（没有名片时为空串）
 * @param options.random - 随机源（测试注入）
 * @param options.variant - 轮换序号（每次回答 +1）
 * @returns 回答文本；没有任何资料时返回空串
 */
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

/** 「你是谁 / 你谁啊 / 你是哪位」——v0.32.9：回 bot 自己的名字，别随机点群友。 */
const BOT_WHO_RE = /^(?:你|您)(?:到底|究竟)?(?:是|叫)?\s*(?:谁|哪位|什么(?:名字)?|叫啥)/u

export function isBotWhoQuestion(text) {
  const value = String(text ?? '').replace(/@[^\s]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 40) return false
  return BOT_WHO_RE.test(value)
}

/** 「谁玩 X 最厉害」类问句：谁 + 厉害 / 最会 / 擅长 / 玩得好。 */
const WHO_BEST_RE = /谁[^。！？!?\n]{0,16}(?:最(?:厉害|强|猛|牛|会|擅长)|比较厉害|厉害|强|猛|会玩|擅长|玩得(?:好|最好|最溜)|打得(?:好|最好))/u

export function isWhoBestQuestion(text) {
  const value = String(text ?? '').replace(/@[^\s]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 80) return false
  return WHO_BEST_RE.test(value)
}

/**
 * 抽出「谁玩 X 最厉害」里的 X（英雄 / 游戏）。抽不到返回空串（交给模型）。
 */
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

/**
 * 从群记忆里找「谁玩 X」：约定写法 `玩什么：菈菈=雾子、源氏；安=斩仇`。
 *
 * @returns 名字，或空串（记忆里没有就交给随机）
 */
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
    if (subjects.some((item) => item === key || (item.length >= 2 && key.includes(item)) || (key.length >= 2 && item.includes(key)))) {
      return name
    }
  }
  return ''
}

/**
 * 从群记忆里读「绰号」约定（v0.32.4）：`绰号：QQ=别名、别名；QQ=别名`。
 * v0.32.5 起也读 `人物：QQ=群名片|别名、别名；…`（新写法，带名片）。
 *
 * `我是谁` 时把名字和绰号一起报出来——群友经常改名片，绰号比名片稳。
 *
 * @returns `Map<QQ, string[]>`
 */
export function parseNicknames(memoryText) {
  const result = new Map()
  for (const person of parsePeople(memoryText)) {
    if (person.names.length > 0) result.set(person.qq, person.names)
  }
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

/**
 * 从群记忆里读「人物」表（v0.32.5）：`人物：QQ=群名片|叫法、叫法；QQ=群名片|叫法`。
 *
 * 用来回答「XX 是谁」：命中就回那个人的群名片，没命中才走随机点名。
 *
 * @returns `Array<{ qq: string, card: string, names: string[] }>`
 */
export function parsePeople(memoryText) {
  const value = String(memoryText ?? '')
  const people = []
  if (value === '') return people
  // v0.34.29：按标签截断（人物 → 介绍 / 玩什么…），不再只认到行尾，
  // 免得同一行的「介绍：…」「玩什么：…」被当成人物条目。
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

/**
 * 「XX 是谁」查人：按记忆里的人物表 / 绰号表匹配（不区分大小写）。
 *
 * v0.32.7：先精确匹配，再允许包含匹配（`不哭不哭吃奶奶` 能命中 `吃奶奶`），
 * 群友把名片前半段连着打进来也查得到。
 *
 * @returns `{ qq, card, names }` 或 null
 */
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
  for (const person of people) {
    if (exact(person.names)) return person
  }
  for (const person of people) {
    if (loose(person.names)) return person
  }
  const nicknames = parseNicknames(memoryText)
  for (const [qq, names] of nicknames) {
    if (exact(names)) return { qq, card: '', names }
  }
  for (const [qq, names] of nicknames) {
    if (loose(names)) return { qq, card: '', names }
  }
  return null
}

/** 从「XX 是谁 / 谁是 XX」里取 XX（取不到返回空串）。 */
export function whoSubject(text) {
  let value = String(text ?? '').replace(/@[^\s]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (value === '') return ''
  // v0.34.8：先去掉「你知道 / 你认识 / 你能告诉我 / 请问」这类问句引子，
  // 否则「你知道水母贝菈菈是谁吗」取不出主语，会被当成随机点名。
  value = value.replace(/^(?:请问|问一下|我想问|想问|那个|这个)\s*/u, '')
  value = value.replace(/^(?:你|您)(?:知道|认识|认得|了解|记得|猜猜|能|可以)(?:告诉我)?\s*/u, '')
  // v0.34.35：`联网搜卜天才是谁` / `查一下张三是谁` 先把动作剥掉，取到的才是人名。
  value = value.replace(/^(?:(?:联网|上网|网上)\s*)?(?:帮我\s*|给我\s*)?(?:搜索|搜一下|搜搜|搜|查一下|查查|查找|查|百度一下|百度|谷歌|google)\s*/iu, '')
  const clean = (raw) => String(raw ?? '').trim().replace(/[，。！？!?~～、\s]+$/u, '').replace(/^(?:请问|问一下|那个|这个)/u, '').trim()
  const patterns = [
    /^(.{1,16}?)\s*(?:是谁|是哪位|是哪个|是啥)/u,
    /^谁\s*是\s*(.{1,16})/u,
    /^(.{1,16}?)\s*是谁啊/u,
  ]
  for (const pattern of patterns) {
    const matched = pattern.exec(value)
    if (matched === null) continue
    const subject = clean(matched[1])
    if (subject !== '' && !/^(?:我|你|他|她|它|这|那)/u.test(subject)) return subject
  }
  return ''
}

/** 去掉开头「芋圆 / 圆圆 / 元宝…」这类喊人前缀（v0.33.1）：`芋圆 李哥是谁` → `李哥是谁`。 */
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

/** 取记忆里某个标签后面的正文（归一化后记忆是一整行，遇到下一个标签就截断）。 */
function memorySection(value, label) {
  const matched = new RegExp(label + '\\s*[:：]([\\s\\S]*)$', 'u').exec(value)
  if (matched === null) return ''
  return matched[1].split(/(?:人物|绰号|外号|介绍|玩什么|机器人|拉黑|回谁)\s*[:：]/u)[0]
}

/**
 * 从群记忆读「外号」表（v0.34.2）：`外号：雪神=职业选手 GUXUE（OW 坦克）；`。
 *
 * 记的是**不在群里**的名字（职业选手、主播、梗），「X 是谁」时用它解释，
 * 免得把「雪神」答成群友或者一句「没对上」。
 *
 * @returns `Map<string, string>`（外号 → 说明）
 */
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

/**
 * 从群记忆读「介绍」表（v0.34.29）：`介绍：QQ=称呼|一句话；QQ=称呼|一句话`。
 *
 * 「XX 是谁」时用来补一句人话，别只丢一张群名片；称呼是回答里点名的叫法。
 *
 * @returns `Map<QQ, { name: string, text: string }>`
 */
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

/** 「是谁」回答末尾可以带的装饰：一个 emoji 或一个颜文字，不发表情包。 */
const WHO_EMOJI = ['🥰', '✨', '🌷', '🫧', '🧸', '🍰', '🫶', '🥺']
const WHO_KAOMOJI = ['(˶ᵔ ᵕ ᵔ˶)', '(◍•ᴗ•◍)', '(๑•̀ㅂ•́)و✧', 'ヽ(•‿•)ノ', '(｡◕‿◕｡)', '(´｡• ᵕ •｡`)']

/** 五种开场，问的名字和称呼相同时换一套，免得写成「李哥是李哥」。 */
function whoPhrase(asked, call, redundant, index) {
  const different = [
    asked + '？' + call + '呀',
    '这不就是' + call + '嘛',
    '你说' + asked + '啊，' + call + '呀',
    asked + '是' + call + '呀',
    '问对人了，' + asked + '就是' + call,
  ]
  const same = [
    call + '呀',
    '这不就是' + call + '嘛',
    '你说' + call + '啊',
    call + '本人呀',
    '问对人了，' + call,
  ]
  const list = redundant ? same : different
  return list[index % list.length]
}

/**
 * 「XX 是谁」的带介绍回答（v0.34.29；v0.34.30 换开场、带装饰）：
 * `魔教教主？群友乙呀！打ow都打着魔了，天天骂队友但是依旧很爱玩 🥰`
 *
 * 五种开场按 `variant` 轮换（固定一句话开场会显得机械），
 * 八成再跟一个 emoji 或颜文字（只一个，不发表情包）。
 *
 * @param subject - 用户问的名字（`魔教教主`）
 * @param name - 记忆里给的称呼（`群友乙`）
 * @param intro - 一句话介绍
 * @param variant - 轮换序号（避免每次开场都一样）
 */
export function whoIntroAnswer(subject, name, intro, variant = 0) {
  const asked = String(subject ?? '').trim()
  const call = String(name ?? '').trim()
  const detail = String(intro ?? '').trim()
  const index = Math.abs(Math.trunc(Number(variant) || 0))
  const redundant = asked === '' || asked === call || asked.includes(call) || call.includes(asked)
  const head = whoPhrase(asked, call, redundant, index)
  // 介绍自带的句号先去掉：有装饰时以装饰收尾，没装饰再补句号。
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

/**
 * 「机器人」段里的一条声明。v0.34.1：**必须以 QQ 开头**才算数。
 *
 * 旧实现只把正文按 `;` 切开再取 `=` 前的数字，结果记忆归一化成一行后，
 * 「群内称呼：…（QQ 100000021）」「常说话的人：…（QQ 100000011）」里的 QQ
 * 全被当成机器人，群里几乎所有常说话的人都被误判，随后被「每群 10 分钟只理
 * 一次其他 bot」的节流吞掉消息。现在只认 `QQ=名字` / `QQ、QQ` 这种条目。
 */

/** 从「机器人」段里取有效声明：每条形如 `QQ=名字、名字` 或 `QQ、QQ`。 */
function botDeclarations(memoryText) {
  const body = memorySection(String(memoryText ?? ''), '机器人')
  const out = []
  if (body === '') return out
  for (const entry of body.split(/[;；]/u)) {
    const text = entry.trim()
    // 必须从 QQ 开始：一句话开头的段落（群内称呼 / 常说话的人 / 本群是…）直接跳过。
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

/**
 * 从群记忆读「机器人」名单（v0.32.8；v0.34.1 收紧）：`机器人：100000003、100000024；`。
 *
 * 名单里的 QQ 发言时，宿主只在她被点名 / @ 时接，且每群 10 分钟最多理一次。
 *
 * @returns `Set<string>`（QQ 字符串）
 */
export function parseBots(memoryText) {
  const result = new Set()
  for (const declaration of botDeclarations(memoryText)) {
    for (const qq of declaration.ids) result.add(qq)
  }
  return result
}

/**
 * 从群记忆读「机器人」的群名片 / 叫法（v0.33.4；v0.34.1 收紧）：
 * `机器人：100000024=示例机器人A、示例机器人B、李白；`。
 *
 * 群里有人对着这些名字说话时，也按「跟 bot 说话」处理，芋圆不插嘴。
 *
 * @returns `string[]`
 */
export function parseBotNames(memoryText) {
  const names = []
  for (const declaration of botDeclarations(memoryText)) {
    if (declaration.names === '') continue
    for (const item of declaration.names.split(/[、,，/]/u)) {
      // 名字后面可能跟补注（`洛月纹（鲸灵人设）`）或句子（`。不要…`），只留名字本体。
      const name = item.split(/[（(。.！!？?]/u)[0].trim()
      if (name.length < 2 || name.length > 16) continue
      if (!/[\u4e00-\u9fa5A-Za-z]/u.test(name)) continue
      if (!names.includes(name)) names.push(name)
    }
  }
  return names
}

/**
 * 从群记忆读「拉黑」名单（v0.33.2）：`拉黑：123456、789；`。
 *
 * 名单里的人发什么都没人理（问「是谁」也不答），重启后仍然生效。
 *
 * @returns `Set<string>`（QQ 字符串）
 */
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

/**
 * 从群记忆读「指定回复」表（v0.33.3）：`回谁：QQ=原话说；QQ=原话`。
 *
 * 有人问「我是谁」时，如果这个 QQ 有指定回复，就原样说出来（比如 mmp）。
 *
 * @returns `Map<QQ, string>`
 */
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

/** 语料文件路径。 */
export function quotesPath(projectDir, groupId) {
  return join(projectDir, RELAY_DIR_NAME, 'quotes', String(groupId) + '.txt')
}

/**
 * 单条原话归一化：压空白、限长度、排除链接 / 媒体占位 / 敏感话题 / 纯符号。
 * 不合格返回空串。
 */
export function normalizeQuote(text) {
  const value = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (value.length < LOTTERY_MIN_CHARS || value.length > LOTTERY_MAX_CHARS) return ''
  if (NOT_A_QUOTE_RE.test(value) || SENSITIVE_RE.test(value)) return ''
  if (!/[\u4e00-\u9fffA-Za-z0-9]/u.test(value)) return ''
  return value
}

/** 读语料（文件不存在返回空数组）。 */
export function readQuotes(projectDir, groupId) {
  try {
    const file = quotesPath(projectDir, groupId)
    if (!existsSync(file)) return []
    return readFileSync(file, 'utf8')
      .split('\n')
      .map(line => line.trim())
      .filter(line => line !== '')
  } catch {
    return []
  }
}

/** 追加一条原话；不合格或文件超限返回 false。 */
export function appendQuote(projectDir, groupId, text) {
  const value = normalizeQuote(text)
  if (value === '') return false
  const file = quotesPath(projectDir, groupId)
  try {
    if (existsSync(file) && statSync(file).size >= QUOTES_MAX_BYTES) return false
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, value + '\n', 'utf8')
    return true
  } catch {
    return false
  }
}

/**
 * 从语料里抽一句；`length > 0` 时只接受「正好 N 个字」的整句（不做截断）。
 *
 * @returns 抽到的原话，或空串（没素材）
 */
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
