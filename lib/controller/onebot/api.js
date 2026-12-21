export function isOk(response) {
  if (response === null || typeof response !== 'object') return false
  if (response.status !== 'ok') return false
  return response.retcode === 0 || response.retcode === 1
}
export function failureText(response) {
  if (response === null || typeof response !== 'object') return '无响应'
  if (typeof response.message === 'string' && response.message !== '') return response.message
  if (typeof response.wording === 'string' && response.wording !== '') return response.wording
  return 'retcode=' + String(response.retcode ?? '?')
}
export function createOneBotApi(client) {
  const call = (action, params, timeoutMs) => client.call(action, params, timeoutMs)
  return {
    call,
    getLoginInfo: () => call('get_login_info', {}),
    getStatus: () => call('get_status', {}),
    getGroupInfo: (groupId) => call('get_group_info', { group_id: String(groupId) }),
    getGroupMemberInfo: (groupId, userId, noCache = false) => call('get_group_member_info', { group_id: String(groupId), user_id: String(userId), no_cache: noCache }),
    getGroupMemberList: (groupId) => call('get_group_member_list', { group_id: String(groupId) }),
    getGroupMsgHistory: (groupId, count = 20) => call('get_group_msg_history', { group_id: String(groupId), count }),
    getMessage: (messageId) => call('get_msg', { message_id: String(messageId) }),
    getForwardMessage: (id) => call('get_forward_msg', { id: String(id) }),
    groupPoke: (groupId, userId) => call('group_poke', { group_id: Number(groupId), user_id: Number(userId) }),
    getGroupFileUrl: (groupId, fileId, busid = 0) => call('get_group_file_url', {
      group_id: Number(groupId),
      file_id: String(fileId),
      busid: Number(busid) || 0,
    }),
    sendGroupMsg: (groupId, message) => call('send_group_msg', { group_id: String(groupId), message }),
    sendGroupText: (groupId, text) => call('send_group_msg', {
      group_id: String(groupId),
      message: [{ type: 'text', data: { text: String(text) } }],
    }),
    sendGroupReply: (groupId, messageId, text) => call('send_group_msg', {
      group_id: String(groupId),
      message: [ { type: 'reply', data: { id: String(messageId) } }, { type: 'text', data: { text: String(text) } }, ],
    }),
    sendGroupImage: (groupId, file, summary = '') => call('send_group_msg', {
      group_id: String(groupId),
      message: [{
        type: 'image',
        data: summary === ''
          ? { file: String(file) }
          : { file: String(file), summary: String(summary) },
      }],
    }),
    sendGroupVideo: (groupId, file) => call('send_group_msg', {
      group_id: String(groupId),
      message: [{
        type: 'video',
        data: { file: String(file) },
      }],
    }),
    uploadGroupFile: (groupId, file, name) => call('upload_group_file', {
      group_id: String(groupId),
      file: String(file),
      name: String(name),
    }),
  }
}
