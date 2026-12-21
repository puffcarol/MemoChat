import test from 'node:test'
import assert from 'node:assert/strict'
import { createDrumGame, parseDrumCommand } from '../lib/model/drum-game.js'

test('默认范围、自定义范围和原始自然语言请求', () => {
  assert.deepEqual(parseDrumCommand('芋圆 启动猪猪炸弹'), { min: 1, max: 10 })
  for (const text of ['芋圆 猪猪炸弹为什么没有爆', '芋圆，现在猪猪炸弹到第几条消息了', '怎么还没启动猪猪炸弹']) assert.deepEqual(parseDrumCommand(text), { status: true })
  assert.deepEqual(parseDrumCommand('猪猪炸弹是什么'), { help: true })
  assert.deepEqual(parseDrumCommand('猪猪炸弹'), { min: 1, max: 10 })
  assert.deepEqual(parseDrumCommand('猪猪炸弹 1-100'), { min: 1, max: 100 })
  assert.deepEqual(parseDrumCommand('介绍猪猪炸弹'), { help: true })
  assert.deepEqual(parseDrumCommand('取消猪猪炸弹'), { cancel: true })
  assert.deepEqual(parseDrumCommand('击鼓传花'), { min: 1, max: 10 })
  assert.deepEqual(parseDrumCommand('来个击鼓传花（10-100）'), { min: 10, max: 100 })
  assert.deepEqual(parseDrumCommand('你选个数N，范围1-20，后面第N条消息的人是猪猪，你说你是猪'), { min: 1, max: 20 })
  for (const text of ['击鼓传花 0-10', '击鼓传花 1-101', '击鼓传花 20-1']) assert.ok(parseDrumCommand(text).error)
  assert.equal(parseDrumCommand('你是猪'), null)
})

test('叫名字开局和查进度不经过模型，查询不会重开或占计数', () => {
  let picks = 0
  const game = createDrumGame(() => { picks++; return 2 })
  const e = text => ({ groupId: 1, text, drumAddressed: true })
  assert.match(game.receive(e('芋圆 猪猪炸弹为什么没有爆')).text, /没有藏着/)
  assert.equal(picks, 0)
  game.receive(e('芋圆 启动猪猪炸弹 1-100'))
  game.receive({ groupId: 1, text: '第一条' })
  assert.match(game.receive(e('芋圆，现在猪猪炸弹到第几条消息了')).text, /已经数了 1 条/)
  assert.match(game.receive(e('芋圆 猪猪炸弹是什么')).text, /默认/)
  assert.equal(picks, 1)
  assert.equal(game.receive({ groupId: 1, text: '第二条' }).winner, true)
  assert.match(game.receive(e('芋圆 猪猪炸弹进度')).text, /没有藏着/)
})

test('介绍不启动、不推进当前计数；新口令可以取消，旧别名仍能开局', () => {
  const game = createDrumGame(() => 1)
  const e = (text, mentionsSelf = true) => ({ groupId: 1, text, mentionsSelf })
  const help = game.receive(e('介绍猪猪炸弹')).text
  assert.match(help, /1-100/)
  assert.match(help, /取消猪猪炸弹/)
  assert.match(help, /同一个人连发几条就算几条/)
  assert.equal(game.receive(e('你好', false)), null)
  assert.match(game.receive(e('猪猪炸弹')).text, /藏好炸弹/)
  game.receive(e('介绍猪猪炸弹'))
  assert.equal(game.receive(e('你好', false)).winner, true)
  game.receive(e('击鼓传花'))
  assert.match(game.receive(e('取消猪猪炸弹')).text, /收起来/)
  assert.equal(game.receive(e('你好', false)), null)
})

test('从下一条开始，跨用户、无文本、无点名也计数；每群独立且仅结算一次', () => {
  const game = createDrumGame(() => 3)
  const event = (groupId, text = '', mentionsSelf = false) => ({ groupId, text, mentionsSelf })
  assert.equal(game.receive(event(1, '击鼓传花', false)), null)
  assert.ok(game.receive(event(1, '击鼓传花', true)))
  assert.equal(game.receive(event(2)), null)
  assert.equal(game.receive(event(1)), null)
  assert.equal(game.receive(event(1, '你好')), null)
  assert.equal(game.receive(event(1)).winner, true)
  assert.equal(game.receive(event(1)), null)
})

test('重复启动保留进度，取消、静音清理，非法范围不破坏本轮', () => {
  const game = createDrumGame(() => 2)
  const e = text => ({ groupId: 1, text, mentionsSelf: true })
  game.receive(e('击鼓传花'))
  game.receive(e('击鼓传花'))
  game.receive(e('击鼓传花 1-101'))
  assert.equal(game.receive(e('a')), null)
  assert.equal(game.receive(e('b')).winner, true)
  game.receive(e('击鼓传花'))
  game.receive(e('取消击鼓传花'))
  assert.equal(game.receive(e('a')), null)
  game.receive(e('击鼓传花'))
  game.clear(1)
  assert.equal(game.receive(e('a')), null)
})
