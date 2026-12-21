import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChatSummaries } from '../lib/controller/chat-summaries.js'
import { dailyMemorySources, selectMemoryRecall, dayStart, shanghaiDay, summaryPeriod, previousWeek, summaryChunks } from '../lib/model/chat-summaries.js'

function harness(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'qq-summary-'))
  const at = options.now ?? dayStart('2026-11-09') + 16 * 60000
  const prompts = []
  const service = createChatSummaries({ groups: () => [100, 200], rootFor: () => root,
    readRecords: (id, from, to) => (options.records ?? []).filter(r => r.time >= from && r.time <= to && (r.groupId ?? 100) === id),
    generate: async (id, text) => { prompts.push({ id, text }); return options.generate ? options.generate(id, text) : '大家聊了比赛、晚饭和周末安排。' },
    hasDay: options.hasDay,
    prepareGroup: options.prepareGroup,
    now: () => at, logger: { warn() {} },
  })
  t.after(() => { service.stop(); rmSync(root, { recursive: true, force: true }) })
  return { root, service, prompts }
}

test('补录失败阻止生成；补录新素材原路径更新日报及所属周报', async t => {
  let fail = true
  const records = [{ time: dayStart('2026-11-08') + 1000, text: '旧消息' }]
  const { service, prompts } = harness(t, { records, prepareGroup: async () => { if (fail) throw new Error('历史拉取失败') } })
  service.action({ groupId: 100, action: 'generate', kind: 'daily', day: '2026-11-08' })
  await service.idle()
  assert.equal(service.view(100).reports.length, 0)
  assert.match(service.view(100).error, /历史拉取失败/)
  fail = false
  service.action({ groupId: 100, action: 'generate', kind: 'weekly', day: '2026-11-02' })
  await service.idle()
  const before = prompts.length
  records.push({ time: dayStart('2026-11-08') + 2000, text: '离线补回' })
  service.invalidate(100, ['2026-11-08'])
  service.action({ groupId: 100, action: 'generate', kind: 'weekly', day: '2026-11-02' })
  await service.idle()
  assert.equal(prompts.length, before + 2)
  assert.equal(service.view(100).reports.length, 8)
  assert.equal(service.view(100).reports.find(r => r.kind === 'weekly').records, 2)
  assert.match(prompts.at(-2).text, /离线补回/)
})

test('调度先恢复记录，再检查低谷限制；已有报告且今天未结束仍恢复今天记录', async t => {
  const calls = []
  const { service } = harness(t, { now: dayStart('2026-11-09') + 10 * 3600000, prepareGroup: async id => { calls.push(id) } })
  await service.tick()
  assert.deepEqual(calls, [100, 200])
  assert.equal(service.view(100).reports.length, 0)
  assert.equal(service.recoveryFrom(100), dayStart('2026-11-02'))
})

test('长时间离线补回较早日期后，调度重建旧日报及旧周报', async t => {
  const { service } = harness(t)
  service.invalidate(100, ['2026-10-01'])
  await service.tick(); await service.idle()
  assert.ok(service.view(100).reports.some(r => r.day === '2026-10-01' && r.kind === 'daily'))
  for (let i = 0; i < 8; i++) { await service.tick(); await service.idle() }
  assert.ok(service.view(100).reports.some(r => r.day === '2026-09-28' && r.kind === 'weekly'))
})

test('上海自然日与周一边界，不受运行机器时区影响', () => {
  assert.equal(shanghaiDay(Date.parse('2026-11-02T16:00:00Z')), '2026-11-03')
  assert.equal(previousWeek(dayStart('2026-11-09')), '2026-11-02')
  assert.equal(previousWeek(dayStart('2026-11-08')), '2026-10-26')
  assert.equal(summaryPeriod('weekly', '2026-11-02').to, dayStart('2026-11-09'))
  assert.throws(() => summaryPeriod('weekly', '2026-11-03'), /周一/)
  for (const day of ['../a', '2026-02-29', '2026-11-00']) assert.throws(() => dayStart(day))
})

test('日报保存本地，按群隔离；重复补做不再次调用模型', async t => {
  const { root, service, prompts } = harness(t, { records: [{ time: dayStart('2026-11-08') + 1000, text: '比赛如何', nickname: '甲' }] })
  service.action({ groupId: 100, action: 'generate', kind: 'daily', day: '2026-11-08' })
  assert.match(service.view(100).running, /daily/)
  await service.idle()
  assert.equal(prompts.length, 1)
  assert.match(prompts[0].text, /比赛如何/)
  assert.equal(service.view(100).reports[0].text, '大家聊了比赛、晚饭和周末安排。')
  assert.equal(service.view(200).reports.length, 0)
  const file = join(root, '.qq-relay/summaries/100/daily/2026-11-08.md')
  assert.match(readFileSync(file, 'utf8'), /比赛/)
  service.action({ groupId: 100, action: 'generate', kind: 'daily', day: '2026-11-08' })
  await service.idle()
  assert.equal(prompts.length, 1)
  assert.throws(() => service.view(999), /白名单/)
  assert.throws(() => service.action({ groupId: 100, action: 'generate', kind: 'daily', day: '2026-11-09' }), /已经结束/)
})

test('周报先补齐日报，再汇总七天，不修改任何群会话', async t => {
  const { service, prompts } = harness(t, { records: [
    { time: dayStart('2026-11-02') + 2000, text: '讨论排位阵容' },
    { time: dayStart('2026-11-08') + 2000, text: '约周末内战' },
  ] })
  service.action({ groupId: 100, action: 'generate', kind: 'weekly', day: '2026-11-02' })
  await service.idle()
  assert.equal(prompts.length, 3)
  assert.match(prompts.at(-1).text, /一周的变化/)
  assert.match(prompts.at(-1).text, /2026-11-02/)
  assert.match(prompts.at(-1).text, /2026-11-08/)
  assert.equal(service.view(100).reports.length, 8)
  assert.equal(service.view(100).reports.find(r => r.kind === 'weekly').records, 2)
})

test('无聊天不调用模型，开启后自动补近期日报和上一周且不重复', async t => {
  const { service, prompts } = harness(t)
  for (let i = 0; i < 8; i++) { await service.tick(); await service.idle() }
  assert.equal(prompts.length, 0)
  assert.equal(service.view(100).reports.length, 8)
  await service.tick(); await service.idle()
  assert.equal(service.view(100).reports.length, 8)
  service.action({ groupId: 100, action: 'configure', config: { enabled: false, offpeakOnly: true, dailyChars: 900, weeklyChars: 1800 } })
  assert.deepEqual(service.view(100).config, { enabled: false, offpeakOnly: true, dailyChars: 900, weeklyChars: 1800 })
})

test('生成失败不写完成标记；手动重试后可成功，任务不重叠', async t => {
  let first = true
  const { root, service, prompts } = harness(t, { records: [{ time: dayStart('2026-11-08') + 1000, text: '话题' }], generate: async () => {
    if (first) { first = false; throw new Error('暂时不可用') }
    return '恢复后成功归档。'
  } })
  const action = { groupId: 100, action: 'generate', kind: 'daily', day: '2026-11-08' }
  service.action(action)
  assert.throws(() => service.action(action), /正在进行/)
  await service.idle()
  assert.match(service.view(100).error, /暂时不可用/)
  assert.equal(existsSync(join(root, '.qq-relay/summaries/100/daily/2026-11-08.json')), false)
  service.action(action); await service.idle()
  assert.equal(service.view(100).reports.length, 1)
  assert.equal(prompts.length, 2)
})

test('大量聊天分片覆盖开头和结尾，单条超长有标记', async t => {
  const records = Array.from({ length: 30 }, (_, i) => ({ time: dayStart('2026-11-08') + i, text: String(i) + '话题'.repeat(900) }))
  const chunks = summaryChunks(records)
  assert.ok(chunks.length > 1)
  assert.match(chunks[0], /0话题/)
  assert.match(chunks.at(-1), /29话题/)
  assert.ok(chunks.every(chunk => chunk.length <= 10000))
  assert.match(summaryChunks([{ time: 1000, text: '字'.repeat(2100) }])[0], /已截断/)
  const { service, prompts } = harness(t, { records })
  service.action({ groupId: 100, action: 'generate', kind: 'daily', day: '2026-11-08' })
  await service.idle()
  assert.ok(prompts.length > 2)
  assert.equal(service.view(100).reports[0].records, 30)
})


test('日报周报明确缺失日志日期，不把缺失资料当作当天没人说话', async t => {
  const { service, prompts } = harness(t, { records: [{ time: dayStart('2026-11-08') + 1000, text: '约内战' }], hasDay: (_id, day) => day === '2026-11-08' })
  service.action({ groupId: 100, action: 'generate', kind: 'weekly', day: '2026-11-02' })
  await service.idle()
  const report = service.view(100).reports.find(item => item.kind === 'weekly')
  assert.deepEqual(report.missingDays, ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07'])
  assert.match(prompts.at(-1).text, /不能据此推断当天无人聊天/)
})


test('摘要输入明确上海时区，超长初稿整体压缩后保留结尾主题', async t => {
  assert.match(summaryChunks([{ time: Date.parse('2026-11-08T23:30:00+08:00'), text: '晚上约内战' }])[0], /2026-11-08T23:30:00\+08:00/)
  let count = 0
  const { service, prompts } = harness(t, { records: [{ time: dayStart('2026-11-08') + 1000, text: '上午补丁，晚上内战' }], generate: async () => ++count === 1 ? '补丁'.repeat(450) + '最后晚上讨论内战' : '讨论了补丁，晚上约了内战。' })
  service.action({ groupId: 100, action: 'generate', kind: 'daily', day: '2026-11-08' })
  await service.idle()
  assert.equal(prompts.length, 2)
  assert.match(prompts[1].text, /最后晚上讨论内战/)
  assert.match(service.view(100).reports[0].text, /晚上约了内战/)
})


test('归档人物索引节省重复字段，重名者仍按不同QQ区分', () => {
  const rows = [{ time: 1000, userId: '100', nickname: '同名', text: '甲说排位' }, { time: 2000, userId: '200', nickname: '同名', text: '乙说内战' }, { time: 3000, userId: '100', nickname: '同名', text: '甲继续说' }]
  const text = summaryChunks(rows)[0]
  const roster = JSON.parse(text.split('\n')[0].slice('人物索引：'.length))
  const messages = text.split('\n').slice(2).map(JSON.parse)
  assert.equal(roster.length, 2)
  assert.deepEqual(roster.map(person => person.qq), ['100', '200'])
  assert.equal(messages[0][1], messages[2][1])
  assert.notEqual(messages[0][1], messages[1][1])
})

for (const [day, blocked] of [['2026-11-06', true], ['2026-11-07', false], ['2026-11-08', false]]) {
  test(`低谷开关：${day} 上午，手动归档遵守开关`, async t => {
    const { service, prompts } = harness(t, { now: dayStart(day) + 10 * 3600000, records: [{ time: dayStart('2026-11-05') + 1000, text: '测试归档' }] })
    service.action({ groupId: 100, action: 'generate', kind: 'daily', day: '2026-11-05' })
    await service.idle()
    assert.equal(prompts.length, blocked ? 0 : 1)
    if (blocked) {
      service.action({ groupId: 100, action: 'configure', config: { offpeakOnly: false } })
      service.action({ groupId: 100, action: 'generate', kind: 'daily', day: '2026-11-05' })
      await service.idle()
      assert.equal(prompts.length, 1)
    }
  })
}

function saveHandoff(root, from, to, text, id = 100) {
  const dir = join(root, '.qq-relay', 'memory', 'handoffs', String(id))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${from}-${to}.json`), JSON.stringify({ from, to, text }))
}

test('日报优先合并四份交接条，一次调用；覆盖的闲聊不重新分片', async t => {
  const start = dayStart('2026-11-08')
  const records = Array.from({ length: 100 }, (_, i) => ({ time: start + i * 600000, text: '闲聊'.repeat(100), userId: 10 }))
  const { root, service, prompts } = harness(t, { records })
  for (let i = 0; i < 4; i++) saveHandoff(root, start + i * 21600000, start + (i + 1) * 21600000, `事件：第${i}段人物近况与内战进展。`)
  service.action({ groupId: 100, action: 'generate', kind: 'daily', day: '2026-11-08' })
  await service.idle()
  assert.equal(prompts.length, 1)
  for (let i = 0; i < 4; i++) assert.match(prompts[0].text, new RegExp(`第${i}段`))
  assert.doesNotMatch(prompts[0].text, /闲聊闲聊/)
  assert.equal(service.view(100).reports[0].sourceHandoffs.length, 4)
  assert.equal(service.view(100).reports[0].uncoveredRecords, 0)
})

test('交接延迟、跨午夜与缺口：只补未覆盖记录，保留约定原话校验', () => {
  const from = dayStart('2026-11-08'), to = from + 86400000
  const rows = [{ time: from + 100, text: '闲聊' }, { time: from + 200, text: '约定周一20点内战', userId: 123 }, { time: to - 100, text: '尾段不能漏' }]
  const note = { from: from - 100, to: from + 1000, text: '事件：跨午夜的交接' }
  const result = dailyMemorySources(rows, [note, note, { from: to, to: to + 1000, text: '明天内容' }, { from: from + 1000, to: from, text: '坏范围' }], { from, to })
  assert.equal(result.handoffs.length, 1)
  assert.deepEqual(result.uncovered, [rows[2]])
  assert.match(result.sources.join(''), /约定周一20点内战/)
  assert.doesNotMatch(result.sources.join(''), /明天内容|坏范围/)
  assert.match(result.sources[0], /\+08:00/)
})

test('有交接条但原始日志缺失仍能生成日报，明确标注缺失', async t => {
  const start = dayStart('2026-11-08')
  const { root, service, prompts } = harness(t, { hasDay: () => false })
  saveHandoff(root, start, start + 86400000, '人物近况：群友乙提到了比赛安排。')
  service.action({ groupId: 100, action: 'generate', kind: 'daily', day: '2026-11-08' }); await service.idle()
  assert.equal(prompts.length, 1)
  assert.equal(service.view(100).reports[0].empty, false)
  assert.deepEqual(service.view(100).reports[0].missingDays, ['2026-11-08'])
})

test('周报复用七份日报一次合并，并带上周待跟进项；不重读原始日志', async t => {
  const { root, service, prompts } = harness(t)
  const dir = join(root, '.qq-relay', 'summaries', '100')
  mkdirSync(join(dir, 'daily'), { recursive: true }); mkdirSync(join(dir, 'weekly'), { recursive: true })
  for (let i = 0; i < 7; i++) {
    const day = new Date(dayStart('2026-11-02') + i * 86400000 + 8 * 3600000).toISOString().slice(0, 10)
    writeFileSync(join(dir, 'daily', day + '.json'), JSON.stringify({ kind: 'daily', day, records: 10, text: `第${i}天：群友乙比赛进展。`, missingDays: [] }))
  }
  writeFileSync(join(dir, 'weekly', '2026-10-26.json'), JSON.stringify({ text: '已经完成的旧事件\n待跟进：群友乙约定参加比赛。' }))
  service.action({ groupId: 100, action: 'generate', kind: 'weekly', day: '2026-11-02' }); await service.idle()
  assert.equal(prompts.length, 1)
  assert.match(prompts[0].text, /第0天.*群友乙/s); assert.match(prompts[0].text, /第6天/)
  assert.match(prompts[0].text, /待跟进：群友乙约定/)
  assert.doesNotMatch(prompts[0].text, /已经完成的旧事件/)
  assert.match(prompts[0].text, /若本周完成则更新状态/)
})

test('明确回忆时按话题检索摘要，普通闲聊不注入，内容有界', () => {
  const reports = [{ kind: 'daily', day: '2026-11-08', text: '群友乙约定周一晚上参加内战。'.repeat(200) }, { kind: 'daily', day: '2026-11-07', text: '完全无关的话题' }]
  assert.equal(selectMemoryRecall(reports, '芋圆你好'), '')
  const note = selectMemoryRecall(reports, '记得群友乙约定的内战吗')
  assert.match(note, /2026-11-08/); assert.doesNotMatch(note, /2026-11-07/)
  assert.ok(note.length <= 1600)
})

test('日报服务检索仅返回本群摘要，不泄漏其他群', async t => {
  const { root, service } = harness(t)
  for (const id of [100, 200]) {
    const folder = join(root, '.qq-relay', 'summaries', String(id), 'daily')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, '2026-11-08.json'), JSON.stringify({ kind: 'daily', day: '2026-11-08', text: id === 100 ? '群友乙约定周一参加内战' : '群友乙约定的其他群私事' }))
  }
  assert.match(service.recall(100, '记得群友乙约定的内战吗'), /周一参加内战/)
  assert.doesNotMatch(service.recall(100, '记得群友乙约定的内战吗'), /其他群私事/)
})

test('机械兜底交接条不当作完整覆盖；明确昨天不会召回其他日期', () => {
  const from = dayStart('2026-11-08'), row = { time: from + 1, text: '必须补读的原始消息' }
  const result = dailyMemorySources([row], [{ from, to: from + 86400000, text: '只保留最后几句的机械摘要', fallback: true }], { from, to: from + 86400000 })
  assert.deepEqual(result.uncovered, [row])
  const reports = [{ kind: 'daily', day: '2026-11-08', text: '群友乙约定内战' }, { kind: 'daily', day: '2026-11-07', text: '群友乙约定内战但日期不同' }]
  const note = selectMemoryRecall(reports, '昨天群友乙约定的内战', 1600, dayStart('2026-11-09'))
  assert.match(note, /2026-11-08/); assert.doesNotMatch(note, /2026-11-07/)
})
