/** 用户于 2026-10-30 明确要求写入的社区资料，不冒充 Wiki 核验结果。 */
export const OW_COMMUNITY = [
  {
    id: 'yjjpp', name: 'YJJPP（炮炮／何浩佳）', kind: 'streamer',
    aliases: ['泡神', '炮炮', 'YJJPP', '何浩佳'],
    summary: '前 OW 职业选手、游戏主播，本名何浩佳，曾效力 iG、MY 等战队，是 OW 早期明星选手。退役后转型主播，活跃项目已不限于 OW。“泡神”不是固定常用外号，更多是谐音联想；按本群提供的叫法指向炮炮，不能据此认成群主。',
    caveat: '社区称呼有语境，不代表所有社区都固定使用“泡神”指 YJJPP。',
  },
  {
    id: 'leave', name: 'Leave（黄馨）', kind: 'player',
    aliases: ['开神', 'Leave', '黄馨'],
    summary: '用户提供的社区叫法中，“开神”通常指 Leave，也可能是玩梗。在孤雪等人的直播切片或社区讨论中偶有出现，用于调侃或称赞某位选手“开了”般的表现；并非像“雪神”那样稳定指向单一人物。',
    caveat: '歧义称呼：默认说明通常指 Leave；具体切片也可能在说别人，必要时问上下文。',
  },
  {
    id: 'jinanpiwang', name: '济南屁王（PVA）', kind: 'streamer',
    aliases: ['屁王', 'PVA', '济南屁王'],
    summary: 'OW 主播，以铁拳玩法和娱乐风格为主，以“不是本人”等直播梗闻名，是社区梗文化中的知名人物。用户提供的评价是知名度高、风评较娱乐化。',
    caveat: '娱乐风格与风评属于用户提供的社区评价，不当作客观定论。',
  },
  {
    id: 'dadingge', name: '大丁哥（猪皇）', kind: 'streamer',
    aliases: ['猪皇', '大丁哥'],
    summary: 'OW 主播，早期虎牙主播，以路霸（猪）专精和高水平玩法著称。社区曾用“破坏游戏体验”形容其路霸水平，此说法是夸张评价。',
    caveat: '“破坏游戏体验”是对玩法水平的社区夸张评价，不表示违规。',
  },
].map(entry => ({ ...entry, sources: [], provenance: '用户提供，2026-10-30 明确授权写入；非 Wiki 独立核验', configuredAt: '2026-10-30' }))
