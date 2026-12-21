import type { RelayConfigPatch, RelayConfigView, RelayPresetView, RelayStatusView } from './api.js'
export interface RelayFormState {
  wsUrl: string
  accessToken: string
  selfId: string
  groups: string
  workspace: string
  chatRetentionDays: string
  gateDebounce: string
  gateFastMinReplyInterval: string
  gateJevThreshold: string
  gateJevModel: string
  gateJevEndpoint: string
  gateJevApiKey: string
  sessionTitle: string
  replyChunkSize: string
  commandPrefixes: string
  proxyEnabled: boolean
  proxyTargets: string
  proxySilenceWindow: string
  agentPreset: string
  personaEnabled: boolean
  personaText: string
  comfyEnabled: boolean
  comfyBaseUrl: string
  comfyTimeout: string
  comfySkillEnabled: boolean
  envEnabled: boolean
  envDir: string
  envWebuiToken: string
  rotateEnabled: boolean
  rotateHours: string
  rotateIdle: string
  rotateHandoffChars: string
}
export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; problems: string[] }
export function emptyForm(): RelayFormState {
  return {
    wsUrl: '',
    accessToken: '',
    selfId: '',
    groups: '',
    workspace: '',
    chatRetentionDays: '',
    gateDebounce: '',
    gateFastMinReplyInterval: '',
    gateJevThreshold: '',
    gateJevModel: '',
    gateJevEndpoint: '',
    gateJevApiKey: '',
    sessionTitle: '',
    replyChunkSize: '',
    commandPrefixes: '',
    proxyEnabled: false,
    proxyTargets: '',
    proxySilenceWindow: '',
    agentPreset: '',
    personaEnabled: false,
    personaText: '',
    comfyEnabled: false,
    comfyBaseUrl: '',
    comfyTimeout: '30s',
    comfySkillEnabled: true,
    envEnabled: true,
    envDir: '',
    envWebuiToken: '',
    rotateEnabled: true,
    rotateHours: '6,12,18,24',
    rotateIdle: '10m',
    rotateHandoffChars: '1000',
  }
}
export function formFromConfig(config: RelayConfigView): RelayFormState {
  return {
    wsUrl: config.wsUrl,
    accessToken: '',
    selfId: config.selfId > 0 ? String(config.selfId) : '',
    groups: config.groups.join(', '),
    workspace: config.workspace,
    chatRetentionDays: String(config.chatRetentionDays),
    gateDebounce: formatDurationMs(config.gate.debounceMs),
    gateFastMinReplyInterval: formatDurationMs(config.gate.fastMinReplyIntervalMs),
    gateJevThreshold: String(config.gate.jevThreshold),
    gateJevModel: config.gate.model,
    gateJevEndpoint: config.gate.jevEndpoint,
    gateJevApiKey: '',
    sessionTitle: config.sessionTitle,
    replyChunkSize: config.replyChunkSize > 0 ? String(config.replyChunkSize) : '',
    commandPrefixes: config.commandPrefixes.join(', '),
    proxyEnabled: config.proxyReply.enabled,
    proxyTargets: config.proxyReply.targets.join(', '),
    proxySilenceWindow: formatDurationMs(config.proxyReply.silenceWindowMs),
    agentPreset: config.agentPreset,
    personaEnabled: config.persona.enabled,
    personaText: config.persona.text,
    comfyEnabled: config.comfy.enabled,
    comfyBaseUrl: config.comfy.baseUrl,
    comfyTimeout: formatDurationMs(config.comfy.timeoutMs),
    comfySkillEnabled: config.comfy.skillEnabled,
    envEnabled: config.environment.enabled,
    envDir: config.environment.dir,
    envWebuiToken: '',
    rotateEnabled: config.rotate.enabled,
    rotateHours: config.rotate.hours.join(','),
    rotateIdle: formatDurationMs(config.rotate.idleMs),
    rotateHandoffChars: String(config.rotate.handoffChars),
  }
}
export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s'
  if (ms % (60 * 60 * 1000) === 0) return String(ms / (60 * 60 * 1000)) + 'h'
  if (ms % (60 * 1000) === 0) return String(ms / (60 * 1000)) + 'm'
  if (ms % 1000 === 0) return String(ms / 1000) + 's'
  return String(ms) + 'ms'
}
export function formatAgo(at: number, now: number = Date.now()): string {
  if (!Number.isFinite(at) || at <= 0) return ''
  const diff = Math.max(0, now - at)
  if (diff < 60 * 1000) return '刚刚'
  if (diff < 60 * 60 * 1000) return Math.floor(diff / (60 * 1000)) + ' 分钟前'
  if (diff < 24 * 60 * 60 * 1000) return Math.floor(diff / (60 * 60 * 1000)) + ' 小时前'
  return Math.floor(diff / (24 * 60 * 60 * 1000)) + ' 天前'
}
export function formatClockTime(at: number): string {
  if (!Number.isFinite(at) || at <= 0) return '--:--:--'
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
}
export function parseDurationMs(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)$/iu.exec(text.trim())
  if (match === null) return null
  const units: Record<string, number> = { ms: 1, s: 1000, m: 60 * 1000, h: 60 * 60 * 1000 }
  const unit = units[match[2].toLowerCase()]
  if (unit === undefined) return null
  const amount = Number(match[1])
  if (!Number.isFinite(amount) || amount < 0) return null
  return Math.round(amount * unit)
}
function splitList(text: string): string[] { return text.split(/[,，\s]+/u).map((item) => item.trim()).filter((item) => item !== '') }
export function parseGroups(text: string): ParseResult<number[]> {
  const problems: string[] = []
  const groups: number[] = []
  for (const item of splitList(text)) {
    if (!/^\d+$/u.test(item)) {
      problems.push('群号必须是数字：' + item)
      continue
    }
    const value = Number(item)
    if (!Number.isSafeInteger(value) || value <= 0) {
      problems.push('群号必须是正整数：' + item)
      continue
    }
    if (!groups.includes(value)) groups.push(value)
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, value: groups }
}
export function parseProxyTargets(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of text.split(/[,，]/u)) {
    const value = item.trim().replace(/^@/u, '').trim()
    if (value === '') continue
    const key = value.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(value)
  }
  return out
}
export function parseCommandPrefixes(text: string): ParseResult<string[]> {
  const prefixes = text
    .split(/[,，]/u)
    .map((item) => item.trim())
    .filter((item) => item !== '')
  return { ok: true, value: prefixes }
}
export function buildConfigPatch(form: RelayFormState): ParseResult<RelayConfigPatch> {
  const problems: string[] = []
  const patch: RelayConfigPatch = {}
  const wsUrl = form.wsUrl.trim()
  if (wsUrl === '') {
  } else if (!/^wss?:\/\//u.test(wsUrl)) {
    problems.push('wsUrl 必须是 ws:// 或 wss:// 地址')
  } else { patch.wsUrl = wsUrl }
  if (form.accessToken.trim() !== '') patch.accessToken = form.accessToken.trim()
  const selfIdText = form.selfId.trim()
  if (selfIdText === '') {
  } else if (!/^\d+$/u.test(selfIdText) || Number(selfIdText) <= 0) {
    problems.push('selfId 必须是正整数')
  } else { patch.selfId = Number(selfIdText) }
  const groups = parseGroups(form.groups)
  if (groups.ok) patch.groups = groups.value
  else problems.push(...groups.problems)
  const workspace = form.workspace.trim()
  if (workspace === '') problems.push('workspace 必填')
  else patch.workspace = workspace
  const retentionText = form.chatRetentionDays.trim()
  const retentionRaw = retentionText === '' ? '0' : retentionText
  const retention = Number(retentionRaw)
  if (!/^\d+$/u.test(retentionRaw) || !Number.isInteger(retention)
    || !(retention === 0 || (retention >= 7 && retention <= 3650))) {
    problems.push('聊天记录保留天数必须是 0（永不自动删除）或 7..3650 的整数')
  } else { patch.chatRetentionDays = retention }
  const sessionTitle = form.sessionTitle.trim()
  if (sessionTitle === '') problems.push('sessionTitle 必填')
  else patch.sessionTitle = sessionTitle
  const chunkText = form.replyChunkSize.trim()
  const chunk = Number(chunkText)
  if (!/^\d+$/u.test(chunkText) || !Number.isInteger(chunk) || chunk < 100 || chunk > 20000) {
    problems.push('replyChunkSize 必须是 100..20000 的整数')
  } else { patch.replyChunkSize = chunk }
  const prefixes = parseCommandPrefixes(form.commandPrefixes)
  if (prefixes.ok) patch.commandPrefixes = prefixes.value
  else problems.push(...prefixes.problems)
  const proxyTargets = parseProxyTargets(form.proxyTargets)
  if (form.proxyEnabled && proxyTargets.length === 0) { problems.push('开启代答时至少要填一个目标（QQ 号或群名片 / 昵称）') }
  const proxySilenceText = form.proxySilenceWindow.trim()
  const proxySilenceMs = parseDurationMs(proxySilenceText)
  if (proxySilenceMs === null || proxySilenceMs > 24 * 60 * 60 * 1000) {
    problems.push('代答沉默窗口必须是 0..24h 的时长（如 10m / 30m；0s = 总是代答）')
  } else {
    patch.proxyReply = { enabled: form.proxyEnabled, targets: proxyTargets, silenceWindow: proxySilenceText, }
  }
  const agentPreset = form.agentPreset.trim()
  patch.agentPreset = agentPreset
  const personaText = form.personaText.trim()
  if (form.personaEnabled && personaText === '') { problems.push('开启轻量人设时至少要填一段人设文本') }
  if (personaText.length > 4000) { problems.push('轻量人设最多 4000 字符') }
  patch.persona = { enabled: form.personaEnabled, text: personaText }
  const comfyBaseUrl = form.comfyBaseUrl.trim()
  if (comfyBaseUrl === '') { problems.push('ComfyUI 服务地址必填（如 http://192.168.1.10:8188）') }
  const comfyTimeoutText = form.comfyTimeout.trim()
  const comfyTimeoutMs = parseDurationMs(comfyTimeoutText)
  if (comfyTimeoutMs === null || comfyTimeoutMs < 3000 || comfyTimeoutMs > 120000) {
    problems.push('ComfyUI 超时必须是 3s..120s 的时长（如 30s）')
  } else if (comfyBaseUrl !== '') {
    patch.comfy = { enabled: form.comfyEnabled, baseUrl: comfyBaseUrl, timeoutMs: comfyTimeoutMs, skillEnabled: form.comfySkillEnabled, }
  }
  const envDir = form.envDir.trim()
  if (envDir === '') {
    problems.push('环境目录必填（默认 ~/napcat-docker）')
  } else if (envDir !== '~' && !envDir.startsWith('~/') && !envDir.startsWith('/')) {
    problems.push('环境目录必须是绝对路径或 ~/ 开头')
  } else if (envDir.split('/').includes('..')) { problems.push('环境目录不能包含 ..') }
  if (envDir !== '' && !problems.some((problem) => problem.startsWith('环境目录'))) {
    const environment: NonNullable<RelayConfigPatch['environment']> = { enabled: form.envEnabled, dir: envDir, }
    const token = form.envWebuiToken.trim()
    if (token !== '') environment.webuiToken = token
    patch.environment = environment
  }
  const rotateHours = form.rotateHours.split(/[,，\s]+/u).filter(Boolean).map(Number)
  if (!rotateHours.length || rotateHours.some(hour => !Number.isInteger(hour) || hour < 1 || hour > 24)) problems.push('交接整点必须是 1..24 的整数列表')
  const rotateIdleText = form.rotateIdle.trim()
  const rotateIdleMs = parseDurationMs(rotateIdleText)
  if (rotateIdleMs === null || rotateIdleMs < 30 * 1000 || rotateIdleMs > 24 * 60 * 60 * 1000) { problems.push('安静窗口必须是 30s..24h 的时长（如 10m）') }
  const rotateHandoff = Number(form.rotateHandoffChars.trim())
  if (!Number.isInteger(rotateHandoff) || rotateHandoff < 120 || rotateHandoff > 2000) { problems.push('交接条字数必须是 120..2000 的整数') }
  if (!problems.some((problem) => problem.startsWith('交接整点') || problem.startsWith('安静窗口') || problem.startsWith('交接条字数'))) {
    patch.rotate = { enabled: form.rotateEnabled, hours: rotateHours, idleMs: rotateIdleMs ?? 0, handoffChars: rotateHandoff, }
  }
  const gate: NonNullable<RelayConfigPatch['gate']> = {}
  const debounceText = form.gateDebounce.trim()
  const debounceMs = parseDurationMs(debounceText)
  if (debounceMs === null || debounceMs > 60 * 1000) {
    problems.push('去抖窗口必须是 0..60s 的时长（如 3s / 500ms）')
  } else { gate.debounce = debounceText }
  const intervalText = form.gateFastMinReplyInterval.trim()
  const intervalMs = parseDurationMs(intervalText)
  if (intervalMs === null || intervalMs > 60 * 60 * 1000) {
    problems.push('最小发言间隔必须是 0..60m 的时长（如 10s / 45s）')
  } else { gate.fastMinReplyInterval = intervalText }
  const thresholdText = form.gateJevThreshold.trim()
  const threshold = Number(thresholdText)
  if (thresholdText === '' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    problems.push('jev 阈值必须是 0..1 的数字（如 0.7）')
  } else { gate.jevThreshold = threshold }
  const jevModel = form.gateJevModel.trim()
  if (jevModel === '') {
    problems.push('jev 模型 id 必填（默认 typesafe/jev-1.14）')
  } else if (jevModel.length > 200) {
    problems.push('jev 模型 id 最多 200 字符')
  } else { gate.model = jevModel }
  const jevEndpoint = form.gateJevEndpoint.trim()
  if (jevEndpoint === '') {
    problems.push('jev 分类器地址必填（默认 https://openrouter.ai/api/alpha/decisions）')
  } else if (!/^https:\/\//iu.test(jevEndpoint)) {
    problems.push('jev 分类器地址必须是 https:// 地址')
  } else if (jevEndpoint.length > 300) {
    problems.push('jev 分类器地址最多 300 字符')
  } else { gate.jevEndpoint = jevEndpoint }
  const jevApiKey = form.gateJevApiKey.trim()
  if (jevApiKey.length > 256) {
    problems.push('OpenRouter API key 最多 256 字符')
  } else if (jevApiKey !== '') { gate.jevApiKey = jevApiKey }
  patch.gate = gate
  return problems.length > 0 ? { ok: false, problems } : { ok: true, value: patch }
}
export function isFormDirty(form: RelayFormState, config: RelayConfigView): boolean {
  const base = formFromConfig(config)
  return (Object.keys(base) as (keyof RelayFormState)[]).some((key) => form[key] !== base[key])
}
export interface RelayPresetDraft {
  id: string
  name: string
  description: string
  persona: string
  provider: string
  model: string
  reasoningEffort: string
  permissionPreset: string
  order: string
}
export function emptyPresetDraft(): RelayPresetDraft {
  return { id: '', name: '', description: '', persona: '', provider: '', model: '', reasoningEffort: '', permissionPreset: '', order: '100', }
}
export function presetDraftFromView(preset: RelayPresetView): RelayPresetDraft {
  return {
    id: preset.id,
    name: preset.name,
    description: preset.description,
    persona: preset.persona,
    provider: preset.model.provider,
    model: preset.model.model,
    reasoningEffort: preset.model.reasoningEffort,
    permissionPreset: preset.permissionPreset,
    order: String(preset.order),
  }
}
export function buildPresetFromDraft(draft: RelayPresetDraft): ParseResult<RelayPresetView> {
  const problems: string[] = []
  const id = draft.id.trim()
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/u.test(id)) { problems.push('预设 id 只能用小写字母 / 数字 / 连字符，且不超过 41 字符') }
  const name = draft.name.trim()
  if (name === '') problems.push('预设名称必填')
  const persona = draft.persona.trim()
  if (persona === '') problems.push('人设文本必填')
  if (persona.length > 4000) problems.push('人设文本最多 4000 字符')
  const provider = draft.provider.trim()
  const model = draft.model.trim()
  if ((provider === '') !== (model === '')) problems.push('模型必须同时选 provider 与 model（或都留空）')
  const orderRaw = draft.order.trim() === '' ? '100' : draft.order.trim()
  const order = Number(orderRaw)
  if (!/^\d+$/u.test(orderRaw) || !Number.isInteger(order) || order < 1 || order > 10000) { problems.push('预设排序必须是 1..10000 的整数') }
  if (problems.length > 0) return { ok: false, problems }
  return {
    ok: true,
    value: {
      id,
      name,
      description: draft.description.trim(),
      persona,
      model: { provider, model, reasoningEffort: provider === '' ? '' : draft.reasoningEffort.trim(), },
      permissionPreset: draft.permissionPreset.trim(),
      order,
    },
  }
}
export interface GroupProjectRow {
  groupId: number
  sessionId: string
  sessionTitle: string
  projectDir: string
}
export function projectRowsFromStatus(status: RelayStatusView): GroupProjectRow[] {
  const byGroup = new Map<number, GroupProjectRow>()
  const ensure = (groupId: number): GroupProjectRow => {
    let row = byGroup.get(groupId)
    if (row === undefined) {
      row = { groupId, sessionId: '', sessionTitle: '', projectDir: '' }
      byGroup.set(groupId, row)
    }
    return row
  }
  for (const groupId of status.config.groups) ensure(groupId)
  for (const [key, value] of Object.entries(status.config.groupWorkspaces)) {
    const groupId = Number(key)
    if (!Number.isSafeInteger(groupId) || groupId <= 0) continue
    ensure(groupId).projectDir = value
  }
  for (const mapping of status.mappings) {
    const row = ensure(mapping.groupId)
    row.sessionId = mapping.sessionId
    row.sessionTitle = mapping.title
  }
  return [...byGroup.values()].sort((left, right) => left.groupId - right.groupId)
}
export function buildGroupWorkspacesPatch(rows: GroupProjectRow[]): Record<string, string> {
  const value: Record<string, string> = {}
  for (const row of rows) {
    const projectDir = row.projectDir.trim()
    if (projectDir === '') continue
    value[String(row.groupId)] = projectDir
  }
  return value
}
export function isProjectRowsDirty(rows: GroupProjectRow[], status: RelayStatusView): boolean {
  const base = new Map(projectRowsFromStatus(status).map((row) => [row.groupId, row.projectDir]))
  return rows.some((row) => (base.get(row.groupId) ?? '') !== row.projectDir.trim())
}
