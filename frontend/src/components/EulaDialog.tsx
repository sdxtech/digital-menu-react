import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { EulaContent } from '../lib/eula-content'
import EulaFormatted from './EulaFormatted'

type Props = {
  title: string
  details?: string
  body: string
  content?: EulaContent
  busy?: boolean
  error?: string
  children: ReactNode | ((readToEnd: boolean) => ReactNode)
  onCancel?: () => void
}

const EulaDialog = ({ title, details, body, content, busy, error, children, onCancel }: Props) => {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const [language, setLanguage] = useState<'id' | 'en'>('id')
  const [readToEnd, setReadToEnd] = useState(false)

  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    textRef.current?.focus({ preventScroll: true })
    return () => dialog?.close()
  }, [])

  useEffect(() => {
    const text = textRef.current
    setReadToEnd(Boolean(text && text.scrollHeight <= text.clientHeight + 2))
  }, [body, content, language])

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="eula-dialog-title"
      aria-describedby={details ? 'eula-dialog-details' : undefined}
      aria-busy={busy}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onCancel?.()
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-lg border border-border bg-surface p-5 text-foreground shadow-2xl backdrop:bg-slate-950/65 sm:p-7"
    >
      <div className="grid grid-cols-[1fr_auto] items-center gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)]">
        <img src="/SPICES_LOGO_2.png" alt="SPICES" className="col-start-1 row-start-1 w-20 justify-self-start sm:w-24" />
        <h1 id="eula-dialog-title" className="col-start-1 col-span-2 row-start-2 min-w-0 break-words text-center text-base font-bold sm:col-start-2 sm:col-span-1 sm:row-start-1">{title}</h1>
        {content && (
          <div role="group" aria-label="Agreement language" className="col-start-2 row-start-1 inline-flex shrink-0 items-center justify-self-end rounded-full border border-border bg-primary-soft p-1 shadow-sm sm:col-start-3">
            {([['en', 'English', 'EN'], ['id', 'Indonesia', 'ID']] as const).map(([code, label, shortLabel]) => (
              <button
                key={code}
                type="button"
                aria-label={label}
                aria-pressed={language === code}
                onClick={() => {
                  if (language === code) return
                  setLanguage(code)
                  setReadToEnd(false)
                  if (textRef.current) textRef.current.scrollTop = 0
                }}
                className={`flex h-8 min-w-8 items-center justify-center rounded-full px-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${language === code ? 'bg-surface text-primary shadow-sm' : 'text-primary/60 hover:text-primary'}`}
              >
                {shortLabel}
              </button>
            ))}
          </div>
        )}
      </div>
      {details && <p id="eula-dialog-details" className="mt-2 text-sm text-muted">{details}</p>}
      <div className="mt-4 rounded-md border border-black bg-background p-1">
        <div
          ref={textRef}
          role="region"
          aria-label={content ? `Agreement text in ${language === 'id' ? 'Indonesian' : 'English'}` : 'Agreement text'}
          tabIndex={0}
          onScroll={(event) => {
            const text = event.currentTarget
            if (text.scrollTop + text.clientHeight >= text.scrollHeight - 2) setReadToEnd(true)
          }}
          className="max-h-[45dvh] overflow-y-auto rounded-md p-4 text-sm leading-relaxed outline-offset-2"
        >
          {content ? <EulaFormatted content={content} language={language} /> :
            <div className="whitespace-pre-wrap break-words">{body}</div>}
        </div>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-end">{typeof children === 'function' ? children(readToEnd) : children}</div>
    </dialog>
  )
}

export default EulaDialog
