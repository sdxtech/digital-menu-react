import { apiFetch, ApiError, AUTH_TOKEN_REFRESHED_EVENT } from './api'

type SessionState = {
  sid: string
  timeoutMs: number
  lastActivityAt: number
  serverNow: number
}

export function notifySessionLogout(token: string) {
  try {
    const payload = JSON.parse(
      atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')),
    ) as { sid?: string }
    const channel = new BroadcastChannel('spices-session')
    channel.postMessage({ sid: payload.sid, expired: true })
    channel.close()
  } catch {
    // Authentication cleanup still completes when messaging is unavailable.
  }
}

export function startIdleSession(token: string, expire: () => void) {
  let state: SessionState | undefined
  let offset = 0
  let lastActivity = 0
  let stopped = false
  let busy = false
  let lastCheck = 0
  let syncingToken = false
  let lastBroadcast = 0
  let flushPending = false
  const channel = new BroadcastChannel('spices-session')
  const refreshToken = (event: Event) => {
    if (syncingToken || !state) return
    const accessToken = (event as CustomEvent<string>).detail
    const storedRefresh =
      sessionStorage.getItem('dm-auth-refresh-token') ??
      localStorage.getItem('dm-auth-refresh-token')
    channel.postMessage({
      sid: state.sid,
      accessToken,
      refreshToken: storedRefresh,
    })
  }
  window.addEventListener(AUTH_TOKEN_REFRESHED_EVENT, refreshToken)
  const accept = (next: SessionState) => {
    state = next
    offset = next.serverNow - Date.now()
    lastActivity = Math.max(lastActivity, next.lastActivityAt)
  }
  const finish = () => {
    if (stopped) return
    channel.postMessage({ sid: state?.sid, expired: true })
    stopped = true
    expire()
  }
  const check = async () => {
    if (stopped || busy) return
    busy = true
    try {
      if (!state)
        accept(await apiFetch<SessionState>('/auth/session', undefined, token))
      if (!state || stopped) return
      const now = Date.now() + offset
      if (now - lastActivity >= state.timeoutMs) {
        // Confirm with the server so another tab's activity also counts.
        accept(await apiFetch<SessionState>('/auth/session', undefined, token))
        if (Date.now() + offset - lastActivity >= state.timeoutMs) finish()
        return
      }
      const interval = Math.min(60_000, state.timeoutMs / 4)
      try {
        lastCheck = Math.max(
          lastCheck,
          Number(localStorage.getItem('spices-session-check-' + state.sid)) ||
            0,
        )
      } catch {
        /* Continue with this tab's throttle when storage is unavailable. */
      }
      const urgent =
        lastActivity > state.lastActivityAt &&
        now - state.lastActivityAt >= state.timeoutMs - interval * 2
      if (!urgent && !flushPending && Date.now() - lastCheck < interval) return
      lastCheck = Date.now()
      flushPending = false
      if (lastActivity > state.lastActivityAt) {
        accept(
          await apiFetch<SessionState>(
            '/auth/activity',
            {
              method: 'POST',
              keepalive: true,
              body: JSON.stringify({ activityAt: lastActivity }),
            },
            token,
          ),
        )
        flushPending = false
        channel.postMessage({ sid: state.sid, activityAt: lastActivity, state })
      } else {
        // Detect account revocation while the page is idle.
        accept(await apiFetch<SessionState>('/auth/session', undefined, token))
      }
      try {
        localStorage.setItem(
          'spices-session-check-' + state.sid,
          String(lastCheck),
        )
      } catch {
        /* Broadcast still coordinates tabs when storage is unavailable. */
      }
    } catch (error) {
      if (
        (error instanceof ApiError && error.status === 401) ||
        (state && Date.now() + offset - lastActivity >= state.timeoutMs)
      )
        finish()
      // A network failure leaves activity pending for the next check.
    } finally {
      busy = false
    }
  }
  const tick = async () => {
    if (typeof navigator !== 'undefined' && navigator.locks) {
      await navigator.locks.request(
        'spices-session-check',
        { ifAvailable: true },
        async (lock) => {
          if (lock) await check()
        },
      )
    } else {
      await check()
    }
  }
  const activity = (event: Event) => {
    if (
      !event.isTrusted ||
      document.visibilityState !== 'visible' ||
      !document.hasFocus()
    )
      return
    lastActivity = Date.now() + offset
    if (state && Date.now() - lastBroadcast >= 1000) {
      lastBroadcast = Date.now()
      channel.postMessage({ sid: state.sid, activityAt: lastActivity })
    }
    if (
      state &&
      lastActivity - state.lastActivityAt >
        state.timeoutMs - Math.min(120_000, state.timeoutMs / 2)
    ) {
      lastCheck = 0
      void tick()
    }
  }
  channel.onmessage = (
    event: MessageEvent<{
      sid?: string
      activityAt?: number
      expired?: boolean
      state?: SessionState
      accessToken?: string
      refreshToken?: string
    }>,
  ) => {
    if (!state || event.data.sid !== state.sid) return
    if (event.data.accessToken && event.data.refreshToken) {
      const storage = localStorage.getItem('dm-auth-token')
        ? localStorage
        : sessionStorage
      storage.setItem('dm-auth-token', event.data.accessToken)
      storage.setItem('dm-auth-refresh-token', event.data.refreshToken)
      syncingToken = true
      window.dispatchEvent(
        new CustomEvent(AUTH_TOKEN_REFRESHED_EVENT, {
          detail: event.data.accessToken,
        }),
      )
      syncingToken = false
    }
    if (event.data.state) {
      accept(event.data.state)
      lastCheck = Date.now()
    }
    if (event.data.expired) {
      stopped = true
      expire()
      return
    }
    if (event.data.activityAt)
      lastActivity = Math.max(lastActivity, event.data.activityAt)
  }
  const events = [
    'pointermove',
    'pointerdown',
    'keydown',
    'wheel',
    'touchstart',
    'scroll',
  ]
  events.forEach((name) =>
    document.addEventListener(name, activity, { passive: true, capture: true }),
  )
  const resume = () => {
    void tick()
  }
  const visibilityChanged = () => {
    if (document.visibilityState === 'hidden') flushPending = true
    resume()
  }
  window.addEventListener('focus', resume)
  document.addEventListener('visibilitychange', visibilityChanged)
  const timer = window.setInterval(resume, 1000)
  void tick()
  return () => {
    stopped = true
    window.clearInterval(timer)
    channel.close()
    window.removeEventListener(AUTH_TOKEN_REFRESHED_EVENT, refreshToken)
    events.forEach((name) => document.removeEventListener(name, activity, true))
    window.removeEventListener('focus', resume)
    document.removeEventListener('visibilitychange', visibilityChanged)
  }
}
