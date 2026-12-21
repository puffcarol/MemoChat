/**
 * Executable repository invariants — replaces unstructured prose rules from
 * docs/architecture.md, docs/puff-defense.md, docs/test-isolation.md, and
 * lib/skills/comfy-image/references/workflow-contracts.md.
 *
 * Zero external dependencies; runs under `node scripts/check-invariants.mjs`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const defaultRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

function walk(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (entry.isFile()) out.push(full)
  }
  return out
}

const IMPORT_RE = /(?:import\s+(?:[\s\S]*?\s+from\s+)?|import\s*\()\s*['"]([^'"]+)['"]/g
const SECRET_RE = /(sk-[A-Za-z0-9]{20,}|D:\/aPROGRAM|D:\\aPROGRAM|C:\\Users\\pfe|C:\/Users\/pfe)/

export function checkInvariants(root = defaultRoot) {
  const failures = []
  const rel = (p) => relative(root, p).replace(/\\/g, '/')

  const libFiles = walk(join(root, 'lib')).filter((f) => f.endsWith('.js') && !f.endsWith('client.js'))

  // INV-1: Zero external runtime dependencies in lib/ (only node:* or relative imports)
  for (const file of libFiles) {
    const src = readFileSync(file, 'utf8')
    for (const m of src.matchAll(IMPORT_RE)) {
      const spec = m[1]
      if (!spec.startsWith('node:') && !spec.startsWith('./') && !spec.startsWith('../')) {
        failures.push(`[INV-1 zero-deps] ${rel(file)} imports external package "${spec}"`)
      }
    }
  }

  // INV-2: Strict MVC boundary — lib/model/* must never import lib/controller/* or lib/index.js
  const modelFiles = libFiles.filter((f) => rel(f).startsWith('lib/model/'))
  for (const file of modelFiles) {
    const src = readFileSync(file, 'utf8')
    for (const m of src.matchAll(IMPORT_RE)) {
      const spec = m[1]
      if (spec.includes('/controller/') || spec.endsWith('/index.js') || spec === '../index.js') {
        failures.push(`[INV-2 layer-boundary] ${rel(file)} imports upward layer "${spec}"`)
      }
    }
  }

  // INV-3: No hardcoded secrets or machine-specific paths in lib/ or src/
  const prodFiles = [
    ...libFiles,
    ...walk(join(root, 'src')).filter((f) => /\.(ts|tsx|js)$/.test(f)),
  ]
  for (const file of prodFiles) {
    const src = readFileSync(file, 'utf8')
    const hit = src.match(SECRET_RE)
    if (hit) {
      failures.push(`[INV-3 no-secrets-or-local-paths] ${rel(file)} contains "${hit[0]}"`)
    }
  }

  // INV-4: ComfyUI skill workflow registry integrity (every referenced api/schema exists & parses)
  const comfyDir = join(root, 'lib', 'skills', 'comfy-image', 'workflows')
  const registryPath = join(comfyDir, 'registry.json')
  if (existsSync(registryPath)) {
    try {
      const reg = JSON.parse(readFileSync(registryPath, 'utf8'))
      const items = Array.isArray(reg) ? reg : (Array.isArray(reg.workflows) ? reg.workflows : Object.values(reg))
      for (const item of items) {
        if (!item || typeof item !== 'object') continue
        for (const key of ['api', 'apiFile', 'schema', 'schemaFile', 'template']) {
          const ref = item[key]
          if (typeof ref === 'string' && ref.endsWith('.json')) {
            const target = existsSync(join(comfyDir, ref)) ? join(comfyDir, ref) : join(comfyDir, '..', ref)
            if (!existsSync(target)) {
              failures.push(`[INV-4 workflow-contract] registry.json references missing file "${ref}"`)
            } else {
              JSON.parse(readFileSync(target, 'utf8'))
            }
          }
        }
      }
    } catch (err) {
      failures.push(`[INV-4 workflow-contract] invalid JSON in comfy workflows: ${err.message}`)
    }
  }

  // INV-5: Test HOME isolation — tests mutating HOME directly must use isolateHome helper
  const testFiles = walk(join(root, 'test')).filter((f) => f.endsWith('.test.js'))
  for (const file of testFiles) {
    const src = readFileSync(file, 'utf8')
    if (/process\.env\.HOME\s*=/.test(src) && !src.includes('isolateHome')) {
      failures.push(`[INV-5 home-isolation] ${rel(file)} mutates process.env.HOME without isolateHome`)
    }
  }

  // INV-6: Plugin manifest consistency (package.json <-> cordis.patch.yml)
  const pkgPath = join(root, 'package.json')
  const patchPath = join(root, 'cordis.patch.yml')
  if (existsSync(pkgPath) && existsSync(patchPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
    const patch = readFileSync(patchPath, 'utf8')
    if (!patch.includes(`id: ${pkg.name}`) || !patch.includes(`name: ${pkg.name}`)) {
      failures.push(`[INV-6 manifest] cordis.patch.yml missing id/name for "${pkg.name}"`)
    }
  }

  return failures
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const failures = checkInvariants()
  if (failures.length > 0) {
    for (const msg of failures) console.error('FAIL:', msg)
    process.exit(1)
  }
  console.log('check-invariants OK: all 6 static architecture/security/contract invariants passed')
}
