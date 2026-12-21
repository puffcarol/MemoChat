/**
 * 群友资料记忆指令（v0.34.45）：主人在群里 @芋圆 说
 * 「记住PlayerA#1001（亚服AltA#2002） 的外号是阿月」，宿主直接把这条叫法
 * 写进 `<群号>.json` 的 `members`，**不进模型、不花 token**。
 *
 * 为什么放宿主：群里常有人考芋圆「我是谁 / 我的游戏ID是什么」，这些资料本来就存在
 * 群成员表里；让模型自己「记住」只会变成编造，宿主落盘才能重启后仍然有效。
 *
 * 本模块是纯逻辑：只解析文案、校验值、生成回执，不读文件、不发消息。
 * 落盘在 `lib/model/member-directory.js` 的 `remember()`，接线在
 * `lib/controller/relay.js` 的 `handleOwnerMemoryCommand()`。
 *
 * 支持的写法（触发词后接「谁 + 的 + 字段 + 是 + 值」）：
 * - `记住<谁>的外号是<叫法>`（别名 / 叫法 / 称呼 / 绰号 / 昵称 同义）
 * - `记住<谁>的游戏ID是<ID>`（游戏号 / 账号 / OW ID / 亚服 ID / 国服 ID 同义）
 * - `的` 可省，`是` 可换成 `叫 / 为 / 叫成 / 改成 / 记成 / 记作 / : / =`
 *
 * 刻意**不**支持的写法：`记住<谁>是<什么>`（分不清是外号还是身份描述），
 * 以及 `记住 这个梗` 这类没有字段词的闲聊——那些照旧交给模型，不误触。
 */

/** 触发词（`@芋圆` 与喊人前缀已被 stripBotAddress 去掉后，正文开头）。 */
const MEMORY_TRIGGER_RE = /^(?:请|麻烦)?\s*(?:帮我|给我)?\s*(?:记一下|记住一下|记住|记下|记着|记牢|记得|记录一下|记录|存一下)\s*/u

/** 「叫法」类字段：写进 learnedAliases，`我是谁` 与「XX 是谁」都用得上。 */
const ALIAS_FIELDS = Object.freeze(['外号', '别名', '叫法', '称呼', '绰号', '昵称'])

/** 字段词（比触发词严格）：`游戏ID` / `id` 这类要带上字段才认，避免误触闲聊。 */
const FIELD_PATTERN = '(?:外号|别名|叫法|称呼|绰号|昵称|游戏\\s*(?:id|号|账号)|ow\\s*(?:id|号|账号)|亚服\\s*(?:id|号|账号)|国服\\s*(?:id|号|账号)|id|账号)'

const MEMORY_COMMAND_RE = new RegExp(
  '^(.+?)\\s*(?:的)?\\s*(' + FIELD_PATTERN + ')\\s*(?:是|叫|为|叫成|改成|记成|记作|[:：=])\\s*(.+)$',
  'iu',
)

/** 非主人发同样的话时的挡话（与花费查询的「这个只有妈咪能问呀」同一套做法）。 */
export const MEMORY_OWNER_ONLY_REPLY = '这个只有妈咪能记呀'

/** 外号 / 叫法上限（字符数，按 Unicode 码点算）。 */
export const MEMORY_ALIAS_MAX_CHARS = 40

/** 游戏 ID 上限（`名字#数字` 一般十几个字符，留足余量）。 */
export const MEMORY_GAME_ID_MAX_CHARS = 60

/** 去掉值两边成对的引号与句末标点：`「阿月」。` → `阿月`。 */
export function cleanMemoryValue(raw) {
  let value = String(raw ?? '').trim()
  // 引号与句号可能交替出现（`「阿月」。`），多剥几轮再收。
  for (let i = 0; i < 3; i += 1) {
    const before = value
    value = value.replace(/^[「『“"‘'《]+/u, '').replace(/[」』”"’'》]+$/u, '').trim()
    value = value.replace(/[。.!！?？,，、~～]+$/u, '').trim()
    if (value === before) break
  }
  return value
}

/**
 * 校验要落盘的值。
 *
 * @param kind - `'alias' | 'gameId'`
 * @param raw - 原文（会先 cleanMemoryValue）
 * @returns `{ ok: true, value }` 或 `{ ok: false, reason }`
 */
export function validateMemoryValue(kind, raw) {
  const value = cleanMemoryValue(raw)
  if (value === '') return { ok: false, reason: 'empty' }
  // 换行 / 控制字符会把群记忆和 prompt 的结构撑坏，直接拒绝。
  if (/[\u0000-\u001f\u007f-\u009f]/u.test(value)) return { ok: false, reason: 'control' }
  const limit = kind === 'gameId' ? MEMORY_GAME_ID_MAX_CHARS : MEMORY_ALIAS_MAX_CHARS
  if (Array.from(value).length > limit) return { ok: false, reason: 'too-long' }
  // 外号可以只有一个 emoji（阿月）；游戏 ID 必须像 `名字#数字`，不然记了也查不到。
  if (kind === 'gameId' && !/#\d+(?!\d)/u.test(value)) return { ok: false, reason: 'invalid' }
  return { ok: true, value }
}

/**
 * 解析一条群消息是不是「记住 … 的外号 / 游戏ID 是 …」。
 *
 * @param text - 消息正文（喊人前缀由调用方先去，这里兜底再去一次开头的 @）
 * @returns `{ kind: 'alias'|'gameId', field: string, target: string, value: string } | null`
 */
export function parseMemoryCommand(text) {
  // QQ 里「@芋圆，记住…」的正文常常以逗号 / 空格开头，先清掉再认触发词。
  const raw = String(text ?? '')
    .replace(/^@[^\s]+\s*/u, '')
    .replace(/^[，,、。.！!?？~～:：;；\s]+/u, '')
    .trim()
  if (raw === '') return null
  const trigger = MEMORY_TRIGGER_RE.exec(raw)
  if (trigger === null) return null
  const rest = raw.slice(trigger[0].length).trim()
  if (rest === '') return null
  const matched = MEMORY_COMMAND_RE.exec(rest)
  if (matched === null) return null
  const target = matched[1].trim().replace(/[，,、；;:：]+$/u, '').trim()
  if (target === '') return null
  const field = matched[2].replace(/[\s\u3000]+/gu, '').toLowerCase()
  const kind = ALIAS_FIELDS.includes(field) ? 'alias' : 'gameId'
  const value = cleanMemoryValue(matched[3])
  if (value === '') return null
  // 「记住张三的外号是啥 / 是什么吗」是问句，不是指令——交回模型，别用固定文案糊它。
  if (/^(?:什么|啥|谁|哪个|哪位|多少|几点)/u.test(value)) return null
  return { kind, field, target, value }
}

function personLabel(person) {
  return String(person?.card || person?.nickname || person?.qq || '').trim()
}

/**
 * 记忆指令的回执文案（纯文本，QQ 不渲染 Markdown）。
 *
 * @param result - `createMemberDirectory().remember()` 的返回值
 * @param parsed - `{ kind, value }`
 */
export function formatMemoryCommandReply(result, { kind = 'alias', value = '' } = {}) {
  if (result === null || result === undefined || result.ok !== true) {
    if (result?.reason === 'ambiguous') {
      const names = (Array.isArray(result.candidates) ? result.candidates : [])
        .slice(0, 3)
        .map((person) => '「' + personLabel(person) + '」')
        .join('、')
      return '这个名字对上了好几位：' + names + '，你说的是哪个？'
    }
    if (result?.reason === 'invalid') return '这个我记不下，换个短一点的（40 字以内、不带换行）'
    if (result?.reason === 'write-failed') return '记的时候出了点问题，等会儿再试一次？'
    return '没在群成员表里对上是哪个，@他一下再说一遍？'
  }
  const label = personLabel(result.person)
  if (result.already === true) {
    return kind === 'gameId' ? '这个游戏ID我记着呀，' + label : '这个外号我记着呀，' + label
  }
  return kind === 'gameId'
    ? '好，记住啦：' + label + ' 的游戏ID是 ' + value
    : '好，记住啦：' + label + ' 的外号是' + value
}
