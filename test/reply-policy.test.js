import test from 'node:test'
import assert from 'node:assert/strict'
import { replyPolicyFor } from '../lib/model/reply-policy.js'

test('长度统一按约 100 字生成，明确短答时更短', () => {
  const get = text => replyPolicyFor([{ text }])
  assert.equal(get('芋圆在吗').targetChars, 100)
  assert.equal(get('黑影这个版本改了什么').targetChars, 100)
  assert.equal(get('为什么我这局输了，分析一下战绩').targetChars, 100)
  assert.equal(get('详细说说这个阵容').targetChars, 100)
  assert.equal(get('分析一下战绩，一句话说').targetChars, 45)
  assert.equal(get('详细说说，最多100字').targetChars, 100)
  assert.equal(get('详细说说，最多60字').targetChars, 60)
})


test('查询只保留必要条件，不要求报资料日期', () => {
  const query = replyPolicyFor([{ text: '黑影这个版本改了什么' }])
  assert.equal(query.kind, 'query')
  assert.match(query.note, /保留必要条件/)
  assert.doesNotMatch(query.note, /资料日期/)
})

test('是啥按解释处理，总结按分析处理；篇幅只作生成参考', () => {
  const explain=replyPolicyFor([{text:'evolve是啥'}])
  assert.equal(explain.kind,'query')
  assert.equal(replyPolicyFor([{text:'总结一下今天的前瞻'}]).kind,'analysis')
  assert.match(explain.note,/保留必要条件/)
  assert.doesNotMatch(explain.note,/100 字/)
  assert.equal(replyPolicyFor([{text:'在吗'}]).note, '')
  assert.match(replyPolicyFor([{text:'一句话说，最多20字'}]).note,/最多 20 字/)
})


test('锐评是短评，提到今天发言也不进入300字总结', () => {
  const policy = replyPolicyFor([{ text: '锐评bw今天说了什么' }])
  assert.equal(policy.kind, 'review')
  assert.equal(policy.targetChars, 60)
  assert.match(policy.note, /两三句|2.*3/)
})
