import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemberDirectory } from '../lib/model/member-directory.js'
import { createGroupMemoryReader } from '../lib/model/memory.js'

test('one group file preserves manual entries during refresh and retrieves both sections', () => {
  const root = mkdtempSync(join(tmpdir(), 'unified-memory-'))
  try {
    const dir = join(root, '.qq-relay', 'memory')
    mkdirSync(dir, { recursive: true })
    const entries = [{ id: 'title', kind: 'person', subjects: ['1'], aliases: ['队长'], text: '专属头衔队长' }]
    writeFileSync(join(dir, '100.members.json'), JSON.stringify({ version: 1, members: [{ qq: '1', card: '旧名', aliases: ['旧名'] }] }))
    writeFileSync(join(dir, '100.entries.json'), JSON.stringify({ version: 1, entries }))
    const directory = createMemberDirectory(() => root)
    directory.update('100', [{ user_id: 1, card: '新名' }, { user_id: 2, card: '新人#123' }])
    const data = JSON.parse(readFileSync(join(dir, '100.json'), 'utf8'))
    assert.deepEqual(data.entries, entries)
    assert.equal(data.members.length, 2)
    assert.equal(existsSync(join(dir, '100.members.json')), false)
    assert.equal(existsSync(join(dir, '100.entries.json')), false)
    directory.update('100', [{ user_id: 1, card: '又改名' }])
    assert.deepEqual(JSON.parse(readFileSync(join(dir, '100.json'), 'utf8')).entries, entries)
    const reader = createGroupMemoryReader({ projectDirFor: () => root, membersFor: directory.read })
    assert.match(reader.retrieveFor('100', [{ text: '队长' }]), /专属头衔队长/u)
    assert.match(reader.retrieveFor('100', [{ text: '新人' }]), /新人#123/u)
    const standalone = createGroupMemoryReader({ projectDirFor: () => root })
    assert.match(standalone.retrieveFor('100', [{ text: '新人' }]), /新人#123/u)
    writeFileSync(join(dir, '100.json'), '{broken')
    assert.throws(() => directory.update('100', [{ user_id: 1, card: '覆盖' }]))
    assert.equal(readFileSync(join(dir, '100.json'), 'utf8'), '{broken')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
