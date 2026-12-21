import { readRequestBody, sendError, sendOk } from './http.js'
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
export const SUMMARIES_PATH = '/dsh-qq-relay/api/summaries'
export const ROTATE_PATH = '/dsh-qq-relay/api/rotate'
const DEFAULT_MAX_BODY_BYTES = 64 * 1024
const STATUS_OF_ERROR = {
  CONFIG_INVALID: 400,
  CONFIG_EMPTY: 400,
  CONFIG_BAD_JSON: 400,
  RELAY_NOT_STARTED: 409,
  RELAY_NOT_CONFIGURED: 409,
  REBIND_GROUP_INVALID: 400,
  REBIND_NOT_STARTED: 409,
  CLEANUP_DAYS_INVALID: 400,
  CLEANUP_NOT_CONFIGURED: 409,
  MESSAGES_GROUP_INVALID: 400,
  MESSAGES_NOT_CONFIGURED: 409,
  MESSAGES_FAILED: 500,
  MAPPING_GROUP_INVALID: 400,
  MAPPING_NOT_STARTED: 409,
  ROTATE_GROUP_INVALID: 400,
  ROTATE_GROUP_UNKNOWN: 400,
  ROTATE_NO_SESSION: 409,
  ROTATE_BUSY: 409,
  ROTATE_NOT_STARTED: 409,
  ROTATE_FAILED: 500,
  PRESET_INVALID: 400,
  PRESET_NOT_FOUND: 404,
  PRESET_IN_USE: 409,
  PRESET_LIMIT: 400,
  PRESET_SAVE_FAILED: 500,
  COMFY_INVALID: 400,
  COMFY_TEST_FAILED: 500,
  ENV_INVALID: 400,
  ENV_ACTION_UNKNOWN: 400,
  ENV_CONFIRM_REQUIRED: 400,
  ENV_OVERWRITE_CONFIRM: 409,
  ENV_TOKEN_MISSING: 400,
  ENV_NOT_READY: 409,
  ENV_ACTION_RUNNING: 409,
  ENV_PLATFORM_UNSUPPORTED: 400,
  ENV_ACTION_FAILED: 500,
  CONFIG_SAVE_FAILED: 500,
}
function statusOf(result) { return STATUS_OF_ERROR[result.code] ?? 500 }
function tooLargeMessage(maxBytes) { return '配置请求超过上限（' + String(maxBytes) + ' 字节）；请缩小后重试。' }
export function createConfigRoutes(options = {}) {
  const getStatus = typeof options.getStatus === 'function' ? options.getStatus : () => ({})
  const saveConfig = typeof options.saveConfig === 'function' ? options.saveConfig : null
  const reconnect = typeof options.reconnect === 'function' ? options.reconnect : null
  const rebind = typeof options.rebind === 'function' ? options.rebind : null
  const cleanup = typeof options.cleanup === 'function' ? options.cleanup : null
  const getMessages = typeof options.getMessages === 'function' ? options.getMessages : null
  const deleteMapping = typeof options.deleteMapping === 'function' ? options.deleteMapping : null
  const clearMappings = typeof options.clearMappings === 'function' ? options.clearMappings : null
  const savePreset = typeof options.savePreset === 'function' ? options.savePreset : null
  const deletePreset = typeof options.deletePreset === 'function' ? options.deletePreset : null
  const testComfy = typeof options.testComfy === 'function' ? options.testComfy : null
  const getEnv = typeof options.getEnv === 'function' ? options.getEnv : null
  const envAction = typeof options.envAction === 'function' ? options.envAction : null
  const rotateStatus = typeof options.rotateStatus === 'function' ? options.rotateStatus : null
  const rotateNow = typeof options.rotateNow === 'function' ? options.rotateNow : null
  const maxBodyBytes = Number.isInteger(options.maxBodyBytes) && options.maxBodyBytes > 0
    ? options.maxBodyBytes
    : DEFAULT_MAX_BODY_BYTES
  function sendResult(res, result, method) {
    if (result !== null && typeof result === 'object' && result.ok === true) {
      sendOk(res, result.value, 200, method === 'HEAD')
      return
    }
    const code = typeof result?.code === 'string' ? result.code : 'CONFIG_FAILED'
    const message = typeof result?.message === 'string' && result.message !== '' ? result.message : '操作失败'
    sendError(res, statusOf(result ?? {}), code, message, method === 'HEAD')
  }
  function handleRead(req, res, method) {
    try {
      sendOk(res, getStatus(), 200, method === 'HEAD')
    } catch (error) { sendError(res, 500, 'CONFIG_STATUS_FAILED', '读取状态失败；请稍后重试。', method === 'HEAD') }
  }
  async function handleSave(req, res) {
    if (saveConfig === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持保存配置。')
      return
    }
    const body = await readRequestBody(req, maxBodyBytes, tooLargeMessage(maxBodyBytes))
    if (body.ok !== true) {
      sendError(res, 413, 'CONFIG_BODY_TOO_LARGE', body.message)
      return
    }
    let payload
    try {
      payload = JSON.parse(body.buffer.toString('utf8'))
    } catch {
      sendError(res, 400, 'CONFIG_BAD_JSON', '请求体不是合法 JSON；请刷新页面后重试。')
      return
    }
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      sendError(res, 400, 'CONFIG_BAD_JSON', '请求体必须是 JSON 对象；请刷新页面后重试。')
      return
    }
    sendResult(res, saveConfig(payload))
  }
  function handleReconnect(req, res) {
    if (reconnect === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持重新连接。')
      return
    }
    sendResult(res, reconnect())
  }
  async function readJsonObject(req, res) {
    const body = await readRequestBody(req, maxBodyBytes, tooLargeMessage(maxBodyBytes))
    if (body.ok !== true) {
      sendError(res, 413, 'CONFIG_BODY_TOO_LARGE', body.message)
      return null
    }
    let payload
    try {
      payload = JSON.parse(body.buffer.toString('utf8'))
    } catch {
      sendError(res, 400, 'CONFIG_BAD_JSON', '请求体不是合法 JSON；请刷新页面后重试。')
      return null
    }
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      sendError(res, 400, 'CONFIG_BAD_JSON', '请求体必须是 JSON 对象；请刷新页面后重试。')
      return null
    }
    return payload
  }
  async function handleRebind(req, res) {
    if (rebind === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持重新绑定。')
      return
    }
    const payload = await readJsonObject(req, res)
    if (payload === null) return
    sendResult(res, rebind(payload.groupId))
  }
  async function handleCleanup(req, res) {
    if (cleanup === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持立即清理。')
      return
    }
    const payload = await readJsonObject(req, res)
    if (payload === null) return
    sendResult(res, cleanup(payload.days))
  }
  async function handleMappingDelete(req, res) {
    if (deleteMapping === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持解除绑定。')
      return
    }
    const payload = await readJsonObject(req, res)
    if (payload === null) return
    sendResult(res, deleteMapping(payload.groupId))
  }
  function handleMappingClear(req, res) {
    if (clearMappings === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持清空映射。')
      return
    }
    sendResult(res, clearMappings())
  }
  async function handlePresetSave(req, res) {
    if (savePreset === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持保存预设。')
      return
    }
    const payload = await readJsonObject(req, res)
    if (payload === null) return
    sendResult(res, savePreset(payload.preset))
  }
  async function handleComfyTest(req, res) {
    if (testComfy === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持 ComfyUI 连接测试。')
      return
    }
    const payload = await readJsonObject(req, res)
    if (payload === null) return
    sendResult(res, await testComfy(payload))
  }
  function handleEnvRead(req, res, method) {
    if (getEnv === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持环境页。', method === 'HEAD')
      return
    }
    try {
      sendOk(res, getEnv(), 200, method === 'HEAD')
    } catch (error) { sendError(res, 500, 'CONFIG_STATUS_FAILED', '读取环境状态失败；请稍后重试。', method === 'HEAD') }
  }
  async function handleEnvAction(req, res) {
    if (envAction === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持环境动作。')
      return
    }
    const payload = await readJsonObject(req, res)
    if (payload === null) return
    sendResult(res, await envAction(payload))
  }
  async function handlePresetDelete(req, res) {
    if (deletePreset === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持删除预设。')
      return
    }
    const payload = await readJsonObject(req, res)
    if (payload === null) return
    sendResult(res, deletePreset(payload.id))
  }
  async function handleMessages(req, res, method) {
    if (getMessages === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持读取最近消息。', method === 'HEAD')
      return
    }
    let query = {}
    try {
      const url = new URL(req.url ?? MESSAGES_PATH, 'http://localhost')
      query = { groupId: url.searchParams.get('groupId') ?? undefined, limit: url.searchParams.get('limit') ?? undefined, }
    } catch {}
    sendResult(res, getMessages(query), method)
  }
  function handleRotateStatus(req, res, method) {
    if (rotateStatus === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持查看会话轮换状态。', method === 'HEAD')
      return
    }
    sendOk(res, rotateStatus(), 200, method === 'HEAD')
  }
  async function handleRotateNow(req, res) {
    if (rotateNow === null) {
      sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持手动换会话。')
      return
    }
    const payload = await readJsonObject(req, res)
    if (payload === null) return
    sendResult(res, await rotateNow(payload.groupId))
  }
  return [
    {
      kind: 'exact', path: SUMMARIES_PATH,
      async handler(req, res) {
        const method = req.method ?? 'GET'
        if (!['GET', 'HEAD', 'POST'].includes(method)) { sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 GET / HEAD / POST'); return }
        try {
          if (method === 'POST') {
            const input = await readJsonObject(req, res)
            if (input === null) return
            if (!options.summaryAction) { sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持聊天归档'); return }
            sendOk(res, await options.summaryAction(input))
          } else {
            if (!options.summaryView) { sendError(res, 501, 'CONFIG_UNSUPPORTED', '当前实例不支持聊天归档', method === 'HEAD'); return }
            const id = new URL(req.url, 'http://localhost').searchParams.get('groupId')
            sendOk(res, await options.summaryView(id), 200, method === 'HEAD')
          }
        } catch (error) { sendError(res, 400, 'SUMMARY_FAILED', String(error.message ?? error), method === 'HEAD') }
      },
    },
    {
      kind: 'exact',
      path: STATUS_PATH,
      handler: (req, res) => {
        const method = req.method ?? 'GET'
        if (method !== 'GET' && method !== 'HEAD') {
          sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 GET / HEAD。')
          return
        }
        handleRead(req, res, method)
      },
    },
    {
      kind: 'exact',
      path: CONFIG_PATH,
      handler: (req, res) => {
        const method = req.method ?? 'GET'
        if (method === 'GET' || method === 'HEAD') {
          handleRead(req, res, method)
          return
        }
        if (method === 'POST') {
          return handleSave(req, res).catch(() => {
            try { sendError(res, 500, 'CONFIG_SAVE_FAILED', '保存配置失败；请重试。') } catch {}
          })
        }
        sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 GET / HEAD / POST。')
      },
    },
    {
      kind: 'exact',
      path: RECONNECT_PATH,
      handler: (req, res) => {
        if ((req.method ?? 'GET') !== 'POST') {
          sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 POST。')
          return
        }
        handleReconnect(req, res)
      },
    },
    {
      kind: 'exact',
      path: REBIND_PATH,
      handler: (req, res) => {
        if ((req.method ?? 'GET') !== 'POST') {
          sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 POST。')
          return
        }
        return handleRebind(req, res).catch(() => {
          try { sendError(res, 500, 'CONFIG_FAILED', '重新绑定失败；请重试。') } catch {}
        })
      },
    },
    {
      kind: 'exact',
      path: CLEANUP_PATH,
      handler: (req, res) => {
        if ((req.method ?? 'GET') !== 'POST') {
          sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 POST。')
          return
        }
        return handleCleanup(req, res).catch(() => {
          try { sendError(res, 500, 'CLEANUP_FAILED', '立即清理失败；请稍后重试。') } catch {}
        })
      },
    },
    {
      kind: 'exact',
      path: MESSAGES_PATH,
      handler: (req, res) => {
        const method = req.method ?? 'GET'
        if (method !== 'GET' && method !== 'HEAD') {
          sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 GET / HEAD。')
          return
        }
        return handleMessages(req, res, method).catch(() => {
          try { sendError(res, 500, 'MESSAGES_FAILED', '读取最近消息失败；请稍后重试。') } catch {}
        })
      },
    },
    {
      kind: 'exact',
      path: ROTATE_PATH,
      handler: (req, res) => {
        const method = req.method ?? 'GET'
        if (method === 'GET' || method === 'HEAD') {
          handleRotateStatus(req, res, method)
          return
        }
        if (method === 'POST') {
          return handleRotateNow(req, res).catch(() => {
            try { sendError(res, 500, 'ROTATE_FAILED', '换会话失败；请稍后重试。') } catch {}
          })
        }
        sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 GET / HEAD / POST。')
      },
    },
    {
      kind: 'exact',
      path: MAPPING_DELETE_PATH,
      handler: (req, res) => {
        if ((req.method ?? 'GET') !== 'POST') {
          sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 POST。')
          return
        }
        return handleMappingDelete(req, res).catch(() => {
          try { sendError(res, 500, 'MAPPING_DELETE_FAILED', '解除绑定失败；请稍后重试。') } catch {}
        })
      },
    },
    {
      kind: 'exact',
      path: PRESETS_PATH,
      handler: (req, res) => {
        const method = req.method ?? 'GET'
        if (method === 'GET' || method === 'HEAD') {
          handleRead(req, res, method)
          return
        }
        if (method !== 'POST') {
          sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 GET / HEAD / POST。')
          return
        }
        return handlePresetSave(req, res).catch(() => {
          try { sendError(res, 500, 'PRESET_SAVE_FAILED', '保存预设失败；请重试。') } catch {}
        })
      },
    },
    {
      kind: 'exact',
      path: COMFY_TEST_PATH,
      handler: (req, res) => {
        if ((req.method ?? 'GET') !== 'POST') {
          sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 POST。')
          return
        }
        return handleComfyTest(req, res).catch(() => {
          try { sendError(res, 500, 'COMFY_TEST_FAILED', 'ComfyUI 连接测试失败；请稍后重试。') } catch {}
        })
      },
    },
    {
      kind: 'exact',
      path: ENV_PATH,
      handler: (req, res) => {
        const method = req.method ?? 'GET'
        if (method !== 'GET' && method !== 'HEAD') {
          sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 GET / HEAD。')
          return
        }
        handleEnvRead(req, res, method)
      },
    },
    {
      kind: 'exact',
      path: ENV_ACTION_PATH,
      handler: (req, res) => {
        if ((req.method ?? 'GET') !== 'POST') {
          sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 POST。')
          return
        }
        return handleEnvAction(req, res).catch(() => {
          try { sendError(res, 500, 'ENV_ACTION_FAILED', '环境动作执行失败；请稍后重试。') } catch {}
        })
      },
    },
    {
      kind: 'exact',
      path: PRESETS_DELETE_PATH,
      handler: (req, res) => {
        if ((req.method ?? 'GET') !== 'POST') {
          sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 POST。')
          return
        }
        return handlePresetDelete(req, res).catch(() => {
          try { sendError(res, 500, 'PRESET_SAVE_FAILED', '删除预设失败；请重试。') } catch {}
        })
      },
    },
    {
      kind: 'exact',
      path: MAPPING_CLEAR_PATH,
      handler: (req, res) => {
        if ((req.method ?? 'GET') !== 'POST') {
          sendError(res, 405, 'CONFIG_METHOD_NOT_ALLOWED', '只支持 POST。')
          return
        }
        try { handleMappingClear(req, res) } catch (error) {
          try { sendError(res, 500, 'MAPPING_CLEAR_FAILED', '清空映射失败；请稍后重试。') } catch {}
        }
      },
    },
  ]
}
