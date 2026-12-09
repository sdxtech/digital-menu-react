import { requestCaptcha } from '../lib/turnstile'
import { apiFetch, ApiError } from '../lib/api'
import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import AppShell from '../components/AppShell'
import LoginOtpDialog from '../components/LoginOtpDialog'
import { rolePathFor, useAuth, type AuthTokens } from '../lib/auth'

type LoginChallenge = { challengeId: string; maskedEmail: string; expiresAt: number; resendAvailableAt: number }

const LoginPage = () => {
  const { user, login, completeLogin } = useAuth() /* Menyimpan form login */
  const navigate = useNavigate()
  const [formState, setFormState] = useState({
    email: '',
    password: '',
  })
  const [challenge, setChallenge] = useState<LoginChallenge | null>(null)
  const [busy, setBusy] = useState(false)
  const [retryAt, setRetryAt] = useState(0)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const [error, setError] = useState('')
  const [logoutWarning, setLogoutWarning] = useState(() => sessionStorage.getItem('dm-logout-warning') ?? '')
  useEffect(() => {
    const updateWarning = () => setLogoutWarning(sessionStorage.getItem('dm-logout-warning') ?? '')
    window.addEventListener('dm-logout-warning', updateWarning)
    return () => window.removeEventListener('dm-logout-warning', updateWarning)
  }, [])
  const [showPassword, setShowPassword] = useState(false) /* Menyimpan status tampilan password */
  const [rememberMe, setRememberMe] = useState(false)

  useEffect(() => {
    if (user) {
      navigate(rolePathFor(user.role), { replace: true })
    }
  }, [user, navigate]) /* Jika sudah login, langsung arahkan ke dashboard sesuai peran */

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const email = formState.email.trim()
    const password = formState.password.trim()
    if (!challenge && (!email || !password)) {
      setError('Email and password are required.')  
      return
    }
    setBusy(true)
    try {
      if (!challenge) {
        const captchaToken = await requestCaptcha('login')
        if (!captchaToken) return
        const next = await apiFetch<LoginChallenge | AuthTokens>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password: formState.password, captchaToken }) })
        if ('accessToken' in next) {
          const nextUser = await completeLogin(next, rememberMe)
          navigate(rolePathFor(nextUser.role), { replace: true })
          return
        }
        setChallenge(next)
        setRetryAt(next.resendAvailableAt)
        setFormState((prev) => ({ ...prev, password: '' }))
        setError('')
        return
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Login failed. Check your email and password.'
      setError(message)
      if (error instanceof ApiError && error.retryAfter) setRetryAt(Date.now() + error.retryAfter * 1000)
    } finally {
      setBusy(false)
    }
  } /* Menangani submit form login, memanggil fungsi login dari context auth, dan menangani error jika login gagal */

  const verifyCode = async (code: string) => {
    if (!challenge) return
    setBusy(true)
    setError('')
    try {
      const nextUser = await login(challenge.challengeId, code, rememberMe)
      navigate(rolePathFor(nextUser.role), { replace: true })
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to verify code.')
      if (error instanceof ApiError && error.retryAfter) {
        setRetryAt(Date.now() + error.retryAfter * 1000)
      }
    } finally {
      setBusy(false)
    }
  }

  const resendCode = async () => {
    if (!challenge) return
    setBusy(true)
    setError('')
    try {
      const next = await apiFetch<LoginChallenge>('/auth/login/otp/resend', {
        method: 'POST',
        body: JSON.stringify({ challengeId: challenge.challengeId }),
      })
      setChallenge(next)
      setRetryAt(next.resendAvailableAt)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to resend code.')
      if (error instanceof ApiError && error.retryAfter) {
        setRetryAt(Date.now() + error.retryAfter * 1000)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <AppShell>
      <div className="mx-auto flex min-h-screen w-full max-w-6xl items-center px-6 py-14 lg:px-10">
        <div className="flex w-full justify-center">
          <section className="w-full max-w-md">
            <div className="relative rounded-2xl border border-border bg-surface p-4 shadow-[0_30px_80px_rgba(15,23,42,0.16)] animate-fade-up [animation-delay:150ms]">
              <div className="absolute -right-10 -top-10 h-32 w-32 rounded-full bg-accent-blue/20 blur-2xl" />
              <div className="absolute -bottom-12 -left-8 h-40 w-40 rounded-full bg-accent-cyan/20 blur-3xl" />

              {/* Form login dengan input email, password, dan tombol submit. Juga menampilkan error jika login gagal dan opsi untuk menampilkan/menyembunyikan password. */}
              <form className="relative mt-2 space-y-5" onSubmit={handleSubmit}>
                <img
                  src="/SPICES_LOGO_2.png"
                  alt="SPICES"
                  className="mx-auto h-auto w-48 max-w-full object-contain sm:w-56"
                />
                <div>
                  <label className="text-sm font-medium text-foreground">
                    Email
                  </label>
                  <input
                    type="email"
                    name="email"
                    placeholder="name@brand.com"
                    value={formState.email}
                    onChange={(event) =>
                      setFormState((prev) => ({
                        ...prev,
                        email: event.target.value,
                      }))
                    }
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-3 text-sm text-foreground shadow-sm outline-none transition focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  /> {/* Input email dengan state formState.email dan onChange untuk memperbarui state saat pengguna mengetik. */}
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground">
                    Password
                  </label>
                  <div className="relative mt-2">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      name="password"
                      placeholder="********"
                      value={formState.password}
                      onChange={(event) =>
                        setFormState((prev) => ({
                          ...prev,
                          password: event.target.value,
                        }))
                      } 
                      className="w-full rounded-2xl border border-border bg-white px-4 py-3 pr-12 text-sm text-foreground shadow-sm outline-none transition focus:border-accent-indigo focus:ring-4 focus:ring-accent-indigo/20"
                    />{/* Input password dengan tipe yang berubah berdasarkan state showPassword, dan onChange untuk memperbarui state saat pengguna mengetik. */}
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-muted transition hover:text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      title={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? (
                        <img 
                          src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='currentColor' class='bi bi-eye-slash' viewBox='0 0 16 16'%3E%3Cpath d='M13.359 11.238C15.06 9.72 16 8 16 8s-3-5.5-8-5.5a7 7 0 0 0-2.79.588l.77.771A6 6 0 0 1 8 3.5c2.12 0 3.879 1.168 5.168 2.457A13 13 0 0 1 14.828 8q-.086.13-.195.288c-.335.48-.83 1.12-1.465 1.755q-.247.248-.517.486z'/%3E%3Cpath d='M11.297 9.176a3.5 3.5 0 0 0-4.474-4.474l.823.823a2.5 2.5 0 0 1 2.829 2.829zm-2.943 1.299.822.822a3.5 3.5 0 0 1-4.474-4.474l.823.823a2.5 2.5 0 0 0 2.829 2.829z'/%3E%3Cpath d='M3.35 5.47q-.27.24-.518.487A13 13 0 0 0 1.172 8l.195.288c.335.48.83 1.12 1.465 1.755C4.121 11.332 5.881 12.5 8 12.5c.716 0 1.39-.133 2.02-.36l.77.772A7 7 0 0 1 8 13.5C3 13.5 0 8 0 8s.939-1.721 2.641-3.238l.708.709zm10.296 8.884-12-12 .708-.708 12 12z'/%3E%3Csvg%3E"
                          alt="Hide password"
                          className="h-5 w-5 opacity-60"
                        />
                      ) : (
                        <img 
                          src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='currentColor' class='bi bi-eye' viewBox='0 0 16 16'%3E%3Cpath d='M16 8s-3-5.5-8-5.5S0 8 0 8s3 5.5 8 5.5S16 8 16 8M1.173 8a13 13 0 0 1 1.66-2.043C4.12 4.668 5.88 3.5 8 3.5s3.879 1.168 5.168 2.457A13 13 0 0 1 14.828 8q-.086.13-.195.288c-.335.48-.83 1.12-1.465 1.755C11.879 11.332 10.119 12.5 8 12.5s-3.879-1.168-5.168-2.457A13 13 0 0 1 1.172 8z'/%3E%3Cpath d='M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M4.5 8a3.5 3.5 0 1 1 7 0 3.5 3.5 0 0 1-7 0'/%3E%3C/svg%3E" 
                          alt="Show password"
                          className="h-5 w-5 opacity-60"
                        />
                      )}
                    </button> {/* Tombol untuk menampilkan atau menyembunyikan password, dengan ikon mata yang berubah sesuai status showPassword. */}
                  </div>
                </div>
                {logoutWarning && <p role="status" className="text-xs text-warning">{logoutWarning}</p>}
                {!challenge && error ? (
                  <p className="text-xs font-medium text-danger">{error}</p>
                ) : null}
                <div className="flex items-center justify-between text-xs text-muted">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(event) => setRememberMe(event.target.checked)}
                      className="h-4 w-4 rounded border-border text-primary focus:ring-2 focus:ring-primary/30"
                    />
                    Remember me
                  </label>
                  
                  {/* 🌟 FIXED ACTION EVENT TRIGER LINK */}
                  <button 
                    type="button" 
                    onClick={() => navigate('/forgot-password')}
                    className="font-medium text-primary hover:underline bg-transparent border-none p-0 cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={busy || (!challenge && now < retryAt)}
                  className="w-full rounded-md bg-primary px-4 py-3 text-sm font-semibold text-white shadow-[0_16px_35px_rgba(11,41,87,0.35)] transition hover:bg-primary-hover"
                >
                  {busy ? 'Please wait...' : 'Sign in'}
                </button>
              </form>

              <div className="relative mt-8 rounded-md border border-dashed border-border bg-background p-4 text-xs text-muted">
                Need access? Contact your supervisor to activate your account.
              </div>
            </div>
          </section>
        </div>
      </div>
      {challenge && (
        <LoginOtpDialog
          key={challenge.challengeId}
          email={challenge.maskedEmail}
          expired={now >= challenge.expiresAt}
          resendIn={Math.max(0, Math.ceil((retryAt - now) / 1000))}
          busy={busy}
          error={error}
          onVerify={verifyCode}
          onResend={resendCode}
          onClose={() => { setChallenge(null); setError('') }}
        />
      )}
    </AppShell>
  )
}

export default LoginPage
