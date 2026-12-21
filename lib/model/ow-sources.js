/** 固定来源正文读取；不使用搜索引擎，不接受任意 URL。 */
import { HERO_NAMES, findOwHeroes } from './ow-heroes.js'
import { fetchOwPublic } from './ow-proxy.js'

export function sourceRequest(text, context = []) {
  let value = String(text ?? '')
  let heroes = findOwHeroes(value)
  if (!heroes.length && /他|她|这个|那个|版本|改动|具体|详细|继续|还有|呢|为什么/u.test(value)) {
    for (const previous of [...context].reverse()) {
      heroes = findOwHeroes(previous.text)
      if (heroes.length) { value = previous.text + '\n' + value; break }
    }
  }
  // 只有明确一个英雄时才由宿主预读 Wiki / 补丁；两个及以上（对位、比较、群像）
  // 都不猜，直接交给模型按关键词联网搜。
  if (heroes.length !== 1) return null
  const quotes = /台词|语音|配音|喊什么|说什么|喊的|日语|日文|voice\s*lines?|quotes/iu.test(value)
  const focus = quotes && /大招|开大|技能|终极|ult(?:imate)?/iu.test(value) ? 'skills' : undefined
  const kind = !quotes && /版本|补丁|改动|加强|削弱|重做|伤害|血量|冷却|数值|赛季|buff|nerf/iu.test(value) ? 'patch' : 'wiki'
  const date = /((?:20)\d{2})[年/.-](\d{1,2})/u.exec(value)
  return { hero: heroes[0].id, kind, ...(quotes ? { topic: 'quotes' } : {}), ...(focus ? { focus } : {}), ...(date ? { year: Number(date[1]), month: Number(date[2]), months: 1 } : {}) }
}

export function htmlText(html) {
  return String(html).replace(/<!--[\s\S]*?-->/gu, '').replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, '')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|section)>|<br\s*\/?\s*>/giu, '\n').replace(/<[^>]+>/gu, '')
    .replace(/&#(x[0-9a-f]+|\d+);/giu, (_, code) => { const n = code[0].toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : Number(code); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '' })
    .replace(/&(nbsp|amp|lt|gt|quot|apos);/gu, (_, name) => ({ nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[name])
    .split('\n').map(line => line.replace(/\s+/gu, ' ').trim()).filter(Boolean).join('\n')
}

function divBlocks(html, className) {
  const blocks = []
  const start = new RegExp('<div\\b[^>]*class=["\'][^"\']*\\b' + className + '\\b[^"\']*["\'][^>]*>', 'giu')
  let match
  while ((match = start.exec(html))) {
    const tags = /<\/?div\b[^>]*>/giu
    tags.lastIndex = start.lastIndex
    let depth = 1, tag
    while ((tag = tags.exec(html))) {
      depth += /^<\//u.test(tag[0]) ? -1 : 1
      if (depth === 0) { blocks.push({ index: match.index, html: html.slice(match.index, tags.lastIndex) }); start.lastIndex = tags.lastIndex; break }
    }
  }
  return blocks
}

export function createOwSourceReader({ fetchImpl = fetchOwPublic, now = Date.now } = {}) {
  async function fetchText(url, take, signal) {
    if (take && !take()) throw new Error('联网额度已用完')
    const timeout = AbortSignal.timeout(12000)
    const response = await fetchImpl(url, { redirect: 'error', signal: signal ? AbortSignal.any([timeout, signal]) : timeout, headers: { 'User-Agent': 'QQRelay-OW-Reader/1.0', Accept: 'text/html,application/json' } })
    if (!response.ok) throw new Error('HTTP ' + response.status)
    const reader = response.body?.getReader()
    if (!reader) throw new Error('来源没有正文流')
    const chunks = []; let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > 2 * 1024 * 1024) throw new Error('来源正文超过 2 MiB')
        chunks.push(Buffer.from(value))
      }
    } finally { await reader.cancel().catch(() => {}) }
    const text = Buffer.concat(chunks).toString('utf8')
    if (/captcha|just a moment|访问验证|安全验证|access denied/iu.test(text.slice(0, 4000))) throw new Error('站点访问验证阻止了读取')
    return text
  }
  async function read(args, { take, signal } = {}) {
    if (!args || Object.keys(args).some(k => !['hero', 'kind', 'year', 'month', 'months', 'topic', 'focus'].includes(k))) throw new Error('OW 查询参数不合法')
    if ((args.topic !== undefined && (args.topic !== 'quotes' || args.kind !== 'wiki')) || (args.focus !== undefined && (args.focus !== 'skills' || args.topic !== 'quotes'))) throw new Error('OW 子页参数不合法')
    const hero = HERO_NAMES.find(item => item.id === args.hero)
    if (!hero || !['wiki', 'patch'].includes(args.kind)) throw new Error('必须指定已知英雄和 wiki/patch 查询类型')
    const date = new Date(now() + 8 * 3600000)
    const year = args.year ?? date.getUTCFullYear(), month = args.month ?? date.getUTCMonth() + 1
    const months = args.months ?? (args.year || args.month ? 1 : 3)
    if (!Number.isInteger(year) || year < 2016 || !Number.isInteger(month) || month < 1 || month > 12 || year * 12 + month > date.getUTCFullYear() * 12 + date.getUTCMonth() + 1 || !Number.isInteger(months) || months < 1 || months > 3) throw new Error('日期或月份范围不合法')
    const result = { ok: false, kind: args.kind, hero: hero.name, readAt: new Date(now()).toISOString(), sources: [], checked: [], errors: [] }
    if (args.kind === 'wiki') {
      const chineseTitle = hero.name + (args.topic === 'quotes' ? '/台词和语音' : '')
      const englishTitle = hero.english.replace(/ /gu, '_') + (args.topic === 'quotes' ? '/Quotes' : '')
      const page = 'https://overwatch.huijiwiki.com/wiki/' + chineseTitle.split('/').map(encodeURIComponent).join('/')
      const api = 'https://overwatch.huijiwiki.com/api.php?' + new URLSearchParams({ action: 'parse', page: chineseTitle, prop: 'text', format: 'json' })
      const english = 'https://overwatch.wiki.gg/wiki/' + englishTitle.split('/').map(encodeURIComponent).join('/')
      const fandomPage = 'https://overwatch.fandom.com/wiki/' + englishTitle.split('/').map(encodeURIComponent).join('/')
      const fandomApi = 'https://overwatch.fandom.com/api.php?' + new URLSearchParams({ action: 'parse', page: englishTitle, prop: 'text', format: 'json' })
      for (const [url, source, type] of [[api, page, 'api'], [english, english, 'html'], [fandomApi, fandomPage, 'api']]) {
        signal?.throwIfAborted?.()
        try {
          const raw = await fetchText(url, take, signal)
          let content
          if (type === 'api') {
            const parsed = JSON.parse(raw)
            if (parsed.error) throw new Error('Wiki 返回错误：' + parsed.error.code)
            content = parsed.parse?.text?.['*']
          } else content = divBlocks(raw, 'mw-parser-output')[0]?.html
          const fullText = htmlText(content ?? '')
          if (fullText.length < 10 || !new RegExp(hero.name + '|' + hero.english.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'iu').test(fullText)) throw new Error('未取得目标英雄的 Wiki 正文')
          if (args.focus === 'skills') {
            const headings = [...String(content).matchAll(/<h2\b[^>]*>[\s\S]*?<\/h2>/giu)]
            const index = headings.findIndex(h => /^(?:技能|Abilities|Ability|Skills)\s*(?:\[.*\])?$/iu.test(htmlText(h[0])))
            if (index < 0) throw new Error('台词页未找到技能语音章节')
            content = String(content).slice(headings[index].index, headings[index + 1]?.index)
          }
          const text = htmlText(content ?? '')
          result.sources.push({ url: source, fetchedUrl: url, title: hero.name + (args.topic === 'quotes' ? ' — 台词和语音' : ' — OW Wiki'), ...(args.focus ? { section: '技能语音（保留触发条件）' } : {}), text: text.slice(0, 16000) })
          break
        } catch (error) { result.errors.push({ url: source, error: String(error.message) }) }
      }
    } else {
      for (let i = 0; i < months; i++) {
        signal?.throwIfAborted?.()
        const target = new Date(Date.UTC(year, month - 1 - i, 1))
        const url = 'https://ow.blizzard.cn/news/patch-notes/live/' + target.getUTCFullYear() + '/' + String(target.getUTCMonth() + 1).padStart(2, '0') + '/'
        try {
          const raw = await fetchText(url, take, signal)
          const patches = raw.split(/<h3\b[^>]*class=["'][^"']*PatchNotes-patchTitle[^"']*["'][^>]*>/iu).slice(1)
          if (!patches.length) throw new Error('未取得官方补丁正文')
          result.checked.push(url)
          for (const patch of patches) {
            const title = htmlText(patch.split(/<\/h3>/iu)[0])
            for (const block of divBlocks(patch, 'PatchNotesHeroUpdate')) {
              const name = /class=["'][^"']*PatchNotesHeroUpdate-name[^"']*["'][^>]*>([\s\S]*?)<\/div>/iu.exec(block.html)
              if (!name || htmlText(name[1]) !== hero.name) continue
              const headings = [...patch.slice(0, block.index).matchAll(/<h4\b[^>]*>([\s\S]*?)<\/h4>/giu)].map(m => htmlText(m[1]))
              const remaining = 32000 - result.sources.reduce((n, s) => n + s.text.length, 0)
              if (remaining > 0 && result.sources.length < 16) result.sources.push({ url, title, section: headings.at(-1) ?? '', text: htmlText(block.html).slice(0, Math.min(14000, remaining)) })
            }
          }
        } catch (error) { result.errors.push({ url, error: String(error.message) }) }
      }
    }
    result.ok = result.sources.length > 0
    return result
  }
  return { read }
}

/**
 * 出向兜底（v0.34.4；v0.34.5 失败文案随机）：不附来源列表、不附链接。
 *
 * 读取仍然发生（保证回答有正文依据），但最终发到群里的文字只保留回答本身；
 * 读取失败时按芋圆的口吻随机换一句，避免每次都是同一句「没有查到可靠资料」。
 */
const OW_FAILURE_LINES = Object.freeze({
  checked: [
    '我把官方补丁翻了一遍，没找到这位的专属改动，先不瞎说。',
    '这次翻到的补丁里没有这条，我不能硬编给你。',
    '补丁页我读过了，但没看到这个英雄的具体改动，先不糊弄你。',
    '我把范围里的补丁都过了一遍，没抓到这条，先不猜啦。',
    '官方补丁里没翻到，可能不在这个月，我不想乱讲。',
  ],
  wiki: [
    '百科那边这次没读到正文，先不猜啦。',
    '这个英雄的资料我没翻到，等会儿再帮你试试。',
    'Wiki 这次没给我内容，我先不乱讲。',
    '我这边暂时没读到能确认的资料，别急。',
    '百科页没打开，我先不编。',
  ],
  patch: [
    '官方补丁页这次没读到能确认的改动，先不瞎编。',
    '补丁那边没翻到这条，我不想拿记忆糊弄你。',
    '这个版本的改动我没查到准的，先不硬答。',
    '补丁页没给到具体条目，我先不乱说。',
    '我查了补丁，但没抓到这条，晚点再看看。',
  ],
  generic: [
    '刚刚没查成，网那边没给内容，等我缓一下再看。',
    '这次没拿到可靠资料，先不瞎猜啦。',
    '我这边暂时查不到，别急，晚点再帮你看。',
    '网络那边没动静，我先不硬答。',
    '这次没读到能确认的东西，先不编。',
  ],
})

/** 从候选里随机挑一句；random 可注入以便单测。 */
function pickFailureLine(lines, random) {
  const value = Number(random())
  const index = Number.isFinite(value) ? Math.min(lines.length - 1, Math.max(0, Math.floor(value * lines.length))) : 0
  return lines[index]
}

function owFailureLine(result, random) {
  if (result.checked.length > 0) return pickFailureLine(OW_FAILURE_LINES.checked, random)
  const lines = result.kind === 'wiki'
    ? OW_FAILURE_LINES.wiki
    : result.kind === 'patch' ? OW_FAILURE_LINES.patch : OW_FAILURE_LINES.generic
  return pickFailureLine(lines, random)
}

export function enforceOwSources(text, result, { random = Math.random } = {}) {
  if (!result) return text
  let plain = String(text ?? '').replace(/https?:\/\/[^\s<>"'）)】\]]+/giu, '').trim()
  // URL 先删掉后，末尾可能只剩「，来源」；连来源词一起清掉。
  plain = plain.replace(/([，,。；;！!？?\s])?(?:来源|资料来源|参考(?:资料|文献)?|出处|References?|Sources?)\s*[:：]?\s*$/giu, '$1').trim()
  if (!result.ok) return plain !== '' ? plain : owFailureLine(result, random)
  return plain
}
