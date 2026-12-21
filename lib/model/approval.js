export const APPROVE_WORDS = Object.freeze(['同意', '允许', '批准', '通过', '可以', '答应', 'ok', 'okay', 'yes', 'allow', 'approve', 'y'])
export const REJECT_WORDS = Object.freeze(['拒绝', '不允许', '不行', '驳回', '不要', '不准', 'no', 'deny', 'reject', 'n'])
const TRIM_RE = /^[\s,，.。!！?？~～、]+|[\s,，.。!！?？~～、]+$/g
function normalize(text) {
  if (typeof text !== 'string') return ''
  return text.toLowerCase().replace(TRIM_RE, '')
}
export function matchApprovalDecision(text) {
  const value = normalize(text)
  if (value === '') return null
  if (REJECT_WORDS.includes(value)) return 'deny'
  if (APPROVE_WORDS.includes(value)) return 'allow'
  return null
}
export const DEFAULT_APPROVAL_ROLES = Object.freeze(['owner', 'admin'])
export function canDecideApproval(event, roles = DEFAULT_APPROVAL_ROLES) {
  const role = typeof event?.sender?.role === 'string' ? event.sender.role : ''
  return Array.isArray(roles) && roles.includes(role)
}
export function formatApprovalPrompt({ toolName, reason, timeoutMs }) {
  const seconds = Math.max(1, Math.round(Number(timeoutMs) / 1000))
  const lines = [ '【审批请求】' + (typeof toolName === 'string' && toolName !== '' ? toolName : '未知工具') + ' 需要你确认。', ]
  if (typeof reason === 'string' && reason.trim() !== '') lines.push('原因：' + reason.trim())
  lines.push('回复「同意」或「拒绝」（' + String(seconds) + ' 秒内有效，超时按拒绝处理）。')
  return lines.join('\n')
}
