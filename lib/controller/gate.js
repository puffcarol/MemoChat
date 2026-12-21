import { buildBatch, createNullClassifier, fastPathActive, minIntervalRemaining, normalizeDecision } from '../model/gate.js'
import { normalizeMediaRecords } from '../model/media.js'
import { normalizeQuoted } from '../model/prompt.js'
import { PENDING_LIMIT } from '../model/state.js'
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('分类器超时（' + String(ms) + 'ms）')), ms)
    Promise.resolve(promise).then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error) => { clearTimeout(timer); reject(error) },
    )
  })
}
export function createGate({ config, groups = [], state, logger = null, classifier = null, gateLog = null, chatLog = null, dispatch, now = () => Date.now(), timers = null }) {
  const gateConfig = config
  const setTimer = typeof timers?.setTimeout === 'function' ? (fn, ms) => timers.setTimeout(fn, ms) : (fn, ms) => setTimeout(fn, ms)
  const clearTimer = typeof timers?.clearTimeout === 'function' ? (id) => timers.clearTimeout(id) : (id) => clearTimeout(id)
  const log = {
    info: (message) => { try { logger?.info?.(message) } catch {} },
    warn: (message) => { try { logger?.warn?.(message) } catch {} },
    error: (message) => { try { logger?.error?.(message) } catch {} },
  }
  const activeClassifier = classifier !== null && typeof classifier?.classify === 'function'
    ? classifier
    : createNullClassifier()
  const pendingByGroup = new Map()
  const timerTable = new Map()
  const names = new Map()
  let started = false
  let stopped = false
  function hydrate() {
    if (started || stopped) return
    started = true
    for (const groupId of groups) {
      const key = String(groupId)
      const stored = state.get(groupId).pending
      if (stored.length > 0) pendingByGroup.set(key, stored.slice(-PENDING_LIMIT))
    }
  }
  function ensureTimers(key) {
    let entry = timerTable.get(key)
    if (entry === undefined) {
      entry = { debounce: null, slow: null }
      timerTable.set(key, entry)
    }
    return entry
  }
  function clearTimers(key) {
    const entry = timerTable.get(key)
    if (entry === undefined) return
    if (entry.debounce !== null) clearTimer(entry.debounce)
    if (entry.slow !== null) clearTimer(entry.slow)
    timerTable.delete(key)
  }
  function persist(key, extra = {}) {
    state.update(Number(key), { pending: pendingByGroup.get(key) ?? [], ...extra })
  }
  function recentContext(groupId, batch) {
    if (chatLog === null || typeof chatLog?.readRecent !== 'function') return batch
    try {
      const since = now() - Math.max(gateConfig.slowWindow, 6 * 60 * 60 * 1000)
      const recent = chatLog.readRecent(groupId, since)
      if (!Array.isArray(recent) || recent.length === 0) return batch
      const merged = buildBatch(recent, { maxBatchMessages: 60 })
      return merged.length > 0 ? merged : batch
    } catch (error) {
      log.warn('[gate] 读取聊天上下文失败（退回本批）：' + String(error?.message ?? error))
      return batch
    }
  }
  function armDebounce(key, delay = gateConfig.debounce) {
    const entry = ensureTimers(key)
    if (entry.debounce !== null) clearTimer(entry.debounce)
    entry.debounce = setTimer(() => {
      entry.debounce = null
      void evaluate(key, 'fast')
    }, Math.max(0, delay))
  }
  function armSlow(key) {
    const entry = ensureTimers(key)
    if (entry.slow !== null) return
    entry.slow = setTimer(() => {
      entry.slow = null
      void evaluate(key, 'slow')
    }, gateConfig.slowTimer)
  }
  function logDecision(key, trigger, messages, decision, costMs) {
    log.info('[gate] 决策 group=' + key + ' trigger=' + trigger
      + ' batch=' + String(messages.length)
      + ' reply=' + String(decision.reply)
      + ' confidence=' + String(decision.confidence)
      + ' reason=' + (decision.reason === '' ? '-' : decision.reason)
      + ' cost=' + String(costMs) + 'ms')
  }
  async function evaluate(key, trigger) {
    if (stopped) return
    clearTimers(key)
    const groupId = Number(key)
    const stored = state.get(groupId)
    if (stored.dshBusy === true) {
      armDebounce(key)
      return
    }
    let messages = pendingByGroup.get(key) ?? []
    if (messages.length === 0) return
    if (trigger === 'slow') {
      const cutoff = now() - gateConfig.slowWindow
      messages = messages.filter((item) => Number(item.time) >= cutoff)
      if (messages.length === 0) {
        pendingByGroup.set(key, [])
        persist(key)
        return
      }
    }
    messages = messages.slice().sort((left, right) => Number(left.time ?? 0) - Number(right.time ?? 0))
    const wait = minIntervalRemaining({ now: now(), lastReplyAt: stored.lastReplyAt, config: gateConfig })
    if (wait > 0) {
      armDebounce(key, wait)
      return
    }
    state.update(groupId, { evaluating: true })
    const batch = buildBatch(messages, { maxBatchMessages: gateConfig.maxBatchMessages })
    const context = recentContext(groupId, batch)
    const startedAt = now()
    let decision
    try {
      const raw = await withTimeout(activeClassifier.classify({
        groupId,
        groupName: names.get(key) ?? '',
        trigger,
        messages: context,
        batch,
      }), gateConfig.classifierTimeoutMs)
      decision = normalizeDecision(raw)
    } catch (error) {
      decision = normalizeDecision(null)
      log.warn('[gate] 分类器失败（按不接话处理）：' + String(error?.message ?? error))
    }
    state.update(groupId, { evaluating: false })
    const costMs = now() - startedAt
    logDecision(key, trigger, batch, decision, costMs)
    if (gateLog !== null) {
      try {
        gateLog.append({
          time: now(),
          groupId,
          trigger,
          batch: batch.length,
          reply: decision.reply,
          confidence: decision.confidence,
          reason: decision.reason,
          costMs,
          messageIds: batch.map((item) => item.messageId).filter((id) => id !== ''),
        })
      } catch (error) { log.warn('[gate] 决策日志写入失败：' + String(error?.message ?? error)) }
    }
    pendingByGroup.set(key, [])
    persist(key)
    if (decision.reply !== true) return
    clearTimers(key)
    try {
      await dispatch(batch, decision, { groupId, groupName: names.get(key) ?? '', trigger })
    } catch (error) { log.error('[gate] 派发失败：' + String(error?.message ?? error)) }
  }
  function ingest(event) {
    if (stopped || gateConfig.enabled !== true) return
    const groupId = Number(event?.groupId)
    if (!Number.isInteger(groupId) || groupId <= 0) return
    if (typeof event.text !== 'string' || event.text.trim() === '') return
    const key = String(groupId)
    if (typeof event.groupName === 'string' && event.groupName !== '') names.set(key, event.groupName)
    const list = pendingByGroup.get(key) ?? []
    const record = {
      messageId: String(event.messageId ?? ''),
      groupId: String(groupId),
      userId: String(event.userId ?? ''),
      nickname: typeof event.sender?.card === 'string' && event.sender.card !== ''
        ? event.sender.card
        : (typeof event.sender?.nickname === 'string' ? event.sender.nickname : ''),
      card: typeof event.sender?.card === 'string' ? event.sender.card : '',
      role: typeof event.sender?.role === 'string' ? event.sender.role : '',
      text: typeof event.text === 'string' ? event.text : '',
      time: Number.isFinite(event.timeMs) && event.timeMs > 0 ? event.timeMs : now(),
      mentionsSelf: event.mentionsSelf === true,
      replyToId: typeof event.replyToId === 'string' ? event.replyToId : '',
      quoted: normalizeQuoted(event.quoted),
    }
    const media = normalizeMediaRecords(event.media)
    if (media.length > 0) record.media = media
    if (record.messageId !== '' && list.some((item) => item.messageId === record.messageId)) return
    list.push(record)
    if (list.length > PENDING_LIMIT) list.splice(0, list.length - PENDING_LIMIT)
    pendingByGroup.set(key, list)
    persist(key, { lastUserMessageAt: now() })
    const stored = state.get(groupId)
    if (fastPathActive({ now: now(), lastBotSpeakAt: stored.lastBotSpeakAt, config: gateConfig })) {
      armDebounce(key)
    } else { armSlow(key) }
  }
  function noteBotSpoke(groupId) {
    const key = String(groupId)
    clearTimers(key)
    if (!pendingByGroup.has(key)) return
    pendingByGroup.set(key, [])
    persist(key)
  }
  function clearGroup(groupId) {
    const key = String(groupId)
    clearTimers(key)
    pendingByGroup.delete(key)
    state.update(Number(groupId), { pending: [], evaluating: false })
  }
  function snapshot() {
    let pendingMessages = 0
    let pendingGroups = 0
    for (const list of pendingByGroup.values()) {
      if (list.length === 0) continue
      pendingMessages += list.length
      pendingGroups += 1
    }
    return { pendingMessages, pendingGroups, timers: timerTable.size }
  }
  function start() { hydrate() }
  function stop() {
    stopped = true
    for (const key of [...timerTable.keys()]) clearTimers(key)
    pendingByGroup.clear()
    names.clear()
  }
  return { start, stop, ingest, noteBotSpoke, snapshot, clearGroup }
}
