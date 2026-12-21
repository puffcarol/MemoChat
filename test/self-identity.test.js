import test from 'node:test'
import assert from 'node:assert/strict'
import { selfAge, selfIdentityNote, isSelfAgeQuestion, isSelfGameIdQuestion } from '../lib/model/self-identity.js'

test('年龄按日历日计算，生日零天，跨午夜增加，跨月不猜月份', () => {
  assert.equal(selfAge(Date.parse('2026-10-29T00:00:00+08:00')).days, 0)
  assert.equal(selfAge(Date.parse('2026-10-30T23:59:59+08:00')).days, 1)
  assert.equal(selfAge(Date.parse('2026-10-31T00:00:00+08:00')).days, 2)
  assert.equal(selfAge(Date.parse('2026-11-01T00:00:00+08:00')).days, 3)
  assert.equal(selfAge(Date.parse('2027-10-29T00:00:00+08:00')).days, 365)
  assert.equal(selfAge(Date.parse('2026-10-28T00:00:00+08:00')).days, 0)
})

test('年龄问句只识别自己，游戏目标和他人年龄照常处理', () => {
  for (const text of ['你多大了','芋圆几岁了','宝宝多少岁','你的年龄','你不是两个月大了吗','你诞生几天了','生日是哪天','你几个月大了','芋圆几天大了']) assert.ok(isSelfAgeQuestion(text),text)
  for (const text of ['群友乙多大了','这个英雄多大了','你觉得群友乙几岁','这个地图有多大','账号年龄限制']) assert.equal(isSelfAgeQuestion(text),false,text)
})

test('游戏ID问句只认自己的 ID，陈述与别的问句不误伤（v0.34.45）', () => {
  for (const text of ['我的游戏ID是什么','我游戏id是啥','我ID叫啥','我的游戏ID呢','我账号是多少','你知道我游戏ID吗','芋圆 我游戏ID是什么','我亚服ID是多少']) {
    assert.ok(isSelfGameIdQuestion(text), text)
  }
  for (const text of ['我是谁','我叫什么','我ID是AltA#2002','我今天玩什么','我的号是多少','我的号和密码是什么','我什么时候进群','我游戏ID','我的ID为什么这么丑','我游戏ID怎么改']) {
    assert.equal(isSelfGameIdQuestion(text), false, text)
  }
})

test('亲昵称呼提示携带发言人，表达方向允许变化', () => {
  const note=selfIdentityNote([{text:'芋圆萌宝宝',card:'YuYuYu',userId:'123'}],Date.parse('2026-10-31T13:00:00+08:00'))
  assert.doesNotMatch(note,/自身年龄|ageLabel|诞生2天/)
  assert.match(note,/YuYuYu/)
  assert.match(note,/亲昵称呼/)
  assert.match(note,/围绕当前称呼/)
  assert.doesNotMatch(selfIdentityNote([{text:'今天吃什么',card:'甲'}]),/亲昵称呼/)
  assert.doesNotMatch(selfIdentityNote([{text:'芋圆，我家宝宝生病了',card:'甲'}]),/亲昵称呼/)
})


test('普通聊天没有年龄提示，生日只由配置参与计算', () => {
  assert.equal(selfIdentityNote([{ text: '今天吃什么' }]), '')
  assert.equal(selfAge(Date.parse('2026-11-03T00:00:00+08:00'), '2026-11-01').days, 2)
})


test('生日配置校验真实日历日期', async () => {
  const { normalizeConfig } = await import('../lib/model/config.js')
  assert.equal(normalizeConfig({ selfBirthday: '2024-02-29' }).config.selfBirthday, '2024-02-29')
  for (const selfBirthday of ['2026-02-29', '2026-13-01', 'bad', null]) {
    assert.equal(normalizeConfig({ selfBirthday }).ok, false)
  }
})
