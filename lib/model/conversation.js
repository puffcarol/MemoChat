/** Conversational context is data, not management instructions. */
export function shouldSkipConversationReply(value) {
  const text=String(value??'').trim()
  if (!text || text.startsWith('[[跳过]]')) return true
  const plain=text.replace(/\[\[表情:[^\]]+\]\]/gu,'').replace(/[，,。.!！~～\s]/gu,'')
  return /^(?:那)?我(?:先|这会儿就)?(?:安静待着(?:有事喊我一声)?|不插嘴了|(?:去)?一边(?:呆|待)着(?:去了)?|在旁边(?:呆|待)着(?:就好)?|先不打扰你们了)$/u.test(plain)
}

export function selectConversationContext(records, messages, {now=Date.now(),selfId='',max=8}={}) {
  const incoming=Array.isArray(messages)?messages:[]
  const focus=String(incoming.at(-1)?.userId??'')
  if (!focus) return []
  const currentIds=new Set(incoming.map(x=>String(x.messageId??'')))
  const referenced=new Set(incoming.map(x=>String(x.replyToId??'')).filter(Boolean))
  const rows=(Array.isArray(records)?records:[]).filter(x=>x&&typeof x.text==='string'&&x.text.trim()&&now-x.time<=300000&&x.time<=now&&!currentIds.has(String(x.messageId??'')))
  const byId=new Map(rows.map(x=>[String(x.messageId??''),x]))
  for(let depth=0;depth<3;depth++) for(const id of [...referenced]) {
    const next=byId.get(id)?.replyToId
    if(next) referenced.add(String(next))
  }
  let lastHuman=null
  return rows.filter(row=>{
    const bot=row.role==='bot'||String(row.userId)===String(selfId)
    if(!bot)lastHuman=row
    if(referenced.has(String(row.messageId)))return true
    if(bot)return !shouldSkipConversationReply(row.text)&&String(lastHuman?.userId)===focus&&row.time-lastHuman.time<=60000
    return String(row.userId)===focus
  }).slice(-max)
}
