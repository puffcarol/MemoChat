import { buildPresetDefinition, presetFingerprint } from '../model/presets.js'
function messageOf(error) { return String(error?.message ?? error) }
function unsupportedFieldsOf(error) {
  const fields = []
  for (const match of messageOf(error).matchAll(/([A-Za-z][A-Za-z0-9_]*)\s+is no longer supported/gi)) { if (!fields.includes(match[1])) fields.push(match[1]) }
  return fields
}
function stripRow(row, fields) {
  if (Array.isArray(row)) return row.map((item) => stripRow(item, fields))
  if (row === null || typeof row !== 'object') return row
  const next = { ...row }
  if (Array.isArray(next.config)) {
    next.config = next.config.map((item) => stripRow(item, fields))
  } else if (next.config !== null && typeof next.config === 'object') {
    const config = { ...next.config }
    for (const field of fields) delete config[field]
    next.config = config
  }
  return next
}
function serviceOf(ctx, name) {
  try {
    return typeof ctx.get === 'function' ? ctx.get(name) : undefined
  } catch { return undefined }
}
export function createPresetController({ ctx, log, getPresets, getSelectedPresetId, getModelCatalog = () => null }) {
  const registered = new Map()
  let registry = null
  let queue = Promise.resolve()
  let disposed = false
  const applied = new Set()
  function supported() { return registry !== null }
  function registeredIds() { return [...registered.keys()] }
  async function runRefresh() {
    if (disposed || registry === null) return
    const presets = Array.isArray(getPresets()) ? getPresets() : []
    const wanted = new Map(presets.map((preset) => [preset.id, preset]))
    for (const [id, entry] of [...registered]) {
      const next = wanted.get(id)
      if (next !== undefined && presetFingerprint(next) === entry.fingerprint) continue
      registered.delete(id)
      try { await entry.dispose() } catch (error) { log.warn('[relay] 注销 preset「' + id + '」失败：' + messageOf(error)) }
    }
    for (const preset of presets) {
      if (registered.has(preset.id)) continue
      try {
        const dispose = await registerTolerant(preset)
        registered.set(preset.id, { fingerprint: presetFingerprint(preset), dispose })
        log.info('[relay] 已注册 QQ 预设「' + preset.id + '」')
      } catch (error) {
        log.warn('[relay] 注册预设「' + preset.id + '」失败（id 可能与 DSH 内置预设冲突，'
          + '或 DSH 升级后组合表 schema 变了，见 docs/persona.md §2.2）：' + messageOf(error))
      }
    }
  }
  async function registerTolerant(preset) {
    let definition = buildPresetDefinition(preset)
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        return await registry.register(definition)
      } catch (error) {
        const fields = unsupportedFieldsOf(error)
        if (fields.length === 0 || attempt === 3) throw error
        definition = { ...definition, plugins: definition.plugins.map((row) => stripRow(row, fields)) }
        log.warn('[relay] 预设「' + preset.id + '」的组合表含宿主已移除的字段 ' + fields.join(' / ')
          + '，已剔除后重新注册（请按 docs/persona.md §2.2 同步组合表）')
      }
    }
    throw new Error('注册重试次数用尽')
  }
  function refresh() {
    queue = queue.then(runRefresh).catch((error) => { log.warn('[relay] 刷新 QQ 预设失败：' + messageOf(error)) })
    return queue
  }
  function attach(nextRegistry) {
    registry = nextRegistry ?? null
    if (registry !== null) void refresh()
    return () => {
      const entries = [...registered.values()]
      registered.clear()
      registry = null
      for (const entry of entries) { try { void entry.dispose() } catch {} }
    }
  }
  function modelUsable(model) {
    const catalog = getModelCatalog()
    if (catalog === null || catalog === undefined || !Array.isArray(catalog.groups)) return true
    const group = catalog.groups.find((item) => item !== null && typeof item === 'object' && item.id === model.provider)
    if (group === undefined) return false
    const entry = Array.isArray(group.models)
      ? group.models.find((item) => item !== null && typeof item === 'object' && item.id === model.model)
      : undefined
    if (entry === undefined) return false
    if (model.reasoningEffort === '') return true
    const efforts = entry.reasoning !== null && typeof entry.reasoning === 'object' && Array.isArray(entry.reasoning.efforts)
      ? entry.reasoning.efforts
      : []
    return efforts.some((effort) => effort !== null && typeof effort === 'object' && effort.id === model.reasoningEffort)
  }
  async function applySession(sessionId) {
    if (disposed || applied.has(sessionId)) return
    const presetId = typeof getSelectedPresetId() === 'string' ? getSelectedPresetId().trim() : ''
    if (presetId === '') return
    const preset = (getPresets() ?? []).find((item) => item.id === presetId)
    if (preset === undefined) return
    let resolved
    try {
      resolved = await ctx.sessionController.resolveAgent(sessionId)
    } catch (error) {
      log.warn('[relay] 解析会话失败，跳过预设设置（' + sessionId + '）：' + messageOf(error))
      return
    }
    if (resolved === null || typeof resolved !== 'object' || 'error' in resolved) return
    const agent = resolved.agent ?? resolved
    if (!agent?.session) return
    if (preset.permissionPreset !== '') {
      const permission = serviceOf(ctx, 'permissionPresets')
      if (permission !== undefined && typeof permission.set === 'function') {
        try {
          permission.set(agent.session, preset.permissionPreset)
        } catch (error) { log.warn('[relay] 应用权限预设「' + preset.permissionPreset + '」失败：' + messageOf(error)) }
      }
    }
    if (preset.model.provider !== '' && preset.model.model !== '') {
      try {
        const session = agent.session
        const header = typeof session.requestHeader === 'function' ? session.requestHeader() : undefined
        let hasChoice = header !== undefined
        const projections = serviceOf(ctx, 'sessionProjections')
        if (!hasChoice && projections !== undefined && typeof projections.stateOf === 'function') {
          const state = projections.stateOf(session, 'modelSelection')
          hasChoice = state !== null && state !== undefined && (state.pending !== null || state.lastUsed !== null)
        }
        if (!hasChoice) {
          if (!modelUsable(preset.model)) {
            log.warn('[relay] 预设模型不在当前目录里，跳过：' + preset.model.provider + '/' + preset.model.model)
          } else {
            session.append('model/selection', {
              provider: preset.model.provider,
              model: preset.model.model,
              ...(preset.model.reasoningEffort === '' ? {} : { reasoningEffort: preset.model.reasoningEffort }),
            })
            log.info('[relay] 会话 ' + sessionId + ' 使用预设模型 '
              + preset.model.provider + '/' + preset.model.model
              + (preset.model.reasoningEffort === '' ? '' : '（思考层级 ' + preset.model.reasoningEffort + '）'))
          }
        }
      } catch (error) { log.warn('[relay] 应用预设模型失败：' + messageOf(error)) }
    }
    applied.add(sessionId)
  }
  function dispose() {
    disposed = true
    const entries = [...registered.values()]
    registered.clear()
    registry = null
    for (const entry of entries) { try { void entry.dispose() } catch {} }
  }
  return { attach, refresh, applySession, supported, registeredIds, dispose }
}
