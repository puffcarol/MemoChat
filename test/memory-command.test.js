import test from 'node:test'
import assert from 'node:assert/strict'

import {
  cleanMemoryValue,
  formatMemoryCommandReply,
  MEMORY_ALIAS_MAX_CHARS,
  MEMORY_OWNER_ONLY_REPLY,
  parseMemoryCommand,
  validateMemoryValue,
} from '../lib/model/memory-command.js'

test('记忆指令：外号 / 游戏ID 的写法都能解析', () => {
  assert.deepEqual(parseMemoryCommand('记住李哥的外号是李圣帝君'), {
    kind: 'alias', field: '外号', target: '李哥', value: '李圣帝君',
  })
  // 「的」可省，动词可换成 叫 / 为 / 改成 / ：。
  assert.deepEqual(parseMemoryCommand('记住李哥外号叫李圣'), {
    kind: 'alias', field: '外号', target: '李哥', value: '李圣',
  })
  assert.deepEqual(parseMemoryCommand('帮我记住 李哥 的别名 为 李圣'), {
    kind: 'alias', field: '别名', target: '李哥', value: '李圣',
  })
  assert.deepEqual(parseMemoryCommand('记一下青天的游戏ID是PlayerB#3003'), {
    kind: 'gameId', field: '游戏id', target: '青天', value: 'PlayerB#3003',
  })
  assert.deepEqual(parseMemoryCommand('记住青天 id 是 Ameng#31741'), {
    kind: 'gameId', field: 'id', target: '青天', value: 'Ameng#31741',
  })
  // 目标也可以直接写 QQ 号。
  assert.deepEqual(parseMemoryCommand('记住100000001 的外号是阿月'), {
    kind: 'alias', field: '外号', target: '100000001', value: '阿月',
  })
  assert.equal(parseMemoryCommand('记住QQ 100000001的外号是阿月').target, 'QQ 100000001')
  // 值里的标点会清掉，值本身不被改写。
  assert.equal(parseMemoryCommand('记住李哥的绰号是李圣。').value, '李圣')
})

test('记忆指令：带括号注释 / 引号的称呼原样交给目标解析', () => {
  const parsed = parseMemoryCommand('记住PlayerA#1001（亚服AltA#2002） 的外号是阿月')
  assert.equal(parsed.kind, 'alias')
  assert.equal(parsed.target, 'PlayerA#1001（亚服AltA#2002）')
  assert.equal(parsed.value, '阿月')
  assert.equal(parseMemoryCommand('记住「耍公」的外号是k神').target, '「耍公」')
  // @芋圆 之后常跟着全角逗号 / 空格，照样认。
  assert.equal(parseMemoryCommand('，记住李哥的外号是李圣').value, '李圣')
  assert.equal(parseMemoryCommand('， 记住李哥的外号是李圣').value, '李圣')
  assert.equal(parseMemoryCommand('：记住李哥的外号是李圣').value, '李圣')
})

test('记忆指令：闲聊 / 问句 / 别的命令都不误触', () => {
  for (const text of [
    '记住这个梗',
    '我记住你说的了',
    '记得上次那个外号是什么吗',
    '记住张三的外号是啥',
    '记住张三的外号是什么',
    '芋圆在吗',
    '闭嘴',
    '今天花了多少钱',
    '记住',
    '',
  ]) assert.equal(parseMemoryCommand(text), null, text)
  // 开头不是触发词时不算（避免把普通句子里的「记住」当命令）。
  assert.equal(parseMemoryCommand('你有没有记住李哥的外号是李圣'), null)
})

test('记忆指令：值清理与校验（长度 / 控制字符 / 纯 emoji 外号）', () => {
  assert.equal(cleanMemoryValue('「阿月」。'), '阿月')
  assert.deepEqual(validateMemoryValue('alias', '阿月'), { ok: true, value: '阿月' })
  // 单个 emoji 也可以是外号。
  assert.deepEqual(validateMemoryValue('alias', '🐖'), { ok: true, value: '🐖' })
  assert.equal(validateMemoryValue('alias', 'x'.repeat(MEMORY_ALIAS_MAX_CHARS + 1)).ok, false)
  assert.equal(validateMemoryValue('alias', 'a\nb').ok, false)
  assert.equal(validateMemoryValue('gameId', '').ok, false)
  assert.equal(validateMemoryValue('gameId', '阿月').ok, false)
  assert.deepEqual(validateMemoryValue('gameId', 'AltA#2002'), { ok: true, value: 'AltA#2002' })
})

test('记忆指令：回执文案（成功 / 已记着 / 重名 / 没找到 / 值非法）', () => {
  assert.equal(
    formatMemoryCommandReply({ ok: true, person: { card: '李哥' } }, { kind: 'alias', value: '李圣' }),
    '好，记住啦：李哥 的外号是李圣',
  )
  assert.equal(
    formatMemoryCommandReply({ ok: true, person: { card: '李哥' } }, { kind: 'gameId', value: 'AltA#2002' }),
    '好，记住啦：李哥 的游戏ID是 AltA#2002',
  )
  assert.match(formatMemoryCommandReply({ ok: true, person: { card: '李哥' }, already: true }, { kind: 'alias' }), /记着/)
  assert.match(
    formatMemoryCommandReply({ ok: false, reason: 'ambiguous', candidates: [{ card: '甲' }, { card: '乙' }] }, { kind: 'alias' }),
    /「甲」、「乙」.*哪个/,
  )
  assert.match(formatMemoryCommandReply({ ok: false, reason: 'not-found' }, { kind: 'alias' }), /@他一下/)
  assert.match(formatMemoryCommandReply({ ok: false, reason: 'invalid' }, { kind: 'alias' }), /记不下/)
  assert.match(formatMemoryCommandReply({ ok: false, reason: 'write-failed' }, { kind: 'alias' }), /问题/)
  assert.equal(MEMORY_OWNER_ONLY_REPLY, '这个只有妈咪能记呀')
})
