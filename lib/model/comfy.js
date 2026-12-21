export const DEFAULT_COMFY = Object.freeze({ enabled: false, baseUrl: 'http://192.168.1.10:8188', timeoutMs: 30000, skillEnabled: true, })
export const COMFY_IMAGE_SKILL_NAME = 'comfy-image'
export const COMFY_VIDEO_SKILL_NAME = 'comfy-video'
export const COMFY_IMAGE_SKILL_DESCRIPTION = '在配置的 ComfyUI 服务上出图 / 改图（Qwen-Image：qwen-t2i 文生图、qwen-i2i / qwen-edit 参考图编辑，MOSS-Image）。'
  + '当用户要求画图、生成图片、改图、换背景或换风格时使用；产物可直接用 qq_send 发到 QQ 群。'
export const COMFY_IMAGE_SKILL_WHEN = '需要画图、改图，或把一张图改成另一种样子时。'
export const COMFY_VIDEO_SKILL_DESCRIPTION = '用配置的 ComfyUI 服务生成短视频（MiniMax H3：h3-t2v 文生视频、h3-i2v 首帧转视频、h3-r2v 参考图转视频，带原生音频）。'
  + '当用户要求生成视频、让图片动起来、做一段动画/短片段时使用；产物 mp4 可用 qq_send 的 videos 参数发到 QQ 群。'
export const COMFY_VIDEO_SKILL_WHEN = '需要生成视频、把一张图/角色变成视频，或做一段几秒的动画时。'
export const COMFY_SKILLS = Object.freeze([
  Object.freeze({ name: COMFY_IMAGE_SKILL_NAME, template: 'SKILL.md', description: COMFY_IMAGE_SKILL_DESCRIPTION, whenToUse: COMFY_IMAGE_SKILL_WHEN, }),
  Object.freeze({ name: COMFY_VIDEO_SKILL_NAME, template: 'SKILL-video.md', description: COMFY_VIDEO_SKILL_DESCRIPTION, whenToUse: COMFY_VIDEO_SKILL_WHEN, }),
])
export const COMFY_TIMEOUT_MIN_MS = 3000
export const COMFY_TIMEOUT_MAX_MS = 120 * 1000
function isPlainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function normalizeBaseUrl(raw, problems) {
  if (raw === undefined || raw === null) return DEFAULT_COMFY.baseUrl
  if (typeof raw !== 'string' || raw.trim() === '') {
    problems.push('comfy.baseUrl 必须是非空 URL')
    return DEFAULT_COMFY.baseUrl
  }
  const value = raw.trim().replace(/\/+$/u, '')
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      problems.push('comfy.baseUrl 必须是 http:// 或 https:// 地址')
      return DEFAULT_COMFY.baseUrl
    }
    return value
  } catch {
    problems.push('comfy.baseUrl 不是合法 URL：' + value)
    return DEFAULT_COMFY.baseUrl
  }
}
export function normalizeComfyConfig(raw, problems = []) {
  const base = { ...DEFAULT_COMFY }
  if (raw === undefined || raw === null) return base
  if (!isPlainObject(raw)) {
    problems.push('comfy 必须是对象（enabled / baseUrl / timeoutMs / skillEnabled）')
    return base
  }
  const out = { ...base }
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') problems.push('comfy.enabled 必须是布尔值')
    else out.enabled = raw.enabled
  }
  out.baseUrl = normalizeBaseUrl(raw.baseUrl, problems)
  if (raw.timeoutMs !== undefined) {
    const value = typeof raw.timeoutMs === 'string' && raw.timeoutMs.trim() !== ''
      ? Number(raw.timeoutMs)
      : raw.timeoutMs
    if (!Number.isInteger(value) || value < COMFY_TIMEOUT_MIN_MS || value > COMFY_TIMEOUT_MAX_MS) {
      problems.push('comfy.timeoutMs 必须是 ' + String(COMFY_TIMEOUT_MIN_MS)
        + '..' + String(COMFY_TIMEOUT_MAX_MS) + ' 的整数（毫秒）')
    } else { out.timeoutMs = value }
  }
  if (raw.skillEnabled !== undefined) {
    if (typeof raw.skillEnabled !== 'boolean') problems.push('comfy.skillEnabled 必须是布尔值')
    else out.skillEnabled = raw.skillEnabled
  }
  return out
}
export function maskComfyConfig(raw) {
  const source = isPlainObject(raw) ? raw : {}
  return {
    enabled: source.enabled === true,
    baseUrl: typeof source.baseUrl === 'string' && source.baseUrl !== ''
      ? source.baseUrl
      : DEFAULT_COMFY.baseUrl,
    timeoutMs: Number.isInteger(source.timeoutMs)
      && source.timeoutMs >= COMFY_TIMEOUT_MIN_MS
      && source.timeoutMs <= COMFY_TIMEOUT_MAX_MS
      ? source.timeoutMs
      : DEFAULT_COMFY.timeoutMs,
    skillEnabled: source.skillEnabled !== false,
  }
}
export function stripFrontmatter(text) {
  if (typeof text !== 'string') return ''
  const normalized = text.replace(/^\uFEFF/u, '')
  if (!/^---\r?\n/u.test(normalized)) return normalized.trim()
  const lines = normalized.split(/\r?\n/u)
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '---') { return lines.slice(index + 1).join('\n').trim() }
  }
  return normalized.trim()
}
export function renderComfySkillContent(template, { baseUrl, skillDir }) {
  const host = typeof baseUrl === 'string' && baseUrl !== '' ? baseUrl : DEFAULT_COMFY.baseUrl
  const dir = typeof skillDir === 'string' ? skillDir : ''
  const body = stripFrontmatter(template)
  const content = body.replaceAll('{{COMFY_HOST}}', host).replaceAll('{{SKILL_DIR}}', dir)
  if (content.includes('{{')) { throw new Error('画图 skill 模板里还有未替换的占位符') }
  return content
}
