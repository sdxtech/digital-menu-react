import { buildMprIngredientSummaryRows } from '../lib/ingredient-summary-export'
import LoadingTableBody from '../components/LoadingTableBody'
import { applyProductionTableFilters } from '../lib/production-table-query'
import { getFinanceBatchStatus, getUmBatchStatus } from '../lib/production-batch-status'
import ProductionBulkExportButton from '../components/ProductionBulkExportButton'
import { storekeeperRequestFilename, storekeeperBulkFilename } from '../lib/storekeeper-excel-export'
import PageHeading from '../components/PageHeading'
import ProductionInformation from '../components/ProductionInformation'
import MenuProductionSalesActions from '../components/MenuProductionSalesActions'
import { buildMenuProductionFinancialRows } from '../lib/menu-production-approval-export'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import TablePagination from '../components/TablePagination'
import { apiFetch } from '../lib/api'
import { formatCreatedDate, formatProductionDate } from '../lib/date-format'
import { useAuth } from '../lib/auth'
import {
  calculateFoodCostPercentage,
  formatFoodCostPercentage,
} from '../lib/food-cost'
import { sortMenuItemsByGroup, summarizePortionsByGroup } from '../lib/menu-production-quantity'
import { formatQuantity } from '../lib/quantity'
import { formatRecipeVersion } from '../lib/recipe-version'
import {
  aggregateStoreRequestSummary,
} from '../lib/store-request-summary'
import {
  getApprovalStatusLabel,
  getStoreRequestStatusLabel,
} from '../lib/status-labels'
import { formatUnitLabel } from '../lib/unit-of-measures'
import {
  downloadSpreadsheet,
  toSpreadsheetDate,
  toSpreadsheetDecimal,
  toSpreadsheetSrQuantity,
  type SpreadsheetCell,
  type SpreadsheetSheet,
} from '../lib/spreadsheet-export'

const RECORD_ITEMS_PER_PAGE = 10

type StoreRequestIngredient = {
  productCode: string
  name: string
  unitOfMeasures: string
  qty: number
  prodQty?: number
  prodUomCode?: string
  vendor?: string
  vendorSite?: string
  price?: number
  ingredientCost?: number
}

type StoreFulfillmentIngredient = {
  productCode: string
  name: string
  unitOfMeasures: string
  plannedQty: number
  actualQty: number
  varianceQty: number
  vendor?: string
  vendorSite?: string
  price?: number
  ingredientCost?: number
  plannedPrice?: number
  actualPrice?: number
  variancePrice?: number
  reason?: string
}

type StoreRequestFulfillment = {
  status?: 'fulfilled' | 'cancelled'
  completedBy?: string
  completedAt?: string
  note?: string
  items: StoreFulfillmentIngredient[]
}

type StoreRequestMenu = {
  createdByName?: string
  id: string
  productionCode?: string
  submittedByName?: string
  reviewedBy?: string
  salesInputBy?: string
  salesRejectionReason?: string
  salesRejectedBy?: string
  submittedAt?: string
  approvedAt?: string
  recipeCode?: string
  recipeVersion?: number
  menuName: string
  clientName?: string
  category: string
  group?: string
  portion: number
  costCalculationVersion?: number
  estimatedCost?: number
  estimatedCostPerPax?: number
  sellingPricePerPax?: number
  sellingQuantity?: number
  estimatedRevenue?: number
  groupSales?: Array<{ name: string; quantity: number; sellingPricePerPax: number; estimatedRevenue: number }>
  approvalStatus: 'pending' | 'approved' | 'rejected'
  financeApprovalRequired?: boolean
  salesApprovalStatus?: 'pending' | 'approved' | 'rejected'
  salesApprovedBy?: string
  financeCostStatus?: 'pending' | 'approved' | 'rejected'
  financeSalesStatus?: 'pending' | 'approved' | 'rejected'
  storeRequestStatus: 'not-requested' | 'requested' | 'fulfilled' | 'cancelled'
  ingredients?: StoreRequestIngredient[]
  fulfilledBy?: string
  cancelledBy?: string
  financeCostReviewedBy?: string
  financeSalesReviewedBy?: string
}

type StoreRequestGroup = {
  siteName?: string
  site?: string
  date: string
  productionCode?: string
  items: StoreRequestMenu[]
  summary: StoreRequestIngredient[]
  fulfillment?: StoreRequestFulfillment
}

const getGroupKey = (group: StoreRequestGroup) =>
  `${group.site ?? 'no-site'}__${group.date}__${group.productionCode ?? group.items[0]?.id ?? 'no-code'}`

const getGroupSubmittedAt = (group: StoreRequestGroup) =>
  group.items.find((item) => item.submittedAt)?.submittedAt

const getProductionDateTimestamp = (value: string) => {
  const timestamp = new Date(`${value}T00:00:00`).getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

type RecordStatus =
  | 'finance-review'
  | 'sales-input'
  | 'pending'
  | 'requested'
  | 'fulfilled'
  | 'cancelled'
  | 'rejected'

export const getGroupRecordStatus = (
  group: StoreRequestGroup,
  includePending: boolean,
): RecordStatus | null => {
  const hasFulfilled = group.items.some(
    (item) => item.storeRequestStatus === 'fulfilled',
  )
  const hasCancelled = group.items.some(
    (item) => item.storeRequestStatus === 'cancelled',
  )
  const hasRequested = group.items.some(
    (item) =>
      item.approvalStatus === 'approved' &&
      item.storeRequestStatus === 'requested',
  )
  const hasRejected = group.items.some((item) => item.approvalStatus === 'rejected')

  if (group.fulfillment?.status === 'cancelled' || hasCancelled) {
    return 'cancelled'
  }
  if (group.fulfillment?.status === 'fulfilled' || hasFulfilled) {
    return 'fulfilled'
  }
  if (hasRejected) {
    return 'rejected'
  }
  if (hasRequested) {
    return 'requested'
  }
  if (group.items.every((item) => item.approvalStatus === 'approved') &&
    group.items.some((item) => item.salesApprovalStatus && item.salesApprovalStatus !== 'approved')) {
    return includePending ? 'pending' : null
  }
  if (group.items.every((item) => item.approvalStatus === 'approved') &&
    group.items.some((item) => item.financeApprovalRequired &&
      (item.financeCostStatus !== 'approved' || item.financeSalesStatus !== 'approved'))) {
    return 'finance-review'
  }
  if (
    includePending &&
    group.items.some((item) => item.approvalStatus === 'pending')
  ) {
    return group.items.some((item) => item.salesInputBy?.trim())
      ? 'pending'
      : 'sales-input'
  }

  return null
}

export const getRecordStatusLabel = (status: RecordStatus) => {
  if (status === 'finance-review') return 'Waiting for Finance Review'
  if (status === 'sales-input') return 'Waiting for Sales Input'
  if (status === 'pending') return 'Waiting for Approval'
  if (status === 'requested') return 'Waiting for Storekeeper'
  if (status === 'rejected') return 'Returned to Chef'
  return getStoreRequestStatusLabel(status)
}

const getBatchStatusColor = (status: string) => {
  if (status.startsWith('Waiting for ')) return 'bg-yellow-100 text-yellow-800'
  if (status === 'Cancelled' || status.startsWith('Returned to ')) return 'bg-red-100 text-red-800'
  if (status === 'Completed') return 'bg-green-100 text-green-800'
  return 'bg-primary-soft text-primary'
}

const formatPrice = (value?: number, digits = 0) => {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return '-'
  }
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: digits,
  }).format(value)
}

const buildIngredientKey = (
  productCode?: string,
  name?: string,
  unitOfMeasures?: string,
  vendor?: string,
  vendorSite?: string,
) => {
  const code = String(productCode || name || '').trim().toLowerCase()
  const identity = code === 'nmp' ? `${code}__${String(name || '').trim().toLowerCase()}` : code
  const baseKey = `${identity}__${String(
    unitOfMeasures ?? '',
  )
    .trim()
    .toLowerCase()}`
  const normalizedVendor = vendor?.trim().toLowerCase() ?? ''
  if (!normalizedVendor || normalizedVendor === 'multiple') return baseKey
  return `${baseKey}__${normalizedVendor}__${vendorSite?.trim().toLowerCase() ?? ''}`
}

export const DateRangeFilter = ({
  id,
  label,
  from,
  to,
  sortDirection,
  onApply,
  onSort,
}: {
  id: string
  label: string
  from: string
  to: string
  sortDirection?: 'asc' | 'desc'
  onApply: (from: string, to: string) => void
  onSort: (direction: 'asc' | 'desc') => void
}) => {
  const [open, setOpen] = useState(false)
  const [draftFrom, setDraftFrom] = useState(from)
  const [draftTo, setDraftTo] = useState(to)
  const containerRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const invalidRange = Boolean(draftFrom && draftTo && draftFrom > draftTo)

  useEffect(() => {
    if (!open) return
    const handleClickOutside = (event: MouseEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [open])

  const closeDropdown = () => {
    setOpen(false)
    buttonRef.current?.focus()
  }

  return (
    <div
      ref={containerRef}
      className="relative max-w-full"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          closeDropdown()
        }
      }}
    >
      <button
        ref={buttonRef}
        id={`${id}-toggle`}
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={() => {
          if (!open) {
            setDraftFrom(from)
            setDraftTo(to)
          }
          setOpen(!open)
        }}
        className="inline-flex min-h-10 max-w-full items-center gap-2 rounded-xl border border-border bg-white px-4 py-2 text-sm text-primary shadow-sm outline-none hover:bg-background focus-visible:border-accent-blue focus-visible:ring-4 focus-visible:ring-accent-blue/20"
      >
        <span className="text-left">
          <span className="block">{label}</span>
          {from || to ? (
            <span className="block text-xs">{from ? formatProductionDate(from) : 'Any date'} – {to ? formatProductionDate(to) : 'Any date'}</span>
          ) : null}
        </span>
        {sortDirection ? (
          <>
            <i className={`bi ${sortDirection === 'desc' ? 'bi-sort-down' : 'bi-sort-up'}`} aria-hidden="true" />
            <span className="sr-only">{sortDirection === 'desc' ? 'Newest to Oldest' : 'Oldest to Newest'}</span>
          </>
        ) : (
          <i className={`bi bi-chevron-down transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        )}
      </button>
      {open ? (
        <div
          id={`${id}-panel`}
          aria-labelledby={`${id}-toggle`}
          className="absolute left-0 top-full z-30 mt-2 w-64 max-w-[calc(100vw-3rem)] rounded-xl border border-border bg-white py-2 shadow-lg"
        >
          <div className="space-y-1 px-2 pb-2">
            {(['desc', 'asc'] as const).map((direction) => (
              <button
                key={direction}
                type="button"
                aria-pressed={sortDirection === direction}
                onClick={() => {
                  onSort(direction)
                  closeDropdown()
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-background focus-visible:outline-accent-blue ${sortDirection === direction ? 'bg-accent-blue/10 font-medium text-primary' : 'text-muted'}`}
              >
                {direction === 'desc' ? 'Newest to Oldest' : 'Oldest to Newest'}
                {sortDirection === direction ? <i className="bi bi-check-lg" aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
          <form
            className="space-y-3 border-t border-border px-4 pb-2 pt-3"
            onSubmit={(event) => {
              event.preventDefault()
              if (invalidRange) return
              onApply(draftFrom, draftTo)
              closeDropdown()
            }}
          >
            <p className="text-sm font-medium">Date Range</p>
            {[
              { name: 'from', label: 'From', value: draftFrom, setValue: setDraftFrom, max: draftTo || undefined },
              { name: 'to', label: 'To', value: draftTo, setValue: setDraftTo, min: draftFrom || undefined },
            ].map((field) => (
              <div key={field.name}>
                <label htmlFor={`${id}-${field.name}`} className="mb-1 block text-sm text-muted">{field.label}</label>
                <input
                  id={`${id}-${field.name}`}
                  aria-label={`${label} ${field.label}`}
                  type="date"
                  value={field.value}
                  min={field.min}
                  max={field.max}
                  onChange={(event) => field.setValue(event.target.value)}
                  aria-invalid={invalidRange}
                  aria-describedby={invalidRange ? `${id}-error` : undefined}
                  className="h-10 w-full min-w-0 rounded-md border border-border bg-white px-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                />
              </div>
            ))}
            {invalidRange ? (
              <p id={`${id}-error`} role="alert" className="text-xs text-red-600">From date must be on or before To date.</p>
            ) : null}
            <div className="flex items-center justify-between gap-2">
              <button type="submit" disabled={invalidRange} className="py-1 text-sm font-semibold text-green-600 hover:text-green-700 disabled:cursor-not-allowed disabled:opacity-50">
                Set Date Range
              </button>
              <button
                type="button"
                onClick={() => {
                  onApply('', '')
                  closeDropdown()
                }}
                className="py-1 text-xs text-muted hover:text-primary"
              >
                Clear
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  )
}

const UnitManagerMenuProductionRecordsPage = ({
  hideFulfillmentColumns = false,
  includePending = false,
  enableSiteSelection = false,
  title = 'Menu Production Records',
}: {
  hideFulfillmentColumns?: boolean
  includePending?: boolean
  enableSiteSelection?: boolean
  title?: string
}) => {
  const { accessToken, user } = useAuth()
  const isUnitManager = user?.role === 'unit-manager'
  const canDeleteMpr = user?.role === 'superadmin'
  const [financeSites, setFinanceSites] = useState<Array<{ code: string; name: string }>>([])
  const [financeSiteError, setFinanceSiteError] = useState('')
  useEffect(() => {
    if (user?.role !== 'finance-controller' || !accessToken) return
    apiFetch<Array<{ code: string; name: string }>>('/menu-productions/finance-sites', undefined, accessToken)
      .then((items) => { setFinanceSites(items); setFinanceSiteError('') })
      .catch((cause: unknown) => setFinanceSiteError(cause instanceof Error ? cause.message : 'Failed to load assigned sites.'))
  }, [accessToken, user?.role])
  const siteOptions = useMemo(
    () =>
      user?.role === 'finance-controller' ? financeSites : Array.from(
        new Set([...(user?.site ? [user.site] : []), ...(user?.sites ?? [])]),
      ).map((code) => ({
        code,
        name:
          user?.siteOptions?.find((site) => site.code === code)?.name ?? code,
      })),
    [financeSites, user?.role, user?.site, user?.siteOptions, user?.sites],
  )
  const [selectedSite, setSelectedSite] = useState('')
  const showFinanceStatus = user?.role === 'finance-controller' && Boolean(selectedSite)
  const [productionDateFrom, setProductionDateFrom] = useState('')
  const [productionDateTo, setProductionDateTo] = useState('')
  const [createdDateFrom, setCreatedDateFrom] = useState('')
  const [createdDateTo, setCreatedDateTo] = useState('')
  const [clientName, setClientName] = useState('')
  const [financeApprovalStatus, setFinanceApprovalStatus] = useState('')
  const [batchStatus, setBatchStatus] = useState('')
  const [dateSort, setDateSort] = useState('production-desc')
  const [recordTotal, setRecordTotal] = useState(0)
  const [recordClients, setRecordClients] = useState<string[]>([])
  const [records, setRecords] = useState<StoreRequestGroup[]>([])
  const [expandedGroups, setExpandedGroups] = useState<string[]>([])
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const recordsRequestId = useRef(0)
  const [deleteTarget, setDeleteTarget] = useState<StoreRequestGroup | null>(null)
  const [deleteReason, setDeleteReason] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteMessage, setDeleteMessage] = useState('')

  const fetchRecords = useCallback(async (signal?: AbortSignal) => {
    const requestId = ++recordsRequestId.current
    if (!accessToken) return
    if (enableSiteSelection && !selectedSite) {
      setRecords([])
      setRecordTotal(0)
      setRecordClients([])
      setLoading(false)
      return
    }

    setLoading(true)
    setError('')

    try {
      const params = new URLSearchParams({ page: String(page), limit: String(RECORD_ITEMS_PER_PAGE), view: includePending ? 'records-all' : 'records' })
      applyProductionTableFilters(params, { productionDateFrom, productionDateTo, createdDateFrom, createdDateTo, clientName, dateSort })
      if (showFinanceStatus && financeApprovalStatus) params.set('financeApprovalStatus', financeApprovalStatus)
      if (batchStatus) params.set('batchStatus', batchStatus)
      if (enableSiteSelection) params.set('site', selectedSite)
      const query = params.toString()
      const data = await apiFetch<{ items: StoreRequestGroup[]; total: number; clients: string[] }>(
        `/menu-productions/store-requests${query ? `?${query}` : ''}`,
        { signal },
        accessToken,
      )

      if (requestId !== recordsRequestId.current || signal?.aborted) return
      const handledGroups = [...(data.items ?? [])]
        .filter((group) => getGroupRecordStatus(group, includePending) !== null)
        .sort(
          (a, b) =>
            getProductionDateTimestamp(b.date) -
            getProductionDateTimestamp(a.date),
        )

      setRecords(handledGroups)
      setRecordTotal(data.total)
      setRecordClients(data.clients)
    } catch (fetchError) {
      if (requestId !== recordsRequestId.current || signal?.aborted) return
      setRecords([])
      const message =
        fetchError instanceof Error
          ? fetchError.message
          : 'Failed to load production records.'
      setError(message)
    } finally {
      if (requestId === recordsRequestId.current && !signal?.aborted) setLoading(false)
    }
  }, [accessToken, enableSiteSelection, includePending, selectedSite, page, productionDateFrom, productionDateTo, createdDateFrom, createdDateTo, clientName, dateSort, financeApprovalStatus, showFinanceStatus, batchStatus])

  const handleDeleteMpr = async () => {
    if (!accessToken || !canDeleteMpr || !deleteTarget || deleting) return
    const reason = deleteReason.trim()
    if (reason.length < 3) {
      setDeleteError('Enter a deletion reason of at least 3 characters.')
      return
    }
    const target = deleteTarget
    setDeleting(true)
    setDeleteError('')
    try {
      const result = await apiFetch<{ deletedCount: number }>(
        '/menu-productions/batch',
        {
          method: 'DELETE',
          body: JSON.stringify({ menuProductionIds: target.items.map((item) => item.id), reason }),
        },
        accessToken,
      )
      const deletedIds = new Set(target.items.map((item) => item.id))
      setRecords((current) => current.filter((group) => !group.items.some((item) => deletedIds.has(item.id))))
      setExpandedGroups((current) => current.filter((key) => key !== getGroupKey(target)))
      setDeleteTarget(null)
      setDeleteReason('')
      setDeleteMessage(`Deleted ${target.productionCode ?? 'MPR'} (${result.deletedCount} menus).`)
      await fetchRecords()
    } catch (reason) {
      setDeleteError(reason instanceof Error ? reason.message : 'Failed to delete MPR.')
    } finally {
      setDeleting(false)
    }
  }

  useEffect(() => {
    if (!enableSiteSelection) return
    setSelectedSite((current) =>
      siteOptions.some((site) => site.code === current)
        ? current
        : siteOptions[0]?.code ?? '',
    )
  }, [enableSiteSelection, siteOptions])

  useEffect(() => {
    setPage(1)
    setExpandedGroups([])
  }, [selectedSite, productionDateFrom, productionDateTo, createdDateFrom, createdDateTo, clientName, dateSort, financeApprovalStatus, batchStatus])

  useEffect(() => {
    const controller = new AbortController()
    fetchRecords(controller.signal).catch(() => null)
    return () => controller.abort()
  }, [fetchRecords])

  const invalidProductionRange = Boolean(
    productionDateFrom && productionDateTo && productionDateFrom > productionDateTo,
  )
  const invalidCreatedRange = Boolean(
    createdDateFrom && createdDateTo && createdDateFrom > createdDateTo,
  )

  const clientOptions = recordClients

  const filteredRecords = useMemo(() => {
    if (invalidProductionRange || invalidCreatedRange) return []

    const normalizedClient = clientName.trim().toLowerCase()
    const filtered = records.filter((group) => {
      if (productionDateFrom && group.date < productionDateFrom) return false
      if (productionDateTo && group.date > productionDateTo) return false
      if (createdDateFrom || createdDateTo) {
        const submittedAt = getGroupSubmittedAt(group)
        if (!submittedAt) return false
        const createdDate = new Date(submittedAt)
        if (Number.isNaN(createdDate.getTime())) return false
        // Match the local calendar date shown in the Created date column.
        const date = `${createdDate.getFullYear()}-${String(createdDate.getMonth() + 1).padStart(2, '0')}-${String(createdDate.getDate()).padStart(2, '0')}`
        if (createdDateFrom && date < createdDateFrom) return false
        if (createdDateTo && date > createdDateTo) return false
      }
      return !normalizedClient || group.items.some((item) =>
        item.clientName?.trim().toLowerCase() === normalizedClient,
      )
    })

    const sortByCreated = dateSort.startsWith('created-')
    const direction = dateSort.endsWith('-asc') ? 1 : -1
    return filtered.sort((a, b) => {
      const aDate = sortByCreated
        ? new Date(getGroupSubmittedAt(a) ?? '').getTime()
        : getProductionDateTimestamp(a.date)
      const bDate = sortByCreated
        ? new Date(getGroupSubmittedAt(b) ?? '').getTime()
        : getProductionDateTimestamp(b.date)
      if (Number.isNaN(aDate)) return Number.isNaN(bDate) ? 0 : 1
      if (Number.isNaN(bDate)) return -1
      return (aDate - bDate) * direction
    })
  }, [records, invalidProductionRange, invalidCreatedRange, productionDateFrom, productionDateTo, createdDateFrom, createdDateTo, clientName, dateSort])

  useEffect(() => {
    const totalPages = Math.max(1, Math.ceil(recordTotal / RECORD_ITEMS_PER_PAGE))
    setPage((prev) => Math.min(prev, totalPages))
  }, [recordTotal])

  const paginatedRecords = filteredRecords

  const totalPages = Math.max(1, Math.ceil(recordTotal / RECORD_ITEMS_PER_PAGE))

  const toggleExpandedGroup = (groupKey: string) => {
    setExpandedGroups((prev) =>
      prev.includes(groupKey)
        ? prev.filter((item) => item !== groupKey)
        : [...prev, groupKey],
    )
  }

  const buildRecordSheets = (group: StoreRequestGroup): SpreadsheetSheet[] => {
    const rows: SpreadsheetCell[][] = [
      [
        'No',
        'Created Date',
        'Production Date',
        'Client Name',
        'Production Code',
        'Group By',
        'Menu Name',
        'Version',
        'Category',
        'Recipe Code',
        'Portion',
        'IT Code',
        'Ingredient Name',
        'Vendor',
        'Prod QTY',
        'Prod UOM',
        'QTY Planned',
        'QTY Actual',
        'Variance',
        'Unit Of Measures',
        'Price',
        'Ingredient Cost',
        'Reviewed By',
        'Approval Status',
        'Store Request Status',
        'Completed By',
        'Completed At',
        'Reason',
      ],
    ]

    const fulfillmentByKey = new Map(
      (group.fulfillment?.items ?? []).map((item) => [
        buildIngredientKey(
          item.productCode,
          item.name,
          item.unitOfMeasures,
          item.vendor,
          item.vendorSite,
        ),
        item,
      ]),
    )
    const completedAt = toSpreadsheetDate(group.fulfillment?.completedAt)
    const completedBy = group.fulfillment?.completedBy ?? ''
    const nmpOffsets = new Map<string, number>()

    let rowNumber = 1
    group.items.forEach((menu) => {
      const menuIngredients = menu.ingredients ?? []
      const approvedBy = menu.reviewedBy ?? ''
      const approvalStatus = getApprovalStatusLabel(menu.approvalStatus)
      const storeRequestStatus = getStoreRequestStatusLabel(
        menu.storeRequestStatus,
      )

      if (menuIngredients.length === 0) {
        rows.push([
          rowNumber,
          formatCreatedDate(menu.submittedAt),
          toSpreadsheetDate(group.date),
          menu.clientName ?? '',
          group.productionCode ?? '',
          menu.group ?? '',
          menu.menuName,
          formatRecipeVersion(menu.recipeVersion),
          menu.category,
          menu.recipeCode ?? '',
          menu.portion,
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          approvedBy,
          approvalStatus,
          storeRequestStatus,
          completedBy,
          completedAt,
          '',
        ])
        rowNumber += 1
        return
      }

      menuIngredients.forEach((ingredient) => {
        const ingredientKey = buildIngredientKey(
          ingredient.productCode,
          ingredient.name,
          ingredient.unitOfMeasures,
          ingredient.vendor,
          ingredient.vendorSite,
        )
        const nmpMatches = ingredient.productCode?.trim().toUpperCase() === 'NMP'
          ? (group.fulfillment?.items ?? []).filter((item) => buildIngredientKey(item.productCode, item.name, item.unitOfMeasures, item.vendor, item.vendorSite) === ingredientKey)
          : []
        const nmpOffset = nmpOffsets.get(ingredientKey) ?? 0
        if (nmpMatches.length) nmpOffsets.set(ingredientKey, nmpOffset + 1)
        const fulfillmentItem =
          (nmpMatches.length ? nmpMatches[nmpOffset] : fulfillmentByKey.get(ingredientKey)) ??
          fulfillmentByKey.get(
            buildIngredientKey(
              ingredient.productCode,
              ingredient.name,
              ingredient.unitOfMeasures,
            ),
          )
        rows.push([
          rowNumber,
          formatCreatedDate(menu.submittedAt),
          toSpreadsheetDate(group.date),
          menu.clientName ?? '',
          group.productionCode ?? '',
          menu.group ?? '',
          menu.menuName,
          formatRecipeVersion(menu.recipeVersion),
          menu.category,
          menu.recipeCode ?? '',
          menu.portion,
          ingredient.productCode,
          ingredient.name,
          ingredient.vendor ?? fulfillmentItem?.vendor ?? '',
          ingredient.prodQty != null && Number.isFinite(ingredient.prodQty)
            ? toSpreadsheetDecimal(formatQuantity(ingredient.prodQty))
            : '',
          ingredient.prodUomCode ? formatUnitLabel(ingredient.prodUomCode) : '',
          toSpreadsheetSrQuantity(ingredient.qty, menu.costCalculationVersion),
          fulfillmentItem
            ? toSpreadsheetDecimal(formatQuantity(fulfillmentItem.actualQty))
            : '',
          fulfillmentItem
            ? toSpreadsheetDecimal(formatQuantity(fulfillmentItem.varianceQty))
            : '',
          formatUnitLabel(ingredient.unitOfMeasures),
          toSpreadsheetDecimal(ingredient.price),
          menu.costCalculationVersion === 2 ? toSpreadsheetDecimal(ingredient.ingredientCost, 'money') : Number.isFinite(ingredient.ingredientCost) ? ingredient.ingredientCost : '',
          approvedBy,
          approvalStatus,
          storeRequestStatus,
          completedBy,
          completedAt,
          fulfillmentItem?.reason ?? '',
        ])
        rowNumber += 1
      })
    })

    const summaryRows = buildMprIngredientSummaryRows([group], false, hideFulfillmentColumns)

    const firstMenu = group.items[0]
    const recordStatus = getGroupRecordStatus(group, includePending)
    const submittedBy = Array.from(new Set(
      group.items.map((item) => item.submittedByName?.trim()).filter(Boolean),
    )).join(', ')
    const approvalStatus = (['pending', 'approved', 'rejected'] as const)
      .filter((status) => group.items.some((item) => item.approvalStatus === status))
      .map((status) => status === 'rejected' ? 'Returned to Chef' : getApprovalStatusLabel(status))
      .join(', ')
    const storeRequestStatus = (['requested', 'fulfilled', 'cancelled', 'not-requested'] as const)
      .filter((status) => group.items.some((item) => item.storeRequestStatus === status))
      .map(getStoreRequestStatusLabel)
      .join(', ')
    const informationRows: SpreadsheetCell[][] = [
      ['Field', 'Value'],
      ['Production code', group.productionCode || '-'],
      ['Batch status', group.items.some((item) => item.salesRejectionReason)
        ? 'Returned to Admin Sales'
        : recordStatus ? getRecordStatusLabel(recordStatus) : '-'],
      ['Created date', formatCreatedDate(getGroupSubmittedAt(group))],
      ['Production date', toSpreadsheetDate(group.date)],
      ['Submitted by', submittedBy || '-'],
      ['Client', firstMenu?.clientName || '-'],
      ['Admin', firstMenu?.salesInputBy?.trim() || '-'],
      ['Total menu', group.items.length],
      ['Reviewed by', getReviewedByNames(group).join(', ') || '-'],
      ['Approval status', approvalStatus || '-'],
      ['Storekeeper', recordStatus === 'requested' || recordStatus === 'rejected'
        ? '-'
        : getHandledByNames(group).join(', ') || '-'],
      ['Store request status', storeRequestStatus || '-'],
      ...buildMenuProductionFinancialRows(group.items),
    ]

    return [
      { name: 'Menu Production Information', rows: informationRows },
      ...(user?.role === 'finance-controller' ? [] : [{ name: 'Store Request Detail', rows }]),
      { name: 'Ingredient Summary', rows: summaryRows },
    ]
  }

  const handleExportRecordGroup = (group: StoreRequestGroup) => {
    return downloadSpreadsheet(
      storekeeperRequestFilename(group.date),
      buildRecordSheets(group),
      undefined,
      undefined,
      [group],
    )
  }

  const getReviewedByNames = (group: StoreRequestGroup) =>
    Array.from(
      new Set(
        group.items
          .map((item) => item.reviewedBy?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    )

  const getHandledByNames = (group: StoreRequestGroup) => {
    return group.fulfillment?.completedBy?.trim()
      ? [group.fulfillment.completedBy.trim()]
      : Array.from(
          new Set(
            group.items
              .map((item) => item.fulfilledBy?.trim() || item.cancelledBy?.trim())
              .filter((value): value is string => Boolean(value)),
          ),
        )
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div>
          <PageHeading className="text-2xl font-semibold">{title}</PageHeading>
        </div>

        <div className="!mt-2 rounded-md border border-border bg-surface shadow-sm">
          <div className="border-b border-border px-5 py-4">
            <div className={isUnitManager
              ? 'grid grid-cols-1 items-start gap-3 sm:grid-cols-2 md:grid-cols-6 [&>input]:!w-full [&>select]:!w-full [&>div]:!w-full [&>div]:min-w-0 [&>div>button]:w-full'
              : 'flex flex-wrap items-center gap-3'}>
              {enableSiteSelection ? (
                <div className="w-full sm:w-60">
                  <label className="sr-only" htmlFor="executive-production-site">
                    Site
                  </label>
                  <select
                    id="executive-production-site"
                    value={selectedSite}
                    onChange={(event) => {
                      setSelectedSite(event.target.value)
                      setClientName('')
                    }}
                    className="h-10 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  >
                    <option value="">Select site</option>
                    {siteOptions.map((site) => (
                      <option key={site.code} value={site.code}>
                        {site.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              <div className="w-full sm:w-60">
                <label htmlFor="production-record-client" className="sr-only">Client Name</label>
                <select
                  id="production-record-client"
                  value={clientName}
                  onChange={(event) => setClientName(event.target.value)}
                  disabled={loading || (enableSiteSelection && !selectedSite)}
                  className="h-10 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm shadow-sm outline-none disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-muted focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                >
                  <option value="">{loading ? 'Loading clients...' : 'All clients'}</option>
                  {clientOptions.map((client) => (
                    <option key={client.toLowerCase()} value={client}>
                      {client}
                    </option>
                  ))}
                </select>
              </div>
              {showFinanceStatus ? <div className="w-full sm:w-60">
                <label htmlFor="finance-record-status" className="sr-only">Finance Approval Status</label>
                <select id="finance-record-status" value={financeApprovalStatus} onChange={(event) => setFinanceApprovalStatus(event.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm shadow-sm">
                  <option value="">All Finance Statuses</option>
                  <option value="pending">Pending</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div> : null}
              <DateRangeFilter
                id="production-record-production"
                label="Production Date"
                from={productionDateFrom}
                to={productionDateTo}
                sortDirection={dateSort === 'production-desc' ? 'desc' : dateSort === 'production-asc' ? 'asc' : undefined}
                onApply={(from, to) => {
                  setProductionDateFrom(from)
                  setProductionDateTo(to)
                }}
                onSort={(direction) => setDateSort(`production-${direction}`)}
              />
              <DateRangeFilter
                id="production-record-created"
                label="Created Date"
                from={createdDateFrom}
                to={createdDateTo}
                sortDirection={dateSort === 'created-desc' ? 'desc' : dateSort === 'created-asc' ? 'asc' : undefined}
                onApply={(from, to) => {
                  setCreatedDateFrom(from)
                  setCreatedDateTo(to)
                }}
                onSort={(direction) => setDateSort(`created-${direction}`)}
              />
              <select
                aria-label="Batch Status"
                value={batchStatus}
                onChange={(event) => setBatchStatus(event.target.value)}
                className="h-10 rounded-lg border border-border bg-white px-3 text-xs font-medium text-primary shadow-sm"
              >
                <option value="">All batch statuses</option>
                {(['finance-review', 'sales-input', 'pending', 'requested', 'rejected', 'fulfilled', 'cancelled'] as const).map((status) => (
                  <option key={status} value={status}>{getRecordStatusLabel(status)}</option>
                ))}
                <option value="returned-sales">Returned to Admin Sales</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  setProductionDateFrom('')
                  setProductionDateTo('')
                  setCreatedDateFrom('')
                  setCreatedDateTo('')
                  setClientName('')
                  setFinanceApprovalStatus('')
                  setBatchStatus('')
                  setDateSort('production-desc')
                }}
                className="h-10 rounded-lg border border-primary bg-primary px-3 py-2 text-xs font-medium text-white hover:bg-primary/90"
              >
                Reset filters
              </button>
              <ProductionBulkExportButton
                groups={records}
                loadGroups={async ({ from, to, client, summaryOnly }) => {
                  const params = new URLSearchParams({ view: includePending ? 'records-all' : 'records' })
                  if (from) params.set('startDate', from)
                  if (to) params.set('endDate', to)
                  if (client) params.set('clientName', client)
                  if (showFinanceStatus && financeApprovalStatus) params.set('financeApprovalStatus', financeApprovalStatus)
                  if (batchStatus) params.set('batchStatus', batchStatus)
                  if (summaryOnly) params.set('summaryOnly', 'true')
                  if (enableSiteSelection) params.set('site', selectedSite)
                  return apiFetch<{ items: StoreRequestGroup[]; total: number; clients: string[] }>(`/menu-productions/store-requests?${params}`, undefined, accessToken ?? undefined)
                }}
                disabled={loading || Boolean(error)}
                filename={(groups, from, to) => {
                  const dates = groups.map((group) => group.date).sort()
                  return storekeeperBulkFilename(from || dates[0], to || dates[dates.length - 1])
                }}
                buildBatch={buildRecordSheets}
                quantityOnly={hideFulfillmentColumns}
                getPrintGroup={(group) => group}
              />
            </div>
            {financeSiteError ? <p role="alert" className="text-sm text-danger">{financeSiteError}</p> : null}
            {error ? (
                        <p className="mt-2 text-xs font-medium text-red-600">{error}</p>
                      ) : null}
            {deleteMessage ? (
                        <p role="status" className="mt-2 text-sm font-semibold text-success">{deleteMessage}</p>
                      ) : null}
          </div>
          <div className={isUnitManager ? 'mt-2 px-6 pb-6 pt-2' : undefined}>
          <TablePagination
            page={page}
            totalPages={totalPages}
            onPageChange={setPage}
            loading={loading}
            summary={`Showing ${paginatedRecords.length} of ${recordTotal} tracked production batches`}
            className={isUnitManager ? undefined : 'border-b border-border bg-white px-5 py-4'}
          />
          <div className={isUnitManager
            ? 'mt-4 max-w-full overflow-x-auto rounded-md border border-border'
            : 'max-w-full overflow-x-auto'}>
            <table className="dm-table min-w-full bg-white text-sm">
              <thead className="bg-background">
                <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                  <th className="w-16 px-5 py-4 font-semibold">No</th>
                  <th className="px-5 py-4 font-semibold">Created date</th>
                  <th className="px-5 py-4 font-semibold">Production date</th>
                  <th className="px-5 py-4 font-semibold">Production code</th>
                  <th className="px-5 py-4 font-semibold">Client name</th>
                  <th className="px-5 py-4 font-semibold">UM Approval Status</th>
                  {showFinanceStatus ? <th className="px-5 py-4 font-semibold">Finance Approval Status</th> : null}
                  <th className="px-5 py-4 font-semibold">Batch Status</th>
                  <th className="px-5 py-4 font-semibold">Action</th>
                </tr>
              </thead>
              <LoadingTableBody
                key={JSON.stringify([page, selectedSite, includePending, productionDateFrom, productionDateTo, createdDateFrom, createdDateTo, clientName, dateSort])}
                loading={loading}
                columns={showFinanceStatus ? 9 : 8}
                rowCount={filteredRecords.length}
                label="Loading production records..."
                error={error}
                onRetry={() => { void fetchRecords() }}
              >
                {filteredRecords.length === 0 ? (
                  <tr className="border-t border-border">
                    <td colSpan={showFinanceStatus ? 9 : 8} className="px-5 py-10 text-center text-muted">
                      {error
                        ? error
                        : productionDateFrom || productionDateTo || createdDateFrom || createdDateTo || clientName.trim()
                        ? 'No production batches match the selected filters.'
                        : 'No approved, rejected, completed, or cancelled production batches yet.'}
                    </td>
                  </tr>
                ) : (
                  paginatedRecords.map((group, index) => {
                    const groupKey = getGroupKey(group)
                    const isExpanded = expandedGroups.includes(groupKey)
                    const submittedByNames = Array.from(
                      new Set(
                        group.items
                          .map((item) => item.submittedByName?.trim())
                          .filter((value): value is string => Boolean(value)),
                      ),
                    )
                    const submittedByLabel = submittedByNames.length
                      ? submittedByNames.join(', ')
                      : '-'
                    const recordStatus = getGroupRecordStatus(group, includePending)
                    if (!recordStatus) return null
                    const reviewedByNames = getReviewedByNames(group)
                    const reviewedByLabel = reviewedByNames.length
                      ? reviewedByNames.join(', ')
                      : '-'
                    const handledBy =
                      recordStatus === 'requested' || recordStatus === 'rejected'
                        ? []
                        : getHandledByNames(group)
                    const storekeeperLabel =
                      recordStatus === 'requested' || recordStatus === 'rejected'
                          ? '-'
                          : handledBy.length
                            ? handledBy.join(', ')
                            : '-'
                    const items = group.items
                    const batchStatus = items.some((item) => item.salesRejectionReason)
                      ? 'Returned to Admin Sales'
                      : getRecordStatusLabel(recordStatus)
                    const hasApproved = items.some(
                      (item) => item.approvalStatus === 'approved',
                    )
                    const hasRejected = items.some(
                      (item) => item.approvalStatus === 'rejected',
                    )
                    const hasPendingReview = items.some(
                      (item) => item.approvalStatus === 'pending',
                    )
                    const hasRequested = items.some(
                      (item) => item.storeRequestStatus === 'requested',
                    )
                    const hasDelivered = items.some(
                      (item) => item.storeRequestStatus === 'fulfilled',
                    )
                    const hasCancelled = items.some(
                      (item) => item.storeRequestStatus === 'cancelled',
                    )
                    const hasPendingApproval = items.some(
                      (item) => item.storeRequestStatus === 'not-requested',
                    )
                    const approvalStatusSummary = [
                      hasPendingReview ? 'Submitted' : '',
                      hasApproved ? 'Approved' : '',
                      hasRejected ? 'Returned to Chef' : '',
                    ]
                      .filter(Boolean)
                      .join(', ')
                    const storeRequestStatusSummary = [
                      hasRequested ? 'Requested' : '',
                      hasDelivered ? 'Completed' : '',
                      hasCancelled ? 'Cancelled' : '',
                      hasPendingApproval ? 'Pending approval' : '',
                    ]
                      .filter(Boolean)
                      .join(', ')
                    const costDigits = group.items.some(menu => menu.costCalculationVersion === 2) ? 2 : 0
                    const summaryItems = costDigits ? aggregateStoreRequestSummary(group.items.flatMap(menu => menu.ingredients ?? []), false, true, true) : aggregateStoreRequestSummary(group.summary)
                    const fulfillmentItems = group.fulfillment?.items ?? []
                    const totalEstimatedCost = items.reduce(
                      (total, item) =>
                        total +
                        (Number.isFinite(Number(item.estimatedCost))
                          ? Number(item.estimatedCost)
                          : 0),
                      0,
                    )
                    const totalEstimatedCostPerPax = items.reduce(
                      (total, item) => {
                        const estimatedCost = Number.isFinite(
                          Number(item.estimatedCost),
                        )
                          ? Number(item.estimatedCost)
                          : undefined
                        const costPerPax = Number.isFinite(
                          Number(item.estimatedCostPerPax),
                        )
                          ? Number(item.estimatedCostPerPax)
                          : estimatedCost !== undefined && item.portion > 0
                            ? estimatedCost / item.portion
                            : 0
                        return total + costPerPax
                      },
                      0,
                    )
                    const firstMenu = items[0]
                    const sellingPricePerPax = Number.isFinite(
                      Number(firstMenu?.sellingPricePerPax),
                    )
                      ? Number(firstMenu?.sellingPricePerPax)
                      : undefined
                    const sellingQuantity = Number.isFinite(
                      Number(firstMenu?.sellingQuantity),
                    )
                      ? Number(firstMenu?.sellingQuantity)
                      : undefined
                    const estimatedRevenue = firstMenu?.groupSales?.length
                      ? firstMenu.estimatedRevenue
                      : sellingPricePerPax !== undefined && sellingQuantity !== undefined
                        ? sellingPricePerPax * sellingQuantity
                        : firstMenu?.estimatedRevenue
                    const foodCostPercentage = calculateFoodCostPercentage(
                      totalEstimatedCost,
                      estimatedRevenue,
                    )
                    const portionSummary = summarizePortionsByGroup(items)

                    return (
                      <Fragment key={`record-${groupKey}`}>
                        <tr
                          className="cursor-pointer border-t border-border"
                          onClick={() => toggleExpandedGroup(groupKey)}
                        >
                          <td className="px-5 py-4 text-sm font-bold text-black">
                            {(page - 1) * RECORD_ITEMS_PER_PAGE + index + 1}
                          </td>
                          <td className="px-5 py-4 text-sm font-bold text-black">
                            {formatCreatedDate(getGroupSubmittedAt(group))}
                          </td>
                      <td className="px-5 py-4 font-bold text-black">{formatProductionDate(group.date)}</td>
                      <td className="px-5 py-4 text-xs font-bold text-black">
                        {group.productionCode ?? '-'}
                      </td>
                      <td className="px-5 py-4 font-bold text-black">{group.items[0]?.clientName ?? '-'}</td>
                      <td className="px-5 py-4">{getUmBatchStatus(group.items) ? getApprovalStatusLabel(getUmBatchStatus(group.items)!) : '-'}</td>
                      {showFinanceStatus ? <td className="px-5 py-4">{getFinanceBatchStatus(group.items) ? getApprovalStatusLabel(getFinanceBatchStatus(group.items)!) : '-'}</td> : null}
                      <td className="px-5 py-4">
                        <span className={`inline-block rounded-md px-2 py-1 text-xs font-semibold ${getBatchStatusColor(batchStatus)}`}>
                          {batchStatus}
                        </span>
                      </td>
                          <td className="px-5 py-4">
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation()
                                  toggleExpandedGroup(groupKey)
                                }}
                                className="rounded-md border border-primary bg-primary-soft px-3 py-1 text-xs font-semibold text-primary hover:bg-primary-soft/80"
                              >
                                {isExpanded ? 'Hide details' : 'View details'}
                              </button>
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation()
                                  handleExportRecordGroup(group)
                                }}
                                className="rounded-md border border-success bg-white px-3 py-1 text-xs font-semibold text-success shadow-sm hover:bg-success/10"
                              >
                                <span className="flex items-center gap-2">
                                  <i
                                    className="bi bi-download text-sm"
                                    aria-hidden="true"
                                  />
                                  <span>Export</span>
                                </span>
                              </button>
                              <MenuProductionSalesActions group={group} onSaved={fetchRecords} />
                              {canDeleteMpr ? (
                                <button
                                  type="button"
                                  disabled={deleting || loading}
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    setDeleteTarget(group)
                                    setDeleteReason('')
                                    setDeleteError('')
                                    setDeleteMessage('')
                                  }}
                                  className="rounded-md border border-danger bg-white px-3 py-1 text-xs font-semibold text-danger hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  Delete
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                        {isExpanded ? (
                          <tr className="border-t border-border bg-background">
                            <td colSpan={showFinanceStatus ? 9 : 8} className="px-5 py-5">
                              <div className="space-y-4">
                                <ProductionInformation
                                  financeItems={group.items}
                                  productionCode={group.productionCode}
                                  createdAt={getGroupSubmittedAt(group)}
                                  submittedBy={submittedByLabel}
                                  admin={firstMenu?.salesInputBy}
                                  reviewedBy={reviewedByLabel}
                                  storekeeper={storekeeperLabel}
                                  batchStatus={batchStatus}
                                  productionDate={group.date}
                                  client={firstMenu?.clientName}
                                  totalMenu={items.length}
                                  approvalStatus={approvalStatusSummary}
                                  storeRequestStatus={storeRequestStatusSummary}
                                />
                                {items.find((item) => item.salesRejectionReason) ? (
                                  <p className="rounded-md border border-danger/30 bg-red-50 p-3 text-sm font-semibold text-danger">
                                    Sales returned by {items.find((item) => item.salesRejectionReason)?.salesRejectedBy ?? '-'}: {items.find((item) => item.salesRejectionReason)?.salesRejectionReason}
                                  </p>
                                ) : null}

                                <div>
                                  <p className="text-xs text-black">Menu list</p>
                                  <div className="mt-3 max-w-full overflow-x-auto rounded-md border border-black bg-white">
                                    <table className="dm-table min-w-full text-sm">
                                      <thead className="bg-background">
                                        <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                                          <th className="w-12 px-4 py-3 font-semibold">No</th>
                                          <th className="px-4 py-3 font-semibold">Group By</th>
                                          <th className="px-4 py-3 font-semibold">Menu</th>
                                          <th className="px-4 py-3 font-semibold">Portion</th>
                                          <th className="px-4 py-3 font-semibold">
                                            Estimated Cost
                                          </th>
                                          <th className="px-4 py-3 font-semibold">
                                            Cost Contribution (%)
                                          </th>
                                          <th className="px-4 py-3 font-semibold">
                                            Cost/Pax
                                          </th>
                                          <th className="px-4 py-3 font-semibold">Approval status</th>
                                          <th className="px-4 py-3 font-semibold">Store status</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {sortMenuItemsByGroup(group.items).map((item, itemIndex) => {
                                          const estimatedCost = Number.isFinite(
                                            Number(item.estimatedCost),
                                          )
                                            ? Number(item.estimatedCost)
                                            : undefined
                                          const estimatedCostPerPax =
                                            Number.isFinite(
                                              Number(item.estimatedCostPerPax),
                                            )
                                              ? Number(item.estimatedCostPerPax)
                                              : estimatedCost !== undefined &&
                                                  item.portion > 0
                                                ? estimatedCost / item.portion
                                                : undefined

                                          return (
                                            <tr
                                              key={item.id}
                                              className="border-t border-border"
                                            >
                                              <td className="px-4 py-3 text-sm text-muted">
                                                {itemIndex + 1}
                                              </td>
                                              <td className="px-4 py-3">
                                                {item.group ?? '-'}
                                              </td>
                                              <td className="px-4 py-3">
                                                <p className="font-semibold text-foreground">
                                                  {item.menuName}
                                                </p>
                                                <p className="mt-1 text-xs text-muted">
                                                  {item.recipeCode ?? '-'} ·{' '}
                                                  {item.category || '-'}
                                                </p>
                                              </td>
                                              <td className="px-4 py-3">
                                                {item.portion}
                                              </td>
                                              <td className="px-4 py-3 font-medium">
                                                {formatPrice(estimatedCost, item.costCalculationVersion === 2 ? 2 : 0)}
                                              </td>
                                              <td className="px-4 py-3 font-medium">
                                                {formatFoodCostPercentage(
                                                  estimatedCost,
                                                  estimatedRevenue,
                                                )}
                                              </td>
                                              <td className="px-4 py-3 font-medium">
                                                {formatPrice(estimatedCostPerPax, item.costCalculationVersion === 2 ? 2 : 0)}
                                              </td>
                                              <td className="px-4 py-3">
                                                {getApprovalStatusLabel(
                                                  item.approvalStatus,
                                                )}
                                              </td>
                                              <td className="px-4 py-3">
                                                {getStoreRequestStatusLabel(
                                                  item.storeRequestStatus,
                                                )}
                                              </td>
                                            </tr>
                                          )
                                        })}
                                      </tbody>
                                      <tfoot className="bg-[#ccd9ec]">
                                        <tr className="border-t-2 border-primary">
                                          <td
                                            colSpan={4}
                                            className="px-4 py-3 text-center text-xs font-bold uppercase tracking-[0.12em]"
                                          >
                                            Total
                                          </td>
                                          <td className="px-4 py-3 font-bold">
                                            {formatPrice(totalEstimatedCost, costDigits)}
                                          </td>
                                          <td className="px-4 py-3 font-bold">
                                            {foodCostPercentage === undefined
                                              ? '-'
                                              : `${foodCostPercentage.toFixed(2)}%`}
                                          </td>
                                          <td className="px-4 py-3 font-bold">
                                            {formatPrice(totalEstimatedCostPerPax, costDigits)}
                                          </td>
                                          <td colSpan={2} />
                                        </tr>
                                        {portionSummary.groups.length > 0 ? (
                                          <>
                                            <tr aria-hidden="true"><td colSpan={9} className="border-y border-primary bg-white">&nbsp;</td></tr>
                                            <tr className="border-y border-primary bg-primary text-xs font-bold uppercase tracking-[0.12em] text-white">
                                              <td colSpan={3} className="!bg-primary px-4 py-3 text-right">Menu Group Summary</td>
                                              <td className="px-4 py-3">Qty</td>
                                              <td colSpan={2} className="px-4 py-3">Selling Price/Pax</td>
                                              <td colSpan={2} className="px-4 py-3">Estimated Revenue</td>
                                              <td className="px-4 py-3">Cost Contribution (%)</td>
                                            </tr>
                                          </>
                                        ) : null}
                                        {portionSummary.groups.map((item) => {
                                          const groupCost = group.items.reduce((sum, menu) =>
                                            (menu.group?.trim() || '-') === item.name
                                              ? sum + (Number.isFinite(Number(menu.estimatedCost)) ? Number(menu.estimatedCost) : 0)
                                              : sum, 0)
                                          const groupSale = firstMenu?.groupSales?.find((sale) => sale.name === item.name)
                                          const groupCostContribution = calculateFoodCostPercentage(groupCost, estimatedRevenue)
                                          return <tr
                                            key={`record-group-portion-${item.name}`}
                                            className="border-t border-border"
                                          >
                                            <td colSpan={3} className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-[0.12em]">
                                              {item.name} Qty
                                            </td>
                                            <td className="px-4 py-3 font-semibold">
                                              {formatQuantity(item.portion)}
                                            </td>
                                            <td colSpan={2} className="px-4 py-3">{formatPrice(groupSale?.sellingPricePerPax)}</td>
                                            <td colSpan={2} className="px-4 py-3 font-semibold">{formatPrice(groupSale?.estimatedRevenue)}</td>
                                            <td className="px-4 py-3 font-semibold">{groupCostContribution === undefined ? '-' : `${groupCostContribution.toFixed(2)}%`}</td>
                                          </tr>
                                        })}
                                        <tr className="border-t border-border">
                                          <td
                                            colSpan={3}
                                            className="px-4 py-3 text-right text-xs font-bold uppercase tracking-[0.12em]"
                                          >
                                            Total
                                          </td>
                                          <td
                                            className="px-4 py-3 font-bold"
                                          >
                                            {formatQuantity(portionSummary.total)}
                                          </td>
                                          <td colSpan={2} />
                                          <td colSpan={2} className="px-4 py-3 font-bold">{formatPrice(firstMenu?.groupSales?.length ? firstMenu.groupSales.reduce((sum, sale) => sum + sale.estimatedRevenue, 0) : undefined)}</td>
                                          <td className="px-4 py-3 font-bold">{foodCostPercentage === undefined ? '-' : `${foodCostPercentage.toFixed(2)}%`}</td>
                                        </tr>
                                        <tr
                                          aria-hidden="true"
                                          className="border-y border-black"
                                        >
                                          <td
                                            colSpan={9}
                                            className="h-2 p-0"
                                            style={{
                                              backgroundColor:
                                                'var(--dm-primary)',
                                            }}
                                          />
                                        </tr>
                                        {!firstMenu?.groupSales?.length ? (<>
<tr className="border-t border-border">
                                          <td
                                            colSpan={4}
                                            className="px-4 py-3 text-center text-xs font-bold uppercase tracking-[0.12em]"
                                          >
                                            Selling Price/Pax
                                          </td>
                                          <td
                                            colSpan={5}
                                            className="px-4 py-3 font-bold"
                                          >
                                            {formatPrice(sellingPricePerPax)}
                                          </td>
                                        </tr>
                                        <tr className="border-t border-border">
                                          <td
                                            colSpan={4}
                                            className="px-4 py-3 text-center text-xs font-bold uppercase tracking-[0.12em]"
                                          >
                                            Pax Calculation
                                          </td>
                                          <td
                                            colSpan={5}
                                            className="px-4 py-3 font-bold"
                                          >
                                            {sellingQuantity ?? '-'}
                                          </td>
                                        </tr>
                                        </>) : null}
                                        <tr className="border-t border-border">
                                          <td
                                            colSpan={4}
                                            className="px-4 py-3 text-center text-xs font-bold uppercase tracking-[0.12em]"
                                          >
                                            Estimated Revenue
                                          </td>
                                          <td
                                            colSpan={5}
                                            className="px-4 py-3 font-bold"
                                          >
                                            {formatPrice(estimatedRevenue)}
                                          </td>
                                        </tr>
                                        <tr className="border-t border-border">
                                          <td
                                            colSpan={4}
                                            className="px-4 py-3 text-center text-xs font-bold uppercase tracking-[0.12em]"
                                          >
                                            Food Cost Percentage
                                          </td>
                                          <td
                                            colSpan={5}
                                            className="px-4 py-3 font-bold"
                                          >
                                            {foodCostPercentage === undefined
                                              ? '-'
                                              : `${foodCostPercentage.toFixed(2)}%`}
                                          </td>
                                        </tr>
                                      </tfoot>
                                    </table>
                                  </div>
                                </div>

                                {user?.role !== 'finance-controller' ? (
                                  <section>
                                    <h3 className="text-sm font-semibold text-foreground">Ingredient requirements per menu</h3>
                                    <div className="mt-3 space-y-3">
                                      {items.map((menu) => (
                                        <article key={`ingredients-${menu.id}`}>
                                          <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                                            <div>
                                              <p className="font-semibold text-foreground">{menu.menuName}</p>
                                              <p className="mt-1 text-xs text-muted">{menu.recipeCode ?? '-'} · {menu.category} · {menu.portion} pax</p>
                                            </div>
                                            <span className="rounded-full bg-primary-soft px-2 py-1 text-xs font-semibold text-primary">{menu.ingredients?.length ?? 0} ingredients</span>
                                          </div>
                                          <div className="max-w-full overflow-x-auto rounded-md border border-border bg-white">
                                            <table className="dm-table min-w-[1100px] text-sm">
                                              <thead className="bg-background">
                                                <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                                                  <th className="px-3 py-3 font-semibold">No</th>
                                                  <th className="px-3 py-3 font-semibold">Product code</th>
                                                  <th className="px-3 py-3 font-semibold">Ingredient name</th>
                                                  <th className="px-3 py-3 font-semibold">Prod QTY</th>
                                                  <th className="px-3 py-3 font-semibold">Prod UOM</th>
                                                  <th className="px-3 py-3 font-semibold">SR QTY</th>
                                                  <th className="px-3 py-3 font-semibold">SR UOM</th>
                                                  <th className="px-3 py-3 font-semibold">Vendor</th>
                                                  <th className="px-3 py-3 font-semibold">Price</th>
                                                  <th className="px-3 py-3 font-semibold">Ingredient Cost</th>
                                                </tr>
                                              </thead>
                                              <tbody>
                                                {!menu.ingredients?.length ? (
                                                  <tr className="border-t border-border"><td colSpan={10} className="px-4 py-5 text-center text-muted">No ingredients available.</td></tr>
                                                ) : menu.ingredients.map((ingredient, ingredientIndex) => (
                                                  <tr key={`${menu.id}-${ingredient.productCode}-${ingredientIndex}`} className="border-t border-border">
                                                    <td className="px-3 py-3 text-muted">{ingredientIndex + 1}</td>
                                                    <td className="break-all px-3 py-3">{ingredient.productCode || '-'}</td>
                                                    <td className="break-words px-3 py-3 font-medium">{ingredient.name || '-'}</td>
                                                    <td className="px-3 py-3">{ingredient.prodQty != null && Number.isFinite(ingredient.prodQty) ? formatQuantity(ingredient.prodQty) : ''}</td>
                                                    <td className="px-3 py-3">{ingredient.prodUomCode ? formatUnitLabel(ingredient.prodUomCode) : ''}</td>
                                                    <td className="px-3 py-3">{formatQuantity(ingredient.qty)}</td>
                                                    <td className="px-3 py-3">{formatUnitLabel(ingredient.unitOfMeasures)}</td>
                                                    <td className="break-words px-3 py-3">{ingredient.vendor ?? '-'}</td>
                                                    <td className="px-3 py-3 font-medium">{formatPrice(ingredient.price, menu.costCalculationVersion === 2 ? 2 : 0)}</td>
                                                    <td className="px-3 py-3 font-medium">{formatPrice(ingredient.ingredientCost, menu.costCalculationVersion === 2 ? 2 : 0)}</td>
                                                  </tr>
                                                ))}
                                              </tbody>
                                            </table>
                                          </div>
                                        </article>
                                      ))}
                                    </div>
                                  </section>
                                ) : null}

                                <div>
                                  <p className="text-xs text-black">
                                    {recordStatus === 'pending' || recordStatus === 'finance-review' ||
                                    recordStatus === 'sales-input'
                                      ? 'Planned ingredient summary'
                                      : recordStatus === 'rejected'
                                      ? 'Returned production summary'
                                      : recordStatus === 'requested'
                                      ? 'Requested ingredient summary'
                                      : recordStatus === 'cancelled'
                                      ? 'Cancelled ingredient summary'
                                      : 'Planned vs actual issuance'}
                                  </p>
                                  <div className="mt-3 max-w-full overflow-x-auto rounded-md border border-border bg-white">
                                    <table className="dm-table min-w-full text-sm">
                                      <thead className="bg-background">
                                        <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                                          <th className="w-12 px-4 py-3 font-semibold">No</th>
                                          <th className="px-4 py-3 font-semibold">Product code</th>
                                          <th className="min-w-32 max-w-64 px-4 py-3 font-semibold !whitespace-normal">
                                            Ingredient name
                                          </th>
                                          <th className="px-4 py-3 font-semibold">Vendor</th>
                                          <th className="px-4 py-3 font-semibold">Price</th>
                                          <th className="px-4 py-3 font-semibold">Ingredient Cost</th>
                                          <th className="px-4 py-3 font-semibold">
                                            {hideFulfillmentColumns ? 'QTY' : 'Planned'}
                                          </th>
                                          {!hideFulfillmentColumns ? (
                                            <>
                                              <th className="px-4 py-3 font-semibold">Actual</th>
                                              <th className="px-4 py-3 font-semibold">Variance</th>
                                              <th className="px-4 py-3 font-semibold">Planned Price/Unit</th>
                                              <th className="px-4 py-3 font-semibold">Actual Price/Unit</th>
                                              <th className="px-4 py-3 font-semibold">Price Variance</th>
                                            </>
                                          ) : null}
                                          <th className="px-4 py-3 font-semibold">Unit</th>
                                          {!hideFulfillmentColumns ? (
                                            <th className="px-4 py-3 font-semibold">Reason</th>
                                          ) : null}
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {recordStatus === 'fulfilled' &&
                                        fulfillmentItems.length > 0 ? (
                                          fulfillmentItems.map((item, itemIndex) => (
                                            <tr
                                              key={`${item.productCode}-${item.unitOfMeasures}-${itemIndex}`}
                                              className="border-t border-border"
                                            >
                                              <td className="px-4 py-3 text-sm text-muted">
                                                {itemIndex + 1}
                                              </td>
                                              <td className="px-4 py-3">{item.productCode}</td>
                                              <td className="min-w-32 max-w-64 break-words px-4 py-3 !whitespace-normal">
                                                {item.name}
                                              </td>
                                              <td className="px-4 py-3">
                                                {item.vendor ?? '-'}
                                              </td>
                                              <td className="px-4 py-3 font-medium">
                                                {formatPrice(item.price, costDigits)}
                                              </td>
                                              <td className="px-4 py-3 font-medium">
                                                {formatPrice(item.ingredientCost, costDigits)}
                                              </td>
                                              <td className="px-4 py-3">
                                                {formatQuantity(item.plannedQty)}
                                              </td>
                                              {!hideFulfillmentColumns ? (
                                                <>
                                                  <td className="px-4 py-3">
                                                    {formatQuantity(item.actualQty)}
                                                  </td>
                                                  <td className="px-4 py-3">
                                                    {formatQuantity(item.varianceQty)}
                                                  </td>
                                                  <td className="px-4 py-3 font-medium">
                                                    {formatPrice(item.plannedPrice)}
                                                  </td>
                                                  <td className="px-4 py-3 font-medium">
                                                    {formatPrice(item.actualPrice)}
                                                  </td>
                                                  <td className="px-4 py-3 font-medium">
                                                    {formatPrice(item.variancePrice)}
                                                  </td>
                                                </>
                                              ) : null}
                                              <td className="px-4 py-3">
                                                {formatUnitLabel(item.unitOfMeasures)}
                                              </td>
                                              {!hideFulfillmentColumns ? (
                                                <td className="px-4 py-3">{item.reason ?? '-'}</td>
                                              ) : null}
                                            </tr>
                                          ))
                                        ) : summaryItems.length === 0 ? (
                                          <tr className="border-t border-border">
                                            <td
                                              colSpan={hideFulfillmentColumns ? 8 : 14}
                                              className="px-4 py-6 text-center text-muted"
                                            >
                                              No ingredients available to display.
                                            </td>
                                          </tr>
                                        ) : (
                                          summaryItems.map((item, itemIndex) => (
                                            <tr
                                              key={`${item.productCode}-${item.unitOfMeasures}-${itemIndex}`}
                                              className="border-t border-border"
                                            >
                                              <td className="px-4 py-3 text-sm text-muted">
                                                {itemIndex + 1}
                                              </td>
                                              <td className="px-4 py-3">{item.productCode}</td>
                                              <td className="min-w-32 max-w-64 break-words px-4 py-3 !whitespace-normal">
                                                {item.name}
                                              </td>
                                              <td className="px-4 py-3">
                                                {item.vendor ?? '-'}
                                              </td>
                                              <td className="px-4 py-3 font-medium">
                                                {formatPrice(item.price, costDigits)}
                                              </td>
                                              <td className="px-4 py-3 font-medium">
                                                {formatPrice(item.ingredientCost, costDigits)}
                                              </td>
                                              <td className="px-4 py-3">
                                                {formatQuantity(item.qty)}
                                              </td>
                                              {!hideFulfillmentColumns ? (
                                                <>
                                                  <td className="px-4 py-3">-</td>
                                                  <td className="px-4 py-3">-</td>
                                                  <td className="px-4 py-3">-</td>
                                                  <td className="px-4 py-3">-</td>
                                                  <td className="px-4 py-3">-</td>
                                                </>
                                              ) : null}
                                              <td className="px-4 py-3">
                                                {formatUnitLabel(item.unitOfMeasures)}
                                              </td>
                                              {!hideFulfillmentColumns ? (
                                                <td className="px-4 py-3">-</td>
                                              ) : null}
                                            </tr>
                                          ))
                                        )}
                                      </tbody>
                                    </table>
                                  </div>
                                  {recordStatus !== 'requested' &&
                                  recordStatus !== 'pending' &&
                                  recordStatus !== 'finance-review' &&
                                  recordStatus !== 'sales-input' ? (
                                    <p className="mt-2 text-xs text-muted">
                                      {`${recordStatus === 'rejected' ? 'Reviewed at' : 'Handled at'}: ${
                                        recordStatus !== 'rejected' &&
                                        group.fulfillment?.completedAt
                                          ? new Date(
                                              group.fulfillment.completedAt,
                                            ).toLocaleString()
                                          : '-'
                                      }`}
                                    </p>
                                  ) : null}
                                  {group.fulfillment?.note ? (
                                    <p className="mt-2 text-xs text-muted">
                                      {recordStatus === 'cancelled'
                                        ? 'Cancellation reason: '
                                        : 'Storekeeper note: '}
                                      {group.fulfillment.note}
                                    </p>
                                  ) : null}
                                </div>
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    )
                  })
                )}
              </LoadingTableBody>
            </table>
          </div>
          </div>
        </div>
      </div>
      {canDeleteMpr && deleteTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4">
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-mpr-title"
            aria-describedby="delete-mpr-description"
            onSubmit={(event) => {
              event.preventDefault()
              void handleDeleteMpr()
            }}
            className="w-full max-w-xl rounded-md border border-border bg-surface p-6 shadow-xl"
          >
            <h3 id="delete-mpr-title" className="text-lg font-bold text-black">Delete MPR</h3>
            <p id="delete-mpr-description" className="mt-2 text-sm text-muted">
              Permanently delete this entire MPR, including its menus, approvals,
              and any completed issuance details. It will be removed from production
              records, store requests, and reports. This cannot be undone.
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-3 rounded-md border border-border bg-white p-4 text-sm">
              <div>
                <dt className="text-xs text-muted">Production code</dt>
                <dd className="mt-1 font-bold text-black">{deleteTarget.productionCode ?? '-'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Client</dt>
                <dd className="mt-1 font-bold text-black">{deleteTarget.items[0]?.clientName ?? '-'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Production date</dt>
                <dd className="mt-1 font-bold text-black">{formatProductionDate(deleteTarget.date)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Total menu</dt>
                <dd className="mt-1 font-bold text-black">{deleteTarget.items.length}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Site</dt>
                <dd className="mt-1 font-bold text-black">{deleteTarget.site ?? '-'}</dd>
              </div>
            </dl>
            <label htmlFor="delete-mpr-reason" className="mt-4 block text-sm font-semibold text-black">
              Deletion reason
            </label>
            <textarea
              id="delete-mpr-reason"
              value={deleteReason}
              onChange={(event) => setDeleteReason(event.target.value)}
              minLength={3}
              maxLength={1000}
              required
              disabled={deleting}
              rows={3}
              placeholder="Example: duplicate MPR replaced by MPR0123"
              className="mt-2 w-full rounded-md border border-border bg-white px-3 py-2 text-sm text-black"
            />
            {deleteError ? <p role="alert" className="mt-2 text-sm text-danger">{deleteError}</p> : null}
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="rounded-md border border-border bg-white px-4 py-2 text-sm font-semibold text-black disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={deleting || deleteReason.trim().length < 3}
                className="rounded-md bg-danger px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  )
}

export default UnitManagerMenuProductionRecordsPage
