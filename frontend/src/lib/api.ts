const configuredApiBaseUrl = (
  import.meta.env.VITE_API_URL as string | undefined
)?.trim()

if (import.meta.env.PROD && !configuredApiBaseUrl) {
  throw new Error('VITE_API_URL must be defined for production builds.')
}

export const apiBaseUrl = configuredApiBaseUrl ?? 'http://localhost:3000'

export class ApiError extends Error {
  status: number
  retryAfter?: number

  constructor(message: string, status: number, retryAfter?: number) {
    super(message)
    this.status = status
    this.retryAfter = retryAfter
  }
}

const AUTH_STORAGE_KEYS = [
  'dm-auth-user',
  'dm-auth-token',
  'dm-auth-refresh-token',
]
const TOKEN_KEY = 'dm-auth-token'
const REFRESH_TOKEN_KEY = 'dm-auth-refresh-token'
export const AUTH_TOKEN_REFRESHED_EVENT = 'dm-auth-token-refreshed'
export const EULA_REQUIRED_EVENT = 'dm-eula-required'
let hasRedirected = false
let authGeneration = 0
export const advanceAuthGeneration = () => {
  authGeneration += 1
  refreshPromise = null
  hasRedirected = false
}
export const currentAuthGeneration = () => authGeneration
let refreshPromise: Promise<string | null> | null = null

const clearAuthStorage = () => {
  AUTH_STORAGE_KEYS.forEach((key) => {
    localStorage.removeItem(key)
    sessionStorage.removeItem(key)
  })
}

const handleUnauthorized = () => {
  if (hasRedirected) return
  hasRedirected = true
  clearAuthStorage()
  if (
    typeof window !== 'undefined' &&
    !window.location.pathname.startsWith('/login')
  ) {
    window.location.replace('/login')
  }
}

const readRefreshToken = () => {
  try {
    return sessionStorage.getItem(REFRESH_TOKEN_KEY) ?? localStorage.getItem(REFRESH_TOKEN_KEY)
  } catch {
    return null
  }
}

const hasPersistentSession = () => {
  try {
    return Boolean(
      localStorage.getItem(REFRESH_TOKEN_KEY) ??
        localStorage.getItem(TOKEN_KEY),
    )
  } catch {
    return false
  }
}

const tryRefreshAccessToken = async () => {
  if (refreshPromise) return refreshPromise

  const generation = authGeneration
  const request = (async () => {
    try {
      const refreshToken = readRefreshToken()
      const response = await fetch(`${apiBaseUrl}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(refreshToken ? { refreshToken } : {}),
      })
      if (!response.ok) return null

      const data = (await response.json()) as {
        accessToken?: string
        refreshToken?: string
      }
      const nextAccessToken = data?.accessToken
      if (!nextAccessToken || generation !== authGeneration) return null

      const storage = hasPersistentSession() ? localStorage : sessionStorage
      const otherStorage = storage === localStorage ? sessionStorage : localStorage
      storage.setItem(TOKEN_KEY, nextAccessToken)
      otherStorage.removeItem(TOKEN_KEY)
      if (data?.refreshToken) {
        storage.setItem(REFRESH_TOKEN_KEY, data.refreshToken)
        otherStorage.removeItem(REFRESH_TOKEN_KEY)
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent<string>(AUTH_TOKEN_REFRESHED_EVENT, {
            detail: nextAccessToken,
          }),
        )
      }
      return nextAccessToken
    } catch {
      return null
    } finally {
      if (generation === authGeneration) refreshPromise = null
    }
  })()
  refreshPromise = request
  return request
}

const buildHeaders = (options?: RequestInit, accessToken?: string) => {
  const headers = new Headers(options?.headers ?? {})

  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`)
  }

  const hasBody =
    options?.body !== undefined &&
    options?.body !== null &&
    !(options.body instanceof FormData)
  if (hasBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  return headers
}

export const apiFetch = async <T>(
  path: string,
  options?: RequestInit,
  accessToken?: string,
  allowRefresh = true,
  responseType: 'json' | 'blob' = 'json',
): Promise<T> => {
  const generation = authGeneration
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...options,
    credentials: options?.credentials ?? 'include',
    headers: buildHeaders(options, accessToken),
  })

  if (!response.ok) {
    // 🌟 INTERCEPT 503 SERVICE UNAVAILABLE (MAINTENANCE MODE)
    if (response.status === 503 && typeof window !== 'undefined' &&
      !['OTP_UNAVAILABLE', 'CAPTCHA_UNAVAILABLE'].includes((await response.clone().json().catch(() => null) as { code?: string } | null)?.code ?? '')) {
      window.dispatchEvent(new Event('maintenance-mode-active'))
    }

    if (response.status === 401 && accessToken && allowRefresh && generation === authGeneration) {
      const refreshedToken = await tryRefreshAccessToken()
      if (refreshedToken) {
        return apiFetch<T>(path, options, refreshedToken, false, responseType)
      }
      if (generation === authGeneration) handleUnauthorized()
    }
    let retryAfter = Number(response.headers.get('Retry-After')) || undefined
    let message = response.statusText
    try {
      const data = (await response.json()) as {
        message?: string | string[]
        retryAfter?: number
        code?: string
      }
      if (response.status === 403 && data?.code === 'EULA_REQUIRED' &&
        generation === authGeneration && typeof window !== 'undefined') {
        window.dispatchEvent(new Event(EULA_REQUIRED_EVENT))
      }
      if (typeof data?.retryAfter === 'number') retryAfter = data.retryAfter
      if (data?.message) {
        message = Array.isArray(data.message) ? data.message.join(', ') : data.message
      }
    } catch {
      // ignore parse errors
    }
    throw new ApiError(message, response.status, retryAfter)
  }

  if (response.status === 204) {
    return undefined as T
  }

  return (await (responseType === 'blob' ? response.blob() : response.json())) as T
}

export const apiFetchBlob = (path: string, accessToken: string, options?: RequestInit) =>
  apiFetch<Blob>(path, options, accessToken, true, 'blob')
