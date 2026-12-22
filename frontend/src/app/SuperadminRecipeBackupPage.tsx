import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '../lib/api'
import { useAuth } from '../lib/auth'
import PageHeading from '../components/PageHeading'

type Target = { email: string; siteMode: 'all' | 'selected'; sites: string[] }
type Settings = Target & { enabled: boolean; frequency: 'daily' | 'weekly' | 'monthly'; time: string; dayOfWeek: number; dayOfMonth: number }
const defaultSchedule = { frequency: 'daily' as const, time: '00:00', dayOfWeek: 1, dayOfMonth: 1 }
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
type Site = { code: string; name: string }
type BackupData = {
  settings: Settings
  smtpReady: boolean
  schedulerReady: boolean
  sites: Site[]
  lastRun?: { date: string; status: string; error: string; recipeCount: number; updatedAt: string } | null
}
const fieldClass = 'w-full rounded-lg border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-2 focus:ring-accent-blue/20 disabled:bg-gray-100'
const cardClass = 'min-w-0 space-y-4 rounded-xl border border-border bg-surface p-5 shadow-sm'
const buttonClass = 'inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 text-xs font-semibold text-white transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50'
const checkboxClass = 'h-4 w-4 rounded border-border text-primary focus:ring-accent-blue'

function TargetFields({ value, onChange, sites, disabled, required }: {
  value: Target; onChange: (value: Target) => void; sites: Site[]; disabled: boolean; required: boolean
}) {
  return <>
    <label className="block space-y-2 text-sm font-medium text-foreground"><span>Email recipient</span>
      <input className={fieldClass} type="email" maxLength={254} required={required} value={value.email} disabled={disabled} onChange={(event) => onChange({ ...value, email: event.target.value })} />
    </label>
    <label className="block space-y-2 text-sm font-medium text-foreground"><span>Sites</span>
      <select className={fieldClass} value={value.siteMode} disabled={disabled} onChange={(event) => onChange({ ...value, siteMode: event.target.value as Target['siteMode'] })}>
        <option value="all">All sites (includes future sites)</option><option value="selected">Selected sites</option>
      </select>
    </label>
    {value.siteMode === 'selected' && <div className="max-h-64 space-y-2 overflow-auto rounded-lg border border-border p-3">
      {sites.map((site) => <label key={site.code} className="flex items-center gap-2 text-sm text-foreground">
        <input className={checkboxClass} type="checkbox" disabled={disabled} checked={value.sites.includes(site.code)} onChange={(event) => onChange({ ...value, sites: event.target.checked ? [...value.sites, site.code] : value.sites.filter((code) => code !== site.code) })} />
        {site.name} ({site.code})
      </label>)}
    </div>}
  </>
}

export default function SuperadminRecipeBackupPage() {
  const { accessToken } = useAuth()
  const [draft, setDraft] = useState<Settings>({ ...defaultSchedule, enabled: false, email: '', siteMode: 'all', sites: [] })
  const [manual, setManual] = useState<Target>({ email: '', siteMode: 'all', sites: [] })
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)
  const [saveMessage, setSaveMessage] = useState('')
  const [saveError, setSaveError] = useState('')
  const [sendMessage, setSendMessage] = useState('')
  const [sendError, setSendError] = useState('')
  const initialized = useRef(false)
  const query = useQuery({ queryKey: ['recipe-backup'], queryFn: () => apiFetch<BackupData>('/superadmin/recipe-backup', {}, accessToken ?? undefined), refetchInterval: 5000 })
  useEffect(() => {
    if (query.data && !initialized.current) {
      setDraft({ ...defaultSchedule, ...query.data.settings })
      initialized.current = true
    }
  }, [query.data])

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    setSaveMessage(''); setSaveError('')
    if (draft.siteMode === 'selected' && !draft.sites.length) { setSaveError('Select at least one site.'); return }
    setSaving(true)
    try {
      await apiFetch('/superadmin/recipe-backup', { method: 'PUT', body: JSON.stringify(draft) }, accessToken ?? undefined)
      await query.refetch()
      setSaveMessage('Backup settings saved.')
    } catch (cause) { setSaveError(cause instanceof Error ? cause.message : 'Unable to save settings.') }
    finally { setSaving(false) }
  }

  const sendNow = async (event: FormEvent) => {
    event.preventDefault()
    if (sending) return
    setSendMessage(''); setSendError('')
    if (manual.siteMode === 'selected' && !manual.sites.length) { setSendError('Select at least one site.'); return }
    setSending(true)
    try {
      await apiFetch('/superadmin/recipe-backup/send-now', { method: 'POST', body: JSON.stringify(manual) }, accessToken ?? undefined)
      await query.refetch()
      setSendMessage('Backup queued for delivery. Check Last backup for progress.')
    } catch (cause) { setSendError(cause instanceof Error ? cause.message : 'Unable to queue backup.') }
    finally { setSending(false) }
  }

  if (query.isPending) return <p className="p-5 text-sm text-muted">Loading backup settings…</p>
  if (query.error) return <p role="alert" className="p-5 text-sm text-red-700">{query.error.message}</p>
  const data = query.data!
  const ready = data.smtpReady && data.schedulerReady
  return <div className="space-y-4 pb-10">
    <div><PageHeading className="text-2xl font-semibold">Backup Configuration</PageHeading></div>
    <p className="!mt-2 text-xs text-muted">Recipe backups include approved recipes, including inactive recipes, in Bulk Recipe Import format. Each site receives a separate Excel file.</p>
    {!ready && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700">Server configuration required. Contact the administrator to configure backup SMTP and a persistent backend worker.</p>}
    <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
      <form onSubmit={save} className={cardClass} aria-label="Scheduled Backup">
        <div className="space-y-1 border-b border-border pb-4">
          <h2 className="text-lg font-semibold text-foreground">Scheduled Backup</h2>
          <p className="text-xs text-muted">Set the recipe backup frequency and time in WIB.</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium text-foreground"><input className={checkboxClass} type="checkbox" checked={draft.enabled} disabled={saving || (!draft.enabled && !ready)} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} />Enable scheduled email backup</label>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block space-y-2 text-sm font-medium text-foreground"><span>Frequency</span>
            <select className={fieldClass} value={draft.frequency} disabled={saving} onChange={(event) => setDraft({ ...draft, frequency: event.target.value as Settings['frequency'] })}>
              <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
            </select>
          </label>
          <label className="block space-y-2 text-sm font-medium text-foreground"><span>Backup time (WIB)</span>
            <input className={fieldClass} type="time" step={60} required value={draft.time} disabled={saving} onChange={(event) => setDraft({ ...draft, time: event.target.value })} />
          </label>
        </div>
        {draft.frequency === 'weekly' && <label className="block space-y-2 text-sm font-medium text-foreground"><span>Day of week</span>
          <select className={fieldClass} value={draft.dayOfWeek} disabled={saving} onChange={(event) => setDraft({ ...draft, dayOfWeek: Number(event.target.value) })}>
            {weekdays.map((day, index) => <option key={day} value={index}>{day}</option>)}
          </select>
        </label>}
        {draft.frequency === 'monthly' && <div className="space-y-2">
          <label className="block space-y-2 text-sm font-medium text-foreground"><span>Day of month</span>
            <select className={fieldClass} value={draft.dayOfMonth} disabled={saving} onChange={(event) => setDraft({ ...draft, dayOfMonth: Number(event.target.value) })}>
              {Array.from({ length: 31 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
            </select>
          </label>
          <p className="text-xs text-muted">For shorter months, backup runs on the last day of the month.</p>
        </div>}
        <TargetFields value={draft} onChange={(target) => setDraft({ ...draft, ...target })} sites={data.sites} disabled={saving} required={draft.enabled} />
        {saveError && <p role="alert" className="text-sm text-red-700">{saveError}</p>}
        {saveMessage && <p role="status" className="text-sm text-green-700">{saveMessage}</p>}
        <button disabled={saving} className={buttonClass}>{saving ? 'Saving…' : 'Save settings'}</button>
      </form>
      <form onSubmit={sendNow} className={cardClass} aria-label="Send Backup Now">
        <div className="space-y-1 border-b border-border pb-4">
          <h2 className="text-lg font-semibold text-foreground">Send Backup Now</h2>
          <p className="text-xs text-muted">Send a recipe backup to the recipient and sites selected here.</p>
        </div>
        <TargetFields value={manual} onChange={setManual} sites={data.sites} disabled={sending} required />
        {sendError && <p role="alert" className="text-sm text-red-700">{sendError}</p>}
        {sendMessage && <p role="status" className="text-sm text-green-700">{sendMessage}</p>}
        <button disabled={sending || !ready} className={buttonClass}>{sending ? 'Queuing…' : 'Send Backup Now'}</button>
      </form>
    </div>
    <p className="text-xs text-muted">Photos, approval history, and active status are outside the import template.</p>
    <section className={cardClass}><h2 className="text-lg font-semibold text-foreground">Last backup</h2>
      {data.lastRun ? <div className="space-y-1 text-sm">
        <p>{data.lastRun.date.slice(0, 10)} · {data.lastRun.date.includes('-manual-') ? 'Manual' : 'Scheduled'} · {data.lastRun.status} · {data.lastRun.recipeCount} recipes</p>
        <p>{new Date(data.lastRun.updatedAt).toLocaleString('en-GB', { timeZone: 'Asia/Jakarta' })} WIB</p>
        {data.lastRun.error && <p role="alert" className="text-red-700">{data.lastRun.error}</p>}
      </div> : <p className="text-sm text-muted">No backup has run yet.</p>}
    </section>
  </div>
}
