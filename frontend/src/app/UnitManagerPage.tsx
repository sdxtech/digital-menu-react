import IngredientSummaryAction from '../components/IngredientSummaryAction'
import RecipeCategoryFilter from '../components/RecipeCategoryFilter'
import LoadingTableBody from '../components/LoadingTableBody'
import { applyProductionTableFilters } from '../lib/production-table-query'
import ProductionBulkExportButton from '../components/ProductionBulkExportButton'
import PageHeading from '../components/PageHeading'
import ProductionInformation from '../components/ProductionInformation'
import MenuProductionSalesActions from '../components/MenuProductionSalesActions'
import { formatCreatedDate, formatProductionDate } from '../lib/date-format'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import TablePagination from '../components/TablePagination'
import { apiFetch } from '../lib/api'
import { useChefData } from '../lib/chef-data'
import { useAuth } from '../lib/auth'
import { useCorporateSite } from '../lib/corporate-site'
import {
  calculateFoodCostPercentage,
  formatFoodCostPercentage,
} from '../lib/food-cost'
import { formatQuantity } from '../lib/quantity'
import { sortMenuItemsByGroup, summarizePortionsByGroup } from '../lib/menu-production-quantity'
import { formatRecipeVersion } from '../lib/recipe-version'
import { aggregateStoreRequestSummaryByVendor } from '../lib/store-request-summary'
import { getApprovalStatusLabel, getStoreRequestStatusLabel } from '../lib/status-labels'
import { RecipeStatusBadge } from '../components/RecipeStatusBadge'
import RecipeSalesRecommendation, { getRecipeCostPerPax } from '../components/RecipeSalesRecommendation'
import { formatUnitLabel } from '../lib/unit-of-measures'
import { buildMenuProductionApprovalSheets, downloadMenuProductionApproval } from '../lib/menu-production-approval-export'
import { DateRangeFilter } from './UnitManagerMenuProductionRecordsPage'

const RECIPE_ITEMS_PER_PAGE = 10
const MENU_GROUP_ITEMS_PER_PAGE = 10

type ApprovalCenterSection = 'recipes' | 'menu-productions'

type RecipeIngredient = {
  vendor?: string
  priceSourceSite?: string
  priceSourceSiteName?: string
  priceUom?: number
  foodCost?: number
  ingredientType?: 'IT' | 'NMP'
  productCode?: string
  name?: string
  unitOfMeasures?: string
  qty?: number
}

type Recipe = {
  targetFoodCostPercentage?: number
  portionSize?: number
  foodCostRecipe?: number
  id?: string
  _id?: string
  recipeCode?: string
  version?: number
  name: string
  category: string
  description?: string
  imageUrl?: string
  ingredients?: RecipeIngredient[]
  createdBy?: string
  createdByName?: string
  createdByEmail?: string
  approvalHistory?: Array<{
    rejectionReason: string
    rejectedByName?: string
    rejectedAt?: string
    resubmissionFeedback?: string
    resubmittedByName?: string
    resubmittedAt?: string
  }>
  status: 'draft' | 'active'
  approvalStatus: 'pending' | 'approved' | 'rejected'
}

type StoreRequestIngredient = {
  editSources?: import('../lib/store-request-summary').StoreRequestSummaryIngredient['editSources']
  prodQty?: number
  prodUomCode?: string
  ingredientType?: 'IT' | 'NMP'
  productCode: string
  name: string
  unitOfMeasures: string
  qty: number
  vendor?: string
  vendorSite?: string
  price?: number
  ingredientCost?: number
}

type StoreRequestMenu = {
  id: string
  productionCode?: string
  submittedByName?: string
  submittedAt?: string
  recipeId?: string
  recipeCode?: string
  recipeVersion?: number
  menuName: string
  clientName?: string
  category: string
  group?: string
  portion: number
  cost?: number
  costCalculationVersion?: number
  estimatedCost?: number
  estimatedCostPerPax?: number
  sellingPricePerPax?: number
  sellingQuantity?: number
  estimatedRevenue?: number
  groupSales?: Array<{ name: string; quantity: number; sellingPricePerPax: number; estimatedRevenue: number }>
  salesInputBy?: string
  salesApprovalStatus?: 'pending' | 'approved' | 'rejected'
  salesApprovedBy?: string
  financeCostStatus?: 'pending' | 'approved' | 'rejected'
  financeSalesStatus?: 'pending' | 'approved' | 'rejected'
  financeReviewReason?: string
  financeCostReviewedBy?: string
  financeSalesReviewedBy?: string
  productionDate: string
  approvalStatus: 'pending' | 'approved' | 'rejected'
  rejectionReason?: string
  storeRequestStatus: 'not-requested' | 'requested' | 'fulfilled' | 'cancelled'
  portionSize: number
  ingredients: StoreRequestIngredient[]
  missingRecipe: boolean
  financeApprovalRequired?: boolean
}

type StoreRequestGroup = {
  date: string
  productionCode?: string
  items: StoreRequestMenu[]
  summary: StoreRequestIngredient[]
  missingRecipes: string[]
}

const getGroupSubmittedAt = (group: StoreRequestGroup) =>
  group.items.find((item) => item.submittedAt)?.submittedAt

const getProductionDateTimestamp = (value: string) => {
  const timestamp = new Date(`${value}T00:00:00`).getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

const approvalCenterSections: Array<{
  id: ApprovalCenterSection
  label: string
}> = [
  { id: 'recipes', label: 'Recipe Approval' },
  {
    id: 'menu-productions',
    label: 'Menu Production Approval',
  },
]

const isApprovalCenterSection = (
  value: string | null,
): value is ApprovalCenterSection =>
  approvalCenterSections.some((section) => section.id === value)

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

const UnitManagerPage = ({ corporateOnly = false }: { corporateOnly?: boolean }) => {
  const { accessToken, user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const sectionParam = searchParams.get('section')
  const requestedSite = searchParams.get('site')
  const corporateSettings = useCorporateSite(corporateOnly)
  const isCorporateSite = corporateSettings.context?.corporateSite === true
  const assignedSites = corporateOnly
    ? isCorporateSite
      ? (corporateSettings.context?.approvalSiteOptions ?? []).map((site) => site.code)
      : Array.from(new Set([...(corporateSettings.context?.site ? [corporateSettings.context.site] : user?.site ? [user.site] : []), ...(corporateSettings.context?.sites ?? user?.sites ?? [])]))
    : []
  const selectedSite =
    assignedSites.find((site) => site.toLowerCase() === requestedSite?.toLowerCase()) ??
    (isCorporateSite ? '' : assignedSites[0])
  const {
    approveRecipe,
    rejectRecipe,
    approveMenuProduction,
    rejectMenuProduction,
  } = useChefData()
  const [actionError, setActionError] = useState('')
  const [actionMessage, setActionMessage] = useState('')
  const [pendingRecipes, setPendingRecipes] = useState<Recipe[]>([])
  const [recipeTotal, setRecipeTotal] = useState(0)
  const [loadingApprovals, setLoadingApprovals] = useState(false)
  const approvalRequestId = useRef(0)
  const [menuProductionTotal, setMenuProductionTotal] = useState(0)
  const [menuProductionClients, setMenuProductionClients] = useState<string[]>([])
  const [menuProductionGroups, setMenuProductionGroups] = useState<
    StoreRequestGroup[]
  >([])
  const [recipeRejectTarget, setRecipeRejectTarget] = useState<Recipe | null>(
    null,
  )
  const [recipeRejectReason, setRecipeRejectReason] = useState('')
  const [recipeRejectError, setRecipeRejectError] = useState('')
  const [recipeRejectSubmitting, setRecipeRejectSubmitting] = useState(false)
  const [menuRejectTarget, setMenuRejectTarget] =
    useState<StoreRequestMenu | null>(null)
  const [bulkRejectTargets, setBulkRejectTargets] = useState<StoreRequestMenu[]>([])
  const [menuRejectReason, setMenuRejectReason] = useState('')
  const [menuRejectError, setMenuRejectError] = useState('')
  const [menuRejectSubmitting, setMenuRejectSubmitting] = useState(false)
  const [approvingMenuId, setApprovingMenuId] = useState<string | null>(null)
  const [menuApprovalError, setMenuApprovalError] = useState<{ id: string; message: string } | null>(null)
  const [selectedMenuIds, setSelectedMenuIds] = useState<string[]>([])
  const [bulkApproving, setBulkApproving] = useState(false)
  const [bulkApprovalError, setBulkApprovalError] = useState<{ groupKey: string; message: string } | null>(null)
  const [expandedRecipeKeys, setExpandedRecipeKeys] = useState<string[]>([])
  const [expandedGroups, setExpandedGroups] = useState<string[]>([])
  const [recipePage, setRecipePage] = useState(1)
  const [menuGroupPage, setMenuGroupPage] = useState(1)
  const [recipeCategory, setRecipeCategory] = useState('')
  const [searchTerms, setSearchTerms] = useState({ recipes: '', 'menu-productions': '' })
  const [appliedSearch, setAppliedSearch] = useState(searchTerms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedSearch(searchTerms)
      setRecipePage(1)
      setMenuGroupPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchTerms])
  const [productionDateFrom, setProductionDateFrom] = useState('')
  const [productionDateTo, setProductionDateTo] = useState('')
  const [createdDateFrom, setCreatedDateFrom] = useState('')
  const [createdDateTo, setCreatedDateTo] = useState('')
  const [clientName, setClientName] = useState('')
  const [dateSort, setDateSort] = useState('production-desc')
  const [activeSection, setActiveSection] = useState<ApprovalCenterSection>(() =>
    isApprovalCenterSection(sectionParam) ? sectionParam : 'recipes',
  )

  // FRONTEND VIEW: pending approvals are fetched from backend.
  const fetchPending = useCallback(async (signal?: AbortSignal) => {
    const requestId = ++approvalRequestId.current
    if (!accessToken) return
    if (corporateOnly && (corporateSettings.loading || corporateSettings.error)) return
    setLoadingApprovals(true)
    try {
      const recipeParams = new URLSearchParams({
        approvalStatus: 'pending',
        page: String(recipePage),
        limit: String(RECIPE_ITEMS_PER_PAGE),
      })
      if (recipeCategory) recipeParams.set('category', recipeCategory)
      if (appliedSearch.recipes.trim()) recipeParams.set('search', appliedSearch.recipes.trim())
      if (corporateOnly && selectedSite) recipeParams.set('site', selectedSite)
      const menuParams = new URLSearchParams({ approvalStatus: 'pending', view: 'approval', page: String(menuGroupPage), limit: String(MENU_GROUP_ITEMS_PER_PAGE) })
      if (appliedSearch['menu-productions'].trim()) menuParams.set('search', appliedSearch['menu-productions'].trim())
      applyProductionTableFilters(menuParams, { productionDateFrom, productionDateTo, createdDateFrom, createdDateTo, clientName, dateSort })
      const recipesData = activeSection === 'recipes' ? await apiFetch<{ items: Recipe[]; total: number }>(
        `/recipes?${recipeParams.toString()}`,
        { signal },
        accessToken,
      ) : { items: [], total: 0 }
      const menusData = corporateOnly || activeSection !== 'menu-productions'
        ? { items: [] as StoreRequestGroup[], total: 0, clients: [] as string[] }
        : await apiFetch<{ items: StoreRequestGroup[]; total: number; clients: string[] }>(
            `/menu-productions/store-requests?${menuParams}`,
            { signal },
            accessToken,
          )
      if (requestId !== approvalRequestId.current || signal?.aborted) return

      if (activeSection === 'recipes') {
        const total = recipesData.total ?? 0
        const totalPages = Math.max(1, Math.ceil(total / RECIPE_ITEMS_PER_PAGE))
        setRecipeTotal(total)
        setRecipePage((current) => Math.min(current, totalPages))
        setPendingRecipes(recipesData.items ?? [])
      } else {
        const sortedGroups = [...(menusData.items ?? [])].sort((a, b) =>
          a.date.localeCompare(b.date),
        )
        setMenuProductionGroups(sortedGroups)
        setMenuProductionTotal(menusData.total)
        setMenuProductionClients(menusData.clients)
        setSelectedMenuIds((current) => current.filter((id) =>
          sortedGroups.some((group) => group.items.some((item) =>
            item.id === id && item.approvalStatus === 'pending'))))
      }
    } catch (error) {
      if (requestId !== approvalRequestId.current || signal?.aborted) return
      const message =
        error instanceof Error ? error.message : 'Failed to load approvals.'
      setPendingRecipes([])
      setRecipeTotal(0)
      setMenuProductionGroups([])
      setActionError(message)
    } finally {
      if (requestId === approvalRequestId.current && !signal?.aborted) setLoadingApprovals(false)
    }
  }, [recipeCategory, appliedSearch, accessToken, corporateOnly, recipePage, selectedSite, corporateSettings.loading, corporateSettings.error, activeSection, menuGroupPage, productionDateFrom, productionDateTo, createdDateFrom, createdDateTo, clientName, dateSort])

  useEffect(() => {
    setActionError('')
    setActionMessage('')
    const controller = new AbortController()
    fetchPending(controller.signal).catch(() => null)
    return () => {
      controller.abort()
      approvalRequestId.current += 1
    }
  }, [fetchPending])

  useEffect(() => {
    const nextSection = corporateOnly
      ? 'recipes'
      : isApprovalCenterSection(sectionParam)
      ? sectionParam
      : 'recipes'
    setActiveSection((current) =>
      current === nextSection ? current : nextSection,
    )
  }, [corporateOnly, sectionParam])

  useEffect(() => {
    setMenuGroupPage(1)
    setExpandedGroups([])
  }, [productionDateFrom, productionDateTo, createdDateFrom, createdDateTo, clientName, dateSort])

  const invalidProductionRange = Boolean(
    productionDateFrom && productionDateTo && productionDateFrom > productionDateTo,
  )
  const invalidCreatedRange = Boolean(
    createdDateFrom && createdDateTo && createdDateFrom > createdDateTo,
  )

  const clientOptions = menuProductionClients

  const filteredMenuProductionGroups = useMemo(() => {
    if (invalidProductionRange || invalidCreatedRange) return []
    const normalizedClient = clientName.trim().toLowerCase()
    const filtered = menuProductionGroups.filter((group) => {
      if (productionDateFrom && group.date < productionDateFrom) return false
      if (productionDateTo && group.date > productionDateTo) return false
      if (createdDateFrom || createdDateTo) {
        const submittedAt = getGroupSubmittedAt(group)
        if (!submittedAt) return false
        const createdDate = new Date(submittedAt)
        if (Number.isNaN(createdDate.getTime())) return false
        const date = `${createdDate.getFullYear()}-${String(createdDate.getMonth() + 1).padStart(2, '0')}-${String(createdDate.getDate()).padStart(2, '0')}`
        if (createdDateFrom && date < createdDateFrom) return false
        if (createdDateTo && date > createdDateTo) return false
      }
      return !normalizedClient || group.items.some(
        (item) => item.clientName?.trim().toLowerCase() === normalizedClient,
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
  }, [menuProductionGroups, invalidProductionRange, invalidCreatedRange, productionDateFrom, productionDateTo, createdDateFrom, createdDateTo, clientName, dateSort])

  useEffect(() => {
    const nextTotalPages = Math.max(
      1,
      Math.ceil(menuProductionTotal / MENU_GROUP_ITEMS_PER_PAGE),
    )
    setMenuGroupPage((prev) => Math.min(prev, nextTotalPages))
  }, [menuProductionTotal])

  const getGroupKey = (group: StoreRequestGroup) =>
    `${group.date}__${group.productionCode ?? 'no-code'}`

  const getRecipeKey = (recipe: Recipe) =>
    recipe.id ?? recipe._id ?? recipe.recipeCode ?? recipe.name

  const toggleRecipeDetails = (recipeKey: string) => {
    setExpandedRecipeKeys((prev) =>
      prev.includes(recipeKey)
        ? prev.filter((item) => item !== recipeKey)
        : [...prev, recipeKey],
    )
  }

  const toggleExpandedDate = (groupKey: string) => {
    setExpandedGroups((prev) =>
      prev.includes(groupKey)
        ? prev.filter((item) => item !== groupKey)
        : [...prev, groupKey],
    )
  }

  const clearApprovalNotification = useCallback(
    async (componentKey: 'RECIPE_APPROVAL_REQUESTS' | 'MENU_PRODUCTION_APPROVAL_REQUESTS') => {
      if (!accessToken || !user?.site) return

      await apiFetch(
        '/notifications/mark-role-read',
        {
          method: 'PATCH',
          body: JSON.stringify({
            siteCode: user.site,
            targetUserRole: 'unit.manager',
            componentKey,
          }),
        },
        accessToken,
      )
      window.dispatchEvent(new CustomEvent('refresh-notifications'))
    },
    [accessToken, user?.site],
  )


  const openRecipeRejectModal = (recipe: Recipe) => {
    setActionError('')
    setActionMessage('')
    setRecipeRejectTarget(recipe)
    setRecipeRejectReason('')
    setRecipeRejectError('')
  }

  const closeRecipeRejectModal = () => {
    if (recipeRejectSubmitting) return
    setRecipeRejectTarget(null)
    setRecipeRejectReason('')
    setRecipeRejectError('')
  }

  const openMenuRejectModal = (menu: StoreRequestMenu) => {
    setActionError('')
    setActionMessage('')
    setMenuApprovalError(null)
    setMenuRejectTarget(menu)
    setBulkRejectTargets([])
    setMenuRejectReason('')
    setMenuRejectError('')
  }

  const openBulkMenuRejectModal = (menus: StoreRequestMenu[]) => {
    setActionError('')
    setActionMessage('')
    setMenuRejectTarget(null)
    setBulkRejectTargets(menus)
    setMenuRejectReason('')
    setMenuRejectError('')
  }

  const closeMenuRejectModal = () => {
    if (menuRejectSubmitting) return
    setMenuRejectTarget(null)
    setBulkRejectTargets([])
    setMenuRejectReason('')
    setMenuRejectError('')
  }

  const handleRejectRecipe = async () => {
    if (!recipeRejectTarget) return
    const id = recipeRejectTarget.id ?? recipeRejectTarget._id ?? ''
    const reason = recipeRejectReason.trim()
    if (!id) {
      setRecipeRejectError('Recipe id is missing.')
      return
    }
    if (!reason) {
      setRecipeRejectError('Rejection reason is required.')
      return
    }

    setRecipeRejectSubmitting(true)
    setActionError('')
    setActionMessage('')
    setRecipeRejectError('')
    try {
      await rejectRecipe(id, reason)
      await clearApprovalNotification('RECIPE_APPROVAL_REQUESTS')
      setActionMessage(`${recipeRejectTarget.name} rejected.`)
      setRecipeRejectTarget(null)
      setRecipeRejectReason('')
      fetchPending().catch(() => null)
    } catch (error) {
      setRecipeRejectError(
        error instanceof Error ? error.message : 'Failed to reject recipe.',
      )
    } finally {
      setRecipeRejectSubmitting(false)
    }
  }

  const handleMenuApproval = async (menu: StoreRequestMenu) => {
    const id = menu.id ?? ''
    if (!id) {
      setActionError('Menu production id is missing.')
      setActionMessage('')
      return
    }

    if (approvingMenuId || bulkApproving || menuRejectSubmitting) return
    setApprovingMenuId(id)
    setMenuApprovalError(null)
    setActionError('')
    setActionMessage('')

    try {
      await approveMenuProduction(id)
      await clearApprovalNotification('MENU_PRODUCTION_APPROVAL_REQUESTS')
      setActionMessage(`${menu.menuName} approved.`)
      setSelectedMenuIds((current) => current.filter((selectedId) => selectedId !== id))
      await fetchPending()
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : 'Failed to approve menu production.'
      setActionError(message)
      setMenuApprovalError({ id, message })
    } finally {
      setApprovingMenuId(null)
    }
  }

  const handleSelectedMenuApproval = async (groupKey: string, menus: StoreRequestMenu[]) => {
    if (!menus.length || bulkApproving || approvingMenuId || menuRejectSubmitting) return
    setBulkApproving(true)
    setBulkApprovalError(null)
    setActionError('')
    setActionMessage('')
    try {
      const approvedIds: string[] = []
      let firstFailure = ''
      for (const menu of menus) {
        try {
          await approveMenuProduction(menu.id)
          approvedIds.push(menu.id)
        } catch (error) {
          if (!firstFailure) firstFailure = error instanceof Error ? error.message : 'Approval failed.'
        }
      }
      if (approvedIds.length) {
        setSelectedMenuIds((current) => current.filter((id) => !approvedIds.includes(id)))
        setActionMessage(`${approvedIds.length} selected menu(s) approved.`)
      }
      await fetchPending()
      if (approvedIds.length) await clearApprovalNotification('MENU_PRODUCTION_APPROVAL_REQUESTS')
      if (firstFailure) {
        setBulkApprovalError({ groupKey, message: `${menus.length - approvedIds.length} menu(s) failed: ${firstFailure}` })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to refresh approvals.'
      setBulkApprovalError({ groupKey, message })
      setActionError(message)
    } finally {
      setBulkApproving(false)
    }
  }

  const handleRejectMenuProduction = async () => {
    if (bulkRejectTargets.length) {
      const reason = menuRejectReason.trim()
      if (!reason) {
        setMenuRejectError('Rejection reason is required.')
        return
      }
      setMenuRejectSubmitting(true)
      setMenuRejectError('')
      setActionError('')
      setActionMessage('')
      try {
        const rejectedIds: string[] = []
        const failedTargets: StoreRequestMenu[] = []
        let firstFailure = ''
        for (const menu of bulkRejectTargets) {
          try {
            await rejectMenuProduction(menu.id, reason)
            rejectedIds.push(menu.id)
          } catch (error) {
            failedTargets.push(menu)
            if (!firstFailure) firstFailure = error instanceof Error ? error.message : 'Rejection failed.'
          }
        }
        setBulkRejectTargets(failedTargets)
        if (rejectedIds.length) {
          setSelectedMenuIds((current) => current.filter((id) => !rejectedIds.includes(id)))
          setActionMessage(`${rejectedIds.length} selected menu(s) rejected.`)
        }
        await fetchPending()
        if (rejectedIds.length) await clearApprovalNotification('MENU_PRODUCTION_APPROVAL_REQUESTS')
        if (failedTargets.length) {
          setMenuRejectError(`${failedTargets.length} menu(s) failed: ${firstFailure}`)
        } else {
          setMenuRejectReason('')
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to reject selected menus.'
        setMenuRejectError(message)
        setActionError(message)
      } finally {
        setMenuRejectSubmitting(false)
      }
      return
    }
    if (!menuRejectTarget) return
    const id = menuRejectTarget.id ?? ''
    const reason = menuRejectReason.trim()
    if (!id) {
      setMenuRejectError('Menu production id is missing.')
      return
    }
    if (!reason) {
      setMenuRejectError('Rejection reason is required.')
      return
    }

    setMenuRejectSubmitting(true)
    setActionError('')
    setActionMessage('')
    setMenuRejectError('')
    try {
      await rejectMenuProduction(id, reason)
      await clearApprovalNotification('MENU_PRODUCTION_APPROVAL_REQUESTS')
      setActionMessage(`${menuRejectTarget.menuName} rejected.`)
      setSelectedMenuIds((current) => current.filter((selectedId) => selectedId !== id))
      setMenuRejectTarget(null)
      setMenuRejectReason('')
      fetchPending().catch(() => null)
    } catch (error) {
      setMenuRejectError(
        error instanceof Error
          ? error.message
          : 'Failed to reject menu production.',
      )
    } finally {
      setMenuRejectSubmitting(false)
    }
  }

  const recipeTotalPages = Math.max(
    1,
    Math.ceil(recipeTotal / RECIPE_ITEMS_PER_PAGE),
  )

  const menuGroupTotalPages = Math.max(
    1,
    Math.ceil(menuProductionTotal / MENU_GROUP_ITEMS_PER_PAGE),
  )
  const paginatedMenuGroups = filteredMenuProductionGroups
  const showCardHeader = activeSection === 'recipes' ||
    (corporateOnly && (isCorporateSite || assignedSites.length > 0)) ||
    corporateSettings.loading || Boolean(corporateSettings.error || actionError || actionMessage)

  return (
    <div className="w-full pb-2">
      <div className="space-y-6">
        <div>
        <PageHeading className="text-2xl font-semibold">Approval Center</PageHeading>
      </div>

        {recipeRejectTarget ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
              className="w-full max-w-lg rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">
                    Reject Recipe
                  </h2>
                  <p className="mt-1 text-sm text-muted">
                    {recipeRejectTarget.name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeRecipeRejectModal}
                  className="dm-x-button"
                  aria-label="Close rejection form"
                  title="Close"
                >
                  <i className="bi bi-x-lg text-sm leading-none" aria-hidden="true" />
                </button>
              </div>

              <label className="mt-5 block text-sm font-medium text-foreground">
                Rejection reason
              </label>
              <textarea
                value={recipeRejectReason}
                onChange={(event) => {
                  setRecipeRejectReason(event.target.value)
                  if (recipeRejectError) setRecipeRejectError('')
                }}
                maxLength={500}
                rows={5}
                className="mt-2 w-full rounded-md border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                placeholder="Tell the Chef what needs to be corrected."
              />
              <p className="mt-2 text-xs text-muted">
                {recipeRejectReason.trim().length}/500 characters
              </p>
              {recipeRejectError ? (
                <p className="mt-2 text-xs font-medium text-red-600">
                  {recipeRejectError}
                </p>
              ) : null}

              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={closeRecipeRejectModal}
                  disabled={recipeRejectSubmitting}
                  className="rounded-md border border-border bg-background px-4 py-2 text-xs font-semibold text-primary disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleRejectRecipe}
                  disabled={recipeRejectSubmitting}
                  className="rounded-md border border-danger bg-white px-4 py-2 text-xs font-semibold text-danger hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {recipeRejectSubmitting ? 'Rejecting...' : 'Reject recipe'}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {menuRejectTarget || bulkRejectTargets.length > 0 ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
              className="w-full max-w-lg rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">
                    {bulkRejectTargets.length ? `Reject ${bulkRejectTargets.length} selected menus` : 'Reject Menu'}
                  </h2>
                  <p className="mt-1 text-sm text-muted">
                    {bulkRejectTargets.length
                      ? bulkRejectTargets.map((menu) => menu.menuName).join(', ')
                      : menuRejectTarget?.menuName}
                  </p>
                  <p className="mt-1 text-xs font-bold text-black">
                    {formatProductionDate(bulkRejectTargets[0]?.productionDate ?? menuRejectTarget?.productionDate ?? '')}
                    {(bulkRejectTargets[0] ?? menuRejectTarget)?.productionCode
                      ? ` (${(bulkRejectTargets[0] ?? menuRejectTarget)?.productionCode})`
                      : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeMenuRejectModal}
                  className="dm-x-button"
                  aria-label="Close menu rejection form"
                  title="Close"
                >
                  <i className="bi bi-x-lg text-sm leading-none" aria-hidden="true" />
                </button>
              </div>

              <label className="mt-5 block text-sm font-medium text-foreground">
                Rejection reason
              </label>
              <textarea
                value={menuRejectReason}
                onChange={(event) => {
                  setMenuRejectReason(event.target.value)
                  if (menuRejectError) setMenuRejectError('')
                }}
                maxLength={500}
                rows={5}
                className="mt-2 w-full rounded-md border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                placeholder="Tell the Chef why this menu production is rejected."
              />
              <p className="mt-2 text-xs text-muted">
                {menuRejectReason.trim().length}/500 characters
                {bulkRejectTargets.length ? ' · This reason applies to every selected menu.' : ''}
              </p>
              {menuRejectError ? (
                <p className="mt-2 text-xs font-medium text-red-600">
                  {menuRejectError}
                </p>
              ) : null}

              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={closeMenuRejectModal}
                  disabled={menuRejectSubmitting}
                  className="rounded-md border border-border bg-background px-4 py-2 text-xs font-semibold text-primary disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleRejectMenuProduction}
                  disabled={menuRejectSubmitting}
                  className="rounded-md border border-danger bg-white px-4 py-2 text-xs font-semibold text-danger hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {menuRejectSubmitting ? 'Rejecting...' : bulkRejectTargets.length ? 'Reject selected' : 'Reject menu'}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        <div className="!mt-2 rounded-md border border-border bg-surface shadow-sm">
        {showCardHeader ? (
        <div className="space-y-2 border-b border-border px-5 py-4">
          {activeSection === 'recipes' ? (
            <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 md:grid-cols-6 [&>input]:!w-full [&>select]:!w-full [&>div]:!w-full [&>div]:min-w-0 [&>div>button]:w-full">
            <input
              type="search"
              aria-label="Search recipes"
              placeholder="Search recipes..."
              value={searchTerms[activeSection]}
              onChange={(event) => setSearchTerms((current) => ({ ...current, [activeSection]: event.target.value }))}
              className="h-10 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20 sm:w-60"
            />
            <RecipeCategoryFilter
              value={recipeCategory}
              onChange={(category) => {
                setRecipeCategory(category)
                setRecipePage(1)
              }}
            />
            </div>
          ) : null}
          {corporateOnly && (isCorporateSite || assignedSites.length > 0) ? (
            <label className="mt-2 block max-w-sm text-sm font-medium text-foreground">
              Site
              <select
                value={selectedSite ?? ''}
                onChange={(event) => {
                  const next = new URLSearchParams(searchParams)
                  next.set('section', 'recipes')
                  next.set('site', event.target.value)
                  setRecipePage(1)
                  setSearchParams(next)
                }}
                className="mt-2 w-full rounded-md border border-border bg-white px-3 py-2 text-sm"
              >
                {isCorporateSite ? <option value="">All approval sites</option> : null}
                {assignedSites.map((site) => (
                  <option key={site} value={site}>
                    {(isCorporateSite ? corporateSettings.context?.approvalSiteOptions : corporateSettings.context?.siteOptions ?? user?.siteOptions)?.find((item) => item.code === site)?.name ?? site}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {corporateSettings.loading ? <p className="mt-2 text-xs text-muted">Loading approval sites...</p> : null}
          {corporateSettings.error ? <p className="mt-2 text-xs text-red-600">{corporateSettings.error}</p> : null}
          {actionError ? (
            <p className="mt-2 text-xs font-medium text-red-600">
              {actionError}
            </p>
          ) : null}
          {actionMessage ? (
            <p className="mt-2 text-xs font-medium text-primary">
              {actionMessage}
            </p>
          ) : null}
        </div>
        ) : null}
        {activeSection === 'recipes' ? (
          <div className="mt-2 px-6 pb-6 pt-2">
            <TablePagination
              page={recipePage}
              totalPages={recipeTotalPages}
              loading={loadingApprovals}
              onPageChange={setRecipePage}
              summary={`Showing ${pendingRecipes.length} of ${recipeTotal} recipes`}
            />
            <div className="mt-4 max-w-full overflow-x-auto rounded-md border border-border">
              <table className="dm-table min-w-full bg-white text-sm">
                <thead className="bg-background">
                  <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                    <th className="w-12 px-4 py-3 font-semibold">No</th>
                    <th className="px-4 py-3 font-semibold">Recipe ID</th>
                    <th className="px-4 py-3 font-semibold">Name</th>
                    <th className="px-4 py-3 font-semibold">Version</th>
                    <th className="px-4 py-3 font-semibold">Category</th>
                    <th className="px-4 py-3 font-semibold">Chef</th>
                    <th className="px-4 py-3 font-semibold">Recipe status</th>
                    <th className="px-4 py-3 font-semibold">Estimated Total Cost</th>
                    <th className="px-4 py-3 font-semibold">Cost/Pax</th>
                    <th className="px-4 py-3 font-semibold">Action</th>
                  </tr>
                </thead>
                <LoadingTableBody
                  key={JSON.stringify([recipePage, selectedSite, activeSection])}
                  loading={loadingApprovals}
                  columns={10}
                  rowCount={pendingRecipes.length}
                  label="Loading approval data..."
                  error={actionError}
                  onRetry={() => { void fetchPending() }}
                >
                  {pendingRecipes.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-6 text-center text-muted">
                        No recipes pending approval.
                      </td>
                    </tr>
                  ) : (
                    pendingRecipes.map((item, index) => {
                      const recipeKey = getRecipeKey(item)
                      const isExpanded = expandedRecipeKeys.includes(recipeKey)
                      const ingredients = item.ingredients ?? []
                      const costPerPax = getRecipeCostPerPax(item)
                      const estimatedTotalCost = costPerPax === undefined ? undefined : costPerPax * (item.portionSize ?? 1)
                      const submittedBy =
                        item.createdByName?.trim() ||
                        item.createdByEmail?.trim() ||
                        item.createdBy?.trim() ||
                        '-'
                      const description = item.description?.trim() || '-'

                      return (
                        <Fragment key={recipeKey}>
                          <tr className="border-t border-border">
                            <td className="px-4 py-3 text-sm text-muted">
                              {(recipePage - 1) * RECIPE_ITEMS_PER_PAGE + index + 1}
                            </td>
                            <td className="px-4 py-3 font-medium">
                              {item.recipeCode ?? '-'}
                            </td>
                            <td className="px-4 py-3">{item.name}</td>
                            <td className="px-4 py-3 font-semibold text-foreground">
                              {formatRecipeVersion(item.version)}
                            </td>
                            <td className="px-4 py-3">{item.category}</td>
                            <td className="px-4 py-3">{submittedBy}</td>
                            <td className="px-4 py-3">
                              <RecipeStatusBadge status={item.status} />
                            </td>
                            <td className="whitespace-nowrap px-4 py-3">{formatPrice(estimatedTotalCost)}</td>
                            <td className="whitespace-nowrap px-4 py-3">{formatPrice(costPerPax)}</td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() => toggleRecipeDetails(recipeKey)}
                                  className="rounded-md border border-primary bg-primary-soft px-3 py-2 text-xs font-semibold text-primary hover:bg-primary-soft/80"
                                >
                                  {isExpanded ? 'Hide details' : 'View details'}
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setActionError('')
                                    try {
                                      await approveRecipe(item.id ?? item._id ?? '')
                                      await clearApprovalNotification(
                                        'RECIPE_APPROVAL_REQUESTS',
                                      )
                                      fetchPending().catch(() => null)
                                    } catch (error) {
                                      setActionError(
                                        error instanceof Error
                                          ? error.message
                                          : 'Failed to approve recipe.',
                                      )
                                    }
                                  }}
                                  className="rounded-md bg-primary px-3 py-2 text-xs font-semibold text-white"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openRecipeRejectModal(item)}
                                  className="rounded-md border border-danger bg-white px-3 py-2 text-xs font-semibold text-danger hover:bg-danger/10"
                                >
                                  Reject
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isExpanded ? (
                            <tr className="border-t border-border bg-background">
                              <td colSpan={10} className="px-4 py-4">
                                <div className="grid gap-4 lg:grid-cols-12">
                                  <div className="rounded-md border border-border bg-surface p-4 lg:col-span-4">
                                    <p className="text-xs text-muted">Recipe details</p>
                                    <div className="mt-3 h-40 overflow-hidden rounded-md border border-border bg-background">
                                      {item.imageUrl ? (
                                        <img
                                          src={item.imageUrl}
                                          alt={`${item.name} photo`}
                                          className="h-full w-full object-cover"
                                        />
                                      ) : (
                                        <div className="flex h-full items-center justify-center text-xs text-muted">
                                          No photo
                                        </div>
                                      )}
                                    </div>
                                    <p className="mt-3 text-xs text-muted">Submitted by</p>
                                    <p className="mt-1 text-sm font-medium">
                                      {submittedBy}
                                    </p>
                                    <RecipeSalesRecommendation recipe={item} />
                                    <p className="mt-3 text-xs text-muted">Description</p>
                                    <p className="mt-1 text-sm text-foreground">
                                      {description}
                                    </p>
                                    {item.approvalHistory?.length ? (
                                      <div className="mt-4 border-t border-border pt-4">
                                        <p className="text-xs font-semibold text-foreground">
                                          Approval history
                                        </p>
                                        <div className="mt-2 space-y-2">
                                          {item.approvalHistory.map((entry, historyIndex) => (
                                            <div
                                              key={`${entry.rejectedAt ?? 'rejection'}-${historyIndex}`}
                                              className="rounded-md border border-border bg-background p-3 text-xs"
                                            >
                                              <p className="font-semibold text-danger">
                                                Rejection {historyIndex + 1}
                                              </p>
                                              <p className="mt-1 text-foreground">
                                                {entry.rejectionReason || 'No rejection note.'}
                                              </p>
                                              {entry.resubmissionFeedback?.trim() ? (
                                                <div className="mt-2 rounded-md border border-primary/20 bg-primary-soft p-2">
                                                  <p className="font-semibold text-primary">
                                                    Chef feedback
                                                  </p>
                                                  <p className="mt-1 text-foreground">
                                                    {entry.resubmissionFeedback}
                                                  </p>
                                                </div>
                                              ) : null}
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    ) : null}
                                  </div>

                                  <div className="rounded-md border border-border bg-surface p-4 lg:col-span-8">
                                    <p className="text-xs text-muted">Ingredients</p>
                                    <div className="mt-3 max-w-full overflow-x-auto rounded-md border border-border bg-white">
                                      <table className="dm-table min-w-full text-sm">
                                        <thead className="bg-background">
                                          <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                                            <th className="w-12 px-4 py-3 font-semibold">
                                              No
                                            </th>
                                            <th className="px-4 py-3 font-semibold">
                                              Product code
                                            </th>
                                            <th className="px-4 py-3 font-semibold">
                                              Ingredient name
                                            </th>
                                            <th className="px-4 py-3 font-semibold">
                                              Qty
                                            </th>
                                            <th className="px-4 py-3 font-semibold">
                                              Unit
                                            </th>
                                            <th className="px-4 py-3 font-semibold">Vendor</th>
                                            <th className="px-4 py-3 font-semibold">Price</th>
                                            <th className="px-4 py-3 font-semibold">Ingredient Cost</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {ingredients.length === 0 ? (
                                            <tr className="border-t border-border">
                                              <td
                                                colSpan={8}
                                                className="px-4 py-6 text-center text-muted"
                                              >
                                                No ingredients available.
                                              </td>
                                            </tr>
                                          ) : (
                                            ingredients.map(
                                              (ingredient, ingredientIndex) => (
                                                <tr
                                                  key={`${ingredient.productCode ?? ingredient.name ?? ingredientIndex}-${ingredientIndex}`}
                                                  className="border-t border-border"
                                                >
                                                  <td className="px-4 py-3 text-sm text-muted">
                                                    {ingredientIndex + 1}
                                                  </td>
                                                  <td className="px-4 py-3">
                                                    {ingredient.productCode || '-'}
                                                  </td>
                                                  <td className="px-4 py-3">
                                                    {ingredient.name || '-'}
                                                    {ingredient.priceSourceSite ? <p className="mt-1 text-xs text-muted">Price source: {ingredient.priceSourceSiteName ?? ingredient.priceSourceSite}</p> : null}
                                                  </td>
                                                  <td className="px-4 py-3">
                                                    {typeof ingredient.qty === 'number'
                                                      ? formatQuantity(ingredient.qty)
                                                      : '-'}
                                                  </td>
                                                  <td className="px-4 py-3">
                                                    {ingredient.unitOfMeasures
                                                      ? formatUnitLabel(
                                                          ingredient.unitOfMeasures,
                                                        )
                                                      : '-'}
                                                  </td>
                                                  <td className="px-4 py-3">{ingredient.vendor || '-'}</td>
                                                  <td className="whitespace-nowrap px-4 py-3">{formatPrice(ingredient.priceUom)}</td>
                                                  <td className="whitespace-nowrap px-4 py-3">{formatPrice(ingredient.foodCost ?? (ingredient.priceUom != null && ingredient.qty != null ? ingredient.priceUom * ingredient.qty : undefined))}</td>
                                                </tr>
                                              ),
                                            )
                                          )}
                                        </tbody>
                                      </table>
                                    </div>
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
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-1 items-start gap-3 border-b border-border px-5 py-4 sm:grid-cols-2 md:grid-cols-6 [&>input]:!w-full [&>select]:!w-full [&>div]:!w-full [&>div]:min-w-0 [&>div>button]:w-full">
            <input
              type="search"
              aria-label="Search menu productions"
              placeholder="Search productions..."
              value={searchTerms[activeSection]}
              onChange={(event) => setSearchTerms((current) => ({ ...current, [activeSection]: event.target.value }))}
              className="h-10 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20 sm:w-60"
            />
              <div className="w-full sm:w-60">
                <label htmlFor="menu-production-approval-client" className="sr-only">Client Name</label>
                <select
                  id="menu-production-approval-client"
                  value={clientName}
                  onChange={(event) => setClientName(event.target.value)}
                  className="h-10 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                >
                  <option value="">All clients</option>
                  {clientOptions.map((client) => (
                    <option key={client.toLowerCase()} value={client}>
                      {client}
                    </option>
                  ))}
                </select>
              </div>
              <DateRangeFilter
                id="menu-production-approval-production"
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
                id="menu-production-approval-created"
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
              <button
                type="button"
                onClick={() => {
                  setProductionDateFrom('')
                  setProductionDateTo('')
                  setCreatedDateFrom('')
                  setCreatedDateTo('')
                  setSearchTerms((current) => ({ ...current, 'menu-productions': '' }))
                  setClientName('')
                  setDateSort('production-desc')
                }}
                className="h-10 rounded-lg border border-primary bg-primary px-3 py-2 text-xs font-medium text-white hover:bg-primary/90"
              >
                Reset filters
              </button>
              <ProductionBulkExportButton
                groups={menuProductionGroups}
                loadGroups={async ({ from, to, client, summaryOnly }) => {
                  const params = new URLSearchParams({ approvalStatus: 'pending', view: 'approval' })
                  if (from) params.set('startDate', from)
                  if (to) params.set('endDate', to)
                  if (client) params.set('clientName', client)
                  if (summaryOnly) params.set('summaryOnly', 'true')
                  return apiFetch<{ items: StoreRequestGroup[]; total: number; clients: string[] }>(`/menu-productions/store-requests?${params}`, undefined, accessToken ?? undefined)
                }}
                disabled={loadingApprovals || Boolean(actionError)}
                filename="menu-production-approvals-bulk.xlsx"
                buildBatch={buildMenuProductionApprovalSheets}
              />
            </div>
            <div className="px-6 pb-6 pt-2">
            <TablePagination
              page={menuGroupPage}
              loading={loadingApprovals}
              totalPages={menuGroupTotalPages}
              onPageChange={setMenuGroupPage}
              summary={`Showing ${paginatedMenuGroups.length} of ${menuProductionTotal} production batches`}
            />
            <div className="mt-4 overflow-hidden rounded-md border border-border">
              <table className="dm-table !w-full !table-fixed bg-white text-sm [&_td]:!whitespace-normal [&_th]:!whitespace-normal">
                <colgroup>
                  <col className="w-[5%]" />
                  <col className="w-[15%]" />
                  <col className="w-[14%]" />
                  <col className="w-[16%]" />
                  <col className="w-[15%]" />
                  <col className="w-[17%]" />
                  <col className="w-[18%]" />
                </colgroup>
                <thead className="bg-background">
                  <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                    <th className="px-4 py-3 font-semibold">No</th>
                    <th className="px-4 py-3 font-semibold">Created date</th>
                    <th className="px-4 py-3 font-semibold">Production date</th>
                    <th className="px-4 py-3 font-semibold">Production code</th>
                    <th className="px-4 py-3 font-semibold">Client name</th>
                    <th className="px-4 py-3 font-semibold">Batch status</th>
                    <th className="px-4 py-3 font-semibold">Action</th>
                  </tr>
                </thead>
                <LoadingTableBody
                  key={JSON.stringify([menuGroupPage, selectedSite, activeSection, productionDateFrom, productionDateTo, createdDateFrom, createdDateTo, clientName, dateSort])}
                  loading={loadingApprovals}
                  columns={7}
                  rowCount={paginatedMenuGroups.length}
                  label="Loading approval data..."
                  error={actionError}
                  onRetry={() => { void fetchPending() }}
                >
                  {filteredMenuProductionGroups.length === 0 ? (
                    <tr className="border-t border-border">
                      <td colSpan={7} className="px-4 py-8 text-center text-muted">
                        {productionDateFrom || productionDateTo || createdDateFrom || createdDateTo || clientName.trim()
                          ? 'No production batches match the selected filters.'
                          : 'No production menus pending approval.'}
                      </td>
                    </tr>
                  ) : (
                    paginatedMenuGroups.map((group, index) => {
                      const groupKey = getGroupKey(group)
                      const isExpanded = expandedGroups.includes(groupKey)
                      const selectableMenus = group.items.filter((item) => item.approvalStatus === 'pending')
                      const selectedMenus = selectableMenus.filter((item) => selectedMenuIds.includes(item.id))
                      const allMenusSelected = selectableMenus.length > 0 && selectedMenus.length === selectableMenus.length
                      const costDigits = group.items.some(menu => menu.costCalculationVersion === 2) ? 2 : 0
                      const summaryItems =
                        aggregateStoreRequestSummaryByVendor(group, false, costDigits === 2)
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
                      const salesInputByLabel =
                        group.items[0]?.salesInputBy?.trim() || '-'
                      const totalEstimatedCost = group.items.reduce(
                        (total, item) =>
                          total +
                          (Number.isFinite(Number(item.estimatedCost))
                            ? Number(item.estimatedCost)
                            : Number.isFinite(Number(item.cost))
                              ? Number(item.cost)
                              : 0),
                        0,
                      )
                      const totalEstimatedCostPerPax = group.items.reduce(
                        (total, item) => {
                          const estimatedCost = Number.isFinite(
                            Number(item.estimatedCost),
                          )
                            ? Number(item.estimatedCost)
                            : Number.isFinite(Number(item.cost))
                              ? Number(item.cost)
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
                      const firstMenu = group.items[0]
                      const financeFeedback = group.items.find((item) => item.financeReviewReason?.trim())
                      const financeReviewer = financeFeedback?.financeCostReviewedBy?.trim()
                        || financeFeedback?.financeSalesReviewedBy?.trim()
                        || 'Unknown user'
                      const financeReturned = group.items.every((item) =>
                        item.approvalStatus === 'pending' && item.salesApprovalStatus === 'pending' &&
                        (item.financeCostStatus === 'rejected' || item.financeSalesStatus === 'rejected'),
                      )
                      const batchStatus = financeReturned
                        ? 'Rejected by Finance Controller'
                        : firstMenu?.salesInputBy?.trim() ? 'Waiting for Unit Manager approval' : 'Waiting for Sales Input'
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
                      const portionSummary = summarizePortionsByGroup(
                        group.items,
                      )

                      return (
                        <Fragment key={groupKey}>
                          <tr className="border-t border-border">
                            <td className="px-4 py-3 text-sm font-bold text-black">
                              {(menuGroupPage - 1) * MENU_GROUP_ITEMS_PER_PAGE +
                                index +
                                1}
                            </td>
                            <td className="px-4 py-3 text-sm font-bold text-black">
                              {formatCreatedDate(getGroupSubmittedAt(group))}
                            </td>
                            <td className="px-4 py-3 font-bold text-black">{formatProductionDate(group.date)}</td>
                            <td className="px-4 py-3 text-xs font-bold text-black">
                              {group.productionCode ?? '-'}
                            </td>
                            <td className="px-4 py-3 font-bold text-black">
                              {group.items[0]?.clientName ?? '-'}
                            </td>
                            <td className="px-4 py-3">
                              <span className={`inline-block rounded-md px-2 py-1 text-xs font-semibold ${financeReturned ? 'bg-red-100 text-red-800' : 'bg-yellow-100 text-yellow-800'}`}>
                                {batchStatus}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-nowrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => toggleExpandedDate(groupKey)}
                                  className="whitespace-nowrap rounded-md border border-primary bg-primary-soft px-2.5 py-1.5 text-xs font-semibold text-primary hover:bg-primary-soft/80"
                                >
                                  {isExpanded ? 'Hide details' : 'View details'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    downloadMenuProductionApproval(group)
                                  }
                                  className="whitespace-nowrap rounded-md border border-success bg-white px-2.5 py-1.5 text-xs font-semibold text-success shadow-sm hover:bg-success/10"
                                >
                                  <span className="flex items-center gap-1.5">
                                    <i
                                      className="bi bi-download text-sm"
                                      aria-hidden="true"
                                    />
                                    <span>Export</span>
                                  </span>
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isExpanded ? (
                            <tr className="border-t border-border bg-background">
                              <td colSpan={7} className="px-4 py-4">
                                <div className="space-y-4">
                                  <ProductionInformation
                                    financeItems={group.items}
                                    productionCode={group.productionCode}
                                    createdAt={getGroupSubmittedAt(group)}
                                    submittedBy={submittedByLabel}
                                    admin={salesInputByLabel}
                                    batchStatus={batchStatus}
                                    productionDate={group.date}
                                    client={firstMenu?.clientName}
                                    totalMenu={group.items.length}
                                    approvalStatus={Array.from(new Set(
                                      group.items.map((item) => getApprovalStatusLabel(item.approvalStatus)),
                                    )).join(', ')}
                                    storeRequestStatus={Array.from(new Set(
                                      group.items.map((item) => getStoreRequestStatusLabel(item.storeRequestStatus)),
                                    )).join(', ')}
                                  />

                                  {financeFeedback ? (
                                      <div className="w-full rounded-md border-2 border-l-4 border-red-400 bg-red-50 p-2 text-sm shadow-sm md:w-1/2" role="note">
                                      <p className="font-semibold">Feedback from {financeReviewer} - Finance Controller</p>
                                      <p className="mt-2 whitespace-pre-wrap">{financeFeedback.financeReviewReason}</p>
                                    </div>
                                  ) : null}
                                  <section>
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                      <h3 className="text-sm font-semibold text-foreground">
                                        Menu list
                                      </h3>
                                      {selectedMenus.length ? (
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="text-xs text-muted">{selectedMenus.length} selected</span>
                                          <button
                                            type="button"
                                            onClick={() => handleSelectedMenuApproval(groupKey, selectedMenus)}
                                            disabled={bulkApproving || approvingMenuId !== null || menuRejectSubmitting}
                                            className="rounded-md bg-primary px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
                                          >
                                            {bulkApproving ? 'Approving...' : 'Approve selected'}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => openBulkMenuRejectModal(selectedMenus)}
                                            disabled={bulkApproving || approvingMenuId !== null || menuRejectSubmitting}
                                            className="rounded-md border border-danger bg-white px-3 py-2 text-xs font-semibold text-danger hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-60"
                                          >
                                            Reject selected
                                          </button>
                                        </div>
                                      ) : null}
                                    </div>
                                    {bulkApprovalError?.groupKey === groupKey ? (
                                      <p role="alert" className="mt-2 text-xs text-danger">{bulkApprovalError.message}</p>
                                    ) : null}
                                    <div className="mt-3 overflow-hidden rounded-md border border-black bg-white">
                                      <table className="dm-table !w-full !table-fixed text-sm [&_td]:!whitespace-normal [&_th]:!whitespace-normal">
                                        <colgroup>
                                          <col className="w-[3%]" />
                                          <col className="w-[5%]" />
                                          <col className="w-[10%]" />
                                          <col className="w-[17%]" />
                                          <col className="w-[8%]" />
                                          <col className="w-[12%]" />
                                          <col className="w-[10%]" />
                                          <col className="w-[10%]" />
                                          <col className="w-[12%]" />
                                          <col className="w-[13%]" />
                                        </colgroup>
                                        <thead className="bg-background">
                                          <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                                            <th className="px-2 py-3 text-center">
                                              <input
                                                type="checkbox"
                                                checked={allMenusSelected}
                                                onChange={(event) => {
                                                  const ids = selectableMenus.map((item) => item.id)
                                                  setSelectedMenuIds((current) => event.target.checked
                                                    ? Array.from(new Set([...current, ...ids]))
                                                    : current.filter((id) => !ids.includes(id)))
                                                }}
                                                disabled={!selectableMenus.length || bulkApproving || approvingMenuId !== null || menuRejectSubmitting}
                                                aria-label={`Select all pending menus in ${group.productionCode ?? group.date}`}
                                                className="h-4 w-4 accent-primary"
                                              />
                                            </th>
                                            <th className="px-3 py-3 font-semibold">
                                              No
                                            </th>
                                            <th className="px-3 py-3 font-semibold">
                                              Group By
                                            </th>
                                            <th className="px-3 py-3 font-semibold">
                                              Menu
                                            </th>
                                            <th className="px-3 py-3 font-semibold">
                                              Portion
                                            </th>
                                            <th className="px-3 py-3 font-semibold">
                                              Estimated Cost
                                            </th>
                                            <th className="px-3 py-3 font-semibold">
                                              Cost Contribution (%)
                                            </th>
                                            <th className="px-3 py-3 font-semibold">
                                              Cost/Pax
                                            </th>
                                            <th className="px-3 py-3 font-semibold">
                                              Approval Status
                                            </th>
                                            <th className="px-3 py-3 font-semibold">
                                              Action
                                            </th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {group.items.length === 0 ? (
                                            <tr className="border-t border-border">
                                              <td
                                                colSpan={10}
                                                className="px-4 py-6 text-center text-muted"
                                              >
                                                No menus pending in this group.
                                              </td>
                                            </tr>
                                          ) : (
                                            sortMenuItemsByGroup(group.items).map((item, itemIndex) => {
                                              const estimatedCost = Number.isFinite(
                                                Number(item.estimatedCost),
                                              )
                                                ? Number(item.estimatedCost)
                                                : undefined
                                              const estimatedCostPerPax =
                                                Number.isFinite(
                                                  Number(item.estimatedCostPerPax),
                                                )
                                                  ? Number(
                                                      item.estimatedCostPerPax,
                                                    )
                                                  : estimatedCost !== undefined &&
                                                      item.portion > 0
                                                    ? estimatedCost / item.portion
                                                    : undefined
                                              return (
                                                <tr
                                                  key={item.id}
                                                  className="border-t border-border"
                                                >
                                                  <td className="px-2 py-3 text-center">
                                                    {item.approvalStatus === 'pending' ? (
                                                      <input
                                                        type="checkbox"
                                                        checked={selectedMenuIds.includes(item.id)}
                                                        onChange={(event) => setSelectedMenuIds((current) =>
                                                          event.target.checked
                                                            ? [...current, item.id]
                                                            : current.filter((id) => id !== item.id))}
                                                        disabled={bulkApproving || approvingMenuId !== null || menuRejectSubmitting}
                                                        aria-label={`Select ${item.menuName}`}
                                                        className="h-4 w-4 accent-primary"
                                                      />
                                                    ) : null}
                                                  </td>
                                                  <td className="px-3 py-3 text-sm text-muted">
                                                    {itemIndex + 1}
                                                  </td>
                                                  <td className="px-3 py-3">
                                                    {item.group ?? '-'}
                                                  </td>
                                                  <td className="px-3 py-3">
                                                    <p className="truncate !whitespace-nowrap font-semibold text-foreground" title={item.menuName}>
                                                      {item.menuName}
                                                    </p>
                                                  </td>
                                                  <td className="px-3 py-3">
                                                    {item.portion}
                                                  </td>
                                                  <td className="px-3 py-3 font-medium">
                                                    {formatPrice(estimatedCost, item.costCalculationVersion === 2 ? 2 : 0)}
                                                  </td>
                                                  <td className="px-3 py-3 font-medium">
                                                    {formatFoodCostPercentage(
                                                      estimatedCost,
                                                      estimatedRevenue,
                                                    )}
                                                  </td>
                                                  <td className="px-3 py-3 font-medium">
                                                    {formatPrice(estimatedCostPerPax, item.costCalculationVersion === 2 ? 2 : 0)}
                                                  </td>
                                                  <td className="px-3 py-3">
                                                    <span
                                                      className={`rounded-full px-2 py-1 text-xs font-semibold ${
                                                        item.approvalStatus ===
                                                        'approved'
                                                          ? 'bg-primary-soft text-primary'
                                                          : item.approvalStatus ===
                                                              'rejected'
                                                            ? 'bg-danger/10 text-danger'
                                                            : 'bg-background text-muted'
                                                      }`}
                                                    >
                                                      {getApprovalStatusLabel(
                                                        item.approvalStatus,
                                                      )}
                                                    </span>
                                                  </td>
                                                  <td className="px-3 py-3">
                                                    {item.approvalStatus ===
                                                    'pending' ? (
                                                      <div className="flex flex-nowrap items-center gap-1.5">
                                                        <button
                                                          type="button"
                                                          onClick={() =>
                                                            handleMenuApproval(
                                                              item,
                                                            )
                                                          }
                                                          disabled={approvingMenuId !== null || bulkApproving || menuRejectSubmitting}
                                                          className="whitespace-nowrap rounded-md bg-primary px-2.5 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
                                                        >
                                                          {approvingMenuId === item.id ? 'Approving...' : 'Approve'}
                                                        </button>
                                                        <button
                                                          type="button"
                                                          onClick={() =>
                                                            openMenuRejectModal(
                                                              item,
                                                            )
                                                          }
                                                          disabled={approvingMenuId !== null || bulkApproving || menuRejectSubmitting}
                                                          className="whitespace-nowrap rounded-md border border-danger bg-white px-2.5 py-1.5 text-xs font-semibold text-danger hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-60"
                                                        >
                                                          Reject
                                                        </button>
                                                      </div>
                                                    ) : (
                                                      <span className="text-xs text-muted">
                                                        Reviewed
                                                      </span>
                                                    )}
                                                  </td>
                                                </tr>
                                              )
                                            })
                                          )}
                                        </tbody>
                                        <tfoot className="bg-[#ccd9ec]">
                                          <tr className="border-t-2 border-primary">
                                            <td
                                              colSpan={5}
                                              className="px-3 py-3 text-center text-xs font-bold uppercase tracking-[0.12em]"
                                            >
                                              Total
                                            </td>
                                            <td className="px-3 py-3 font-bold">
                                              {formatPrice(totalEstimatedCost, costDigits)}
                                            </td>
                                            <td className="px-3 py-3 font-bold">
                                              {foodCostPercentage === undefined
                                                ? '-'
                                                : `${foodCostPercentage.toFixed(2)}%`}
                                            </td>
                                            <td className="px-3 py-3 font-bold">
                                              {formatPrice(totalEstimatedCostPerPax, costDigits)}
                                            </td>
                                            <td colSpan={2} />
                                          </tr>
                                          {portionSummary.groups.length > 0 ? (
                                            <>
                                              <tr aria-hidden="true"><td colSpan={10} className="border-y border-primary bg-white">&nbsp;</td></tr>
                                              <tr className="border-y border-primary bg-primary text-xs font-bold uppercase tracking-[0.12em] text-white">
                                                <td colSpan={4} className="!bg-primary px-3 py-3 text-right">Menu Group Summary</td>
                                                <td className="px-3 py-3">Qty</td>
                                                <td colSpan={2} className="px-3 py-3">Selling Price/Pax</td>
                                                <td colSpan={2} className="px-3 py-3">Estimated Revenue</td>
                                                <td className="px-3 py-3">Cost Contribution (%)</td>
                                              </tr>
                                            </>
                                          ) : null}
                                          {portionSummary.groups.map((item) => {
                                            const groupCost = group.items.reduce((sum, menu) => {
                                              const estimatedCost = Number.isFinite(Number(menu.estimatedCost))
                                                ? Number(menu.estimatedCost)
                                                : Number.isFinite(Number(menu.cost))
                                                  ? Number(menu.cost)
                                                  : 0
                                              return (menu.group?.trim() || '-') === item.name
                                                ? sum + estimatedCost
                                                : sum
                                            }, 0)
                                            const groupSale = firstMenu?.groupSales?.find((sale) => sale.name === item.name)
                                            return <tr
                                              key={`group-portion-${item.name}`}
                                              className="border-t border-border"
                                            >
                                              <td className="px-3 py-3 text-right text-xs font-semibold uppercase tracking-[0.12em]" colSpan={4}>
                                                {item.name} Qty
                                              </td>
                                              <td className="px-3 py-3 font-semibold">
                                                {formatQuantity(item.portion)}
                                              </td>
                                              <td colSpan={2} className="px-3 py-3">{formatPrice(groupSale?.sellingPricePerPax)}</td>
                                              <td colSpan={2} className="px-3 py-3 font-semibold">{formatPrice(groupSale?.estimatedRevenue)}</td>
                                              <td className="px-3 py-3 font-semibold">{formatFoodCostPercentage(groupCost, estimatedRevenue)}</td>
                                            </tr>
                                          })}
                                          <tr className="border-t border-border">
                                            <td
                                              colSpan={4}
                                              className="px-3 py-3 text-right text-xs font-bold uppercase tracking-[0.12em]"
                                            >
                                              Total
                                            </td>
                                            <td className="px-3 py-3 font-bold">
                                              {formatQuantity(portionSummary.total)}
                                            </td>
                                            <td colSpan={2} />
                                            <td colSpan={2} className="px-3 py-3 font-bold">{formatPrice(firstMenu?.groupSales?.length ? firstMenu.groupSales.reduce((sum, sale) => sum + sale.estimatedRevenue, 0) : undefined)}</td>
                                            <td className="px-3 py-3 font-bold">{foodCostPercentage === undefined ? '-' : `${foodCostPercentage.toFixed(2)}%`}</td>
                                          </tr>
                                          <tr
                                            aria-hidden="true"
                                            className="border-y border-black"
                                          >
                                            <td
                                              colSpan={10}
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
                                              colSpan={5}
                                              className="px-3 py-3 text-center text-xs font-bold uppercase tracking-[0.12em]"
                                            >
                                              Selling Price/Pax
                                            </td>
                                            <td colSpan={5} className="px-3 py-3 font-bold">
                                              {formatPrice(sellingPricePerPax)}
                                            </td>
                                          </tr>
                                          <tr className="border-t border-border">
                                            <td
                                              colSpan={5}
                                              className="px-3 py-3 text-center text-xs font-bold uppercase tracking-[0.12em]"
                                            >
                                              Pax Calculation
                                            </td>
                                            <td colSpan={5} className="px-3 py-3 font-bold">
                                              {sellingQuantity ?? '-'}
                                            </td>
                                          </tr>
                                          </>) : null}
                                          <tr className="border-t border-border">
                                            <td
                                              colSpan={5}
                                              className="px-3 py-3 text-center text-xs font-bold uppercase tracking-[0.12em]"
                                            >
                                              Estimated Revenue
                                            </td>
                                            <td colSpan={5} className="px-3 py-3 font-bold">
                                              {formatPrice(estimatedRevenue)}
                                            </td>
                                          </tr>
                                          <tr className="border-t border-border">
                                            <td
                                              colSpan={5}
                                              className="px-3 py-3 text-center text-xs font-bold uppercase tracking-[0.12em]"
                                            >
                                              Food Cost Percentage
                                            </td>
                                            <td colSpan={5} className="px-3 py-3 font-bold">
                                              {foodCostPercentage === undefined
                                                ? '-'
                                                : `${foodCostPercentage.toFixed(2)}%`}
                                            </td>
                                          </tr>
                                          <tr className="border-t border-border">
                                            <td colSpan={5} />
                                            <td colSpan={5} className="px-3 py-3">
                                              <MenuProductionSalesActions group={group} onSaved={fetchPending} />
                                            </td>
                                          </tr>
                                        </tfoot>
                                      </table>
                                    </div>
                                    {group.missingRecipes.length > 0 ? (
                                      <p className="mt-3 text-xs text-danger">
                                        Recipe not found for:{' '}
                                        {group.missingRecipes.join(', ')}
                                      </p>
                                    ) : null}
                                  </section>

                                  <section>
                                    <h3 className="text-sm font-semibold text-foreground">
                                      Ingredient requirements per menu
                                    </h3>
                                    <div className="mt-3 space-y-4">
                                      {group.items.map((item) => (
                                        <article key={`ingredients-${item.id}`} className="overflow-hidden rounded-lg border border-black bg-white shadow-sm">
                                          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-slate-50 px-4 py-3">
                                            <div>
                                              <p className="text-sm font-semibold text-foreground">
                                                {item.menuName}
                                              </p>
                                              <p className="mt-1 text-xs text-muted">
                                                {item.recipeCode ?? '-'} ·{' '}
                                                {item.category} · {item.portion} pax ·{' '}
                                                {item.ingredients.length} ingredients
                                              </p>
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2">
                                              {item.approvalStatus === 'pending' ? (
                                                <>
                                                  <button
                                                    type="button"
                                                    onClick={() => handleMenuApproval(item)}
                                                    disabled={approvingMenuId !== null || bulkApproving || menuRejectSubmitting}
                                                    className="rounded-md bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
                                                  >
                                                    {approvingMenuId === item.id ? 'Approving...' : 'Approve'}
                                                  </button>
                                                  <button
                                                    type="button"
                                                    onClick={() => openMenuRejectModal(item)}
                                                    disabled={approvingMenuId !== null || bulkApproving || menuRejectSubmitting}
                                                    className="rounded-md border border-danger bg-white px-4 py-2 text-xs font-semibold text-danger hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-60"
                                                  >
                                                    Reject
                                                  </button>
                                                </>
                                              ) : (
                                                <span className="text-xs text-muted">
                                                  {getApprovalStatusLabel(item.approvalStatus)}
                                                </span>
                                              )}
                                            </div>
                                          </div>
                                          {menuApprovalError?.id === item.id ? (
                                            <p role="alert" className="border-b border-border px-4 py-2 text-xs text-danger">
                                              {menuApprovalError.message}
                                            </p>
                                          ) : null}
                                          <div className="overflow-x-auto">
                                            <table className="dm-table !w-full min-w-[1200px] !table-fixed text-sm [&_td]:!whitespace-normal [&_th]:!whitespace-normal">
                                              <colgroup>
                                                <col className="w-[5%]" />
                                                <col className="w-[10%]" />
                                                <col className="w-[24%]" />
                                                <col className="w-[8%]" />
                                                <col className="w-[7%]" />
                                                <col className="w-[8%]" />
                                                <col className="w-[8%]" />
                                                <col className="w-[14%]" />
                                                <col className="w-[8%]" />
                                                <col className="w-[8%]" />
                                              </colgroup>
                                              <thead className="bg-background">
                                              <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                                                <th className="px-3 py-3 font-semibold">No</th>
                                                <th className="px-3 py-3 font-semibold">
                                                  Product code
                                                </th>
                                                <th className="px-3 py-3 font-semibold">
                                                  Ingredient name
                                                </th>
                                                <th className="px-3 py-3 font-semibold">Prod QTY</th>
                                                <th className="px-3 py-3 font-semibold">Prod UOM</th>
                                                <th className="px-3 py-3 font-semibold">SR QTY</th>
                                                <th className="px-3 py-3 font-semibold">SR UOM</th>
                                                <th className="px-3 py-3 font-semibold">
                                                  Vendor
                                                </th>
                                                <th className="px-3 py-3 font-semibold">Price</th>
                                                <th className="px-3 py-3 font-semibold">
                                                  Ingredient Cost
                                                </th>
                                              </tr>
                                              </thead>
                                              <tbody>
                                              {item.ingredients.length === 0 ? (
                                                <tr className="border-t border-border">
                                                  <td
                                                    colSpan={10}
                                                    className="px-4 py-5 text-center text-muted"
                                                  >
                                                    No ingredients available.
                                                  </td>
                                                </tr>
                                              ) : (
                                                item.ingredients.map(
                                                  (ingredient, ingredientIndex) => (
                                                    <tr
                                                      key={`${item.id}-${ingredient.productCode}-${ingredientIndex}`}
                                                      className="border-t border-border"
                                                    >
                                                      <td className="px-3 py-3 text-muted">
                                                        {ingredientIndex + 1}
                                                      </td>
                                                      <td className="break-all px-3 py-3">
                                                        {ingredient.productCode || '-'}
                                                      </td>
                                                      <td className="break-words px-3 py-3 font-medium">
                                                        {ingredient.name || '-'}
                                                      </td>
                                                      <td className="px-3 py-3">
                                                        {ingredient.prodQty != null && Number.isFinite(ingredient.prodQty) ? formatQuantity(ingredient.prodQty) : ''}
                                                      </td>
                                                      <td className="break-words px-3 py-3">
                                                        {ingredient.prodUomCode ? formatUnitLabel(ingredient.prodUomCode) : ''}
                                                      </td>
                                                      <td className="px-3 py-3">
                                                        {formatQuantity(ingredient.qty)}
                                                      </td>
                                                      <td className="break-words px-3 py-3">
                                                        {formatUnitLabel(
                                                          ingredient.unitOfMeasures,
                                                        )}
                                                      </td>
                                                      <td className="break-words px-3 py-3">
                                                        {ingredient.vendor ?? '-'}
                                                      </td>
                                                      <td className="break-words px-3 py-3 font-medium">
                                                        {formatPrice(ingredient.price, item.costCalculationVersion === 2 ? 2 : 0)}
                                                      </td>
                                                      <td className="break-words px-3 py-3 font-medium">
                                                        {formatPrice(ingredient.ingredientCost, item.costCalculationVersion === 2 ? 2 : 0)}
                                                      </td>
                                                    </tr>
                                                  ),
                                                )
                                              )}
                                              </tbody>
                                            </table>
                                          </div>
                                        </article>
                                      ))}
                                    </div>
                                  </section>

                                  <section>
                                    <h3 className="text-sm font-semibold text-foreground">
                                      Ingredient summary
                                    </h3>
                                    <div className="mt-3 overflow-x-auto rounded-md border border-border bg-white">
                                      <table className="dm-table !w-full !min-w-[1280px] !table-fixed text-sm [&_td]:!whitespace-normal [&_th]:!whitespace-normal">
                                        <colgroup>
                                          <col className="w-[5%]" />
                                          <col className="w-[11%]" />
                                          <col className="w-[19%]" />
                                          <col className="w-[7%]" />
                                          <col className="w-[7%]" />
                                          <col className="w-[14%]" />
                                          <col className="w-[10%]" />
                                          <col className="w-[11%]" />
                                          <col className="w-[184px]" />
                                        </colgroup>
                                        <thead className="bg-background">
                                          <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                                            <th className="px-3 py-3 font-semibold">No</th>
                                            <th className="px-3 py-3 font-semibold">
                                              Product code
                                            </th>
                                            <th className="px-3 py-3 font-semibold">
                                              Ingredient name
                                            </th>
                                            <th className="px-3 py-3 font-semibold">Qty</th>
                                            <th className="px-3 py-3 font-semibold">Unit</th>
                                            <th className="px-3 py-3 font-semibold">
                                              Vendor
                                            </th>
                                            <th className="px-3 py-3 font-semibold">Price</th>
                                            <th className="px-3 py-3 font-semibold">
                                              Ingredient Cost
                                            </th><th className="px-3 py-3 font-semibold">Action</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {summaryItems.length === 0 ? (
                                            <tr className="border-t border-border">
                                              <td
                                                colSpan={9}
                                                className="px-4 py-6 text-center text-muted"
                                              >
                                                No ingredients available to calculate.
                                              </td>
                                            </tr>
                                          ) : (
                                            summaryItems.map((item, itemIndex) => (
                                              <IngredientSummaryAction key={`${item.productCode}-${item.unitOfMeasures}-${itemIndex}`} ingredient={item} accessToken={accessToken} onSaved={fetchPending} formatQuantity={formatQuantity}>
                                                {({ quantityCell, actionCell }) => (
                                                  <tr
                                                    className="border-t border-border"
                                                  >
                                                    <td className="px-3 py-3 text-muted">
                                                      {itemIndex + 1}
                                                    </td>
                                                    <td className="break-all px-3 py-3">
                                                      {item.productCode}
                                                    </td>
                                                    <td className="break-words px-3 py-3 font-medium">
                                                      {item.name}
                                                    </td>
                                                    {quantityCell}
                                                    <td className="break-words px-3 py-3">
                                                      {formatUnitLabel(item.unitOfMeasures)}
                                                    </td>
                                                    <td className="break-words px-3 py-3">
                                                      {item.vendor ?? '-'}
                                                    </td>
                                                    <td className="break-words px-3 py-3 font-medium">
                                                      {formatPrice(item.price, costDigits)}
                                                    </td>
                                                    <td className="break-words px-3 py-3 font-medium">
                                                      {formatPrice(item.ingredientCost, costDigits)}
                                                    </td>
                                                    {actionCell}
                                                  </tr>
                                                )}
                                              </IngredientSummaryAction>
                                            ))
                                          )}
                                        </tbody>
                                      </table>
                                    </div>
                                  </section>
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
        )}
      </div>
      </div>
    </div>
  )
}

export default UnitManagerPage
