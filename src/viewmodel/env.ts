import { useCallback, useEffect, useRef, useState } from 'react'
import { createRelaySettingsApi, type RelayEnvLogEntryView, type RelayEnvStatusView } from '../model/api.js'
const api = createRelaySettingsApi({ fetch: (input, init) => globalThis.fetch(input, init) })
export interface RelayEnvModel {
  env: RelayEnvStatusView | null
  entries: RelayEnvLogEntryView[]
  busy: boolean
  error: string | null
  notice: string | null
  webuiUrl: string | null
  refresh: () => void
  run: (action: string, options?: { confirm?: boolean; onDone?: () => void }) => void
  openWebui: () => void
}
export function useRelayEnv(): RelayEnvModel {
  const [env, setEnv] = useState<RelayEnvStatusView | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [webuiUrl, setWebuiUrl] = useState<string | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const load = useCallback(async (reportError = false) => {
    const result = await api.getEnv()
    if (!mounted.current) return
    if (result.ok) {
      setEnv(result.value)
      if (reportError) setError(null)
    } else if (reportError) { setError(result.error.message) }
  }, [])
  useEffect(() => { void load(true) }, [load])
  useEffect(() => {
    const timer = setInterval(() => { void load(false) }, 5000)
    return () => clearInterval(timer)
  }, [load])
  const running = busy || (env !== null && env.running !== null)
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => { void load(false) }, 2000)
    return () => clearInterval(timer)
  }, [running, load])
  const run = useCallback(async (action: string, options?: { confirm?: boolean; onDone?: () => void }) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    setWebuiUrl(null)
    const result = await api.envAction({ action, confirm: options?.confirm === true })
    if (!mounted.current) return
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setEnv(result.value.status)
    if (result.value.url !== undefined) {
      setWebuiUrl(result.value.url)
      setNotice('已生成 WebUI 链接。')
    } else if (result.value.accepted === true) {
      setNotice('已开始执行；完成后会自动刷新（日志见下方）。')
    } else { setNotice('动作已完成。') }
    options?.onDone?.()
  }, [])
  return {
    env,
    entries: env === null ? [] : env.log.entries,
    busy,
    error,
    notice,
    webuiUrl,
    refresh: () => { void load(true) },
    run: (action, options) => { void run(action, options) },
    openWebui: () => { void run('open-webui') },
  }
}
