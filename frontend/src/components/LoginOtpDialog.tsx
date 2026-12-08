import { useEffect, useRef, useState, type FormEvent } from 'react'

type Props = {
  email: string
  expired: boolean
  resendIn: number
  busy: boolean
  error: string
  onVerify: (code: string) => Promise<void>
  onResend: () => Promise<void>
  onClose: () => void
}

export default function LoginOtpDialog({ email, expired, resendIn, busy, error, onVerify, onResend, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputs = useRef<Array<HTMLInputElement | null>>([])
  const [digits, setDigits] = useState<string[]>(Array(6).fill(''))
  const complete = digits.every((digit) => /^[0-9]$/.test(digit))

  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    inputs.current[0]?.focus()
    return () => dialog?.close()
  }, [])

  const enterDigits = (index: number, value: string) => {
    const incoming = value.replace(/[^0-9]/g, '').slice(0, 6 - index)
    setDigits((current) => {
      const next = [...current]
      if (!incoming) next[index] = ''
      Array.from(incoming).forEach((digit, offset) => { next[index + offset] = digit })
      return next
    })
    if (incoming) inputs.current[Math.min(index + incoming.length, 5)]?.focus()
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (complete && !busy && !expired) void onVerify(digits.join(''))
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="otp-title"
      aria-describedby="otp-description"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
      className="m-auto w-[calc(100%_-_2rem)] max-w-lg overflow-y-auto rounded-3xl border border-border bg-surface p-6 text-foreground shadow-[0_24px_80px_rgba(11,41,87,0.25)] backdrop:bg-primary/40 backdrop:backdrop-blur-sm sm:p-9"
    >
      <form onSubmit={submit} className="text-center" aria-busy={busy}>
        <img
          src="/SPICES_LOGO_2.png"
          alt="SPICES"
          className="mx-auto mb-6 h-auto w-36 max-w-full object-contain"
        />
        <h2 id="otp-title" className="text-xl font-semibold tracking-tight text-primary sm:text-2xl">2-Factor Authentication</h2>
        <p id="otp-description" className="mt-3 text-sm leading-6 text-muted">
          Enter the verification code sent to<br />
          <span className="break-all font-medium text-foreground">{email}</span>
        </p>
        <fieldset disabled={busy || expired} className="mt-7">
          <legend className="sr-only">6-digit verification code</legend>
          <div className="grid grid-cols-6 gap-2 sm:gap-3">
            {digits.map((digit, index) => (
              <input
                key={index}
                ref={(input) => { inputs.current[index] = input }}
                aria-label={`Digit ${index + 1}`}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'otp-error' : undefined}
                type="text"
                inputMode="numeric"
                autoComplete={index === 0 ? 'one-time-code' : 'off'}
                pattern="[0-9]"
                required
                value={digit}
                onFocus={(event) => event.target.select()}
                onChange={(event) => enterDigits(index, event.target.value)}
                onPaste={(event) => {
                  event.preventDefault()
                  enterDigits(index, event.clipboardData.getData('text'))
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Backspace' && !digit && index > 0) {
                    event.preventDefault()
                    setDigits((current) => current.map((value, position) => position === index - 1 ? '' : value))
                    inputs.current[index - 1]?.focus()
                  }
                  if (event.key === 'ArrowLeft' && index > 0) {
                    event.preventDefault()
                    inputs.current[index - 1]?.focus()
                  }
                  if (event.key === 'ArrowRight' && index < 5) {
                    event.preventDefault()
                    inputs.current[index + 1]?.focus()
                  }
                }}
                className="!min-h-14 min-w-0 rounded-xl border border-border bg-background text-center text-xl font-semibold text-primary outline-none transition focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/15 disabled:opacity-60 sm:!min-h-16 sm:text-2xl"
              />
            ))}
          </div>
        </fieldset>
        {error && <p id="otp-error" role="alert" className="mt-4 text-sm text-danger">{error}</p>}
        {expired && <p role="status" className="mt-4 text-xs text-muted">Code expired. Request a new code to continue.</p>}
        <button
          type="submit"
          disabled={busy || !complete || expired}
          className="mt-6 w-full rounded-xl bg-primary px-4 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent-blue/30 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? 'Please wait...' : 'Verify and sign in'}
        </button>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-x-2 text-sm">
          <span className="text-muted">Didn't receive a code?</span>
          <button type="button" disabled={busy || resendIn > 0} onClick={() => { void onResend() }} className="rounded font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-blue disabled:cursor-not-allowed disabled:text-muted disabled:no-underline">
            {resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend code'}
          </button>
        </div>
        <button type="button" disabled={busy} onClick={onClose} className="mt-6 rounded px-2 py-1 text-sm text-muted transition hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-blue disabled:opacity-50">Back to login</button>
      </form>
    </dialog>
  )
}
