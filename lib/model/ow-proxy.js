/** 固定 OW 站点的 HTTPS 请求沿用 Windows 系统代理；不修改任何系统设置。 */
import { execFileSync } from 'node:child_process'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest, Agent } from 'node:https'
import { connect } from 'node:tls'

const HOSTS = new Set(['overwatch.huijiwiki.com', 'overwatch.wiki.gg', 'overwatch.fandom.com', 'ow.blizzard.cn'])
export function parseWindowsProxy(server, enabled) {
  if (!enabled || typeof server !== 'string') return null
  let value = server.trim()
  if (value.includes('=')) value = value.split(';').map(s => s.split('=')).find(([kind]) => kind.trim().toLowerCase() === 'https')?.[1]?.trim() ?? ''
  if (!value) return null
  try {
    const url = new URL(value.includes('://') ? value : 'http://' + value)
    if (url.protocol !== 'http:' || url.username || url.password || url.pathname !== '/') return null
    return url.href
  } catch { return null }
}
let proxyCache = { at: 0, value: null }
function windowsProxy() {
  if (process.platform !== 'win32') return null
  if (Date.now() - proxyCache.at < 60000) return proxyCache.value
  let value = null
  try {
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
    const query = name => execFileSync('reg.exe', ['query', key, '/v', name], { encoding: 'utf8', windowsHide: true, timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] })
    const enabled = /REG_DWORD\s+0x1\b/iu.test(query('ProxyEnable'))
    if (enabled) value = parseWindowsProxy(/REG_SZ\s+([^\r\n]+)/iu.exec(query('ProxyServer'))?.[1], true)
  } catch {} // 未启用、仅 PAC 或无法读取时沿用直接请求。
  proxyCache = { at: Date.now(), value }
  return value
}

export function createOwFetch({ getProxy = windowsProxy, directFetch = globalThis.fetch } = {}) {
  return async (rawUrl, options = {}) => {
    const target = new URL(rawUrl)
    if (target.protocol !== 'https:' || !HOSTS.has(target.hostname) || target.username || target.password || target.port) throw new Error('OW 读取器只允许固定公开来源的 HTTPS 地址')
    const proxyValue = getProxy()
    if (!proxyValue) return directFetch(rawUrl, options)
    const proxy = new URL(proxyValue)
    if (proxy.protocol !== 'http:') throw new Error('当前只支持 HTTP CONNECT 系统代理')
    options.signal?.throwIfAborted()
    return new Promise((resolve, reject) => {
      const tunnel = httpRequest({ hostname: proxy.hostname, port: proxy.port || 80, method: 'CONNECT', path: target.hostname + ':443', headers: { Host: target.hostname + ':443' }, signal: options.signal })
      tunnel.on('error', reject)
      tunnel.on('connect', (response, socket, head) => {
        if (response.statusCode !== 200) { socket.destroy(); reject(new Error('代理 CONNECT 失败：' + response.statusCode)); return }
        if (head.length) socket.unshift(head)
        const agent = new Agent({ keepAlive: false })
        // TLS 在隧道内仍验证目标站点证书，不降低证书验证要求。
        agent.createConnection = () => connect({ socket, servername: target.hostname })
        const request = httpsRequest({ hostname: target.hostname, port: 443, path: target.pathname + target.search, method: 'GET', headers: options.headers, agent, signal: options.signal }, response => {
          let size = 0
          const chunks = []
          response.on('data', chunk => {
            size += chunk.length
            if (size > 2 * 1024 * 1024) request.destroy(new Error('来源正文超过 2 MiB'))
            else chunks.push(chunk)
          })
          response.on('error', reject)
          response.on('end', () => {
            const headers = new Headers()
            for (const [name, value] of Object.entries(response.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
            try { resolve(new Response(Buffer.concat(chunks), { status: response.statusCode, headers })) } catch (error) { reject(error) }
            agent.destroy()
          })
        })
        request.on('error', error => { agent.destroy(); socket.destroy(); reject(error) })
        request.end()
      })
      tunnel.end()
    })
  }
}

export const fetchOwPublic = createOwFetch()
