import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
export const RELAY_DIR_NAME = '.qq-relay'
const GITIGNORE_CONTENT = '*\n'
export function projectDirFor({ config, mapping = null, groupId }) {
  const key = String(groupId)
  const entry = mapping !== null && typeof mapping?.get === 'function' ? mapping.get(groupId) : undefined
  if (entry !== undefined && entry !== null
    && typeof entry.workspacePath === 'string' && entry.workspacePath !== '') { return entry.workspacePath }
  const groupWorkspaces = config?.groupWorkspaces
  if (groupWorkspaces !== null && typeof groupWorkspaces === 'object') {
    const configured = groupWorkspaces[key]
    if (typeof configured === 'string' && configured !== '') return configured
  }
  return typeof config?.workspace === 'string' ? config.workspace : ''
}
export function relayDirOf(projectDir) { return join(projectDir, RELAY_DIR_NAME) }
export function chatRootFor(projectDir) { return join(relayDirOf(projectDir), 'chat') }
export function chatDirFor(projectDir, groupId) { return join(chatRootFor(projectDir), String(groupId)) }
export function ensureRelayDir(projectDir, { logger = null } = {}) {
  if (typeof projectDir !== 'string' || projectDir === '') throw new Error('ensureRelayDir 需要项目目录')
  if (!isAbsolute(projectDir)) throw new Error('项目目录必须是绝对路径：' + projectDir)
  const relayDir = relayDirOf(projectDir)
  mkdirSync(relayDir, { recursive: true })
  const ignoreFile = join(relayDir, '.gitignore')
  if (!existsSync(ignoreFile)) {
    try {
      writeFileSync(ignoreFile, GITIGNORE_CONTENT, 'utf8')
    } catch (error) {
      try { logger?.warn?.('[relay] 写入 .qq-relay/.gitignore 失败：' + String(error?.message ?? error)) } catch {}
    }
  }
  return relayDir
}
