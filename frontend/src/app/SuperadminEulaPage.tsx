import { useCallback, useEffect, useState, type FormEvent } from 'react'
import PageHeading from '../components/PageHeading'
import TablePagination from '../components/TablePagination'
import EulaDialog from '../components/EulaDialog'
import EulaEditor from '../components/EulaEditor'
import { blankEulaContent, eulaIsComplete, eulaText, plainTextDocument, type EulaContent } from '../lib/eula-content'
import { apiFetch, apiFetchBlob, ApiError, EULA_REQUIRED_EVENT } from '../lib/api'
import { useAuth } from '../lib/auth'
import { formatEulaDate } from '../lib/eula'

type Version = { version: number; title: string; publishedAt: string; publishedBy: string }
type Versions = { active: (Version & { body: string; content?: EulaContent }) | null; history: Version[] }
type Acceptance = { id: string; userId: string; name: string; email: string; version: number; acceptedAt: string }
type AcceptancePage = { items: Acceptance[]; page: number; total: number; totalPages: number }

const SuperadminEulaPage = () => {
  const { accessToken } = useAuth()
  const [versions, setVersions] = useState<Versions>({ active: null, history: [] })
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [content, setContent] = useState<EulaContent>(blankEulaContent)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [version, setVersion] = useState('')
  const [page, setPage] = useState(1)
  const [records, setRecords] = useState<AcceptancePage>({ items: [], page: 1, total: 0, totalPages: 1 })
  const [loading, setLoading] = useState(false)

  const loadVersions = useCallback(async () => {
    if (!accessToken) return
    const result = await apiFetch<Versions>('/superadmin/eula/versions', undefined, accessToken)
    setVersions(result)
    setTitle(result.active?.title ?? '')
    setBody(result.active?.body ?? '')
    setContent(result.active?.content ?? {
      sections: [{
        id: plainTextDocument(result.active?.body ?? ''),
        en: plainTextDocument(''),
      }],
    })
  }, [accessToken])

  useEffect(() => {
    loadVersions().catch(reason => setError(reason instanceof Error ? reason.message : 'Could not load EULA.'))
  }, [loadVersions])

  useEffect(() => {
    if (!accessToken) return
    let current = true
    setLoading(true)
    const params = new URLSearchParams({ page: String(page) })
    if (search) params.set('search', search)
    if (version) params.set('version', version)
    apiFetch<AcceptancePage>(`/superadmin/eula/acceptances?${params}`, undefined, accessToken)
      .then(result => { if (current) setRecords(result) })
      .catch(reason => { if (current) setError(reason instanceof Error ? reason.message : 'Could not load acceptances.') })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [accessToken, search, version, page])

  const publish = async () => {
    if (!accessToken || busy) return
    setBusy(true)
    setError('')
    try {
      await apiFetch('/superadmin/eula/versions', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          body: eulaText(content).trim(),
          content,
          expectedVersion: versions.active?.version ?? 0,
        }),
      }, accessToken)
      setPreview(false)
      setMessage('EULA published. All accounts must accept the new version.')
      await loadVersions()
      window.dispatchEvent(new Event(EULA_REQUIRED_EVENT))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not publish EULA.')
      if (reason instanceof ApiError && reason.status === 409) {
        try { await loadVersions() } catch { /* Preserve the publish error. */ }
      }
    } finally {
      setBusy(false)
    }
  }

  const download = async (record: Acceptance) => {
    if (!accessToken) return
    setError('')
    try {
      const blob = await apiFetchBlob(`/superadmin/eula/acceptances/${encodeURIComponent(record.id)}/pdf`, accessToken)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `eula-v${record.version}-acceptance.pdf`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not download PDF.')
    }
  }

  const applySearch = (event: FormEvent) => {
    event.preventDefault()
    setPage(1)
    setSearch(searchInput.trim())
  }

  return (
    <section className="space-y-6 pb-10">
      <PageHeading className="text-2xl font-semibold">EULA</PageHeading>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="text-sm text-green-700">{message}</p>}
      <div className="space-y-4 rounded-lg border border-border bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Agreement</h2>
          <span className="text-sm text-muted">{versions.active ? `Active version ${versions.active.version}` : 'No published EULA'}</span>
        </div>
        <label className="block text-sm font-medium">Title
          <input value={title} maxLength={160} onChange={event => setTitle(event.target.value)} className="mt-1 w-full rounded-md border border-border bg-background p-2" />
        </label>
        <EulaEditor content={content} onChange={setContent} />
        <button type="button" disabled={!title.trim() || !eulaIsComplete(content) || busy || (versions.active?.title === title.trim() && versions.active.body === eulaText(content).trim() && JSON.stringify(versions.active.content) === JSON.stringify(content))}
          onClick={() => { setError(''); setPreview(true) }} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Review and publish</button>
      </div>
      <div className="space-y-3 rounded-lg border border-border bg-surface p-5">
        <h2 className="text-lg font-semibold">Published versions</h2>
        {versions.history.length ? versions.history.map(item => (
          <p key={item.version} className="text-sm">Version {item.version} · {item.title} · {formatEulaDate(item.publishedAt)}</p>
        )) : <p className="text-sm text-muted">No versions published.</p>}
      </div>
      <div className="space-y-4 rounded-lg border border-border bg-surface p-5">
        <h2 className="text-lg font-semibold">Acceptances</h2>
        <form onSubmit={applySearch} className="flex flex-wrap gap-2">
          <input aria-label="Search name or email" value={searchInput} onChange={event => setSearchInput(event.target.value)}
            placeholder="Search name or email" className="min-w-52 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm" />
          <select aria-label="Filter by version" value={version} onChange={event => { setPage(1); setVersion(event.target.value) }}
            className="rounded-md border border-border bg-background px-3 py-2 text-sm">
            <option value="">All versions</option>
            {versions.history.map(item => <option key={item.version} value={item.version}>Version {item.version}</option>)}
          </select>
          <button className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white">Search</button>
        </form>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-border"><th className="p-2">User</th><th className="p-2">Version</th><th className="p-2">Accepted</th><th className="p-2">PDF</th></tr></thead>
            <tbody>{records.items.map(item => (
              <tr key={item.id} className="border-b border-border">
                <td className="p-2">{item.name}<span className="block text-xs text-muted">{item.email}</span></td>
                <td className="p-2">{item.version}</td>
                <td className="p-2">{formatEulaDate(item.acceptedAt)}</td>
                <td className="p-2"><button type="button" onClick={() => void download(item)} className="font-medium text-primary hover:underline">Download</button></td>
              </tr>
            ))}</tbody>
          </table>
          {!loading && !records.items.length && <p className="p-4 text-center text-sm text-muted">No acceptances found.</p>}
        </div>
        <TablePagination page={page} totalPages={records.totalPages} onPageChange={setPage} loading={loading} summary={`${records.total} acceptances`} />
      </div>
      {preview && <EulaDialog title={title.trim()} details="Publishing creates a new version and asks every user to accept it again."
        body={body.trim()} content={content} busy={busy} error={error} onCancel={() => setPreview(false)}>
        <button type="button" disabled={busy} onClick={() => setPreview(false)} className="rounded-md border border-border px-4 py-2 text-sm">Back to editing</button>
        <button type="button" disabled={busy} onClick={() => void publish()} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Publish new version</button>
      </EulaDialog>}
    </section>
  )
}

export default SuperadminEulaPage
