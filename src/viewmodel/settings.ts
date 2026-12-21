import { useCallback, useEffect, useMemo, useState } from 'react'
import { createRelaySettingsApi, type RelayApiResult, type RelayComfyProbeView, type RelayPanelMessageView, type RelayPresetView, type RelayRotateStatusView, type RelayStatusView } from '../model/api.js'
import { buildConfigPatch, buildGroupWorkspacesPatch, buildPresetFromDraft, emptyForm, emptyPresetDraft, formFromConfig, isFormDirty, isProjectRowsDirty, parseDurationMs, presetDraftFromView, projectRowsFromStatus, type GroupProjectRow, type RelayFormState, type RelayPresetDraft } from '../model/form.js'
const api = createRelaySettingsApi({ fetch: (input, init) => globalThis.fetch(input, init) })
export type SettingsTab = 'connection' | 'env' | 'project' | 'behavior' | 'comfy' | 'presets' | 'records'
export const SETTINGS_TABS: ReadonlyArray<{ id: SettingsTab; label: string }> = [
  { id: 'connection', label: '连接' },
  { id: 'env', label: '环境' },
  { id: 'project', label: '项目' },
  { id: 'behavior', label: '行为' },
  { id: 'comfy', label: '画图 / 视频' },
  { id: 'presets', label: '预设' },
  { id: 'records', label: '记录' },
]
export type RelayFormTextField = Exclude<
  keyof RelayFormState,
  'proxyEnabled' | 'personaEnabled' | 'comfyEnabled' | 'comfySkillEnabled' | 'envEnabled' | 'rotateEnabled'
>
export type StatusTone = 'ok' | 'warn' | 'error' | 'muted'
export interface StatusLine {
  tone: StatusTone
  text: string
}
export function errorText<T>(result: RelayApiResult<T>): string { return result.ok ? '' : result.error.message }
export function describeStatus(status: RelayStatusView | null): StatusLine {
  if (status === null) return { tone: 'muted', text: '加载中…' }
  if (!status.started) {
    if (status.lock !== null) {
      return { tone: 'warn', text: '未启动：另一个实例（pid ' + String(status.lock.pid) + '）正在运行' }
    }
    if (status.problems.length > 0) return { tone: 'error', text: '未启动：配置待补全' }
    return { tone: 'muted', text: '未启动（等待宿主就绪）' }
  }
  if (status.connected) {
    const login = status.login
    const who = login !== null && (login.nickname !== '' || login.userId > 0)
      ? 'QQ ' + (login.nickname !== '' ? login.nickname : String(login.userId))
      : String(status.config.selfId)
    return { tone: 'ok', text: '已连接（' + who + '）' }
  }
  return { tone: 'warn', text: '连接中…（断线自动重连）' }
}
export function tokenHint(status: RelayStatusView | null): string {
  if (status === null) return '保存后生效'
  if (!status.config.accessTokenConfigured) return '未配置；建议在 profile patch 里用 !!js 从环境变量读取'
  const source = status.config.accessTokenSource === 'settings' ? '配置页保存值' : 'profile patch / 环境变量'
  return '已配置（来源：' + source + '）；留空表示不修改'
}
export function describeGate(status: RelayStatusView | null): StatusLine {
  if (status === null) return { tone: 'muted', text: '闸门状态读取中…' }
  if (!status.config.gateSupported) {
    return { tone: 'warn', text: '宿主还是旧版本（未加载支持闸门配置的版本）：下面参数暂时不会生效，重启该 profile 的 GUI 后再保存。' }
  }
  const gate = status.gate
  if (gate === null) return { tone: 'muted', text: '闸门状态读取中…' }
  if (!gate.enabled) {
    return { tone: 'muted', text: '闸门当前关闭（gate.enabled 来自 profile patch）：下面的参数会保存，开启后才生效。' }
  }
  if (gate.classifier === null) {
    return { tone: 'warn', text: '闸门已开启，但分类器未就绪：普通群消息不会接话（@ / 引用 / 命令仍直通）。' }
  }
  return { tone: 'ok', text: '闸门已开启 · 分类器 ' + gate.classifier + ' · 阈值 ' + String(gate.threshold) + '；保存后立即重建闸门。', }
}
export function describeComfy(status: RelayStatusView | null): StatusLine {
  if (status === null) return { tone: 'muted', text: '画图 / 视频状态读取中…' }
  const comfy = status.comfy
  if (!comfy.enabled) return { tone: 'muted', text: '画图 / 视频能力已关闭' }
  if (comfy.checking) return { tone: 'muted', text: '正在检查 ComfyUI…' }
  if (!comfy.reachable) {
    const detail = comfy.error !== '' ? comfy.error : '尚未检查'
    return { tone: 'warn', text: 'ComfyUI 连不上：' + detail }
  }
  if (!comfy.supported) {
    return { tone: 'warn', text: '宿主没有 skills 服务，画图 / 视频 skill 无法加载' }
  }
  const version = comfy.version !== '' ? comfy.version : '未知版本'
  const total = comfy.skills.length
  if (total === 0) return { tone: 'ok', text: 'ComfyUI ' + version + ' 可用 · skill 状态未知' }
  const loaded = comfy.skills.filter((skill) => skill.loaded).map((skill) => skill.name)
  if (loaded.length === total) {
    return { tone: 'ok', text: 'ComfyUI ' + version + ' 可用 · 已加载 ' + loaded.join(' / ') }
  }
  if (loaded.length === 0) {
    return { tone: 'warn', text: 'ComfyUI ' + version + ' 可用 · ' + String(total) + ' 个 skill 都未加载' }
  }
  return { tone: 'warn', text: 'ComfyUI ' + version + ' 可用 · ' + String(loaded.length) + '/' + String(total) + ' 个 skill 已加载', }
}
export interface RelayComfyProbeState {
  busy: boolean
  error: string | null
  result: RelayComfyProbeView | null
}
const EMPTY_COMFY_PROBE: RelayComfyProbeState = { busy: false, error: null, result: null }
export interface RelayRotateState {
  view: RelayRotateStatusView | null
  rotatingGroupId: number | null
  error: string | null
  notice: string | null
}
const EMPTY_ROTATE: RelayRotateState = { view: null, rotatingGroupId: null, error: null, notice: null }
export interface RelayMessagesState {
  groupId: number | null
  items: RelayPanelMessageView[]
  busy: boolean
  error: string | null
  windowMs: number
}
const EMPTY_MESSAGES: RelayMessagesState = { groupId: null, items: [], busy: false, error: null, windowMs: 0 }
export interface RelaySettingsModel {
  status: RelayStatusView | null
  form: RelayFormState
  projectRows: GroupProjectRow[]
  loading: boolean
  busy: boolean
  error: string | null
  notice: string | null
  tab: SettingsTab
  dirty: boolean
  statusLine: StatusLine
  tokenHint: string
  gateLine: StatusLine
  comfyLine: StatusLine
  comfyProbe: RelayComfyProbeState
  messages: RelayMessagesState
  presets: RelayPresetView[]
  presetDraft: RelayPresetDraft
  presetEditingId: string | null
  presetBusy: boolean
  setTab: (tab: SettingsTab) => void
  updateField: (key: RelayFormTextField, value: string) => void
  setProxyEnabled: (enabled: boolean) => void
  setPersonaEnabled: (enabled: boolean) => void
  setComfyEnabled: (enabled: boolean) => void
  setComfySkillEnabled: (enabled: boolean) => void
  setEnvEnabled: (enabled: boolean) => void
  setRotateEnabled: (enabled: boolean) => void
  rotate: RelayRotateState
  rotateNow: (groupId: number) => void
  testComfy: () => void
  updateProjectRow: (groupId: number, projectDir: string) => void
  refresh: () => void
  save: () => void
  reconnect: () => void
  rebind: (groupId: number) => void
  deleteMapping: (groupId: number) => void
  clearMappings: () => void
  cleanup: () => void
  openMessages: (groupId: number) => void
  closeMessages: () => void
  reloadMessages: () => void
  newPreset: () => void
  editPreset: (id: string) => void
  updatePresetDraft: (key: keyof RelayPresetDraft, value: string) => void
  cancelPresetEdit: () => void
  savePreset: () => void
  deletePreset: (id: string) => void
}
export function useRelaySettings(): RelaySettingsModel {
  const [status, setStatus] = useState<RelayStatusView | null>(null)
  const [form, setForm] = useState<RelayFormState>(emptyForm)
  const [projectRows, setProjectRows] = useState<GroupProjectRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [tab, setTab] = useState<SettingsTab>('connection')
  const [messages, setMessages] = useState<RelayMessagesState>(EMPTY_MESSAGES)
  const [presets, setPresets] = useState<RelayPresetView[]>([])
  const [presetDraft, setPresetDraft] = useState<RelayPresetDraft>(emptyPresetDraft)
  const [presetEditingId, setPresetEditingId] = useState<string | null>(null)
  const [presetBusy, setPresetBusy] = useState(false)
  const [comfyProbe, setComfyProbe] = useState<RelayComfyProbeState>(EMPTY_COMFY_PROBE)
  const [rotate, setRotate] = useState<RelayRotateState>(EMPTY_ROTATE)
  const applyStatus = useCallback((next: RelayStatusView, syncForm: boolean) => {
    setStatus(next)
    setPresets(next.presets)
    if (syncForm) {
      setForm(formFromConfig(next.config))
      setProjectRows(projectRowsFromStatus(next))
    }
  }, [])
  const load = useCallback(async (syncForm: boolean, reportError = true) => {
    const result = await api.getStatus()
    setLoading(false)
    if (result.ok) {
      applyStatus(result.value, syncForm)
      if (syncForm && reportError) setError(null)
    } else if (reportError) { setError(errorText(result)) }
  }, [applyStatus])
  useEffect(() => { void load(true) }, [load])
  useEffect(() => {
    const timer = setInterval(() => { void load(false, false) }, 5000)
    return () => clearInterval(timer)
  }, [load])
  const loadRotate = useCallback(async () => {
    const result = await api.getRotate()
    if (result.ok) setRotate((previous) => ({ ...previous, view: result.value, error: null }))
  }, [])
  useEffect(() => { void loadRotate() }, [loadRotate])
  useEffect(() => {
    const timer = setInterval(() => { void loadRotate() }, 5000)
    return () => clearInterval(timer)
  }, [loadRotate])
  const rotateNow = useCallback(async (groupId: number) => {
    setRotate((previous) => ({ ...previous, rotatingGroupId: groupId, error: null, notice: null }))
    const result = await api.rotateNow(groupId)
    if (result.ok) {
      const chars = result.value.chars
      setRotate((previous) => ({
        ...previous,
        rotatingGroupId: null,
        error: null,
        notice: '群 ' + String(groupId) + ' 已换会话（交接条 ' + String(chars) + ' 字，新会话 ' + result.value.sessionId + '）',
      }))
      await Promise.all([load(false, false), loadRotate()])
      return
    }
    setRotate((previous) => ({
      ...previous,
      rotatingGroupId: null,
      notice: null,
      error: '换会话失败：' + errorText(result),
    }))
  }, [load, loadRotate])
  const updateField = useCallback((key: RelayFormTextField, value: string) => {
    setForm((previous) => ({ ...previous, [key]: value }))
  }, [])
  const setProxyEnabled = useCallback((enabled: boolean) => {
    setForm((previous) => ({ ...previous, proxyEnabled: enabled }))
  }, [])
  const setPersonaEnabled = useCallback((enabled: boolean) => {
    setForm((previous) => ({ ...previous, personaEnabled: enabled }))
  }, [])
  const setComfyEnabled = useCallback((enabled: boolean) => {
    setForm((previous) => ({ ...previous, comfyEnabled: enabled }))
  }, [])
  const setComfySkillEnabled = useCallback((enabled: boolean) => {
    setForm((previous) => ({ ...previous, comfySkillEnabled: enabled }))
  }, [])
  const setEnvEnabled = useCallback((enabled: boolean) => {
    setForm((previous) => ({ ...previous, envEnabled: enabled }))
  }, [])
  const setRotateEnabled = useCallback((enabled: boolean) => {
    setForm((previous) => ({ ...previous, rotateEnabled: enabled }))
  }, [])
  const updateProjectRow = useCallback((groupId: number, projectDir: string) => {
    setProjectRows((previous) => previous.map((row) => (row.groupId === groupId ? { ...row, projectDir } : row)))
  }, [])
  const refresh = useCallback(() => { void load(true) }, [load])
  const save = useCallback(async () => {
    const patch = buildConfigPatch(form)
    if (!patch.ok) {
      setNotice(null)
      setError(patch.problems.join('；'))
      return
    }
    const rowsPatch = buildGroupWorkspacesPatch(projectRows)
    setBusy(true)
    setError(null)
    setNotice(null)
    const result = await api.saveConfig({ ...patch.value, groupWorkspaces: rowsPatch })
    setBusy(false)
    if (result.ok) {
      applyStatus(result.value, true)
      setNotice(result.value.problems.length > 0 ? '已保存（OneBot 连接信息还没配全，relay 暂不启动）。' : '已保存并重建连接。')
    } else { setError(errorText(result)) }
  }, [form, projectRows, applyStatus])
  const reconnect = useCallback(async () => {
    setBusy(true)
    setError(null)
    setNotice(null)
    const result = await api.reconnect()
    setBusy(false)
    if (result.ok) {
      applyStatus(result.value, false)
      setNotice('已请求重新连接。')
    } else { setError(errorText(result)) }
  }, [applyStatus])
  const rebind = useCallback(async (groupId: number) => {
    const confirmFn = (globalThis as { confirm?: (message: string) => boolean }).confirm
    if (typeof confirmFn === 'function') {
      const approved = confirmFn(
        '重新绑定群 ' + String(groupId) + '？\n'
        + '会删除该群现有会话映射，下次消息按当前项目目录新建会话；旧项目里的聊天记录不会移动。',
      )
      if (!approved) return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    const result = await api.rebind(groupId)
    setBusy(false)
    if (result.ok) {
      applyStatus(result.value, true)
      setNotice('已重新绑定：下一条消息会按新项目建会话。')
    } else { setError(errorText(result)) }
  }, [applyStatus])
  const loadMessages = useCallback(async (groupId: number) => {
    setMessages((previous) => ({ ...previous, groupId, busy: true, error: null }))
    const result = await api.messages(groupId, 20)
    if (result.ok) {
      setMessages({ groupId, items: result.value.messages, busy: false, error: null, windowMs: result.value.windowMs, })
    } else {
      setMessages({ groupId, items: [], busy: false, error: errorText(result), windowMs: 0 })
    }
  }, [])
  const openMessages = useCallback((groupId: number) => { void loadMessages(groupId) }, [loadMessages])
  const closeMessages = useCallback(() => { setMessages(EMPTY_MESSAGES) }, [])
  const reloadMessages = useCallback(() => {
    if (messages.groupId !== null) void loadMessages(messages.groupId)
  }, [loadMessages, messages.groupId])
  const deleteMapping = useCallback(async (groupId: number) => {
    const confirmFn = (globalThis as { confirm?: (message: string) => boolean }).confirm
    if (typeof confirmFn === 'function') {
      const approved = confirmFn(
        '解除群 ' + String(groupId) + ' 的会话绑定？\n'
        + '旧会话保留在 GUI；下一条群消息会按当前项目目录新建会话。',
      )
      if (!approved) return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    const result = await api.deleteMapping(groupId)
    setBusy(false)
    if (result.ok) {
      applyStatus(result.value.status, true)
      setNotice(result.value.mapping.removed
        ? '已解除群 ' + String(groupId) + ' 的会话绑定。'
        : '群 ' + String(groupId) + ' 本来没有绑定。')
      setMessages((previous) => (previous.groupId === groupId ? EMPTY_MESSAGES : previous))
    } else { setError(errorText(result)) }
  }, [applyStatus])
  const clearMappings = useCallback(async () => {
    const count = status === null ? 0 : status.mappings.length
    if (count === 0) return
    const confirmFn = (globalThis as { confirm?: (message: string) => boolean }).confirm
    if (typeof confirmFn === 'function') {
      const approved = confirmFn(
        '清空全部 ' + String(count) + ' 条群映射？\n'
        + '旧会话保留在 GUI；之后每个群的下一条消息都会重新建会话。',
      )
      if (!approved) return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    const result = await api.clearMappings()
    setBusy(false)
    if (result.ok) {
      applyStatus(result.value.status, true)
      setNotice('已清空 ' + String(result.value.mappings.cleared) + ' 条群映射。')
      setMessages(EMPTY_MESSAGES)
    } else { setError(errorText(result)) }
  }, [applyStatus, status])
  const cleanup = useCallback(async () => {
    const days = Number(form.chatRetentionDays.trim() === '' ? '0' : form.chatRetentionDays.trim())
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      setNotice(null)
      setError('立即清理需要先在「保留天数」里填 1..3650 的整数（0 = 永不删除，不能清理）。')
      return
    }
    const confirmFn = (globalThis as { confirm?: (message: string) => boolean }).confirm
    if (typeof confirmFn === 'function') {
      const approved = confirmFn(
        '立即清理超过 ' + String(days) + ' 天的聊天记录与媒体文件？\n'
        + '删除后不可恢复；群映射与会话不受影响。',
      )
      if (!approved) return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    const result = await api.cleanup(days)
    setBusy(false)
    if (result.ok) {
      const { cleanup: report, status: next } = result.value
      applyStatus(next, false)
      setNotice('已清理：聊天记录 ' + String(report.chat) + ' 个文件、媒体 '
        + String(report.media) + ' 个日期目录（保留 ' + String(report.days) + ' 天）。')
    } else { setError(errorText(result)) }
  }, [form.chatRetentionDays, applyStatus])
  const testComfy = useCallback(async () => {
    const baseUrl = form.comfyBaseUrl.trim()
    const timeoutMs = parseDurationMs(form.comfyTimeout.trim())
    if (timeoutMs === null || timeoutMs < 3000 || timeoutMs > 120000) {
      setComfyProbe({ busy: false, error: 'ComfyUI 超时必须是 3s..120s 的时长（如 30s）', result: null })
      return
    }
    setComfyProbe((previous) => ({ ...previous, busy: true, error: null }))
    const input: { baseUrl?: string; timeoutMs?: number } = { timeoutMs }
    if (baseUrl !== '') input.baseUrl = baseUrl
    const result = await api.testComfy(input)
    if (result.ok) {
      applyStatus(result.value.status, false)
      setComfyProbe({ busy: false, error: null, result: result.value.probe })
    } else {
      setComfyProbe({ busy: false, error: errorText(result), result: null })
    }
  }, [form.comfyBaseUrl, form.comfyTimeout, applyStatus])
  const newPreset = useCallback(() => {
    setPresetEditingId('')
    setPresetDraft(emptyPresetDraft())
    setError(null)
    setNotice(null)
  }, [])
  const editPreset = useCallback((id: string) => {
    const found = presets.find((preset) => preset.id === id)
    if (found === undefined) return
    setPresetEditingId(id)
    setPresetDraft(presetDraftFromView(found))
    setError(null)
    setNotice(null)
  }, [presets])
  const updatePresetDraft = useCallback((key: keyof RelayPresetDraft, value: string) => {
    setPresetDraft((previous) => ({ ...previous, [key]: value }))
  }, [])
  const cancelPresetEdit = useCallback(() => {
    setPresetEditingId(null)
    setPresetDraft(emptyPresetDraft())
    setError(null)
  }, [])
  const savePreset = useCallback(async () => {
    const built = buildPresetFromDraft(presetDraft)
    if (!built.ok) {
      setNotice(null)
      setError(built.problems.join('；'))
      return
    }
    setPresetBusy(true)
    setError(null)
    setNotice(null)
    const result = await api.savePreset(built.value)
    setPresetBusy(false)
    if (result.ok) {
      applyStatus(result.value.status, false)
      setPresets(result.value.presets)
      setPresetEditingId(null)
      setPresetDraft(emptyPresetDraft())
      setNotice('预设已保存；新注册的 preset 对新会话生效。')
    } else { setError(errorText(result)) }
  }, [presetDraft, applyStatus])
  const deletePreset = useCallback(async (id: string) => {
    const confirmFn = (globalThis as { confirm?: (message: string) => boolean }).confirm
    if (typeof confirmFn === 'function') {
      const approved = confirmFn(
        '删除预设「' + id + '」？\n'
        + '已使用该预设的旧会话保留原组合；之后新建的会话不能再选它。',
      )
      if (!approved) return
    }
    setPresetBusy(true)
    setError(null)
    setNotice(null)
    const result = await api.deletePreset(id)
    setPresetBusy(false)
    if (result.ok) {
      applyStatus(result.value.status, false)
      setPresets(result.value.presets)
      if (presetEditingId === id) cancelPresetEdit()
      setNotice('已删除预设「' + id + '」。')
    } else { setError(errorText(result)) }
  }, [applyStatus, presetEditingId, cancelPresetEdit])
  const dirty = useMemo(
    () => status !== null && (isFormDirty(form, status.config) || isProjectRowsDirty(projectRows, status)),
    [form, projectRows, status],
  )
  const statusLine = useMemo(() => describeStatus(status), [status])
  const gateLine = useMemo(() => describeGate(status), [status])
  const comfyLine = useMemo(() => describeComfy(status), [status])
  const hint = useMemo(() => tokenHint(status), [status])
  return {
    status,
    form,
    projectRows,
    loading,
    busy,
    error,
    notice,
    tab,
    dirty,
    statusLine,
    tokenHint: hint,
    gateLine,
    comfyLine,
    comfyProbe,
    messages,
    setTab,
    updateField,
    setProxyEnabled,
    setPersonaEnabled,
    setComfyEnabled,
    setComfySkillEnabled,
    setEnvEnabled,
    setRotateEnabled,
    rotate,
    rotateNow: (groupId) => { void rotateNow(groupId) },
    testComfy: () => { void testComfy() },
    updateProjectRow,
    refresh,
    save: () => { void save() },
    reconnect: () => { void reconnect() },
    rebind: (groupId) => { void rebind(groupId) },
    deleteMapping: (groupId) => { void deleteMapping(groupId) },
    clearMappings: () => { void clearMappings() },
    cleanup: () => { void cleanup() },
    openMessages,
    closeMessages,
    reloadMessages,
    presets,
    presetDraft,
    presetEditingId,
    presetBusy,
    newPreset,
    editPreset,
    updatePresetDraft,
    cancelPresetEdit,
    savePreset: () => { void savePreset() },
    deletePreset: (id) => { void deletePreset(id) },
  }
}
