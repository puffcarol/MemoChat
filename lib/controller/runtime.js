import { createOneBotClient } from './onebot/client.js'
import { createOneBotApi } from './onebot/api.js'
import { createRelay } from './relay.js'
export function createRelayRuntime({ ctx, logger, mapping, state, chatLog, usageLedger = null, classifier = null, gateLog = null, interceptors = [], configureSessionSettings = null, owKnowledge }) {
  const log = {
    info: (message) => { try { logger?.info?.(message) } catch {} },
    warn: (message) => { try { logger?.warn?.(message) } catch {} },
    error: (message) => { try { logger?.error?.(message) } catch {} },
  }
  let config = null
  let active = null
  let login = null
  function cleanupActive() {
    if (active === null) return
    try { active.relay.stop() } catch (error) { log.warn('[relay] relay 停止失败：' + String(error?.message ?? error)) }
    try { active.client.stop() } catch (error) { log.warn('[relay] client 停止失败：' + String(error?.message ?? error)) }
    active = null
  }
  function applyConfig(nextConfig) {
    cleanupActive()
    config = nextConfig
    login = null
    if (config === null || typeof config !== 'object') return
    const client = createOneBotClient({ wsUrl: config.wsUrl, accessToken: config.accessToken, selfId: config.selfId, reconnect: config.reconnect, logger: logger ?? undefined, })
    client.on('login', (info) => {
      const userId = Number(info?.user_id ?? info?.userId ?? 0)
      login = { userId: Number.isInteger(userId) && userId > 0 ? userId : 0, nickname: typeof info?.nickname === 'string' ? info.nickname : '', }
    })
    const api = createOneBotApi(client)
    const relay = createRelay({
      ctx,
      config,
      logger: logger ?? undefined,
      client,
      api,
      mapping,
      state,
      chatLog,
      classifier,
      gateLog,
      interceptors,
      configureSessionSettings,
      owKnowledge,
      usageLedger,
    })
    active = { client, relay, config }
    relay.start()
    client.start()
    log.info('[relay] 已启动：' + config.wsUrl + '，selfId=' + String(config.selfId)
      + '，群白名单=' + config.groups.join(','))
  }
  function stop() {
    cleanupActive()
    login = null
  }
  function reconnect() {
    if (config === null) return false
    const current = config
    applyConfig(current)
    return true
  }
  async function sendText(groupId, text) {
    if (active === null) throw new Error('relay 尚未启动（可能没有有效配置，或另一个实例正在运行）')
    return active.relay.sendText(groupId, text)
  }
  async function sendImage(groupId, source) {
    if (active === null) throw new Error('relay 尚未启动（可能没有有效配置，或另一个实例正在运行）')
    return active.relay.sendImage(groupId, source)
  }
  async function sendVideo(groupId, source) {
    if (active === null) throw new Error('relay 尚未启动（可能没有有效配置，或另一个实例正在运行）')
    return active.relay.sendVideo(groupId, source)
  }
  async function sendFile(groupId, filePath, name = '') {
    if (active === null) throw new Error('relay 尚未启动（可能没有有效配置，或另一个实例正在运行）')
    return active.relay.sendFile(groupId, filePath, name)
  }
  async function sendPoke(groupId, userId) {
    if (active === null) throw new Error('relay 尚未启动（可能没有有效配置，或另一个实例正在运行）')
    return active.relay.poke(groupId, userId)
  }
  function rotateStatus() {
    if (active === null || typeof active.relay.rotateStatus !== 'function') {
      return { config: null, groups: [] }
    }
    try {
      return active.relay.rotateStatus()
    } catch {
      return { config: null, groups: [] }
    }
  }
  async function rotateNow(groupId) {
    if (active === null || typeof active.relay.rotateNow !== 'function') {
      return { ok: false, code: 'ROTATE_NOT_STARTED', message: 'relay 尚未启动，先保存配置并连接' }
    }
    return active.relay.rotateNow(groupId)
  }
  function summaryView(groupId) {
    if (active === null) throw new Error('relay 尚未启动')
    return active.relay.summaryView(groupId)
  }
  function summaryAction(input) {
    if (active === null) throw new Error('relay 尚未启动')
    return active.relay.summaryAction(input)
  }
  function status() {
    let snapshot = null
    if (active !== null && typeof active.relay.snapshot === 'function') {
      try { snapshot = active.relay.snapshot() } catch {}
    }
    return { started: active !== null, connected: active !== null && active.client.isOpen() === true, login, snapshot, }
  }
  return { applyConfig, stop, reconnect, status, sendText, sendImage, sendVideo, sendFile, sendPoke, rotateStatus, rotateNow, summaryView, summaryAction, getConfig: () => config }
}
