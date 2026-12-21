import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createOwKnowledgeStore, validateOwEntry } from '../lib/model/ow-knowledge.js'
import { createOwRememberTool } from '../lib/controller/ow-tools.js'

const now = Date.parse('2026-10-30T12:00:00Z')
const entry = { id: 'guxue', name: 'Guxue（孤雪）', kind: 'player', aliases: ['雪神', 'Guxue', '孤雪'], summary: '中国守望先锋坦克选手。', sources: ['https://overwatch.huijiwiki.com/wiki/Guxue'] }
function store(t, seeds = []) {
  const dir = mkdtempSync(join(tmpdir(), 'ow-knowledge-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'ow.json')
  return { file, db: createOwKnowledgeStore(file, { now: () => now, seeds }) }
}
test('选手代号持久化并与全称匹配，英文 ID 不命中单词内部', t => {
  const { db, file } = store(t)
  db.save(entry)
  assert.equal(db.lookup('雪神是谁')[0].id, 'guxue')
  assert.equal(db.lookup('GUXUE是谁')[0].id, 'guxue')
  assert.equal(db.lookup('xxguxuexx').length, 0)
  assert.equal(createOwKnowledgeStore(file, { seeds: [], now: () => now }).lookup('孤雪')[0].id, 'guxue')
})
test('相同代号保留多个人物并要求澄清，不把用户消息直接当事实', t => {
  const { db } = store(t)
  db.save(entry)
  db.save({ ...entry, id: 'other', name: 'Other', aliases: ['雪神'] })
  assert.equal(db.lookup('雪神是谁').length, 2)
  assert.match(db.note([{ text: '雪神是谁' }]), /歧义/)
  assert.equal(db.lookup('群友说新外号是大神').length, 0)
})
test('动态问题要求联网，稳定缓存可用，过期必须重新查证', t => {
  const { db, file } = store(t)
  db.save(entry)
  assert.match(db.note([{ text: '雪神是谁' }]), /优先使用缓存/)
  assert.match(db.note([{ text: '雪神现在在哪个队' }]), /必须联网/)
  const dynamicNote = db.note([{ text: '雪神现在在哪个队' }])
  assert.doesNotMatch(dynamicNote, /标明日期/, '资料日期只在被追问时说明，不主动报')
  assert.match(dynamicNote, /不主动报资料截止日期或版本号/)
  assert.match(dynamicNote, /被追问从哪查的，只说网站名/)
  const later = createOwKnowledgeStore(file, { seeds: [], now: () => now + 31 * 86400000 })
  assert.match(later.note([{ text: '孤雪是谁' }]), /过期/)
  assert.equal(db.isQuery('守望先锋选手陌生代号是谁'), true)
  assert.match(db.note([{ text: 'guxue和sunzo谁更厉害' }]), /不要因为缺一条来源就完全拒答/)
  assert.equal(db.note([{ text: '今晚吃什么' }]), '')
})
test('拒绝内网来源、额外字段、超长别名及未来时间', t => {
  for (const invalid of [
    { ...entry, sources: ['http://127.0.0.1/x'] },
    { ...entry, file: 'C:/test' },
    { ...entry, aliases: ['x'.repeat(81)] },
    { ...entry, checkedAt: '2099-01-01T00:00:00Z' },
    { ...entry, sources: ['https://example.com/wiki'] },
  ]) assert.throws(() => validateOwEntry(invalid, now))
  const { db } = store(t)
  assert.throws(() => db.save({ ...entry, summary: '目前效力于某战队' }))
})
test('损坏缓存回退种子，工具只写结构化知识条目', async t => {
  const { file } = store(t)
  writeFileSync(file, '{broken')
  const db = createOwKnowledgeStore(file, { now: () => now, seeds: [{ ...entry, checkedAt: new Date(now).toISOString() }] })
  assert.equal(db.lookup('雪神').length, 1)
  const tool = createOwRememberTool(db)
  assert.equal(tool.name, 'ow_remember')
  assert.equal((await tool.execute(entry)).saved, true)
  await assert.rejects(tool.execute({ ...entry, path: 'other.json' }))
})

test('新增代号合并到原人物而不是丢掉旧别名', t => {
  const { db } = store(t)
  db.save(entry)
  db.save({ ...entry, aliases: ['新代号'] })
  assert.equal(db.lookup('雪神是谁')[0].id, db.lookup('新代号是谁')[0].id)
})
test('QQ 工具权限仅放行合规 OW 条目，拒绝任意路径及伪造日期', async () => {
  const { puffToolDenial } = await import('../lib/model/puff-policy.js')
  assert.equal(puffToolDenial({ name: 'ow_remember', arguments: entry }), undefined)
  assert.ok(puffToolDenial({ name: 'ow_remember', arguments: { ...entry, path: 'C:/x' } }))
  assert.ok(puffToolDenial({ name: 'ow_remember', arguments: { ...entry, checkedAt: '2026-10-01' } }))
  assert.ok(puffToolDenial({ name: 'powershell', arguments: {} }))
})

test('常用社区代号雪神与用户配置的开神都可定位', () => {
  const db = createOwKnowledgeStore(null, { now: () => now })
  assert.equal(db.lookup('雪神是谁')[0]?.id, 'guxue')
  assert.equal(db.isQuery('开神是谁'), true)
  assert.equal(db.lookup('开神是谁')[0]?.id, 'leave')
})

test('超出磁盘缓存读取上限的写入必须拒绝，旧缓存仍可重启读取', t => {
  const { db, file } = store(t)
  db.save(entry)
  const large = { ...entry, summary: '稳'.repeat(1000), aliases: Array.from({ length: 30 }, (_,i) => String(i) + '名'.repeat(77)) }
  let rejected = false
  for (let i=0; i<400; i++) {
    try { db.save({ ...large, id: 'bulk' + i }) } catch { rejected = true; break }
  }
  assert.equal(rejected, true)
  assert.equal(createOwKnowledgeStore(file, { seeds: [], now: () => now }).lookup('Guxue')[0]?.id, 'guxue')
})
test('代词追问沿用最近 OW 上下文，当前战队必须联网', t => {
  const { db } = store(t)
  db.save(entry)
  assert.match(db.note([{ text: '他现在在哪个队' }], [{ text: '雪神是谁' }]), /必须联网/)
})

test('英雄中英文与常用称呼无需 OW 前缀即可触发版本核验', t => {
  const { db } = store(t)
  for (const name of ['黑影', 'Sombra', '麦克雷', 'Cassidy', 'D.Va', '士兵76', '76', '大锤', '毛妹', '和尚', '卢西奥', 'Lúcio', 'Torbjörn', '飞天猫', 'Jetpack Cat', '血律', 'Doctrine']) {
    assert.equal(db.isQuery(`这个版本${name}做了什么改动`), true, name)
    assert.match(db.note([{ text: `这个版本${name}做了什么改动` }]), /必须联网/, name)
  }
  assert.match(db.note([{ text: '黑影最近加强了吗' }]), /Sombra/)
  assert.match(db.note([{ text: '麦克雷技能改了什么' }]), /Cassidy/)
})
test('短名、歧义称呼和英文 ID 不误触发日常聊天', t => {
  const { db } = store(t)
  for (const text of ['今天真美', '买猪肉', '这个球真圆', '房间回声很大', '你是天使', 'animated', 'sombraces']) assert.equal(db.isQuery(text), false, text)
  for (const text of ['猪这个版本加强了吗', '球的技能改了什么', '小美有什么改动']) assert.equal(db.isQuery(text), true, text)
})

test('官网快照全部英雄的中文名和英文名都可用于版本问题', async t => {
  const { HERO_NAMES } = await import('../lib/model/ow-heroes.js')
  const { db } = store(t)
  assert.equal(HERO_NAMES.length, 54)
  for (const hero of HERO_NAMES) {
    for (const name of [hero.name, hero.english]) assert.equal(db.isQuery(`这个版本${name}改动了什么`), true, name)
  }
})

test('英雄写入缓存后仍保留歧义名称保护', t => {
  const { db } = store(t)
  for (const [id, name, english] of [['mei', '美', 'Mei'], ['mercy', '天使', 'Mercy'], ['echo', '回声', 'Echo']]) {
    db.save({ id, name, kind: 'hero', aliases: [name, english], summary: '守望先锋英雄。', sources: [`https://ow.blizzard.cn/heroes/${id}/`] })
  }
  for (const text of ['今天真美', '你是天使', '房间回声很大']) {
    assert.equal(db.isQuery(text), false, text)
    assert.equal(db.note([{ text }]), '', text)
  }
  assert.equal(db.isQuery('美这个版本改了什么'), true)
})

test('外号只有写入带来源的新鲜记录后才解除回发拦截', t => {
  const { db, file } = store(t)
  assert.equal(db.unverifiedAlias('泡神'), true)
  db.save({ ...entry, aliases: ['泡神'] })
  assert.equal(db.unverifiedAlias('泡神'), false)
  const later = createOwKnowledgeStore(file, { seeds: [], now: () => now + 31 * 86400000 })
  assert.equal(later.unverifiedAlias('泡神'), true)
  assert.equal(db.unverifiedAlias('群友普通名字'), false)
})

test('用户指定的四组职业圈称呼全部可查，保留出处与歧义', () => {
  const db = createOwKnowledgeStore(null, { now: () => now })
  for (const [alias, id] of [['泡神', 'yjjpp'], ['炮炮', 'yjjpp'], ['YJJPP', 'yjjpp'], ['何浩佳', 'yjjpp'], ['开神', 'leave'], ['屁王', 'jinanpiwang'], ['PVA', 'jinanpiwang'], ['济南屁王', 'jinanpiwang'], ['猪皇', 'dadingge'], ['大丁哥', 'dadingge']]) {
    assert.equal(db.lookup(alias)[0]?.id, id, alias)
    assert.equal(db.unverifiedAlias(alias), false, alias)
  }
  const note = db.note([{ text: '泡神是谁，开神又是谁' }])
  assert.match(note, /用户提供/)
  assert.match(note, /何浩佳/)
  assert.match(note, /谐音/)
  assert.match(note, /并非.*稳定|不是.*固定/)
  assert.match(note, /歧义/)
})
