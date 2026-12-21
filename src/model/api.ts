export interface RelayGateConfigView {
  debounceMs: number
  fastMinReplyIntervalMs: number
  jevThreshold: number
  model: string
  jevEndpoint: string
  jevApiKeyConfigured: boolean
  jevApiKeySource: 'config' | 'env' | 'none'
  jevApiKeyEnv: string
}
export interface RelayGateGroupStatusView {
  groupId: number
  pending: number
  lastBotSpeakAt: number
  lastReplyAt: number
  lastUserMessageAt: number
  cooldownUntil: number
  evaluating: boolean
  dshBusy: boolean
}
export interface RelayGateStatusView {
  enabled: boolean
  classifier: string | null
  model: string
  threshold: number
  slowTimer: number
  pendingMessages: number
  pendingGroups: number
  timers: number
  queue: number
  sendQueue: number
  groups: RelayGateGroupStatusView[]
}
export interface RelayProxyReplyConfigView {
  enabled: boolean
  targets: string[]
  silenceWindowMs: number
}
export interface RelayRotateConfigView {
  enabled: boolean
  hours: number[]
  idleMs: number
  handoffChars: number
}
export interface RelayRotateGroupView {
  groupId: number
  sessionId: string
  tracked: boolean
  startedAt: number
  calls: number
  contextTokens: number
  lastActivityAt: number
  busy: boolean
  reason: '' | 'hours' | 'calls' | 'context'
  due: boolean
}
export interface RelayRotateStatusView {
  config: RelayRotateConfigView | null
  groups: RelayRotateGroupView[]
}
export interface RelayAgentPresetView {
  id: string
  name: string
  description: string
  broken: string
}
export interface RelayPersonaConfigView {
  enabled: boolean
  text: string
}
export interface RelayComfyConfigView {
  enabled: boolean
  baseUrl: string
  timeoutMs: number
  skillEnabled: boolean
}
export interface RelayComfyQueueView {
  running: number
  pending: number
}
export interface RelayComfySkillStateView {
  name: string
  loaded: boolean
  error: string
}
export interface RelayComfyStatusView {
  enabled: boolean
  baseUrl: string
  timeoutMs: number
  skillEnabled: boolean
  supported: boolean
  reachable: boolean
  checking: boolean
  checkedAt: number
  error: string
  version: string
  device: string
  queue: RelayComfyQueueView
  skills: RelayComfySkillStateView[]
}
export interface RelayComfyProbeView {
  target: string
  reachable: boolean
  version: string
  device: string
  queue: RelayComfyQueueView
  error: string
  checkedAt: number
  latencyMs: number
}
export interface RelayComfyTestValue {
  probe: RelayComfyProbeView
  status: RelayStatusView
}
export interface RelayEnvConfigView {
  enabled: boolean
  dir: string
  webuiTokenConfigured: boolean
}
export interface RelayEnvActionView {
  id: string
  title: string
  kind: string
  confirm: boolean
  description: string
}
export interface RelayEnvStepView {
  id: string
  title: string
  status: string
  detail: string
  evidence: string[]
  actions: string[]
}
export interface RelayEnvSummaryView {
  ok: number
  warn: number
  error: number
  skip: number
}
export interface RelayEnvLogEntryView {
  seq: number
  at: number
  level: string
  text: string
}
export interface RelayEnvFixPlanView {
  sequence: string[]
  titles: string[]
  needsConfirm: boolean
  next: { id: string; title: string; status: string; detail: string } | null
}
export interface RelayEnvStatusView {
  supported: boolean
  platform: string
  enabled: boolean
  dir: string
  webuiTokenConfigured: boolean
  checking: boolean
  checkedAt: number
  running: { action: string; startedAt: number } | null
  summary: RelayEnvSummaryView
  steps: RelayEnvStepView[]
  fixPlan: RelayEnvFixPlanView
  actions: RelayEnvActionView[]
  log: { cursor: number; entries: RelayEnvLogEntryView[] }
}
export interface RelayEnvActionValue {
  action: string
  status: RelayEnvStatusView
  logCursor: number
  accepted?: boolean
  url?: string
}
export interface RelayRotateNowValue {
  groupId: number
  sessionId: string
  chars: number
  from: number
  to: number
}
export interface RelayAgentPresetsView {
  supported: boolean
  items: RelayAgentPresetView[]
  missing: boolean
}
export interface RelayPresetView {
  id: string
  name: string
  description: string
  persona: string
  model: {
    provider: string
    model: string
    reasoningEffort: string
  }
  permissionPreset: string
  order: number
}
export interface RelayReasoningEffortView {
  id: string
  name: string
  description: string
}
export interface RelayModelView {
  id: string
  name: string
  description: string
  efforts: RelayReasoningEffortView[]
  defaultEffort: string
}
export interface RelayModelProviderView {
  id: string
  name: string
  models: RelayModelView[]
}
export interface RelayModelCatalogView {
  groups: RelayModelProviderView[]
  default: { provider: string; model: string; reasoningEffort: string }
}
export interface RelayPermissionOptionView {
  value: string
  name: string
  description: string
}
export interface RelayPermissionCatalogView {
  options: RelayPermissionOptionView[]
  defaultPreset: string
}
export interface RelayConfigView {
  wsUrl: string
  selfId: number
  groups: number[]
  workspace: string
  groupWorkspaces: Record<string, string>
  chatRetentionDays: number
  gate: RelayGateConfigView
  gateSupported: boolean
  proxyReply: RelayProxyReplyConfigView
  agentPreset: string
  persona: RelayPersonaConfigView
  comfy: RelayComfyConfigView
  comfySupported: boolean
  environment: RelayEnvConfigView
  environmentSupported: boolean
  rotate: RelayRotateConfigView
  rotateSupported: boolean
  sessionTitle: string
  replyChunkSize: number
  commandPrefixes: string[]
  accessTokenConfigured: boolean
  accessTokenSource: 'profile' | 'settings'
}
export interface RelayMappingView {
  groupId: number
  sessionId: string
  title: string
  workspacePath: string
  createdAt: number
}
export interface RelayWorkspaceAttachIssueView {
  groupId: number
  sessionId: string
  error: string
  at: number
}
export interface RelayStatusView {
  plugin: string
  started: boolean
  connected: boolean
  login: { userId: number; nickname: string } | null
  problems: string[]
  lock: { pid: number; startedAt: number; host?: string } | null
  config: RelayConfigView
  gate: RelayGateStatusView | null
  agentPresets: RelayAgentPresetsView
  presets: RelayPresetView[]
  presetService: { supported: boolean; registered: string[] }
  modelCatalog: RelayModelCatalogView | null
  permissionCatalog: RelayPermissionCatalogView | null
  comfy: RelayComfyStatusView
  mappings: RelayMappingView[]
  workspace: { attachIssues: RelayWorkspaceAttachIssueView[] }
}
export interface RelayCleanupView {
  days: number
  chat: number
  media: number
  at: number
}
export interface RelayCleanupValue {
  cleanup: RelayCleanupView
  status: RelayStatusView
}
export interface RelayPanelMessageMediaView {
  kind: string
  status: string
  path: string
}
export interface RelayPanelMessageView {
  messageId: string
  time: number
  name: string
  text: string
  mentionsSelf: boolean
  replyToId: string
  media: RelayPanelMessageMediaView[]
}
export interface RelayMessagesValue {
  groupId: number
  limit: number
  windowMs: number
  messages: RelayPanelMessageView[]
}
export interface RelayMappingDeleteValue {
  mapping: { groupId: number; removed: boolean }
  status: RelayStatusView
}
export interface RelayMappingsClearValue {
  mappings: { cleared: number }
  status: RelayStatusView
}
export interface RelayPresetsValue {
  presets: RelayPresetView[]
  status: RelayStatusView
}
export interface RelayConfigPatch {
  wsUrl?: string
  accessToken?: string
  selfId?: number
  groups?: number[]
  workspace?: string
  groupWorkspaces?: Record<string, string>
  chatRetentionDays?: number
  gate?: {
    debounce?: string
    fastMinReplyInterval?: string
    jevThreshold?: number
    model?: string
    jevEndpoint?: string
    jevApiKey?: string
  }
  proxyReply?: {
    enabled?: boolean
    targets?: string[]
    silenceWindow?: string
  }
  agentPreset?: string
  persona?: {
    enabled?: boolean
    text?: string
  }
  comfy?: {
    enabled?: boolean
    baseUrl?: string
    timeoutMs?: number
    skillEnabled?: boolean
  }
  environment?: {
    enabled?: boolean
    dir?: string
    webuiToken?: string
  }
  rotate?: {
    enabled?: boolean
    hours?: number[]
    idleMs?: number
    handoffChars?: number
  }
  sessionTitle?: string
  replyChunkSize?: number
  commandPrefixes?: string[]
}
export interface RelayApiError {
  code: string
  message: string
}
export type RelayApiResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: RelayApiError }
export const STATUS_PATH = '/dsh-qq-relay/api/status'
export const CONFIG_PATH = '/dsh-qq-relay/api/config'
export const RECONNECT_PATH = '/dsh-qq-relay/api/reconnect'
export const REBIND_PATH = '/dsh-qq-relay/api/rebind'
export const CLEANUP_PATH = '/dsh-qq-relay/api/cleanup'
export const MESSAGES_PATH = '/dsh-qq-relay/api/messages'
export const MAPPING_DELETE_PATH = '/dsh-qq-relay/api/mapping/delete'
export const MAPPING_CLEAR_PATH = '/dsh-qq-relay/api/mapping/clear'
export const PRESETS_PATH = '/dsh-qq-relay/api/presets'
export const PRESETS_DELETE_PATH = '/dsh-qq-relay/api/presets/delete'
export const COMFY_TEST_PATH = '/dsh-qq-relay/api/comfy/test'
export const ENV_PATH = '/dsh-qq-relay/api/env'
export const ENV_ACTION_PATH = '/dsh-qq-relay/api/env/action'
export const ROTATE_PATH = '/dsh-qq-relay/api/rotate'
export interface ChatSummaryConfig { enabled: boolean; offpeakOnly: boolean; dailyChars: number; weeklyChars: number }
export interface ChatSummaryReport { groupId: number; kind: 'daily' | 'weekly'; day: string; text: string; records: number; empty: boolean; createdAt: number; missingDays?: string[]; sourceVersion?: number; sourceHandoffs?: { from: number; to: number }[]; uncoveredRecords?: number }
export interface ChatSummaryView { groupId: number; config: ChatSummaryConfig; reports: ChatSummaryReport[]; running: string; error: string; directory: string; yesterday: string; previousWeek: string }
export interface ChatSummaryAction { groupId: number; action: 'configure' | 'generate'; config?: ChatSummaryConfig; kind?: 'daily' | 'weekly'; day?: string }
export interface RelaySettingsApi {
  getStatus(): Promise<RelayApiResult<RelayStatusView>>
  saveConfig(patch: RelayConfigPatch): Promise<RelayApiResult<RelayStatusView>>
  reconnect(): Promise<RelayApiResult<RelayStatusView>>
  rebind(groupId: number): Promise<RelayApiResult<RelayStatusView>>
  cleanup(days: number): Promise<RelayApiResult<RelayCleanupValue>>
  messages(groupId: number, limit?: number): Promise<RelayApiResult<RelayMessagesValue>>
  deleteMapping(groupId: number): Promise<RelayApiResult<RelayMappingDeleteValue>>
  clearMappings(): Promise<RelayApiResult<RelayMappingsClearValue>>
  savePreset(preset: RelayPresetView): Promise<RelayApiResult<RelayPresetsValue>>
  deletePreset(id: string): Promise<RelayApiResult<RelayPresetsValue>>
  testComfy(input?: { baseUrl?: string; timeoutMs?: number }): Promise<RelayApiResult<RelayComfyTestValue>>
  getEnv(): Promise<RelayApiResult<RelayEnvStatusView>>
  envAction(input: { action: string; confirm?: boolean }): Promise<RelayApiResult<RelayEnvActionValue>>
  getSummaries(groupId: number): Promise<RelayApiResult<ChatSummaryView>>
  summaryAction(input: ChatSummaryAction): Promise<RelayApiResult<ChatSummaryView>>
  getRotate(): Promise<RelayApiResult<RelayRotateStatusView>>
  rotateNow(groupId: number): Promise<RelayApiResult<RelayRotateNowValue>>
}
function isRecord(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function asGateGroups(value: unknown): RelayGateGroupStatusView[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).map((entry) => ({
    groupId: typeof entry.groupId === 'number' ? entry.groupId : 0,
    pending: typeof entry.pending === 'number' ? entry.pending : 0,
    lastBotSpeakAt: typeof entry.lastBotSpeakAt === 'number' ? entry.lastBotSpeakAt : 0,
    lastReplyAt: typeof entry.lastReplyAt === 'number' ? entry.lastReplyAt : 0,
    lastUserMessageAt: typeof entry.lastUserMessageAt === 'number' ? entry.lastUserMessageAt : 0,
    cooldownUntil: typeof entry.cooldownUntil === 'number' ? entry.cooldownUntil : 0,
    evaluating: entry.evaluating === true,
    dshBusy: entry.dshBusy === true,
  }))
}
function asPanelMessages(value: unknown): RelayPanelMessageView[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).map((entry) => ({
    messageId: typeof entry.messageId === 'string' ? entry.messageId : '',
    time: typeof entry.time === 'number' ? entry.time : 0,
    name: typeof entry.name === 'string' ? entry.name : '',
    text: typeof entry.text === 'string' ? entry.text : '',
    mentionsSelf: entry.mentionsSelf === true,
    replyToId: typeof entry.replyToId === 'string' ? entry.replyToId : '',
    media: Array.isArray(entry.media)
      ? entry.media.filter(isRecord).map((media) => ({
          kind: typeof media.kind === 'string' ? media.kind : '',
          status: typeof media.status === 'string' ? media.status : '',
          path: typeof media.path === 'string' ? media.path : '',
        }))
      : [],
  }))
}
function asWorkspaceAttachIssues(value: unknown): RelayWorkspaceAttachIssueView[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).map((entry) => ({
    groupId: typeof entry.groupId === 'number' ? entry.groupId : 0,
    sessionId: typeof entry.sessionId === 'string' ? entry.sessionId : '',
    error: typeof entry.error === 'string' ? entry.error : '',
    at: typeof entry.at === 'number' ? entry.at : 0,
  })).filter((issue) => issue.sessionId !== '')
}
function asPresets(value: unknown): RelayPresetView[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).map((entry) => {
    const model = isRecord(entry.model) ? entry.model : {}
    return {
      id: typeof entry.id === 'string' ? entry.id : '',
      name: typeof entry.name === 'string' ? entry.name : '',
      description: typeof entry.description === 'string' ? entry.description : '',
      persona: typeof entry.persona === 'string' ? entry.persona : '',
      model: {
        provider: typeof model.provider === 'string' ? model.provider : '',
        model: typeof model.model === 'string' ? model.model : '',
        reasoningEffort: typeof model.reasoningEffort === 'string' ? model.reasoningEffort : '',
      },
      permissionPreset: typeof entry.permissionPreset === 'string' ? entry.permissionPreset : '',
      order: typeof entry.order === 'number' ? entry.order : 100,
    }
  }).filter((preset) => preset.id !== '')
}
function asModelCatalog(value: unknown): RelayModelCatalogView | null {
  if (!isRecord(value) || !Array.isArray(value.groups)) return null
  const groups = value.groups.filter(isRecord).map((group) => ({
    id: typeof group.id === 'string' ? group.id : '',
    name: typeof group.name === 'string' ? group.name : '',
    models: Array.isArray(group.models)
      ? group.models.filter(isRecord).map((model) => {
          const reasoning = isRecord(model.reasoning) ? model.reasoning : null
          return {
            id: typeof model.id === 'string' ? model.id : '',
            name: typeof model.name === 'string' ? model.name : '',
            description: typeof model.description === 'string' ? model.description : '',
            efforts: reasoning !== null && Array.isArray(reasoning.efforts)
              ? reasoning.efforts.filter(isRecord).map((effort) => ({
                  id: typeof effort.id === 'string' ? effort.id : '',
                  name: typeof effort.name === 'string' ? effort.name : '',
                  description: typeof effort.description === 'string' ? effort.description : '',
                }))
              : [],
            defaultEffort: reasoning !== null && typeof reasoning.defaultEffort === 'string'
              ? reasoning.defaultEffort
              : '',
          }
        })
      : [],
  }))
  const def = isRecord(value.default) ? value.default : {}
  return {
    groups,
    default: {
      provider: typeof def.provider === 'string' ? def.provider : '',
      model: typeof def.model === 'string' ? def.model : '',
      reasoningEffort: typeof def.reasoningEffort === 'string' ? def.reasoningEffort : '',
    },
  }
}
function asPermissionCatalog(value: unknown): RelayPermissionCatalogView | null {
  if (!isRecord(value) || !Array.isArray(value.options)) return null
  return {
    options: value.options.filter(isRecord).map((option) => ({
      value: typeof option.value === 'string' ? option.value : '',
      name: typeof option.name === 'string' ? option.name : '',
      description: typeof option.description === 'string' ? option.description : '',
    })).filter((option) => option.value !== ''),
    defaultPreset: typeof value.defaultPreset === 'string' ? value.defaultPreset : '',
  }
}
function asAgentPresetItems(value: unknown): RelayAgentPresetView[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).map((entry) => ({
    id: typeof entry.id === 'string' ? entry.id : '',
    name: typeof entry.name === 'string' ? entry.name : '',
    description: typeof entry.description === 'string' ? entry.description : '',
    broken: typeof entry.broken === 'string' ? entry.broken : '',
  })).filter((entry) => entry.id !== '')
}
function asComfyQueue(value: unknown): RelayComfyQueueView {
  if (!isRecord(value)) return { running: 0, pending: 0 }
  return { running: typeof value.running === 'number' ? value.running : 0, pending: typeof value.pending === 'number' ? value.pending : 0, }
}
function asComfyConfig(value: unknown): RelayComfyConfigView {
  if (!isRecord(value)) {
    return { enabled: false, baseUrl: 'http://192.168.1.10:8188', timeoutMs: 30000, skillEnabled: true, }
  }
  return {
    enabled: value.enabled === true,
    baseUrl: typeof value.baseUrl === 'string' && value.baseUrl !== ''
      ? value.baseUrl
      : 'http://192.168.1.10:8188',
    timeoutMs: typeof value.timeoutMs === 'number' ? value.timeoutMs : 30000,
    skillEnabled: value.skillEnabled !== false,
  }
}
function asComfySkills(value: Record<string, unknown>): RelayComfySkillStateView[] {
  if (Array.isArray(value.skills)) {
    return value.skills.filter(isRecord).map((entry) => ({
      name: typeof entry.name === 'string' ? entry.name : '',
      loaded: entry.loaded === true,
      error: typeof entry.error === 'string' ? entry.error : '',
    })).filter((entry) => entry.name !== '')
  }
  const legacy = isRecord(value.skill) ? value.skill : null
  if (legacy === null) return []
  const name = typeof legacy.name === 'string' ? legacy.name : ''
  if (name === '') return []
  return [{ name, loaded: legacy.loaded === true, error: typeof legacy.error === 'string' ? legacy.error : '', }]
}
function asComfyStatus(value: unknown): RelayComfyStatusView {
  if (!isRecord(value)) {
    return {
      enabled: false,
      baseUrl: '',
      timeoutMs: 30000,
      skillEnabled: false,
      supported: false,
      reachable: false,
      checking: false,
      checkedAt: 0,
      error: '',
      version: '',
      device: '',
      queue: { running: 0, pending: 0 },
      skills: [],
    }
  }
  return {
    enabled: value.enabled === true,
    baseUrl: typeof value.baseUrl === 'string' ? value.baseUrl : '',
    timeoutMs: typeof value.timeoutMs === 'number' ? value.timeoutMs : 30000,
    skillEnabled: value.skillEnabled !== false,
    supported: value.supported === true,
    reachable: value.reachable === true,
    checking: value.checking === true,
    checkedAt: typeof value.checkedAt === 'number' ? value.checkedAt : 0,
    error: typeof value.error === 'string' ? value.error : '',
    version: typeof value.version === 'string' ? value.version : '',
    device: typeof value.device === 'string' ? value.device : '',
    queue: asComfyQueue(value.queue),
    skills: asComfySkills(value),
  }
}
function asComfyProbe(value: unknown, fallback: RelayComfyStatusView): RelayComfyProbeView {
  if (!isRecord(value)) {
    return {
      target: fallback.baseUrl,
      reachable: fallback.reachable,
      version: fallback.version,
      device: fallback.device,
      queue: asComfyQueue(fallback.queue),
      error: fallback.error,
      checkedAt: fallback.checkedAt,
      latencyMs: 0,
    }
  }
  return {
    target: typeof value.target === 'string' ? value.target : fallback.baseUrl,
    reachable: value.reachable === true,
    version: typeof value.version === 'string' ? value.version : '',
    device: typeof value.device === 'string' ? value.device : '',
    queue: asComfyQueue(value.queue),
    error: typeof value.error === 'string' ? value.error : '',
    checkedAt: typeof value.checkedAt === 'number' ? value.checkedAt : 0,
    latencyMs: typeof value.latencyMs === 'number' ? value.latencyMs : 0,
  }
}
function asEnvConfig(value: unknown): RelayEnvConfigView {
  if (!isRecord(value)) {
    return { enabled: true, dir: '~/napcat-docker', webuiTokenConfigured: false }
  }
  return {
    enabled: value.enabled !== false,
    dir: typeof value.dir === 'string' && value.dir !== '' ? value.dir : '~/napcat-docker',
    webuiTokenConfigured: value.webuiTokenConfigured === true,
  }
}
function asRotateConfig(value: unknown): RelayRotateConfigView {
  const numberOr = (raw: unknown, fallback: number): number =>
    typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : fallback
  if (!isRecord(value)) {
    return { enabled: true, hours: [6, 12, 18, 24], idleMs: 10 * 60 * 1000, handoffChars: 1000 }
  }
  return {
    enabled: value.enabled !== false,
    hours: Array.isArray(value.hours) ? value.hours.map(Number) : [6, 12, 18, 24],
    idleMs: numberOr(value.idleMs, 10 * 60 * 1000),
    handoffChars: numberOr(value.handoffChars, 1000),
  }
}
function asRotateStatus(value: unknown): RelayRotateStatusView {
  if (!isRecord(value)) return { config: null, groups: [] }
  const groups = Array.isArray(value.groups)
    ? value.groups.filter(isRecord).map((entry): RelayRotateGroupView => ({
        groupId: typeof entry.groupId === 'number' ? entry.groupId : 0,
        sessionId: typeof entry.sessionId === 'string' ? entry.sessionId : '',
        tracked: entry.tracked === true,
        startedAt: typeof entry.startedAt === 'number' ? entry.startedAt : 0,
        calls: typeof entry.calls === 'number' ? entry.calls : 0,
        contextTokens: typeof entry.contextTokens === 'number' ? entry.contextTokens : 0,
        lastActivityAt: typeof entry.lastActivityAt === 'number' ? entry.lastActivityAt : 0,
        busy: entry.busy === true,
        reason: entry.reason === 'hours' || entry.reason === 'calls' || entry.reason === 'context' ? entry.reason : '',
        due: entry.due === true,
      }))
    : []
  return { config: isRecord(value.config) ? asRotateConfig(value.config) : null, groups }
}
function asEnvSteps(value: unknown): RelayEnvStepView[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).map((entry) => ({
    id: typeof entry.id === 'string' ? entry.id : '',
    title: typeof entry.title === 'string' ? entry.title : '',
    status: typeof entry.status === 'string' ? entry.status : 'skip',
    detail: typeof entry.detail === 'string' ? entry.detail : '',
    evidence: Array.isArray(entry.evidence)
      ? entry.evidence.filter((line): line is string => typeof line === 'string')
      : [],
    actions: Array.isArray(entry.actions)
      ? entry.actions.filter((action): action is string => typeof action === 'string')
      : [],
  })).filter((entry) => entry.id !== '')
}
function asEnvActions(value: unknown): RelayEnvActionView[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).map((entry) => ({
    id: typeof entry.id === 'string' ? entry.id : '',
    title: typeof entry.title === 'string' ? entry.title : '',
    kind: typeof entry.kind === 'string' ? entry.kind : 'none',
    confirm: entry.confirm === true,
    description: typeof entry.description === 'string' ? entry.description : '',
  })).filter((entry) => entry.id !== '')
}
function asEnvLogEntries(value: unknown): RelayEnvLogEntryView[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).map((entry) => ({
    seq: typeof entry.seq === 'number' ? entry.seq : 0,
    at: typeof entry.at === 'number' ? entry.at : 0,
    level: typeof entry.level === 'string' ? entry.level : 'info',
    text: typeof entry.text === 'string' ? entry.text : '',
  }))
}
function asEnvFixPlan(value: unknown): RelayEnvFixPlanView {
  const source = isRecord(value) ? value : {}
  const sequence = Array.isArray(source.sequence)
    ? source.sequence.filter((id): id is string => typeof id === 'string')
    : []
  const titles = Array.isArray(source.titles)
    ? source.titles.filter((title): title is string => typeof title === 'string')
    : []
  const nextRaw = isRecord(source.next) ? source.next : null
  return {
    sequence,
    titles: titles.length === sequence.length ? titles : sequence,
    needsConfirm: source.needsConfirm === true,
    next: nextRaw === null
      ? null
      : {
          id: typeof nextRaw.id === 'string' ? nextRaw.id : '',
          title: typeof nextRaw.title === 'string' ? nextRaw.title : '',
          status: typeof nextRaw.status === 'string' ? nextRaw.status : '',
          detail: typeof nextRaw.detail === 'string' ? nextRaw.detail : '',
        },
  }
}
function asEnvStatus(value: unknown): RelayEnvStatusView | null {
  if (!isRecord(value)) return null
  const summary = isRecord(value.summary) ? value.summary : {}
  const running = isRecord(value.running) ? value.running : null
  const log = isRecord(value.log) ? value.log : {}
  return {
    supported: value.supported === true,
    platform: typeof value.platform === 'string' ? value.platform : '',
    enabled: value.enabled !== false,
    dir: typeof value.dir === 'string' ? value.dir : '',
    webuiTokenConfigured: value.webuiTokenConfigured === true,
    checking: value.checking === true,
    checkedAt: typeof value.checkedAt === 'number' ? value.checkedAt : 0,
    running: running === null
      ? null
      : { action: typeof running.action === 'string' ? running.action : '', startedAt: typeof running.startedAt === 'number' ? running.startedAt : 0, },
    summary: {
      ok: typeof summary.ok === 'number' ? summary.ok : 0,
      warn: typeof summary.warn === 'number' ? summary.warn : 0,
      error: typeof summary.error === 'number' ? summary.error : 0,
      skip: typeof summary.skip === 'number' ? summary.skip : 0,
    },
    steps: asEnvSteps(value.steps),
    fixPlan: asEnvFixPlan(value.fixPlan),
    actions: asEnvActions(value.actions),
    log: { cursor: typeof log.cursor === 'number' ? log.cursor : 0, entries: asEnvLogEntries(log.entries), },
  }
}
function asStatus(value: unknown): RelayStatusView | null {
  if (!isRecord(value)) return null
  const config = isRecord(value.config) ? value.config : {}
  const login = isRecord(value.login) ? value.login : null
  const lock = isRecord(value.lock) ? value.lock : null
  const mappings = Array.isArray(value.mappings) ? value.mappings.filter(isRecord) : []
  return {
    plugin: typeof value.plugin === 'string' ? value.plugin : 'dsh-qq-relay',
    started: value.started === true,
    connected: value.connected === true,
    login: login === null
      ? null
      : { userId: typeof login.userId === 'number' ? login.userId : 0, nickname: typeof login.nickname === 'string' ? login.nickname : '', },
    problems: Array.isArray(value.problems)
      ? value.problems.filter((problem): problem is string => typeof problem === 'string')
      : [],
    lock: lock === null
      ? null
      : {
          pid: typeof lock.pid === 'number' ? lock.pid : 0,
          startedAt: typeof lock.startedAt === 'number' ? lock.startedAt : 0,
          host: typeof lock.host === 'string' ? lock.host : undefined,
        },
    config: {
      wsUrl: typeof config.wsUrl === 'string' ? config.wsUrl : '',
      selfId: typeof config.selfId === 'number' ? config.selfId : 0,
      groups: Array.isArray(config.groups)
        ? config.groups.filter((groupId): groupId is number => typeof groupId === 'number')
        : [],
      workspace: typeof config.workspace === 'string' ? config.workspace : '',
      groupWorkspaces: isRecord(config.groupWorkspaces)
        ? Object.fromEntries(
            Object.entries(config.groupWorkspaces)
              .filter(([key, value]) => /^\d+$/u.test(key) && typeof value === 'string' && value !== '')
              .map(([key, value]) => [key, value as string]),
          )
        : {},
      chatRetentionDays: typeof config.chatRetentionDays === 'number' ? config.chatRetentionDays : 0,
      gate: isRecord(config.gate)
        ? {
            debounceMs: typeof config.gate.debounceMs === 'number' ? config.gate.debounceMs : 5000,
            fastMinReplyIntervalMs: typeof config.gate.fastMinReplyIntervalMs === 'number'
              ? config.gate.fastMinReplyIntervalMs
              : 45000,
            jevThreshold: typeof config.gate.jevThreshold === 'number' ? config.gate.jevThreshold : 0.7,
            model: typeof config.gate.model === 'string' && config.gate.model !== ''
              ? config.gate.model
              : 'typesafe/jev-1.14',
            jevEndpoint: typeof config.gate.jevEndpoint === 'string' && config.gate.jevEndpoint !== ''
              ? config.gate.jevEndpoint
              : 'https://openrouter.ai/api/alpha/decisions',
            jevApiKeyConfigured: config.gate.jevApiKeyConfigured === true,
            jevApiKeySource: config.gate.jevApiKeySource === 'env'
              ? 'env'
              : (config.gate.jevApiKeySource === 'config' || config.gate.jevApiKeyConfigured === true ? 'config' : 'none'),
            jevApiKeyEnv: typeof config.gate.jevApiKeyEnv === 'string' && config.gate.jevApiKeyEnv !== ''
              ? config.gate.jevApiKeyEnv
              : 'OPENROUTER_API_KEY',
          }
        : {
            debounceMs: 5000,
            fastMinReplyIntervalMs: 45000,
            jevThreshold: 0.7,
            model: 'typesafe/jev-1.14',
            jevEndpoint: 'https://openrouter.ai/api/alpha/decisions',
            jevApiKeyConfigured: false,
            jevApiKeySource: 'none',
            jevApiKeyEnv: 'OPENROUTER_API_KEY',
          },
      gateSupported: isRecord(config.gate),
      proxyReply: isRecord(config.proxyReply)
        ? {
            enabled: config.proxyReply.enabled === true,
            targets: Array.isArray(config.proxyReply.targets)
              ? config.proxyReply.targets.filter((target): target is string => typeof target === 'string' && target !== '')
              : [],
            silenceWindowMs: typeof config.proxyReply.silenceWindowMs === 'number'
              ? config.proxyReply.silenceWindowMs
              : 10 * 60 * 1000,
          }
        : { enabled: false, targets: [], silenceWindowMs: 10 * 60 * 1000 },
      agentPreset: typeof config.agentPreset === 'string' ? config.agentPreset : '',
      persona: isRecord(config.persona)
        ? { enabled: config.persona.enabled === true, text: typeof config.persona.text === 'string' ? config.persona.text : '', }
        : { enabled: false, text: '' },
      comfy: asComfyConfig(config.comfy),
      comfySupported: config.comfySupported === true,
      environment: asEnvConfig(config.environment),
      environmentSupported: isRecord(config.environment),
      rotate: asRotateConfig(config.rotate),
      rotateSupported: isRecord(config.rotate),
      sessionTitle: typeof config.sessionTitle === 'string' ? config.sessionTitle : '',
      replyChunkSize: typeof config.replyChunkSize === 'number' ? config.replyChunkSize : 0,
      commandPrefixes: Array.isArray(config.commandPrefixes)
        ? config.commandPrefixes.filter((prefix): prefix is string => typeof prefix === 'string')
        : [],
      accessTokenConfigured: config.accessTokenConfigured === true,
      accessTokenSource: config.accessTokenSource === 'settings' ? 'settings' : 'profile',
    },
    agentPresets: isRecord(value.agentPresets)
      ? { supported: value.agentPresets.supported === true, items: asAgentPresetItems(value.agentPresets.items), missing: value.agentPresets.missing === true, }
      : { supported: false, items: [], missing: false },
    presets: asPresets(value.presets),
    presetService: isRecord(value.presetService)
      ? {
          supported: value.presetService.supported === true,
          registered: Array.isArray(value.presetService.registered)
            ? value.presetService.registered.filter((id): id is string => typeof id === 'string')
            : [],
        }
      : { supported: false, registered: [] },
    modelCatalog: asModelCatalog(value.modelCatalog),
    permissionCatalog: asPermissionCatalog(value.permissionCatalog),
    comfy: asComfyStatus(value.comfy),
    gate: isRecord(value.gate)
      ? {
          enabled: value.gate.enabled === true,
          classifier: typeof value.gate.classifier === 'string' ? value.gate.classifier : null,
          model: typeof value.gate.model === 'string' ? value.gate.model : '',
          threshold: typeof value.gate.threshold === 'number' ? value.gate.threshold : 0,
          slowTimer: typeof value.gate.slowTimer === 'number' ? value.gate.slowTimer : 0,
          pendingMessages: typeof value.gate.pendingMessages === 'number' ? value.gate.pendingMessages : 0,
          pendingGroups: typeof value.gate.pendingGroups === 'number' ? value.gate.pendingGroups : 0,
          timers: typeof value.gate.timers === 'number' ? value.gate.timers : 0,
          queue: typeof value.gate.queue === 'number' ? value.gate.queue : 0,
          sendQueue: typeof value.gate.sendQueue === 'number' ? value.gate.sendQueue : 0,
          groups: asGateGroups(value.gate.groups),
        }
      : null,
    workspace: { attachIssues: isRecord(value.workspace) ? asWorkspaceAttachIssues(value.workspace.attachIssues) : [], },
    mappings: mappings.map((entry) => ({
      groupId: typeof entry.groupId === 'number' ? entry.groupId : 0,
      sessionId: typeof entry.sessionId === 'string' ? entry.sessionId : '',
      title: typeof entry.title === 'string' ? entry.title : '',
      workspacePath: typeof entry.workspacePath === 'string' ? entry.workspacePath : '',
      createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : 0,
    })),
  }
}
async function requestEnvelope(
  fetchImpl: typeof fetch,
  path: string,
  init?: RequestInit,
): Promise<RelayApiResult<unknown>> {
  let response: Response
  try {
    response = await fetchImpl(path, { cache: 'no-store', ...init })
  } catch (error) {
    const detail = error instanceof Error && error.message !== '' ? '：' + error.message : ''
    return { ok: false, error: { code: 'NETWORK', message: '连不上 host' + detail } }
  }
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch { payload = null }
  if (isRecord(payload) && payload.ok === true) {
    return { ok: true, value: payload.value }
  }
  const error = isRecord(payload) && isRecord(payload.error) ? payload.error : null
  return {
    ok: false,
    error: {
      code: error !== null && typeof error.code === 'string' ? error.code : 'HTTP_' + String(response.status),
      message: error !== null && typeof error.message === 'string' && error.message !== ''
        ? error.message
        : '请求失败（HTTP ' + String(response.status) + '）。',
    },
  }
}
function badPayload<T>(): RelayApiResult<T> {
  return { ok: false, error: { code: 'BAD_PAYLOAD', message: 'host 返回了无法识别的数据。' } }
}
export function createRelaySettingsApi(options: { fetch: typeof fetch }): RelaySettingsApi {
  const fetchImpl = options.fetch
  async function requestStatus(path: string, init?: RequestInit): Promise<RelayApiResult<RelayStatusView>> {
    const result = await requestEnvelope(fetchImpl, path, init)
    if (!result.ok) return result
    const status = asStatus(result.value)
    return status !== null ? { ok: true, value: status } : badPayload<RelayStatusView>()
  }
  const jsonPost = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return {
    getStatus: () => requestStatus(STATUS_PATH),
    saveConfig: (patch) => requestStatus(CONFIG_PATH, jsonPost(patch)),
    reconnect: () => requestStatus(RECONNECT_PATH, { method: 'POST' }),
    rebind: (groupId) => requestStatus(REBIND_PATH, jsonPost({ groupId })),
    async cleanup(days) {
      const result = await requestEnvelope(fetchImpl, CLEANUP_PATH, jsonPost({ days }))
      if (!result.ok) return result
      const value = result.value
      const status = isRecord(value) ? asStatus(value.status) : null
      const cleanup = isRecord(value) && isRecord(value.cleanup) ? value.cleanup : null
      if (status === null || cleanup === null) return badPayload<RelayCleanupValue>()
      return {
        ok: true,
        value: {
          cleanup: {
            days: typeof cleanup.days === 'number' ? cleanup.days : days,
            chat: typeof cleanup.chat === 'number' ? cleanup.chat : 0,
            media: typeof cleanup.media === 'number' ? cleanup.media : 0,
            at: typeof cleanup.at === 'number' ? cleanup.at : 0,
          },
          status,
        },
      }
    },
    async messages(groupId, limit) {
      const params = new URLSearchParams({ groupId: String(groupId) })
      if (typeof limit === 'number' && Number.isFinite(limit)) params.set('limit', String(limit))
      const result = await requestEnvelope(fetchImpl, MESSAGES_PATH + '?' + params.toString())
      if (!result.ok) return result
      if (!isRecord(result.value)) return badPayload<RelayMessagesValue>()
      return {
        ok: true,
        value: {
          groupId: typeof result.value.groupId === 'number' ? result.value.groupId : groupId,
          limit: typeof result.value.limit === 'number' ? result.value.limit : 0,
          windowMs: typeof result.value.windowMs === 'number' ? result.value.windowMs : 0,
          messages: asPanelMessages(result.value.messages),
        },
      }
    },
    async savePreset(preset) {
      const result = await requestEnvelope(fetchImpl, PRESETS_PATH, jsonPost({ preset }))
      if (!result.ok) return result
      const value = result.value
      const status = isRecord(value) ? asStatus(value.status) : null
      if (status === null || !isRecord(value)) return badPayload<RelayPresetsValue>()
      return { ok: true, value: { presets: asPresets(value.presets), status } }
    },
    async deletePreset(id) {
      const result = await requestEnvelope(fetchImpl, PRESETS_DELETE_PATH, jsonPost({ id }))
      if (!result.ok) return result
      const value = result.value
      const status = isRecord(value) ? asStatus(value.status) : null
      if (status === null || !isRecord(value)) return badPayload<RelayPresetsValue>()
      return { ok: true, value: { presets: asPresets(value.presets), status } }
    },
    async getEnv() {
      const result = await requestEnvelope(fetchImpl, ENV_PATH)
      if (!result.ok) return result
      const env = asEnvStatus(result.value)
      return env !== null ? { ok: true, value: env } : badPayload<RelayEnvStatusView>()
    },
    async envAction(input) {
      const body: { action: string; confirm?: boolean } = { action: input.action }
      if (input.confirm === true) body.confirm = true
      const result = await requestEnvelope(fetchImpl, ENV_ACTION_PATH, jsonPost(body))
      if (!result.ok) return result
      const value = result.value
      const status = isRecord(value) ? asEnvStatus(value.status) : null
      if (status === null || !isRecord(value)) return badPayload<RelayEnvActionValue>()
      return {
        ok: true,
        value: {
          action: typeof value.action === 'string' ? value.action : input.action,
          status,
          logCursor: typeof value.logCursor === 'number' ? value.logCursor : 0,
          accepted: value.accepted === true,
          url: typeof value.url === 'string' ? value.url : undefined,
        },
      }
    },
    async getSummaries(groupId) {
      const result = await requestEnvelope(fetchImpl, '/dsh-qq-relay/api/summaries?groupId=' + groupId)
      if (!result.ok) return result
      if (!isRecord(result.value) || !Array.isArray(result.value.reports) || !isRecord(result.value.config)) return badPayload<ChatSummaryView>()
      return { ok: true, value: result.value as unknown as ChatSummaryView }
    },
    async summaryAction(input) {
      const result = await requestEnvelope(fetchImpl, '/dsh-qq-relay/api/summaries', jsonPost(input))
      if (!result.ok) return result
      if (!isRecord(result.value) || !Array.isArray(result.value.reports) || !isRecord(result.value.config)) return badPayload<ChatSummaryView>()
      return { ok: true, value: result.value as unknown as ChatSummaryView }
    },
    async getRotate() {
      const result = await requestEnvelope(fetchImpl, ROTATE_PATH)
      if (!result.ok) return result
      return { ok: true, value: asRotateStatus(result.value) }
    },
    async rotateNow(groupId) {
      const result = await requestEnvelope(fetchImpl, ROTATE_PATH, jsonPost({ groupId }))
      if (!result.ok) return result
      const value = result.value
      if (!isRecord(value)) return badPayload<RelayRotateNowValue>()
      return {
        ok: true,
        value: {
          groupId: typeof value.groupId === 'number' ? value.groupId : groupId,
          sessionId: typeof value.sessionId === 'string' ? value.sessionId : '',
          chars: typeof value.chars === 'number' ? value.chars : 0,
          from: typeof value.from === 'number' ? value.from : 0,
          to: typeof value.to === 'number' ? value.to : 0,
        },
      }
    },
    async testComfy(input) {
      const body: { baseUrl?: string; timeoutMs?: number } = {}
      if (typeof input?.baseUrl === 'string' && input.baseUrl.trim() !== '') body.baseUrl = input.baseUrl.trim()
      if (typeof input?.timeoutMs === 'number' && Number.isFinite(input.timeoutMs)) body.timeoutMs = input.timeoutMs
      const result = await requestEnvelope(fetchImpl, COMFY_TEST_PATH, jsonPost(body))
      if (!result.ok) return result
      const value = result.value
      const status = isRecord(value) ? asStatus(value.status) : null
      if (status === null || !isRecord(value)) return badPayload<RelayComfyTestValue>()
      return {
        ok: true,
        value: { probe: asComfyProbe(value.probe, status.comfy), status },
      }
    },
    async deleteMapping(groupId) {
      const result = await requestEnvelope(fetchImpl, MAPPING_DELETE_PATH, jsonPost({ groupId }))
      if (!result.ok) return result
      const value = result.value
      const status = isRecord(value) ? asStatus(value.status) : null
      const mapping = isRecord(value) && isRecord(value.mapping) ? value.mapping : null
      if (status === null || mapping === null) return badPayload<RelayMappingDeleteValue>()
      return {
        ok: true,
        value: {
          mapping: { groupId: typeof mapping.groupId === 'number' ? mapping.groupId : groupId, removed: mapping.removed === true, },
          status,
        },
      }
    },
    async clearMappings() {
      const result = await requestEnvelope(fetchImpl, MAPPING_CLEAR_PATH, { method: 'POST' })
      if (!result.ok) return result
      const value = result.value
      const status = isRecord(value) ? asStatus(value.status) : null
      const mappings = isRecord(value) && isRecord(value.mappings) ? value.mappings : null
      if (status === null || mappings === null) return badPayload<RelayMappingsClearValue>()
      return {
        ok: true,
        value: {
          mappings: { cleared: typeof mappings.cleared === 'number' ? mappings.cleared : 0 },
          status,
        },
      }
    },
  }
}
