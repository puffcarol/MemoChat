import test from 'node:test'
import assert from 'node:assert/strict'

import { KAOMOJI_CATEGORIES, kaomojiCategoryIds, kaomojiNote } from '../lib/model/kaomoji.js'

test('kaomoji：分类不重复，候选里没有会被出向过滤吃掉的符号', () => {
  assert.ok(KAOMOJI_CATEGORIES.length >= 10)
  const ids = new Set()
  for (const category of KAOMOJI_CATEGORIES) {
    assert.ok(category.id !== '' && category.name !== '')
    assert.equal(ids.has(category.id), false, category.id)
    ids.add(category.id)
    assert.ok(category.items.length >= 4)
    for (const item of category.items) {
      assert.equal(/[*`\\[\]]/u.test(item), false, item)
      assert.equal(/\r|\n/u.test(item), false, item)
    }
  }
})

test('kaomoji：按情绪挑分类', () => {
  assert.deepEqual(kaomojiCategoryIds('好难过，想哭'), ['comfort', 'hug'])
  assert.deepEqual(kaomojiCategoryIds('今天好开心，哈哈'), ['happy', 'cute'])
  assert.deepEqual(kaomojiCategoryIds('这也太离谱了，无语'), ['speechless', 'angry'])
  assert.deepEqual(kaomojiCategoryIds('晚安，去睡了'), ['sleepy', 'cute'])
})

test('kaomoji：每轮给少量分类和候选，可以不加', () => {
  const note = kaomojiNote([{ text: '芋圆 今天好开心' }], { random: () => 0 })
  assert.match(note, /本轮颜文字候选/)
  assert.match(note, /开心/)
  assert.match(note, /可以不加/)
  assert.doesNotMatch(note, /[*`\\[\]]/u)
  const serious = kaomojiNote([{ text: '我有点难过' }], { random: () => 0 })
  assert.match(serious, /安慰/)
  assert.match(serious, /抱抱/)
  assert.doesNotMatch(serious, /开心/)
})
