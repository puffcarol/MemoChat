import test from 'node:test'
import assert from 'node:assert/strict'
import { selectConversationContext, shouldSkipConversationReply } from '../lib/model/conversation.js'
test('silence marker and stock retreat are silent, ordinary replies survive',()=>{
  for(const text of ['[[跳过]]','[[跳过]] [[表情:可爱]]','我先安静待着，有事喊我一声','我这会儿就不插嘴了','那我一边呆着去了']) assert.equal(shouldSkipConversationReply(text),true)
  assert.equal(shouldSkipConversationReply('选了个猩猩，结果还是舍不得离开正面'),false)
})
test('focus speaker and explicit reply survive, unrelated classmate and bot reply do not',()=>{
  const rows=[{messageId:'1',userId:'b',text:'去上课了',time:100}, {messageId:'2',userId:'bot',role:'bot',text:'路上当心',time:101},{messageId:'3',userId:'a',text:'猩猩不跳后排',time:102},{messageId:'4',userId:'bot',role:'bot',text:'只在正面蹭',time:103},{messageId:'5',userId:'b',text:'我到教室了',time:104}]
  assert.deepEqual(selectConversationContext(rows,[{userId:'a',messageId:'6',text:'不开团'}],{now:110,selfId:'bot'}).map(x=>x.messageId),['3','4'])
  assert.ok(selectConversationContext(rows,[{userId:'a',messageId:'6',replyToId:'1'}],{now:110,selfId:'bot'}).some(x=>x.messageId==='1'))
})
test('history expires and incoming messages are not duplicated',()=>{
 assert.deepEqual(selectConversationContext([{messageId:'1',userId:'a',time:1,text:'old'}],[{messageId:'1',userId:'a'}],{now:400000}),[])
})
