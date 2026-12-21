import { mkdirSync, existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { PRESET_BASE_PLUGINS } from './preset-template.js'
export const PRESETS_VERSION = 1
export const PRESET_LIMIT = 20
const PRESET_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,40}$/
export const PRESET_PERSONA_MAX_CHARS = 4000
export const DEFAULT_QQ_PERSONA = [
  '你是 QQ 群里的群友，不是编程工具。用自然、简短的中文口语参与聊天，不使用 Markdown、标题或列表；',
  '被 @ 或被引用时直接回应，不确定就说不确定，不要编造。',
].join('')
export function defaultPresets() {
  return [{
    id: 'qq-relay',
    name: 'QQ 群聊',
    description: '插件自带的 QQ 群聊预设：群友语气 + 标准工具集。',
    persona: DEFAULT_QQ_PERSONA,
    model: { provider: '', model: '', reasoningEffort: '' },
    permissionPreset: '',
    order: 100,
  }]
}
function isPlainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function asString(value) { return typeof value === 'string' ? value.trim() : '' }
export function normalizePreset(raw) {
  const problems = []
  if (!isPlainObject(raw)) return { ok: false, preset: null, problems: ['预设必须是对象'] }
  const id = asString(raw.id)
  if (id === '') problems.push('预设 id 必填')
  else if (!PRESET_ID_PATTERN.test(id)) problems.push('预设 id 只能用小写字母 / 数字 / 连字符：' + id)
  const name = asString(raw.name)
  if (name === '') problems.push('预设名称必填')
  else if (name.length > 60) problems.push('预设名称最多 60 字符')
  const description = asString(raw.description)
  if (description.length > 200) problems.push('预设描述最多 200 字符')
  const persona = asString(raw.persona)
  if (persona === '') problems.push('人设文本必填（会作为系统提示词的人设段）')
  else if (persona.length > PRESET_PERSONA_MAX_CHARS) { problems.push('人设文本最多 ' + String(PRESET_PERSONA_MAX_CHARS) + ' 字符') }
  const modelRaw = isPlainObject(raw.model) ? raw.model : {}
  const provider = asString(modelRaw.provider)
  const model = asString(modelRaw.model)
  const reasoningEffort = asString(modelRaw.reasoningEffort)
  if ((provider === '') !== (model === '')) problems.push('模型必须同时填 provider 与 model（或都留空）')
  if (provider.length > 120) problems.push('模型 provider 过长')
  if (model.length > 200) problems.push('模型 id 过长')
  const permissionPreset = asString(raw.permissionPreset)
  if (permissionPreset.length > 80) problems.push('权限预设名称过长')
  const orderRaw = raw.order
  const order = orderRaw === undefined || orderRaw === null ? 100 : Number(orderRaw)
  if (!Number.isInteger(order) || order < 1 || order > 10000) problems.push('预设排序必须是 1..10000 的整数')
  if (problems.length > 0) return { ok: false, preset: null, problems }
  return {
    ok: true,
    problems: [],
    preset: {
      id,
      name,
      description,
      persona,
      model: { provider, model, reasoningEffort },
      permissionPreset,
      order,
    },
  }
}
export function normalizePresetList(raw) {
  if (!Array.isArray(raw)) return { ok: false, presets: [], problems: ['presets 必须是数组'] }
  const problems = []
  const presets = []
  const seen = new Set()
  for (const item of raw) {
    if (presets.length >= PRESET_LIMIT) {
      problems.push('最多 ' + String(PRESET_LIMIT) + ' 个预设')
      break
    }
    const normalized = normalizePreset(item)
    if (!normalized.ok) {
      problems.push(...normalized.problems)
      continue
    }
    if (seen.has(normalized.preset.id)) {
      problems.push('预设 id 重复：' + normalized.preset.id)
      continue
    }
    seen.add(normalized.preset.id)
    presets.push(normalized.preset)
  }
  return { ok: problems.length === 0, presets, problems }
}
export function presetView(preset) {
  const source = isPlainObject(preset) ? preset : {}
  const model = isPlainObject(source.model) ? source.model : {}
  return {
    id: typeof source.id === 'string' ? source.id : '',
    name: typeof source.name === 'string' ? source.name : '',
    description: typeof source.description === 'string' ? source.description : '',
    persona: typeof source.persona === 'string' ? source.persona : '',
    model: {
      provider: typeof model.provider === 'string' ? model.provider : '',
      model: typeof model.model === 'string' ? model.model : '',
      reasoningEffort: typeof model.reasoningEffort === 'string' ? model.reasoningEffort : '',
    },
    permissionPreset: typeof source.permissionPreset === 'string' ? source.permissionPreset : '',
    order: Number.isInteger(source.order) ? source.order : 100,
  }
}
export function buildPresetDefinition(preset) {
  return {
    id: preset.id,
    name: preset.name,
    ...(preset.description === '' ? {} : { description: preset.description }),
    order: preset.order,
    plugins: [
      {
        id: 'persona',
        name: '@deepseek-ai/dsh-persona',
        config: { prefix: preset.persona },
      },
        ...structuredClone(PRESET_BASE_PLUGINS.filter(row => row.id !== 'delegation')),
    ],
  }
}
export function presetFingerprint(preset) {
  return JSON.stringify([preset.id, preset.name, preset.description, preset.persona, preset.order,
    preset.model.provider, preset.model.model, preset.model.reasoningEffort, preset.permissionPreset])
}
export function createPresetStore(filePath) {
  function load() {
    try {
      if (!existsSync(filePath)) return { presets: defaultPresets(), seeded: true, filePath }
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
      const list = isPlainObject(parsed) && Array.isArray(parsed.presets) ? parsed.presets : null
      if (list === null) return { presets: defaultPresets(), seeded: true, filePath }
      const normalized = normalizePresetList(list)
      if (!normalized.ok) return { presets: defaultPresets(), seeded: true, filePath, problems: normalized.problems }
      return { presets: normalized.presets, seeded: false, filePath }
    } catch {
      return { presets: defaultPresets(), seeded: true, filePath }
    }
  }
  function save(presets) {
    const dir = dirname(filePath)
    mkdirSync(dir, { recursive: true })
    const payload = { version: PRESETS_VERSION, updatedAt: Date.now(), presets: presets.map(presetView) }
    const tmp = join(dir, '.' + String(process.pid) + '.presets.json.tmp')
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
