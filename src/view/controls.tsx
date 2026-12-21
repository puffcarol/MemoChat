import type { ReactElement, ReactNode } from 'react'
import type { StatusLine, StatusTone } from '../viewmodel/settings.js'
export function StatusDot({ tone }: { tone: StatusTone }): ReactElement {
  return <span className="qqr-dot" data-tone={tone} aria-hidden="true" />
}
export function Button(props: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  variant?: 'ghost' | 'primary' | 'outline'
  title?: string
}): ReactElement {
  return (
    <button
      type="button"
      className="qqr-btn"
      data-variant={props.variant ?? 'ghost'}
      onClick={props.onClick}
      disabled={props.disabled === true}
      title={props.title}
    >
      {props.children}
    </button>
  )
}
export function Card({ children }: { children: ReactNode }): ReactElement {
  return <div className="qqr-card">{children}</div>
}
export function Row(props: {
  label: string
  hint?: string
  children: ReactNode
}): ReactElement {
  return (
    <div className="qqr-row">
      <div className="qqr-row-text">
        <span className="qqr-label">{props.label}</span>
        {props.hint !== undefined ? <span className="qqr-hint">{props.hint}</span> : null}
      </div>
      <div className="qqr-control">{props.children}</div>
    </div>
  )
}
export function Block({ children }: { children: ReactNode }): ReactElement {
  return <div className="qqr-block">{children}</div>
}
export function Line(props: { tone?: 'ok' | 'warn' | 'error' | 'muted'; role?: 'alert' | 'status'; children: ReactNode }): ReactElement {
  return (
    <p className="qqr-line" data-tone={props.tone ?? 'muted'} role={props.role}>
      {props.children}
    </p>
  )
}
export function StatusLineView({ line }: { line: StatusLine }): ReactElement {
  return (
    <span className="qqr-status">
      <StatusDot tone={line.tone} />
      <span>{line.text}</span>
    </span>
  )
}
export function Toggle(props: {
  checked: boolean
  onChange: (value: boolean) => void
  ariaLabel?: string
  disabled?: boolean
}): ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.ariaLabel}
      className="qqr-toggle"
      data-on={props.checked ? 'true' : 'false'}
      disabled={props.disabled === true}
      onClick={() => { props.onChange(!props.checked) }}
    >
      <span className="qqr-toggle-knob" aria-hidden="true" />
    </button>
  )
}
export function TextArea(props: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  rows?: number
  ariaLabel?: string
}): ReactElement {
  return (
    <textarea
      className="qqr-textarea"
      value={props.value}
      placeholder={props.placeholder}
      rows={props.rows ?? 4}
      spellCheck={false}
      aria-label={props.ariaLabel}
      onChange={(event) => { props.onChange(event.target.value) }}
    />
  )
}
export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
  title?: string
}
export function Select(props: {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  ariaLabel?: string
}): ReactElement {
  return (
    <select
      className="qqr-select"
      value={props.value}
      aria-label={props.ariaLabel}
      onChange={(event) => { props.onChange(event.target.value) }}
    >
      {props.options.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled === true} title={option.title}>
          {option.label}
        </option>
      ))}
    </select>
  )
}
export function TextInput(props: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  type?: 'text' | 'password'
  inputMode?: 'numeric' | 'decimal'
  autoComplete?: string
  ariaLabel?: string
  disabled?: boolean
}): ReactElement {
  return (
    <input
      className="qqr-input"
      type={props.type ?? 'text'}
      value={props.value}
      placeholder={props.placeholder}
      inputMode={props.inputMode}
      autoComplete={props.autoComplete ?? 'off'}
      spellCheck={false}
      aria-label={props.ariaLabel}
      disabled={props.disabled === true}
      onChange={(event) => { props.onChange(event.target.value) }}
    />
  )
}
