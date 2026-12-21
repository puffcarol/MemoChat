import { useCallback, useEffect, useRef, useState } from 'react'
import { createRelaySettingsApi, type ChatSummaryAction, type ChatSummaryView } from '../model/api.js'

export function useChatSummaries(groups: number[]) {
  const [groupId, setGroupId] = useState(groups[0] ?? 0)
  const [view, setView] = useState<ChatSummaryView | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const selected = useRef(groupId)
  selected.current = groupId
  const api = useRef(createRelaySettingsApi({ fetch: (...args) => globalThis.fetch(...args) })).current
  useEffect(() => { if (!groups.includes(groupId)) setGroupId(groups[0] ?? 0) }, [groups.join(','), groupId])
  const load = useCallback(async () => {
    if (!groupId) return
    try {
      const result = await api.getSummaries(groupId)
      if (selected.current !== groupId) return
      if (result.ok) { setView(result.value); setError('') } else setError(result.error.message)
    } catch { if (selected.current === groupId) setError('读取归档失败') }
  }, [groupId, api])
  useEffect(() => {
    setView(null)
    void load()
    const timer = setInterval(() => { void load() }, 5000)
    return () => clearInterval(timer)
  }, [load])
  const act = useCallback(async (input: Omit<ChatSummaryAction, 'groupId'>) => {
    setBusy(true); setError('')
    try {
      const result = await api.summaryAction({ ...input, groupId })
      if (selected.current !== groupId) return
      if (result.ok) setView(result.value)
      else setError(result.error.message)
    } catch { if (selected.current === groupId) setError('归档操作失败') }
    finally { setBusy(false) }
  }, [groupId, api])
  return { groupId, setGroupId, view, error, busy, act, load }
}
