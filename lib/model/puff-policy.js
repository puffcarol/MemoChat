import { validateOwEntry } from './ow-knowledge.js'
import { KAOMOJI_CATEGORIES } from './kaomoji.js'
// Local QQ chat policy: no computer tools; only preselected sticker images and guarded reads.
import { readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'

const stickerRoot = resolve(process.env.DSH_QQ_STICKER_DIR ?? './stickers').replace(/\\/g, '/').replace(/\/?$/, '/')
const defaults = [
  'demo_好吃.png',
  'demo_抱抱.png',
  'demo_摸摸.png',
  'demo_委屈.png',
  'demo_可爱微笑.png',
  'demo_开心.png',
  'demo_害羞.png',
  'demo_思考中.png',
  'demo_加油.png',
  'demo_赞.png',
  'demo_晚安.png',
  'demo_惊讶.png',
].map(name => stickerRoot + name)

function stickerCatalog() {
  try {
    const entries = JSON.parse(readFileSync(stickerRoot + 'index.json', 'utf8'))
    const paths = entries.map(entry => entry.file).filter(file => typeof file === 'string'
      && file.startsWith(stickerRoot) && !file.includes('..') && /\.(jpg|png|webp|gif)$/i.test(file))
    return paths.length > 0 ? paths : defaults
  } catch { return defaults }
}

export const PUFF_STICKERS = stickerCatalog()

/** 图库的紧凑视图：语义名 / 文件 / 原始顺序，全部常驻内存。 */
const STICKERS = PUFF_STICKERS.map((file, index) => ({
  name: file.slice(file.lastIndexOf('/') + 1).replace(/\.[^.]+$/, ''),
  file,
  index,
}))

/** 话题 → 表情名关键词。命中越具体，排序越靠前。 */
const STICKER_TOPICS = [
  [/吃|饿|饭|美食|外卖|奶茶|面包/, ['好吃', '开动', '面包', '张嘴']],
  [/睡|困|晚安|累|休息|躺|被窝/, ['晚安', '被窝', '惺忪', '没电', '放松', '睡']],
  [/谢谢|感谢|帮|拜托|麻烦/, ['谢谢', '指教', '抱抱', '爱心', '拜托', '请收下']],
  [/难过|哭|伤心|委屈|难受|emo|破防|焦虑|崩溃/, ['委屈', '流泪', '抱抱', '陪伴', '忍住', '受伤']],
  [/哈哈|笑|开心|高兴|好耶|爽/, ['嘿嘿', '嘻嘻', '哈哈', '开心', '撒花', '转圈', '笑']],
  [/气|烦|讨厌|兄弟|老弟|无语|服了/, ['气鼓鼓', '不服气', '翻白眼', '忍耐', '无语', '呸']],
  [/想你|喜欢|爱|宝宝|妈咪|贴贴/, ['心动', '喜欢', '比心', '害羞', '抱抱', '贴贴', '爱心']],
  [/震惊|惊讶|居然|真的假的|不会吧|吓一跳|纳尼/, ['惊讶', '疑问', '问号', '吓一跳', '纳尼', '我看到什么', '别过来', '呜哇']],
  [/早|早安|早上好/, ['早安']],
  [/加油|努力|干活|上班|加班|考试/, ['加油', '努力', '干活', '努力干活', '真正的强者']],
  [/可爱|萌|好看|喜欢/, ['可爱', '摸摸', '闪闪发光', '害羞']],
  [/抱歉|对不起|不好意思|原谅|我的错/, ['抱歉', '不好意思', '请多指教']],
  [/厉害|棒|牛|优秀|夸|赞/, ['你好棒', '赞', '闪闪发光', '觉得不错']],
  [/不懂|疑惑|什么意思|没看懂|问号|困惑/, ['疑惑', '思考中', '让我看看', '疑问', '什么纳尼']],
  [/买|钱|工资|穷|贵|投资/, ['买买买', '投资自己']],
  [/溜了|走了|先走|拜拜|下线/, ['溜了', '晚安']],
  [/已读|不回|装死/, ['已读', '有读等于没回']],
  [/抱抱|安慰|摸摸|陪你/, ['抱抱', '摸摸', '陪伴', '流泪陪伴', '我来帮你']],
  [/强者|撑住|坚持|硬撑/, ['真正的强者', '加油', '努力']],
]

/** 严肃话题：候选图只给安慰类，自动补图也直接跳过。 */
const SERIOUS_RE = /难过|伤心|哭|委屈|生病|医院|去世|葬礼|分手|自杀|抑郁|报警|急诊|抱歉|对不起|节哀|焦虑|崩溃|受伤|吵架|打架/u
const COMFORT_RE = /抱抱|摸摸|陪伴|流泪|委屈|抱歉|不好意思|请多指教|我来帮你/u
/** 没命中话题时只从这几张中性图里补，避免“有人吗”配一张“买买买”。 */
const NEUTRAL_RE = /可爱微笑|害羞|嘿嘿|嗯惊讶|思考中|让我看看|探头|偷偷看你|放松中|敬礼|加油|你好棒|请多指教|赞|早安|摸摸|我来了|觉得不错/u

function rankStickers(text) {
  const value = String(text ?? '')
  const ranked = STICKERS.map(entry => ({ ...entry, score: 0 }))
  for (const [pattern, words] of STICKER_TOPICS) {
    if (!pattern.test(value)) continue
    for (const entry of ranked) {
      entry.score += words.filter(word => entry.name.includes(word.trim())).length
    }
  }
  for (const entry of ranked) {
    const label = entry.name.slice(entry.name.indexOf('_') + 1)
    if (label.length >= 2 && value.includes(label)) entry.score += 3
  }
  return ranked.sort((a, b) => b.score - a.score || a.index - b.index)
}

function shuffle(list, random) {
  const out = list.slice()
  for (let index = out.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1))
    const value = out[index]
    out[index] = out[swap]
    out[swap] = value
  }
  return out
}

/**
 * 每轮给模型的候选表情（最多 8 个，只给名字）。
 *
 * 有明确话题时按匹配度取前几个；没匹配时随机补足，避免永远只看到同一批图。
 */
export function puffStickerNote(messages, { random = Math.random, recent = [] } = {}) {
  const text = (Array.isArray(messages) ? messages : []).map(m => String(m?.text ?? '')).join(' ')
  const ranked = rankStickers(text).filter(e => !recent.includes(e.file))
  const pool = SERIOUS_RE.test(text) ? ranked.filter(e => COMFORT_RE.test(e.name))
    : ranked.some(e => e.score > 0) ? ranked.filter(e => e.score > 0) : ranked.filter(e => NEUTRAL_RE.test(e.name))
  const picked = shuffle(pool, random).slice(0, 4)
  return '本轮可用表情（可选一张，需贴合内容）：' + picked.map(e => e.name).join('、')
}

export function isPuffStickerRelevant(file, messages, replyText = '') {
  const text = [...messages.map(m => String(m?.text ?? '')), replyText].join(' ')
  const entry = rankStickers(text).find(e => e.file === file)
  if (!entry) return false
  if (SERIOUS_RE.test(text)) return COMFORT_RE.test(entry.name)
  return entry.score > 0 || NEUTRAL_RE.test(entry.name)
}

/** 出向表情默认间隔8分钟；可通过 `DSH_QQ_FAST_STICKER_GROUPS` 为指定群配置为6分钟。 */
export const PUFF_STICKER_MIN_INTERVAL_MS = 8 * 60 * 1000
const FAST_STICKER_GROUPS = new Set(
  String(process.env.DSH_QQ_FAST_STICKER_GROUPS ?? '').split(',').map(s => s.trim()).filter(Boolean)
)

/**
 * 表情节流器（按群）：`ready()` 判断能不能发，`mark()` 在真正发出去之后记时间。
 *
 * @param now - 时间源（单测可注入）
 * @param minIntervalMs - 最小间隔，默认 {@link PUFF_STICKER_MIN_INTERVAL_MS}
 */
export function createPuffStickerGate(now = Date.now, minIntervalMs = PUFF_STICKER_MIN_INTERVAL_MS) {
  const lastAt = new Map()
  return {
    ready(groupId) {
      const last = lastAt.get(String(groupId)) ?? 0
      const envFast = new Set(String(process.env.DSH_QQ_FAST_STICKER_GROUPS ?? '').split(',').map(s => s.trim()).filter(Boolean))
      const interval = (FAST_STICKER_GROUPS.has(String(groupId)) || envFast.has(String(groupId))) && minIntervalMs === PUFF_STICKER_MIN_INTERVAL_MS
        ? 6 * 60 * 1000 : minIntervalMs
      return (Number(now()) || 0) - last >= interval
    },
    mark(groupId) {
      lastAt.set(String(groupId), Number(now()) || 0)
    },
  }
}

/* ---------------- 冒犯拉黑（v0.29.6）：回复末尾 [[拉黑:名字]]，宿主静默 1 小时 ---------------- */

/** 拉黑静默时长：1 小时。 */
export const PUFF_BLOCK_MS = 60 * 60 * 1000

/**
 * 解析模型回复里的拉黑标记：`[[拉黑:张三]]`（全角冒号也认）、`[[拉黑]]`。
 * 标记不会发给群友；返回 `{ text, target }`，target 为 null 表示没有标记。
 */
export function splitPuffBlockMarker(value) {
  let target = null
  const text = String(value ?? '').replace(/\[\[拉黑(?::|：)?([^\]\r\n]*)\]\]/gu, (_, name) => {
    if (target === null) target = String(name ?? '').trim()
    return ''
  }).trim()
  return { text, target }
}

/**
 * 按群名片 / 昵称在本批消息里找人（先精确、再包含）；找不到退化为最后一条的发送者。
 * 返回 QQ 号字符串，空串表示没人可拉黑。
 */
export function pickBlockedUser(messages, target) {
  const list = Array.isArray(messages) ? messages : []
  const name = String(target ?? '').trim()
  if (name !== '') {
    const exact = list.find(message => {
      const card = String(message?.card ?? '').trim()
      const nick = String(message?.nickname ?? '').trim()
      return card === name || nick === name
    })
    if (exact !== undefined) return String(exact.userId ?? '')
    const loose = list.find(message => {
      const card = String(message?.card ?? '').trim()
      const nick = String(message?.nickname ?? '').trim()
      return (card !== '' && card.includes(name)) || (nick !== '' && nick.includes(name))
    })
    if (loose !== undefined) return String(loose.userId ?? '')
  }
  const last = list.length > 0 ? list[list.length - 1] : null
  return String(last?.userId ?? '')
}

/**
 * 模型输出末尾的 [[表情:名字]] → 文本 + 固定文件；未知名字只去掉标记，不发图。
 */
export function splitPuffReply(value) {
  let image = null
  const text = String(value).replace(/\[\[表情:([^\]\r\n]+)\]\]/g, (_, name) => {
    if (!image) image = PUFF_STICKERS.find(file => file.slice(file.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '') === name.trim()) ?? null
    return ''
  }).trim()
  return { text, image }
}

/**
 * 宿主兜底选图：模型没写表情标记时，偶尔按当前话题自动补一张。
 *
 * 只发给白名单里的固定文件；安慰 / 严肃话题不发搞笑图。`recent` 是最近发过的文件，
 * 用于避免连续重复。返回文件路径或 null。
 */
export function pickPuffSticker(messages, replyText, { recent = [], random = Math.random } = {}) {
  const text = [...(Array.isArray(messages) ? messages : []).map(message => String(message?.text ?? '')), String(replyText ?? '')].join(' ')
  if (SERIOUS_RE.test(text)) return null
  const ranked = rankStickers(text)
  const best = ranked[0]
  if (!best || best.score <= 0) return null
  const chance = 0.32
  if (random() >= chance) return null
  const neutral = STICKERS.filter(entry => NEUTRAL_RE.test(entry.name))
  const pool = best.score > 0
    ? ranked.filter(entry => entry.score > 0)
    : (neutral.length > 0 ? neutral : STICKERS)
  const fresh = pool.filter(entry => !recent.includes(entry.file))
  if (fresh.length === 0) return null
  return fresh[Math.floor(random() * fresh.length)].file
}

/* ---------------- 联网（v0.27.0）：只放行 web_search / web_fetch，且有护栏 ---------------- */

/** 联网调用额度：每会话（=每群）存量 6 次，用完后每 2 分钟回 1 次（长期约 30 次/小时）。 */
export const PUFF_WEB_MAX_CALLS = 6
export const PUFF_WEB_REFILL_MS = 2 * 60 * 1000

/* ---------------- 接话额度（v0.34.40 全部删除）：喊她就回，没有每小时 / 每天上限 ---------------- */

/** 联网（搜索 + 打开网页 + OW 自动读源）：每 5 分钟最多 2 次。 */
export const PUFF_WEB_LIMIT_CALLS = 2
export const PUFF_WEB_LIMIT_WINDOW_MS = 5 * 60 * 1000
/** 识图：每 5 分钟最多 2 张。 */
export const PUFF_IMAGE_LIMIT_CALLS = 2
export const PUFF_IMAGE_LIMIT_WINDOW_MS = 5 * 60 * 1000

const BEIJING_FORMAT = (() => {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', hourCycle: 'h23', weekday: 'short',
    })
  } catch {
    // 极简 runtime 没有完整 ICU 时退回固定 UTC+8，别让插件在加载阶段崩掉。
    return null
  }
})()

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** 北京时间的年/月/日/小时/星期；每天的接话上限按北京时间跨天重置，避免主机时区影响。 */
export function puffBeijingParts(ms = Date.now()) {
  const date = new Date(Number(ms) || 0)
  if (BEIJING_FORMAT !== null) {
    const parts = BEIJING_FORMAT.formatToParts(date)
    const value = type => parts.find(part => part.type === type)?.value ?? ''
    return {
      year: Number(value('year')),
      month: Number(value('month')),
      day: Number(value('day')),
      hour: Number(value('hour')),
      weekday: value('weekday'),
    }
  }
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000)
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    weekday: WEEKDAYS[shifted.getUTCDay()],
  }
}

const PRIVATE_PREFIX_RE = /^(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/u
const PRIVATE_EXACT = new Set(['localhost', '::1', '::', '0.0.0.0'])

/** 内网 / 本机 / 链路本地地址（SSRF 护栏）。 */
export function isPrivateHost(host) {
  const value = String(host ?? '').trim().toLowerCase().replace(/^\[|\]$/gu, '')
  if (value === '') return true
  if (PRIVATE_EXACT.has(value)) return true
  if (value.endsWith('.local')) return true
  return PRIVATE_PREFIX_RE.test(value)
}

/**
 * 联网工具参数校验：`null` = 不是联网工具；`''` = 放行；其他字符串 = 拒绝理由。
 *
 * 只允许 `web_search({ queries })` 与 `web_fetch({ url })`，其余参数一律拒绝；
 * 网址只收 http/https，且不允许指向内网 / 本机。
 */
export function checkPuffWebCall(exec) {
  const name = exec?.name
  if (name !== 'web_search' && name !== 'web_fetch') return null
  const args = exec?.arguments
  if (args === null || typeof args !== 'object') return '参数不合法'
  if (name === 'web_search') {
    const keys = Object.keys(args)
    if (keys.some(key => key !== 'queries')) return '搜索只接受 queries 参数'
    const queries = args.queries
    if (!Array.isArray(queries) || queries.length === 0 || queries.length > 3) return '一次最多搜 3 个关键词'
    if (queries.some(q => typeof q !== 'string' || q.trim() === '' || q.length > 120)) return '搜索词不合法'
    return ''
  }
  const keys = Object.keys(args)
  if (keys.some(key => key !== 'url')) return '打开网页只接受 url 参数'
  const url = typeof args.url === 'string' ? args.url.trim() : ''
  if (url === '' || url.length > 500) return '网址不合法'
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return '网址不合法'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '只能打开 http/https 网页'
  if (isPrivateHost(parsed.hostname)) return '不能访问内网或本机地址'
  return ''
}

/** 联网额度（令牌桶）；`take()` 返回是否还有额度。 */
export function createPuffWebQuota(now = Date.now, maxCalls = PUFF_WEB_MAX_CALLS, refillMs = PUFF_WEB_REFILL_MS) {
  let tokens = maxCalls
  let last = Number(now()) || 0
  return () => {
    const current = Number(now()) || 0
    if (current > last) {
      const steps = Math.floor((current - last) / refillMs)
      if (steps > 0) {
        tokens = Math.min(maxCalls, tokens + steps)
        last += steps * refillMs
      }
    }
    if (tokens <= 0) return false
    tokens -= 1
    return true
  }
}

/** 滑动窗口额度（窗口内最多 maxCalls 次，超了要等最早一次滑出）；`take()` 返回是否还有额度。 */
export function createPuffWebLimiter(now = Date.now, maxCalls = PUFF_WEB_MAX_CALLS, windowMs = 10 * 60 * 1000) {
  const calls = []
  return () => {
    const current = Number(now()) || 0
    while (calls.length > 0 && current - calls[0] >= windowMs) calls.shift()
    if (calls.length >= maxCalls) return false
    calls.push(current)
    return true
  }
}

/* ---------------- 读图（v0.29.0）：只允许本群 media 目录里的图片 ---------------- */

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|bmp)$/iu

/**
 * `read_image` 的参数与路径校验：只收 `file_path` / `path`，必须是本群
 * `<项目>/.qq-relay/media/<群号>/` 下的图片，挡住 `..` 与绝对路径越界。
 *
 * @returns `''`（放行）或拒绝理由
 */
export function checkPuffImageRead(exec, { projectDir = '', groupId = '' } = {}) {
  const args = exec?.arguments
  if (args === null || typeof args !== 'object') return '参数不合法'
  if (Object.keys(args).some(key => key !== 'file_path' && key !== 'path')) return '看图只接受 file_path 参数'
  const raw = typeof args.file_path === 'string' ? args.file_path : (typeof args.path === 'string' ? args.path : '')
  const value = raw.trim()
  if (value === '' || value.length > 400) return '图片路径不合法'
  if (!IMAGE_EXT_RE.test(value)) return '只能看图片文件'
  if (typeof projectDir !== 'string' || projectDir === '' || String(groupId) === '') return '当前会话没有图片目录'
  const root = resolve(projectDir, '.qq-relay', 'media', String(groupId))
  const prefix = root.endsWith(sep) ? root : root + sep
  const target = resolve(projectDir, value)
  if (target !== root && !target.startsWith(prefix)) return '只能看本群聊天里的图片'
  return ''
}

export function puffToolDenial(exec, options = {}) {
  if (exec?.name === 'ow_remember') {
    try {
      if (Object.hasOwn(exec.arguments ?? {}, 'checkedAt')) return '核验时间由系统生成'
      validateOwEntry(exec.arguments)
      return undefined
    } catch (error) { return error.message }
  }
  // v0.34.50：跨群读聊天记录（只读、权限由 relay 的 crossGroupRead 再校验一层）。
  if (exec?.name === 'qq_group_chat') {
    const args = exec.arguments
    const allowedKeys = ['groupId', 'query', 'days', 'limit', 'offset']
    if (args === null || typeof args !== 'object') return '读群记录只接受 groupId / query / days / limit / offset'
    if (Object.keys(args).some(key => !allowedKeys.includes(key))) return '读群记录只接受 groupId / query / days / limit / offset'
    return undefined
  }
  const web = checkPuffWebCall(exec)
  if (web !== null) return web === '' ? undefined : web
  if (exec?.name === 'read_image') {
    const check = checkPuffImageRead(exec, options)
    return check === '' ? undefined : check
  }
  if (exec.name !== 'qq_send') return '泡芙仅可聊天、发送预选表情、查公开网页和看本群图片，禁止操作电脑或使用其他工具'
  const args = exec.arguments
  if (!args || Object.keys(args).some(key => !['groupId', 'images'].includes(key))) return '只允许发送预选表情'
  const allowedGroupId = options.allowedGroupId ?? options.groupId
  if (args.groupId !== undefined && (allowedGroupId === undefined || String(args.groupId) !== String(allowedGroupId))) return '不允许发送到其他群'
  if (!Array.isArray(args.images) || args.images.length !== 1 || !PUFF_STICKERS.includes(args.images[0])) return '只允许一张预选表情'
}

/**
 * 名字触发（v0.29.5；v0.32.1 加「圆子 / 元宝 / 圆宝」）：当前名「芋圆」（含「小芋圆」），
 * 昵称「圆圆」「圈圈」「圆子」「元宝」「圆宝」；旧名「小泡芙 / 泡芙」继续认，免得老群友喊旧名没人应。
 *
 * 「圆圆」排除形容词用法（圆圆的 / 圆得 / 满满 / 圆滚滚），「圈圈」本身很少撞词；
 * 明确 @ 别人时 `isPuffCall()` 仍返回 false（mentionsOthers）；但 relay 侧 v0.34.38 起
 * 用忽略 mentionsOthers 的 `addressedByName` 判定——正文点名她就算找她，不会因为同一条里
 * 还 @ 了别人被整条吞掉。
 */
const PUFF_NAME_RE = /小?芋圆|圆子|圆宝|元宝|小泡芙|泡芙(?!鹅)|圆圆(?!的|地|得|满|滚)|圈圈/u

export function isPuffCall(event) {
  return event.mentionsOthers !== true && PUFF_NAME_RE.test(String(event.text ?? ''))
}

/** 单独判断一个名字是不是「芋圆 / 圆圆 / 元宝…」这类 bot 名字（v0.32.6：名片撞名时补 QQ）。 */
export function isPuffName(text) {
  return PUFF_NAME_RE.test(String(text ?? '').trim())
}

/**
 * 别人用「她」指代泡芙：只在泡芙刚说过话的语境里用，避免把别人的「她」都抢过来。
 * 覆盖「她怎么不说话」「她今天好安静」「她人呢」这类明显在等泡芙开口的话。
 */
export function isPuffAboutHerText(text) {
  const value = String(text ?? '').trim().replace(/\s+/gu, ' ')
  if (value === '' || value.length > 80) return false
  if (!/^(?:她|小泡芙她|你家泡芙|这只泡芙)/u.test(value)) return false
  return /[?？]|怎么|在吗|在不在|人呢|干嘛|是不是|为什么|咋|为何|安静|不说话|没声|觉得|看看|又(?:不|怎么|在|没)|还(?:不|没|在|怎么)/u.test(value)
}

/** 纯收尾 / 应答：这类消息不接，避免每条都追问。 */
const CLOSING_RE = /^(?:行|行吧|行行行|好|好的|好吧|好滴|好嘞|成|中|嗯+|哦+|噢|ok|okay|收到|知道了|没事|没事没事|算了|可以|可以可以|不用了|哈哈+|hhh+|笑死|睡了|去睡了|晚安|拜拜|拜拜了|88|再见|谢了|谢谢|不聊了|回头聊|下次聊|先这样|我(?:先)?(?:去)?(?:吃饭|睡|忙|上课|上班|洗澡|出门|下线|下了)(?:了|啦)?)[。.!！?？~～…\s]*$/iu

export function isPuffClosing(text) {
  const value = String(text ?? '').trim().replace(/\s+/gu, ' ')
  return value === '' || CLOSING_RE.test(value)
}

const FOLLOWUP_CUE_RE = /[?？]|真的假的|真假|是吗|是吧|为啥|为什么|怎么说|怎么讲|然后呢|展开|我不信|你猜|继续|还有呢|什么意思|谁|哪|怎么|多久|几个|能不能|要不要/iu

/** 是否像「接着上一句继续聊」，而不是收尾或换话题。 */
export function isPuffFollowUpText(text) {
  const value = String(text ?? '').trim().replace(/\s+/gu, ' ')
  if (value === '' || value.length > 120 || isPuffClosing(value)) return false
  return FOLLOWUP_CUE_RE.test(value) || value.length >= 6
}

/** 她刚回完话后的追问窗口（v0.34.21：90 秒缩短为 60 秒；v0.34.49：收到 40 秒）。 */
export const PUFF_FOLLOW_UP_MS = 40 * 1000

/* ---------------- 亲缘关系问句（v0.31.1；v0.31.2 妈妈除外） ---------------- */

/**
 * 父系 / 其他亲属称谓（v0.31.2 起不再包含妈妈）：`你 + 称谓` 出现在问句里就整条不接，
 * 避免她被钓着乱认亲戚。妈妈是设定里的主人（群主），不算冒犯，走 `isMotherQuestion`。
 */
const KIN_WORDS = '爹|爸|父亲|亲爸|父母|爸妈|爹妈|奶奶|爷爷|姥姥|姥爷|外婆|外公|祖父|祖母|哥哥|姐姐|弟弟|妹妹|儿子|女儿|老公|老婆|丈夫|妻子|全家|家人|家里|家|祖宗|祖上|亲戚'
const KIN_TARGET_RE = new RegExp('(?:你|您)(?:的|家|们)?(?:' + KIN_WORDS + ')', 'u')
const KIN_QUESTION_RE = /谁|什么|啥|哪|吗|呢|几|多少|咋|怎么|[?？]/u

/**
 * 亲缘关系问句（v0.31.1）：`你爹是谁` / `你爷爷叫什么` 之类。
 *
 * 命中后宿主整条不接：既不进「谁-问句」随机点名（否则会真点一个群友当她爸），
 * 也不转给模型、不发表情。只挡问句——单纯骂「你爸」仍走原有的冒犯 / 拉黑流程。
 */
export function isKinQuestion(text) {
  const value = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 80) return false
  if (!KIN_TARGET_RE.test(value)) return false
  return KIN_QUESTION_RE.test(value)
}

/* ---------------- 亲属「是谁」问句（v0.32.7；v0.34.40 昵称不误判）：这么说不礼貌 ---------------- */

const KIN_REL_WORDS = '爸爸|妈妈|爹|爸|父亲|母亲|儿子|女儿|孙子|孙女|爷爷|奶奶|姥姥|姥爷|外公|外婆|哥哥|姐姐|弟弟|妹妹|老公|老婆|丈夫|妻子|祖宗'
const KIN_REL_RE = new RegExp('(?:' + KIN_REL_WORDS + ')', 'gu')
const KIN_WHO_NEAR_RE = /是谁|是哪个|是哪位|谁啊|谁是/u
const KIN_SELF_RE = /(?:你|您)(?:的|家|们)?(?:爸爸|妈妈|爹|爸|父亲|母亲|儿子|女儿|爷爷|奶奶|姥姥|姥爷|外公|外婆|哥哥|姐姐|弟弟|妹妹|老公|老婆|祖宗)/u

/**
 * 亲属词前面紧挨着这些字时，才算「某人的亲属」；紧挨着别的汉字（`莫哥哥` / `吃奶奶`）
 * 说明它只是昵称的一部分，不是亲属称谓（v0.34.40）。
 */
const KIN_BINDER_CHARS = new Set('我你您他她它咱的们家这那哪谁是个位叫当给和与对把被让有没也还就才都'.split(''))

function isCjkIdeograph(char) {
  return /^[\u4e00-\u9fff]$/u.test(String(char ?? ''))
}

/**
 * 「我儿子是谁 / xx 爸爸是谁」这类拿别人亲属起哄的问句（v0.32.7）。
 *
 * 问 bot 自己的亲属（`你爹是谁` / `你妈妈是谁`）由前面的规则处理，这里不接。
 * v0.34.40：`莫哥哥是谁` / `吃奶奶是谁` 里的亲属词只是昵称的一部分——亲属词前面
 * 紧挨着名字汉字（不在绑定字表里）时跳过，不再回「这么说不礼貌吧」。
 */
export function isKinWhoQuestion(text) {
  const value = String(text ?? '').replace(/@[^\s]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 60) return false
  if (KIN_SELF_RE.test(value)) return false
  for (const match of value.matchAll(KIN_REL_RE)) {
    const before = value[match.index - 1] ?? ''
    if (isCjkIdeograph(before) && !KIN_BINDER_CHARS.has(before)) continue
    const from = Math.max(0, match.index - 8)
    const to = Math.min(value.length, match.index + match[0].length + 8)
    if (KIN_WHO_NEAR_RE.test(value.slice(from, to))) return true
  }
  return false
}

/** 问妈妈（v0.31.2）：`你妈妈是谁` / `你妈咪叫什么`——不是冒犯，宿主照常答「是群主」。 */
const MOTHER_RE = /(?:你|您)(?:的|家)?(?:妈妈|妈咪|母亲|亲妈|妈)/u
const MOTHER_QUESTION_RE = /谁|什么|啥|哪|叫什么|哪位|[?？]/u
/** 「你妈的…」是骂人话（不是问妈妈），保留给冒犯流程。 */
const MOTHER_CURSE_RE = /你妈的/u

export function isMotherQuestion(text) {
  const value = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 80) return false
  if (MOTHER_CURSE_RE.test(value)) return false
  if (!MOTHER_RE.test(value)) return false
  return MOTHER_QUESTION_RE.test(value)
}

/* ---------------- 问妈妈的分支（v0.34.32）：问名字 / 问种类分开答 ---------------- */

/**
 * `你妈妈是什么生物` 问的是种类，`你妈妈是谁` 问的是名字——v0.31.2 的「是群主」是给后者写的，
 * 前者照抄就成了答非所问。这里先按问法分两支，名字那支沿用原文案。
 */
const MOTHER_WHAT_RE = /什么生物|啥生物|哪种生物|什么物种|啥物种|什么动物|啥动物|什么东西|啥东西|是什么|是啥|什么样|哪种/u

/**
 * @returns {'who'|'what'|'other'} 不是问妈妈的一律 `other`（宿主照旧把消息交回后面的规则）；
 * 是问妈妈但没命中「问种类」的，算 `who`，沿用 v0.31.2 的「是群主」。
 */
export function motherQuestionKind(text) {
  if (isMotherQuestion(text) !== true) return 'other'
  const value = String(text ?? '').replace(/\s+/gu, ' ').trim()
  return MOTHER_WHAT_RE.test(value) ? 'what' : 'who'
}

/* ---------------- 人设 / 设定问句（v0.33.6）：只说「你猜」 ---------------- */

const PERSONA_WORD = '人设|设定|提示词|系统提示词|规则'
const PERSONA_NAME = '芋圆|小芋圆|圆圆|圈圈|圆子|元宝|圆宝|泡芙'

/** 「你的人设 / 你的设定 / 你是什么人设」：人设词必须紧跟在「你 / 芋圆」后面，避免误伤游戏设定。 */
const PERSONA_SELF_LINK_RE = new RegExp(
  '(?:你|您)(?:到底|究竟)?(?:是|有|的)?(?:什么|啥|哪种|怎样|怎么样|哪样)?(?:' + PERSONA_WORD + ')'
  + '|(?:' + PERSONA_NAME + ')(?:到底|究竟)?(?:是|的)?(?:什么|啥|哪种|怎样|怎么样)?(?:人设|设定)',
  'u',
)

/** 「说说你的设定 / 谁给你写的提示词」：请求式问法不一定带疑问词。 */
const PERSONA_REQUEST_RE = new RegExp(
  '(?:说说|讲讲|介绍|描述|复述|展示|看看|发一下|给我看)(?:一下)?(?:你的|你自己的|芋圆的)?(?:' + PERSONA_WORD + ')'
  + '|(?:谁|什么人)(?:给你|帮你|替你|为你)(?:写|做|设|配|定|弄)的?(?:' + PERSONA_WORD + ')',
  'u',
)

/** 问句 / 请求线索：光说「你的人设好可爱」不算问，不接。 */
const PERSONA_ASK_RE = /[?？]|什么|啥|谁|怎么|怎样|如何|哪|哪些|多少|多长|是不是|有没有|说说|讲讲|介绍|描述|复述|展示|看看|发我|给我看|来源|哪来|(?:呢|吗)[。.!！~～…]*$/u

/** 「芋圆 人设」「设定呢」这类只剩一个词的追问。 */
const PERSONA_BARE_RE = new RegExp(
  '^(?:(?:' + PERSONA_NAME + ')[，,、！!？?。~～\\s]*)?(?:' + PERSONA_WORD + ')(?:呢|啊|呀|吗|[?？])?$',
  'u',
)

/**
 * 人设 / 设定问句（v0.33.6）：`你是什么人设` / `你的设定是什么` / `谁给你写的提示词`。
 *
 * 宿主命中后只回「你猜」，不把设定交给模型展开；`芋圆 这个游戏的设定是什么` 这类
 * 问游戏设定的句子不会被当成问她本人（人设词没有紧跟在「你 / 芋圆」后面）。
 */
export function isPersonaQuestion(text) {
  const value = String(text ?? '').replace(/@[^\s]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 80) return false
  if (PERSONA_BARE_RE.test(value) || PERSONA_REQUEST_RE.test(value)) return true
  return PERSONA_SELF_LINK_RE.test(value) && PERSONA_ASK_RE.test(value)
}

/** 主动接话打分：疑问 / 打招呼权重高，熟悉话题权重低；0 = 不接。 */
export function puffJoinScore(text) {
  const value = String(text ?? '').trim().replace(/\s+/gu, ' ')
  if (value.length < 3 || value.length > 120 || isPuffClosing(value)) return 0
  let score = 0
  if (/[?？]|(?:吗|呢|么)[。.!！~～…]*$/u.test(value)) score += 2
  if (/怎么|为什么|为啥|什么|谁|哪|有没有|是不是|能不能|要不要|多少/u.test(value)) score += 2
  if (/^(?:在吗|有人吗|大家好|早上好|早安|中午好|晚上好|晚安|哈喽|hello|hi)(?:$|[\s，。！？!?~～])/iu.test(value)) score += 2
  if (/吃|饿|饭|外卖|奶茶|睡|困|累|上班|下班|加班|摸鱼|游戏|猫|狗|表情包|可爱|自嘲|吉伊|小八|离谱|绝了|好家伙|笑死|破防|无语|服了/u.test(value)) score += 1
  if (/[?？].*[?？]/u.test(value)) score += 1
  return score
}

/**
 * 低频主动接话：每群约 10 分钟最多一次；她刚说过话、群里太冷清、或只是收尾时不接。
 * 概率随分值上升，但最高也只有三成，避免变成抢话机器。
 */
export function shouldPuffJoin({ text, now = 0, lastBotSpeakAt = 0, lastJoinAt = 0, recentCount = 0, random = Math.random }) {
  const score = puffJoinScore(text)
  if (score <= 0) return false
  const current = Number(now) || 0
  if (current - (Number(lastJoinAt) || 0) < 10 * 60 * 1000) return false
  if (current - (Number(lastBotSpeakAt) || 0) < 4 * 60 * 1000) return false
  if ((Number(recentCount) || 0) < 3) return false
  const probability = score >= 3 ? 0.3 : score >= 2 ? 0.2 : 0.08
  return random() < probability
}

/** 空闲（DeepSeek 优惠）时段主动接话上限：每群冷却 15 分钟、刚发过言间隔 5 分钟、每小时最多 3 次、每天最多 10 次。 */
export const OFFPEAK_JOIN_COOLDOWN_MS = 15 * 60 * 1000
export const OFFPEAK_JOIN_AFTER_SPEAK_MS = 5 * 60 * 1000
export const OFFPEAK_JOIN_HOURLY_CAP = 3
export const OFFPEAK_JOIN_DAILY_CAP = 10
export const OFFPEAK_JOIN_MIN_RECENT = 2
/** 主动搭话后收到负面反馈时的额外退避时长（30 分钟）与判定窗口（2 分钟）。 */
export const OFFPEAK_JOIN_BACKOFF_MS = 30 * 60 * 1000
export const OFFPEAK_JOIN_FEEDBACK_WINDOW_MS = 2 * 60 * 1000
/** 主动搭话发送端硬字数上限：像真人群友随口插一句，避免长篇科普或客服腔。 */
export const PUFF_JOIN_REPLY_MAX = 35

const JOIN_NEGATIVE_RE = /^(?:闭嘴|闭麦|别说话|别插嘴|别吵|别烦|吵死了|好烦|真烦|烦死了|滚|滚蛋|关你啥事|关你屁事|要你管|少管闲事|多嘴|闭上嘴|安静点|别回我|不用你回)[。.!！?？~～…\s]*$/u

/** 主动插话后对方是否表达了明显烦躁/打断（用于触发额外退避）。 */
export function isJoinNegativeFeedback(text) {
  const value = String(text ?? '').trim().replace(/\s+/gu, '')
  if (value === '' || value.length > 20) return false
  return JOIN_NEGATIVE_RE.test(value)
}

/**
 * 每群空闲时段主动接话预算（内存记账，按北京时间自然日清零）。
 *
 * `canJoin(groupId, at)` 只读判定是否在冷却 / 退避 / 小时上限 / 日上限内；
 * `record(groupId, at)` 在确认触发主动接话后记一次；
 * `backoff(groupId, durationMs, at)` 在收到负面反馈时拉长静默。
 */
export function createOffpeakJoinBudget({
  now = Date.now,
  cooldownMs = OFFPEAK_JOIN_COOLDOWN_MS,
  hourlyCap = OFFPEAK_JOIN_HOURLY_CAP,
  dailyCap = OFFPEAK_JOIN_DAILY_CAP,
} = {}) {
  const groups = new Map()
  function dayKey(ms) {
    const p = puffBeijingParts(ms)
    return String(p.year) + '-' + String(p.month).padStart(2, '0') + '-' + String(p.day).padStart(2, '0')
  }
  function stateOf(groupId, current) {
    const key = String(groupId)
    const today = dayKey(current)
    let entry = groups.get(key)
    if (!entry) {
      entry = { lastAt: 0, backoffUntil: 0, recent: [], day: today, dailyCount: 0 }
      groups.set(key, entry)
    }
    if (entry.day !== today) {
      entry.day = today
      entry.dailyCount = 0
    }
    entry.recent = entry.recent.filter(ts => current - ts < 60 * 60 * 1000 && ts <= current)
    return entry
  }
  return {
    canJoin(groupId, at = now()) {
      const current = Number(at) || 0
      const entry = stateOf(groupId, current)
      if (entry.backoffUntil > current) return false
      if (entry.lastAt > 0 && current - entry.lastAt < cooldownMs) return false
      if (entry.recent.length >= hourlyCap) return false
      if (entry.dailyCount >= dailyCap) return false
      return true
    },
    record(groupId, at = now()) {
      const current = Number(at) || 0
      const entry = stateOf(groupId, current)
      entry.lastAt = current
      entry.recent.push(current)
      entry.dailyCount += 1
    },
    backoff(groupId, durationMs = OFFPEAK_JOIN_BACKOFF_MS, at = now()) {
      const current = Number(at) || 0
      const entry = stateOf(groupId, current)
      entry.backoffUntil = Math.max(entry.backoffUntil, current + Math.max(0, Number(durationMs) || 0))
    },
    lastJoinAt(groupId) {
      return groups.get(String(groupId))?.lastAt ?? 0
    },
    stats(groupId, at = now()) {
      const current = Number(at) || 0
      const entry = stateOf(groupId, current)
      return { lastAt: entry.lastAt, backoffUntil: entry.backoffUntil, hourlyCount: entry.recent.length, dailyCount: entry.dailyCount }
    },
    clear() {
      groups.clear()
    },
  }
}

/**
 * DeepSeek 空闲（优惠）时段活跃接话判定：
 * 只在话题有聊头、群里有人聊、距上次发言满 3 分钟且未超冷却/小时/日上限时按概率接话。
 */
export function shouldOffpeakJoin({
  text,
  groupId,
  now = Date.now(),
  lastBotSpeakAt = 0,
  recentCount = 0,
  budget = null,
  afterSpeakMs = OFFPEAK_JOIN_AFTER_SPEAK_MS,
  minRecent = OFFPEAK_JOIN_MIN_RECENT,
  random = Math.random,
} = {}) {
  const score = puffJoinScore(text)
  if (score <= 0) return false
  const current = Number(now) || 0
  if (lastBotSpeakAt > 0 && current - (Number(lastBotSpeakAt) || 0) < afterSpeakMs) return false
  if ((Number(recentCount) || 0) < minRecent) return false
  if (budget !== null && typeof budget.canJoin === 'function' && !budget.canJoin(groupId, current)) return false
  const probability = score >= 3 ? 0.45 : score >= 2 ? 0.3 : 0.15
  if (random() >= probability) return false
  if (budget !== null && typeof budget.record === 'function') budget.record(groupId, current)
  return true
}

export function createPuffLimiter(now = Date.now) {
  const times = new Map()
  return groupId => {
    const current = now()
    const key = String(groupId)
    const recent = (times.get(key) ?? []).filter(time => current - time < 60000)
    times.set(key, recent)
    if (recent.length >= 12) return false
    recent.push(current)
    return true
  }
}

/**
 * 出向来源清理（v0.34.4）：群聊回复不附来源链接 / 来源列表，网上查到的也不附。
 *
 * 只在出向文字上执行：去掉 `来源：…` / `参考资料：…` 行、括号内的来源说明，以及剩余 URL。
 */
export function stripReplySources(value) {
  let text = String(value ?? '')
  // 行首或句中的「来源 / 参考 / 出处：…」整段（含 Markdown 列表前缀与「（实际读取）」这类括号）。
  text = text.replace(/(^|[\s。；;！!？?，,])(?:来源|资料来源|参考(?:资料|文献)?|出处|References?|Sources?)(?:（[^）]*）|\([^)]*\))?\s*[:：][^\n。]*/gimu, '$1')
  // 方括号 / 圆括号里单独写的来源，例如「（来源：OW Wiki）」「[来源：https://…]」。
  text = text.replace(/[（(【\[]\s*(?:来源|资料来源|参考(?:资料|文献)?|出处|References?|Sources?)\s*[:：][\s\S]*?[）)】\]]/giu, '')
  // Markdown 链接整个去掉（连标签），不留下「[OW Wiki]()」。
  text = text.replace(/\[[^\]\n]*\]\(\s*https?:\/\/[^)\n]*\)/giu, '')
  // 「来源 https://…」没有冒号时，连来源词一起删，避免只剩一个“来源”。
  text = text.replace(/([，,。；;！!？?\s])(?:来源|资料来源|参考(?:资料|文献)?|出处|References?|Sources?)\s*(?:[:：]\s*)?https?:\/\/[^\s<>"'）)】\]]+/giu, '$1')
  // 兜底：不留下任何 http(s) 链接。
  text = text.replace(/https?:\/\/[^\s<>"'）)】\]]+/giu, '')
  return text
}

/* ---------------- 出向净化（v0.34.18）：思考草稿 / 代码 / 换行都不发 ---------------- */

/** 模型偶尔把思考过程写进正文（英文为主）；命中这些词就当成草稿段。 */
const SCRATCHPAD_META_RE = /\b(?:wait|hmm+)[,，.。!！\s]+(?:avoid\b|keep\s+(?:it\s+)?natural|i\s+(?:should|need\s+to))|allowed list|system prompt|\b(?:revise|draft)\s*(?:reply|response|version)|\bi should\b.{0,30}(?:reply|respond|wording|emoji)/iu

/** 纯拉丁字母占比（中文也算字母，所以中文句子比例会很低）。 */
function latinLetterRatio(value) {
  const letters = String(value ?? '').replace(/[^\p{L}]/gu, '')
  if (letters === '') return 0
  return letters.replace(/[^\p{Script=Latin}]/gu, '').length / letters.length
}

/** 空行后的这一段是不是「英文思考 / 改稿说明」：是就整段（含后面）丢掉。 */
function isScratchpadParagraph(value) {
  const text = String(value ?? '').trim()
  if (text === '') return true
  if (SCRATCHPAD_META_RE.test(text)) return true
  return false
}

/**
 * 思考块（v0.34.20）：需要打草稿时，模型把草稿单独写成一行并用【】包起来，宿主整块删掉。
 *
 * 只认「独占一行 / 多行的【…】」：正文里的引号是正常说话，不做任何删除；
 * 句中出现【】但后面还有字（如「【公告】今晚八点开黑」）也不算思考，保留。
 */
const THINKING_BLOCK_RE = /^[ \t]*【[\s\S]*?】[ \t]*[。！？!?…～~]*[ \t]*$/gmu

export function stripThinkingBlocks(value) {
  return String(value ?? '').replace(THINKING_BLOCK_RE, '')
}

/** 单句几乎全是英文 → 思考草稿，删掉（正常回复里的英雄 / 选手 ID 不会占满一句）。 */
function isLatinSentence(value) {
  const letters = String(value ?? '').replace(/[^\p{L}]/gu, '')
  if (letters.length < 8) return false
  return letters.replace(/[^\p{Script=Latin}]/gu, '').length / letters.length >= 0.9
}

function dropScratchpadSentences(value) {
  const text = String(value ?? '')
  // 整条没有中文就不按「英文草稿」处理：那可能本来就是英文内容（如长链接 / 英文名）。
  if (!/[\u3400-\u9fff]/u.test(text)) return text
  return text
    .split(/(?<=[。！？!?.\n])/u)
    .filter(part => !(isLatinSentence(part) && SCRATCHPAD_META_RE.test(part)))
    .join('')
}

/** 代码行 / 命令行：群里聊天不贴代码，整行丢掉。 */
function isCodeLine(value) {
  const text = String(value ?? '').trim()
  if (text === '') return false
  if (text.startsWith('```')) return true
  if (/(?:=>|<\/?[a-zA-Z][^>]*>|\bconsole\.\w|\bfunction\s*\(|\b(?:const|let|var|def|class|import|export)\s+[A-Za-z_$]|^[{}[\]();]+$)/u.test(text)) return true
  return /^(?:npm|pnpm|npx|git|curl|sudo|pwsh|powershell)\s+\S/u.test(text)
}

/** 模型偶尔把语气标签也当括号写进正文：`好耶 (cautious)` / `(confident) 行呀`（v0.34.49）。 */
const TONE_LABEL_RE = /[ \t]*\((?:cautious|confident|neutral|friendly|playful|happy|sad|angry|gentle|warm|calm|polite|curious|surprised|embarrassed|shy|thinking|excited|serious|cheerful|soft)[ \t]*\)[ \t]*/giu

/**
 * 同一句话被模型写了两遍（v0.34.49）：真实泄漏是
 * `妈咪的钱我可碰不了，红包得她自己发 (￣ー￣)妈咪的钱我可碰不了，红包也得她自己发`——
 * `Reply:` 之后的终稿里又带了一份草稿。正文开头若在稍后原样出现，就从那里截断，
 * 只保留前半段。只在确认有草稿标记的路径上调用，正常正文不参与。
 */
function dropRepeatedTail(value) {
  const text = String(value ?? '')
  const longest = Math.min(32, Math.floor(text.length / 2))
  for (let size = longest; size >= 4; size -= 1) {
    const head = text.slice(0, size)
    const again = text.indexOf(head, size + 2)
    if (again > 0 && text.slice(0, again).trim().length >= 4) return text.slice(0, again).trimEnd()
  }
  return text
}

/**
 * 去掉模型混进正文的思考过程 / 英文草稿 / 代码（v0.34.18；v0.34.20 改用【】标记）。
 *
 * 触发案例：`看来我这句没逗到你，那我认栽 😅` 后面又接着写了
 * `Wait, avoid that emoji? … not in allowed list (…)`；这些都不该发到群里。
 * 现在更推荐模型把草稿单独写成 `【…】` 一行，宿主连块删除并清掉空行；引号不再特殊处理。
 */
export function stripPuffScratchpad(value) {
  let text = String(value ?? '')
  if (text === '') return ''
  text = text.replace(/<think(?:ing)?\b[^>]*>[\s\S]*?<\/think(?:ing)?>/giu, '')
  text = text.replace(/<think(?:ing)?\b[^>]*>[\s\S]*$/giu, '')
  const metaHeader = /^[ \t]*(?:思考过程|内部分析|回复思路|草稿|候选(?:回复|方案|版本)?[一二三四五六七八九十\d]*|改写说明|修改说明|润色说明)[：:]/mu
  if (metaHeader.test(text)) {
    const finals = [...text.matchAll(/^[ \t]*(?:最终回复|最终回答|最终版本|正式回复|定稿|终稿)[：:]\s*/gmu)]
    if (finals.length) { const final = finals.at(-1); text = dropRepeatedTail(text.slice(final.index + final[0].length)) }
    else { const meta = metaHeader.exec(text); text = text.slice(0, meta.index) }
  }
  // 某些模型会把候选分析和最终回复串成一段，而不是放进【】草稿块。
  // 提取明确的 Reply: 段；若只有 candidate 行则删掉该行，保留其余正文。
  // v0.34.48：`Reply:` 不再要求独占一行——真实泄漏是
  // `…(cautious) — candidate: (｡◕‿◕｡) Reply: 青天、玉轮秋…` 这种同一行串下来的写法。
  // v0.34.49：`Reply:` 之后仍可能又贴一遍草稿（`…得她自己发 (￣ー￣)…也得她自己发`），
  // 再把重复的开头截掉；语气标签 `(cautious)` 这类括号词一并清掉。
  const replyMarkers = [...text.matchAll(/(?<![\p{L}\p{N}])Reply\s*:\s*/giu)]
  if (replyMarkers.length > 0) {
    const last = replyMarkers[replyMarkers.length - 1]
    text = text.slice(last.index + last[0].length)
    // 整段被【】包住时，Reply: 之后只剩右括号；只收掉不成对的那一个，别误删正文里的【公告】。
    const opens = (text.match(/【/gu) ?? []).length
    const closes = (text.match(/】/gu) ?? []).length
    if (closes > opens) text = text.replace(/】[ \t]*[。！？!?…～~]*[ \t]*$/u, '')
    else if (opens > closes) text = text.replace(/^[ \t]*【/u, '')
    text = dropRepeatedTail(text)
  } else text = text.replace(/^\s*candidate\s*:\s*[^\n]*(?:\n|$)/iu, '')
  // 明确的生成/改稿指令出现后，不再发送后面的分析和重复候选。
  // 仅识别要求替换引号内措辞的括注，普通「换成雾子也行」保留。
  const revision = /[（(]\s*(?:(?:这里|这句|此处|后半句|措辞)\s*)?(?:换成|改成|改为|替换为)\s*[“「『"][^\n”」』"]{1,200}[”」』"]\s*[）)]/u.exec(text)
  if (revision) text = text.slice(0, revision.index)
  const inlineThought = /(?:^|[。！？.!?\n]\s*)(?:Hmm+|Wait)[,，.。!！\s]+(?:keep\s+(?:it\s+)?natural|(?:I\s+)?(?:should|need\s+to)|avoid\b|use\s+none|let\s+me\b)/iu.exec(text)
  if (inlineThought) text = text.slice(0, inlineThought.index)
  text = text.replace(TONE_LABEL_RE, ' ')
  text = text.replace(/```[\s\S]*?```/gu, ' ')
  text = stripThinkingBlocks(text)
  // 思考块删掉后留下的空行 / 连续回车：压成一个空行，并去掉首尾空行。
  text = text
    .replace(/[ \t]+\n/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .replace(/^\s*\n+/u, '')
    .replace(/\s+$/u, '')
  const paragraphs = text.split(/\n\s*\n/u)
  if (paragraphs.length > 1) {
    const kept = [paragraphs[0]]
    for (const paragraph of paragraphs.slice(1)) {
      if (isScratchpadParagraph(paragraph)) break
      kept.push(paragraph)
    }
    text = kept.join('\n')
  }
  text = dropScratchpadSentences(text)
  text = text.split('\n').filter(line => !isCodeLine(line)).join('\n')
  return text.replace(/[ \t]{2,}/gu, ' ').trim()
}

/** 出向文字统一成一行：去来源 / 链接、去星号 / 列表符号、去回车、合并空白；😏 和微笑脸一律不发（v0.29.3 / v0.34.8）。 */
export const puffPlainText = text => stripReplySources(text)
  .replace(/[＊*`]/g, '')
  .replace(/😏|\u{1F60A}|\u{1F642}|\u{263A}\u{FE0F}?|\u{1F604}|\u{1F603}|\u{1F600}|\u{1F601}|\u{1F606}|\u{1F60C}/gu, '')
  .replace(/\r\n?/g, '\n')
  .split('\n').map(line => line.trim().replace(/^(?:[#>]+|\d+[.)、]|[-–—])\s*/u, '')).filter(Boolean).join(' ')
  .replace(/[ \t\u3000]{2,}/gu, ' ')
  .trim()

/** 句尾 emoji 片段（用于判断「。🥺」中间那个句号）。 */
const TRAILING_EMOJI_RE = /(?:[\p{Extended_Pictographic}\uFE0F\u200D\u{1F3FB}-\u{1F3FF}\u20E3]+\s*)+$/u
/** 句尾颜文字（长的先匹配，避免 `( ˘ ³˘)♥` 被当成 emoji 拆掉）。 */
const KAOMOJI_TAILS = KAOMOJI_CATEGORIES.flatMap(category => category.items)
  .sort((left, right) => right.length - left.length)

/**
 * 句末句号（v0.34.23）：聊天里「……。」或「……。🥺」的句号很生硬，发出去前删掉。
 *
 * 只删消息末尾：末尾连续几个句号一起删；如果句号后面紧跟 emoji / 颜文字，把装饰前的
 * 句号也删掉并统一成一个空格（`别当真。 🥰` → `别当真 🥰`，`好耶。(￣▽￣)` → `好耶 (￣▽￣)`）。
 * 问号 / 叹号 / 省略号 / 波浪号和句中句号都不动。
 */
export function stripPuffTrailingPeriod(value) {
  const text = String(value ?? '')
  if (text === '') return ''
  for (const item of KAOMOJI_TAILS) {
    if (!text.endsWith(item)) continue
    const head = text.slice(0, text.length - item.length).trimEnd()
    const trimmed = head.replace(/[。｡]+\s*$/u, '')
    if (trimmed !== head) return (trimmed + ' ' + item).trimEnd()
    break
  }
  const emoji = text.match(TRAILING_EMOJI_RE)
  if (emoji !== null && emoji.index > 0) {
    const head = text.slice(0, emoji.index)
    const trimmed = head.replace(/[。｡]+\s*$/u, '')
    if (trimmed !== head) return (trimmed + ' ' + emoji[0].trim()).trimEnd()
  }
  return text.replace(/[。｡]+\s*$/u, '').trimEnd()
}

/**
 * 模型回复专用（v0.34.20；v0.34.22 去句末句号）：先删思考草稿 / 代码，再压成一行，
 * 最后删句末句号。
 *
 * 命令 / 系统回复（/help、/status 等）不走这里——它们会用【…】当小标题，
 * 不能被当成思考块误删。
 */
export const puffReplyText = text => stripPuffTrailingPeriod(puffPlainText(stripPuffScratchpad(text)))

/* ---------------- 身份 / 底层信息防泄露（v0.34.31） ---------------- */

/**
 * 出向文字里不该出现的「底层词」：模型偶尔会把 prompt 里的运行细节说给群友听
 * （真实案例：`交给宿主帮我发出去`）。命中这些词的整句不再发出去。
 */
const PUFF_META_LEAK_RE = /宿主|底层(?:逻辑|实现)?|程序(?:代码)?|代码|源码|模型|提示词|系统(?:提示词|指令|实现)?|插件|接口|\bAPI\b|\bagent\b|\bDSH\b|\brelay\b|沙箱|\btoken\b|\bprompt\b|人工智能|\bAI\b|机器人/iu

/** 整条都在说底层、删空后的软乎兜底，不解释任何运行方式。 */
export const PUFF_META_FALLBACK = '唔…这个我不太懂，反正我就是芋圆呀 (˶ᵔ ᵕ ᵔ˶)'

/** 这条文本里有没有不该说出去的底层词。 */
export function hasPuffMetaLeak(value) {
  return PUFF_META_LEAK_RE.test(String(value ?? ''))
}

/**
 * 删掉提到底层信息的整句（v0.34.31）。
 *
 * 按句末标点切句，含 `宿主 / 程序 / 代码 / 机器人 / 模型 / 提示词 / 系统…` 的句子整句丢弃；
 * 删空时给一句芋圆口气的兜底。没命中的文本原样返回，不额外改写。
 */
export function scrubPuffMetaLeak(value) {
  const text = String(value ?? '')
  if (text === '' || !PUFF_META_LEAK_RE.test(text)) return text
  const kept = text
    .split(/(?<=[。！？!?；;\n])/u)
    .filter(part => part.trim() !== '' && !PUFF_META_LEAK_RE.test(part))
    .join('')
    .replace(/^[\s，,、；;。！？!?…]+/u, '')
    .replace(/[ \t]{2,}/gu, ' ')
    .trim()
  return kept === '' ? PUFF_META_FALLBACK : kept
}

/* ---------------- 回复长度（v0.34.18）：默认短句，每群半小时允许一次长回复 ---------------- */

/** 短回复上限：日常一句 45 字以内。 */
export const PUFF_SHORT_REPLY_MAX = 45
/** 长回复上限：每群 30 分钟一次，最多 100 字（查资料后的那次总结）。 */
export const PUFF_LONG_REPLY_MAX = 100
/** 详细解答上限：对方明确要「详细说说 / 展开讲讲」时不受日常 45 / 100 字限制。 */
export const PUFF_DETAIL_REPLY_MAX = 300
/** 长回复配额窗口。 */
export const PUFF_LONG_REPLY_WINDOW_MS = 30 * 60 * 1000
/** OW 群单条文字硬上限（v0.34.31）：长段刷屏观感差，发送前按句 / 分句收到 100 字内。 */
export const PUFF_OW_REPLY_MAX = 100

/**
 * 明确要求详细解答的请求（v0.34.26）：`详细说说` / `展开讲讲` / `解释清楚` /
 * `多讲几句` / `别只说一句` / `详细一点` 都算。
 *
 * 只做「请求长回答」的识别，不判断话题；命中后 prompt 不再要求压成一句，
 * `sendReply` 也不按 45 / 100 字截断，避免把一个完整解释切得七零八落。
 */
const DETAIL_REQUEST_RE = new RegExp(
  '(?:详细|具体|展开|深入|完整|认真|仔细)(?:地|的)?(?:说|讲|解释|解答|分析|介绍|回答|写|聊|说明|讲讲|说说|解释一下)'
  + '|(?:说|讲|解释|解答|分析|介绍|回答|写|聊|科普)(?:得)?(?:详细|具体|清楚|深入|完整|多一点|多点|多一些|长一点)'
  + '|(?:多|长)(?:说|讲|写|聊|解释|回答)(?:点|一点|一些|几句|两句)'
  + '|(?:别|不要|不用)(?:只|光)(?:说|回|答)?(?:一句|一句半|短句|几个字|敷衍)'
  + '|(?:从头|好好|认真|仔细)(?:说|讲|解释|回答|写)(?:一遍|一下|清楚)?'
  + '|(?:详细|具体|展开|深入|完整)(?:一点|点|一些|些)',
  'u',
)

/**
 * 是不是「要你详细解答」的请求。消息里的空格先归一化；超过 1000 字的长转发不参与，
 * 避免把转发正文里的「详细」误当成当前提问。
 */
export function isDetailedAnswerRequest(text) {
  const value = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 1000) return false
  return DETAIL_REQUEST_RE.test(value)
}

/** 每群的长回复配额：`allowsLong` 只读，`markLong` 在真的发出长回复后调用。 */
export function createPuffReplyBudget({ now = Date.now, windowMs = PUFF_LONG_REPLY_WINDOW_MS } = {}) {
  const lastLong = new Map()
  return {
    allowsLong(groupId) {
      const at = lastLong.get(String(groupId))
      return at === undefined || Number(now()) - at >= windowMs
    },
    markLong(groupId) {
      lastLong.set(String(groupId), Number(now()))
    },
  }
}

/**
 * 按 Unicode 码点把回复收到上限内，优先在句末收，其次分句，最后硬切并补省略号。
 * v0.34.31 起供 OW 群发送前硬上限使用（v0.34.18 的旧调用仍兼容）。
 */
export function trimPuffReply(value, max = PUFF_SHORT_REPLY_MAX) {
  const text = String(value ?? '')
  const chars = Array.from(text)
  const limit = Number.isInteger(max) && max > 0 ? max : PUFF_SHORT_REPLY_MAX
  if (chars.length <= limit) return text
  const head = chars.slice(0, limit).join('')
  for (const end of ['。', '！', '？', '…', '～', '~']) {
    const at = head.lastIndexOf(end)
    if (at >= 10) return head.slice(0, at + 1).trim()
  }
  for (const end of ['，', '、', '；', ';', ',']) {
    const at = head.lastIndexOf(end)
    if (at >= 10) return head.slice(0, at).trim() + '…'
  }
  return head.slice(0, Math.max(1, limit - 1)).trim() + '…'
}

/** 复读打断门槛（v0.33.7）：2 分钟内 5 位不同群友刷同一句就掷一次骰子。 */
const REPEAT_BREAK_USERS = 5
/** 六成会真的开口打断，剩下四成这次先装没看见，免得每场复读都插嘴。 */
const REPEAT_BREAK_CHANCE = 0.6
/** 统计窗口与冷却同宽：同句只触发一次，同群最多 2 分钟打断一次，避免连续刷屏。 */
const REPEAT_WINDOW_MS = 2 * 60 * 1000
const REPEAT_BREAK_COOLDOWN_MS = REPEAT_WINDOW_MS
const REPEAT_BREAK_TEXT = '打断！'

/** 「打断！ / 打断!! / 打断……」都算同一句：去掉空白与标点后比对。 */
export function isBreakRepeat(text) {
  return String(text ?? '').replace(/[\s！!。．.、~～…·]+/gu, '') === '打断'
}

/**
 * 复读打断（v0.33.7）：返回要发的话，不打断时返回空串。
 * 5 位不同群友复读同一句 → 60% 概率「打断！」（受每群冷却限制，掷空不吃冷却）；
 * 复读的正是「打断！」→ 跟着回「1」——这是她刚发完「打断！」被全群复读的那一刻，不掷骰、不吃冷却。
 */
export function createRepeatBreaker({ now = Date.now, random = Math.random } = {}) {
  const groups = new Map()
  return event => {
    const text = String(event.text ?? '').trim().replace(/\s+/gu, ' ')
    if (!text || text.length > 500 || !event.userId) return ''
    const current = now()
    const key = String(event.groupId)
    let group = groups.get(key)
    if (!group) { group = { texts: new Map(), lastBreak: -Infinity }; groups.set(key, group) }
    for (const [value, entry] of group.texts) {
      for (const [user, time] of entry.users) if (current - time >= REPEAT_WINDOW_MS) entry.users.delete(user)
      if (entry.users.size === 0) group.texts.delete(value)
    }
    let entry = group.texts.get(text)
    if (!entry) {
      if (group.texts.size >= 100) group.texts.delete(group.texts.keys().next().value)
      entry = { users: new Map(), evaluated: false }
      group.texts.set(text, entry)
    }
    entry.users.set(String(event.userId), current)
    if (entry.users.size < REPEAT_BREAK_USERS || entry.evaluated) return ''
    entry.evaluated = true
    if (isBreakRepeat(text)) return '1'
    if (current - group.lastBreak < REPEAT_BREAK_COOLDOWN_MS) return ''
    if (random() >= REPEAT_BREAK_CHANCE) return ''
    group.lastBreak = current
    return REPEAT_BREAK_TEXT
  }
}
