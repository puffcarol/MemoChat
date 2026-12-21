export const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
}
export function sendJson(res, status, payload, bodyless = false) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, { ...JSON_HEADERS, 'content-length': String(body.length) })
  if (bodyless) res.end()
  else res.end(body)
}
export function sendOk(res, value, status = 200, bodyless = false) {
  sendJson(res, status, { ok: true, value }, bodyless)
}
export function sendError(res, status, code, message, bodyless = false) {
  sendJson(res, status, { ok: false, error: { code, message } }, bodyless)
}
export async function readRequestBody(req, maxBytes, tooLargeMessage) {
  const message = tooLargeMessage ?? ('请求体超过上限（' + String(maxBytes) + ' 字节）；请缩小后重试。')
  const declared = Number(req.headers === undefined ? Number.NaN : req.headers['content-length'])
  if (Number.isFinite(declared) && declared > maxBytes) {
    if (typeof req.destroy === 'function') req.destroy()
    return { ok: false, message }
  }
  const chunks = []
  let size = 0
  try {
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > maxBytes) {
        if (typeof req.destroy === 'function') req.destroy()
        return { ok: false, message }
      }
      chunks.push(buffer)
    }
  } catch {
    return { ok: false, message: '读取请求体失败；请重试。' }
  }
  return { ok: true, buffer: Buffer.concat(chunks) }
}
