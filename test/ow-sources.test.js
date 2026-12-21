import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOwSourceReader, sourceRequest, enforceOwSources } from '../lib/model/ow-sources.js'
const now = () => Date.parse('2026-10-30T12:00:00Z')
const response = html => new Response(html, { headers: { 'content-type': 'text/html' } })
test('黑影版本问题选择官方补丁，实际读取正文而不是搜索摘要', async () => {
  const urls = []
  const reader = createOwSourceReader({ now, fetchImpl: async url => {
    urls.push(url)
    return response('<h3 class="PatchNotes-patchTitle">补丁说明——2026年10月7日</h3><h4>英雄重做</h4><div class="PatchNotesHeroUpdate"><div class="PatchNotesHeroUpdate-name">黑影</div><div>自动手枪：伤害从8降低至7。</div></div><div class="PatchNotesHeroUpdate"><div class="PatchNotesHeroUpdate-name">路霸</div><div>其他内容</div></div>')
  } })
  const request = sourceRequest('这个版本黑影做了什么改动')
  assert.equal(request.kind, 'patch')
  const result = await reader.read({ ...request, months: 1 })
  assert.equal(result.ok, true)
  assert.match(result.sources[0].text, /8降低至7/)
  assert.doesNotMatch(result.sources[0].text, /其他内容/)
  assert.equal(urls[0], 'https://ow.blizzard.cn/news/patch-notes/live/2026/10/')
})
test('英雄资料读取 Wiki API 正文，引用对应的实际 Wiki 页面', async () => {
  const reader = createOwSourceReader({ now, fetchImpl: async url => {
    assert.match(url, /^https:\/\/overwatch.huijiwiki.com\/api.php\?/)
    return new Response(JSON.stringify({ parse: { text: { '*': '<div>黑影是一名守望先锋英雄，这是百科背景资料。<script>evil()</script></div>' } } }))
  } })
  const result = await reader.read(sourceRequest('介绍一下黑影的背景'))
  assert.equal(result.ok, true)
  assert.match(result.sources[0].url, /huijiwiki.com\/wiki\//)
  assert.match(result.sources[0].text, /黑影是一名守望先锋英雄/)
  assert.doesNotMatch(result.sources[0].text, /evil/)
})
test('403、空页和未出现目标英雄不能伪装成成功', async () => {
  for (const fetchImpl of [async () => new Response('', { status: 403 }), async () => response('<html>登录后查看</html>')]) {
    const result = await createOwSourceReader({ fetchImpl, now }).read({ hero: 'sombra', kind: 'wiki' })
    assert.equal(result.ok, false)
    assert.equal(result.sources.length, 0)
    const failure = enforceOwSources('我随便猜的', result, { random: () => 0 })
    assert.equal(failure, '我随便猜的')
    assert.doesNotMatch(failure, /https?:|来源/)
  }
})
test('补丁无目标条目保留已读官方页并说明范围，未知英雄和日期拒绝', async () => {
  const reader = createOwSourceReader({ now, fetchImpl: async () => response('<h3 class="PatchNotes-patchTitle">补丁说明</h3><div class="PatchNotesHeroUpdate"><div class="PatchNotesHeroUpdate-name">路霸</div></div>') })
  const result = await reader.read({ hero: 'sombra', kind: 'patch', months: 1 })
  assert.equal(result.ok, false)
  assert.equal(result.sources.length, 0)
  assert.equal(result.checked.length, 1)
  const failure = enforceOwSources('没有改动', result, { random: () => 0 })
  assert.equal(failure, '没有改动')
  assert.doesNotMatch(failure, /https?:|来源/)
  await assert.rejects(reader.read({ hero: '../../x', kind: 'wiki' }))
  await assert.rejects(reader.read({ hero: 'sombra', kind: 'patch', year: 2099, month: 10 }))
})
test('读取失败且模型没回答时才用随机失败文案（v0.34.5）', () => {
  const result = { ok: false, kind: 'patch', sources: [], checked: [], errors: [] }
  const first = enforceOwSources('', result, { random: () => 0 })
  const second = enforceOwSources('', result, { random: () => 0.99 })
  assert.notEqual(first, second)
  assert.doesNotMatch(first, /https?:|来源/)
  assert.doesNotMatch(second, /https?:|来源/)
})
test('回发不附来源，模型自带的链接也去掉', () => {
  const result = { ok: true, sources: [{ url: 'https://ow.blizzard.cn/news/patch-notes/live/2026/10/', text: '正文' }], checked: [] }
  const plain = enforceOwSources('伤害降低了', result)
  assert.equal(plain, '伤害降低了')
  assert.doesNotMatch(plain, /来源|https?:/)
  const blocked = enforceOwSources('据 https://www.163.com/dy/article/FAKE.html 黑影加强了', result)
  assert.doesNotMatch(blocked, /163.com|https?:/)
  assert.match(blocked, /黑影加强了/)
})

test('每次请求消耗额度，耗尽后不发网络请求，拒绝重定向', async () => {
  let calls = 0
  const reader = createOwSourceReader({ now, fetchImpl: async (url, options) => { calls++; assert.equal(options.redirect, 'error'); return new Response('', { status: 403 }) } })
  const result = await reader.read({ hero: 'sombra', kind: 'patch' }, { take: () => false })
  assert.equal(calls, 0)
  assert.equal(result.ok, false)
  assert.match(result.errors[0].error, /额度/)
})
test('双英雄 / 多英雄问题不预读，交给模型联网搜（v0.34.24）', () => {
  for (const text of [
    '宝宝奥丽莎打d.mon好打吗？',
    '奥丽莎对位铁拳的话你觉得胜率如何',
    '这个版本黑影和路霸有什么改动',
  ]) {
    assert.equal(sourceRequest(text), null, text)
  }
})
test('不把普通模式和角斗领域的同名英雄段落混为一谈', async () => {
  const html = '<h3 class="PatchNotes-patchTitle">2026年10月7日</h3><h4>英雄更新</h4><div class="PatchNotesHeroUpdate"><div class="PatchNotesHeroUpdate-name">黑影</div><div>普通模式数据</div></div><h4>角斗领域</h4><div class="PatchNotesHeroUpdate"><div class="PatchNotesHeroUpdate-name">黑影</div><div>角斗领域数据</div></div>'
  const result = await createOwSourceReader({ now, fetchImpl: async () => response(html) }).read({ hero: 'sombra', kind: 'patch', months: 1 })
  assert.deepEqual(result.sources.map(s => s.section), ['英雄更新', '角斗领域'])
})

test('具体说说这种追问保留上一条英雄及补丁意图', () => {
  const request = sourceRequest('具体说说', [{ text: '黑影这个版本改了什么' }])
  assert.equal(request.hero, 'sombra')
  assert.equal(request.kind, 'patch')
})

test('灰机和wiki.gg被拒时通过Fandom公开API读取实际正文', async () => {
  const urls = []
  const reader = createOwSourceReader({ now, fetchImpl: async url => {
    urls.push(url)
    if (!url.startsWith('https://overwatch.fandom.com/api.php?')) return new Response('', { status: 403 })
    return new Response(JSON.stringify({ parse: { text: { '*': '<div>Sombra is a hero in Overwatch. Public wiki article.</div>' } } }))
  } })
  const result = await reader.read({ hero: 'sombra', kind: 'wiki' })
  assert.equal(result.ok, true)
  assert.equal(urls.length, 3)
  assert.equal(result.sources[0].url, 'https://overwatch.fandom.com/wiki/Sombra')
  assert.match(result.sources[0].fetchedUrl, /^https:\/\/overwatch.fandom.com\/api.php/)
  assert.match(result.sources[0].text, /Sombra is a hero/)
})

test('日语大招语音路由到台词子页，短追问保留意图', () => {
  const expected = { hero: 'shion', kind: 'wiki', topic: 'quotes', focus: 'skills' }
  assert.deepEqual(sourceRequest('死怨的大招的日语语音是什么'), expected)
  assert.deepEqual(sourceRequest('她的日语呢', [{ text: '死怨开大喊什么' }]), expected)
  assert.equal(sourceRequest('介绍死怨背景').topic, undefined)
})

test('语音读取专页技能区，保留自身和消灭分类及日语原文', async () => {
  const reader = createOwSourceReader({ now, fetchImpl: async url => {
    assert.equal(new URL(url).searchParams.get('page'), '死怨/台词和语音')
    return response(JSON.stringify({ parse: { text: { '*': '<h1>死怨/台词和语音</h1><p>' + '前言'.repeat(9000) + '</p><h2>技能</h2><h3>杀戮狂宴 - 自身</h3><p>これがあたしの成れの果てだ！</p><h3>杀戮狂宴 - 消灭</h3><p>この怒りを味わうがいい！ (Kono ikari o ajiwau ga ī!)</p><h2>对局相关</h2><p>无关内容</p>' } } }))
  } })
  const result = await reader.read(sourceRequest('死怨的大招的日语语音是什么'))
  assert.equal(result.ok, true)
  assert.match(decodeURIComponent(result.sources[0].url), /死怨\/台词和语音/)
  assert.match(result.sources[0].text, /自身\nこれが/)
  assert.match(result.sources[0].text, /消灭\nこの怒り/)
  assert.doesNotMatch(result.sources[0].text, /无关内容|前言/)
})

test('灰机受限时读取英文Quotes专页而非英雄主页', async () => {
  const reader = createOwSourceReader({ now, fetchImpl: async url => {
    if (!url.startsWith('https://overwatch.fandom.com/api.php?')) return new Response('', { status: 403 })
    assert.equal(new URL(url).searchParams.get('page'), 'Shion/Quotes')
    return response(JSON.stringify({ parse: { text: { '*': '<h1>Shion/Quotes</h1><h2>Abilities</h2><p>Satsuriku Spree (self and hostile): これがあたしの成れの果てだ！</p><h2>Chatter</h2><p>other</p>' } } }))
  } })
  const r = await reader.read(sourceRequest('死怨开大喊什么'))
  assert.equal(r.ok, true)
  assert.equal(r.sources[0].url, 'https://overwatch.fandom.com/wiki/Shion/Quotes')
  assert.match(r.sources[0].text, /self and hostile.*これが/)
  assert.equal(r.errors.length, 2)
})
