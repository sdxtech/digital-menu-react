import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = (await readFile(new URL('../src/lib/api.ts', import.meta.url), 'utf8'))
  .replaceAll('import.meta.env', '({ PROD: false, VITE_API_URL: "http://localhost:3000" })')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
})
const api = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
const storage = () => {
  const values = new Map()
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
}

for (const scenario of ['logout', 'new-login', 'new-login-refresh-fails']) {
  test(`late refresh cannot change authentication after ${scenario}`, async () => {
    globalThis.localStorage = storage()
    globalThis.sessionStorage = storage()
    let redirects = 0
    let events = 0
    globalThis.window = { location: { pathname: '/chef', replace: () => redirects++ }, dispatchEvent: () => events++ }
    api.advanceAuthGeneration()
    sessionStorage.setItem('dm-auth-token', 'old-access')
    sessionStorage.setItem('dm-auth-refresh-token', 'old-refresh')
    let finishRefresh
    let started
    const ready = new Promise(resolve => { started = resolve })
    globalThis.fetch = async url => {
      if (url.endsWith('/auth/refresh')) {
        started()
        return new Promise(resolve => { finishRefresh = resolve })
      }
      return new Response('{}', { status: 401 })
    }
    const pending = api.apiFetch('/protected', undefined, 'old-access')
    const rejection = assert.rejects(pending, error => error.status === 401)
    await ready
    api.advanceAuthGeneration()
    sessionStorage.removeItem('dm-auth-token')
    sessionStorage.removeItem('dm-auth-refresh-token')
    if (scenario !== 'logout') {
      sessionStorage.setItem('dm-auth-token', 'new-access')
      sessionStorage.setItem('dm-auth-refresh-token', 'new-refresh')
    }
    finishRefresh(new Response(JSON.stringify({ accessToken: 'late-access', refreshToken: 'late-refresh' }), { status: scenario.endsWith('fails') ? 401 : 200 }))
    await rejection
    assert.equal(sessionStorage.getItem('dm-auth-token'), scenario === 'logout' ? null : 'new-access')
    assert.equal(sessionStorage.getItem('dm-auth-refresh-token'), scenario === 'logout' ? null : 'new-refresh')
    assert.equal(redirects, 0)
    assert.equal(events, 0)
  })
}

test('current-session refresh rotates storage and retries the request', async () => {
  globalThis.localStorage = storage()
  globalThis.sessionStorage = storage()
  const events = []
  globalThis.window = { location: { pathname: '/chef', replace: () => assert.fail('unexpected redirect') }, dispatchEvent: event => events.push(event) }
  api.advanceAuthGeneration()
  sessionStorage.setItem('dm-auth-refresh-token', 'old-refresh')
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/auth/refresh')) return new Response(JSON.stringify({ accessToken: 'rotated-access', refreshToken: 'rotated-refresh' }))
    return options.headers.get('Authorization') === 'Bearer rotated-access' ? new Response('{"ok":true}') : new Response('{}', { status: 401 })
  }
  assert.deepEqual(await api.apiFetch('/protected', undefined, 'old-access'), { ok: true })
  assert.equal(sessionStorage.getItem('dm-auth-token'), 'rotated-access')
  assert.equal(sessionStorage.getItem('dm-auth-refresh-token'), 'rotated-refresh')
  assert.equal(events.length, 1)
})
