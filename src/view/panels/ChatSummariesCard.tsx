import { useEffect, useState, type ReactElement } from 'react'
import { Block, Button, Card, Row, Select, TextInput, Toggle } from '../controls.js'
import { useChatSummaries } from '../../viewmodel/chat-summaries.js'
import type { RelaySettingsModel } from '../../viewmodel/settings.js'

export function ChatSummariesCard({ model }: { model: RelaySettingsModel }): ReactElement {
  const groups = model.status?.config.groups ?? []
  const state = useChatSummaries(groups)
  const { view } = state
  const [offpeakOnly, setOffpeakOnly] = useState(true)
  const [enabled, setEnabled] = useState(true)
  const [daily, setDaily] = useState('800')
  const [weekly, setWeekly] = useState('1500')
  const [date, setDate] = useState('')
  const [kind, setKind] = useState<'daily' | 'weekly'>('daily')
  useEffect(() => {
    if (!view) return
    setOffpeakOnly(view.config.offpeakOnly); setEnabled(view.config.enabled); setDaily(String(view.config.dailyChars)); setWeekly(String(view.config.weeklyChars))
  }, [view?.groupId, view?.config.enabled, view?.config.offpeakOnly, view?.config.dailyChars, view?.config.weeklyChars])
  useEffect(() => { setDate('') }, [state.groupId])
  return <Card>
    <Block><h4 className="qqr-subhead">每日 / 每周聊天总结</h4>
      <p className="qqr-hint">仅存本地，不发群。上海时间每天 00:15 后归档前一天，每周一汇总上周；重新启动后自动补齐近期缺失。日报优先合并交接条，缺口补读聊天；周报合并日报并跟进约定。没有文字素材时不调用模型。</p>
    </Block>
    <Row label="选择群"><Select value={String(state.groupId)} onChange={value => state.setGroupId(Number(value))} options={groups.map(id => ({ value: String(id), label: String(id) }))} /></Row>
    {view ? <>
      <Row label="自动生成"><Toggle checked={enabled} onChange={setEnabled} ariaLabel="自动生成日报和周报" /></Row>
      <Row label="仅低谷时段归档" hint="工作日避开 9–12、14–18 点，周末全天可跑；手动补做也遵守。"><Toggle checked={offpeakOnly} onChange={setOffpeakOnly} /></Row>
      <Row label="日报字数" hint="200–2000 字"><TextInput value={daily} onChange={setDaily} inputMode="numeric" /></Row>
      <Row label="周报字数" hint="500–4000 字"><TextInput value={weekly} onChange={setWeekly} inputMode="numeric" /></Row>
      <Block><Button disabled={state.busy || !Number.isInteger(Number(daily)) || Number(daily) < 200 || Number(daily) > 2000 || !Number.isInteger(Number(weekly)) || Number(weekly) < 500 || Number(weekly) > 4000} onClick={() => { void state.act({ action: 'configure', config: { enabled, offpeakOnly, dailyChars: Number(daily), weeklyChars: Number(weekly) } }) }}>保存归档设置</Button></Block>
      <Row label="手动补做"><Select value={kind} onChange={value => setKind(value as 'daily' | 'weekly')} options={[{ value: 'daily', label: '日报' }, { value: 'weekly', label: '周报' }]} /></Row>
      <Row label="日期" hint={kind === 'weekly' ? '填写已结束一周的周一日期' : '填写已经结束的日期'}><TextInput value={date} onChange={setDate} placeholder={kind === 'daily' ? view.yesterday : view.previousWeek} /></Row>
      <Block><div className="qqr-headline">
        <Button disabled={state.busy || !!view.running} onClick={() => { void state.act({ action: 'generate', kind, day: date || (kind === 'daily' ? view.yesterday : view.previousWeek) }) }}>{view.running ? '归档中…' : '生成 / 补齐总结'}</Button>
        <Button variant="outline" onClick={() => { void state.load() }}>刷新</Button>
      </div><p className="qqr-hint">{view.running || '当前没有归档任务'} · 保存目录：{view.directory}</p></Block>
      {view.reports.map(report => <Block key={report.kind + report.day}>
        <details><summary>{report.kind === 'daily' ? '日报' : '周报'} · {report.day} · {report.records} 条记录{report.empty ? '（无文字内容）' : ''}</summary>
          {report.sourceVersion === 2 && report.kind === 'daily' ? <p className="qqr-hint">素材：{report.sourceHandoffs?.length ?? 0} 份交接条；补读 {report.uncoveredRecords ?? 0} 条未覆盖记录。</p> : null}
          {report.missingDays?.length ? <p className="qqr-hint">原始日志缺失：{report.missingDays.join('、')}。这些日期不能视为无人聊天。</p> : null}
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontFamily: 'inherit' }}>{report.text || '没有可总结的文字记录'}</pre>
        </details>
      </Block>)}
    </> : <Block>选择群后读取归档</Block>}
    {state.error || view?.error ? <Block><p role="alert">{state.error || view?.error}</p></Block> : null}
  </Card>
}
