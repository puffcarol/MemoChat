import { stripBotAddress } from './lottery.js'

export const SELF_BIRTHDAY = '2026-10-29'
export function isValidBirthday(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })

/** 按本地民用日期算生日差；10月29日为0天，10月31日为2天。 */
export function selfAge(now = Date.now(), birthday = SELF_BIRTHDAY) {
  const parts = Object.fromEntries(localDate.formatToParts(now).map(p => [p.type, p.value]))
  const today = `${parts.year}-${parts.month}-${parts.day}`
  birthday = isValidBirthday(birthday) ? birthday : SELF_BIRTHDAY
  const days = Math.max(0, Math.round((Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) - Date.parse(birthday + 'T00:00:00Z')) / 86400000))
  return { birthday, today, days, ageLabel: days === 0 ? '今天刚诞生' : `诞生${days}天` }
}

export function isSelfAgeQuestion(value) {
  const text = stripBotAddress(String(value ?? '')).replace(/\s+/gu, '')
  return /^(?:(?:你|您)(?:的)?(?:现在|今年|已经|才)?(?:多大|几岁|多少岁|几个月|多少天|年龄|生日|诞生几天|出生几天|出生多久|诞生多久|什么时候出生|什么时候诞生)|(?:多大了|几岁了|多少岁|几个月大|几天大|出生多久|诞生多久|年龄|生日)(?:[呀啊呢吗了]|是|在|哪|什么|多少|[?？]|$))/u.test(text)
    || /^(?:你|您)(?:不是|才|已经|都)?[零〇一二两三四五六七八九十百\d]+(?:个?月|岁|天)(?:大|了|吗)/u.test(text)
}

/**
 * 「我的游戏ID是什么 / 我ID叫啥」（v0.34.45）：从群成员表按 QQ 答自己那条，
 * 不抽群友、不进模型。只认带「游戏 / ow / 服 / id / 账号」的问法，
 * 裸「我的号」会让「我的号和密码」也命中，故意不收。
 */
const SELF_GAME_ID_RE = /我(?:的)?\s*(?:游戏\s*(?:id|号|账号)|ow\s*(?:id|号|账号)|亚服\s*(?:id|号|账号)|国服\s*(?:id|号|账号)|id|账号)\s*(?:是|叫|为)?\s*(?:什么|啥|多少|哪个|哪位|谁|呢|呀|啊|来着|吗|嘛|么|[?？])/iu

export function isSelfGameIdQuestion(value) {
  const text = stripBotAddress(String(value ?? '')).replace(/\s+/gu, '')
  if (text === '' || text.length > 40) return false
  // 「我的 ID 为什么这么丑 / 怎么改」是在聊 ID 本身，不是问「是什么」，别抢答。
  if (/为什么|为啥|怎么|咋|如何/u.test(text)) return false
  return SELF_GAME_ID_RE.test(text)
}

/** 给模型事实与表达方向；称呼回应由模型结合上下文生成。 */
export function selfIdentityNote(messages = []) {
  const notes = []
  const message = [...messages].reverse().find(m => {
    const text = String(m?.text ?? '').trim()
    return /^(?:萌宝宝|宝宝|宝贝|宝子)/u.test(text)
      || /(?:芋圆|圆圆|圈圈|圆子|圆宝|元宝|你)(?:[，,、\s]|是|个|真|好|可爱|小|我的|这个)*萌?(?:宝宝|宝贝|宝子)/u.test(text)
  })
  if (message) {
    const speaker = Array.from(String(message.card || message.nickname || '').replace(/[\r\n\x00-\x1f]/gu, ' ')).slice(0, 24).join('')
    notes.push('亲昵称呼：围绕当前称呼自然接住夸奖，回应到位就收尾。发言人资料：' + JSON.stringify({ name: speaker }))
  }
  return notes.join('；')
}
