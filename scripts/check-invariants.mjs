/**
 * Executable repository invariants (zero dependencies):
 * INV-1 zero external runtime deps in lib/
 * INV-2 strict MVC boundary (lib/model must not import lib/controller or lib/index.js)
 * INV-3 no hardcoded secrets or machine-specific paths in lib/ and src/
 * INV-4 ComfyUI skill workflow registry <-> API graph <-> schema whitelist contract
 * INV-5 test HOME isolation
 * INV-6 plugin manifest consistency (package.json <-> cordis.patch.yml)
 *
 * Run with `node scripts/check-invariants.mjs`.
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
const SECRET_RE = /(sk-[A-Za-z0-9]{20,}|[A-Za-z]:[\\/](?:Users|Documents)[\\/][^\s'"`)]+)/
const PARAM_TYPES = new Set(['string', 'integer', 'number', 'boolean', 'enum', 'image'])

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function checkWorkflowRegistry(comfyDir, failures) {
  const tag = '[INV-4 workflow-contract]'
  const registryPath = join(comfyDir, 'registry.json')
  if (!existsSync(registryPath)) return

  let reg
  try { reg = readJson(registryPath) } catch (error) {
    failures.push(`${tag} registry.json is not valid JSON: ${error.message}`)
    return
  }
  if (!isPlainObject(reg) || !isPlainObject(reg.workflows) || Object.keys(reg.workflows).length === 0) {
    failures.push(`${tag} registry.json must have a non-empty "workflows" object`)
    return
  }

  const referenced = new Set()
  for (const [key, entry] of Object.entries(reg.workflows)) {
    if (!isPlainObject(entry) || typeof entry.file !== 'string' || typeof entry.schema !== 'string') {
      failures.push(`${tag} workflow "${key}" must declare string "file" and "schema"`)
      continue
    }
    for (const name of [entry.file, entry.schema]) {
      if (!name.endsWith('.json') || referenced.has(name)) {
        failures.push(`${tag} workflow "${key}" has duplicate or non-JSON asset "${name}"`)
      }
      referenced.add(name)
    }
    const apiPath = join(comfyDir, entry.file)
    const schemaPath = join(comfyDir, entry.schema)
    if (!existsSync(apiPath)) failures.push(`${tag} workflow "${key}" references missing API graph "${entry.file}"`)
    if (!existsSync(schemaPath)) failures.push(`${tag} workflow "${key}" references missing schema "${entry.schema}"`)
    if (!existsSync(apiPath) || !existsSync(schemaPath)) continue

    let graph
    let schema
    try { graph = readJson(apiPath) } catch (error) {
      failures.push(`${tag} "${entry.file}" is not valid JSON: ${error.message}`)
      continue
    }
    try { schema = readJson(schemaPath) } catch (error) {
      failures.push(`${tag} "${entry.schema}" is not valid JSON: ${error.message}`)
      continue
    }
    if (!isPlainObject(graph) || Object.keys(graph).length === 0) {
      failures.push(`${tag} "${entry.file}" must be a non-empty API graph object`)
      continue
    }
    for (const [nodeId, node] of Object.entries(graph)) {
      if (!isPlainObject(node) || typeof node.class_type !== 'string' || !isPlainObject(node.inputs)) {
        failures.push(`${tag} "${entry.file}" node "${nodeId}" must have class_type string and inputs object`)
      }
    }
    if (!isPlainObject(schema) || schema.file !== entry.file) {
      failures.push(`${tag} "${entry.schema}" schema.file must equal "${entry.file}"`)
      continue
    }
    if (!isPlainObject(schema.params) || Object.keys(schema.params).length === 0) {
      failures.push(`${tag} "${entry.schema}" must declare a non-empty params object`)
      continue
    }
    for (const [param, spec] of Object.entries(schema.params)) {
      const where = `${entry.schema} params.${param}`
      if (!isPlainObject(spec)) {
        failures.push(`${tag} ${where} must be an object`)
        continue
      }
      if (!PARAM_TYPES.has(spec.type)) failures.push(`${tag} ${where} has unsupported type "${String(spec.type)}"`)
      if (typeof spec.node !== 'string' || !isPlainObject(graph[spec.node])) {
        failures.push(`${tag} ${where} targets missing node "${String(spec.node)}"`)
        continue
      }
      if (typeof spec.field !== 'string' || !Object.prototype.hasOwnProperty.call(graph[spec.node].inputs, spec.field)) {
        failures.push(`${tag} ${where} targets missing input "${spec.node}.${String(spec.field)}"`)
      }
      if (spec.type === 'enum') {
        const options = spec.options
        const optionKeys = Array.isArray(options) ? options : (isPlainObject(options) ? Object.keys(options) : [])
        if (optionKeys.length === 0) failures.push(`${tag} ${where} enum options must be non-empty`)
        if (spec.default !== undefined && !optionKeys.includes(spec.default)) {
          failures.push(`${tag} ${where} default "${String(spec.default)}" is not an enum option`)
        }
      }
      if (spec.type === 'integer' && spec.default !== undefined && !Number.isInteger(spec.default)) {
        failures.push(`${tag} ${where} integer default must be an integer`)
      }
      if (spec.type === 'number' && spec.default !== undefined && (typeof spec.default !== 'number' || !Number.isFinite(spec.default))) {
        failures.push(`${tag} ${where} number default must be finite`)
      }
      if (spec.type === 'string' && spec.default !== undefined && typeof spec.default !== 'string') {
        failures.push(`${tag} ${where} string default must be a string`)
      }
      if (spec.type === 'boolean' && spec.default !== undefined && typeof spec.default !== 'boolean') {
        failures.push(`${tag} ${where} boolean default must be a boolean`)
      }
      if (typeof spec.default === 'number') {
        if (typeof spec.min === 'number' && spec.default < spec.min) failures.push(`${tag} ${where} default below min`)
        if (typeof spec.max === 'number' && spec.default > spec.max) failures.push(`${tag} ${where} default above max`)
      }
      if (typeof spec.min === 'number' && typeof spec.max === 'number' && spec.min > spec.max) {
        failures.push(`${tag} ${where} min > max`)
      }
    }
  }

  for (const file of readdirSync(comfyDir)) {
    if ((file.endsWith('.api.json') || file.endsWith('.schema.json')) && !referenced.has(file)) {
      failures.push(`${tag} unregistered workflow asset "${file}"`)
    }
  }
}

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

  // INV-4: ComfyUI skill workflow registry <-> API graph <-> schema whitelist contract
  checkWorkflowRegistry(join(root, 'lib', 'skills', 'comfy-image', 'workflows'), failures)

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
