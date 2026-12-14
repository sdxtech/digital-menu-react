import { useEffect, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, apiFetch, EULA_REQUIRED_EVENT } from '../lib/api'
import { useAuth } from '../lib/auth'
import { eulaStatusKey, type EulaStatus } from '../lib/eula'
import EulaDialog from './EulaDialog'

const EulaGate = ({ children }: { children: ReactNode }) => {
  const { accessToken, logout } = useAuth()
  const client = useQueryClient()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const status = useQuery({
    queryKey: eulaStatusKey,
    queryFn: ({ signal }) => apiFetch<EulaStatus>('/eula/status', { signal }, accessToken ?? undefined),
    enabled: Boolean(accessToken),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchInterval: 60_000,
  })

  useEffect(() => {
    const handleRequired = () => {
      if (client.getQueryData<EulaStatus>(eulaStatusKey)?.required === false) {
        void client.resetQueries({ queryKey: eulaStatusKey, exact: true })
      }
    }
    window.addEventListener(EULA_REQUIRED_EVENT, handleRequired)
    return () => window.removeEventListener(EULA_REQUIRED_EVENT, handleRequired)
  }, [client])

  const agreement = status.data
  const accept = async () => {
    if (!accessToken || !agreement?.required || saving) return
    setSaving(true)
    setError('')
    try {
      await apiFetch('/eula/accept', {
        method: 'POST',
        body: JSON.stringify({ version: agreement.version }),
      }, accessToken)
      await status.refetch()
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) {
        setError(reason.message)
        await status.refetch()
      } else {
        setError(reason instanceof Error ? reason.message : 'Could not save your acceptance.')
      }
    } finally {
      setSaving(false)
    }
  }

  if (accessToken && status.isFetchedAfterMount && !status.isError && agreement) {
    if (!agreement.required) return children

    return (
      <div className="min-h-screen bg-background">
        <EulaDialog
          key={agreement.version}
          title={agreement.title}
          body={agreement.body}
          content={agreement.content}
          busy={saving}
          error={error}
        >
          {(readToEnd) => <div className="flex w-full flex-col gap-2">
            <p className="text-sm text-muted">Please read and scroll to the bottom before clicking I Accept.</p>
            <button
              type="button"
              onClick={() => void accept()}
              disabled={saving || !readToEnd}
              className="w-full rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'I Accept/Saya Setuju'}
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              disabled={saving}
              className="w-full rounded-md border border-red-600 px-4 py-2 text-sm font-semibold text-red-600 disabled:opacity-60"
            >
              I do not Accept/Saya Tidak Setuju
            </button>
          </div>}
        </EulaDialog>
      </div>
    )
  }

  return (
    <main className="grid min-h-screen place-items-center bg-background p-6 text-center text-foreground">
      {status.isError ? (
        <div className="space-y-3">
          <p role="alert">Could not check the EULA. Please try again.</p>
          <button type="button" className="rounded-md bg-primary px-4 py-2 text-sm text-white" onClick={() => void status.refetch()} disabled={status.isFetching}>Retry</button>
          <button type="button" className="ml-3 text-sm text-primary" onClick={() => void logout()}>Sign out</button>
        </div>
      ) : <p role="status">Checking the EULA…</p>}
    </main>
  )
}

export default EulaGate
