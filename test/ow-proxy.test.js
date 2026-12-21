import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createOwFetch, parseWindowsProxy } from '../lib/model/ow-proxy.js'
test('Windows 系统代理解析，仅使用启用的 HTTP/HTTPS 代理配置', () => {
  assert.equal(parseWindowsProxy('127.0.0.1:7897', true), 'http://127.0.0.1:7897/')
  assert.equal(parseWindowsProxy('http=127.0.0.1:1;https=127.0.0.1:2', true), 'http://127.0.0.1:2/')
  assert.equal(parseWindowsProxy('127.0.0.1:7897', false), null)
  assert.equal(parseWindowsProxy('socks=127.0.0.1:7897', true), null)
})
test('没有系统代理时使用原生fetch，不能把代理读取器用于任意网址', async () => {
  let calls = 0
  const fetch = createOwFetch({ getProxy: () => null, directFetch: async () => { calls++; return new Response('ok') } })
  assert.equal(await (await fetch('https://overwatch.fandom.com/api.php')).text(), 'ok')
  await assert.rejects(fetch('http://127.0.0.1/secrets'))
  assert.equal(calls, 1)
})
test('代理CONNECT使用固定Wiki主机并对拒绝结果报错，不偷偷直连', async t => {
  const proxy = createServer()
  proxy.on('connect', (request, socket) => {
    assert.equal(request.url, 'overwatch.fandom.com:443')
    socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n')
  })
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
  t.after(() => proxy.close())
  const fetch = createOwFetch({ getProxy: () => 'http://127.0.0.1:' + proxy.address().port, directFetch: async () => { throw new Error('不得直连') } })
  await assert.rejects(fetch('https://overwatch.fandom.com/api.php', { signal: AbortSignal.timeout(3000) }), /代理 CONNECT.*403/)
})
