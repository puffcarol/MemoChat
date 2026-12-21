import { isDeepSeekPeakHour } from '../model/usage.js'
/** 每群独立的日报/周报归档，只写本地文件。 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dailyMemorySources, selectMemoryRecall, dayStart, previousWeek, shanghaiDay, shiftDay, summaryChunks, summaryConfig, summaryPeriod, summaryPrompt } from '../model/chat-summaries.js'
import { sanitizeHandoff } from '../model/session-rotate.js'

export function createChatSummaries({ groups, rootFor, readRecords, generate, hasDay = null, prepareGroup = null, now = Date.now, logger = console }) {
  const running = new Map()
  const errors = new Map()
  const retryAt = new Map()
  let timer = null
  let stopped = false
  let scanning = false
  let chain = Promise.resolve()
  const dir = id => join(rootFor(id), '.qq-relay', 'summaries', String(id))
  function requireGroup(raw) {
    const id = Number(raw)
    if (!Number.isInteger(id) || !groups().map(Number).includes(id)) throw new Error('群号不在白名单')
    return id
  }
  const read = file => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } }
  function write(file, data) {
    mkdirSync(join(file, '..'), { recursive: true })
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
  }
  const configFor = id => summaryConfig(read(join(dir(id), 'config.json')))
  const reportFile = (id, kind, day) => join(dir(id), kind, day + '.json')
  const dirtyFile = id => join(dir(id), 'invalidated.json')
  const dirtyKey = (kind, day) => kind + ':' + day
  function invalidate(id, days) {
    requireGroup(id)
    if (!days.length) return
    const dirty = read(dirtyFile(id)) ?? {}
    for (const day of days) {
      const week = previousWeek(dayStart(day) + 7 * 86400000)
      for (const key of [dirtyKey('daily', day), dirtyKey('weekly', week)]) dirty[key] = (dirty[key] ?? 0) + 1
    }
    write(dirtyFile(id), dirty)
  }
  function needsReport(id, kind, day) {
    return !read(reportFile(id, kind, day)) || Boolean(read(dirtyFile(id))?.[dirtyKey(kind, day)])
  }
  function recoveryFrom(raw) {
    const id = requireGroup(raw)
    const today = shanghaiDay(now())
    let from = dayStart(shiftDay(today, -1))
    for (let offset = 7; offset >= 1; offset--) {
      const day = shiftDay(today, -offset)
      if (needsReport(id, 'daily', day)) from = Math.min(from, dayStart(day))
    }
    const week = previousWeek(now())
    if (needsReport(id, 'weekly', week)) from = Math.min(from, dayStart(week))
    for (const key of Object.keys(read(dirtyFile(id)) ?? {})) {
      const day = key.split(':')[1]
      if (/^\d{4}-\d{2}-\d{2}$/u.test(day)) from = Math.min(from, dayStart(day))
    }
    return from
  }
  function view(raw) {
    const id = requireGroup(raw)
    const reports = []
    for (const kind of ['daily', 'weekly']) {
      const folder = join(dir(id), kind)
      if (!existsSync(folder)) continue
      for (const name of readdirSync(folder).filter(name => /^\d{4}-\d{2}-\d{2}\.json$/u.test(name)).sort().reverse().slice(0, 31)) {
        const report = read(join(folder, name))
        if (report) reports.push({ ...report, stale: Boolean(read(dirtyFile(id))?.[dirtyKey(kind, report.day)]) })
      }
    }
    return { groupId: id, config: configFor(id), reports, running: running.get(id) ?? '', error: errors.get(id) ?? '', directory: dir(id), yesterday: shiftDay(shanghaiDay(now()), -1), previousWeek: previousWeek(now()) }
  }
  function handoffsFor(id, period) {
    const folder = join(rootFor(id), '.qq-relay', 'memory', 'handoffs', String(id))
    if (!existsSync(folder)) return []
    return readdirSync(folder).filter(name => {
      if (!/^\d+-\d+\.json$/u.test(name)) return false
      const [from, to] = name.replace('.json', '').split('-').map(Number)
      return from < period.to && to > period.from
    }).map(name => read(join(folder, name))).filter(Boolean)
  }
  function recall(id, query) {
    if (!/(?:记得|之前|上次|昨天|前天|上周|那天|约定|后来|近况|说过)/u.test(query)) return ''
    return selectMemoryRecall(view(id).reports, query, 1600, now())
  }
  async function generateText(id, prompt) {
    if (stopped) throw new Error('归档已停止')
    if (configFor(id).offpeakOnly && isDeepSeekPeakHour(now())) throw new Error('等待低谷时段归档')
    return generate(id, prompt)
  }
  async function generateReport(id, kind, day) {
    if (stopped) throw new Error('归档已停止')
    const period = summaryPeriod(kind, day)
    if (period.to > now()) throw new Error('只能总结已经结束的日期或周')
    if (prepareGroup) await prepareGroup(id, period.from)
    if (stopped) throw new Error('归档已停止')
    const file = reportFile(id, kind, day)
    const key = dirtyKey(kind, day)
    const revision = read(dirtyFile(id))?.[key] ?? 0
    const existing = read(file)
    if (existing && !revision) return existing
    const config = configFor(id)
    let sources = []
    let records = 0
    let sourceHandoffs = []
    let uncoveredRecords = 0
    let missingDays = kind === 'daily' && hasDay?.(id, day) === false ? [day] : []
    if (kind === 'daily') {
      const items = readRecords(id, period.from, period.to - 1).filter(item => item.time >= period.from && item.time < period.to)
      records = items.length
      // 旧交接条未见过新补录消息，不能用其时间范围排除这些记录。
      const memory = dailyMemorySources(items, revision ? [] : handoffsFor(id, period), period)
      sourceHandoffs = memory.handoffs.map(item => ({ from: item.from, to: item.to }))
      uncoveredRecords = memory.uncovered.length
      // 无交接条的旧日志仍可完整补做；有覆盖时只归纳缺口。
      sources = [...memory.sources, ...summaryChunks(memory.uncovered)]
      if (memory.handoffs.length && sources.join('\n').length <= 24000) sources = [sources.join('\n')]

    } else {
      for (let offset = 0; offset < 7; offset++) {
        const daily = await generateReport(id, 'daily', shiftDay(day, offset))
        records += daily.records
        missingDays.push(...(daily.missingDays ?? []))
        if (daily.text) sources.push(daily.day + '：' + daily.text)
      }
      const previous = read(reportFile(id, 'weekly', shiftDay(day, -7)))
      const pending = String(previous?.text ?? '').split('\n').filter(line => /未完成|待跟进|待办|约定/u.test(line)).join('\n').slice(0, 1200)
      if (sources.length && pending) sources.push('上一周待跟进（仅作延续背景）：\n' + pending)
    }
    const chars = kind === 'daily' ? config.dailyChars : config.weeklyChars
    const label = `${day}—${shiftDay(day, kind === 'daily' ? 0 : 6)} / 群${id}` + (missingDays.length ? `；原始日志缺失：${missingDays.join('、')}，不能据此推断当天无人聊天` : '')
    let text = ''
    if (sources.length) {
      // 分片先归纳，再合并；不把整天的无限长记录一次塞进模型。
      if (sources.length > 1 && (kind === 'daily' || sources.join('\n').length > 24000)) {
        const notes = []
        for (let index = 0; index < sources.length; index++) {
          if (stopped) throw new Error('归档已停止')
          const note = await generateText(id, summaryPrompt('daily', `${label}，分片${index + 1}/${sources.length}`, sources[index], 600))
          if (!note.trim()) throw new Error('分片摘要未返回文本，稍后重试')
          notes.push(sanitizeHandoff(note, 2000))
        }
        sources = summaryChunks(notes.map((text, index) => ({ time: period.from + index, text, nickname: '分片摘要' })))
        // 多级归并，合并输入始终有界。
        while (sources.length > 1) {
          const merged = []
          for (const part of sources) {
            const note = await generateText(id, summaryPrompt('daily', label + '，中间归并', part, 600))
            if (!note.trim()) throw new Error('归并摘要为空')
            merged.push(sanitizeHandoff(note, 2000))
          }
          sources = summaryChunks(merged.map((text, index) => ({ time: period.from + index, text, nickname: '中间归并' })))
        }
      }
      let raw = await generateText(id, summaryPrompt(kind, label, sources.join('\n'), chars))
      // 超长初稿先整体压缩，避免截掉后半天/后半周的话题。
      for (let pass = 0; pass < 2 && Array.from(raw).length > chars; pass++) {
        raw = await generateText(id, summaryPrompt(kind, label + '，压缩完整初稿：覆盖所有主要话题，删细节，不只保留开头；最多六条', raw, Math.floor(chars * 0.8)))
      }
      text = sanitizeHandoff(raw, chars)
      if (!text) throw new Error('摘要未返回文本，稍后重试')
    }
    if (stopped) throw new Error('归档已停止')
    const report = { sourceVersion: 2, sourceHandoffs, uncoveredRecords, groupId: id, kind, day, from: period.from, to: period.to, createdAt: now(), records, text, missingDays, empty: !sources.length }
    mkdirSync(join(file, '..'), { recursive: true })
    // JSON 是完成标记；先写可直接打开的 Markdown，再原子提交 JSON。
    writeFileSync(file.replace(/\.json$/u, '.md'), `# ${kind === 'daily' ? '日报' : '周报'} · ${label}\n\n${missingDays.length ? '日志缺失日期：' + missingDays.join('、') + '。仅总结现存记录，不能据此推断这些日期无人聊天。\n\n' : ''}${text || '这段时间没有可总结的文字记录'}\n`, 'utf8')
    write(file, report)
    const dirty = read(dirtyFile(id)) ?? {}
    if (dirty[key] === revision) { delete dirty[key]; write(dirtyFile(id), dirty) }
    return report
  }
  function enqueue(id, kind, day) {
    if (running.has(id)) return false
    running.set(id, `${kind}:${day}`)
    const task = chain.then(() => generateReport(id, kind, day)).catch(error => { errors.set(id, String(error.message ?? error)); retryAt.set(id, now() + 15 * 60000); logger.warn?.('[relay] 聊天归档失败：' + String(error.message ?? error)) }).finally(() => running.delete(id))
    errors.delete(id)
    chain = task
    return true
  }
  function action(input = {}) {
    const id = requireGroup(input.groupId)
    if (input.action === 'configure') {
      write(join(dir(id), 'config.json'), summaryConfig(input.config))
    } else if (input.action === 'generate') {
      const period = summaryPeriod(input.kind, input.day)
      if (period.to > now()) throw new Error('只能总结已经结束的日期或周')
      if (!enqueue(id, input.kind, input.day)) throw new Error('该群归档任务正在进行')
    } else throw new Error('未知归档操作')
    return view(id)
  }
  async function tick() {
    if (stopped || scanning) return
    scanning = true
    try {
      const at = now()
      // 00:15后归档，给跨午夜的迟到消息留一点时间。
      for (const raw of groups()) {
        const id = Number(raw)
        if (prepareGroup) {
          try { await prepareGroup(id, recoveryFrom(id)); errors.delete(id) }
          catch (error) { errors.set(id, '历史补录失败：' + String(error.message ?? error)); continue }
        }
        if (stopped) return
        if (at - dayStart(shanghaiDay(at)) < 15 * 60000) continue
        if ((configFor(id).offpeakOnly && isDeepSeekPeakHour(at)) || !configFor(id).enabled || running.has(id) || (retryAt.get(id) ?? 0) > at) continue
        const dirty = Object.keys(read(dirtyFile(id)) ?? {}).sort()
        let missing = dirty.filter(key => key.startsWith('daily:')).map(key => key.slice(6)).find(day => dayStart(day) + 86400000 <= at) ?? ''
        for (let offset = 7; offset >= 1; offset--) {
          if (missing) break
          const day = shiftDay(shanghaiDay(at), -offset)
          if (needsReport(id, 'daily', day)) { missing = day; break }
        }
        if (missing) enqueue(id, 'daily', missing)
        else {
          const week = dirty.filter(key => key.startsWith('weekly:')).map(key => key.slice(7)).find(day => dayStart(day) + 7 * 86400000 <= at) ?? previousWeek(at)
          if (needsReport(id, 'weekly', week)) enqueue(id, 'weekly', week)
        }
      }
    } finally { scanning = false }
  }
  return {
    view, action, tick, recall, invalidate, recoveryFrom,
    async idle() { await chain },
    start() { if (timer || stopped) return; timer = setInterval(() => { void tick().catch(error => logger.warn?.(String(error))) }, 60000); timer.unref?.() },
    stop() { stopped = true; if (timer) clearInterval(timer); timer = null },
  }
}
