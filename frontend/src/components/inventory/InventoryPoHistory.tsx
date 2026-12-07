import { Fragment, useEffect, useState, type ReactNode } from 'react'
import LoadingTableBody from '../LoadingTableBody'
import TablePagination from '../TablePagination'
import { apiFetch } from '../../lib/api'
import { inventoryDate, inventoryQuantityLabel, type InventoryPurchaseOrder } from '../../lib/inventory'

type Props = {
  site: string
  accessToken: string
  siteSelector?: ReactNode
}

const field = 'mt-2 w-full min-w-0 rounded-xl border border-black bg-white px-3 py-2 text-xs text-black shadow-sm outline-none [color-scheme:light] focus:border-black focus:ring-4 focus:ring-accent-blue/20'
const sources = { import: 'Import PO', manual: 'Manual input', edit: 'Receipt correction' }

export default function InventoryPoHistory({ site, accessToken, siteSelector }: Props) {
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)
  const [items, setItems] = useState<InventoryPurchaseOrder[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(Boolean(site))
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [expanded, setExpanded] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setItems([])
    setTotal(0)
    setError('')
    setExpanded(null)
    setLoading(Boolean(site))
    if (!site) return () => controller.abort()
    if (from && to && from > to) {
      setError('Start date must not be after end date.')
      setLoading(false)
      return () => controller.abort()
    }
    const params = new URLSearchParams({ site, search, page: String(page), limit: '20' })
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    const timer = window.setTimeout(() => {
      apiFetch<{ items: InventoryPurchaseOrder[]; total: number }>(
        `/inventory/purchase-orders?${params}`, { signal: controller.signal }, accessToken,
      ).then((result) => {
        if (controller.signal.aborted) return
        setItems(result.items)
        setTotal(result.total)
      }).catch((reason) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Failed to load PO history.')
      }).finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    }, 200)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [accessToken, site, search, from, to, page, revision])

  return (
    <section className="rounded-md border border-border bg-surface p-6 shadow-sm">
      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-6 [&>*]:min-w-0">
        {siteSelector && <div>{siteSelector}</div>}
        <label className="text-xs font-medium text-black">
          No. PO
          <input type="search" maxLength={200} value={search} placeholder="Search No. PO"
            onChange={(event) => { setSearch(event.target.value); setPage(1) }} className={field} />
        </label>
        <label className="text-xs font-medium text-black">
          Received from
          <input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1) }} className={field} />
        </label>
        <label className="text-xs font-medium text-black">
          Received to
          <input type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1) }} className={field} />
        </label>
      </div>
      <div className="mt-6 max-w-full overflow-x-auto rounded-md border border-border">
        <TablePagination page={page} totalPages={Math.max(1, Math.ceil(total / 20))} onPageChange={setPage} loading={loading}
          summary={`Showing ${items.length} of ${total} receipts`} className="rounded-t-md border-b border-border bg-white px-4 py-3" />
        <table className="dm-table w-full min-w-[1000px] bg-white text-sm">
          <thead className="bg-background">
            <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">{['No', 'No. PO', 'Received date', 'Recorded at', 'Recorded by', 'Source', 'Receipt status', 'Site', 'Details'].map((label) => (
              <th key={label} scope="col" className={label === 'No' ? 'w-12 px-2 py-3 text-center font-semibold' : 'px-4 py-3 font-semibold'}>{label}</th>
            ))}</tr>
          </thead>
          <LoadingTableBody key={`${site}-${search}-${from}-${to}-${page}`} loading={loading} columns={9}
            rowCount={items.length} pageSize={20} error={error} onRetry={() => setRevision((value) => value + 1)}>
            {!loading && !error && !items.length && <tr className="border-t border-border"><td colSpan={9} className="px-4 py-10 text-center text-muted">
              {site ? 'No recorded PO found.' : 'Select a site to view PO history.'}
            </td></tr>}
            {items.map((item, index) => (
              <Fragment key={item._id}>
                <tr className="border-t border-border">
                  <td className="px-2 py-3 text-center">{(page - 1) * 20 + index + 1}</td>
                  <td className="max-w-64 break-words px-4 py-3 font-semibold">{item.reference}</td>
                  <td className="whitespace-nowrap px-4 py-3">{inventoryDate(item.occurredAt)}</td>
                  <td className="whitespace-nowrap px-4 py-3">{item.createdAt ? new Date(item.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Jakarta' }) : '—'}</td>
                  <td className="px-4 py-3">{item.actor}</td>
                  <td className="px-4 py-3">{sources[item.source]}</td>
                  <td className="px-4 py-3">{item.reversedAt ? 'Cancelled / Replaced' : 'Recorded'}</td>
                  <td className="whitespace-nowrap px-4 py-3">{site}</td>
                  <td className="px-4 py-3">
                    <button type="button" aria-expanded={expanded === item._id} aria-controls={`po-${item._id}`}
                      onClick={() => setExpanded(expanded === item._id ? null : item._id)} className="rounded-md border border-primary bg-white px-3 py-2 text-xs font-semibold text-primary hover:bg-primary-soft">
                      {expanded === item._id ? 'Hide items' : `View items (${item.lines.length})`}
                    </button>
                  </td>
                </tr>
                {expanded === item._id && <tr id={`po-${item._id}`}><td colSpan={9} className="border-t border-border bg-background p-4">
                  {item.reversedAt && <p className="mb-3 text-sm text-muted">Cancelled or replaced on {new Date(item.reversedAt).toLocaleString('en-GB', { timeZone: 'Asia/Jakarta' })} (WIB).</p>}
                  {item.note && <p className="mb-3 whitespace-pre-wrap text-sm">{item.note}</p>}
                  <div className="max-w-full overflow-x-auto rounded-md border border-border">
                    <table className="dm-table min-w-full bg-white text-sm">
                      <caption className="sr-only">Received items for PO {item.reference}</caption>
                      <thead className="bg-background"><tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">{['Product code', 'Product name', 'Received quantity', 'UOM'].map((label) => <th key={label} scope="col" className="px-4 py-3 font-semibold">{label}</th>)}</tr></thead>
                      <tbody>{item.lines.map((line, index) => <tr key={index} className="border-t border-border">
                        <td className="px-4 py-3">{line.productCode}</td><td className="px-4 py-3">{line.name}</td>
                        <td className="px-4 py-3">{inventoryQuantityLabel(line.quantity)}</td><td className="px-4 py-3">{line.unitOfMeasures}</td>
                      </tr>)}</tbody>
                    </table>
                  </div>
                </td></tr>}
              </Fragment>
            ))}
          </LoadingTableBody>
        </table>
      </div>
    </section>
  )
}
