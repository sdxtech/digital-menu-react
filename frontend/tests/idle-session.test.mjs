import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = (await readFile(new URL('../src/lib/idle-session.ts', import.meta.url), 'utf8'))
  .replace("import { apiFetch, ApiError, AUTH_TOKEN_REFRESHED_EVENT } from './api'", 'const { apiFetch, ApiError, AUTH_TOKEN_REFRESHED_EVENT } = globalThis.idleApi')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
})

for (const event of ['keydown', 'scroll', 'pointermove']) {
  test(`${event} updates activity with bounded requests and preserves the final timestamp`, async () => {
    let now = 1000000
    let lastActivityAt = now
    const originalNow = Date.now
    Date.now = () => now
    const handlers = new Map()
    let tick
    const calls = []
    globalThis.document = {
      visibilityState: 'visible', hasFocus: () => true,
      addEventListener: (name, callback) => handlers.set(name, callback),
      removeEventListener: () => {},
    }
    globalThis.window = {
      addEventListener: () => {}, removeEventListener: () => {},
      setInterval: callback => { tick = callback; return 1 }, clearInterval: () => {},
    }
    globalThis.BroadcastChannel = class { postMessage() {} close() {} }
    globalThis.idleApi = {
      ApiError: class extends Error {},
      apiFetch: async (path, options) => {
        calls.push(path)
        if (options?.body) lastActivityAt = JSON.parse(options.body).activityAt
        return { sid: 'one', timeoutMs: 480 * 60000, lastActivityAt, serverNow: now }
      },
    }
    const module = await import(`data:text/javascript;base64,${Buffer.from(outputText + `\n// ${event}`).toString('base64')}`)
    const cleanup = module.startIdleSession('token', () => assert.fail('unexpected expiry'))
    const flush = () => new Promise(resolve => setImmediate(resolve))
    try {
      await flush()
      for (let index = 1; index <= 100; index++) {
        now = 1000000 + index * 500
        handlers.get(event)({ isTrusted: true })
        tick()
        await flush()
      }
      assert.equal(calls.filter(path => path === '/auth/activity').length, 0)
      now = 1060000
      tick()
      await flush()
      assert.equal(calls.filter(path => path === '/auth/activity').length, 1)
      assert.equal(lastActivityAt, 1050000)
      document.visibilityState = 'hidden'
      now = 1070000
      handlers.get(event)({ isTrusted: true })
      now = 1120000
      tick()
      await flush()
      assert.equal(calls.filter(path => path === '/auth/activity').length, 1)
      handlers.get('visibilitychange')()
      await flush()
      const afterHidden = calls.length
      now += 1000
      tick()
      await flush()
      assert.equal(calls.length, afterHidden)
    } finally { cleanup(); Date.now = originalNow }
  })
}
