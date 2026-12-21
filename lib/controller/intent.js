/**
 * 入向意图编排器（Intent Orchestrator，见 docs/intent.md）。
 *
 * 一条入向群消息进 DSH 会话之前，要按固定优先级过一串「意图关卡」：
 * 高峰期点名过滤 → 静音指令 / 闭嘴 → 引用与转发补全 → 入向拦截器 → 拉黑 →
 * 别的 bot 对话冷却 → 命令层 → 称呼判定 → 代答 → 固定问答（花费 / 记忆 /
 * 我是谁 / 人设 / 亲属 …）→ 直通（@ / 引用 / 命令前缀 / 追问）→ 静默。
 *
 * 本模块只负责「按什么顺序判定、判定成什么路由」；真正的副作用（发消息、
 * 写记录、定时器、派发会话、闸门调度）全部由 relay 通过 deps 注入。
 * `proceed(event)` 返回结构化路由，供观察与单测：
 *   { route: 'ignored', reason }   不接，reason 说明被哪一关拦下
 *   { route: 'handled', intent }   已由某个确定性意图处理（命令 / 静音指令 / 固定问答）
 *   { route: 'bypass', reason }    已交给直通缓冲（mention / reply / command / followup …）
 *   { route: 'proxy' }             已交给代答直通
 *
 * 纪律：这里的判定顺序与日志文案必须与迁移前 relay.js 的 proceedInbound 一致；
 * 新增关卡一律走 deps 注入或 model/intent.js 的纯函数。
 */

import { canRunCommand, formatActiveJoinControlReply, formatSpeechControlReply, isSpeechOwner, parseActiveJoinControl, parseCommand, parseSpeechControl } from '../model/commands.js'
import { detectForwardId } from '../model/forward.js'
import { classifyAddressing, isBotDirected } from '../model/intent.js'
import { isWhoQuestion, parseBotNames, parseBots, stripBotAddress } from '../model/lottery.js'
import { isPuffCall } from '../model/puff-policy.js'
import { isDeepSeekPeakHour } from '../model/usage.js'
import { bypassReason, detectCommand } from './onebot/codec.js'

/** 其他 bot（或替 bot 传话的人）每群最多 10 分钟理一次（v0.32.8）。 */
export const BOT_REPLY_INTERVAL_MS = 10 * 60 * 1000

/**
 * 创建入向意图编排器。
 *
 * @param deps - relay 注入的副作用能力与共享状态（键名即职责，见 docs/intent.md §3）：
 *   log / now / config                    日志、时钟、配置
 *   isStopped                              relay 是否已停止（异步补全后复查）
 *   memberDirectory / groupMemory / owKnowledge / interceptors
 *   botReplyAt / kinWarnedAt / bypassBuffers   共享 Map（bot 冷却 / 亲属警告 / 直通缓冲）
 *   isSpeechMuted / setSpeechMuted / clearGroupSpeech
 *   resolveQuoted / quotedImageRecords / resolveForward
 *   isBlockedUser / isBotMessage / isPuffFollowUp
 *   handleCommand / scheduleBypass / scheduleProxyReply / digestDenied / lotteryNoteFor / isQuoteLoop
 *   answerOwnerCostQuestion / handleOwnerMemoryCommand / answerSelfWhoQuestion /
 *   answerSelfGameIdQuestion / answerAgeQuestion / answerPersonaQuestion / answerBotWhoQuestion /
 *   answerWhoBestQuestion / answerMotherQuestion / answerMentionedWho / answerKnownWhoQuestion /
 *   isGenericWhoQuestion / unknownWhoNote
 *   sendChunk / enqueueSend / markSpoken / sendSystemReply
 */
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
    // 高峰时段每条消息都必须重新 @ 她或包含「芋圆」。
    if (isDeepSeekPeakHour(now()) && event.mentionsSelf !== true && !literalName) return ignored('peak-hour')
    try { memberDirectory.update(event.groupId, [{ user_id: event.userId, card: event.sender?.card, nickname: event.sender?.nickname }]) }
    catch (error) { log.warn('[relay] 成员记忆写入失败：' + String(error?.message ?? error)) }
    // 静音指令（v0.34.0）：主人 @ 芋圆说「闭嘴」/「张嘴」。
    // 放在审批 / 拉黑 / 命令 / 直通 / 闸门之前——闭嘴后只有主人能解除，其他消息一律不派发。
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
    // 引用消息（v0.34.3）：先反查被引用的原消息，把正文 / 作者 / 图片带给本轮。
    // 必须在直通 / 闸门判定之前完成，prompt 里才会出现「↳ 引用 …」。
    const ownMedia = Array.isArray(event.media) ? event.media : []
    const quoted = await resolveQuoted(event)
    if (isStopped()) return ignored('stopped')
    event.quoted = quoted
    if (quoted !== null) {
      const quotedImages = quotedImageRecords(quoted)
      event.media = quotedImages.length > 0 ? [...ownMedia, ...quotedImages] : ownMedia
    }
    // 直接 @ 芋圆 再转发一段聊天记录（v0.34.17）：转发本身没有正文，
    // 不去 get_forward_msg 的话这一轮只剩一个 @ 标记，模型只能瞎猜。
    const forwardId = detectForwardId(event.segments, event.rawMessage)
    if (forwardId !== '' && (event.mentionsSelf === true || isPuffCall(event))) {
      const forward = await resolveForward(event.groupId, forwardId, event, { withImages: true })
      if (isStopped()) return ignored('stopped')
      if (forward !== null) event.forward = forward
    }
    // 审批桥等入向拦截器优先消费（例如审批等待期间的「同意 / 拒绝」）。
    for (const intercept of interceptors) {
      try {
        if (intercept(event) === true) return handled('interceptor')
      } catch (error) {
        log.warn('[relay] 入向拦截器异常（已忽略）：' + String(error?.message ?? error))
      }
    }
    // 其他 bot（v0.32.8；v0.33.4 人类对着 bot 说话也算）：每群 10 分钟最多理一次。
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
    // 命令层（v0.11.0）：/new /stop /status /help；只认白名单命令名，其余照旧走直通 / 闸门。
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

    // 只接直接找她的话（v0.34.4）：@她 / 正文叫她的名字 / 引用她的消息。
    // 普通聊天、OW 英雄讨论、别人问「这是谁」都不再自动接，避免她冒出来刷存在感。
    const replyToId = typeof event.replyToId === 'string' ? event.replyToId : ''
    const replyToSelf = replyToId !== '' && isBotMessage(event.groupId, replyToId)
    // 她刚回完话的 40 秒内，对方继续追问不需要重新喊名字（v0.34.5；v0.34.21 收紧到 60 秒；v0.34.49 收到 40 秒）。
    const followUp = isPuffFollowUp(event)
    // 显式的 /dsh 前缀也算在跟她说话（命令层之外保留直通转发）。
    const commandPrefixed = detectCommand(event.text, config.commandPrefixes)
    const addressing = classifyAddressing(event, { replyToSelf, followUp, commandPrefixed })
    if (digestDenied(event.groupId, [event])) {
      if (addressing.addressed) await sendSystemReply(event.groupId, '这个只有妈咪能总结')
      return ignored('digest-denied')
    }
    if (!addressing.addressed) {
      // 显式启用的代答是点名规则的例外；仍受前面的静音及 bot 防循环限制。
      if (await scheduleProxyReply(event)) return { route: 'proxy' }
      // DeepSeek 空闲（优惠）时段：按冷却 / 每小时 / 每天上限适度活跃接话。
      if (!isDeepSeekPeakHour(now()) && typeof shouldOffpeakJoin === 'function' && shouldOffpeakJoin(event)) {
        scheduleBypass(event, 'join')
        return bypassed('join')
      }
      log.info('[relay] 没提到她，不接（群 ' + String(event.groupId) + ' 用户 ' + String(event.userId) + '）')
      return ignored('not-addressed')
    }

    // 「今天花了多少钱」（v0.34.40）：主人专属，宿主直接回账本，不进模型。
    if (await answerOwnerCostQuestion(event)) return handled('owner-cost')

    // 「记住 … 的外号是 …」（v0.34.45）：主人专属，宿主直接写群成员表，不进模型。
    if (await handleOwnerMemoryCommand(event)) return handled('owner-memory')

    // 「我是谁」（v0.32.0）：回提问者自己的名字，不抽群友。
    if (await answerSelfWhoQuestion(event)) return handled('self-who')

    // 「我的游戏ID是什么」（v0.34.45）：按 QQ 从群成员表答自己那条。
    if (await answerSelfGameIdQuestion(event)) return handled('self-game-id')

    // 「你是什么人设 / 你的设定是什么」（v0.33.6）：只回「你猜」，不交代设定。
    if (await answerAgeQuestion(event)) return handled('age')
    if (await answerPersonaQuestion(event)) return handled('persona')

    // 「你是谁 / 你谁啊」（v0.32.9）：回自己的名字，别随机点群友。
    if (await answerBotWhoQuestion(event)) return handled('bot-who')

    // 「谁玩 X 最厉害」（v0.32.0；v0.34.35 记忆里没有就交给模型照实说，不再卖萌）。
    if (await answerWhoBestQuestion(event)) return handled('who-best')

    // @某人 问「他是谁」（v0.32.6）：按 @ 的 QQ 查记忆，回他的绰号。
    if (await answerMentionedWho(event)) return handled('mentioned-who')

    // 「XX 是谁」（v0.32.5）：记忆人物表里有就回群名片；没有就交给模型先联网查（v0.34.35），不随机抽人。
    if (await answerKnownWhoQuestion(event)) return handled('known-who')
    // 没有明确对象的「这是谁 / 谁啊 / 谁说的」：交回模型按引用 / 上下文认人，不再卖萌（v0.34.35）。
    if (isGenericWhoQuestion(event) && typeof event.lookupNote !== 'string') event.lookupNote = unknownWhoNote('')
    // 保持原身份问句无需喊名字的体验，已知 OW 对象改走有来源的百科回答。
    if (event.mentionsOthers !== true && isWhoQuestion(stripBotAddress(event.text)) && owKnowledge.isQuery(event.text)) {
      scheduleBypass(event, 'mention')
      return bypassed('mention')
    }

    // 直通：@ bot / 引用 **bot 自己的** 消息 / 命令前缀；引用别人的消息不算（v0.18.0）。
    // 群友抽签（v0.28.0；v0.34.12 只保留「什么 / 什么N」的原话，不再随机点人）。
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
    // @ 别人（含 @全体成员）默认不是在跟 bot 说话：只落聊天日志，不进闸门、不触发会话。
    // v0.34.38：但正文点名她时仍算找她——「芋圆，他咋了」+ @菈菈 这种要先问人再问她的说法
    // 以前被这条整条吞掉（OW 群 2026-11-01 01:07 的静默就出在这里），现在让点名优先。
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
    // v0.34.5：她刚回完话的 40 秒内，对方继续追问直接接，不用重新喊名字（v0.34.21 收紧到 60 秒，v0.34.49 收到 40 秒）。
    if (addressing.followUp) {
      scheduleBypass(event, 'followup')
      return bypassed('followup')
    }
    // v0.34.4：不再做「说她 / 接续 / 主动接话」这类没喊名字的自动回复；
    // 走到这里还没被认成直通的消息一律静默。
    log.info('[relay] 已喊她但没有可直通的内容，不接（群 ' + String(event.groupId) + ' 消息 ' + String(event.messageId) + '）')
    return ignored('no-route')
  }

  return { proceed }
}
