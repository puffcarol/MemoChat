import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { COMFY_SKILLS, DEFAULT_COMFY, renderComfySkillContent } from '../model/comfy.js'
export const COMFY_SKILL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'comfy-image')
export const COMFY_CHECK_INTERVAL_MS = 60 * 1000
function idleProbe() {
  return {
    reachable: false,
    checking: false,
    checkedAt: 0,
    error: '',
    version: '',
    device: '',
    queue: { running: 0, pending: 0 },
  }
}
function messageOf(error) {
  if (error === null || error === undefined) return '未知错误'
  if (typeof error === 'string') return error
  const message = typeof error.message === 'string' && error.message !== '' ? error.message : String(error)
  return message
}
function isPlainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function timeoutSignal(timeoutMs) {
  try {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') { return AbortSignal.timeout(timeoutMs) }
  } catch {}
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()
    return controller.signal
  } catch { return undefined }
}
async function getJson(url, { fetchImpl, timeoutMs }) {
  if (typeof fetchImpl !== 'function') throw new Error('当前宿主没有 fetch 实现')
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: { accept: 'application/json' },
    signal: timeoutSignal(timeoutMs),
  })
  if (response === null || typeof response !== 'object' || response.ok !== true) {
    const status = response !== null && typeof response === 'object' ? response.status : undefined
    throw new Error(typeof status === 'number' ? 'HTTP ' + String(status) : '请求失败')
  }
  let text = ''
  if (typeof response.text === 'function') {
    text = await response.text()
  } else if (typeof response.json === 'function') { return await response.json() }
  if (text === '') return null
  return JSON.parse(text)
}
function queueLength(value) { return Array.isArray(value) ? value.length : 0 }
export async function probeComfy({ baseUrl, timeoutMs = 30000, fetchImpl = globalThis.fetch } = {}) {
  const target = typeof baseUrl === 'string' ? baseUrl.trim().replace(/\/+$/u, '') : ''
  const checkedAt = Date.now()
  const started = Date.now()
  const timeout = Number.isInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_COMFY.timeoutMs
  if (target === '') {
    return {
      target,
      reachable: false,
      version: '',
      device: '',
      queue: { running: 0, pending: 0 },
      error: 'ComfyUI 地址为空',
      checkedAt,
      latencyMs: 0,
    }
  }
  try {
    const stats = await getJson(target + '/system_stats', { fetchImpl, timeoutMs: timeout })
    const system = isPlainObject(stats) && isPlainObject(stats.system) ? stats.system : {}
    const devices = isPlainObject(stats) && Array.isArray(stats.devices) ? stats.devices : []
    const firstDevice = devices.find((device) => isPlainObject(device)) ?? null
    let queue = { running: 0, pending: 0 }
    try {
      const queueData = await getJson(target + '/queue', { fetchImpl, timeoutMs: timeout })
      queue = { running: queueLength(queueData?.queue_running), pending: queueLength(queueData?.queue_pending), }
    } catch {
    }
    return {
      target,
      reachable: true,
      version: typeof system.comfyui_version === 'string' ? system.comfyui_version : '',
      device: firstDevice !== null && typeof firstDevice.name === 'string' ? firstDevice.name : '',
      queue,
      error: '',
      checkedAt,
      latencyMs: Date.now() - started,
    }
  } catch (error) {
    const name = isPlainObject(error) || error instanceof Error ? error.name : ''
    const detail = name === 'TimeoutError' || name === 'AbortError'
      ? '连接超时（' + String(timeout) + 'ms）'
      : messageOf(error)
    return {
      target,
      reachable: false,
      version: '',
      device: '',
      queue: { running: 0, pending: 0 },
      error: '连不上 ComfyUI：' + detail,
      checkedAt,
      latencyMs: Date.now() - started,
    }
  }
}
export function createComfyController({
  getConfig,
  log = {},
  fetchImpl = globalThis.fetch,
  skillDir = COMFY_SKILL_DIR,
  checkIntervalMs = COMFY_CHECK_INTERVAL_MS,
} = {}) {
  const info = typeof log.info === 'function' ? log.info : () => {}
  const warn = typeof log.warn === 'function' ? log.warn : () => {}
  const state = idleProbe()
  let skillsService = null
  const skillStates = new Map()
  const templateCache = new Map()
  let timer = null
  let disposed = false
  let queue = Promise.resolve()
  function configOf() {
    const raw = typeof getConfig === 'function' ? getConfig() : null
    return isPlainObject(raw) ? { ...DEFAULT_COMFY, ...raw } : DEFAULT_COMFY
  }
  function readTemplate(definition) {
    const cached = templateCache.get(definition.template)
    if (cached !== undefined) return cached
    const text = readFileSync(join(skillDir, definition.template), 'utf8')
    templateCache.set(definition.template, text)
    return text
  }
  function registerSkills(config) {
    if (skillsService === null) {
      for (const definition of COMFY_SKILLS) {
        const current = skillStates.get(definition.name)
        if (current !== undefined && current.loaded) continue
        skillStates.set(definition.name, { loaded: false, error: '宿主没有 skills 服务，无法加载 ' + definition.name + ' skill', dispose: null, })
      }
      return
    }
    for (const definition of COMFY_SKILLS) {
      const current = skillStates.get(definition.name)
      if (current !== undefined && current.loaded) continue
      try {
        const template = readTemplate(definition)
        const content = renderComfySkillContent(template, { baseUrl: config.baseUrl, skillDir })
        const dispose = skillsService.register({
          name: definition.name,
          description: definition.description,
          whenToUse: definition.whenToUse,
          content,
          source: 'custom',
          provider: 'dsh-qq-relay',
          path: join(skillDir, definition.template),
          resourceBase: { kind: 'directory', path: skillDir },
        })
        skillStates.set(definition.name, { loaded: true, error: '', dispose: typeof dispose === 'function' ? dispose : null, })
        info('[comfy] 已加载 skill ' + definition.name + '（' + config.baseUrl + '）')
      } catch (error) {
        const message = 'skill ' + definition.name + ' 加载失败：' + messageOf(error)
        skillStates.set(definition.name, { loaded: false, error: message, dispose: null })
        warn('[comfy] ' + message)
      }
    }
  }
  function unregisterSkills() {
    for (const [name, entry] of skillStates) {
      if (entry.dispose !== null) {
        try { entry.dispose() } catch {}
      }
      if (entry.loaded) info('[comfy] 已卸载 skill ' + name)
    }
    skillStates.clear()
  }
  async function doRefresh() {
    if (disposed) return status()
    const config = configOf()
    if (!config.enabled) {
      unregisterSkills()
      return status()
    }
    state.checking = true
    try {
      const probe = await probeComfy({ baseUrl: config.baseUrl, timeoutMs: config.timeoutMs, fetchImpl })
      state.reachable = probe.reachable
      state.checkedAt = probe.checkedAt
      state.error = probe.error
      state.version = probe.version
      state.device = probe.device
      state.queue = { ...probe.queue }
      if (probe.reachable) {
        if (config.skillEnabled) registerSkills(config)
        else unregisterSkills()
      } else if (!config.skillEnabled) { unregisterSkills() }
    } catch (error) {
      state.error = '探测 ComfyUI 失败：' + messageOf(error)
      warn('[comfy] ' + state.error)
    } finally { state.checking = false }
    return status()
  }
  function status() {
    const config = configOf()
    return {
      enabled: config.enabled,
      baseUrl: config.baseUrl,
      timeoutMs: config.timeoutMs,
      skillEnabled: config.skillEnabled,
      supported: skillsService !== null,
      reachable: state.reachable,
      checking: state.checking,
      checkedAt: state.checkedAt,
      error: state.error,
      version: state.version,
      device: state.device,
      queue: { running: state.queue.running, pending: state.queue.pending },
      skills: COMFY_SKILLS.map((definition) => {
        const entry = skillStates.get(definition.name)
        return { name: definition.name, loaded: entry !== undefined && entry.loaded === true, error: entry === undefined ? '' : entry.error, }
      }),
    }
  }
  function refresh() {
    const run = queue.then(() => doRefresh(), () => doRefresh())
    queue = run.then(() => undefined, () => undefined)
    return run
  }
  function ensureFresh(maxAgeMs = 30 * 1000) {
    if (disposed || state.checking) return
    const config = configOf()
    if (!config.enabled) return
    if (Date.now() - state.checkedAt >= maxAgeMs) void refresh()
  }
  function test({ baseUrl, timeoutMs } = {}) {
    const config = configOf()
    const target = typeof baseUrl === 'string' && baseUrl.trim() !== ''
      ? baseUrl.trim().replace(/\/+$/u, '')
      : config.baseUrl
    const timeout = Number.isInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : config.timeoutMs
    return probeComfy({ baseUrl: target, timeoutMs: timeout, fetchImpl })
  }
  function attachSkills(service) {
    if (disposed) return
    skillsService = service ?? null
    void refresh()
  }
  function detachSkills() {
    unregisterSkills()
    skillsService = null
  }
  function start() {
    if (timer !== null || disposed) return
    timer = setInterval(() => {
      const config = configOf()
      if (!config.enabled || state.checking) return
      if (Date.now() - state.checkedAt >= checkIntervalMs) void refresh()
    }, checkIntervalMs)
    if (typeof timer.unref === 'function') timer.unref()
  }
  function dispose() {
    if (disposed) return
    disposed = true
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
    unregisterSkills()
    skillsService = null
  }
  return { status, refresh, ensureFresh, test, attachSkills, detachSkills, start, dispose, supported: () => skillsService !== null }
}
