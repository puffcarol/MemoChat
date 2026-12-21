import { isDetailedAnswerRequest } from './puff-policy.js'
import { isGroupChatDigestRequest, CROSS_GROUP_DIGEST_CHARS } from './cross-group.js'
export const PUFF_REPLY_TARGET_CHARS = 100
export function replyPolicyFor(messages = []) {
  const text = messages.map(m => String(m?.text ?? '')).join('\n')
  const short = /一句话|一句就|简短|短一点|简单说|只说结论/u.test(text)
  const requested = /(?:最多|不超过|控制在)\s*(\d{1,4})\s*字/u.exec(text)
  let kind = 'chat'
  let targetChars = PUFF_REPLY_TARGET_CHARS
  if (/锐评|评价|点评/u.test(text) && !/总结|汇总|整理/u.test(text)) {
    kind = 'review'
    targetChars = short ? 45 : 60
  } else if (short) {
    targetChars = 45
  } else if (isGroupChatDigestRequest(text)) {
    kind = 'digest'
    targetChars = CROSS_GROUP_DIGEST_CHARS
  } else if (isDetailedAnswerRequest(text)) {
    kind = 'detail'
  } else if (/总结|概括|前瞻|分析|解释|说明|科普|复盘|战绩|为什么|怎么做|怎么办|步骤|区别|对比|比较|建议|推荐|阵容/u.test(text)) {
    kind = 'analysis'
  } else if (/是谁|是什么|是啥|啥意思|什么意思|介绍|查询|查一下|查查|版本|补丁|改动|技能|赛程|比分|哪里|哪天|多少|怎么|如何/u.test(text)) { kind = 'query' }
  if (requested && Number(requested[1]) > 0) targetChars = Math.min(targetChars, Number(requested[1]))
  const goal = kind === 'review' ? '随口短评，两三句带过，不列清单、不复述整段记录' : kind === 'chat'
    ? '自然接话，一句为主'
    : kind === 'query'
      ? '先给结论，保留必要条件'
      : kind === 'digest'
        ? '按人物和先后顺序说清，先给结论再补关键经过'
        : '先给结论，再讲清关键依据或步骤'
  const limit = targetChars === PUFF_REPLY_TARGET_CHARS ? '' : `，最多 ${targetChars} 字`
  return { kind, targetChars, note: kind === 'chat' && limit === '' ? '' : `回答：${goal}${limit}` }
}
