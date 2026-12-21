/** 名称索引只辨认英雄，不提供技能、职责或版本数值。 */
import { HERO_NAMES } from './ow-heroes-data.js'
export { HERO_NAMES }

const AMBIGUOUS = new Set(['美', '猪', '大猪', '球', 'Ball', '猴子', '猩猩', '仓鼠', '狐狸', '牛仔', '女王', '天使', '回声', '死神', '老兵', '黑客', '安娜', 'Ana', 'Mei', 'Echo', 'Mercy', 'Reaper', 'Sierra'])
const GAME_CONTEXT = /守望|\bow(?:2|cs|l)?\b|英雄|版本|补丁|改动|加强|削弱|技能|大招|血量|伤害|冷却|坦克|输出|支援|辅助|阵容|排位|竞技|胜率|怎么玩|玩什么|怎么打|怎么克制|主玩|奶量|重做|buff|nerf/iu
function normalize(text) {
  return String(text ?? '').normalize('NFKC').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}
function includesName(text, alias) {
  const hay = normalize(text), needle = normalize(alias)
  let index = hay.indexOf(needle)
  while (index >= 0) {
    const end = index + needle.length
    if ((!/^[a-z0-9]/u.test(needle) || !/[a-z0-9]/u.test(hay[index - 1] ?? '')) && (!/[a-z0-9]$/u.test(needle) || !/[a-z0-9]/u.test(hay[end] ?? ''))) return true
    index = hay.indexOf(needle, index + 1)
  }
  return false
}
const weakNames = new Set([...AMBIGUOUS].map(normalize))
export function matchesOwHeroAlias(text, alias) {
  return (!weakNames.has(normalize(alias)) || GAME_CONTEXT.test(String(text ?? ''))) && includesName(text, alias)
}
export function findOwHeroes(text) {
  return HERO_NAMES.filter(hero => hero.aliases.some(alias => matchesOwHeroAlias(text, alias)))
}
