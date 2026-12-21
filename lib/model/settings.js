import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DEFAULT_CONFIG, normalizeConfig } from './config.js'
import { maskComfyConfig } from './comfy.js'
import { maskEnvConfig } from './env.js'
import { DEFAULT_GATE } from './gate.js'
import { normalizeRotateConfig } from './session-rotate.js'
export const SETTINGS_VERSION = 1
export const EDITABLE_KEYS = Object.freeze([
  'wsUrl',
  'accessToken',
  'selfId',
  'ownerQq',
  'selfBirthday',
  'knownUsers',
  'groups',
  'workspace',
  'groupWorkspaces',
  'crossGroupRead',
  'chatRetentionDays',
  'gate',
  'proxyReply',
  'agentPreset',
  'persona',
  'comfy',
  'environment',
  'rotate',
  'sessionTitle',
  'replyChunkSize',
  'commandPrefixes',
  'reply',
])
function isPlainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) }
export const EDITABLE_GATE_KEYS = Object.freeze([ 'debounce', 'fastMinReplyInterval', 'jevThreshold', 'jevApiKey', 'model', 'jevEndpoint', ])
export const EDITABLE_PROXY_KEYS = Object.freeze(['enabled', 'targets', 'silenceWindow'])
export const EDITABLE_PERSONA_KEYS = Object.freeze(['enabled', 'text'])
export const EDITABLE_COMFY_KEYS = Object.freeze(['enabled', 'baseUrl', 'timeoutMs', 'skillEnabled'])
export const EDITABLE_ENV_KEYS = Object.freeze(['enabled', 'dir', 'webuiToken'])
function pickEnvironment(raw) {
  if (!isPlainObject(raw)) return null
  const environment = {}
  for (const key of EDITABLE_ENV_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    const value = raw[key]
    if (value === undefined || value === null) continue
    environment[key] = value
  }
  return Object.keys(environment).length > 0 ? environment : null
}
function pickComfy(raw) {
  if (!isPlainObject(raw)) return null
  const comfy = {}
  for (const key of EDITABLE_COMFY_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    const value = raw[key]
    if (value === undefined || value === null) continue
    comfy[key] = value
  }
  return Object.keys(comfy).length > 0 ? comfy : null
}
function pickPersona(raw) {
  if (!isPlainObject(raw)) return null
  const persona = {}
  for (const key of EDITABLE_PERSONA_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    const value = raw[key]
    if (value === undefined || value === null) continue
    persona[key] = value
  }
  return Object.keys(persona).length > 0 ? persona : null
}
function pickGate(raw) {
  if (!isPlainObject(raw)) return null
  const gate = {}
  for (const key of EDITABLE_GATE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    const value = raw[key]
    if (value === undefined || value === null) continue
    gate[key] = value
  }
  return Object.keys(gate).length > 0 ? gate : null
}
function pickProxyReply(raw) {
  if (!isPlainObject(raw)) return null
  const proxy = {}
  for (const key of EDITABLE_PROXY_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    const value = raw[key]
    if (value === undefined || value === null) continue
    proxy[key] = value
  }
  return Object.keys(proxy).length > 0 ? proxy : null
}
export function pickEditable(raw) {
  const out = {}
  if (!isPlainObject(raw)) return out
  for (const key of EDITABLE_KEYS) {
    if (key === 'gate' || key === 'proxyReply' || key === 'persona' || key === 'comfy' || key === 'environment') continue
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    const value = raw[key]
    if (value === undefined || value === null) continue
    out[key] = value
  }
  const gate = pickGate(raw.gate)
  if (gate !== null) out.gate = gate
  const proxyReply = pickProxyReply(raw.proxyReply)
  if (proxyReply !== null) out.proxyReply = proxyReply
  const persona = pickPersona(raw.persona)
  if (persona !== null) out.persona = persona
  const comfy = pickComfy(raw.comfy)
  if (comfy !== null) out.comfy = comfy
  const environment = pickEnvironment(raw.environment)
  if (environment !== null) out.environment = environment
  return out
}
export function mergeConfig(patchConfig, overrides) {
  const base = isPlainObject(patchConfig) ? patchConfig : {}
  const picked = pickEditable(overrides)
  const merged = { ...base, ...picked }
  if (picked.gate !== undefined) {
    const baseGate = isPlainObject(base.gate) ? base.gate : {}
    merged.gate = { ...baseGate, ...picked.gate }
  }
  if (picked.proxyReply !== undefined) {
    const baseProxy = isPlainObject(base.proxyReply) ? base.proxyReply : {}
    merged.proxyReply = { ...baseProxy, ...picked.proxyReply }
  }
  if (picked.persona !== undefined) {
    const basePersona = isPlainObject(base.persona) ? base.persona : {}
    merged.persona = { ...basePersona, ...picked.persona }
  }
  if (picked.comfy !== undefined) {
    const baseComfy = isPlainObject(base.comfy) ? base.comfy : {}
    merged.comfy = { ...baseComfy, ...picked.comfy }
  }
  if (picked.environment !== undefined) {
    const baseEnvironment = isPlainObject(base.environment) ? base.environment : {}
    merged.environment = { ...baseEnvironment, ...picked.environment }
  }
  return merged
}
export function resolveConfig(patchConfig, overrides) { return normalizeConfig(mergeConfig(patchConfig, overrides)) }
export function maskConfig(config, options = {}) {
  const source = isPlainObject(config) ? config : {}
  const groups = Array.isArray(source.groups)
    ? source.groups.filter((groupId) => Number.isInteger(groupId) && groupId > 0)
    : []
  const prefixes = Array.isArray(source.commandPrefixes)
    ? source.commandPrefixes.filter((prefix) => typeof prefix === 'string' && prefix !== '')
    : []
  const accessToken = typeof source.accessToken === 'string' ? source.accessToken : ''
  const groupWorkspaces = {}
  if (source.groupWorkspaces !== null && typeof source.groupWorkspaces === 'object' && !Array.isArray(source.groupWorkspaces)) {
    for (const [key, value] of Object.entries(source.groupWorkspaces)) {
      if (!/^\d+$/.test(key)) continue
      if (typeof value !== 'string' || value === '') continue
      groupWorkspaces[key] = value
    }
  }
  const retention = Number.isInteger(source.chatRetentionDays) && source.chatRetentionDays >= 0
    ? source.chatRetentionDays
    : 0
  const crossGroupRead = {}
  if (source.crossGroupRead !== null && typeof source.crossGroupRead === 'object' && !Array.isArray(source.crossGroupRead)) {
    for (const [key, value] of Object.entries(source.crossGroupRead)) {
      if (!/^\d+$/.test(key) || !Array.isArray(value)) continue
      const ids = value.filter((id) => Number.isInteger(id) && id > 0)
      if (ids.length > 0) crossGroupRead[key] = ids
    }
  }
  const proxySource = isPlainObject(source.proxyReply) ? source.proxyReply : {}
  const proxyTargets = Array.isArray(proxySource.targets)
    ? proxySource.targets.filter((target) => typeof target === 'string' && target.trim() !== '')
    : []
  const personaSource = isPlainObject(source.persona) ? source.persona : {}
  return {
    wsUrl: typeof source.wsUrl === 'string' ? source.wsUrl : '',
    selfId: Number.isInteger(source.selfId) && source.selfId > 0 ? source.selfId : 0,
    selfBirthday: source.selfBirthday ?? DEFAULT_CONFIG.selfBirthday,
    ownerQq: Number.isInteger(source.ownerQq) && source.ownerQq > 0 ? source.ownerQq : 0,
    knownUsers: Array.isArray(source.knownUsers)
      ? source.knownUsers
        .filter((item) => isPlainObject(item) && Number.isInteger(item.qq) && item.qq > 0 && typeof item.name === 'string' && item.name.trim() !== '')
        .map((item) => ({ qq: item.qq, name: item.name.trim() }))
      : [],
    groups,
    workspace: typeof source.workspace === 'string' ? source.workspace : '',
    groupWorkspaces,
    crossGroupRead,
    chatRetentionDays: retention,
    gate: {
      debounceMs: Number.isFinite(source.gate?.debounce) ? source.gate.debounce : DEFAULT_GATE.debounce,
      fastMinReplyIntervalMs: Number.isFinite(source.gate?.fastMinReplyInterval)
        ? source.gate.fastMinReplyInterval
        : DEFAULT_GATE.fastMinReplyInterval,
      jevThreshold: Number.isFinite(source.gate?.jevThreshold)
        ? source.gate.jevThreshold
        : DEFAULT_GATE.jevThreshold,
      model: typeof source.gate?.model === 'string' && source.gate.model !== ''
        ? source.gate.model
        : DEFAULT_GATE.model,
      jevEndpoint: typeof source.gate?.jevEndpoint === 'string' && source.gate.jevEndpoint !== ''
        ? source.gate.jevEndpoint
        : DEFAULT_GATE.jevEndpoint,
      jevApiKeyConfigured: typeof source.gate?.jevApiKey === 'string' && source.gate.jevApiKey !== '',
      jevApiKeySource: options.jevApiKeySource === 'env' || options.jevApiKeySource === 'config'
        ? options.jevApiKeySource
        : (typeof source.gate?.jevApiKey === 'string' && source.gate.jevApiKey !== '' ? 'config' : 'none'),
      jevApiKeyEnv: typeof source.gate?.jevApiKeyEnv === 'string' && source.gate.jevApiKeyEnv !== ''
        ? source.gate.jevApiKeyEnv
        : DEFAULT_GATE.jevApiKeyEnv,
    },
    proxyReply: {
      enabled: proxySource.enabled === true,
      targets: proxyTargets,
      silenceWindowMs: Number.isFinite(proxySource.silenceWindow)
        ? proxySource.silenceWindow
        : DEFAULT_CONFIG.proxyReply.silenceWindow,
    },
    agentPreset: typeof source.agentPreset === 'string' ? source.agentPreset : '',
    persona: { enabled: personaSource.enabled === true, text: typeof personaSource.text === 'string' ? personaSource.text : '', },
    comfy: maskComfyConfig(source.comfy),
    comfySupported: source.comfy !== undefined,
    environment: maskEnvConfig(source.environment),
    environmentSupported: source.environment !== undefined,
    rotate: normalizeRotateConfig(source.rotate),
    rotateSupported: source.rotate !== undefined,
    sessionTitle: typeof source.sessionTitle === 'string' ? source.sessionTitle : '',
    replyChunkSize: Number.isInteger(source.replyChunkSize) ? source.replyChunkSize : 0,
    commandPrefixes: prefixes,
    accessTokenConfigured: accessToken !== '',
    accessTokenSource: options.accessTokenSource === 'settings' ? 'settings' : 'profile',
  }
}
export function createSettingsStore(filePath) {
  function load() {
    try {
      if (!existsSync(filePath)) return {}
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
      if (!isPlainObject(parsed) || !isPlainObject(parsed.config)) return {}
      return pickEditable(parsed.config)
    } catch {
      return {}
    }
  }
  function readConfig() {
    try {
      if (!existsSync(filePath)) return {}
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
      return isPlainObject(parsed) && isPlainObject(parsed.config) ? parsed.config : {}
    } catch {
      return {}
    }
  }
  function save(overrides) {
    const dir = dirname(filePath)
    mkdirSync(dir, { recursive: true })
    const merged = { ...readConfig(), ...pickEditable(overrides) }
    const payload = { version: SETTINGS_VERSION, updatedAt: Date.now(), config: merged, }
    const tmp = join(dir, '.' + String(process.pid) + '.settings.json.tmp')
    writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8')
    try {
      renameSync(tmp, filePath)
    } catch (error) {
      try { unlinkSync(tmp) } catch {}
      throw error
    }
    return payload
  }
  return { filePath, load, save }
}
