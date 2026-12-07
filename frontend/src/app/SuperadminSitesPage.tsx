import LoadingTableBody from '../components/LoadingTableBody'
import PageHeading from '../components/PageHeading'
import { useCallback, useEffect, useState, type ChangeEvent } from 'react'
import TablePagination from '../components/TablePagination'
import ActionButton from '../components/ActionButton'
import { apiFetch } from '../lib/api'
import { useAuth } from '../lib/auth'

type SiteApi = {
  id?: string
  _id?: string
  name?: string
  code?: string
  description?: string
  isActive?: boolean
  createdAt?: string
  siteFunction?: 'operational' | 'corporate'
  materialSource?: 'own' | 'reference'
  referenceSiteCodes?: string[]
  financeApprovalEnabled?: boolean
  financeControllerIds?: string[]
}

type Site = {
  id: string
  name: string
  code: string
  description: string
  isActive: boolean
  createdAt: string
  siteFunction: 'operational' | 'corporate'
  materialSource: 'own' | 'reference'
  referenceSiteCodes: string[]
  financeApprovalEnabled: boolean
  financeControllerIds: string[]
}

type SiteMeta = {
  page: number
  limit: number
  total: number
  totalPages: number
  loading: boolean
  error: string
}

type SiteForm = {
  name: string
  code: string
  description: string
  isActive: boolean
  siteFunction: 'operational' | 'corporate'
  materialSource: 'own' | 'reference'
  referenceSiteCodes: string[]
  financeApprovalEnabled: boolean
  financeControllerIds: string[]
}

type SiteImportError = {
  row: number
  name?: string
  reason: string
}

type SiteImportResult = {
  processedCount: number
  createdCount: number
  skippedCount: number
  failedCount: number
  errors: SiteImportError[]
}

type StatusFilter = 'all' | 'active' | 'disabled'

const DEFAULT_LIMIT = 10

const emptyForm: SiteForm = {
  name: '',
  code: '',
  description: '',
  isActive: true,
  siteFunction: 'operational',
  materialSource: 'own',
  referenceSiteCodes: [],
  financeApprovalEnabled: false,
  financeControllerIds: [],
}

const mapSite = (item: SiteApi): Site => ({
  id: item.id ?? item._id ?? '',
  name: item.name ?? '',
  code: item.code ?? '',
  description: item.description ?? '',
  isActive: item.isActive ?? true,
  createdAt: item.createdAt ?? '',
  siteFunction: item.siteFunction ?? 'operational',
  materialSource: item.materialSource ?? 'own',
  referenceSiteCodes: item.referenceSiteCodes ?? [],
  financeApprovalEnabled: item.financeApprovalEnabled ?? false,
  financeControllerIds: item.financeControllerIds ?? [],
})

type FinanceControllerOption = { id: string; name: string; email: string; isActive: boolean }

const FinanceApprovalSettings = ({ form, onChange, options }: {
  form: SiteForm
  onChange: (form: SiteForm) => void
  options: FinanceControllerOption[]
}) => (
  <div className="space-y-3 rounded-xl border border-border p-4">
    <label className="flex items-center gap-2 text-sm font-medium">
      <input type="checkbox" checked={form.financeApprovalEnabled}
        onChange={(event) => onChange({ ...form, financeApprovalEnabled: event.target.checked })} />
      Require Finance Operations Controller approval
    </label>
    <p className="text-xs text-muted">When disabled, menu productions go directly to Unit Manager after sales input.</p>
    <div className="max-h-40 space-y-2 overflow-y-auto">
      {options.map((option) => (
        <label key={option.id} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.financeControllerIds.includes(option.id)}
            disabled={!option.isActive && !form.financeControllerIds.includes(option.id)}
            onChange={(event) => onChange({ ...form, financeControllerIds: event.target.checked
              ? [...form.financeControllerIds, option.id]
              : form.financeControllerIds.filter((id) => id !== option.id) })} />
          {option.name} ({option.email}){option.isActive ? '' : ' — inactive'}
        </label>
      ))}
      {options.length === 0 ? <p className="text-xs text-muted">Create a Finance Controller user before enabling this approval.</p> : null}
    </div>
  </div>
)

const SiteMaterialSettings = ({ form, onChange, options }: {
  form: SiteForm
  onChange: (form: SiteForm) => void
  options: Site[]
}) => {
  const moveReference = (index: number, direction: number) => {
    const codes = [...form.referenceSiteCodes]
    const movedCode = codes[index]
    codes[index] = codes[index + direction]
    codes[index + direction] = movedCode
    onChange({ ...form, referenceSiteCodes: codes })
  }
  const availableReferences = options.filter((site) =>
    site.isActive && site.siteFunction === 'operational' &&
    site.materialSource === 'own' &&
    site.code.toLowerCase() !== form.code.trim().toLowerCase() &&
    !form.referenceSiteCodes.includes(site.code),
  )
  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium">
        Site function
        <select
          value={form.siteFunction}
          onChange={(event) => onChange({
            ...form,
            siteFunction: event.target.value as SiteForm['siteFunction'],
          })}
          className="mt-2 w-full rounded-xl border border-border bg-white px-3 py-2"
        >
          <option value="operational">Operational</option>
          <option value="corporate">Corporate</option>
        </select>
      </label>
      <label className="block text-sm font-medium">
        Material & price source
        <select
          value={form.materialSource}
          onChange={(event) => onChange({
            ...form,
            materialSource: event.target.value as SiteForm['materialSource'],
            referenceSiteCodes: event.target.value === 'own' ? [] : form.referenceSiteCodes,
          })}
          className="mt-2 w-full rounded-xl border border-border bg-white px-3 py-2"
        >
          <option value="own">Own site data</option>
          <option value="reference">Reference sites</option>
        </select>
      </label>
      {form.materialSource === 'reference' ? (
        <div className="space-y-2">
          <p className="text-xs text-muted">
            References are checked from top to bottom for each ingredient and unit.
            Select active operational sites with their own data.
          </p>
          <ol className="space-y-2">
            {form.referenceSiteCodes.map((code, index) => (
              <li key={code} className="flex items-center gap-2 rounded-lg border border-border p-2">
                <span className="flex-1 text-sm">
                  {index + 1}. {options.find((site) => site.code === code)?.name ?? code}
                </span>
                <button
                  type="button"
                  onClick={() => moveReference(index, -1)}
                  disabled={index === 0}
                  aria-label={`Move ${code} up`}
                  className="rounded border px-2 py-1 disabled:opacity-30"
                >↑</button>
                <button
                  type="button"
                  onClick={() => moveReference(index, 1)}
                  disabled={index === form.referenceSiteCodes.length - 1}
                  aria-label={`Move ${code} down`}
                  className="rounded border px-2 py-1 disabled:opacity-30"
                >↓</button>
                <button
                  type="button"
                  onClick={() => onChange({
                    ...form,
                    referenceSiteCodes: form.referenceSiteCodes.filter((item) => item !== code),
                  })}
                  className="text-xs text-red-600"
                >Remove</button>
              </li>
            ))}
          </ol>
          <select
            aria-label="Add reference site"
            value=""
            onChange={(event) => {
              if (event.target.value) onChange({
                ...form,
                referenceSiteCodes: [...form.referenceSiteCodes, event.target.value],
              })
            }}
            className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm"
          >
            <option value="">Add reference site</option>
            {availableReferences.map((site) => (
              <option key={site.code} value={site.code}>{site.code} - {site.name}</option>
            ))}
          </select>
        </div>
      ) : null}
    </div>
  )
}

const SuperadminSitesPage = () => {
  const { accessToken } = useAuth()
  const [sites, setSites] = useState<Site[]>([])
  const [referenceOptions, setReferenceOptions] = useState<Site[]>([])
  const [financeControllerOptions, setFinanceControllerOptions] = useState<FinanceControllerOption[]>([])
  const [financeControllerError, setFinanceControllerError] = useState('')
  const [referenceError, setReferenceError] = useState('')
  const [meta, setMeta] = useState<SiteMeta>({
    page: 1,
    limit: DEFAULT_LIMIT,
    total: 0,
    totalPages: 1,
    loading: false,
    error: '',
  })
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState<SiteForm>(emptyForm)
  const [createError, setCreateError] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState<SiteForm>(emptyForm)
  const [editError, setEditError] = useState('')
  const [message, setMessage] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState('')
  const [importMessage, setImportMessage] = useState('')
  const [importResult, setImportResult] = useState<SiteImportResult | null>(
    null,
  )

  useEffect(() => {
    if (!accessToken || (!createOpen && !editingId)) return
    let active = true
    const loadOptions = async () => {
      const options: Site[] = []
      let page = 1
      let totalPages = 1
      do {
        const data = await apiFetch<{ items: SiteApi[]; totalPages: number }>(`/superadmin/sites?page=${page}&limit=200&isActive=true`, undefined, accessToken)
        options.push(...data.items.map(mapSite))
        totalPages = data.totalPages
        page += 1
      } while (page <= totalPages)
      if (active) { setReferenceOptions(options); setReferenceError('') }
    }
    loadOptions().catch((reason: unknown) => { if (active) setReferenceError(reason instanceof Error ? reason.message : 'Failed to load reference sites.') })
    apiFetch<FinanceControllerOption[]>('/superadmin/sites/finance-controllers', undefined, accessToken)
      .then((controllers) => { if (active) { setFinanceControllerOptions(controllers); setFinanceControllerError('') } })
      .catch((reason: unknown) => { if (active) setFinanceControllerError(reason instanceof Error ? reason.message : 'Failed to load finance controllers.') })
    return () => { active = false }
  }, [accessToken, createOpen, editingId])

  const fetchSites = useCallback(
    async (page = 1, limit = DEFAULT_LIMIT, searchValue = search) => {
      if (!accessToken) {
        setMeta((prev) => ({
          ...prev,
          loading: false,
          error: 'Please log in first to load sites.',
        }))
        return
      }

      setMeta((prev) => ({ ...prev, page, limit, loading: true, error: '' }))
      try {
        const params = new URLSearchParams()
        params.set('page', String(page))
        params.set('limit', String(limit))
        if (searchValue.trim()) params.set('search', searchValue.trim())
        if (statusFilter === 'active') params.set('isActive', 'true')
        if (statusFilter === 'disabled') params.set('isActive', 'false')

        const data = await apiFetch<{
          items: SiteApi[]
          total: number
          page: number
          limit: number
          totalPages?: number
        }>(`/superadmin/sites?${params.toString()}`, undefined, accessToken)

        const mapped = (data.items ?? []).map(mapSite).filter((site) => site.id)
        setSites(mapped)
        setMeta({
          page: data.page ?? page,
          limit: data.limit ?? limit,
          total: data.total ?? 0,
          totalPages:
            data.totalPages ??
            Math.max(1, Math.ceil((data.total ?? 0) / limit)),
          loading: false,
          error: '',
        })
      } catch (error) {
        const messageText =
          error instanceof Error ? error.message : 'Failed to load sites.'
        setMeta((prev) => ({
          ...prev,
          loading: false,
          error: messageText,
        }))
      }
    },
    [accessToken, search, statusFilter],
  )

  useEffect(() => {
    fetchSites(1, DEFAULT_LIMIT, search).catch(() => null)
  }, [fetchSites, search])

  const applySearch = () => {
    setSearch(searchInput.trim())
    setMeta((prev) => ({ ...prev, page: 1 }))
  }

  const openCreateModal = () => {
    setCreateForm(emptyForm)
    setCreateError('')
    setMessage('')
    setCreateOpen(true)
  }

  const closeCreateModal = () => {
    setCreateOpen(false)
  }

  const openImportModal = () => {
    setImportFile(null)
    setImportError('')
    setImportMessage('')
    setImportResult(null)
    setMessage('')
    setImportOpen(true)
  }

  const closeImportModal = () => {
    if (importing) return
    setImportOpen(false)
  }

  const handleImportFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextFile = event.target.files?.[0] ?? null
    setImportMessage('')
    setImportResult(null)

    if (!nextFile) {
      setImportFile(null)
      setImportError('')
      return
    }

    if (!/\.xlsx$/i.test(nextFile.name)) {
      setImportFile(null)
      setImportError('File must be .xlsx')
      return
    }

    setImportFile(nextFile)
    setImportError('')
  }

  const uploadSitesImport = async () => {
    if (!accessToken) return
    if (!importFile) {
      setImportError('Select an Excel file first.')
      setImportMessage('')
      return
    }
    if (importing) return

    setImporting(true)
    setImportError('')
    setImportMessage('Importing sites...')
    setImportResult(null)

    try {
      const formData = new FormData()
      formData.append('file', importFile)
      const result = await apiFetch<SiteImportResult>(
        '/superadmin/sites/import',
        {
          method: 'POST',
          body: formData,
        },
        accessToken,
      )
      setImportResult(result)
      setImportMessage(
        `Created ${result.createdCount} sites. Skipped ${result.skippedCount}, failed ${result.failedCount}.`,
      )
      setImportFile(null)
      setMessage('Site import completed.')
      fetchSites(1, meta.limit, search).catch(() => null)
    } catch (error) {
      const messageText =
        error instanceof Error ? error.message : 'Failed to import sites.'
      setImportError(messageText)
      setImportMessage('')
    } finally {
      setImporting(false)
    }
  }

  const updateCreateForm = (field: keyof SiteForm, value: string | boolean) => {
    setCreateForm((prev) => ({ ...prev, [field]: value }))
  }

  const updateEditForm = (field: keyof SiteForm, value: string | boolean) => {
    setEditForm((prev) => ({ ...prev, [field]: value }))
  }

  const saveCreate = async () => {
    if (!accessToken) return
    const name = createForm.name.trim()
    const code = createForm.code.trim()
    const description = createForm.description.trim()

    if (!name || !code) {
      setCreateError('Please complete site name and code.')
      return
    }

    try {
      await apiFetch(
        '/superadmin/sites',
        {
          method: 'POST',
          body: JSON.stringify({
            name,
            code,
            description: description || undefined,
            isActive: createForm.isActive,
            siteFunction: createForm.siteFunction,
            materialSource: createForm.materialSource,
            referenceSiteCodes: createForm.referenceSiteCodes,
            financeApprovalEnabled: createForm.financeApprovalEnabled,
            financeControllerIds: createForm.financeControllerIds,
          }),
        },
        accessToken,
      )
      setCreateOpen(false)
      setMessage('Site created.')
      setCreateError('')
      fetchSites(1, meta.limit, search).catch(() => null)
    } catch (error) {
      const messageText =
        error instanceof Error ? error.message : 'Failed to create site.'
      setCreateError(messageText)
    }
  }

  const startEdit = (site: Site) => {
    setEditingId(site.id)
    setEditForm({
      name: site.name,
      code: site.code,
      description: site.description,
      isActive: site.isActive,
      siteFunction: site.siteFunction,
      materialSource: site.materialSource,
      referenceSiteCodes: site.referenceSiteCodes,
      financeApprovalEnabled: site.financeApprovalEnabled,
      financeControllerIds: site.financeControllerIds,
    })
    setEditError('')
    setMessage('')
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditError('')
  }

  const saveEdit = async () => {
    if (!accessToken || !editingId) return
    const name = editForm.name.trim()
    const code = editForm.code.trim()
    const description = editForm.description.trim()
    if (!name || !code) {
      setEditError('Please complete site name and code.')
      return
    }

    try {
      await apiFetch(
        `/superadmin/sites/${editingId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            name,
            code,
            description,
            isActive: editForm.isActive,
            siteFunction: editForm.siteFunction,
            materialSource: editForm.materialSource,
            referenceSiteCodes: editForm.referenceSiteCodes,
            financeApprovalEnabled: editForm.financeApprovalEnabled,
            financeControllerIds: editForm.financeControllerIds,
          }),
        },
        accessToken,
      )
      setEditingId(null)
      setEditError('')
      setMessage('Site updated.')
      fetchSites(meta.page, meta.limit, search).catch(() => null)
    } catch (error) {
      const messageText =
        error instanceof Error ? error.message : 'Failed to update site.'
      setEditError(messageText)
    }
  }

  const toggleStatus = async (site: Site) => {
    if (!accessToken) return
    const nextActive = !site.isActive
    try {
      await apiFetch(
        `/superadmin/sites/${site.id}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive: nextActive }),
        },
        accessToken,
      )
      setMessage(nextActive ? 'Site activated.' : 'Site disabled.')
      fetchSites(meta.page, meta.limit, search).catch(() => null)
    } catch (error) {
      const messageText =
        error instanceof Error ? error.message : 'Failed to update site status.'
      setEditError(messageText)
    }
  }

  const deleteSite = async (site: Site) => {
    if (!accessToken) return
    const confirmed = window.confirm(
      `Delete ${site.name} permanently? This cannot be undone.`,
    )
    if (!confirmed) return

    try {
      await apiFetch(
        `/superadmin/sites/${site.id}`,
        { method: 'DELETE' },
        accessToken,
      )
      const nextPage = sites.length === 1 && meta.page > 1 ? meta.page - 1 : meta.page
      setMessage('Site deleted permanently.')
      setEditError('')
      fetchSites(nextPage, meta.limit, search).catch(() => null)
    } catch (error) {
      const messageText =
        error instanceof Error ? error.message : 'Failed to delete site.'
      setEditError(messageText)
    }
  }

  return (
    <div className="w-full pb-2">
      <div className="space-y-6">
        <div>
          <PageHeading className="text-2xl font-semibold">Site Management</PageHeading>
        </div>

        {createOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
              className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-foreground">Create site</h3>
                  <p className="mt-1 text-xs text-muted">New workspace</p>
                </div>
                <button
                  type="button"
                  onClick={closeCreateModal}
                  className="rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold text-primary"
                >
                  Close
                </button>
              </div>

              <div className="mt-5 space-y-4">
                <div>
                  <label className="text-sm font-medium text-foreground">
                    Name
                  </label>
                  <input
                    type="text"
                    value={createForm.name}
                    onChange={(event) =>
                      updateCreateForm('name', event.target.value)
                    }
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground">
                    Code
                  </label>
                  <input
                    type="text"
                    value={createForm.code}
                    onChange={(event) =>
                      updateCreateForm('code', event.target.value)
                    }
                    placeholder="e.g. SITE-001"
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground">
                    Description
                  </label>
                  <textarea
                    value={createForm.description}
                    onChange={(event) =>
                      updateCreateForm('description', event.target.value)
                    }
                    rows={3}
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                  <input
                    type="checkbox"
                    checked={createForm.isActive}
                    onChange={(event) =>
                      updateCreateForm('isActive', event.target.checked)
                    }
                    className="h-4 w-4 rounded border-border text-primary focus:ring-accent-blue"
                  />
                  Active
                </label>
                {createError ? (
                  <p className="text-xs font-medium text-red-600">
                    {createError}
                  </p>
                ) : null}
                <SiteMaterialSettings form={createForm} onChange={setCreateForm} options={referenceOptions} />
                <FinanceApprovalSettings form={createForm} onChange={setCreateForm} options={financeControllerOptions} />
                {financeControllerError ? <p role="alert" className="text-xs text-danger">{financeControllerError}</p> : null}
                {referenceError ? <p className="text-xs text-red-600">{referenceError}</p> : null}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={saveCreate}
                    className="flex-1 rounded-md bg-primary px-4 py-3 text-sm font-semibold text-white"
                  >
                    Create site
                  </button>
                  <button
                    type="button"
                    onClick={closeCreateModal}
                    className="rounded-md border border-border bg-background px-4 py-3 text-sm font-semibold text-primary"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {editingId ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
              className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
              aria-labelledby="edit-site-title"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 id="edit-site-title" className="font-semibold text-foreground">Edit Site</h3>
                </div>
                <button
                  type="button"
                  onClick={cancelEdit}
                  aria-label="Close edit site"
                  className="rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold text-primary"
                >
                  &times;
                </button>
              </div>

              <div className="mt-5 space-y-4">
                <div>
                  <label className="text-sm font-medium text-foreground">
                    Name
                  </label>
                  <input
                    type="text"
                    value={editForm.name}
                    onChange={(event) =>
                      updateEditForm('name', event.target.value)
                    }
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground">
                    Code
                  </label>
                  <input
                    type="text"
                    value={editForm.code}
                    onChange={(event) =>
                      updateEditForm('code', event.target.value)
                    }
                    placeholder="e.g. SITE-001"
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground">
                    Description
                  </label>
                  <textarea
                    value={editForm.description}
                    onChange={(event) =>
                      updateEditForm('description', event.target.value)
                    }
                    rows={3}
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                  <input
                    type="checkbox"
                    checked={editForm.isActive}
                    onChange={(event) =>
                      updateEditForm('isActive', event.target.checked)
                    }
                    className="h-4 w-4 rounded border-border text-primary focus:ring-accent-blue"
                  />
                  Active
                </label>
                {editError ? (
                  <p className="text-xs font-medium text-red-600">
                    {editError}
                  </p>
                ) : null}
                <SiteMaterialSettings form={editForm} onChange={setEditForm} options={referenceOptions} />
                <FinanceApprovalSettings form={editForm} onChange={setEditForm} options={financeControllerOptions} />
                {financeControllerError ? <p role="alert" className="text-xs text-danger">{financeControllerError}</p> : null}
                {referenceError ? <p className="text-xs text-red-600">{referenceError}</p> : null}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={saveEdit}
                    className="flex-1 rounded-md bg-primary px-4 py-3 text-sm font-semibold text-white"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={cancelEdit}
                    className="rounded-md border border-border bg-background px-4 py-3 text-sm font-semibold text-primary"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {importOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
              className="w-full max-w-xl rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-foreground">
                    Import sites
                  </h3>
                  <p className="mt-1 text-xs text-muted">
                    Excel column: sites
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeImportModal}
                  disabled={importing}
                  className="rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold text-primary disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Close
                </button>
              </div>

              <div className="mt-5 space-y-4">
                <div>
                  <label className="text-sm font-medium text-foreground">
                    Excel file
                  </label>
                  <input
                    type="file"
                    accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={handleImportFileChange}
                    disabled={importing}
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm outline-none file:mr-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-2 file:text-xs file:font-semibold file:text-white focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20 disabled:cursor-not-allowed disabled:opacity-60"
                  />
                </div>

                {importError ? (
                  <p className="text-xs font-medium text-red-600">
                    {importError}
                  </p>
                ) : null}
                {importMessage ? (
                  <p className="text-xs font-medium text-primary">
                    {importMessage}
                  </p>
                ) : null}
                {importResult ? (
                  <div className="space-y-2 text-xs text-muted">
                    <p>
                      Processed {importResult.processedCount} rows. Created{' '}
                      {importResult.createdCount}, skipped{' '}
                      {importResult.skippedCount}, failed{' '}
                      {importResult.failedCount}.
                    </p>
                    {importResult.errors.length > 0 ? (
                      <ul className="space-y-1">
                        {importResult.errors.slice(0, 5).map((item) => (
                          <li key={`${item.row}-${item.reason}`}>
                            Row {item.row}
                            {item.name ? ` (${item.name})` : ''}:{' '}
                            {item.reason}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}

                <div className="flex flex-wrap gap-2">
                  <ActionButton
                    action="import"
                    onClick={uploadSitesImport}
                    disabled={importing}
                    className="flex-1"
                  />
                  <ActionButton
                    action="cancel"
                    onClick={closeImportModal}
                    disabled={importing}
                  />
                </div>
              </div>
            </div>
          </div>
        ) : null}

        <div className="!mt-2 rounded-md border border-border bg-surface shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search by name, code, or description"
                className="w-72 rounded-2xl border border-border bg-white px-4 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
              />
              <button
                type="button"
                onClick={applySearch}
                className="rounded-md bg-primary px-4 py-2 text-xs font-semibold text-white"
              >
                Search
              </button>
              <select
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as StatusFilter)
                }
                className="rounded-2xl border border-border bg-white px-4 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
              >
                <option value="all">All status</option>
                <option value="active">Active</option>
                <option value="disabled">Disabled</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ActionButton
                action="import"
                onClick={openImportModal}
                iconClassName="bi bi-file-earmark-spreadsheet text-base"
                size="sm"
              />
              <button
                type="button"
                onClick={openCreateModal}
                className="rounded-md border border-border bg-background px-4 py-2 text-xs font-semibold text-primary"
              >
                <span className="flex items-center gap-2">
                  <i className="bi bi-building-add text-base" aria-hidden="true" />
                  <span>Create site</span>
                </span>
              </button>
            </div>
          </div>

          <TablePagination
            page={meta.page}
            totalPages={meta.totalPages}
            loading={meta.loading}
            summary={`Showing ${sites.length} of ${meta.total} sites`}
            onPageChange={(page) => fetchSites(page, meta.limit, search)}
            className="rounded-t-md border-b border-border bg-white px-5 py-4"
          />

          <div className="max-w-full overflow-x-auto">
            <table className="dm-table min-w-full text-sm">
              <thead className="bg-background">
                <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                  <th className="w-16 px-5 py-4 font-semibold">No</th>
                  <th className="px-5 py-4 font-semibold">Name</th>
                  <th className="px-5 py-4 font-semibold">Code</th>
                  <th className="px-5 py-4 font-semibold">Description</th>
                  <th className="px-5 py-4 font-semibold">Site function</th>
                  <th className="px-5 py-4 font-semibold">Material & price source</th>
                  <th className="px-5 py-4 font-semibold">Finance approval</th>
                  <th className="px-5 py-4 font-semibold">Status</th>
                  <th className="px-5 py-4 font-semibold">Action</th>
                </tr>
              </thead>
              <LoadingTableBody
                key={JSON.stringify([meta.page, search, statusFilter])}
                loading={meta.loading}
                columns={9}
                rowCount={sites.length}
                label="Loading sites..."
                pageSize={meta.limit}
                error={meta.error}
                onRetry={() => { void fetchSites(meta.page, meta.limit, search) }}
              >
                {sites.length === 0 ? (
                  <tr className="border-t border-border">
                    <td colSpan={9} className="px-5 py-10 text-center text-muted">
                      {meta.error ? meta.error : 'No sites found.'}
                    </td>
                  </tr>
                ) : (
                  sites.map((site, index) => (
                    <tr key={site.id} className="border-t border-border">
                      <td className="px-5 py-4 text-sm text-muted">
                        {(meta.page - 1) * meta.limit + index + 1}
                      </td>
                      <td className="px-5 py-4">
                        {site.name}
                      </td>
                      <td className="px-5 py-4">
                        {site.code}
                      </td>
                      <td className="px-5 py-4">
                        {site.description || '-'}
                      </td>
                      <td className="px-5 py-4">
                        {site.siteFunction === 'corporate' ? 'Corporate' : 'Operational'}
                      </td>
                      <td className="px-5 py-4">
                        {site.materialSource === 'reference' ? `Reference sites (${site.referenceSiteCodes.length})` : 'Own site data'}
                      </td>
                      <td className="px-5 py-4">{site.financeApprovalEnabled ? `Active (${site.financeControllerIds.length} controllers)` : 'Disabled'}</td>
                      <td className="px-5 py-4">
                        {site.isActive ? 'Active' : 'Disabled'}
                      </td>
                      <td className="px-5 py-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => startEdit(site)}
                              className="rounded-md border border-border bg-background p-2 text-muted transition hover:bg-primary-soft hover:text-primary"
                              aria-label="Edit site"
                              title="Edit site"
                            >
                              <i className="bi bi-pencil-square text-base" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleStatus(site)}
                              className="rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold text-primary"
                            >
                              {site.isActive ? 'Disable' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteSite(site)}
                              className="rounded-md border border-border bg-background p-2 text-red-600 transition hover:bg-red-50"
                              aria-label="Delete site permanently"
                              title="Delete site permanently"
                            >
                              <i className="bi bi-trash text-base" aria-hidden="true" />
                            </button>
                          </div>
                      </td>
                    </tr>
                  ))
                )}
              </LoadingTableBody>
            </table>
          </div>

          {editError && !editingId ? (
            <p className="px-5 pb-2 text-xs font-medium text-red-600">
              {editError}
            </p>
          ) : null}
          {message ? (
            <p className="px-5 pb-2 text-xs font-medium text-primary">
              {message}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export default SuperadminSitesPage
