/**
 * 「行为」二级页：出向文本切分 / 直通前缀 / 闸门参数与实时状态（client View 层）。
 */

import type { ReactElement } from 'react'

import { Block, Card, Line, Row, Select, TextArea, TextInput, Toggle } from '../controls.js'
import { formatAgo, formatClockTime } from '../../model/form.js'
import type { RelaySettingsModel } from '../../viewmodel/settings.js'

/** 闸门每群实时状态表（只读，5 秒轮询）。 */
function GateStatusCard({ model }: { model: RelaySettingsModel }): ReactElement | null {
  const gate = model.status?.gate ?? null
  if (gate === null || gate.groups.length === 0) return null
  return (
    <Card>
      <Block>
        <h4 className="qqr-subhead">闸门实时状态</h4>
        <p className="qqr-hint">
          待评估 {gate.pendingMessages} 条 / {gate.pendingGroups} 群 · 活动定时器 {gate.timers}
          {' · '}待派发 {gate.queue} · 待发送 {gate.sendQueue}
        </p>
        <div className="qqr-scroll">
          <table className="qqr-table">
            <thead>
              <tr>
                <th className="qqr-th">群号</th>
                <th className="qqr-th">待评估</th>
                <th className="qqr-th">最近发言</th>
                <th className="qqr-th">冷却</th>
                <th className="qqr-th">状态</th>
              </tr>
            </thead>
            <tbody>
              {gate.groups.map((group) => (
                <tr key={group.groupId}>
                  <td className="qqr-td">{group.groupId}</td>
                  <td className="qqr-td">{group.pending}</td>
                  <td className="qqr-td">{formatAgo(group.lastBotSpeakAt) || '未发言'}</td>
                  <td className="qqr-td">
                    {group.cooldownUntil > Date.now() ? '冷却至 ' + formatClockTime(group.cooldownUntil) : '—'}
                  </td>
                  <td className="qqr-td">
                    {group.dshBusy ? '忙（有轮次在跑）' : group.evaluating ? '评估中' : '空闲'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Block>
    </Card>
  )
}

/** 会话轮换状态表（只读 + 手动换会话，5 秒轮询）。 */
export function RotateStatusCard({ model }: { model: RelaySettingsModel }): ReactElement | null {
  const state = model.rotate
  const view = state.view
  const groups = view?.groups ?? []
  if (view === null) return null
  const reasonLabel = (reason: string): string => {
    if (reason === 'schedule') return '到时间'
    if (reason === 'calls') return '轮数到'
    if (reason === 'context') return '上下文大'
    return ''
  }
  return (
    <Card>
      <Block>
        <h4 className="qqr-subhead">手动重开群对话 / 自动轮换</h4>
        <p className="qqr-hint">
          会话按「寿命 / 轮数 / 上下文」到点自动换：换之前旧会话写一条交接条，新会话第一轮带上它。
          这里只读；「立即换会话」等于 /new + 交接条，正在跑一轮时会拒绝。
        </p>
        {state.error !== null ? <Line tone="error">{state.error}</Line> : null}
        {state.notice !== null ? <Line tone="ok">{state.notice}</Line> : null}
      </Block>
      {groups.length === 0
        ? <Line tone="muted">还没有群的会话数据（重启后第一轮对话才会计数）。</Line>
        : (
          <div className="qqr-scroll">
            <table className="qqr-table">
              <thead>
                <tr>
                  <th className="qqr-th">群号</th>
                  <th className="qqr-th">会话</th>
                  <th className="qqr-th">已活</th>
                  <th className="qqr-th">轮数</th>
                  <th className="qqr-th">上下文</th>
                  <th className="qqr-th">状态</th>
                  <th className="qqr-th">操作</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => {
                  const running = state.rotatingGroupId === group.groupId
                  const status = group.busy
                    ? '忙（有轮次在跑）'
                    : group.due
                      ? '这轮就换'
                      : group.reason !== ''
                        ? '到点（' + reasonLabel(group.reason) + '），等安静'
                        : '正常'
                  return (
                    <tr key={group.groupId}>
                      <td className="qqr-td">{group.groupId}</td>
                      <td className="qqr-td qqr-mono">{group.sessionId === '' ? '—' : group.sessionId.slice(-8)}</td>
                      <td className="qqr-td">{group.startedAt > 0 ? formatAgo(group.startedAt) : '—'}</td>
                      <td className="qqr-td">{group.tracked ? group.calls : '—'}</td>
                      <td className="qqr-td">
                        {group.contextTokens > 0 ? (group.contextTokens / 10000).toFixed(1) + ' 万' : '—'}
                      </td>
                      <td className="qqr-td">{status}</td>
                      <td className="qqr-td">
                        <button
                          type="button"
                          className="qqr-btn"
                          disabled={running || group.busy || group.sessionId === ''}
                          onClick={() => { model.rotateNow(group.groupId) }}
                        >
                          {running ? '换会话中…' : '重开对话并交接'}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
    </Card>
  )
}

/** 行为配置。 */
export function BehaviorPanel({ model }: { model: RelaySettingsModel }): ReactElement {
  const { form, updateField } = model
  const presets = model.status?.agentPresets ?? null
  const presetItems = presets?.items ?? []
  const presetOptions = [
    { value: '', label: '不指定（跟随 DSH 默认）' },
    ...presetItems.map((preset) => ({
      value: preset.id,
      label: (preset.name !== '' ? preset.name : preset.id) + (preset.broken !== '' ? '（不可用）' : ''),
      disabled: preset.broken !== '',
      title: preset.broken !== '' ? preset.broken : preset.description,
    })),
  ]
  if (form.agentPreset !== '' && !presetItems.some((preset) => preset.id === form.agentPreset)) {
    presetOptions.push({ value: form.agentPreset, label: form.agentPreset + '（不在名册中）', disabled: false })
  }
  const gateConfig = model.status?.config.gate ?? null
  const keySource = gateConfig?.jevApiKeySource ?? 'none'
  const keyHint = keySource === 'env'
    ? '当前来自环境变量 ' + (gateConfig?.jevApiKeyEnv ?? 'OPENROUTER_API_KEY')
    : keySource === 'config'
      ? '当前来自本页保存的配置'
      : '当前未配置'
  const presetNote = presets === null || !presets.supported
    ? <Line tone="warn">当前宿主没有提供 agent preset 服务（可能版本过旧或不是 Web bundle）：预设选择不会生效，轻量人设仍可用。</Line>
    : presets.missing
      ? <Line tone="warn">配置里的预设不在当前名册里：下次建会话会退回 DSH 默认预设。</Line>
      : null
  return (
    <div className="qqr-panel">
      <Card>
        <Row label="回发文本切分上限" hint="100..20000 字符；超长回复按此切分成多条">
          <TextInput
            value={form.replyChunkSize}
            onChange={(value) => { updateField('replyChunkSize', value) }}
            inputMode="numeric"
            ariaLabel="回发文本切分上限"
          />
        </Row>
        <Row label="直通命令前缀" hint="逗号分隔；群消息以此开头时绕过闸门直接进 DSH">
          <TextInput
            value={form.commandPrefixes}
            onChange={(value) => { updateField('commandPrefixes', value) }}
            placeholder="/dsh"
            ariaLabel="直通命令前缀"
          />
        </Row>
      </Card>
      <Card>
        <Block>
          <h4 className="qqr-subhead">消息闸门</h4>
          <Line tone={model.gateLine.tone === 'ok' ? 'ok' : model.gateLine.tone === 'warn' ? 'warn' : 'muted'}>
            {model.gateLine.text}
          </Line>
        </Block>
        <Row label="普通消息去抖窗口" hint="同一波消息合并等待，0..60s（如 3s / 500ms）">
          <TextInput
            value={form.gateDebounce}
            onChange={(value) => { updateField('gateDebounce', value) }}
            placeholder="5s"
            ariaLabel="普通消息去抖窗口"
          />
        </Row>
        <Row label="最小发言间隔" hint="距上次发言不足该间隔时延后评估，0..60m（如 10s / 45s）">
          <TextInput
            value={form.gateFastMinReplyInterval}
            onChange={(value) => { updateField('gateFastMinReplyInterval', value) }}
            placeholder="45s"
            ariaLabel="最小发言间隔"
          />
        </Row>
        <Row label="jev 接话阈值" hint="0..1；越高越保守（默认 0.7）">
          <TextInput
            value={form.gateJevThreshold}
            onChange={(value) => { updateField('gateJevThreshold', value) }}
            inputMode="decimal"
            placeholder="0.7"
            ariaLabel="jev 接话阈值"
          />
        </Row>
        <Row label="jev 模型 id" hint="决策模型 id（默认 typesafe/jev-1.14）；指向兼容代理时填对方的模型名">
          <TextInput
            value={form.gateJevModel}
            onChange={(value) => { updateField('gateJevModel', value) }}
            placeholder="typesafe/jev-1.14"
            ariaLabel="jev 模型 id"
          />
        </Row>
        <Row label="jev 分类器地址" hint="Decisions API 地址，必须 https（默认 OpenRouter；可指向兼容代理）">
          <TextInput
            value={form.gateJevEndpoint}
            onChange={(value) => { updateField('gateJevEndpoint', value) }}
            placeholder="https://openrouter.ai/api/alpha/decisions"
            ariaLabel="jev 分类器地址"
          />
        </Row>
        <Row label="OpenRouter API key" hint="只写不读；留空表示不修改。地址 / 模型 / key / 阈值保存后都立即热切换（不用重启）">
          <TextInput
            value={form.gateJevApiKey}
            onChange={(value) => { updateField('gateJevApiKey', value) }}
            type="password"
            autoComplete="new-password"
            placeholder={gateConfig?.jevApiKeyConfigured ? '已配置；留空表示不修改' : '未配置'}
            ariaLabel="OpenRouter API key"
          />
        </Row>
        <Line tone={keySource === 'none' ? (model.status?.gate?.enabled ? 'warn' : 'muted') : 'ok'}>
          jev API key：{keyHint}；不填时继续用环境变量兜底。
        </Line>
      </Card>
      <Card>
        <Block>
          <h4 className="qqr-subhead">角色与人设</h4>
          <p className="qqr-hint">
            所有群共用一个 DSH agent preset；切换后只影响之后新建的会话（群里发 /new，或到「项目」页点「重新绑定」）。
            下拉包含 DSH 内置预设和「预设」页里插件管理的预设（自带一个「QQ 群聊」）。
          </p>
          {presetNote}
        </Block>
        <Row label="默认 Agent 预设" hint="空 = 跟随 DSH 默认；preset 在会话创建时固定">
          <Select
            value={form.agentPreset}
            onChange={(value) => { updateField('agentPreset', value) }}
            options={presetOptions}
            ariaLabel="默认 Agent 预设"
          />
        </Row>
        <Row label="启用轻量人设" hint="每轮 prompt 前注入；默认关闭；不依赖 profile 改动">
          <Toggle
            checked={form.personaEnabled}
            onChange={model.setPersonaEnabled}
            ariaLabel="启用轻量人设"
          />
        </Row>
        <Block>
          <TextArea
            value={form.personaText}
            onChange={(value) => { updateField('personaText', value) }}
            placeholder="例如：你是群里的猫娘助手，说话带「喵」，可以偶尔发一个表情。"
            rows={4}
            ariaLabel="轻量人设文本"
          />
          <p className="qqr-hint">
            人设文本最多 4000 字符，开启时不能为空；它叠加在系统提示词里的预设人设之上，适合补群内角色设定。
            平台约定（最终回复自动回发、不要用 qq_send 往本群发）始终会附在 prompt 末尾。
          </p>
        </Block>
      </Card>
      <Card>
        <Block>
          <h4 className="qqr-subhead">代答（@ 特定的人）</h4>
          <p className="qqr-hint">
            开启后，群里有人 @ 名单里的人、且 TA 最近没在本群说话时，机器人代 TA 回应（默认关闭）。
            名单之外的 @ 别人消息只记聊天记录，不会触发会话。
          </p>
        </Block>
        <Row label="开启代答" hint="默认关闭；开启时下面至少填一个目标">
          <Toggle
            checked={form.proxyEnabled}
            onChange={model.setProxyEnabled}
            ariaLabel="开启代答"
          />
        </Row>
        <Row label="代答目标" hint="QQ 号或群名片 / 昵称，逗号分隔（如 10003, 群主）">
          <TextInput
            value={form.proxyTargets}
            onChange={(value) => { updateField('proxyTargets', value) }}
            placeholder="10003, 群主"
            ariaLabel="代答目标"
          />
        </Row>
        <Row label="沉默窗口" hint="TA 多久没在本群发言才代答；0s = 总是代答（如 10m / 30m）">
          <TextInput
            value={form.proxySilenceWindow}
            onChange={(value) => { updateField('proxySilenceWindow', value) }}
            placeholder="10m"
            ariaLabel="代答沉默窗口"
          />
        </Row>
      </Card>
      <Card>
        <Block>
          <h4 className="qqr-subhead">会话轮换</h4>
          <p className="qqr-hint">
            一个群固定一个会话的话，上下文只涨不降，每轮都要重发整段历史——这是花钱的主因。
            到点自动换会话：先让旧会话写一条交接条（事件 / 称呼关系 / 人物近况 / 没接完 / 梗 / 基调 / 别踩的线），
            新会话第一轮带上它。上海时间默认 06:01 / 12:01 / 18:01 / 00:01开始交接，忙时等安静，不硬切。
          </p>
          {model.status?.config.rotateSupported === false
            ? <Line tone="warn">当前 host 没返回 rotate 配置（旧版本）：这些字段保存后不会生效，需要重启 DSH。</Line>
            : null}
        </Block>
        <Row label="开启会话轮换" hint="默认开启；关掉就退回「一个会话用到底」">
          <Toggle
            checked={form.rotateEnabled}
            onChange={model.setRotateEnabled}
            ariaLabel="开启会话轮换"
          />
        </Row>
        <Row label="交接整点" hint="上海时间，逗号分隔；24 = 次日 0 点；统一延后 1 分钟。到点且安静就交接，忙时顺延。">
          <TextInput value={form.rotateHours} onChange={(value) => { updateField('rotateHours', value) }} placeholder="6,12,18,24" />
        </Row>
        <Row label="安静窗口" hint="30s..24h；触发后至少安静这么久才真换（如 10m）">
          <TextInput
            value={form.rotateIdle}
            onChange={(value) => { updateField('rotateIdle', value) }}
            placeholder="10m"
            ariaLabel="安静窗口"
          />
        </Row>
        <Row label="交接条字数" hint="120..2000；默认 1000，短了容易丢细节，长了会稀释注意力">
          <TextInput
            value={form.rotateHandoffChars}
            onChange={(value) => { updateField('rotateHandoffChars', value) }}
            inputMode="numeric"
            placeholder="1000"
            ariaLabel="交接条字数"
          />
        </Row>
      </Card>
      <RotateStatusCard model={model} />
      <GateStatusCard model={model} />
    </div>
  )
}
