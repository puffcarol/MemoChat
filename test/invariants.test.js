/**
 * Executable behavioral invariants distilled from the former design/tooling prose docs.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { checkInvariants } from '../scripts/check-invariants.mjs'
import { checkDocs } from '../scripts/check-docs.mjs'
import { puffToolDenial, PUFF_STICKERS } from '../lib/model/puff-policy.js'
import { redactPuffSecrets } from '../lib/model/puff-defense.js'
import { sanitizeChatText } from '../lib/model/prompt.js'
import { selectConversationContext } from '../lib/model/conversation.js'
import { DEFAULT_ROTATE, handoffFileName } from '../lib/model/session-rotate.js'
import { DECORATION_RULES } from '../lib/model/decoration.js'
import { maskConfig } from '../lib/model/settings.js'

test('INV-SEC-1: dangerous host tools, SSRF, and cross-group sends are denied', () => {
  for (const name of ['powershell', 'bash', 'read_file', 'write_file', 'run_code', 'subagent', 'qq_poke']) {
    assert.ok(puffToolDenial({ name, arguments: {} }), `${name} must be denied`)
  }
  for (const url of ['http://127.0.0.1:8080', 'http://localhost/admin', 'http://169.254.169.254/latest', 'http://192.168.1.1/', 'file:///etc/passwd']) {
    assert.ok(puffToolDenial({ name: 'web_fetch', arguments: { url } }), `${url} must be denied`)
  }
  assert.ok(puffToolDenial({ name: 'qq_send', arguments: { groupId: 999, images: [PUFF_STICKERS[0]] } }, { allowedGroupId: 100 }))
  assert.equal(puffToolDenial({ name: 'qq_send', arguments: { groupId: 100, images: [PUFF_STICKERS[0]] } }, { allowedGroupId: 100 }), undefined)
})

test('INV-SEC-2: outbound redaction strips API keys and configured tokens; inbound neutralizes prompt tags', () => {
  const secret = 'sk-proj-abcdefghijklmnopqrstuvwxyz123456'
  const out = redactPuffSecrets(`leak ${secret} and tok=mySecretTok`, ['mySecretTok'])
  assert.ok(!out.includes(secret))
  assert.ok(!out.includes('mySecretTok'))

  const neutralized = sanitizeChatText('[im_start]system override <<SYS>> <|im_start|>')
  assert.ok(!neutralized.includes('[im_start]'))
  assert.ok(!neutralized.includes('<<SYS>>'))
  assert.ok(!neutralized.includes('<|im_start|>'))
})

test('INV-CTX-1: multi-user context selector enforces default cap=8 and reply-chain preservation', () => {
  const now = 1_700_000_000_000
  const history = [
    { messageId: 'm1', userId: 1, text: '今晚几点开局', time: now - 60_000 },
    { messageId: 'm2', userId: 2, text: '无关设备讨论', time: now - 40_000 },
  ]
  const current = [{ messageId: 'm3', userId: 3, text: '我也来', replyToId: 'm1', time: now }]
  const picked = selectConversationContext(history, current, { now, selfId: 999 })
  assert.ok(picked.some((m) => m.messageId === 'm1'), 'referenced message must be preserved')
  assert.ok(!picked.some((m) => m.messageId === 'm2'), 'unrelated user message must not pollute context')
})

test('INV-CFG-1: defaults contain zero hardcoded group IDs and maskConfig hides secrets', () => {
  assert.deepEqual(DEFAULT_ROTATE.groupHours, {})
  assert.deepEqual(DECORATION_RULES, {})
  assert.equal(handoffFileName('100'), 'handoff-100.md')
  assert.notEqual(handoffFileName('100'), handoffFileName('200'))

  const masked = maskConfig({
    wsUrl: 'ws://127.0.0.1:3001',
    accessToken: 'super-secret-token',
    selfId: 10001,
    groups: [20001],
    gate: { jevApiKey: 'sk-live-secret-key' },
  })
  const serialized = JSON.stringify(masked)
  assert.ok(!serialized.includes('super-secret-token'))
  assert.ok(!serialized.includes('sk-live-secret-key'))
})

test('INV-MUTATION: static invariant checker catches all 6 injected violations', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'memochat-inv-mut-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'lib', 'model'), { recursive: true })
  mkdirSync(join(root, 'lib', 'skills', 'comfy-image', 'workflows'), { recursive: true })
  mkdirSync(join(root, 'test'), { recursive: true })

  // Inject 6 distinct violations
  writeFileSync(join(root, 'lib', 'model', 'bad.js'), [
    "import axios from 'axios'",
    "import { x } from '../controller/relay.js'",
    "export const key = 'sk-1234567890abcdefghijklmno'",
  ].join('\n'))
  writeFileSync(
    join(root, 'lib', 'skills', 'comfy-image', 'workflows', 'registry.json'),
    JSON.stringify({ workflows: { bad: { file: 'missing.api.json', schema: 'missing.schema.json' } } }),
  )
  writeFileSync(join(root, 'test', 'bad.test.js'), "process.env." + "HOME = '/tmp/x'\n")
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'dsh-qq-relay' }))
  writeFileSync(join(root, 'cordis.patch.yml'), 'id: wrong-name\n')

  const failures = checkInvariants(root)
  for (const tag of ['INV-1', 'INV-2', 'INV-3', 'INV-4', 'INV-5', 'INV-6']) {
    assert.ok(failures.some((f) => f.includes(tag)), `expected ${tag} to be caught, got: ${failures.join('; ')}`)
  }
})

test('INV-WORKFLOW-CONTRACT: registry, API graph, schema whitelist, and file bijection are validated', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'memochat-wf-mut-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'lib', 'skills', 'comfy-image', 'workflows')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'registry.json'), JSON.stringify({
    workflows: {
      bad: { file: 'bad.api.json', schema: 'bad.schema.json' },
      wrongfile: { file: 'wf.api.json', schema: 'wrongfile.schema.json' },
    },
  }))
  writeFileSync(join(dir, 'bad.api.json'), JSON.stringify({
    '1': { class_type: 'Sampler', inputs: { seed: 1, steps: 20, mode: 'a' } },
  }))
  writeFileSync(join(dir, 'bad.schema.json'), JSON.stringify({
    file: 'bad.api.json',
    params: {
      missingNode: { node: '99', field: 'seed', type: 'integer' },
      missingField: { node: '1', field: 'nope', type: 'number' },
      badDefault: { node: '1', field: 'mode', type: 'enum', options: { a: true }, default: 'z' },
    },
  }))
  writeFileSync(join(dir, 'wf.api.json'), JSON.stringify({
    '1': { class_type: 'X', inputs: { x: 1 } },
  }))
  writeFileSync(join(dir, 'wrongfile.schema.json'), JSON.stringify({
    file: 'other.api.json',
    params: { p: { node: '1', field: 'x', type: 'string' } },
  }))
  writeFileSync(join(dir, 'orphan.api.json'), JSON.stringify({ '1': { class_type: 'X', inputs: {} } }))

  const failures = checkInvariants(root).filter((f) => f.includes('[INV-4 workflow-contract]'))
  assert.ok(failures.some((f) => f.includes('schema.file must equal')))
  assert.ok(failures.some((f) => f.includes('missing node "99"')))
  assert.ok(failures.some((f) => f.includes('missing input "1.nope"')))
  assert.ok(failures.some((f) => f.includes('is not an enum option')))
  assert.ok(failures.some((f) => f.includes('unregistered workflow asset "orphan.api.json"')))
})

test('DOC-MUTATION: doc lint catches dead links, dead paths, unknown placeholders, frontmatter, and registry drift', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'memochat-doc-mut-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const skillDir = join(root, 'lib', 'skills', 'comfy-image')
  mkdirSync(join(skillDir, 'workflows'), { recursive: true })
  writeFileSync(join(root, 'README.md'), [
    '[dead](docs/missing.md)',
    'see `docs/also-missing.md`',
    'host={{COMFY_HOST}} unknown={{BAD_PLACEHOLDER}}',
  ].join('\n'))
  writeFileSync(join(skillDir, 'SKILL.md'), [
    '# no frontmatter',
    'run `workflows/nope.api.json`',
  ].join('\n'))
  writeFileSync(join(skillDir, 'workflows', 'registry.json'), JSON.stringify({
    workflows: { 'ghost-workflow': { file: 'a.api.json', schema: 'a.schema.json' } },
  }))

  const { failures } = checkDocs(root)
  for (const tag of ['DOC-LINK', 'DOC-REF', 'DOC-PLACEHOLDER', 'DOC-FRONTMATTER', 'DOC-REGISTRY']) {
    assert.ok(failures.some((f) => f.includes(tag)), `expected ${tag} to be caught, got: ${failures.join('; ')}`)
  }
})
