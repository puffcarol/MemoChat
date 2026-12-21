import { randomInt } from 'node:crypto'

/** 只解析明确的游戏请求；是否 @ 自己由调用方判断。 */
export function parseDrumCommand(text) {
  const value = String(text ?? '').normalize('NFKC')
  const named = /猪猪炸弹|击鼓传花/.test(value)
  const legacy = /(?:选|想).*数/.test(value) && /你是猪|猪猪/.test(value) && /数|条消息/.test(value)
  if (!named && !legacy) return null
  if (named && /取消|停止|结束/.test(value)) return { cancel: true }
  if (named && /介绍|规则|玩法|怎么玩|怎么耍|是什么|什么是|不知道|不认识/.test(value)) return { help: true }
  if (named && /怎么|为什么|为何|还没|有没有|启动了吗|开始了吗|进度|状态|第几|多少条|几条|数到|到哪|炸了没|爆了没/.test(value)) return { status: true }
  // 提到游戏的疑问不应被当成开局；完整短口令或明确动作才启动。
  if (named && !/启动|开始|开局|来[一个局颗]*|玩|选.*数|想.*数/.test(value)
    && !/^(?:芋圆圆?|小芋圆|圆圆)?[\s,，:：]*?(?:猪猪炸弹|击鼓传花)(?:[\s（(]*\d+\s*[-~～—–至到]\s*\d+[）)]*)?[\s!！。～~]*$/u.test(value.trim())) return { help: true }
  const range = value.match(/(\d+)\s*[-~～—–至到]\s*(\d+)/u)
  const min = range ? Number(range[1]) : 1
  const max = range ? Number(range[2]) : 10
  if (!Number.isInteger(min) || min < 1 || max > 100 || min > max) {
    return { error: '范围写在 1–100 里面，小的数放前面呀，比如：猪猪炸弹 1-20' }
  }
  return { min, max }
}

/** 在去重后的实时入向顺序上调用，不等待模型、媒体下载或网络。 */
export function createDrumGame(pick = (min, max) => randomInt(min, max + 1)) {
  const games = new Map()
  return {
    clear(groupId) { games.delete(String(groupId)) },
    receive(event) {
      const key = String(event.groupId)
      const command = event.mentionsSelf || event.drumAddressed ? parseDrumCommand(event.text) : null
      if (command) {
        if (command.error) return { text: command.error }
        if (command.help) return { text: '来玩猪猪炸弹呀！@我或喊“芋圆 猪猪炸弹”就开一局，默认偷偷选 1–10 的数，后面也能加范围，比如“猪猪炸弹 1-100”（范围在 1–100 内）。从下一条群消息开始数，数到谁就喊“你是猪！”图片表情也算，不用再喊我，同一个人连发几条就算几条。每群一次一局，想查进度就喊“芋圆 猪猪炸弹到第几条了”，想停就喊“芋圆 取消猪猪炸弹”～' }
        if (command.status) {
          const game = games.get(key)
          return { text: game ? `还没炸呢，已经数了 ${game.count} 条，范围是 ${game.min}–${game.max}，炸点先保密～` : '现在没有藏着的炸弹呀，喊“芋圆 启动猪猪炸弹”就开一局，默认 1–10，也能在后面加 1-100～' }
        }
        if (command.cancel) {
          const active = games.delete(key)
          return { text: active ? '好啦，炸弹收起来了～' : '还没开局呢，哪来的炸弹呀' }
        }
        if (games.has(key)) return { text: '这颗还没炸呢！想查进度就喊“芋圆 猪猪炸弹到第几条了”，想停就喊“芋圆 取消猪猪炸弹”～' }
        games.set(key, { target: pick(command.min, command.max), count: 0, min: command.min, max: command.max })
        return { text: `藏好炸弹啦！${command.min}–${command.max} 里挑了个数，从下一条开始，看看谁变猪猪～` }
      }
      const game = games.get(key)
      if (!game) return null
      game.count += 1
      if (game.count !== game.target) return null
      games.delete(key)
      return { text: `你是猪！第 ${game.target} 条，炸到你啦～`, winner: true }
    },
  }
}

