const MEMORY_TRIGGER_RE = /^(?:请|麻烦)?\s*(?:帮我|给我)?\s*(?:记一下|记住一下|记住|记下|记着|记牢|记得|记录一下|记录|存一下)\s*/u
const ALIAS_FIELDS = Object.freeze(['外号', '别名', '叫法', '称呼', '绰号', '昵称'])
const FIELD_PATTERN = '(?:外号|别名|叫法|称呼|绰号|昵称|游戏\\s*(?:id|号|账号)|ow\\s*(?:id|号|账号)|亚服\\s*(?:id|号|账号)|国服\\s*(?:id|号|账号)|id|账号)'
const MEMORY_COMMAND_RE = new RegExp(
  '^(.+?)\\s*(?:的)?\\s*(' + FIELD_PATTERN + ')\\s*(?:是|叫|为|叫成|改成|记成|记作|[:：=])\\s*(.+)$',
  'iu',
)
export const MEMORY_OWNER_ONLY_REPLY = '这个只有妈咪能记呀'
export const MEMORY_ALIAS_MAX_CHARS = 40
export const MEMORY_GAME_ID_MAX_CHARS = 60
export function cleanMemoryValue(raw) {
  let value = String(raw ?? '').trim()
  for (let i = 0; i < 3; i += 1) {
    const before = value
    value = value.replace(/^[「『“"‘'《]+/u, '').replace(/[」』”"’'》]+$/u, '').trim()
    value = value.replace(/[。.!！?？,，、~～]+$/u, '').trim()
    if (value === before) break
  }
  return value
}
export function validateMemoryValue(kind, raw) {
  const value = cleanMemoryValue(raw)
  if (value === '') return { ok: false, reason: 'empty' }
  if (/[\u0000-\u001f\u007f-\u009f]/u.test(value)) return { ok: false, reason: 'control' }
  const limit = kind === 'gameId' ? MEMORY_GAME_ID_MAX_CHARS : MEMORY_ALIAS_MAX_CHARS
  if (Array.from(value).length > limit) return { ok: false, reason: 'too-long' }
  if (kind === 'gameId' && !/#\d+(?!\d)/u.test(value)) return { ok: false, reason: 'invalid' }
  return { ok: true, value }
}
export function parseMemoryCommand(text) {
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
  if (/^(?:什么|啥|谁|哪个|哪位|多少|几点)/u.test(value)) return null
  return { kind, field, target, value }
}
function personLabel(person) { return String(person?.card || person?.nickname || person?.qq || '').trim() }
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
  if (result.already === true) { return kind === 'gameId' ? '这个游戏ID我记着呀，' + label : '这个外号我记着呀，' + label }
  return kind === 'gameId'
    ? '好，记住啦：' + label + ' 的游戏ID是 ' + value
    : '好，记住啦：' + label + ' 的外号是' + value
}
