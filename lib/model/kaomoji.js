export const KAOMOJI_CATEGORIES = Object.freeze([
  { id: 'happy', name: '开心', items: Object.freeze(['(￣▽￣)', 'ヽ(•‿•)ノ', '(≧▽≦)', '(＾▽＾)', 'ᕕ( ᐛ )ᕗ', '(¬‿¬)']) },
  { id: 'cute', name: '可爱', items: Object.freeze(['(｡◕‿◕｡)', '(˶ᵔ ᵕ ᵔ˶)', '(๑>◡<๑)', '(⑅˘͈ ᵕ ˘͈)', '(◍•ᴗ•◍)', '( ˘ ³˘)♥']) },
  { id: 'shy', name: '害羞', items: Object.freeze(['(๑•́ ₃ •̀๑)', '(⁄ ⁄•⁄ω⁄•⁄ ⁄)', '(˶˃ ᵕ ˂˶)', '(⺣◡⺣)♡', '(灬º‿º灬)']) },
  { id: 'comfort', name: '安慰', items: Object.freeze(['(｡•́︿•̀｡)', '(╥﹏╥)', '(ಥ_ಥ)', '(つ﹏⊂)']) },
  { id: 'hug', name: '抱抱', items: Object.freeze(['(づ｡◕‿‿◕｡)づ', '(つ≧▽≦)つ', '(づ￣ ³￣)づ', '(っ˘ω˘ς)']) },
  { id: 'speechless', name: '无语', items: Object.freeze(['(￣ー￣)', '(・_・;)', '(ー_ーゞ', '(¬_¬)', '(ㆆ_ㆆ)', '(￣▽￣)"']) },
  { id: 'angry', name: '生气', items: Object.freeze(['(￣^￣)', '(｀へ´)', '(╯°□°）╯︵ ┻━┻', '(눈_눈)', '(>_<)']) },
  { id: 'surprised', name: '惊讶', items: Object.freeze(['(⊙_⊙)', '(°ロ°)', '(・o・)', '(O_O)', '(Ω_Ω)']) },
  { id: 'cheer', name: '加油', items: Object.freeze(['(๑•̀ㅂ•́)و✧', '(๑˃̵ᴗ˂̵)و', '(ง •̀_•́)ง', '٩(๑•̀ω•́๑)۶', 'ᕦ(ò_óˇ)ᕤ']) },
  { id: 'sleepy', name: '困困', items: Object.freeze(['(－_－) zzZ', '(￣o￣) zzZ', '(˘ω˘)', '(∪.∪ )...zzz']) },
  { id: 'animal', name: '猫猫', items: Object.freeze(['ฅ^•ﻌ•^ฅ', '(=^･ω･^=)', 'ʕ•ᴥ•ʔ', '(・(ェ)・)', '(=^･ｪ･^=)']) },
  { id: 'thanks', name: '谢谢', items: Object.freeze(['m(_ _)m', '_〆(・∀・)', '(￣^￣)ゞ', '(｡･ω･｡)ﾉ']) },
  { id: 'daily', name: '日常', items: Object.freeze(['(・ω・)ノ', '(￣▽￣)ノ', '(・_・)ノ', '( ・ω・)', '(´・ω・｀)']) },
])
const CATEGORY_BY_ID = new Map(KAOMOJI_CATEGORIES.map((category) => [category.id, category]))
const SERIOUS_RE = /去世|生病|住院|医院|分手|吵架|自杀|抑郁|伤心|难过|哭|委屈|压力好大|崩溃/u
export function kaomojiCategoryIds(text) {
  const value = String(text ?? '')
  if (SERIOUS_RE.test(value)) return ['comfort', 'hug']
  if (/困|睡|晚安|熬夜|早八/u.test(value)) return ['sleepy', 'cute']
  if (/生气|气死|骂|傻逼|恶心|烦|破防|逆天/u.test(value)) return ['angry', 'speechless']
  if (/无语|离谱|绷不住|难绷|麻了|服了|笑死/u.test(value)) return ['speechless', 'angry']
  if (/谢谢|感谢|多谢/u.test(value)) return ['thanks', 'cute']
  if (/哈哈|开心|好耶|太棒|牛|帅|可爱|喜欢|期待|好香|甜/u.test(value)) return ['happy', 'cute']
  if (/[?？]|真的假的|啊|欸|诶/u.test(value)) return ['surprised', 'cute']
  return ['cute', 'daily', 'speechless']
}
function pickItems(items, count, random) {
  const copy = [...items]
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1))
    const value = copy[index]
    copy[index] = copy[target]
    copy[target] = value
  }
  return copy.slice(0, Math.min(count, copy.length))
}
export function pickKaomojiForText(text, { random = Math.random, avoid = [] } = {}) {
  const ids = kaomojiCategoryIds(text)
  const category = CATEGORY_BY_ID.get(ids[0]) ?? CATEGORY_BY_ID.get('cute')
  const blocked = new Set((Array.isArray(avoid) ? avoid : []).map(item => String(item)))
  const filtered = category.items.filter(item => !blocked.has(item))
  const pool = filtered.length > 0 ? filtered : category.items
  const index = Math.min(pool.length - 1, Math.floor(random() * pool.length))
  return pool[index]
}
export function kaomojiNote(messages, { random = Math.random, avoid = [] } = {}) {
  const text = (Array.isArray(messages) ? messages : [])
    .map((message) => String(message?.text ?? ''))
    .join('\n')
  const ids = [...new Set(kaomojiCategoryIds(text))].filter((id) => CATEGORY_BY_ID.has(id)).slice(0, 3)
  if (ids.length === 0) return ''
  const blocked = new Set((Array.isArray(avoid) ? avoid : []).map(item => String(item)))
  const parts = ids.map((id) => {
    const category = CATEGORY_BY_ID.get(id)
    const filtered = category.items.filter(item => !blocked.has(item))
    const pool = filtered.length > 0 ? filtered : category.items
    return category.name + ' ' + pickItems(pool, 1, random).join(' / ')
  })
  return '本轮颜文字候选（可选一个，可以不加）：' + parts.join('；')
}
