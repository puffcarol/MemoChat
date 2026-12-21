/**
 * 群友抽签单测（node:test，零依赖）：触发解析、语料过滤、按字数抽取、成员点名、语料读写。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  appendQuote,
  findBestPlayer,
  formatWhoAnswer,
  isSelfWhoQuestion,
  isBotWhoQuestion,
  isWhoBestQuestion,
  isWhoQuestion,
  normalizeQuote,
  parseLottery,
  pickQuote,
  parseBots,
  parseBotNames,
  parseAliases,
  parseBlocks,
  parseIntros,
  parsePeople,
  parseReplies,
  stripBotAddress,
  parseNicknames,
  quotesPath,
  readQuotes,
  selfIdentityAnswer,
  whoBestSubject,
  lookupPerson,
  whoIntroAnswer,
  whoSubject,
} from '../lib/model/lottery.js'

test('lottery：什么 / 什么N 的触发解析（v0.34.12 去掉谁）', () => {
  assert.equal(parseLottery('谁'), null)
  assert.equal(parseLottery('@泡芙 谁？'), null)
  assert.equal(parseLottery('who'), null)
  assert.equal(parseLottery('什么').length, 0)
  assert.equal(parseLottery('什么7').length, 7)
  assert.equal(parseLottery('什么 7').length, 7)
  assert.equal(parseLottery('what12').length, 12)
  assert.equal(parseLottery('什么99'), null)
  assert.equal(parseLottery('谁的'), null)
  assert.equal(parseLottery('今天吃什么'), null)
})

test('lottery：谁-问句判定（v0.30.0）', () => {
  // 问「某人是谁」：句尾是「谁 / 哪位」、有问号、或句尾疑问语气词。
  assert.equal(isWhoQuestion('谁啊'), true)
  assert.equal(isWhoQuestion('谁'), true)
  assert.equal(isWhoQuestion('这是谁'), true)
  assert.equal(isWhoQuestion('这谁呀？'), true)
  assert.equal(isWhoQuestion('请问这是哪位'), true)
  assert.equal(isWhoQuestion('谁说的'), true)
  assert.equal(isWhoQuestion('谁做的'), true)
  assert.equal(isWhoQuestion('@群友乙 这是谁啊'), true)
  assert.equal(isWhoQuestion('刚才那个是谁呢'), true)
  // 「谁知道 / 谁会 / 谁有 / 谁在」不是问「某个人是谁」，回「是某某」没意义。
  assert.equal(isWhoQuestion('谁知道这个怎么弄？'), false)
  assert.equal(isWhoQuestion('谁知道呢'), false)
  assert.equal(isWhoQuestion('谁会修电脑吗'), false)
  assert.equal(isWhoQuestion('谁有充电器？'), false)
  assert.equal(isWhoQuestion('谁在啊'), false)
  assert.equal(isWhoQuestion('谁信啊'), false)
  assert.equal(isWhoQuestion('这是谁的手机'), false)
  assert.equal(isWhoQuestion('今天吃什么'), false)
  assert.equal(isWhoQuestion(''), false)
  assert.equal(isWhoQuestion('谁'.repeat(81)), false)
})

test('lottery：谁-问句回答文本（v0.30.0 去掉书名号）', () => {
  assert.equal(formatWhoAnswer('张三'), '是张三')
  assert.equal(formatWhoAnswer(' 已圆寂☠️ Bwiang#5599 群友乙 '), '是已圆寂☠️ Bwiang#5599 群友乙')
  assert.equal(formatWhoAnswer(''), '')
  assert.equal(formatWhoAnswer(null), '')
})

test('lottery：喊人前缀不挡查人（v0.33.1）', () => {
  assert.equal(stripBotAddress('芋圆 李哥是谁'), '李哥是谁')
  assert.equal(stripBotAddress('@芋圆 李哥是谁'), '李哥是谁')
  assert.equal(stripBotAddress('芋圆李哥是谁'), '李哥是谁')
  assert.equal(stripBotAddress('李哥是谁'), '李哥是谁')
  assert.equal(stripBotAddress('群主是谁'), '群主是谁')
  assert.equal(stripBotAddress('芋圆 你是谁'), '你是谁')
  assert.equal(whoSubject(stripBotAddress('芋圆 李哥是谁')), '李哥')
})

test('lottery：你是谁 → 回 bot 自己的名字（v0.32.9）', () => {
  assert.equal(isBotWhoQuestion('你是谁'), true)
  assert.equal(isBotWhoQuestion('你谁啊'), true)
  assert.equal(isBotWhoQuestion('你是哪位'), true)
  assert.equal(isBotWhoQuestion('你叫什么'), true)
  assert.equal(isBotWhoQuestion('你是谁啊？'), true)
  assert.equal(isBotWhoQuestion('这是谁'), false)
  assert.equal(isBotWhoQuestion('谁啊'), false)
  assert.equal(isBotWhoQuestion('李哥是谁'), false)
  assert.equal(isBotWhoQuestion(''), false)
})

test('lottery：我是谁 / 谁玩 X 最厉害（v0.32.0）', () => {
  // 我是谁 → 回提问者自己的名字
  assert.equal(isSelfWhoQuestion('我是谁'), true)
  assert.equal(isSelfWhoQuestion('我是谁？'), true)
  assert.equal(isSelfWhoQuestion('你知道我是谁吗'), true)
  assert.equal(isSelfWhoQuestion('猜猜我是谁'), true)
  assert.equal(isSelfWhoQuestion('我叫什么'), true)
  assert.equal(isSelfWhoQuestion('这是谁'), false)
  assert.equal(isSelfWhoQuestion('他爸是谁'), false)

  // 谁玩 X 最厉害
  assert.equal(isWhoBestQuestion('谁玩雾子最厉害'), true)
  assert.equal(isWhoBestQuestion('谁最会玩源氏'), true)
  assert.equal(isWhoBestQuestion('谁会玩瓦'), true)
  assert.equal(isWhoBestQuestion('谁擅长斩仇'), true)
  assert.equal(isWhoBestQuestion('这是谁'), false)
  assert.equal(isWhoBestQuestion('谁啊'), false)

  assert.equal(whoBestSubject('谁玩雾子最厉害'), '雾子')
  assert.equal(whoBestSubject('谁最会玩源氏'), '源氏')
  assert.equal(whoBestSubject('谁会玩瓦'), '瓦')
  assert.equal(whoBestSubject('谁玩雾子最厉害？'), '雾子')
  assert.equal(whoBestSubject('这是谁'), '')

  // 群记忆里的「玩什么：名字=英雄」
  const memory = '本群聊 OW。玩什么：菈菈=雾子、源氏；安=斩仇；'
  assert.equal(findBestPlayer(memory, '雾子'), '菈菈')
  assert.equal(findBestPlayer(memory, '源氏'), '菈菈')
  assert.equal(findBestPlayer(memory, '斩仇'), '安')
  assert.equal(findBestPlayer(memory, '黑百合'), '')
  assert.equal(findBestPlayer('没有这行', '雾子'), '')
  assert.equal(findBestPlayer(memory, ''), '')
})

test('lottery：「我是谁」最多说 2 条，优先绰号 / 游戏ID / 群名片（v0.34.46）', () => {
  const person = {
    nicknames: ['阿青', '轮子', '月🐷'],
    gameIds: ['PlayerA#1001'],
    card: 'PlayerA#1001（亚服AltA#2002）',
  }
  // random=0 挑第一个绰号；variant 0 用第一种说法。
  assert.equal(
    selfIdentityAnswer(person, { random: () => 0, variant: 0 }),
    '你是阿青呀，游戏ID是 PlayerA#1001',
  )
  // 多个绰号随机挑（这里挑到最后一个），说法也跟着换。
  const rolled = selfIdentityAnswer(person, { random: () => 0.99, variant: 1 })
  assert.ok(rolled.includes('月🐷'), rolled)
  assert.equal(rolled.includes('阿青') || rolled.includes('轮子'), false, rolled)
  // 只挑 2 条：有绰号 + 游戏ID 时不再报群名片；也不会把 3 个绰号全倒出来。
  for (let v = 0; v < 12; v += 1) {
    const text = selfIdentityAnswer(person, { random: () => 0, variant: v })
    assert.equal(text.includes('亚服AltA#2002'), false, text)
    const hits = ['阿青', '轮子', '月🐷'].filter(name => text.includes(name))
    assert.ok(hits.length <= 1, text)
  }
  // 没有游戏ID时才轮到群名片。
  assert.equal(
    selfIdentityAnswer({ nicknames: ['k神'], gameIds: [], card: '耍公面前刀大关' }, { random: () => 0, variant: 0 }),
    '你是k神呀，群名片是「耍公面前刀大关」',
  )
  // 只有群名片 / 绰号与名片相同 / 什么都没有。
  assert.equal(selfIdentityAnswer({ card: '名片乙' }, { random: () => 0, variant: 0 }), '你是名片乙呀')
  assert.equal(selfIdentityAnswer({ nicknames: ['群友乙'], card: '群友乙' }, { random: () => 0, variant: 0 }), '你是群友乙呀')
  assert.equal(selfIdentityAnswer({}, {}), '')
  // 连着问不会每次同一句。
  const forms = new Set(Array.from({ length: 6 }, (_, v) => selfIdentityAnswer({ nicknames: ['青天'], gameIds: ['青天#5339'] }, { random: () => 0, variant: v })))
  assert.equal(forms.size, 6)
})

test('lottery：语料过滤链接、占位、超长与纯符号', () => {
  assert.equal(normalizeQuote('https://example.com'), '')
  assert.equal(normalizeQuote('[图片:abc.jpg]'), '')
  assert.equal(normalizeQuote('短'), '')
  assert.equal(normalizeQuote('？'), '')
  assert.equal(normalizeQuote('这拉玛不是你们队友里最不出的那个吗'), '这拉玛不是你们队友里最不出的那个吗')
})

test('lottery：什么N 只抽正好 N 个字的整句', () => {
  const pool = ['一二三四五', '一二三四五六七', 'abcdefg', 'ok']
  const picked = pickQuote(pool, { length: 7 })
  assert.ok(picked === '一二三四五六七' || picked === 'abcdefg')
  assert.equal(pickQuote([], { length: 7 }), '')
  assert.equal(pickQuote(['x'], { length: 7 }), '')
})

test('lottery：人物表 + 「XX 是谁」查人（v0.32.5）', () => {
  const memory = '介绍。人物：100000001=失控的主子☠️ Bwiang#5599 群友乙|群主、bwiang；100000007=李锺隐#5801|李哥、李锺隐；100000021=25 不哭不哭吃奶奶#5180|奶奶、吃奶奶；'
  assert.equal(lookupPerson(memory, '李哥').card, '李锺隐#5801')
  assert.equal(lookupPerson(memory, 'bwiang').qq, '100000001')
  assert.equal(lookupPerson(memory, '群主').card, '失控的主子☠️ Bwiang#5599 群友乙')
  assert.equal(lookupPerson(memory, '吃奶奶').card, '25 不哭不哭吃奶奶#5180')
  assert.equal(lookupPerson(memory, '不哭不哭吃奶奶').card, '25 不哭不哭吃奶奶#5180')
  assert.equal(lookupPerson(memory, '张三'), null)
  assert.deepEqual(parseNicknames(memory).get('100000007'), ['李哥', '李锺隐'])

  assert.equal(whoSubject('李哥是谁'), '李哥')
  assert.equal(whoSubject('bwiang是谁'), 'bwiang')
  assert.equal(whoSubject('谁是李哥'), '李哥')
  assert.equal(whoSubject('吃奶奶是谁啊'), '吃奶奶')
  assert.equal(whoSubject('这是谁'), '')
  assert.equal(whoSubject(''), '')
  assert.equal(whoSubject('你知道水母贝菈菈是谁吗 你可以说说你对她的印象吗'), '水母贝菈菈')
  assert.equal(whoSubject('你能告诉我水母贝菈菈是谁吗'), '水母贝菈菈')
  // v0.34.35：把「联网搜 / 查一下」也剥掉，取到的才是人名。
  assert.equal(whoSubject('联网搜卜天才是谁你知道吗？'), '卜天才')
  assert.equal(whoSubject('查一下张三是谁'), '张三')
  assert.equal(whoSubject('网上查查李哥是谁'), '李哥')
})

test('lottery：记忆里的绰号表（v0.32.4）', () => {
  const memory = '群介绍。绰号：100000014=amadeus、yyw；100000013=京子、wk；100000025=mmp；'
  const map = parseNicknames(memory)
  assert.deepEqual(map.get('100000014'), ['amadeus', 'yyw'])
  assert.deepEqual(map.get('100000013'), ['京子', 'wk'])
  assert.deepEqual(map.get('100000025'), ['mmp'])
  assert.equal(map.get('999'), undefined)
  assert.equal(parseNicknames('').size, 0)
  assert.equal(parseNicknames('没有这行').size, 0)
})

test('lottery：记忆里的机器人名单（v0.32.8）', () => {
  const bots = parseBots('介绍。机器人：100000003、100000024；')
  assert.equal(bots.has('100000003'), true)
  assert.equal(bots.has('100000024'), true)
  assert.equal(bots.size, 2)
  assert.equal(parseBots('没有这行').size, 0)
  assert.equal(parseBots('').size, 0)
})

test('lottery：机器人名单不吃后面段落里的 QQ（v0.34.1）', () => {
  // 真实群记忆归一化后是一行：「机器人：」后面紧跟「群内称呼 / 本群是 / 常说话的人」，
  // 旧实现把这些段落里的 QQ（吃奶奶、耍公、群友乙…）全当成机器人，导致他们的消息被
  // 「每群 10 分钟只理一次其他 bot」吞掉。
  const memory = '机器人：100000003=洛月纹；100000024=示例机器人A、示例机器人B、李白；100000019=李鱼；'
    + ' 李鱼（QQ 100000019）是新来的其他bot。 '
    + '群内称呼：k出、k÷、k雏都是耍公（QQ 100000011）；奶出、奶÷、奶雏都是吃奶奶（QQ 100000021）。 '
    + '本群是游戏交流群（200000001，约365人）。 '
    + '常说话的人：耍公（QQ 100000011）、天谴子（QQ 100000018）、菈菈（QQ 100000023）。 '
    + '人物：100000001=群主、100000002=群友乙；'
  const bots = parseBots(memory)
  assert.deepEqual([...bots].sort(), ['100000003', '100000019', '100000024'])
  assert.equal(bots.has('100000021'), false, '吃奶奶不是机器人')
  assert.equal(bots.has('100000011'), false, '耍公不是机器人')
  assert.equal(bots.has('100000001'), false, '主人不在机器人名单里')

  const names = parseBotNames(memory)
  assert.deepEqual(names, ['洛月纹', '示例机器人A', '示例机器人B', '李白', '李鱼'])
  assert.equal(names.includes('校队'), false)
  assert.equal(names.includes('CS'), false)
})

test('lottery：外号表（不在群里的人，v0.34.2）', () => {
  const memory = '外号：雪神=职业选手 GUXUE（OW 坦克，比赛选手）；雪饼=零食；'
    + '玩什么：菈菈=雾子；'
  const aliases = parseAliases(memory)
  assert.equal(aliases.get('雪神'), '职业选手 GUXUE（OW 坦克，比赛选手）')
  assert.equal(aliases.get('雪饼'), '零食')
  assert.equal(aliases.get('菈菈'), undefined, '不会吃到下一段的内容')
  assert.equal(parseAliases('').size, 0)
  assert.equal(parseAliases('没有这行').size, 0)
})

test('lottery：记忆里的拉黑名单（v0.33.2）', () => {
  const memory = '介绍。拉黑：12345678、87654321；机器人：100000003；玩什么：甲=乙；'
  const blocks = parseBlocks(memory)
  assert.equal(blocks.has('12345678'), true)
  assert.equal(blocks.has('87654321'), true)
  assert.equal(blocks.size, 2)
  assert.equal(blocks.has('100000003'), false, '不会吃到下一段的 QQ')
  assert.equal(parseBlocks('拉黑：').size, 0)
  assert.equal(parseBlocks('没有这行').size, 0)
})

test('lottery：指定回复（v0.33.3）', () => {
  const memory = '回谁：100000025=是拔刀能留住哥哥吗，大家都叫你mmp；拉黑：'
  assert.equal(parseReplies(memory).get('100000025'), '是拔刀能留住哥哥吗，大家都叫你mmp')
  assert.equal(parseReplies('没有这行').size, 0)
})

test('lottery：「介绍」表 + 带介绍的是谁回答（v0.34.29 / v0.34.30 换开场）', () => {
  const memory = '人物：100000002=已圆寂☠️Bwiang#5599 群友乙|安、群友乙、bw、ow魔教教主；'
    + '介绍：100000002=群友乙|打ow都打着魔了；100000007=李哥|全群最大梗源；'
    + '玩什么：菈菈=雾子；'
  const intros = parseIntros(memory)
  assert.equal(intros.size, 2)
  assert.deepEqual(intros.get('100000002'), { name: '群友乙', text: '打ow都打着魔了' })
  // 问的名字和称呼不同：说清「谁是谁」，并且带一个装饰收尾
  const first = whoIntroAnswer('魔教教主', '群友乙', '打ow都打着魔了', 0)
  assert.ok(first.includes('魔教教主') && first.includes('群友乙'), first)
  assert.ok(/[🥰✨🌷🫧🧸🍰🫶🥺]$/u.test(first), first)
  // 同一个问题的第二、三次回答换开场、换装饰，不会句句「我知道呀」
  const second = whoIntroAnswer('魔教教主', '群友乙', '打ow都打着魔了', 1)
  const third = whoIntroAnswer('魔教教主', '群友乙', '打ow都打着魔了', 2)
  assert.ok(second.startsWith('这不就是群友乙嘛！'), second)
  assert.ok(third.startsWith('你说魔教教主啊，群友乙呀！'), third)
  assert.notEqual(first, second)
  assert.notEqual(second, third)
  // 五种开场循环，且不再用「我知道呀」这种一句到底的开头
  const heads = [0, 1, 2, 3, 4].map((i) => whoIntroAnswer('魔教教主', '群友乙', '打ow都打着魔了', i).split('！')[0])
  assert.equal(new Set(heads).size, 5, heads.join(' / '))
  assert.ok(heads.every((head) => !head.includes('我知道呀')), heads.join(' / '))
  // 问的就是称呼本身：不写「李哥是李哥」
  assert.ok(whoIntroAnswer('李哥', '李哥', '全群最大梗源', 3).startsWith('李哥本人呀！'), whoIntroAnswer('李哥', '李哥', '全群最大梗源', 3))
  // 第 5 种不加装饰，用句号收尾
  const plain = whoIntroAnswer('李哥', '李哥', '全群最大梗源。', 4)
  assert.equal(plain, '问对人了，李哥！全群最大梗源。')
  // 只加一个装饰、不出现表情包标记
  assert.ok(!plain.includes('[表情') && !plain.includes('[[表情包'))
  // 「介绍」不会串到人物 / 外号里
  assert.equal(parsePeople(memory).length, 1)
  assert.equal(parseAliases(memory).size, 0)
  assert.equal(parseIntros('没有这行').size, 0)
  assert.equal(parseIntros('介绍：不是QQ=名字|话；').size, 0)
})

test('lottery：语料落盘与读回（临时目录）', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-qq-relay-lottery-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.deepEqual(readQuotes(dir, 100), [])
  assert.equal(appendQuote(dir, 100, '这拉玛不是你们队友里最不出的那个吗'), true)
  assert.equal(appendQuote(dir, 100, '短'), false)
  assert.equal(readQuotes(dir, 100).length, 1)
  assert.ok(quotesPath(dir, 100).endsWith('100.txt'))
})
