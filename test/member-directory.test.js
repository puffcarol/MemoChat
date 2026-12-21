import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemberDirectory, gameIdentity, gameShortName, mergeMembers, findMemberMentions, findMembers, identityAnswer, qqNumber, resolveMember } from '../lib/model/member-directory.js'
test('game tags provide exact full and short aliases, with case insensitive lookup', () => {
  assert.deepEqual(gameIdentity('已圆寂☠️Bwiang#5599 群友乙'), {gameId:'Bwiang#5599',shortName:'Bwiang',inferred:true})
  assert.equal(gameIdentity('没有游戏名'), null)
  const members=mergeMembers([], [{user_id:123,card:'22 mogeko#1234',nickname:'小莫'}])
  assert.equal(findMembers(members,'MOGEKO')[0].qq,'123')
  assert.equal(findMembers(members,'mogeko#1234')[0].qq,'123')
  assert.equal(findMembers(members,'moge').length,0)
})
test('QQ distinguishes copied names, old aliases survive rename', () => {
  const first=mergeMembers([], [{user_id:123,card:'Bwiang#5599'},{user_id:456,card:'Bwiang#5599'}])
  assert.equal(findMembers(first,'Bwiang').length,2)
  const next=mergeMembers(first,[{user_id:123,card:'改名了'}])
  assert.equal(findMembers(next,'Bwiang').find(x=>x.qq==='123').card,'改名了')
})
test('identity responses vary without losing the card', () => {
  const answers=Array.from({length:5},(_,i)=>identityAnswer('小莫',i))
  assert.equal(new Set(answers).size,5)
  assert.ok(answers.every(x=>x.includes('小莫')))
})

test('member mentions find full-table aliases without matching inside Latin words', () => {
  const members = mergeMembers([], [
    { user_id: 100000005, card: '20 FengG#51470', nickname: 'Frank·Russell·Feng' },
    { user_id: 100000015, card: 'MINAMOTO#51569', nickname: 'ヒロ' },
  ])
  const mentions = findMemberMentions(members, '芋圆你觉得fengg minamoto cp怎么样')
  assert.deepEqual(mentions.map(x => x.qq).sort(), ['100000005', '100000015'])
  // 命中项带上 QQ 名 / 游戏ID，prompt 里能直接说「谁=名片（QQ 名…）」。
  assert.equal(mentions.find(x => x.qq === '100000005').nickname, 'Frank·Russell·Feng')
  assert.equal(mentions.find(x => x.qq === '100000015').gameId, 'MINAMOTO#51569')
  // 唯一后缀：moto → MINAMOTO；前缀仍然不猜。
  assert.equal(findMembers(members, 'moto')[0].qq, '100000015')
  assert.equal(findMemberMentions(members, 'moto')[0].qq, '100000015')
  assert.deepEqual(findMembers(members, 'moge'), [])
  const boundary = mergeMembers([], [{ user_id: 123, card: 'x', nickname: 'Frank' }])
  assert.deepEqual(findMemberMentions(boundary, 'frankly'), [])
  const ambiguous = mergeMembers([], [{ user_id: 1, card: 'AlphaMOTO#1' }, { user_id: 2, card: 'BetaMOTO#2' }])
  assert.deepEqual(findMembers(ambiguous, 'moto'), [])
})

test('manually registered game id survives card refresh without a tag', () => {
  const manual = [{ qq: '100000011', card: '耍公面前刀大关', nickname: 'player b', gameId: 'PlayerB#3003', shortName: 'playerb', inferred: false, aliases: ['k出'] }]
  const next = mergeMembers(manual, [{ user_id: 100000011, card: '耍公面前刀大关' }])
  const person = next.find(x => x.qq === '100000011')
  assert.equal(person.gameId, 'PlayerB#3003')
  assert.equal(person.shortName, 'playerb')
  assert.equal(person.inferred, false)
  assert.equal(findMembers(next, 'playerb')[0].qq, '100000011')
  assert.equal(findMembers(next, 'PlayerB#3003')[0].qq, '100000011')
  // 名片里出现 #数字 时以名片为准（游戏内改名后自动跟上）。
  const tagged = mergeMembers(next, [{ user_id: 100000011, card: 'Neo#1234' }])
  assert.equal(tagged.find(x => x.qq === '100000011').gameId, 'Neo#1234')
})

test('registered teasing aliases accept suffix variants, without guessing unrelated people', () => {
  const members = [{qq:'100000011',card:'耍公面前刀大关',aliases:['k出']},{qq:'100000021',card:'吃奶奶',aliases:['奶雏']}]
  for (const name of ['k出','K÷','k雏']) assert.equal(findMembers(members,name)[0].qq,'100000011')
  for (const name of ['奶出','奶÷','奶雏']) assert.equal(findMembers(members,name)[0].qq,'100000021')
  assert.deepEqual(findMembers(members,'陌生雏'),[])
  assert.deepEqual(findMembers(members,'奶'),[])
})

function seededDirectory(t, members = []) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-qq-relay-memory-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'proj')
  mkdirSync(join(root, '.qq-relay', 'memory'), { recursive: true })
  const path = join(root, '.qq-relay', 'memory', '100.json')
  writeFileSync(path, JSON.stringify({ version: 1, groupId: '100', members, entries: [{ id: 'group', kind: 'core', text: '测试群' }] }, null, 2) + '\n')
  return { directory: createMemberDirectory(() => root), path, root }
}

test('主人教的叫法写进 members，成员刷新后还在（v0.34.45）', (t) => {
  const members = mergeMembers([], [
    { user_id: 201, card: 'PlayerA#1001', nickname: '青天' },
    { user_id: 202, card: '李哥', nickname: '李锺隐' },
  ])
  const { directory, path } = seededDirectory(t, members)

  // 带括号注释的称呼照样对得上人。
  const saved = directory.remember('100', { query: 'PlayerA#1001（亚服AltA#2002）', alias: '阿月' })
  assert.equal(saved.ok, true)
  assert.equal(saved.person.qq, '201')
  assert.deepEqual(saved.person.learnedAliases, ['阿月'])
  // 查人立刻生效（「阿月是谁」）。
  assert.equal(findMembers(directory.read('100'), '阿月')[0].qq, '201')
  // entries 不被顺带改掉。
  const book = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(book.entries.length, 1)
  assert.equal(book.entries[0].id, 'group')
  assert.equal(book.version, 1)

  // 重复教同一条：幂等，不重复写。
  const again = directory.remember('100', { query: '青天', alias: '阿月' })
  assert.equal(again.ok, true)
  assert.equal(again.already, true)

  // 5 分钟后成员刷新（名片改了）——教过的叫法跟着人走，不被抹掉。
  const refreshed = mergeMembers(book.members, [{ user_id: 201, card: '改了名', nickname: '青天' }])
  const person = refreshed.find(item => item.qq === '201')
  assert.equal(person.card, '改了名')
  assert.deepEqual(person.learnedAliases, ['阿月'])
  assert.equal(findMembers(refreshed, '阿月')[0].qq, '201')
})

test('主人教的游戏ID：没有就补上，名片已有 ID 时只记成另一个 ID', (t) => {
  const members = mergeMembers([], [
    { user_id: 201, card: 'PlayerA#1001', nickname: '青天' },
    { user_id: 202, card: '李哥' },
  ])
  const { directory } = seededDirectory(t, members)

  // 名册里没有游戏ID的人：直接补 gameId，名称仍可查。
  const saved = directory.remember('100', { query: '李哥', gameId: 'AltA#2002' })
  assert.equal(saved.ok, true)
  assert.equal(saved.person.gameId, 'AltA#2002')
  assert.equal(saved.person.shortName, 'AltA')
  assert.equal(saved.person.inferred, false)
  assert.deepEqual(saved.person.learnedGameIds, ['AltA#2002'])
  assert.equal(findMembers(directory.read('100'), 'AltA')[0].qq, '202')

  // 名片里已经有 #数字：不覆盖名片那条，只记成「还记着的另一个 ID」。
  const extra = directory.remember('100', { query: '青天', gameId: 'AltA#2002' })
  assert.equal(extra.ok, true)
  assert.equal(extra.person.gameId, 'PlayerA#1001')
  assert.deepEqual(extra.person.learnedGameIds, ['AltA#2002'])
  assert.deepEqual(extra.person.aliases.filter(name => name.includes('#')).sort(), ['AltA#2002', 'PlayerA#1001'])

  // 不像 `名字#数字` 的值拒绝落盘。
  const invalid = directory.remember('100', { query: '青天', gameId: '阿月' })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.reason, 'invalid')
})

test('解析「谁」：括号注释 / 引号 / #数字 / @ 兜底，重名交回去选', () => {
  const members = mergeMembers([], [
    { user_id: 201, card: 'PlayerA#1001' },
    { user_id: 202, card: '李哥' },
    { user_id: 203, card: '重名' },
    { user_id: 204, card: '重名' },
  ])
  assert.equal(resolveMember(members, 'PlayerA#1001（亚服AltA#2002）').person.qq, '201')
  assert.equal(resolveMember(members, '「李哥」').person.qq, '202')
  assert.equal(resolveMember(members, '李哥的').person.qq, '202')
  // 文字对不上时用同一条消息里 @ 的人兜底。
  assert.equal(resolveMember(members, '这个', { atQq: '201' }).person.qq, '201')
  // 重名不猜，交回候选。
  const ambiguous = resolveMember(members, '重名')
  assert.equal(ambiguous.ok, false)
  assert.equal(ambiguous.reason, 'ambiguous')
  assert.equal(ambiguous.candidates.length, 2)
  assert.equal(resolveMember(members, '不存在').reason, 'not-found')
  assert.equal(gameShortName('AltA#2002'), 'AltA')
})

test('解析「谁」：也可以直接写 QQ 号（v0.34.47）', () => {
  const members = mergeMembers([], [
    { user_id: 100000001, card: '群主（芋圆妈咪）' },
    { user_id: 201, card: 'PlayerA#1001' },
  ])
  // 纯数字 / QQ 前缀 / 带括号注释的 QQ 都认。
  assert.equal(resolveMember(members, '100000001').person.qq, '100000001')
  assert.equal(resolveMember(members, 'QQ 100000001').person.qq, '100000001')
  assert.equal(resolveMember(members, 'qq：100000001').person.qq, '100000001')
  assert.equal(resolveMember(members, 'qq号100000001').person.qq, '100000001')
  assert.equal(resolveMember(members, '100000001（群主）').person.qq, '100000001')
  // 不是群成员的数字不会硬塞给谁。
  assert.equal(resolveMember(members, '999999999').reason, 'not-found')
  assert.equal(qqNumber('100000001'), '100000001')
  assert.equal(qqNumber('1234'), '')
  assert.equal(qqNumber('李哥'), '')
})
