export function normalizeSegments(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const segment of raw) {
    if (segment === null || typeof segment !== 'object') continue
    if (typeof segment.type !== 'string') continue
    out.push({ type: segment.type, data: segment.data !== null && typeof segment.data === 'object' ? segment.data : {} })
  }
  return out
}
export function extractText(segments) {
  return segments
    .filter((segment) => segment.type === 'text' && typeof segment.data.text === 'string')
    .map((segment) => segment.data.text)
    .join('')
}
export function extractAtTargets(segments) {
  const out = []
  for (const segment of segments) {
    if (segment.type !== 'at') continue
    const qq = String(segment.data.qq ?? '')
    if (qq === '' || out.includes(qq)) continue
    out.push(qq)
  }
  return out
}
export function detectMention(segments, rawMessage, selfId) {
  const target = String(selfId)
  const hit = segments.some((segment) => segment.type === 'at' && String(segment.data.qq ?? '') === target)
  if (hit) return true
  if (typeof rawMessage !== 'string' || target === '0') return false
  return new RegExp('\\[CQ:at,qq=' + target + '\\]').test(rawMessage)
}
export function detectReplyId(segments) {
  for (const segment of segments) {
    if (segment.type !== 'reply') continue
    const id = segment.data.id
    if (typeof id === 'string' && id !== '') return id
    if (typeof id === 'number') return String(id)
  }
  return null
}
export function detectCommand(text, prefixes = []) {
  const value = typeof text === 'string' ? text.trimStart() : ''
  return prefixes.some((prefix) => typeof prefix === 'string' && prefix !== '' && value.startsWith(prefix))
}
function toMs(time) {
  if (!Number.isFinite(time)) return Date.now()
  return time > 1e12 ? time : time * 1000
}
export function toInternalEvent(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const postType = raw.post_type
  const selfId = Number(raw.self_id) || 0
  if (postType === 'message') {
    const messageType = raw.message_type
    const segments = normalizeSegments(raw.message)
    const text = extractText(segments)
    const base = {
      kind: messageType === 'group' ? 'group-message' : 'private-message',
      postType,
      selfId,
      userId: Number(raw.user_id) || 0,
      messageId: String(raw.message_id ?? ''),
      timeMs: toMs(raw.time),
      segments,
      text,
      rawMessage: typeof raw.raw_message === 'string' ? raw.raw_message : '',
      sender: {
        userId: Number(raw.sender?.user_id ?? raw.user_id) || 0,
        nickname: typeof raw.sender?.nickname === 'string' ? raw.sender.nickname : '',
        card: typeof raw.sender?.card === 'string' ? raw.sender.card : '',
        role: typeof raw.sender?.role === 'string' ? raw.sender.role : '',
      },
    }
    if (messageType !== 'group') return base
    const groupId = Number(raw.group_id) || 0
    const atTargets = extractAtTargets(segments)
    const selfKey = String(selfId)
    return {
      ...base,
      groupId,
      groupName: typeof raw.group_name === 'string' ? raw.group_name : '',
      mentionsSelf: detectMention(segments, base.rawMessage, selfId),
      mentionsOthers: atTargets.some((target) => target !== selfKey),
      atTargets,
      replyToId: detectReplyId(segments),
    }
  }
  if (postType === 'message_sent') {
    return {
      kind: 'self-message',
      postType,
      selfId,
      messageId: String(raw.message_id ?? ''),
      groupId: Number(raw.group_id) || 0,
      userId: Number(raw.user_id) || 0,
      timeMs: toMs(raw.time),
    }
  }
  if (postType === 'meta_event') {
    return {
      kind: 'meta',
      postType,
      selfId,
      metaType: typeof raw.meta_event_type === 'string' ? raw.meta_event_type : '',
      status: raw.status !== null && typeof raw.status === 'object' ? raw.status : null,
      timeMs: toMs(raw.time),
    }
  }
  if (postType === 'notice') {
    const noticeType = typeof raw.notice_type === 'string' ? raw.notice_type : ''
    const subType = typeof raw.sub_type === 'string' ? raw.sub_type : ''
    const groupId = Number(raw.group_id) || 0
    const userId = Number(raw.user_id) || 0
    if (noticeType === 'notify' && subType === 'poke') {
      const targetId = Number(raw.target_id) || 0
      return { kind: 'poke', postType, selfId, noticeType, subType, groupId, userId, targetId, targetsSelf: targetId > 0 && targetId === selfId, timeMs: toMs(raw.time), }
    }
    if (noticeType === 'group_upload') {
      const fileRaw = raw.file !== null && typeof raw.file === 'object' ? raw.file : {}
      return {
        kind: 'group-file',
        postType,
        selfId,
        noticeType,
        groupId,
        userId,
        file: {
          id: String(fileRaw.id ?? fileRaw.file_id ?? ''),
          name: typeof fileRaw.name === 'string' ? fileRaw.name : '',
          size: Number(fileRaw.size) || 0,
          busid: Number(fileRaw.busid ?? fileRaw.bus_id) || 0,
        },
        timeMs: toMs(raw.time),
      }
    }
    return {
      kind: 'notice',
      postType,
      selfId,
      noticeType,
      subType,
      groupId,
      userId,
      operatorId: Number(raw.operator_id) || 0,
      targetId: Number(raw.target_id) || 0,
      timeMs: toMs(raw.time),
    }
  }
  if (postType === 'request') {
    return {
      kind: 'request',
      postType,
      selfId,
      requestType: typeof raw.request_type === 'string' ? raw.request_type : '',
      subType: typeof raw.sub_type === 'string' ? raw.sub_type : '',
      groupId: Number(raw.group_id) || 0,
      userId: Number(raw.user_id) || 0,
      comment: typeof raw.comment === 'string' ? raw.comment : '',
      flag: String(raw.flag ?? ''),
      timeMs: toMs(raw.time),
    }
  }
  return null
}
export function bypassReason(event, { commandPrefixes = [], replyToSelf = false } = {}) {
  if (event === null || typeof event !== 'object' || event.kind !== 'group-message') {
    return { bypass: false, reason: null }
  }
  if (event.mentionsSelf) return { bypass: true, reason: 'mention' }
  if (replyToSelf === true && typeof event.replyToId === 'string' && event.replyToId !== '') {
    return { bypass: true, reason: 'reply' }
  }
  if (detectCommand(event.text, commandPrefixes)) return { bypass: true, reason: 'command' }
  return { bypass: false, reason: null }
}
export function dedupeKey(event) {
  if (event === null || typeof event !== 'object') return ''
  return String(event.groupId ?? '') + ':' + String(event.messageId ?? '')
}
export function toChatLogRecord(event) {
  return {
    time: event.timeMs,
    groupId: String(event.groupId ?? ''),
    messageId: event.messageId,
    userId: String(event.userId),
    nickname: event.sender?.nickname ?? '',
    card: event.sender?.card ?? '',
    role: event.sender?.role ?? '',
    text: typeof event.text === 'string' ? event.text.trim() : '',
    mentionsSelf: event.mentionsSelf === true,
    replyToId: typeof event.replyToId === 'string' ? event.replyToId : null,
    raw: event.rawMessage ?? '',
  }
}
