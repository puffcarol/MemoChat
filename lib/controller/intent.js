import { canRunCommand, formatActiveJoinControlReply, formatSpeechControlReply, isSpeechOwner, parseActiveJoinControl, parseCommand, parseSpeechControl } from '../model/commands.js'
import { detectForwardId } from '../model/forward.js'
import { classifyAddressing, isBotDirected } from '../model/intent.js'
import { isWhoQuestion, parseBotNames, parseBots, stripBotAddress } from '../model/lottery.js'
import { isPuffCall } from '../model/puff-policy.js'
import { isDeepSeekPeakHour } from '../model/usage.js'
import { bypassReason, detectCommand } from './onebot/codec.js'
export const BOT_REPLY_INTERVAL_MS = 10 * 60 * 1000
export function createIntentOrchestrator(deps) {
  const {
    log, now, config,
    isStopped,
    memberDirectory, groupMemory, owKnowledge, interceptors,
    botReplyAt, bypassBuffers,
    isSpeechMuted, setSpeechMuted, clearGroupSpeech,
    isActiveJoinEnabled, setActiveJoinEnabled,
    resolveQuoted, quotedImageRecords, resolveForward,
    isBotMessage, isPuffFollowUp, shouldOffpeakJoin,
    handleCommand, scheduleBypass, scheduleProxyReply,
    digestDenied, lotteryNoteFor, isQuoteLoop,
    answerOwnerCostQuestion, handleOwnerMemoryCommand,
    answerSelfWhoQuestion, answerSelfGameIdQuestion,
    answerAgeQuestion, answerPersonaQuestion, answerBotWhoQuestion,
    answerWhoBestQuestion, answerMentionedWho,
    answerKnownWhoQuestion, isGenericWhoQuestion, unknownWhoNote,
    sendSystemReply,
  } = deps
  const ignored = (reason) => ({ route: 'ignored', reason })
  const handled = (intent) => ({ route: 'handled', intent })
  const bypassed = (reason) => ({ route: 'bypass', reason })
  async function proceed(event) {
    const literalName = String(event.text ?? '').includes('芋圆')
    if (isDeepSeekPeakHour(now()) && event.mentionsSelf !== true && !literalName) return ignored('peak-hour')
    try { memberDirectory.update(event.groupId, [{ user_id: event.userId, card: event.sender?.card, nickname: event.sender?.nickname }]) }
    catch (error) { log.warn('[relay] 成员记忆写入失败：' + String(error?.message ?? error)) }
    if (event.kind === 'group-message') {
      const control = parseSpeechControl(event.text)
      if (control !== null) {
        if (!isSpeechOwner(event, config.ownerQq)) {
          log.info('[relay] 忽略静音指令（不是主人）：' + control + ' 群 ' + String(event.groupId) + ' 用户 ' + String(event.userId))
          return ignored('speech-control-not-owner')
        }
        if (event.mentionsSelf !== true) {
          log.info('[relay] 忽略静音指令（没有 @ 芋圆）：' + control + ' 群 ' + String(event.groupId) + ' 用户 ' + String(event.userId))
          return ignored('speech-control-not-mentioned')
        }
        const wasMuted = isSpeechMuted(event.groupId)
        if (!setSpeechMuted(event.groupId, control === 'mute', event.userId)) return ignored('speech-control-refused')
        if (control === 'mute') {
          log.info('[relay] 主人要求闭嘴，本群停止发言（群 ' + String(event.groupId) + '）')
          clearGroupSpeech(event.groupId)
          return handled('speech-mute')
        }
        log.info('[relay] 主人要求张嘴，本群恢复发言（群 ' + String(event.groupId) + '）')
        await sendSystemReply(event.groupId, formatSpeechControlReply('unmute', { wasMuted }), { force: true })
        return handled('speech-unmute')
      }
      if (isSpeechMuted(event.groupId)) {
        log.info('[relay] 本群已闭嘴，忽略消息（群 ' + String(event.groupId) + ' 用户 ' + String(event.userId) + '）')
        return ignored('muted')
      }
      const activeControl = parseActiveJoinControl(event.text)
      if (activeControl !== null && typeof isActiveJoinEnabled === 'function' && typeof setActiveJoinEnabled === 'function') {
        if (!isSpeechOwner(event, config.ownerQq)) {
          log.info('[relay] 忽略活跃模式指令（不是主人）：' + activeControl + ' 群 ' + String(event.groupId) + ' 用户 ' + String(event.userId))
          return ignored('active-join-not-owner')
        }
        if (event.mentionsSelf !== true) {
          log.info('[relay] 忽略活跃模式指令（没有 @ 芋圆）：' + activeControl + ' 群 ' + String(event.groupId) + ' 用户 ' + String(event.userId))
          return ignored('active-join-not-mentioned')
        }
        const wasEnabled = isActiveJoinEnabled(event.groupId)
        const nextEnabled = activeControl === 'enable'
        if (!setActiveJoinEnabled(event.groupId, nextEnabled, event.userId)) return ignored('active-join-refused')
        log.info('[relay] 主人' + (nextEnabled ? '开启' : '关闭') + '活跃接话模式（群 ' + String(event.groupId) + '）')
        await sendSystemReply(event.groupId, formatActiveJoinControlReply(activeControl, { wasEnabled }))
        return handled(nextEnabled ? 'active-join-enable' : 'active-join-disable')
      }
    }
    const ownMedia = Array.isArray(event.media) ? event.media : []
    const quoted = await resolveQuoted(event)
    if (isStopped()) return ignored('stopped')
    event.quoted = quoted
    if (quoted !== null) {
      const quotedImages = quotedImageRecords(quoted)
      event.media = quotedImages.length > 0 ? [...ownMedia, ...quotedImages] : ownMedia
    }
    const forwardId = detectForwardId(event.segments, event.rawMessage)
    if (forwardId !== '' && (event.mentionsSelf === true || isPuffCall(event))) {
      const forward = await resolveForward(event.groupId, forwardId, event, { withImages: true })
      if (isStopped()) return ignored('stopped')
      if (forward !== null) event.forward = forward
    }
    for (const intercept of interceptors) {
      try {
        if (intercept(event) === true) return handled('interceptor')
      } catch (error) { log.warn('[relay] 入向拦截器异常（已忽略）：' + String(error?.message ?? error)) }
    }
    const botMemory = groupMemory.rawFor(event.groupId)
    const botIds = parseBots(botMemory)
    const botNames = parseBotNames(botMemory)
    if (isBotDirected(event, { botIds, botNames }) && !literalName) {
      const replyId = typeof event.replyToId === 'string' ? event.replyToId : ''
      const addressed = event.mentionsSelf === true || isPuffCall(event) || (replyId !== '' && isBotMessage(event.groupId, replyId))
      if (!addressed) {
        log.info('[relay] 在跟别的 bot 说话、没喊她，不接（群 ' + String(event.groupId) + ' 用户 ' + String(event.userId) + '）')
        return ignored('bot-directed')
      }
      const botKey = String(event.groupId)
      if (now() - (botReplyAt.get(botKey) ?? 0) < BOT_REPLY_INTERVAL_MS) {
        log.info('[relay] 10 分钟内已理过其他 bot，这次不接（群 ' + String(event.groupId) + ' 用户 ' + String(event.userId) + '）')
        return ignored('bot-cooldown')
      }
      botReplyAt.set(botKey, now())
    }
    const command = config.commands?.enabled === false
      ? null
      : parseCommand(event.text, { prefixes: config.commandPrefixes, bare: config.commands?.bare !== false })
    if (command !== null) {
      if (!canRunCommand(event, config.commands?.roles)) {
        log.info('[relay] 忽略命令（角色不足 ' + String(event.sender?.role ?? '') + '）：' + command.name + ' 群 ' + String(event.groupId))
        return ignored('command-role')
      }
      log.info('[relay] 执行命令：' + command.name + ' 群 ' + String(event.groupId) + ' 消息 ' + String(event.messageId))
      void handleCommand(event, command)
      return handled('command')
    }
    const replyToId = typeof event.replyToId === 'string' ? event.replyToId : ''
    const replyToSelf = replyToId !== '' && isBotMessage(event.groupId, replyToId)
    const followUp = isPuffFollowUp(event)
    const commandPrefixed = detectCommand(event.text, config.commandPrefixes)
    const addressing = classifyAddressing(event, { replyToSelf, followUp, commandPrefixed })
    if (digestDenied(event.groupId, [event])) {
      if (addressing.addressed) await sendSystemReply(event.groupId, '这个只有妈咪能总结')
      return ignored('digest-denied')
    }
    if (!addressing.addressed) {
      if (await scheduleProxyReply(event)) return { route: 'proxy' }
      if (!isDeepSeekPeakHour(now()) && typeof shouldOffpeakJoin === 'function' && shouldOffpeakJoin(event)) {
        scheduleBypass(event, 'join')
        return bypassed('join')
      }
      log.info('[relay] 没提到她，不接（群 ' + String(event.groupId) + ' 用户 ' + String(event.userId) + '）')
      return ignored('not-addressed')
    }
    if (await answerOwnerCostQuestion(event)) return handled('owner-cost')
    if (await handleOwnerMemoryCommand(event)) return handled('owner-memory')
    if (await answerSelfWhoQuestion(event)) return handled('self-who')
    if (await answerSelfGameIdQuestion(event)) return handled('self-game-id')
    if (await answerAgeQuestion(event)) return handled('age')
    if (await answerPersonaQuestion(event)) return handled('persona')
    if (await answerBotWhoQuestion(event)) return handled('bot-who')
    if (await answerWhoBestQuestion(event)) return handled('who-best')
    if (await answerMentionedWho(event)) return handled('mentioned-who')
    if (await answerKnownWhoQuestion(event)) return handled('known-who')
    if (isGenericWhoQuestion(event) && typeof event.lookupNote !== 'string') event.lookupNote = unknownWhoNote('')
    if (event.mentionsOthers !== true && isWhoQuestion(stripBotAddress(event.text)) && owKnowledge.isQuery(event.text)) {
      scheduleBypass(event, 'mention')
      return bypassed('mention')
    }
    const lotteryNote = await lotteryNoteFor(event, replyToSelf)
    if (lotteryNote !== '') event.lotteryNote = lotteryNote
    const bypass = bypassReason(event, { commandPrefixes: config.commandPrefixes, replyToSelf })
    if (bypass.bypass && config.gate.mentionBypass !== false) {
      if (!literalName && bypass.reason === 'reply' && isQuoteLoop(event.groupId, event.userId)) {
        log.info('[relay] 同一人反复引用她，按机器人循环处理先不接（群 ' + String(event.groupId) + ' 用户 ' + String(event.userId) + '）')
        return ignored('quote-loop')
      }
      scheduleBypass(event, bypass.reason)
      return bypassed(bypass.reason)
    }
    if (event.mentionsSelf !== true && event.mentionsOthers === true && !addressing.addressedByName) {
      log.info('[relay] 消息 @ 了其他人、也没点名她，不触发会话（群 ' + String(event.groupId) + ' 消息 ' + String(event.messageId) + '）')
      return ignored('mentions-others')
    }
    const active = bypassBuffers.get(String(event.groupId) + ':' + String(event.userId))
    if (active?.messages.some(message => String(message.userId) === String(event.userId))) {
      scheduleBypass(event, 'mention')
      return bypassed('mention')
    }
    if (addressing.addressedByName || isPuffCall(event)) {
      scheduleBypass(event, 'mention')
      return bypassed('mention')
    }
    if (addressing.followUp) {
      scheduleBypass(event, 'followup')
      return bypassed('followup')
    }
    log.info('[relay] 已喊她但没有可直通的内容，不接（群 ' + String(event.groupId) + ' 消息 ' + String(event.messageId) + '）')
    return ignored('no-route')
  }
  return { proceed }
}
