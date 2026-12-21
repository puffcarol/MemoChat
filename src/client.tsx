import { RelaySettingsPage } from './view/SettingsPage.js'
export const name = 'dsh-qq-relay'
export const inject = ['slots']
interface SlotsLike {
  inject(name: string, register: () => unknown): unknown
  register(options: Record<string, unknown>, component: unknown): () => void
}
interface ClientContextLike { get?: (name: string) => unknown }
const BUNDLE_NAME = 'dsh-qq-relay'
export function apply(ctx: unknown): void {
  const context = ctx as ClientContextLike
  const slots = context?.get?.('slots') as SlotsLike | undefined
  if (slots === undefined || typeof slots.inject !== 'function' || typeof slots.register !== 'function') return
  try {
    slots.inject('plugins.bundle.config', () => slots.register(
      { name: 'plugins.bundle.config', key: BUNDLE_NAME },
      RelaySettingsPage,
    ))
  } catch {
  }
}
