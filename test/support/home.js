import assert from 'node:assert/strict'
import { homedir } from 'node:os'

/** Tests run sequentially within each test file; Node isolates files in separate processes. */
export function isolateHome(dir) {
  const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  const restore = () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  process.env.HOME = dir
  process.env.USERPROFILE = dir
  try { assert.equal(homedir(), dir, 'Refusing to run integration tests outside the temporary home') }
  catch (error) { restore(); throw error }
  return restore
}
