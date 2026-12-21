import { isAbsolute, join } from 'node:path'
import { homedir } from 'node:os'
import { createSettingsStore, maskConfig, pickEditable, resolveConfig } from './model/settings.js'
import { DEFAULT_COMFY, normalizeComfyConfig } from './model/comfy.js'
import { DEFAULT_ENVIRONMENT } from './model/env.js'
import { PRESET_LIMIT, createPresetStore, normalizePreset, presetView } from './model/presets.js'
import { createJevClassifier } from './model/jev.js'
import { createNullClassifier, resolveJevApiKey } from './model/gate.js'
import { createMappingStore } from './model/mapping.js'
import { acquireLock, createStateStore, migrateLegacyState } from './model/state.js'
import { CHAT_MIGRATION_MARKER, createChatLog, migrateLegacyChatLogs } from './model/chat-log.js'
import { normalizeCleanupDays, pruneChatAndMedia } from './model/cleanup.js'
import { PANEL_MESSAGES_WINDOW_MS, normalizeMessagesQuery, panelMessages } from './model/panel.js'
import { createGateLog } from './model/gate-log.js'
import { chatRootFor, ensureRelayDir, projectDirFor } from './model/project.js'
import { createRelayRuntime } from './controller/runtime.js'
import { createPresetController } from './controller/presets.js'
import { createComfyController } from './controller/comfy.js'
import { createEnvController } from './controller/env.js'
import { createConfigRoutes } from './controller/config-routes.js'
import { createOwKnowledgeStore } from './model/ow-knowledge.js'
import { createMemberDirectory } from './model/member-directory.js'
import { createUsageLedger } from './model/usage.js'
import { createOwRememberTool } from './controller/ow-tools.js'
import { createQqGroupChatTool, createQqPokeTool, createQqSendTool } from './controller/tools.js'
import { createCrossGroupChatReader } from './controller/cross-group-chat.js'
import { createApprovalBridge } from './controller/approval.js'
export const name = 'dsh-qq-relay'
export function apply(ctx, config) {
  let logger
  try { logger = ctx?.logger?.('dsh-qq-relay') } catch {}
  const log = (level, message) => {
    try { logger?.[level]?.(message) } catch {}
  }
  if (typeof ctx?.inject !== 'function' || typeof ctx?.effect !== 'function') {
    log('warn', '[relay] 宿主缺少 inject/effect，插件未启动')
    return
  }
  const storageDir = join(homedir(), '.dsh', 'storages', 'dsh-qq-relay')
  const owKnowledge = createOwKnowledgeStore(join(storageDir, 'ow-knowledge.json'))
  const usageLedger = createUsageLedger({ dir: join(storageDir, 'usage') })
  const patchConfig = config !== null && typeof config === 'object' ? config : {}
  const settingsStore = createSettingsStore(join(storageDir, 'settings.json'))
  const presetStore = createPresetStore(join(storageDir, 'presets.json'))
  let presets = presetStore.load().presets
  let current = resolveConfig(patchConfig, settingsStore.load())
  if (!current.ok) {
    for (const problem of current.problems) log('warn', '[relay] 配置无效：' + problem)
    log('warn', '[relay] 配置不完整，relay 未启动（可在设置页「QQ 机器人」里补齐）')
  } else if (!current.ready) { for (const item of current.pending) log('info', '[relay] 配置待补全：' + item) }
  const nullClassifier = createNullClassifier()
  let classifierInner = null
  let classifierSource = 'none'
  let classifierSignature = ''
  const classifier = { name: 'jev', classify: (input) => (classifierInner === null ? nullClassifier : classifierInner).classify(input), }
  function refreshClassifier() {
    const gateConfig = current.ok ? current.config.gate : null
    const enabled = gateConfig !== null && gateConfig.enabled === true
    const resolved = gateConfig === null ? { key: '', source: 'none' } : resolveJevApiKey(gateConfig)
    classifierSource = resolved.source
    const signature = (enabled ? 'on' : 'off') + ':' + resolved.source + ':' + resolved.key
      + ':' + (gateConfig?.model ?? '') + ':' + (gateConfig?.jevEndpoint ?? '')
      + ':' + (current.ok ? String(current.config.selfId) : '')
    if (signature === classifierSignature) return
    const previous = classifierSignature
    classifierSignature = signature
    if (!enabled || resolved.key === '') {
      classifierInner = null
      if (previous.startsWith('on:') && previous !== 'on:none:') { log('info', '[relay] jev 分类器已停用（gate 关闭或 API key 未配置）') }
      if (enabled && resolved.key === '' && !previous.startsWith('on:none:')) {
        log('warn', '[relay] gate.enabled 已开，但 jev API key 未配置（设置页「行为」里的「OpenRouter API key」'
          + ' 或环境变量 ' + gateConfig.jevApiKeyEnv + '），jev 分类器未启用（普通消息一律不接话）')
      }
      return
    }
    classifierInner = createJevClassifier({
      endpoint: gateConfig.jevEndpoint,
      apiKey: resolved.key,
      model: gateConfig.model,
      threshold: gateConfig.jevThreshold,
      getThreshold: () => (current.ok ? current.config.gate.jevThreshold : gateConfig.jevThreshold),
      timeoutMs: gateConfig.classifierTimeoutMs,
      logger: { warn: (message) => log('warn', message) },
      botLabel: String(current.config.selfId),
    })
    log('info', '[relay] jev 分类器已启用：' + gateConfig.model + ' @ ' + gateConfig.jevEndpoint
      + '（key 来源 ' + resolved.source + '，阈值 ' + String(gateConfig.jevThreshold) + '）')
  }
  refreshClassifier()
  const holder = { runtime: null, lock: null }
  function serviceOf(name) {
    try {
      return typeof ctx.get === 'function' ? ctx.get(name) : undefined
    } catch { return undefined }
  }
  const modelCatalogCache = { value: null, at: 0, loading: false }
  function refreshModelCatalog() {
    if (modelCatalogCache.loading) return
    const controller = serviceOf('sessionController')
    if (controller === undefined || controller === null || typeof controller.modelCatalog !== 'function') return
    modelCatalogCache.loading = true
    Promise.resolve()
      .then(() => controller.modelCatalog())
      .then((value) => {
        modelCatalogCache.value = value !== null && typeof value === 'object' ? value : null
        modelCatalogCache.at = Date.now()
      })
      .catch((error) => { log('warn', '[relay] 读取模型目录失败：' + String(error?.message ?? error)) })
      .finally(() => { modelCatalogCache.loading = false })
  }
  function permissionCatalogView() {
    const service = serviceOf('permissionPresets')
    if (service === undefined || service === null || typeof service.catalog !== 'function') return null
    try {
      return service.catalog()
    } catch { return null }
  }
  const presetController = createPresetController({
    ctx,
    log: { info: (message) => log('info', message), warn: (message) => log('warn', message), error: (message) => log('error', message), },
    getPresets: () => presets,
    getSelectedPresetId: () => (current.ok ? current.config.agentPreset : ''),
    getModelCatalog: () => modelCatalogCache.value,
  })
  refreshModelCatalog()
  const comfyController = createComfyController({
    getConfig: () => (current.ok ? current.config.comfy : DEFAULT_COMFY),
    log: { info: (message) => log('info', message), warn: (message) => log('warn', message), error: (message) => log('error', message), },
  })
  comfyController.start()
  void comfyController.refresh()
  const envController = createEnvController({
    getConfig: () => (current.ok ? current.config.environment : DEFAULT_ENVIRONMENT),
    getRelayInfo: () => {
      const runtimeStatus = holder.runtime === null
        ? { started: false, connected: false, login: null }
        : holder.runtime.status()
      return {
        started: runtimeStatus.started === true,
        connected: runtimeStatus.connected === true,
        selfId: current.ok ? current.config.selfId : 0,
        wsUrl: current.ok ? current.config.wsUrl : '',
        accessToken: current.ok ? current.config.accessToken : '',
        accessTokenConfigured: current.ok && current.config.accessToken !== '',
      }
    },
    backfill: (values) => saveConfig(values),
    log: { info: (message) => log('info', message), warn: (message) => log('warn', message), error: (message) => log('error', message), },
  })
  const presetCache = { supported: false, items: [], refreshedAt: 0 }
  function refreshAgentPresets() {
    let registry = null
    try {
      registry = typeof ctx.get === 'function' ? ctx.get('agentPresets') : null
    } catch {}
    if (registry === null || registry === undefined || typeof registry.list !== 'function') {
      presetCache.supported = false
      presetCache.items = []
      return
    }
    presetCache.supported = true
    Promise.resolve()
      .then(() => registry.list())
      .then((rows) => {
        presetCache.items = (Array.isArray(rows) ? rows : [])
          .filter((row) => row !== null && typeof row === 'object' && typeof row.id === 'string')
          .map((row) => ({
            id: row.id,
            name: typeof row.name === 'string' ? row.name : '',
            description: typeof row.description === 'string' ? row.description : '',
            broken: typeof row.broken === 'string' ? row.broken : '',
          }))
        presetCache.refreshedAt = Date.now()
      })
      .catch((error) => { log('warn', '[relay] 读取 agent preset 名册失败：' + String(error?.message ?? error)) })
  }
  refreshAgentPresets()
  const presetTimer = setInterval(refreshAgentPresets, 10 * 60 * 1000)
  if (typeof presetTimer.unref === 'function') presetTimer.unref()
  ctx.effect(() => () => { clearInterval(presetTimer) }, 'dsh-qq-relay: agent preset roster')
  const mapping = createMappingStore(join(storageDir, 'mapping.json'))
  const stateLogger = { warn: (message) => log('warn', message) }
  const state = createStateStore({ dir: join(storageDir, 'state'), logger: stateLogger })
  function projectDirOf(groupId) {
    try {
      const dir = projectDirFor({ config: current.config, mapping, groupId })
      return typeof dir === 'string' && dir !== '' && isAbsolute(dir) ? dir : ''
    } catch { return '' }
  }
  function chatRootForGroup(groupId) {
    const projectDir = projectDirOf(groupId)
    if (projectDir === '') return join(storageDir, 'chat')
    try {
      ensureRelayDir(projectDir, { logger: { warn: (message) => log('warn', message) } })
      return chatRootFor(projectDir)
    } catch (error) {
      log('warn', '[relay] 准备群项目目录失败（群 ' + String(groupId) + '）：' + String(error?.message ?? error))
      return join(storageDir, 'chat')
    }
  }
  const chatLog = createChatLog({ rootFor: chatRootForGroup, retentionDays: 0 })
  const gateLog = createGateLog({ dir: join(storageDir, 'gate'), retentionDays: 7 })
  const interceptors = []
  const approvalBridge = createApprovalBridge({
    getConfig: () => (current.ok ? current.config.approval : null),
    mapping,
    sendText: async (groupId, text) => {
      if (holder.runtime === null) throw new Error('relay 尚未启动')
      return holder.runtime.sendText(groupId, text)
    },
    logger: { info: (message) => log('info', message), warn: (message) => log('warn', message), error: (message) => log('error', message), },
  })
  interceptors.push(approvalBridge.intercept)
  const migration = migrateLegacyState(join(storageDir, 'state.json'), state, stateLogger)
  if (migration.migrated.length > 0) { log('info', '[relay] 已迁移旧状态：' + migration.migrated.join(',')) }
  if (current.ok) {
    const chatMigration = migrateLegacyChatLogs({
      legacyDir: join(storageDir, 'chat'),
      markerPath: join(storageDir, CHAT_MIGRATION_MARKER),
      resolveProjectDir: (groupId) => projectDirOf(groupId),
      logger: { warn: (message) => log('warn', message) },
    })
    const movedGroups = Object.keys(chatMigration.migrated)
    if (movedGroups.length > 0) {
      log('info', '[relay] 已迁移聊天日志到群项目：' + movedGroups.map((groupId) => groupId + '×' + String(chatMigration.migrated[groupId])).join('，'))
    }
  }
  function knownGroupIds() {
    const ids = new Set()
    const config = current.ok && current.config !== null && typeof current.config === 'object' ? current.config : null
    if (config !== null) {
      for (const groupId of config.groups) ids.add(groupId)
      for (const key of Object.keys(config.groupWorkspaces)) ids.add(Number(key))
    }
    for (const key of Object.keys(mapping.all())) ids.add(Number(key))
    return [...ids].filter((groupId) => Number.isInteger(groupId) && groupId > 0)
  }
  function groupForSession(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return 0
    for (const [groupId, entry] of Object.entries(mapping.all())) {
      if (entry !== null && typeof entry === 'object' && entry.sessionId === sessionId) return Number(groupId)
    }
    return 0
  }
  function pruneLogs() {
    try {
      const retentionDays = current.ok ? current.config.chatRetentionDays : 0
      const groups = knownGroupIds()
      const removed = pruneChatAndMedia({ chatLog, groupIds: groups, projectDirFor: projectDirOf, days: retentionDays })
      const removedGate = gateLog.prune()
      if (removed.chat > 0 || removed.media > 0 || removedGate > 0) {
        log('info', '[relay] 清理过期日志：聊天 ' + String(removed.chat) + ' 个，媒体 '
          + String(removed.media) + ' 个，闸门 ' + String(removedGate) + ' 个')
      }
    } catch (error) { log('warn', '[relay] 清理过期日志失败：' + String(error?.message ?? error)) }
  }
  pruneLogs()
  const pruneTimer = setInterval(pruneLogs, 24 * 60 * 60 * 1000)
  if (typeof pruneTimer.unref === 'function') pruneTimer.unref()
  ctx.effect(() => () => { clearInterval(pruneTimer) }, 'dsh-qq-relay: log retention')
  function mappingsView() {
    return Object.entries(mapping.all())
      .map(([groupId, entry]) => ({
        groupId: Number(groupId),
        sessionId: entry.sessionId,
        title: entry.title,
        workspacePath: entry.workspacePath,
        createdAt: entry.createdAt,
      }))
      .filter((entry) => Number.isInteger(entry.groupId) && entry.groupId > 0)
      .sort((left, right) => left.groupId - right.groupId)
  }
  function gateGroupsView() {
    const states = state.all()
    return knownGroupIds().map((groupId) => {
      let stored = states.get(String(groupId))
      if (stored === undefined) stored = state.get(groupId)
      return {
        groupId,
        pending: Array.isArray(stored.pending) ? stored.pending.length : 0,
        lastBotSpeakAt: Number(stored.lastBotSpeakAt) || 0,
        lastReplyAt: Number(stored.lastReplyAt) || 0,
        lastUserMessageAt: Number(stored.lastUserMessageAt) || 0,
        cooldownUntil: Number(stored.cooldownUntil) || 0,
        evaluating: stored.evaluating === true,
        dshBusy: stored.dshBusy === true,
      }
    })
  }
  function statusPayload() {
    if (Date.now() - modelCatalogCache.at > 60 * 1000) refreshModelCatalog()
    comfyController.ensureFresh()
    if (Date.now() - presetCache.refreshedAt > 60 * 1000 && presetCache.supported === false) { refreshAgentPresets() }
    const runtimeStatus = holder.runtime === null
      ? { started: false, connected: false, login: null, snapshot: null }
      : holder.runtime.status()
    const live = runtimeStatus.snapshot ?? null
    const overrides = settingsStore.load()
    const accessTokenSource = typeof overrides.accessToken === 'string' && overrides.accessToken !== ''
      ? 'settings'
      : 'profile'
    return {
      plugin: name,
      started: runtimeStatus.started === true,
      connected: runtimeStatus.connected === true,
      login: runtimeStatus.login ?? null,
      problems: current.ok ? current.pending.slice() : [...current.problems, ...current.pending],
      lock: holder.lock,
      config: maskConfig(current.config, { accessTokenSource, jevApiKeySource: classifierSource }),
      gate: current.ok
        ? {
            enabled: current.config.gate.enabled === true,
            classifier: classifierInner === null ? null : 'jev',
            model: current.config.gate.model,
            threshold: current.config.gate.jevThreshold,
            slowTimer: current.config.gate.slowTimer,
            pendingMessages: Number(live?.pendingMessages) || 0,
            pendingGroups: Number(live?.pendingGroups) || 0,
            timers: Number(live?.timers) || 0,
            queue: Number(live?.queue) || 0,
            sendQueue: Number(live?.sendQueue) || 0,
            recentErrors: Array.isArray(live?.recentErrors) ? live.recentErrors : [],
            groups: gateGroupsView(),
          }
        : null,
      mappings: mappingsView(),
      workspace: { attachIssues: Array.isArray(live?.workspaceAttachIssues) ? live.workspaceAttachIssues : [], },
      agentPresets: {
        supported: presetCache.supported,
        items: presetCache.items,
        missing: current.ok && current.config.agentPreset !== ''
          && presetCache.supported
          && !presetCache.items.some((item) => item.id === current.config.agentPreset),
      },
      presets: presets.map(presetView),
      presetService: { supported: presetController.supported(), registered: presetController.registeredIds(), },
      modelCatalog: modelCatalogCache.value,
      permissionCatalog: permissionCatalogView(),
      comfy: comfyController.status(),
    }
  }
  function relaySignature(config) {
    if (config === null) return null
    return JSON.stringify({
      ...config,
      comfy: null,
      environment: null,
      gate: { ...config.gate, jevApiKey: '', model: '', jevEndpoint: '' },
    })
  }
  function saveConfig(payload) {
    const fields = pickEditable(payload)
    if (Object.keys(fields).length === 0) {
      return { ok: false, code: 'CONFIG_EMPTY', message: '没有可保存的字段。' }
    }
    const existingOverrides = settingsStore.load()
    const mergedOverrides = { ...existingOverrides, ...fields }
    if (fields.environment !== undefined) {
      mergedOverrides.environment = {
        ...(existingOverrides.environment !== null && typeof existingOverrides.environment === 'object'
          ? existingOverrides.environment
          : {}),
        ...fields.environment,
      }
    }
    if (fields.gate !== undefined) {
      mergedOverrides.gate = {
        ...(existingOverrides.gate !== null && typeof existingOverrides.gate === 'object'
          ? existingOverrides.gate
          : {}),
        ...fields.gate,
      }
    }
    const next = resolveConfig(patchConfig, mergedOverrides)
    if (!next.ok) {
      return { ok: false, code: 'CONFIG_INVALID', message: next.problems.join('；'), problems: next.problems }
    }
    try {
      settingsStore.save(mergedOverrides)
    } catch (error) {
      log('error', '[relay] 保存配置失败：' + String(error?.message ?? error))
      return { ok: false, code: 'CONFIG_SAVE_FAILED', message: '保存配置失败；请检查存储目录权限后重试。' }
    }
    const comfyTouched = fields.comfy !== undefined
    const environmentTouched = fields.environment !== undefined
    const previousConfig = current.ok ? current.config : null
    const relayTouched = next.ready && (previousConfig === null
      || relaySignature(previousConfig) !== relaySignature(next.config))
    current = next
    refreshClassifier()
    refreshAgentPresets()
    if (comfyTouched) void comfyController.refresh()
    if (environmentTouched) void envController.refresh()
    if (relayTouched && holder.runtime !== null) {
      try {
        holder.runtime.applyConfig(next.config)
      } catch (error) {
        log('error', '[relay] 配置已保存，但重建连接失败：' + String(error?.message ?? error))
        return { ok: false, code: 'RELAY_RESTART_FAILED', message: '配置已保存，但重建连接失败；可点「重新连接」重试。' }
      }
    }
    const restartNote = !next.ready
      ? '（还没配全 OneBot 连接信息，relay 暂不启动）'
      : relayTouched
        ? (holder.runtime === null ? '；relay 未启动' : '并已重连')
        : (comfyTouched && !environmentTouched ? '（仅画图配置，未重建 relay）' : '（未重建 relay）')
    log('info', '[relay] 配置已保存（' + Object.keys(fields).join(',') + '）' + restartNote)
    return { ok: true, value: statusPayload() }
  }
  function savePreset(rawPreset) {
    const normalized = normalizePreset(rawPreset)
    if (!normalized.ok) {
      return { ok: false, code: 'PRESET_INVALID', message: normalized.problems.join('；') }
    }
    const candidate = normalized.preset
    const existingIndex = presets.findIndex((preset) => preset.id === candidate.id)
    const collidesWithDsh = presetCache.supported && existingIndex === -1
      && presetCache.items.some((item) => item.id === candidate.id)
    if (collidesWithDsh) {
      return { ok: false, code: 'PRESET_INVALID', message: '预设 id「' + candidate.id + '」与 DSH 已有预设冲突，请换一个' }
    }
    if (existingIndex === -1 && presets.length >= PRESET_LIMIT) {
      return { ok: false, code: 'PRESET_LIMIT', message: '最多 ' + String(PRESET_LIMIT) + ' 个插件预设' }
    }
    const next = presets.slice()
    if (existingIndex >= 0) next[existingIndex] = candidate
    else next.push(candidate)
    try {
      presetStore.save(next)
    } catch (error) {
      log('error', '[relay] 保存预设失败：' + String(error?.message ?? error))
      return { ok: false, code: 'PRESET_SAVE_FAILED', message: '保存预设失败；请检查存储目录权限后重试。' }
    }
    presets = next
    void presetController.refresh().then(() => { refreshAgentPresets() })
    log('info', '[relay] 已保存 QQ 预设「' + candidate.id + '」')
    return { ok: true, value: { presets: presets.map(presetView), status: statusPayload() } }
  }
  function deletePreset(id) {
    const target = typeof id === 'string' ? id.trim() : ''
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(target)) {
      return { ok: false, code: 'PRESET_INVALID', message: '预设 id 非法。' }
    }
    if (!presets.some((preset) => preset.id === target)) {
      return { ok: false, code: 'PRESET_NOT_FOUND', message: '预设不存在：' + target }
    }
    if (current.ok && current.config.agentPreset === target) {
      return { ok: false, code: 'PRESET_IN_USE', message: '该预设正在被 QQ 会话使用；先到「行为」页换一个预设再删。' }
    }
    const next = presets.filter((preset) => preset.id !== target)
    try {
      presetStore.save(next)
    } catch (error) {
      log('error', '[relay] 删除预设失败：' + String(error?.message ?? error))
      return { ok: false, code: 'PRESET_SAVE_FAILED', message: '删除预设失败；请检查存储目录权限后重试。' }
    }
    presets = next
    void presetController.refresh().then(() => { refreshAgentPresets() })
    log('info', '[relay] 已删除 QQ 预设「' + target + '」')
    return { ok: true, value: { presets: presets.map(presetView), status: statusPayload() } }
  }
  function reconnect() {
    if (!current.ok || !current.ready) {
      return { ok: false, code: 'RELAY_NOT_CONFIGURED', message: '还没配全 OneBot 连接信息（wsUrl / accessToken / selfId），无法连接。' }
    }
    if (holder.runtime === null) {
      return { ok: false, code: 'RELAY_NOT_STARTED', message: 'relay 尚未启动（可能没有有效配置，或另一个实例正在运行）。' }
    }
    let applied = false
    try {
      applied = holder.runtime.reconnect()
    } catch (error) {
      log('error', '[relay] 重建连接失败：' + String(error?.message ?? error))
      return { ok: false, code: 'RELAY_RESTART_FAILED', message: '重建连接失败；请稍后重试。' }
    }
    if (!applied) {
      return { ok: false, code: 'RELAY_NOT_CONFIGURED', message: '还没有有效配置，无法连接。' }
    }
    return { ok: true, value: statusPayload() }
  }
  function rebindGroup(groupId) {
    if (holder.runtime === null) {
      return { ok: false, code: 'REBIND_NOT_STARTED', message: 'relay 尚未启动，无法重新绑定。' }
    }
    const target = Number(groupId)
    if (!Number.isInteger(target) || target <= 0) {
      return { ok: false, code: 'REBIND_GROUP_INVALID', message: '群号非法。' }
    }
    if (!current.ok || !current.ready) {
      return { ok: false, code: 'REBIND_GROUP_INVALID', message: '当前配置还没配全，请先补全配置。' }
    }
    if (!current.config.groups.includes(target)) {
      return { ok: false, code: 'REBIND_GROUP_INVALID', message: '群 ' + String(target) + ' 不在白名单，无法重新绑定。' }
    }
    const removed = mapping.remove(target)
    try {
      holder.runtime.applyConfig(current.config)
    } catch (error) {
      log('error', '[relay] 重新绑定后重建连接失败：' + String(error?.message ?? error))
      return { ok: false, code: 'RELAY_RESTART_FAILED', message: '映射已删除，但重建连接失败；可点「重新连接」重试。' }
    }
    log('info', '[relay] 已重新绑定群 ' + String(target)
      + '（旧映射' + (removed ? '已删除' : '不存在') + '，下次消息按新项目建会话）')
    return { ok: true, value: statusPayload() }
  }
  function cleanupChatLogs(days) {
    const normalized = normalizeCleanupDays(days)
    if (!normalized.ok) {
      return { ok: false, code: 'CLEANUP_DAYS_INVALID', message: normalized.message }
    }
    if (!current.ok) {
      return { ok: false, code: 'CLEANUP_NOT_CONFIGURED', message: '当前配置无效，无法解析群项目目录；请先补全配置。' }
    }
    const at = Date.now()
    const removed = pruneChatAndMedia({ chatLog, groupIds: knownGroupIds(), projectDirFor: projectDirOf, days: normalized.days, nowMs: at, })
    log('info', '[relay] 立即清理（保留 ' + String(normalized.days) + ' 天）：聊天 '
      + String(removed.chat) + ' 个文件，媒体 ' + String(removed.media) + ' 个日期目录')
    return {
      ok: true,
      value: {
        cleanup: { days: normalized.days, chat: removed.chat, media: removed.media, at },
        status: statusPayload(),
      },
    }
  }
  function testComfy(payload) {
    const input = payload !== null && typeof payload === 'object' ? payload : {}
    const candidate = { ...(current.ok ? current.config.comfy : DEFAULT_COMFY) }
    if (input.baseUrl !== undefined) candidate.baseUrl = input.baseUrl
    if (input.timeoutMs !== undefined) candidate.timeoutMs = input.timeoutMs
    const problems = []
    const normalized = normalizeComfyConfig(candidate, problems)
    if (problems.length > 0) {
      return { ok: false, code: 'COMFY_INVALID', message: problems.join('；') }
    }
    return comfyController.test({ baseUrl: normalized.baseUrl, timeoutMs: normalized.timeoutMs })
      .then((probe) => ({ ok: true, value: { probe, status: statusPayload() } }))
      .catch((error) => ({
        ok: false,
        code: 'COMFY_TEST_FAILED',
        message: '连接测试失败：' + String(error?.message ?? error),
      }))
  }
  function messagesFor(query) {
    const normalized = normalizeMessagesQuery(query)
    if (!normalized.ok) {
      return { ok: false, code: 'MESSAGES_GROUP_INVALID', message: normalized.message }
    }
    if (!current.ok) {
      return { ok: false, code: 'MESSAGES_NOT_CONFIGURED', message: '当前配置无效，无法解析群项目目录。' }
    }
    if (!knownGroupIds().includes(normalized.groupId)) {
      return { ok: false, code: 'MESSAGES_GROUP_INVALID', message: '群 ' + String(normalized.groupId) + ' 不在白名单 / 映射 / 群项目配置里。', }
    }
    const now = Date.now()
    let records = []
    try {
      records = chatLog.readRecent(normalized.groupId, now - PANEL_MESSAGES_WINDOW_MS, now)
    } catch (error) {
      log('warn', '[relay] 读取最近消息失败（群 ' + String(normalized.groupId) + '）：' + String(error?.message ?? error))
      return { ok: false, code: 'MESSAGES_FAILED', message: '读取聊天记录失败；请检查群项目目录权限。' }
    }
    return {
      ok: true,
      value: { groupId: normalized.groupId, limit: normalized.limit, windowMs: PANEL_MESSAGES_WINDOW_MS, messages: panelMessages(records, normalized.limit), },
    }
  }
  function deleteMapping(groupId) {
    if (holder.runtime === null || !current.ok || !current.ready) {
      return { ok: false, code: 'MAPPING_NOT_STARTED', message: 'relay 尚未启动（可能没有有效配置，或另一个实例正在运行）。' }
    }
    const target = Number(groupId)
    if (!Number.isInteger(target) || target <= 0) {
      return { ok: false, code: 'MAPPING_GROUP_INVALID', message: '群号非法。' }
    }
    if (!knownGroupIds().includes(target)) {
      return { ok: false, code: 'MAPPING_GROUP_INVALID', message: '群 ' + String(target) + ' 不在白名单 / 群项目配置里。' }
    }
    const removed = mapping.remove(target)
    if (removed) {
      try {
        holder.runtime.applyConfig(current.config)
      } catch (error) {
        log('error', '[relay] 解除绑定后重建连接失败：' + String(error?.message ?? error))
        return { ok: false, code: 'RELAY_RESTART_FAILED', message: '映射已删除，但重建连接失败；可点「重新连接」重试。' }
      }
    }
    log('info', '[relay] 已解除群 ' + String(target) + ' 的会话绑定（旧会话保留在 GUI）')
    return { ok: true, value: { mapping: { groupId: target, removed }, status: statusPayload() } }
  }
  function clearMappings() {
    if (holder.runtime === null || !current.ok || !current.ready) {
      return { ok: false, code: 'MAPPING_NOT_STARTED', message: 'relay 尚未启动（可能没有有效配置，或另一个实例正在运行）。' }
    }
    const keys = Object.keys(mapping.all())
    let cleared = 0
    for (const key of keys) { if (mapping.remove(Number(key))) cleared += 1 }
    if (cleared > 0) {
      try {
        holder.runtime.applyConfig(current.config)
      } catch (error) {
        log('error', '[relay] 清空映射后重建连接失败：' + String(error?.message ?? error))
        return { ok: false, code: 'RELAY_RESTART_FAILED', message: '映射已清空，但重建连接失败；可点「重新连接」重试。' }
      }
    }
    log('info', '[relay] 已清空群映射：' + String(cleared) + ' 条（旧会话保留在 GUI）')
    return { ok: true, value: { mappings: { cleared }, status: statusPayload() } }
  }
  ctx.effect(() => {
    const child = ctx.inject(['sessionController', 'workspaceRegistry'], (svcCtx) => {
      let lock
      try {
        lock = acquireLock(join(storageDir, 'relay.lock'))
      } catch (error) {
        log('warn', '[relay] 获取单实例锁失败：' + String(error?.message ?? error))
        return () => {}
      }
      if (!lock.ok) {
        holder.lock = lock.holder
        const holderText = lock.holder === null ? '未知进程' : 'pid ' + String(lock.holder.pid)
        log('warn', '[relay] 已有实例在运行（' + holderText + '），本进程不启动')
        return () => {}
      }
      holder.lock = null
      const runtime = createRelayRuntime({
        ctx: svcCtx,
        logger: { info: (message) => log('info', message), warn: (message) => log('warn', message), error: (message) => log('error', message), },
        mapping,
        state,
        chatLog,
        gateLog,
        interceptors,
        classifier,
        owKnowledge,
        usageLedger,
        configureSessionSettings: async (sessionId) => presetController.applySession(sessionId),
      })
      holder.runtime = runtime
      if (current.ok && current.ready) {
        try {
          runtime.applyConfig(current.config)
        } catch (error) { log('error', '[relay] 启动失败：' + String(error?.message ?? error)) }
      }
      return () => {
        try { runtime.stop() } catch {}
        holder.runtime = null
        try { lock.release() } catch {}
        log('info', '[relay] 已停止')
      }
    })
    return () => {
      try {
        if (typeof child === 'function') child()
        else if (typeof child?.dispose === 'function') child.dispose()
      } catch {}
    }
  }, 'dsh-qq-relay: relay')
  ctx.effect(() => {
    const child = ctx.inject(['agentPresets'], (svcCtx) => {
      const dispose = presetController.attach(svcCtx.agentPresets)
      void presetController.refresh().then(() => { refreshAgentPresets() })
      return dispose
    })
    return () => {
      try {
        if (typeof child === 'function') child()
        else if (typeof child?.dispose === 'function') child.dispose()
      } catch {}
    }
  }, 'dsh-qq-relay: preset registration')
  ctx.effect(() => () => presetController.dispose(), 'dsh-qq-relay: preset disposal')
  ctx.effect(() => {
    const child = ctx.inject(['skills'], (skillsCtx) => {
      comfyController.attachSkills(skillsCtx.skills)
      return () => comfyController.detachSkills()
    })
    return () => {
      try {
        if (typeof child === 'function') child()
        else if (typeof child?.dispose === 'function') child.dispose()
      } catch {}
    }
  }, 'dsh-qq-relay: comfy skill')
  ctx.effect(() => () => comfyController.dispose(), 'dsh-qq-relay: comfy disposal')
  ctx.effect(() => () => envController.dispose(), 'dsh-qq-relay: env disposal')
  ctx.effect(() => {
    const child = ctx.inject(['webServer'], (routeCtx) => {
      const disposers = []
      let routes = []
      try {
        routes = createConfigRoutes({
          getStatus: statusPayload,
          saveConfig,
          reconnect,
          rebind: rebindGroup,
          cleanup: cleanupChatLogs,
          getMessages: messagesFor,
          deleteMapping,
          clearMappings,
          savePreset,
          deletePreset,
          testComfy,
          getEnv: () => {
            envController.ensureFresh()
            return envController.status()
          },
          envAction: (payload) => envController.action(payload),
          summaryView: groupId => { if (!holder.runtime) throw new Error('relay 尚未启动'); return holder.runtime.summaryView(groupId) },
          summaryAction: input => { if (!holder.runtime) throw new Error('relay 尚未启动'); return holder.runtime.summaryAction(input) },
          rotateStatus: () => (holder.runtime === null ? { config: null, groups: [] } : holder.runtime.rotateStatus()),
          rotateNow: (groupId) => (holder.runtime === null
            ? Promise.resolve({ ok: false, code: 'ROTATE_NOT_STARTED', message: 'relay 尚未启动，先保存配置并连接' })
            : holder.runtime.rotateNow(groupId)),
        })
      } catch (error) {
        log('warn', '[relay] 配置页路由构造失败：' + String(error?.message ?? error))
        return () => {}
      }
      for (const route of routes) {
        try {
          disposers.push(routeCtx.webServer.register(route))
        } catch (error) { log('warn', '[relay] 注册路由 ' + route.path + ' 失败：' + String(error?.message ?? error)) }
      }
      return () => {
        for (const dispose of disposers.splice(0)) {
          try { dispose() } catch {}
        }
      }
    })
    return () => {
      try {
        if (typeof child === 'function') child()
        else if (typeof child?.dispose === 'function') child.dispose()
      } catch {}
    }
  }, 'dsh-qq-relay: config routes')
  ctx.effect(() => {
    const child = ctx.inject(['tools'], (toolCtx) => {
      const disposers = []
      try {
        const groups = () => (current.ok ? [...current.config.groups] : [])
        const requireRuntime = () => {
          if (holder.runtime === null) throw new Error('relay 尚未启动（可能没有有效配置，或另一个实例正在运行）')
          return holder.runtime
        }
        disposers.push(toolCtx.tools.register(createOwRememberTool(owKnowledge)))
        disposers.push(toolCtx.tools.register(createQqSendTool({
          getGroups: groups,
          sendText: async (groupId, text) => requireRuntime().sendText(groupId, text),
          sendImage: async (groupId, source) => requireRuntime().sendImage(groupId, source),
          sendVideo: async (groupId, source) => requireRuntime().sendVideo(groupId, source),
          sendFile: async (groupId, filePath, name) => requireRuntime().sendFile(groupId, filePath, name),
        })))
        disposers.push(toolCtx.tools.register(createQqPokeTool({
          getGroups: groups,
          poke: async (groupId, userId) => requireRuntime().sendPoke(groupId, userId),
        })))
        const crossGroupMemberDirectory = createMemberDirectory((groupId) => projectDirOf(groupId))
        const crossGroupChat = createCrossGroupChatReader({
          chatLog,
          getConfig: () => (current.ok ? current.config : null),
          groupForSession,
          readMembers: (groupId) => crossGroupMemberDirectory.read(groupId),
        })
        disposers.push(toolCtx.tools.register(createQqGroupChatTool({
          readChat: (args, sessionId) => crossGroupChat.read(args, sessionId),
        })))
        log('info', '[relay] 已注册工具 qq_send / qq_poke / qq_group_chat')
      } catch (error) {
        for (const dispose of disposers.splice(0)) {
          try { dispose() } catch {}
        }
        log('warn', '[relay] 注册 qq_send / qq_poke / qq_group_chat 工具失败：' + String(error?.message ?? error))
        return () => {}
      }
      return () => {
        for (const dispose of disposers.splice(0)) {
          try { dispose() } catch {}
        }
      }
    })
    return () => {
      try {
        if (typeof child === 'function') child()
        else if (typeof child?.dispose === 'function') child.dispose()
      } catch {}
    }
  }, 'dsh-qq-relay: qq_send tool')
  ctx.effect(() => {
    const child = ctx.inject(['approval'], (approvalCtx) => {
      approvalBridge.start(approvalCtx)
      return () => approvalBridge.stop()
    })
    return () => {
      try {
        if (typeof child === 'function') child()
        else if (typeof child?.dispose === 'function') child.dispose()
      } catch {}
    }
  }, 'dsh-qq-relay: approval bridge')
}
