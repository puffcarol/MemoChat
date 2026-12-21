import { isPuffCall } from './puff-policy.js'
export const BYPASS_REASON_PRIORITY = Object.freeze(['mention', 'reply', 'command', 'proxy', 'poke', 'about', 'followup', 'join'])
export function pickBypassReason(reasons) {
  const list = Array.isArray(reasons) ? reasons : []
  for (const reason of BYPASS_REASON_PRIORITY) { if (list.includes(reason)) return reason }
  return 'file'
}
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
export function isBotDirected(event, { botIds, botNames } = {}) {
  const ids = botIds instanceof Set ? botIds : new Set()
  if (ids.has(String(event?.userId ?? ''))) return true
  const atTargets = Array.isArray(event?.atTargets) ? event.atTargets.map((qq) => String(qq)) : []
  if (atTargets.some((qq) => ids.has(qq))) return true
  const text = String(event?.text ?? '')
  const names = Array.isArray(botNames) ? botNames : []
  return names.some((name) => text.includes(name))
}
