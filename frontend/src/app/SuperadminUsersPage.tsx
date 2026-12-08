import LoadingTableBody from '../components/LoadingTableBody'
import PageHeading from '../components/PageHeading'
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import ActionButton from '../components/ActionButton'
import { apiFetch } from '../lib/api'
import { useAuth } from '../lib/auth'

type SuperadminUserApi = {
  id?: string
  _id?: string
  name?: string
  email?: string
  roles?: string[]
  sites?: string[]
  siteId?: string
  siteName?: string
  siteCode?: string
  site?: SiteOption
  isActive?: boolean
  otpRequired?: boolean
  idleTimeoutMinutes?: number
  createdAt?: string
}

type SiteOption = {
  id: string
  name: string
  code: string
  isActive: boolean
}

type SuperadminUser = {
  id: string
  name: string
  email: string
  roles: string[]
  sites: string[]
  siteId?: string
  siteName?: string
  siteCode?: string
  site?: SiteOption
  isActive: boolean
  otpRequired?: boolean
  idleTimeoutMinutes?: number
  createdAt: string
}

type UsersMeta = {
  page: number
  limit: number
  total: number
  totalPages: number
  loading: boolean
  error: string
}

const DEFAULT_LIMIT = 10

const formatSiteOption = (site: SiteOption) =>
  `${site.name} (${site.code})${site.isActive ? '' : ' - disabled'}`

const userRequiresSite = (roles: string[]) =>
  roles.some((role) => role !== 'superadmin')

const SuperadminUsersPage = () => {
  const { accessToken } = useAuth()
  const [users, setUsers] = useState<SuperadminUser[]>([])
  const [meta, setMeta] = useState<UsersMeta>({
    page: 1,
    limit: DEFAULT_LIMIT,
    total: 0,
    totalPages: 1,
    loading: false,
    error: '',
  })
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [selectedSites, setSelectedSites] = useState<string[]>([])
  const [siteOptions, setSiteOptions] = useState<SiteOption[]>([])
  const [filterOpen, setFilterOpen] = useState(false)
  const filterRef = useRef<HTMLDivElement | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState({ name: '', email: '', siteIds: [] as string[], idleMinutes: '', isActive: true, otpRequired: true })
  const [editError, setEditError] = useState('')
  const [editSiteSearch, setEditSiteSearch] = useState('')
  const [saving, setSaving] = useState(false)
  const [passwordId, setPasswordId] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [message, setMessage] = useState('')
  const [importError, setImportError] = useState('')
  const [importMessage, setImportMessage] = useState('')
  const [importing, setImporting] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'chef',
    siteIds: [] as string[],
    otpRequired: true,
  })
  const [createError, setCreateError] = useState('')

  const fetchUsers = useCallback(
    async (page = 1, limit = DEFAULT_LIMIT, searchValue = '') => {
      if (!accessToken) {
        setMeta((prev) => ({
          ...prev,
          loading: false,
          error: 'Please log in first to load users.',
        }))
        return
      }

      setMeta((prev) => ({ ...prev, page, limit, loading: true, error: '' }))
      try {
        const params = new URLSearchParams()
        params.set('page', String(page))
        params.set('limit', String(limit))
        if (searchValue.trim()) {
          params.set('search', searchValue.trim())
        }
        if (selectedSites.length) {
          params.set('sites', selectedSites.join(','))
        }

        const data = await apiFetch<{
          items: SuperadminUserApi[]
          total: number
          page: number
          limit: number
          totalPages?: number
        }>(`/superadmin/users?${params.toString()}`, undefined, accessToken)

        const mapped = (data.items ?? []).map((item) => ({
          id: item.id ?? item._id ?? '',
          name: item.name ?? '',
          email: item.email ?? '',
          roles: item.roles ?? [],
          sites: item.sites ?? [],
          siteId: item.siteId,
          siteName: item.siteName,
          siteCode: item.siteCode,
          site: item.site,
          isActive: item.isActive ?? true,
          idleTimeoutMinutes: item.idleTimeoutMinutes,
          otpRequired: item.otpRequired ?? true,
          createdAt: item.createdAt ?? '',
        }))

        setUsers(mapped)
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
          error instanceof Error ? error.message : 'Failed to load users.'
        setMeta((prev) => ({
          ...prev,
          loading: false,
          error: messageText,
        }))
      }
    },
    [accessToken, selectedSites],
  )

  useEffect(() => {
    fetchUsers(1, DEFAULT_LIMIT, search).catch(() => null)
  }, [fetchUsers, search])

  const fetchSiteOptions = useCallback(async () => {
    if (!accessToken) {
      setSiteOptions([])
      setSelectedSites([])
      return
    }

    try {
      const data = await apiFetch<{
        items?: Array<{
          id?: string
          _id?: string
          name?: string
          code?: string
          isActive?: boolean
        }>
      }>(
        '/superadmin/sites?limit=200',
        undefined,
        accessToken,
      )
      const normalized = (data.items ?? [])
        .map((site) => ({
          id: site.id ?? site._id ?? '',
          name: site.name ?? '',
          code: site.code ?? '',
          isActive: site.isActive ?? true,
        }))
        .filter((site) => site.id && site.code)
      setSiteOptions(normalized)
      const codes = normalized.map((site) => site.code)
      setSelectedSites((prev) =>
        prev.filter((site) => codes.includes(site)),
      )
    } catch {
      setSiteOptions([])
      setSelectedSites([])
    }
  }, [accessToken])

  useEffect(() => {
    fetchSiteOptions().catch(() => null)
  }, [fetchSiteOptions])

  useEffect(() => {
    if (!filterOpen) return

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (filterRef.current && !filterRef.current.contains(target)) {
        setFilterOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [filterOpen])

  const startEdit = (target: SuperadminUser) => {
    const assignedSiteIds = target.sites
      .map((code) => siteOptions.find((site) => site.code === code)?.id)
      .filter((id): id is string => Boolean(id))
    if (!assignedSiteIds.length && target.siteId) {
      assignedSiteIds.push(target.siteId)
    }
    setEditingId(target.id)
    setEditSiteSearch('')
    setEditForm({
      name: target.name,
      email: target.email,
      siteIds: assignedSiteIds,
      idleMinutes: target.idleTimeoutMinutes?.toString() ?? '',
      isActive: target.isActive,
      otpRequired: target.otpRequired ?? true,
    })
    setEditError('')
    setMessage('')
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditForm({ name: '', email: '', siteIds: [], idleMinutes: '', isActive: true, otpRequired: true })
    setEditError('')
  }

  const handleEditChange = (
    field: 'name' | 'email',
    value: string,
  ) => {
    setEditForm((prev) => ({ ...prev, [field]: value }))
  }

  const saveEdit = async () => {
    if (saving || !editingId) return
    const nextName = editForm.name.trim()
    const nextEmail = editForm.email.trim()
    const selectedSites = siteOptions.filter((site) => editForm.siteIds.includes(site.id))
    const target = users.find((item) => item.id === editingId)
    if (!nextName || !nextEmail) {
      setEditError('Please complete name and email before saving.')
      return
    }
    if (target && userRequiresSite(target.roles) && selectedSites.length === 0) {
      setEditError('Please assign a site for operational users.')
      return
    }

    if (editForm.idleMinutes && (!Number.isSafeInteger(Number(editForm.idleMinutes)) || Number(editForm.idleMinutes) < 1)) {
      setEditError('Enter a positive whole number of minutes.')
      return
    }
    if (target?.isActive && !editForm.isActive && !window.confirm('Deactivate this account and revoke its session?')) return
    setSaving(true)
    try {
      await apiFetch(
        `/superadmin/users/${editingId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            otpRequired: editForm.otpRequired,
            isActive: editForm.isActive,
            idleTimeoutMinutes: editForm.idleMinutes ? Number(editForm.idleMinutes) : null,
            name: nextName,
            email: nextEmail,
            siteId: selectedSites[0]?.id ?? '',
            sites: selectedSites.map((site) => site.code),
          }),
        },
        accessToken ?? undefined,
      )
      setEditingId(null)
      setMessage('User updated.')
      setEditError('')
      fetchUsers(meta.page, meta.limit, search).catch(() => null)
      fetchSiteOptions().catch(() => null)
    } catch (error) {
      const messageText =
        error instanceof Error ? error.message : 'Failed to update user.'
      setEditError(messageText)
    } finally {
      setSaving(false)
    }
  }

  const openPasswordEditor = (id: string) => {
    setPasswordId(id)
    setPassword('')
    setPasswordError('')
    setMessage('')
  }

  const cancelPassword = () => {
    setPasswordId(null)
    setPassword('')
    setPasswordError('')
  }

  const savePassword = async () => {
    if (saving || !passwordId) return
    const nextPassword = password.trim()
    if (nextPassword.length < 6) {
      setPasswordError('Password must be at least 6 characters.')
      return
    }

    setSaving(true)
    try {
      await apiFetch(
        `/superadmin/users/${passwordId}/password`,
        {
          method: 'PATCH',
          body: JSON.stringify({ password: nextPassword }),
        },
        accessToken ?? undefined,
      )
      setPasswordId(null)
      setPassword('')
      setMessage('Password updated.')
      setPasswordError('')
    } catch (error) {
      const messageText =
        error instanceof Error ? error.message : 'Failed to update password.'
      setPasswordError(messageText)
    } finally {
      setSaving(false)
    }
  }

  const deleteUser = async (id: string, email: string) => {
    if (!accessToken) return
    const ok = window.confirm(`Delete ${email}?`)
    if (!ok) return

    setDeleteError('')
    setMessage('')
    try {
      await apiFetch(
        `/superadmin/users/${id}`,
        { method: 'DELETE' },
        accessToken,
      )
      setEditingId(null)
      setPasswordId(null)
      setMessage('User deleted.')
      fetchUsers(meta.page, meta.limit, search).catch(() => null)
      fetchSiteOptions().catch(() => null)
    } catch (error) {
      const messageText =
        error instanceof Error ? error.message : 'Failed to delete user.'
      setDeleteError(messageText)
    }
  }

  const applySearch = () => {
    setSearch(searchInput.trim())
    setFilterOpen(false)
    setMeta((prev) => ({ ...prev, page: 1 }))
  }

  const toggleSiteFilter = (site: string) => {
    setSelectedSites((prev) =>
      prev.includes(site)
        ? prev.filter((item) => item !== site)
        : [...prev, site],
    )
    setMeta((prev) => ({ ...prev, page: 1 }))
  }

  const clearSiteFilter = () => {
    setSelectedSites([])
    setMeta((prev) => ({ ...prev, page: 1 }))
  }

  const formatUserSite = (item: SuperadminUser) => {
    const codes = item.sites.length
      ? item.sites
      : item.siteCode
        ? [item.siteCode]
        : []
    if (codes.length > 3) return `${codes.length} sites assigned`
    const names = codes.map(
      (code) => siteOptions.find((site) => site.code === code)?.name ?? code,
    )
    if (names.length) return names.join(', ')
    return item.siteName?.trim() || '-'
  }

  const activeSiteIds = siteOptions
    .filter((site) => site.isActive)
    .map((site) => site.id)

  const siteSearchQuery = editSiteSearch.trim().toLowerCase()
  const filteredEditSites = siteOptions.filter((site) =>
    `${site.name} ${site.code}`.toLowerCase().includes(siteSearchQuery),
  )

  const openCreateModal = () => {
    setCreateError('')
    setCreateForm({
      name: '',
      email: '',
      password: '',
      role: 'chef',
      siteIds: [],
      otpRequired: true,
    })
    setCreateOpen(true)
  }

  const closeCreateModal = () => {
    setCreateOpen(false)
  }

  const handleCreateChange = (
    field: 'name' | 'email' | 'password' | 'role',
    value: string,
  ) => {
    setCreateForm((prev) => ({ ...prev, [field]: value }))
  }

  const saveCreate = async () => {
    if (!accessToken) return
    const name = createForm.name.trim()
    const email = createForm.email.trim()
    const password = createForm.password.trim()
    const role = createForm.role.trim()
    const selectedSites = siteOptions.filter((site) => createForm.siteIds.includes(site.id))

    if (!name || !email || !password) {
      setCreateError('Please complete name, email, and password.')
      return
    }
    if (password.length < 6) {
      setCreateError('Password must be at least 6 characters.')
      return
    }
    if (role !== 'superadmin' && selectedSites.length === 0) {
      setCreateError('Please assign a site for operational users.')
      return
    }

    try {
      await apiFetch(
        '/superadmin/users',
        {
          method: 'POST',
          body: JSON.stringify({
            name,
            email,
            password,
            otpRequired: createForm.otpRequired,
            roles: role ? [role] : undefined,
            siteId: selectedSites[0]?.id,
            sites: selectedSites.map((site) => site.code),
          }),
        },
        accessToken,
      )
      setCreateOpen(false)
      setMessage('User created.')
      setCreateError('')
      fetchUsers(meta.page, meta.limit, search).catch(() => null)
      fetchSiteOptions().catch(() => null)
    } catch (error) {
      const messageText =
        error instanceof Error ? error.message : 'Failed to create user.'
      setCreateError(messageText)
    }
  }

  const openImportModal = () => {
    setImportError('')
    setImportMessage('')
    setImportOpen(true)
  }

  const handleImportFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const nextFile = event.target.files?.[0] ?? null
    event.target.value = ''
    if (!nextFile) return

    const isExcelFile = /\.(xlsx|xls)$/i.test(nextFile.name)
    if (!isExcelFile) {
      setImportError('File must be .xlsx or .xls')
      setImportMessage('')
      return
    }

    if (!accessToken) {
      setImportError('Please log in first to import users.')
      setImportMessage('')
      return
    }

    setImporting(true)
    setImportError('')
    setImportMessage('')
    setMessage('')

    try {
      const formData = new FormData()
      formData.append('file', nextFile)

      const result = await apiFetch<{
        insertedCount: number
        skippedCount?: number
      }>(
        '/superadmin/users/import',
        {
          method: 'POST',
          body: formData,
        },
        accessToken,
      )

      const skipped = result.skippedCount ?? 0
      setImportMessage(
        `${result.insertedCount} users imported${skipped ? `, ${skipped} skipped` : ''}.`,
      )
      fetchUsers(meta.page, meta.limit, search).catch(() => null)
      fetchSiteOptions().catch(() => null)
    } catch (error) {
      const messageText =
        error instanceof Error ? error.message : 'Failed to import users.'
      setImportError(messageText)
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className="w-full pb-2">
      <div className="space-y-6">
        <div className="space-y-2">
          <div>
            <PageHeading className="text-2xl font-semibold">User Management</PageHeading>
          </div>


          {editingId || passwordId ? (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
              <div
                className="max-h-[calc(100dvh-2rem)] w-full max-w-xl overflow-y-auto rounded-md border border-border bg-surface p-6 shadow-xl"
                role="dialog"
                aria-modal="true"
                aria-labelledby="user-form-title"
              >
                <div className="flex items-start justify-between gap-3">
                  <h3 id="user-form-title" className="font-semibold text-foreground">
                    {editingId ? 'Edit user' : 'Reset password'}
                  </h3>
                  <button
                    type="button"
                    onClick={editingId ? cancelEdit : cancelPassword}
                    disabled={saving}
                    className="rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold text-primary disabled:opacity-60"
                  >
                    Close
                  </button>
                </div>
                <form
                  className="mt-5 space-y-4"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void (editingId ? saveEdit() : savePassword())
                  }}
                >
                  <fieldset disabled={saving} className="space-y-4">
                    {editingId ? (
                      <>
                        <div className="text-sm font-medium text-foreground">
                          <label className="block mb-2">
                            <input type="checkbox" checked={editForm.isActive} onChange={(event) => setEditForm((prev) => ({ ...prev, isActive: event.target.checked }))} /> Active account
                          </label>
                          <label className="block my-2">
                            <input type="checkbox" checked={editForm.otpRequired} onChange={(event) => setEditForm((prev) => ({ ...prev, otpRequired: event.target.checked }))} /> Require OTP verification
                          </label>
                          <p className="text-xs mb-2">OTP is verified once per day for each browser. Turning this off allows password-only login. Changing this setting signs the user out.</p>
                          <label htmlFor="idle-duration-mode">Session duration</label>
                          <select id="idle-duration-mode" className="block w-full border rounded px-3 py-2 my-2" value={editForm.idleMinutes === '' ? 'default' : 'custom'} onChange={(event) => setEditForm((prev) => ({ ...prev, idleMinutes: event.target.value === 'default' ? '' : '480' }))}>
                            <option value="default">Follow default (8 hours)</option>
                            <option value="custom">Custom duration</option>
                          </select>
                          {editForm.idleMinutes !== '' && <input aria-label="Session duration in minutes" type="number" min="1" step="1" value={editForm.idleMinutes} onChange={(event) => setEditForm((prev) => ({ ...prev, idleMinutes: event.target.value || '1' }))} className="block w-full border rounded px-3 py-2" />}
                          <span className="block text-xs my-2">Minutes since last activity in SPICES. Changes apply at next login.</span>
                        </div>
                        <label className="block text-sm font-medium text-foreground">
                          Name
                          <input
                            autoFocus
                            type="text"
                            value={editForm.name}
                            onChange={(event) => handleEditChange('name', event.target.value)}
                            className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                          />
                        </label>
                        <label className="block text-sm font-medium text-foreground">
                          Email
                          <input
                            type="email"
                            value={editForm.email}
                            onChange={(event) => handleEditChange('email', event.target.value)}
                            className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                          />
                        </label>
                        <div>
                          <p className="mb-2 text-sm font-medium text-foreground">Sites</p>
                          <input
                            type="search"
                            aria-label="Search sites by name or code"
                            placeholder="Search sites by name or code"
                            value={editSiteSearch}
                            onChange={(event) => setEditSiteSearch(event.target.value)}
                            className="mb-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                          />
                          <div className="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-border bg-white p-2">
                            <label className="flex items-center gap-2 border-b border-border pb-2 text-xs font-semibold">
                              <input
                                type="checkbox"
                                checked={activeSiteIds.length > 0 && activeSiteIds.every((id) => editForm.siteIds.includes(id))}
                                onChange={() =>
                                  setEditForm((prev) => ({
                                    ...prev,
                                    siteIds:
                                      activeSiteIds.length > 0 && activeSiteIds.every((id) => prev.siteIds.includes(id))
                                        ? prev.siteIds.filter((id) => !activeSiteIds.includes(id))
                                        : Array.from(new Set([...prev.siteIds, ...activeSiteIds])),
                                  }))
                                }
                              />
                              <span>Select all sites</span>
                            </label>
                            {filteredEditSites.map((site) => (
                              <label key={site.id} className="flex items-center gap-2 text-xs">
                                <input
                                  type="checkbox"
                                  checked={editForm.siteIds.includes(site.id)}
                                  onChange={() =>
                                    setEditForm((prev) => ({
                                      ...prev,
                                      siteIds: prev.siteIds.includes(site.id)
                                        ? prev.siteIds.filter((id) => id !== site.id)
                                        : [...prev.siteIds, site.id],
                                    }))
                                  }
                                  disabled={!site.isActive}
                                />
                                <span>{formatSiteOption(site)}</span>
                              </label>
                            ))}
                          </div>
                          {filteredEditSites.length === 0 ? (
                            <p className="text-xs text-muted">
                              {siteOptions.length === 0 ? 'No site data yet.' : 'No sites found.'}
                            </p>
                          ) : null}
                        </div>
                      </>
                    ) : (
                      <>
                        <p className="text-sm text-muted">
                          {users.find((item) => item.id === passwordId)?.name}
                          <br />
                          {users.find((item) => item.id === passwordId)?.email}
                        </p>
                        <label className="block text-sm font-medium text-foreground">
                          New password
                          <input
                            autoFocus
                            type="password"
                            autoComplete="new-password"
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                          />
                        </label>
                      </>
                    )}
                    {(editingId ? editError : passwordError) ? (
                      <p role="alert" className="text-xs font-medium text-red-600">
                        {editingId ? editError : passwordError}
                      </p>
                    ) : null}
                    <div className="flex justify-end gap-2">
                      <ActionButton action="cancel" onClick={editingId ? cancelEdit : cancelPassword} size="sm" />
                      <button type="submit" className="rounded-md bg-primary px-4 py-2 text-xs font-semibold text-white disabled:opacity-60">
                        {saving ? 'Saving...' : 'Save'}
                      </button>
                    </div>
                  </fieldset>
                </form>
              </div>
            </div>
          ) : null}

          {createOpen ? (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
              <div
                className="w-full max-w-xl rounded-md border border-border bg-surface p-6 shadow-xl"
                role="dialog"
                aria-modal="true"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold text-foreground">
                      Create account
                    </h3>
                    <p className="mt-1 text-xs text-muted">
                      New user
                    </p>
                    <p className="mt-2 text-sm text-muted">
                      Add a new user and assign their role.
                    </p>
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
                        handleCreateChange('name', event.target.value)
                      }
                      className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                    />
                  </div>
                  <div>
                    <label className="text-sm font-medium text-foreground">
                      Email
                    </label>
                    <input
                      type="email"
                      value={createForm.email}
                      onChange={(event) =>
                        handleCreateChange('email', event.target.value)
                      }
                      className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                    />
                  </div>
                  <div>
                    <label className="text-sm font-medium text-foreground">
                      Password
                    </label>
                    <input
                      type="password"
                      value={createForm.password}
                      onChange={(event) =>
                        handleCreateChange('password', event.target.value)
                      }
                      className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                    />
                  </div>
                  <label className="block text-sm font-medium text-foreground">
                    <input type="checkbox" checked={createForm.otpRequired} onChange={(event) => setCreateForm((prev) => ({ ...prev, otpRequired: event.target.checked }))} /> Require OTP verification
                  </label>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="text-sm font-medium text-foreground">
                        Role
                      </label>
                      <select
                        value={createForm.role}
                        onChange={(event) =>
                          handleCreateChange('role', event.target.value)
                        }
                        className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                      >
                        <option value="chef">chef</option>
                        <option value="corporate-chef">corporate-chef</option>
                        <option value="unit-manager">unit-manager</option>
                        <option value="finance-controller">finance-controller</option>
                        <option value="executive">executive</option>
                        <option value="admin-site">admin-site</option>
                        <option value="storekeeper">storekeeper</option>
                        <option value="superadmin">superadmin</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-sm font-medium text-foreground">
                        Site
                      </label>
                      <div className="mt-2 max-h-36 space-y-1 overflow-y-auto rounded-2xl border border-border bg-white p-3">
                        <label className="flex items-center gap-2 border-b border-border pb-2 text-sm font-semibold">
                          <input
                            type="checkbox"
                            checked={activeSiteIds.length > 0 && activeSiteIds.every((id) => createForm.siteIds.includes(id))}
                            onChange={() =>
                              setCreateForm((prev) => ({
                                ...prev,
                                siteIds:
                                  activeSiteIds.length > 0 && activeSiteIds.every((id) => prev.siteIds.includes(id))
                                    ? prev.siteIds.filter((id) => !activeSiteIds.includes(id))
                                    : Array.from(new Set([...prev.siteIds, ...activeSiteIds])),
                              }))
                            }
                          />
                          <span>Select all sites</span>
                        </label>
                        {siteOptions.map((site) => (
                          <label key={site.id} className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={createForm.siteIds.includes(site.id)}
                              onChange={() =>
                                setCreateForm((prev) => ({
                                  ...prev,
                                  siteIds: prev.siteIds.includes(site.id)
                                    ? prev.siteIds.filter((id) => id !== site.id)
                                    : [...prev.siteIds, site.id],
                                }))
                              }
                              disabled={!site.isActive}
                            />
                            <span>{formatSiteOption(site)}</span>
                          </label>
                        ))}
                        {siteOptions.length === 0 ? <span className="text-xs text-muted">No site data yet.</span> : null}
                      </div>
                    </div>
                  </div>
                  {createError ? (
                    <p className="text-xs font-medium text-red-600">
                      {createError}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={saveCreate}
                      className="flex-1 rounded-md bg-primary px-4 py-3 text-sm font-semibold text-white"
                    >
                      Create user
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
                      Import accounts
                    </h3>
                    <p className="mt-1 text-xs text-muted">
                      Upload Excel file
                    </p>
                    <p className="mt-2 text-sm text-muted">
                      Import multiple user accounts at once using .xlsx or .xls.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setImportOpen(false)}
                    disabled={importing}
                    className="rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold text-primary disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Close
                  </button>
                </div>

                <div className="mt-4 rounded-md border border-border bg-background p-4 text-sm text-muted">
                  <p className="text-xs text-muted">
                    Required columns
                  </p>
                  <ul className="mt-2 list-disc space-y-1 pl-5">
                    <li>name</li>
                    <li>email</li>
                    <li>password</li>
                    <li>roles</li>
                    <li>sites</li>
                  </ul>
                  <p className="mt-3 text-xs text-muted">
                    roles: superadmin, chef, corporate-chef, unit-manager, finance-controller, executive,
                    admin-site, storekeeper. You can
                    separate multiple roles with commas.
                  </p>
                  <p className="mt-2 text-xs text-muted">
                    sites can contain an existing site code or a new site name.
                    New sites will be created automatically with the next SXXX
                    code.
                  </p>
                </div>

                <div className="mt-4">
                  <label className="text-sm font-medium text-foreground">
                    File Excel
                  </label>
                  <input
                    type="file"
                    accept=".xlsx,.xls"
                    onChange={handleImportFileChange}
                    disabled={importing}
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm file:mr-4 file:rounded-xl file:border-0 file:bg-primary-soft file:px-3 file:py-2 file:text-xs file:font-semibold file:text-primary disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  {importing ? (
                    <p className="mt-2 text-xs text-muted">Importing...</p>
                  ) : null}
                  {importError ? (
                    <p className="mt-2 text-xs font-medium text-red-600">
                      {importError}
                    </p>
                  ) : null}
                  {importMessage ? (
                    <p className="mt-2 text-xs font-medium text-primary">
                      {importMessage}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          <div className="rounded-md border border-border bg-surface shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search by name or email"
                className="w-56 rounded-2xl border border-border bg-white px-4 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
              />
              <button
                type="button"
                onClick={applySearch}
                className="rounded-md bg-primary px-4 py-2 text-xs font-semibold text-white"
              >
                Search
              </button>
              <div className="relative" ref={filterRef}>
                <button
                  type="button"
                  onClick={() => setFilterOpen((prev) => !prev)}
                  aria-expanded={filterOpen}
                  aria-haspopup="menu"
                  className="rounded-md border border-border bg-background px-4 py-2 text-xs font-semibold text-primary"
                >
                  <span className="flex items-center gap-2">
                    <span>
                      {selectedSites.length
                        ? `Filter (${selectedSites.length})`
                        : 'Filter'}
                    </span>
                    <i
                      className={`bi bi-chevron-down text-[10px] transition-transform ${filterOpen ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </span>
                </button>
                {filterOpen ? (
                  <>
                    <button
                      type="button"
                      aria-label="Close filter panel"
                      className="fixed inset-0 z-30 cursor-default bg-transparent md:hidden"
                      onClick={() => setFilterOpen(false)}
                    />
                    <div className="fixed left-3 right-3 top-56 z-40 mt-0 max-h-[calc(100vh-15rem)] overflow-y-auto rounded-md border border-border bg-white p-3 shadow-lg md:absolute md:left-0 md:right-auto md:top-full md:mt-2 md:w-64 md:max-h-none md:overflow-visible">
                      <div className="mb-3 flex items-center justify-between border-b border-border pb-2 md:hidden">
                        <p className="text-xs font-semibold text-primary">Filter</p>
                        <button
                          type="button"
                          onClick={() => setFilterOpen(false)}
                          className="flex h-7 w-7 items-center justify-center rounded-md bg-primary-soft text-primary transition hover:bg-primary hover:text-white"
                          aria-label="Close filter"
                        >
                          <i className="bi bi-x-lg text-[10px]" aria-hidden="true" />
                        </button>
                      </div>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-muted">Sites</p>
                      <button
                        type="button"
                        onClick={clearSiteFilter}
                        disabled={selectedSites.length === 0}
                        className="text-[11px] font-semibold text-primary disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Clear
                      </button>
                    </div>
                    {siteOptions.length === 0 ? (
                      <p className="mt-2 text-xs text-muted">No site data yet.</p>
                    ) : (
                      <div className="mt-2 max-h-56 space-y-1 overflow-y-auto pr-1">
                        {siteOptions.map((site) => (
                          <label
                            key={site.id}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-background"
                          >
                            <input
                              type="checkbox"
                              checked={selectedSites.includes(site.code)}
                              onChange={() => toggleSiteFilter(site.code)}
                              className="h-4 w-4 rounded border-border text-primary focus:ring-accent-blue"
                            />
                            <span>{formatSiteOption(site)}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                  </>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openCreateModal}
                className="rounded-md border border-border bg-background px-4 py-2 text-xs font-semibold text-primary"
              >
                <span className="flex items-center gap-2">
                  <i className="bi bi-person-plus text-base" aria-hidden="true" />
                  <span>Create user</span>
                </span>
              </button>
              <ActionButton
                action="import"
                onClick={openImportModal}
                iconClassName="bi bi-upload text-base"
                size="sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-t-md border-b border-border bg-white px-5 py-4 text-xs">
            <span className="text-muted">
              Showing {users.length} of {meta.total} users
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fetchUsers(meta.page - 1, meta.limit, search)}
                disabled={meta.page <= 1 || meta.loading}
                className="rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold text-primary disabled:cursor-not-allowed disabled:opacity-60"
              >
                Prev
              </button>
              <span className="text-xs font-semibold text-foreground">
                Page {meta.page} / {meta.totalPages}
              </span>
              <button
                type="button"
                onClick={() => fetchUsers(meta.page + 1, meta.limit, search)}
                disabled={meta.page >= meta.totalPages || meta.loading}
                className="rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold text-primary disabled:cursor-not-allowed disabled:opacity-60"
              >
                Next
              </button>
            </div>
          </div>

          <div className="max-w-full overflow-x-auto">
            <table className="dm-table min-w-full text-sm">
              <thead className="bg-background">
                <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                  <th className="w-16 px-5 py-4 font-semibold">No</th>
                  <th className="px-5 py-4 font-semibold">Name</th>
                  <th className="px-5 py-4 font-semibold">Email</th>
                  <th className="px-5 py-4 font-semibold">Roles</th>
                  <th className="px-5 py-4 font-semibold">Site</th>
                  <th className="px-5 py-4 font-semibold">Status</th>
                  <th className="px-5 py-4 font-semibold">Action</th>
                </tr>
              </thead>
              <LoadingTableBody
                key={JSON.stringify([meta.page, search, selectedSites])}
                loading={meta.loading}
                columns={7}
                rowCount={users.length}
                label="Loading users..."
                pageSize={meta.limit}
                error={meta.error}
                onRetry={() => { void fetchUsers(meta.page, meta.limit, search) }}
              >
                {users.length === 0 ? (
                  <tr className="border-t border-border">
                    <td colSpan={7} className="px-5 py-10 text-center text-muted">
                      {meta.error ? meta.error : 'No users found.'}
                    </td>
                  </tr>
                ) : (
                  users.map((item, index) => (
                    <tr key={item.id} className="border-t border-border">
                      <td className="px-5 py-4 text-sm text-muted">
                        {(meta.page - 1) * meta.limit + index + 1}
                      </td>
                      <td className="px-5 py-4">{item.name}</td>
                      <td className="px-5 py-4">{item.email}</td>
                      <td className="px-5 py-4">
                        {item.roles.length ? item.roles.join(', ') : '-'}
                      </td>
                      <td className="px-5 py-4">{formatUserSite(item)}</td>
                      <td className="px-5 py-4">
                        {item.isActive ? 'Active' : 'Disabled'} | OTP {item.otpRequired === false ? 'Off' : 'On'} | {item.idleTimeoutMinutes ? `${item.idleTimeoutMinutes} min` : 'Default (480 min)'}
                      </td>
                      <td className="px-5 py-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => startEdit(item)}
                              className="rounded-md border border-border bg-background p-2 text-muted transition hover:bg-primary-soft hover:text-primary"
                              aria-label="Edit user"
                              title="Edit user"
                            >
                              <i
                                className="bi bi-pencil-square text-base"
                                aria-hidden="true"
                              />
                            </button>
                              <button
                                type="button"
                                onClick={() => openPasswordEditor(item.id)}
                                className="rounded-md border border-border bg-background p-2 text-muted transition hover:bg-primary-soft hover:text-primary"
                                aria-label="Change password"
                                title="Change password"
                              >
                                <i className="bi bi-lock text-base" aria-hidden="true" />
                              </button>
                            <button
                              type="button"
                              onClick={() => deleteUser(item.id, item.email)}
                              className="rounded-md border border-border bg-background p-2 text-danger transition hover:bg-danger/10"
                              aria-label="Delete user"
                              title="Delete user"
                            >
                              <i
                                className="bi bi-trash text-base"
                                aria-hidden="true"
                              />
                            </button>
                          </div>
                      </td>
                    </tr>
                  ))
                )}
              </LoadingTableBody>
            </table>
          </div>

          {deleteError ? (
            <p className="px-5 pb-2 text-xs font-medium text-red-600">
              {deleteError}
            </p>
          ) : null}
          {importError ? (
            <p className="px-5 pb-2 text-xs font-medium text-red-600">
              {importError}
            </p>
          ) : null}
          {message ? (
            <p className="px-5 pb-2 text-xs font-medium text-primary">
              {message}
            </p>
          ) : null}
          {importMessage ? (
            <p className="px-5 pb-2 text-xs font-medium text-primary">
              {importMessage}
            </p>
          ) : null}
        </div>
      </div>
      </div>
    </div>
  )
}

export default SuperadminUsersPage

