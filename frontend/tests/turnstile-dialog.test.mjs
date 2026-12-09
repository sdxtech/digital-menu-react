import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const source = (await readFile(new URL('../src/lib/turnstile.ts', import.meta.url), 'utf8'))
  .replace("import { apiFetch } from './api'", 'const apiFetch = () => Promise.resolve({})')
  .replaceAll('import.meta.env', 'captchaTestEnvironment')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
})

const setup = (provider = 'turnstile') => {
  const timers = new Map()
  const frames = new Map()
  const elements = []
  let sequence = 0
  let callbacks
  let removedWidgets = 0
  let loadedScript
  let renderedProvider
  const window = {
    setTimeout(callback, delay) { const id = ++sequence; timers.set(id, { callback, delay }); return id },
    clearTimeout(id) { timers.delete(id) },
    requestAnimationFrame(callback) { const id = ++sequence; frames.set(id, callback); return id },
    cancelAnimationFrame(id) { frames.delete(id) },
    grecaptcha: {
      render(_element, options) { callbacks = options; renderedProvider = 'recaptcha'; return 0 },
      reset() { removedWidgets++ },
    },
    turnstile: {
      render(_element, options) { callbacks = options; renderedProvider = 'turnstile'; return 'widget' },
      remove() { removedWidgets++ },
      reset() {},
    },
  }
  const document = {
    createElement(tag) {
      const element = {
        tag, style: {}, classList: { add() {} }, children: [], removed: false, open: false,
        append(...children) { this.children.push(...children) },
        showModal() { this.open = true; this.modal = true },
        show() { this.open = true; this.modal = false },
        close() { this.open = false },
        remove() { this.removed = true },
      }
      elements.push(element)
      return element
    },
    head: { appendChild(script) { loadedScript = script.src; window.spicesCaptchaReady() } },
    addEventListener() {},
    removeEventListener() {},
    body: { appendChild() {} },
  }
  const exports = {}
  vm.runInNewContext(outputText, { exports, window, document, clearTimeout: window.clearTimeout,
    captchaTestEnvironment: { VITE_CAPTCHA_PROVIDER: provider, VITE_TURNSTILE_SITE_KEY: 'test-site-key', VITE_RECAPTCHA_SITE_KEY: 'google-site-key' },
  })
  return {
    request: exports.requestCaptcha,
    timers,
    frames,
    get dialog() { return elements.find(element => element.tag === 'dialog') },
    get loadedScript() { return loadedScript },
    get renderedProvider() { return renderedProvider },
    get callbacks() { return callbacks },
    get removedWidgets() { return removedWidgets },
    render() { for (const callback of frames.values()) callback(); frames.clear() },
  }
}

const nextTurn = () => new Promise(resolve => setImmediate(resolve))

test('keeps the widget visible for 800ms after success before returning its token', async () => {
  const page = setup()
  let resolved = false
  const pending = page.request('login').then(value => { resolved = true; return value })
  await nextTurn()
  assert.equal(page.dialog.open, true)
  assert.equal(page.dialog.children[1].style.minHeight, '78px')
  assert.equal(page.callbacks, undefined)
  page.render()
  assert.equal(page.callbacks.size, 'flexible')
  page.callbacks.callback('verified-token')
  page.callbacks.callback('duplicate-token')
  await nextTurn()
  assert.equal(resolved, false)
  assert.equal(page.removedWidgets, 0)
  assert.equal(page.timers.size, 1)
  const timer = [...page.timers.values()][0]
  assert.equal(timer.delay, 800)
  timer.callback()
  assert.equal(await pending, 'verified-token')
  assert.equal(page.removedWidgets, 1)
  assert.equal(page.dialog.removed, true)
})

test('cancellation during the success delay prevents continuing with the token', async () => {
  const page = setup()
  const pending = page.request('export')
  await nextTurn()
  page.render()
  page.callbacks.callback('verified-token')
  page.dialog.children[2].onclick()
  assert.equal(await pending, null)
  assert.equal(page.timers.size, 0)
  page.callbacks.callback('late-token')
  assert.equal(page.timers.size, 0)
  assert.equal(page.removedWidgets, 1)
})

test('cancellation before rendering removes the scheduled iframe creation', async () => {
  const page = setup()
  const pending = page.request('login')
  await nextTurn()
  page.dialog.children[2].onclick()
  assert.equal(await pending, null)
  assert.equal(page.frames.size, 0)
  assert.equal(page.callbacks, undefined)
})

test('Google selection loads only Google and renders a checkbox that waits for user verification', async () => {
  const page = setup('recaptcha')
  let resolved = false
  const pending = page.request('login').then(token => { resolved = true; return token })
  await nextTurn()
  assert.match(page.loadedScript, /^https:\/\/www.google.com\/recaptcha\/api.js\?/)
  assert.equal(page.dialog.modal, false)
  page.render()
  assert.equal(page.renderedProvider, 'recaptcha')
  assert.equal(page.callbacks.sitekey, 'google-site-key')
  assert.equal(page.callbacks.size, 'normal')
  assert.equal(page.callbacks.action, undefined)
  await nextTurn()
  assert.equal(resolved, false)
  assert.equal(page.timers.size, 0)
  page.callbacks.callback('google-token')
  ;[...page.timers.values()][0].callback()
  assert.equal(await pending, 'google-token')
  assert.equal(page.removedWidgets, 1)
})

test('an unsupported provider fails before showing a widget', async () => {
  const page = setup('other')
  await assert.rejects(page.request('login'), /provider is not configured correctly/)
  assert.equal(page.dialog, undefined)
})
