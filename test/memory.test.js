/**
 * 群记忆单测（node:test，零依赖）：路径、归一化、缓存与失败兜底。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  GROUP_MEMORY_MAX_CHARS,
  createGroupMemoryReader,
  groupMemoryPath,
  normalizeGroupMemory,
} from '../lib/model/memory.js'

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-qq-relay-memory-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('memory：路径在 .qq-relay/memory/<群号>.md', () => {
  const path = groupMemoryPath('/ws/project', 200000001)
  assert.equal(path, join('/ws/project', '.qq-relay', 'memory', '200000001.md'))
})

test('memory：归一化去标题与空行、折成一段、超长截断', () => {
  assert.equal(normalizeGroupMemory('# 标题\n\n第一行\n第二行\n'), '第一行 第二行')
  assert.equal(normalizeGroupMemory('   \n\n'), '')
  assert.equal(normalizeGroupMemory(null), '')
  const long = '甲'.repeat(GROUP_MEMORY_MAX_CHARS + 10)
  const out = normalizeGroupMemory(long)
  assert.equal(out.length, GROUP_MEMORY_MAX_CHARS + 1)
  assert.ok(out.endsWith('…'))
  assert.equal(normalizeGroupMemory('一二三四五', 3), '一二三…')
})

test('memory：读取器按 mtime/size 缓存，文件改动后立即更新', (t) => {
  const project = tempDir(t)
  const reader = createGroupMemoryReader({ projectDirFor: () => project })
  assert.equal(reader.noteFor(100), '')
  const dir = join(project, '.qq-relay', 'memory')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, '100.md')
  writeFileSync(file, '第一版：安=好舒服啊\n', 'utf8')
  assert.equal(reader.noteFor(100), '第一版：安=好舒服啊')
  writeFileSync(file, '第二版：天谴子=苦呀西\n', 'utf8')
  assert.equal(reader.noteFor(100), '第二版：天谴子=苦呀西')
  rmSync(file)
  assert.equal(reader.noteFor(100), '')
})

test('memory：项目目录无法解析或读取失败时返回空串', () => {
  const noProject = createGroupMemoryReader({ projectDirFor: () => '' })
  assert.equal(noProject.noteFor(1), '')
  const throwing = createGroupMemoryReader({
    projectDirFor: () => {
      throw new Error('boom')
    },
  })
  assert.equal(throwing.noteFor(1), '')
})

test('memory：按发言人和别名检索，保留歧义候选与群隔离', t => {
  const project = tempDir(t)
  const dir = join(project, '.qq-relay', 'memory')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, '100.entries.json')
  const entries = [
    { id: 'base', kind: 'core', text: '本群聊守望' },
    { id: 'a', kind: 'person', subjects: ['1'], aliases: ['bw'], text: 'bw 最近练安娜' },
    { id: 'b', kind: 'person', subjects: ['2'], aliases: ['bw'], text: '另一个 bw 练源氏' },
    { id: 'c', kind: 'person', subjects: ['3'], aliases: ['Leave'], text: '无关人物资料' },
    { id: 'event', kind: 'event', keywords: ['内战'], text: '周末内战待确认', checkedAt: '2026-10-31' },
    { id: 'hero-a', kind: 'fact', subjects: ['1'], keywords: ['玩什么'], text: '甲的英雄池是安娜' },
    { id: 'hero-c', kind: 'fact', subjects: ['3'], keywords: ['玩什么'], text: '无关英雄池是黑影' },
    { id: 'old-name', kind: 'event', text: '有人曾改名芋圆' },
  ]
  writeFileSync(file, JSON.stringify({ version: 1, entries }))
  const reader = createGroupMemoryReader({ projectDirFor: () => project })
  assert.equal(reader.retrieveFor(200, [{text: 'bw'}]), '')
  const found = reader.retrieveFor(100, [{ userId: '4', text: 'bw 玩什么' }])
  assert.match(found, /bw 最近练安娜/)
  assert.match(found, /另一个 bw/)
  assert.doesNotMatch(found, /无关人物/)
  assert.match(found, /甲的英雄池/)
  assert.doesNotMatch(found, /无关英雄池/)
  assert.doesNotMatch(reader.retrieveFor(100, [{text:'芋圆在吗'}]), /曾改名/)
  assert.match(reader.retrieveFor(100, [{userId: '1', text: '我玩什么'}]), /练安娜/)
  assert.doesNotMatch(reader.retrieveFor(100, [{text: 'believe me'}]), /无关人物/)
  assert.match(reader.retrieveFor(100, [{text: '周末内战呢'}]), /2026-10-31/)
  assert.doesNotMatch(reader.retrieveFor(100, []), /练安娜/)
  writeFileSync(file, JSON.stringify({version: 1, entries: [{id:'base',kind:'core',text:'背景更新完成'}]}))
  assert.match(reader.retrieveFor(100, []), /背景更新完成/)
})

test('memory：名册成员被点到时现生成资料，已有条目优先不重复', t => {
  const project = tempDir(t)
  const dir = join(project, '.qq-relay', 'memory')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '100.entries.json'), JSON.stringify({ version: 1, entries: [
    { id: 'person-9', kind: 'person', subjects: ['9'], aliases: ['老条目'], text: '老条目：名片为老条目' },
  ] }))
  const members = [
    { qq: '9', card: '老条目', nickname: '老九', aliases: ['老条目'] },
    { qq: '10', card: '新来的', nickname: 'Newbie', gameId: 'Newbie#5123', aliases: ['新来的', 'Newbie'] },
  ]
  const reader = createGroupMemoryReader({ projectDirFor: () => project, membersFor: () => members })
  const hit = reader.retrieveFor(100, [{ userId: '5', text: 'Newbie 是谁' }])
  assert.match(hit, /群成员「新来的」/)
  assert.match(hit, /QQ 名「Newbie」/)
  assert.match(hit, /Newbie#5123/)
  // 已经有人物条目的 QQ 不再生成第二条，免得两种说法打架。
  const kept = reader.retrieveFor(100, [{ userId: '5', text: '老条目 是谁' }])
  assert.match(kept, /老条目：名片为老条目/)
  assert.doesNotMatch(kept, /群成员「老条目」/)
})

test('memory：完整原文保留尾部资料，损坏的结构化文件回退旧记忆', t => {
  const project = tempDir(t)
  const dir = join(project, '.qq-relay', 'memory')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir,'100.md'), '甲'.repeat(2700) + '\n尾部：bw=安娜玩家')
  writeFileSync(join(dir,'100.entries.json'), '{broken')
  const reader = createGroupMemoryReader({projectDirFor: () => project})
  assert.match(reader.rawFor(100), /安娜玩家/)
  assert.match(reader.retrieveFor(100, [{text:'bw'}]), /安娜玩家/)
  assert.ok(Array.from(reader.retrieveFor(100, [{text:'bw'}])).length <= 1200)
})


test('memory：检索结果保留资料所属QQ，避免把目标认成说话人', t => {
  const project = tempDir(t)
  const dir = join(project, '.qq-relay', 'memory')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '100.json'), JSON.stringify({ version: 1, entries: [
    { id: 'bw', kind: 'person', subjects: ['100000002'], aliases: ['bw'], text: '群友乙喜欢研究斩仇' },
  ] }))
  const reader = createGroupMemoryReader({ projectDirFor: () => project })
  const rows = reader.retrieveFor(100, [{ userId: '100000014', text: '安慰bw' }]).split('\n').map(JSON.parse)
  assert.deepEqual(rows[0].subjects, ['100000002'])
})

test('memory：超期历史观察不因发言人自动注入，只在话题明确命中时按需召回；新鲜观察冷却内不重复', t => {
  const project = tempDir(t)
  const dir = join(project, '.qq-relay', 'memory')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '100.json'), JSON.stringify({ version: 1, entries: [
    { id: 'person-100000027', kind: 'person', subjects: ['100000027'], aliases: ['青天', '月猪'], text: '青天：别名青天、月猪；性别：男', checkedAt: '2026-10-31' },
    { id: 'observation-100000027', kind: 'person', subjects: ['100000027'], aliases: ['青天', '月猪'], text: '历史群聊观察（用于理解语境）：青天/月猪（QQ 100000027，爱连发“又是早八”，性别：男）', checkedAt: '2026-10-31' },
    { id: 'observation-123', kind: 'person', subjects: ['123'], aliases: ['小王'], text: '历史群聊观察（用于理解语境）：小王（QQ 123，最近在练源氏，性别：男）', checkedAt: '2026-12-18' },
  ] }))
  const reader = createGroupMemoryReader({ projectDirFor: () => project })
  const nowMs = Date.parse('2026-12-19T20:00:00+08:00')

  // 超期观察：普通聊天只保留身份条目，不再自动带出旧梗“又是早八”
  const ordinary = reader.retrieveFor(100, [{ userId: '100000027', text: '今晚打排位吗' }], { now: nowMs })
  assert.match(ordinary, /青天：别名青天/)
  assert.doesNotMatch(ordinary, /又是早八/)

  // 超期观察：对方自己提到“早八”时可以按需召回
  const onTopic = reader.retrieveFor(100, [{ userId: '100000027', text: '明天又要早八了好困' }], { now: nowMs })
  assert.match(onTopic, /又是早八/)

  // 新鲜观察：首次可注入，2 小时冷却内普通聊天不再重复注入
  const firstFresh = reader.retrieveFor(100, [{ userId: '123', text: '今天好累' }], { now: nowMs })
  assert.match(firstFresh, /最近在练源氏/)
  const secondFresh = reader.retrieveFor(100, [{ userId: '123', text: '晚上吃啥' }], { now: nowMs + 10 * 60 * 1000 })
  assert.doesNotMatch(secondFresh, /最近在练源氏/)
  const afterCooldown = reader.retrieveFor(100, [{ userId: '123', text: '又来了' }], { now: nowMs + 2 * 60 * 60 * 1000 + 1000 })
  assert.match(afterCooldown, /最近在练源氏/)
})
