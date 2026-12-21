/**
 * Executable documentation / skill reference integrity lint (zero dependencies).
 * Checks:
 *  - DOC-LINK: relative Markdown links resolve to existing files/directories
 *  - DOC-REF: inline code paths (docs/, lib/, scripts/, test/, skill-relative dirs) exist
 *  - DOC-PLACEHOLDER: skill templates only use COMFY_HOST / SKILL_DIR placeholders
 *  - DOC-FRONTMATTER: SKILL*.md declares YAML frontmatter with name / description / whenToUse
 *  - DOC-REGISTRY: every registered ComfyUI workflow key is discoverable in a skill document
 *
 * Run with `node scripts/check-docs.mjs`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const defaultRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const ALLOWED_PLACEHOLDERS = new Set(['COMFY_HOST', 'SKILL_DIR'])
const ROOT_PATH_RE = /(?:^|[\s`'"(])((?:docs|lib|scripts|test)\/[\w./-]+\.(?:json|mjs|tsx|md|js|py|ts|yml))/g
const SKILL_PATH_RE = /(?:^|[\s`'"(])((?:references|scripts|workflows)\/[\w./-]+\.(?:json|mjs|tsx|md|js|py|ts|yml))/g

function walkMd(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkMd(full))
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(full)
  }
  return out
}

function checkMarkdownFile(root, file, failures) {
  const relPath = relative(root, file).replace(/\\/g, '/')
  const text = readFileSync(file, 'utf8')
  const baseDir = dirname(file)

  for (const m of text.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const raw = m[1]
    if (/^(?:https?:|mailto:|#)/.test(raw) || raw.includes('{{')) continue
    const target = raw.split('#')[0]
    if (target === '') continue
    const resolved = resolve(baseDir, target)
    if (!existsSync(resolved)) {
      failures.push(`[DOC-LINK] ${relPath} link target missing: ${raw}`)
    }
  }

  for (const m of text.matchAll(/`([^`\n]+)`/g)) {
    const span = m[1]
    for (const pathMatch of span.matchAll(ROOT_PATH_RE)) {
      const candidate = pathMatch[1]
      if (candidate.includes('*') || candidate.includes('<') || candidate.includes('...')) continue
      if (!existsSync(join(root, candidate))) {
        failures.push(`[DOC-REF] ${relPath} references missing path: ${candidate}`)
      }
    }
    if (relPath.startsWith('lib/skills/')) {
      const skillDir = join(root, relPath.split('/').slice(0, 3).join('/'))
      for (const pathMatch of span.matchAll(SKILL_PATH_RE)) {
        const candidate = pathMatch[1]
        if (candidate.includes('*') || candidate.includes('<') || candidate.includes('...')) continue
        if (!existsSync(join(baseDir, candidate)) && !existsSync(join(skillDir, candidate)) && !existsSync(join(root, candidate))) {
          failures.push(`[DOC-REF] ${relPath} references missing skill path: ${candidate}`)
        }
      }
    }
  }

  for (const m of text.matchAll(/\{\{([^}]+)\}\}/g)) {
    if (!ALLOWED_PLACEHOLDERS.has(m[1])) {
      failures.push(`[DOC-PLACEHOLDER] ${relPath} uses unknown placeholder {{${m[1]}}}`)
    }
  }

  if (/SKILL[^/]*\.md$/.test(relPath)) {
    const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---/u)
    if (!front) {
      failures.push(`[DOC-FRONTMATTER] ${relPath} missing YAML frontmatter`)
    } else {
      for (const key of ['name', 'description', 'whenToUse']) {
        if (!new RegExp(`^${key}:`, 'm').test(front[1])) {
          failures.push(`[DOC-FRONTMATTER] ${relPath} frontmatter missing "${key}"`)
        }
      }
    }
  }
}

export function checkDocs(root = defaultRoot) {
  const failures = []
  const targets = [
    join(root, 'README.md'),
    ...walkMd(join(root, 'docs')),
    ...walkMd(join(root, 'lib', 'skills')),
  ].filter((file) => existsSync(file))

  for (const file of targets) checkMarkdownFile(root, file, failures)

  const registryPath = join(root, 'lib', 'skills', 'comfy-image', 'workflows', 'registry.json')
  if (existsSync(registryPath)) {
    try {
      const reg = JSON.parse(readFileSync(registryPath, 'utf8'))
      const workflows = reg && typeof reg.workflows === 'object' && !Array.isArray(reg.workflows) ? reg.workflows : {}
      const skillText = targets
        .filter((file) => relative(root, file).replace(/\\/g, '/').startsWith('lib/skills/'))
        .map((file) => readFileSync(file, 'utf8'))
        .join('\n')
      for (const key of Object.keys(workflows)) {
        if (!skillText.includes(key)) {
          failures.push(`[DOC-REGISTRY] workflow key "${key}" is not mentioned in any skill document`)
        }
      }
    } catch (error) {
      failures.push(`[DOC-REGISTRY] cannot parse registry.json: ${error.message}`)
    }
  }

  return { failures, files: targets.length }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { failures, files } = checkDocs()
  if (failures.length > 0) {
    for (const msg of failures) console.error('FAIL:', msg)
    process.exit(1)
  }
  console.log(`check-docs OK: ${files} markdown files checked, links/refs/placeholders/frontmatter/registry references valid`)
}
