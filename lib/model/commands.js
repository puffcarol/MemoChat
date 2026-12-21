export const COMMAND_ALIASES = Object.freeze({
  new: 'new',
  newchat: 'new',
  reset: 'new',
  stop: 'stop',
  cancel: 'stop',
  status: 'status',
  info: 'status',
  help: 'help',
  '?': 'help',
  菜单: 'help',
})
export const DEFAULT_COMMAND_ROLES = Object.freeze(['owner', 'admin'])
function firstToken(value) {
  const match = /^\S+/.exec(value)
  return match === null ? '' : match[0]
}
function splitCommand(value) {
  const token = firstToken(value)
  if (token === '') return null
  const name = COMMAND_ALIASES[token.toLowerCase()]
  if (name === undefined) return null
  const args = value.slice(token.length).trim()
  return { name, args }
}
function sortedPrefixes(prefixes) {
  if (!Array.isArray(prefixes)) return []
  return prefixes
    .filter((prefix) => typeof prefix === 'string' && prefix !== '')
    .slice()
    .sort((left, right) => right.length - left.length)
}
export function parseCommand(text, { prefixes = [], bare = true } = {}) {
  if (typeof text !== 'string') return null
  const value = text.trim()
  if (value === '') return null
  for (const prefix of sortedPrefixes(prefixes)) {
    if (!value.startsWith(prefix)) continue
    if (value.length > prefix.length && !/\s/.test(value[prefix.length])) continue
    const rest = value.slice(prefix.length).trim()
    if (rest === '') continue
    const parsed = splitCommand(rest)
    if (parsed !== null) return { ...parsed, form: 'prefix', prefix }
  }
  if (bare === true && value.startsWith('/')) {
    const parsed = splitCommand(value.slice(1).trimStart())
    if (parsed !== null) return { ...parsed, form: 'bare', prefix: '/' }
  }
  return null
}
export function canRunCommand(event, roles = DEFAULT_COMMAND_ROLES) {
  const role = typeof event?.sender?.role === 'string' ? event.sender.role : ''
  return Array.isArray(roles) && roles.includes(role)
}
const MUTE_PHRASES = new Set([
  '闭嘴',
  '闭上嘴',
  '闭麦',
  '别说话',
  '不要说话',
  '不准说话',
  '不许说话',
  '安静',
  '安静点',
  '安静一点',
  '安静会儿',
  '安静一会儿',
])
const UNMUTE_PHRASES = new Set([ '张嘴', '开口', '说话', '讲话', '出声', '吭声', '出来说话', '可以说话', '能说话', '允许说话', ])
function normalizeControlText(text) {
  if (typeof text !== 'string') return ''
  let value = text.replace(/[\s\u3000]+/gu, '')
  value = value.replace(/^[/／]+/u, '')
  value = value.replace(/[!！?？。.，,、~～…·:：;；"“”'‘’]+$/gu, '')
  value = value.replace(/^(?:你|给我)+/u, '')
  value = value.replace(/(?:吧|啦|啊|呀|哦|哈|呗|了|吗|嘛)+$/u, '')
  return value
}
export function parseSpeechControl(text) {
  const value = normalizeControlText(text)
  if (value === '') return null
  if (MUTE_PHRASES.has(value)) return 'mute'
  if (UNMUTE_PHRASES.has(value)) return 'unmute'
  return null
}
export function isSpeechOwner(event, ownerQq) {
  const owner = Number(ownerQq)
  if (!Number.isInteger(owner) || owner <= 0) return false
  return Number(event?.userId) === owner
}
export function formatSpeechControlReply(action, { wasMuted = false } = {}) {
  if (action !== 'unmute') return ''
  return wasMuted ? '好，我回来啦' : '我一直能说话呀'
}
const ACTIVE_JOIN_ENABLE_RE = /^(?:(?:现在|以后|今天)?(?:在(?:这个|这|本)群|在这里)?(?:(?:可以|允许|能)?(?:在(?:这个|这|本)群|在这里)?(?:随意|自由|主动|积极)接话|(?:开启|打开|启用|开)(?:活跃模式|随意接话|主动接话)|(?:活跃模式|随意接话|主动接话)(?:开启|打开|启用|开)))$/u
const ACTIVE_JOIN_DISABLE_RE = /^(?:(?:现在|以后|今天)?(?:在(?:这个|这|本)群|在这里)?(?:(?:不要再|别再|不要|别|不准|不许|不能)(?:在(?:这个|这|本)群|在这里)?(?:随意|自由|主动)?接话|(?:关闭|关掉|停用|停止|关)(?:活跃模式|随意接话|主动接话)|(?:活跃模式|随意接话|主动接话)(?:关闭|关掉|停用|停止|关)))$/u
export function parseActiveJoinControl(text) {
  const value = normalizeControlText(text)
  if (value === '') return null
  if (ACTIVE_JOIN_ENABLE_RE.test(value)) return 'enable'
  if (ACTIVE_JOIN_DISABLE_RE.test(value)) return 'disable'
  return null
}
export function formatActiveJoinControlReply(action, { wasEnabled = true } = {}) {
  if (action === 'enable') return wasEnabled ? '本群活跃接话本来就开着呀' : '好呀，空闲时段我在这个群会活跃接话的'
  if (action === 'disable') return wasEnabled ? '好哦，那我在这个群就不主动接话了，喊我我再回' : '本群本来就没开主动接话呀'
  return ''
}
export function formatCommandHelp({ prefixes = ['/dsh'] } = {}) {
  const prefix = Array.isArray(prefixes) && typeof prefixes[0] === 'string' && prefixes[0] !== ''
    ? prefixes[0]
    : '/dsh'
  return [
    '【QQ relay 命令】',
    '/new [标题]  新建会话并绑定本群（旧会话留在 GUI）',
    '/stop        中断当前正在跑的轮次',
    '/status      查看会话 / 闸门 / 队列状态',
    '/help        显示这份帮助',
    '',
    '前缀写法同样可用：' + prefix + ' new；仅群主 / 管理员可执行。',
    '@芋圆 闭嘴 / 张嘴  本群停止 / 恢复说话（仅主人可用）',
    '@芋圆 开启活跃模式 / 关闭活跃模式  本群开启 / 关闭空闲时段主动接话（仅主人可用）',
    '@芋圆 记住 <谁> 的外号是 <外号>  记进群成员表（仅主人可用）',
    '@芋圆 记住 <谁> 的游戏ID是 <ID>  同上',
  ].join('\n')
}
export function formatNewSessionTitle(baseTitle, { args = '', now = Date.now() } = {}) {
  const custom = typeof args === 'string' ? args.trim() : ''
  if (custom !== '') return custom.slice(0, 60)
  const date = new Date(now)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return String(baseTitle) + '（' + hh + ':' + mm + '）'
}
export function formatDuration(ms) {
  const value = Number(ms)
  if (!Number.isFinite(value) || value <= 0) return '0s'
  if (value < 1000) return String(Math.round(value)) + 'ms'
  if (value < 60 * 1000) {
    const seconds = value / 1000
    return (Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1)) + 's'
  }
  const minutes = Math.round(value / (60 * 1000))
  if (minutes < 60) return String(minutes) + 'm'
  const hours = value / (60 * 60 * 1000)
  return (Number.isInteger(hours) ? String(hours) : hours.toFixed(1)) + 'h'
}
export function formatAgo(timeMs, now = Date.now()) {
  const at = Number(timeMs)
  if (!Number.isFinite(at) || at <= 0) return ''
  const diff = Math.max(0, now - at)
  if (diff < 60 * 1000) return '刚刚'
  const minutes = Math.floor(diff / (60 * 1000))
  if (minutes < 60) return String(minutes) + ' 分钟前'
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return String(hours) + ' 小时前'
  return String(Math.floor(hours / 24)) + ' 天前'
}
function clockOf(timeMs) {
  const date = new Date(timeMs)
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
}
export function formatStatusReply(fields = {}) {
  const {
    groupId = 0,
    groupName = '',
    sessionTitle = '',
    sessionId = '',
    projectDir = '',
    gate = null,
    pendingMessages = 0,
    pendingGroups = 0,
    lastReplyAt = 0,
    dshBusy = false,
    queue = 0,
    sendQueue = 0,
    now = Date.now(),
  } = fields
  const groupText = groupName !== '' ? String(groupId) + '（' + groupName + '）' : String(groupId)
  const lines = ['【QQ relay 状态】', '群：' + groupText]
  if (sessionId === '') {
    lines.push('会话：未创建（收到消息后自动建）')
  } else { lines.push('会话：' + (sessionTitle !== '' ? sessionTitle : '未命名') + '（' + sessionId + '）') }
  if (typeof projectDir === 'string' && projectDir !== '') lines.push('项目：' + projectDir)
  if (gate === null || gate === undefined) {
    lines.push('闸门：未知')
  } else if (gate.enabled !== true) {
    lines.push('闸门：关（普通消息不接话，@ / 引用 / 命令仍直通）')
  } else {
    lines.push('闸门：开 · 阈值 ' + Number(gate.jevThreshold ?? 0).toFixed(2)
      + ' · 去抖 ' + formatDuration(gate.debounceMs)
      + ' · 最小间隔 ' + formatDuration(gate.fastMinReplyIntervalMs))
  }
  lines.push('待评估：' + String(pendingMessages) + ' 条 / ' + String(pendingGroups) + ' 批')
  if (Number.isFinite(Number(lastReplyAt)) && Number(lastReplyAt) > 0) {
    lines.push('最近发言：' + clockOf(Number(lastReplyAt)) + '（' + formatAgo(Number(lastReplyAt), now) + '）')
  } else { lines.push('最近发言：还没发过言') }
  lines.push('运行中：' + (dshBusy === true ? '是' : '否') + ' · 等待派发：' + String(queue) + ' 条 · 待发送：' + String(sendQueue) + ' 条')
  return lines.join('\n')
}
