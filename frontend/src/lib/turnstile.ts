import { apiFetch } from './api'

type TurnstileApi = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string
  remove: (id: string) => void
  reset: (id: string) => void
}

type RecaptchaApi = {
  render: (element: HTMLElement, options: Record<string, unknown>) => number
  reset: (id: number) => void
}

const captchaErrorMessage = (code: string) => {
  const messages: Record<string, string> = {
    '110100':
      'Turnstile site key is invalid. Check the frontend configuration.',
    '110110':
      'Turnstile site key was not found. Check the frontend configuration.',
    '110200': 'This hostname is not allowed in the Turnstile widget settings.',
    '110600':
      'Security verification timed out. Check your device clock and try again.',
    '110620': 'Security verification timed out. Please try again.',
    '200100': 'Check your device clock, reload the page, and try again.',
    '200500':
      'Unable to load Turnstile. Check whether your browser or network blocks challenges.cloudflare.com.',
    '400020':
      'Turnstile site key is invalid. Check the frontend configuration.',
    '400021':
      'The Turnstile widget region does not match the verification script.',
    '400070': 'The Turnstile site key is disabled. Check the widget settings.',
  }
  const safeCode = /^\d{6}$/.test(code) ? code : 'unknown'
  const message =
    messages[safeCode] ?? 'Security verification failed. Please try again.'
  return `${message} (Turnstile ${safeCode})`
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
    grecaptcha?: RecaptchaApi
    spicesCaptchaReady?: () => void
  }
}

let scriptPromise: Promise<void> | undefined
let active = false
let exportAccessToken: string | null = null

export const setExportAccessToken = (token: string | null) => {
  exportAccessToken = token
}

const loadScript = (google: boolean) => {
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    const url = google
      ? 'https://www.google.com/recaptcha/api.js'
      : 'https://challenges.cloudflare.com/turnstile/v0/api.js'
    script.src = `${url}?render=explicit&onload=spicesCaptchaReady`
    script.async = true
    const timer = window.setTimeout(() => {
      script.remove()
      delete window.spicesCaptchaReady
      reject(new Error('Security verification timed out. Please try again.'))
    }, 15000)
    window.spicesCaptchaReady = () => {
      clearTimeout(timer)
      delete window.spicesCaptchaReady
      resolve()
    }
    script.onerror = () => {
      clearTimeout(timer)
      script.remove()
      delete window.spicesCaptchaReady
      reject(
        new Error('Unable to load security verification. Please try again.'),
      )
    }
    document.head.appendChild(script)
  }).catch((error: unknown) => {
    scriptPromise = undefined
    throw error
  })
  return scriptPromise
}

export const requestCaptcha = async (
  action: 'login' | 'export',
): Promise<string | null> => {
  if (active) return null
  const provider =
    (import.meta.env.VITE_CAPTCHA_PROVIDER as string | undefined)?.trim() ||
    'turnstile'
  if (!['turnstile', 'recaptcha'].includes(provider))
    throw new Error(
      'Security verification provider is not configured correctly.',
    )
  const google = provider === 'recaptcha'
  const sitekey = (
    google
      ? import.meta.env.VITE_RECAPTCHA_SITE_KEY
      : import.meta.env.VITE_TURNSTILE_SITE_KEY
  ) as string | undefined
  if (!sitekey) throw new Error('Security verification is not configured.')
  active = true
  try {
    await loadScript(google)
    return await new Promise<string | null>((resolve, reject) => {
      const dialog = document.createElement('dialog')
      dialog.className =
        'turnstile-dialog rounded-xl border border-border bg-white p-6 text-slate-900 shadow-xl'
      const title = document.createElement('h2')
      title.textContent =
        action === 'login' ? 'Verify before login' : 'Verify before export'
      title.className = 'mb-4 text-lg font-semibold'
      const widget = document.createElement('div')
      widget.style.minHeight = '78px'
      const cancel = document.createElement('button')
      cancel.textContent = 'Cancel'
      cancel.className = 'mt-4 rounded border px-4 py-2'
      dialog.append(title, widget, cancel)
      const backdrop = document.createElement('div')
      if (google) {
        backdrop.className = 'fixed inset-0 z-[999] bg-slate-900/35'
        dialog.classList.add('recaptcha-dialog')
        document.body.appendChild(backdrop)
      }
      document.body.appendChild(dialog)
      let removeWidget: (() => void) | undefined
      let resetWidget: (() => void) | undefined
      let successTimer: number | undefined
      let settled = false
      const finish = (token: string | null, error?: Error) => {
        if (settled) return
        settled = true
        window.clearTimeout(successTimer)
        window.cancelAnimationFrame(renderFrame)
        document.removeEventListener('keydown', onEscape)
        removeWidget?.()
        dialog.close()
        dialog.remove()
        backdrop.remove()
        if (error) reject(error)
        else resolve(token)
      }
      cancel.onclick = () => finish(null)
      const onEscape = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          finish(null)
        }
      }
      dialog.oncancel = (event) => {
        event.preventDefault()
        finish(null)
      }
      if (google) {
        document.addEventListener('keydown', onEscape)
        // Google mounts image challenges outside this dialog. The native modal
        // top layer would block interaction with those challenge frames.
        dialog.show()
      } else {
        dialog.showModal()
      }
      const renderFrame = window.requestAnimationFrame(() => {
        try {
          const options = {
            sitekey,
            callback: (token: string) => {
              if (settled || successTimer !== undefined) return
              successTimer = window.setTimeout(() => finish(token), 800)
            },
            'error-callback': (code: string) =>
              finish(
                null,
                new Error(
                  google
                    ? 'Google reCAPTCHA could not complete verification. Check your connection and try again.'
                    : captchaErrorMessage(code),
                ),
              ),
            'expired-callback': () => {
              window.clearTimeout(successTimer)
              successTimer = undefined
              resetWidget?.()
            },
          }
          if (google) {
            if (!window.grecaptcha)
              throw new Error('Unable to load Google reCAPTCHA.')
            const id = window.grecaptcha.render(widget, {
              ...options,
              size: 'normal',
            })
            resetWidget = () => window.grecaptcha?.reset(id)
            removeWidget = resetWidget
          } else {
            if (!window.turnstile)
              throw new Error('Unable to load security verification.')
            const id = window.turnstile.render(widget, {
              ...options,
              action,
              size: 'flexible',
            })
            resetWidget = () => window.turnstile?.reset(id)
            removeWidget = () => window.turnstile?.remove(id)
          }
        } catch (error) {
          finish(
            null,
            error instanceof Error
              ? error
              : new Error('Security verification failed.'),
          )
        }
      })
    })
  } finally {
    active = false
  }
}

export const verifyBrowserExport = async () => {
  if (!exportAccessToken) throw new Error('Sign in before exporting.')
  const token = await requestCaptcha('export')
  if (!token) return false
  await apiFetch(
    '/exports/verify',
    { method: 'POST', headers: { 'X-Turnstile-Token': token } },
    exportAccessToken,
  )
  return true
}
