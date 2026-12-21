import test from 'node:test'
import assert from 'node:assert/strict'
import { redactPuffSecrets } from '../lib/model/puff-defense.js'

test('known connection secrets and encoded variants are masked', () => {
  const secret='token+with/slashes1234'
  const output=redactPuffSecrets(secret+' '+encodeURIComponent(secret),[secret])
  assert.ok(!output.includes(secret))
  assert.ok(!output.includes(encodeURIComponent(secret)))
})
test('API-shaped keys are masked while security education remains readable', () => {
  assert.equal(redactPuffSecrets('sk-1234567890abcdefghijkl'), '[密钥已隐藏]')
  const text='不要泄露API Key，开启双重验证，防范钓鱼链接。'
  assert.equal(redactPuffSecrets(text),text)
  assert.equal(redactPuffSecrets('hello',[null,'']), 'hello')
})
