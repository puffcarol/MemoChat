import test from 'node:test'
import assert from 'node:assert/strict'
import { homedir, tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { isolateHome } from './support/home.js'

test('test home changes the OS home and restores both environment variables', () => {
  const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  const original = homedir()
  const dir = mkdtempSync(join(tmpdir(), 'relay-home-'))
  let restore
  try {
    restore = isolateHome(dir)
    assert.equal(homedir(), dir)
    assert.equal(process.env.HOME, dir)
    assert.equal(process.env.USERPROFILE, dir)
  } finally {
    restore?.()
    rmSync(dir, { recursive: true, force: true })
  }
  assert.equal(homedir(), original)
  assert.deepEqual({ HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }, before)
})
