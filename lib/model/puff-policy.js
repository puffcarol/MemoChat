import { validateOwEntry } from './ow-knowledge.js'
import { KAOMOJI_CATEGORIES } from './kaomoji.js'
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
const STICKERS = PUFF_STICKERS.map((file, index) => ({
  name: file.slice(file.lastIndexOf('/') + 1).replace(/\.[^.]+$/, ''),
  file,
  index,
}))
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
const SERIOUS_RE = /难过|伤心|哭|委屈|生病|医院|去世|葬礼|分手|自杀|抑郁|报警|急诊|抱歉|对不起|节哀|焦虑|崩溃|受伤|吵架|打架/u
const COMFORT_RE = /抱抱|摸摸|陪伴|流泪|委屈|抱歉|不好意思|请多指教|我来帮你/u
const NEUTRAL_RE = /可爱微笑|害羞|嘿嘿|嗯惊讶|思考中|让我看看|探头|偷偷看你|放松中|敬礼|加油|你好棒|请多指教|赞|早安|摸摸|我来了|觉得不错/u
function rankStickers(text) {
  const value = String(text ?? '')
  const ranked = STICKERS.map(entry => ({ ...entry, score: 0 }))
  for (const [pattern, words] of STICKER_TOPICS) {
    if (!pattern.test(value)) continue
    for (const entry of ranked) { entry.score += words.filter(word => entry.name.includes(word.trim())).length }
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
export const PUFF_STICKER_MIN_INTERVAL_MS = 8 * 60 * 1000
const FAST_STICKER_GROUPS = new Set(
  String(process.env.DSH_QQ_FAST_STICKER_GROUPS ?? '').split(',').map(s => s.trim()).filter(Boolean)
)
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
    mark(groupId) { lastAt.set(String(groupId), Number(now()) || 0) },
  }
}
export function splitPuffBlockMarker(value) {
  let target = null
  const text = String(value ?? '').replace(/\[\[拉黑(?::|：)?([^\]\r\n]*)\]\]/gu, (_, name) => {
    if (target === null) target = String(name ?? '').trim()
    return ''
  }).trim()
  return { text, target }
}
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
export function splitPuffReply(value) {
  let image = null
  const text = String(value).replace(/\[\[表情:([^\]\r\n]+)\]\]/g, (_, name) => {
    if (!image) image = PUFF_STICKERS.find(file => file.slice(file.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '') === name.trim()) ?? null
    return ''
  }).trim()
  return { text, image }
}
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
export const PUFF_WEB_MAX_CALLS = 6
export const PUFF_WEB_REFILL_MS = 2 * 60 * 1000
export const PUFF_WEB_LIMIT_CALLS = 2
export const PUFF_WEB_LIMIT_WINDOW_MS = 5 * 60 * 1000
export const PUFF_IMAGE_LIMIT_CALLS = 2
export const PUFF_IMAGE_LIMIT_WINDOW_MS = 5 * 60 * 1000
const BEIJING_FORMAT = (() => {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short', })
  } catch { return null }
})()
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export function puffBeijingParts(ms = Date.now()) {
  const date = new Date(Number(ms) || 0)
  if (BEIJING_FORMAT !== null) {
    const parts = BEIJING_FORMAT.formatToParts(date)
    const value = type => parts.find(part => part.type === type)?.value ?? ''
    return { year: Number(value('year')), month: Number(value('month')), day: Number(value('day')), hour: Number(value('hour')), weekday: value('weekday'), }
  }
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000)
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate(), hour: shifted.getUTCHours(), weekday: WEEKDAYS[shifted.getUTCDay()], }
}
const PRIVATE_PREFIX_RE = /^(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/u
const PRIVATE_EXACT = new Set(['localhost', '::1', '::', '0.0.0.0'])
export function isPrivateHost(host) {
  const value = String(host ?? '').trim().toLowerCase().replace(/^\[|\]$/gu, '')
  if (value === '') return true
  if (PRIVATE_EXACT.has(value)) return true
  if (value.endsWith('.local')) return true
  return PRIVATE_PREFIX_RE.test(value)
}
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
  } catch { return '网址不合法' }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '只能打开 http/https 网页'
  if (isPrivateHost(parsed.hostname)) return '不能访问内网或本机地址'
  return ''
}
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
const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|bmp)$/iu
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
const PUFF_NAME_RE = /小?芋圆|圆子|圆宝|元宝|小泡芙|泡芙(?!鹅)|圆圆(?!的|地|得|满|滚)|圈圈/u
export function isPuffCall(event) { return event.mentionsOthers !== true && PUFF_NAME_RE.test(String(event.text ?? '')) }
export function isPuffName(text) { return PUFF_NAME_RE.test(String(text ?? '').trim()) }
export function isPuffAboutHerText(text) {
  const value = String(text ?? '').trim().replace(/\s+/gu, ' ')
  if (value === '' || value.length > 80) return false
  if (!/^(?:她|小泡芙她|你家泡芙|这只泡芙)/u.test(value)) return false
  return /[?？]|怎么|在吗|在不在|人呢|干嘛|是不是|为什么|咋|为何|安静|不说话|没声|觉得|看看|又(?:不|怎么|在|没)|还(?:不|没|在|怎么)/u.test(value)
}
const CLOSING_RE = /^(?:行|行吧|行行行|好|好的|好吧|好滴|好嘞|成|中|嗯+|哦+|噢|ok|okay|收到|知道了|没事|没事没事|算了|可以|可以可以|不用了|哈哈+|hhh+|笑死|睡了|去睡了|晚安|拜拜|拜拜了|88|再见|谢了|谢谢|不聊了|回头聊|下次聊|先这样|我(?:先)?(?:去)?(?:吃饭|睡|忙|上课|上班|洗澡|出门|下线|下了)(?:了|啦)?)[。.!！?？~～…\s]*$/iu
export function isPuffClosing(text) {
  const value = String(text ?? '').trim().replace(/\s+/gu, ' ')
  return value === '' || CLOSING_RE.test(value)
}
const FOLLOWUP_CUE_RE = /[?？]|真的假的|真假|是吗|是吧|为啥|为什么|怎么说|怎么讲|然后呢|展开|我不信|你猜|继续|还有呢|什么意思|谁|哪|怎么|多久|几个|能不能|要不要/iu
export function isPuffFollowUpText(text) {
  const value = String(text ?? '').trim().replace(/\s+/gu, ' ')
  if (value === '' || value.length > 120 || isPuffClosing(value)) return false
  return FOLLOWUP_CUE_RE.test(value) || value.length >= 6
}
export const PUFF_FOLLOW_UP_MS = 40 * 1000
const KIN_WORDS = '爹|爸|父亲|亲爸|父母|爸妈|爹妈|奶奶|爷爷|姥姥|姥爷|外婆|外公|祖父|祖母|哥哥|姐姐|弟弟|妹妹|儿子|女儿|老公|老婆|丈夫|妻子|全家|家人|家里|家|祖宗|祖上|亲戚'
const KIN_TARGET_RE = new RegExp('(?:你|您)(?:的|家|们)?(?:' + KIN_WORDS + ')', 'u')
const KIN_QUESTION_RE = /谁|什么|啥|哪|吗|呢|几|多少|咋|怎么|[?？]/u
export function isKinQuestion(text) {
  const value = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 80) return false
  if (!KIN_TARGET_RE.test(value)) return false
  return KIN_QUESTION_RE.test(value)
}
const KIN_REL_WORDS = '爸爸|妈妈|爹|爸|父亲|母亲|儿子|女儿|孙子|孙女|爷爷|奶奶|姥姥|姥爷|外公|外婆|哥哥|姐姐|弟弟|妹妹|老公|老婆|丈夫|妻子|祖宗'
const KIN_REL_RE = new RegExp('(?:' + KIN_REL_WORDS + ')', 'gu')
const KIN_WHO_NEAR_RE = /是谁|是哪个|是哪位|谁啊|谁是/u
const KIN_SELF_RE = /(?:你|您)(?:的|家|们)?(?:爸爸|妈妈|爹|爸|父亲|母亲|儿子|女儿|爷爷|奶奶|姥姥|姥爷|外公|外婆|哥哥|姐姐|弟弟|妹妹|老公|老婆|祖宗)/u
const KIN_BINDER_CHARS = new Set('我你您他她它咱的们家这那哪谁是个位叫当给和与对把被让有没也还就才都'.split(''))
function isCjkIdeograph(char) { return /^[\u4e00-\u9fff]$/u.test(String(char ?? '')) }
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
const MOTHER_RE = /(?:你|您)(?:的|家)?(?:妈妈|妈咪|母亲|亲妈|妈)/u
const MOTHER_QUESTION_RE = /谁|什么|啥|哪|叫什么|哪位|[?？]/u
const MOTHER_CURSE_RE = /你妈的/u
export function isMotherQuestion(text) {
  const value = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 80) return false
  if (MOTHER_CURSE_RE.test(value)) return false
  if (!MOTHER_RE.test(value)) return false
  return MOTHER_QUESTION_RE.test(value)
}
const MOTHER_WHAT_RE = /什么生物|啥生物|哪种生物|什么物种|啥物种|什么动物|啥动物|什么东西|啥东西|是什么|是啥|什么样|哪种/u
export function motherQuestionKind(text) {
  if (isMotherQuestion(text) !== true) return 'other'
  const value = String(text ?? '').replace(/\s+/gu, ' ').trim()
  return MOTHER_WHAT_RE.test(value) ? 'what' : 'who'
}
const PERSONA_WORD = '人设|设定|提示词|系统提示词|规则'
const PERSONA_NAME = '芋圆|小芋圆|圆圆|圈圈|圆子|元宝|圆宝|泡芙'
const PERSONA_SELF_LINK_RE = new RegExp(
  '(?:你|您)(?:到底|究竟)?(?:是|有|的)?(?:什么|啥|哪种|怎样|怎么样|哪样)?(?:' + PERSONA_WORD + ')'
  + '|(?:' + PERSONA_NAME + ')(?:到底|究竟)?(?:是|的)?(?:什么|啥|哪种|怎样|怎么样)?(?:人设|设定)',
  'u',
)
const PERSONA_REQUEST_RE = new RegExp(
  '(?:说说|讲讲|介绍|描述|复述|展示|看看|发一下|给我看)(?:一下)?(?:你的|你自己的|芋圆的)?(?:' + PERSONA_WORD + ')'
  + '|(?:谁|什么人)(?:给你|帮你|替你|为你)(?:写|做|设|配|定|弄)的?(?:' + PERSONA_WORD + ')',
  'u',
)
const PERSONA_ASK_RE = /[?？]|什么|啥|谁|怎么|怎样|如何|哪|哪些|多少|多长|是不是|有没有|说说|讲讲|介绍|描述|复述|展示|看看|发我|给我看|来源|哪来|(?:呢|吗)[。.!！~～…]*$/u
const PERSONA_BARE_RE = new RegExp(
  '^(?:(?:' + PERSONA_NAME + ')[，,、！!？?。~～\\s]*)?(?:' + PERSONA_WORD + ')(?:呢|啊|呀|吗|[?？])?$',
  'u',
)
export function isPersonaQuestion(text) {
  const value = String(text ?? '').replace(/@[^\s]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 80) return false
  if (PERSONA_BARE_RE.test(value) || PERSONA_REQUEST_RE.test(value)) return true
  return PERSONA_SELF_LINK_RE.test(value) && PERSONA_ASK_RE.test(value)
}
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
export const OFFPEAK_JOIN_COOLDOWN_MS = 15 * 60 * 1000
export const OFFPEAK_JOIN_AFTER_SPEAK_MS = 5 * 60 * 1000
export const OFFPEAK_JOIN_HOURLY_CAP = 3
export const OFFPEAK_JOIN_DAILY_CAP = 10
export const OFFPEAK_JOIN_MIN_RECENT = 2
export const OFFPEAK_JOIN_BACKOFF_MS = 30 * 60 * 1000
export const OFFPEAK_JOIN_FEEDBACK_WINDOW_MS = 2 * 60 * 1000
export const PUFF_JOIN_REPLY_MAX = 35
const JOIN_NEGATIVE_RE = /^(?:闭嘴|闭麦|别说话|别插嘴|别吵|别烦|吵死了|好烦|真烦|烦死了|滚|滚蛋|关你啥事|关你屁事|要你管|少管闲事|多嘴|闭上嘴|安静点|别回我|不用你回)[。.!！?？~～…\s]*$/u
export function isJoinNegativeFeedback(text) {
  const value = String(text ?? '').trim().replace(/\s+/gu, '')
  if (value === '' || value.length > 20) return false
  return JOIN_NEGATIVE_RE.test(value)
}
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
    lastJoinAt(groupId) { return groups.get(String(groupId))?.lastAt ?? 0 },
    stats(groupId, at = now()) {
      const current = Number(at) || 0
      const entry = stateOf(groupId, current)
      return { lastAt: entry.lastAt, backoffUntil: entry.backoffUntil, hourlyCount: entry.recent.length, dailyCount: entry.dailyCount }
    },
    clear() { groups.clear() },
  }
}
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
export function stripReplySources(value) {
  let text = String(value ?? '')
  text = text.replace(/(^|[\s。；;！!？?，,])(?:来源|资料来源|参考(?:资料|文献)?|出处|References?|Sources?)(?:（[^）]*）|\([^)]*\))?\s*[:：][^\n。]*/gimu, '$1')
  text = text.replace(/[（(【\[]\s*(?:来源|资料来源|参考(?:资料|文献)?|出处|References?|Sources?)\s*[:：][\s\S]*?[）)】\]]/giu, '')
  text = text.replace(/\[[^\]\n]*\]\(\s*https?:\/\/[^)\n]*\)/giu, '')
  text = text.replace(/([，,。；;！!？?\s])(?:来源|资料来源|参考(?:资料|文献)?|出处|References?|Sources?)\s*(?:[:：]\s*)?https?:\/\/[^\s<>"'）)】\]]+/giu, '$1')
  text = text.replace(/https?:\/\/[^\s<>"'）)】\]]+/giu, '')
  return text
}
const SCRATCHPAD_META_RE = /\b(?:wait|hmm+)[,，.。!！\s]+(?:avoid\b|keep\s+(?:it\s+)?natural|i\s+(?:should|need\s+to))|allowed list|system prompt|\b(?:revise|draft)\s*(?:reply|response|version)|\bi should\b.{0,30}(?:reply|respond|wording|emoji)/iu
function latinLetterRatio(value) {
  const letters = String(value ?? '').replace(/[^\p{L}]/gu, '')
  if (letters === '') return 0
  return letters.replace(/[^\p{Script=Latin}]/gu, '').length / letters.length
}
function isScratchpadParagraph(value) {
  const text = String(value ?? '').trim()
  if (text === '') return true
  if (SCRATCHPAD_META_RE.test(text)) return true
  return false
}
const THINKING_BLOCK_RE = /^[ \t]*【[\s\S]*?】[ \t]*[。！？!?…～~]*[ \t]*$/gmu
export function stripThinkingBlocks(value) { return String(value ?? '').replace(THINKING_BLOCK_RE, '') }
function isLatinSentence(value) {
  const letters = String(value ?? '').replace(/[^\p{L}]/gu, '')
  if (letters.length < 8) return false
  return letters.replace(/[^\p{Script=Latin}]/gu, '').length / letters.length >= 0.9
}
function dropScratchpadSentences(value) {
  const text = String(value ?? '')
  if (!/[\u3400-\u9fff]/u.test(text)) return text
  return text
    .split(/(?<=[。！？!?.\n])/u)
    .filter(part => !(isLatinSentence(part) && SCRATCHPAD_META_RE.test(part)))
    .join('')
}
function isCodeLine(value) {
  const text = String(value ?? '').trim()
  if (text === '') return false
  if (text.startsWith('```')) return true
  if (/(?:=>|<\/?[a-zA-Z][^>]*>|\bconsole\.\w|\bfunction\s*\(|\b(?:const|let|var|def|class|import|export)\s+[A-Za-z_$]|^[{}[\]();]+$)/u.test(text)) return true
  return /^(?:npm|pnpm|npx|git|curl|sudo|pwsh|powershell)\s+\S/u.test(text)
}
const TONE_LABEL_RE = /[ \t]*\((?:cautious|confident|neutral|friendly|playful|happy|sad|angry|gentle|warm|calm|polite|curious|surprised|embarrassed|shy|thinking|excited|serious|cheerful|soft)[ \t]*\)[ \t]*/giu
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
  const replyMarkers = [...text.matchAll(/(?<![\p{L}\p{N}])Reply\s*:\s*/giu)]
  if (replyMarkers.length > 0) {
    const last = replyMarkers[replyMarkers.length - 1]
    text = text.slice(last.index + last[0].length)
    const opens = (text.match(/【/gu) ?? []).length
    const closes = (text.match(/】/gu) ?? []).length
    if (closes > opens) text = text.replace(/】[ \t]*[。！？!?…～~]*[ \t]*$/u, '')
    else if (opens > closes) text = text.replace(/^[ \t]*【/u, '')
    text = dropRepeatedTail(text)
  } else text = text.replace(/^\s*candidate\s*:\s*[^\n]*(?:\n|$)/iu, '')
  const revision = /[（(]\s*(?:(?:这里|这句|此处|后半句|措辞)\s*)?(?:换成|改成|改为|替换为)\s*[“「『"][^\n”」』"]{1,200}[”」』"]\s*[）)]/u.exec(text)
  if (revision) text = text.slice(0, revision.index)
  const inlineThought = /(?:^|[。！？.!?\n]\s*)(?:Hmm+|Wait)[,，.。!！\s]+(?:keep\s+(?:it\s+)?natural|(?:I\s+)?(?:should|need\s+to)|avoid\b|use\s+none|let\s+me\b)/iu.exec(text)
  if (inlineThought) text = text.slice(0, inlineThought.index)
  text = text.replace(TONE_LABEL_RE, ' ')
  text = text.replace(/```[\s\S]*?```/gu, ' ')
  text = stripThinkingBlocks(text)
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
export const puffPlainText = text => stripReplySources(text)
  .replace(/[＊*`]/g, '')
  .replace(/😏|\u{1F60A}|\u{1F642}|\u{263A}\u{FE0F}?|\u{1F604}|\u{1F603}|\u{1F600}|\u{1F601}|\u{1F606}|\u{1F60C}/gu, '')
  .replace(/\r\n?/g, '\n')
  .split('\n').map(line => line.trim().replace(/^(?:[#>]+|\d+[.)、]|[-–—])\s*/u, '')).filter(Boolean).join(' ')
  .replace(/[ \t\u3000]{2,}/gu, ' ')
  .trim()
const TRAILING_EMOJI_RE = /(?:[\p{Extended_Pictographic}\uFE0F\u200D\u{1F3FB}-\u{1F3FF}\u20E3]+\s*)+$/u
const KAOMOJI_TAILS = KAOMOJI_CATEGORIES.flatMap(category => category.items)
  .sort((left, right) => right.length - left.length)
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
export const puffReplyText = text => stripPuffTrailingPeriod(puffPlainText(stripPuffScratchpad(text)))
const PUFF_META_LEAK_RE = /宿主|底层(?:逻辑|实现)?|程序(?:代码)?|代码|源码|模型|提示词|系统(?:提示词|指令|实现)?|插件|接口|\bAPI\b|\bagent\b|\bDSH\b|\brelay\b|沙箱|\btoken\b|\bprompt\b|人工智能|\bAI\b|机器人/iu
export const PUFF_META_FALLBACK = '唔…这个我不太懂，反正我就是芋圆呀 (˶ᵔ ᵕ ᵔ˶)'
export function hasPuffMetaLeak(value) { return PUFF_META_LEAK_RE.test(String(value ?? '')) }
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
export const PUFF_SHORT_REPLY_MAX = 45
export const PUFF_LONG_REPLY_MAX = 100
export const PUFF_DETAIL_REPLY_MAX = 300
export const PUFF_LONG_REPLY_WINDOW_MS = 30 * 60 * 1000
export const PUFF_OW_REPLY_MAX = 100
const DETAIL_REQUEST_RE = new RegExp(
  '(?:详细|具体|展开|深入|完整|认真|仔细)(?:地|的)?(?:说|讲|解释|解答|分析|介绍|回答|写|聊|说明|讲讲|说说|解释一下)'
  + '|(?:说|讲|解释|解答|分析|介绍|回答|写|聊|科普)(?:得)?(?:详细|具体|清楚|深入|完整|多一点|多点|多一些|长一点)'
  + '|(?:多|长)(?:说|讲|写|聊|解释|回答)(?:点|一点|一些|几句|两句)'
  + '|(?:别|不要|不用)(?:只|光)(?:说|回|答)?(?:一句|一句半|短句|几个字|敷衍)'
  + '|(?:从头|好好|认真|仔细)(?:说|讲|解释|回答|写)(?:一遍|一下|清楚)?'
  + '|(?:详细|具体|展开|深入|完整)(?:一点|点|一些|些)',
  'u',
)
export function isDetailedAnswerRequest(text) {
  const value = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (value === '' || value.length > 1000) return false
  return DETAIL_REQUEST_RE.test(value)
}
export function createPuffReplyBudget({ now = Date.now, windowMs = PUFF_LONG_REPLY_WINDOW_MS } = {}) {
  const lastLong = new Map()
  return {
    allowsLong(groupId) {
      const at = lastLong.get(String(groupId))
      return at === undefined || Number(now()) - at >= windowMs
    },
    markLong(groupId) { lastLong.set(String(groupId), Number(now())) },
  }
}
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
const REPEAT_BREAK_USERS = 5
const REPEAT_BREAK_CHANCE = 0.6
const REPEAT_WINDOW_MS = 2 * 60 * 1000
const REPEAT_BREAK_COOLDOWN_MS = REPEAT_WINDOW_MS
const REPEAT_BREAK_TEXT = '打断！'
export function isBreakRepeat(text) { return String(text ?? '').replace(/[\s！!。．.、~～…·]+/gu, '') === '打断' }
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
