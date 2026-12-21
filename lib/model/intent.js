/**
 * 入向意图判定（纯逻辑）：把「这条 QQ 群消息算什么意图 / 该走哪条路」里
 * 不依赖运行状态的部分收成纯函数，供 controller/intent.js 的意图编排器调用。
 *
 * 纪律：**永不抛异常**、不碰定时器、不发消息、不读写文件、不认识 OneBot。
 * 设计见 docs/intent.md。
 */

import { isPuffCall } from './puff-policy.js'

/** 直通原因合并优先级（高 → 低）：同批消息取最高的那个当主原因，都不命中按 file。 */
export const BYPASS_REASON_PRIORITY = Object.freeze(['mention', 'reply', 'command', 'proxy', 'poke', 'about', 'followup', 'join'])

/**
 * 同批直通消息的原因 → 本轮主原因（v0.18.0 起按固定优先级合并，未知原因落到 file）。
 *
 * @param {string[]} reasons - 同批消息各自命中的直通原因
 * @returns {string}
 */
export function pickBypassReason(reasons) {
  const list = Array.isArray(reasons) ? reasons : []
  for (const reason of BYPASS_REASON_PRIORITY) {
    if (list.includes(reason)) return reason
  }
  return 'file'
}

/**
 * 称呼判定（v0.34.4 起「只接直接找她的话」）：这条消息是不是直接在找芋圆。
 *
 * - 正文含「芋圆」或命中叫法（芋圆 / 圆圆 / 泡芙…）→ 点名；即使同时 @ 了别人也算
 * - 引用她的消息（replyToSelf）/ 40 秒内追问（followUp）/ 显式命令前缀（commandPrefixed）
 *   依赖运行状态，由调用方算好传入
 *
 * @returns {{ literalName: boolean, addressedByName: boolean, replyToSelf: boolean, followUp: boolean, commandPrefixed: boolean, addressed: boolean }}
 */
export function classifyAddressing(event, { replyToSelf = false, followUp = false, commandPrefixed = false } = {}) {
  const literalName = String(event?.text ?? '').includes('芋圆')
  const addressedByName = literalName || isPuffCall({ ...event, mentionsOthers: false })
  return {
    literalName,
    addressedByName,
    replyToSelf: replyToSelf === true,
    followUp: followUp === true,
    commandPrefixed: commandPrefixed === true,
    addressed: event?.mentionsSelf === true || addressedByName || replyToSelf === true || commandPrefixed === true || followUp === true,
  }
}

/**
 * 这条消息是不是在跟别的 bot（或替 bot 传话的人）说话（v0.32.8 / v0.33.4）：
 * 发言人 / 被 @ 的人是登记的 bot，或正文包含登记的 bot 名字。
 */
export function isBotDirected(event, { botIds, botNames } = {}) {
  const ids = botIds instanceof Set ? botIds : new Set()
  if (ids.has(String(event?.userId ?? ''))) return true
  const atTargets = Array.isArray(event?.atTargets) ? event.atTargets.map((qq) => String(qq)) : []
  if (atTargets.some((qq) => ids.has(qq))) return true
  const text = String(event?.text ?? '')
  const names = Array.isArray(botNames) ? botNames : []
  return names.some((name) => text.includes(name))
}
