import PageHeading from '../components/PageHeading'
import RecipeImportTemplateDownload from '../components/RecipeImportTemplateDownload'
import RecipeImportForm from '../components/RecipeImportForm'
import RecipeImportSummary, { type RecipeImportSummaryResult } from '../components/RecipeImportSummary'
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import TablePagination from '../components/TablePagination'
import RecipeSalesRecommendation from '../components/RecipeSalesRecommendation'
import ActionButton from '../components/ActionButton'
import {
  useChefData,
  type RawMaterial,
  type RecipeIngredient,
} from '../lib/chef-data'
import { apiFetch } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useCorporateSite } from '../lib/corporate-site'
import { formatQuantity, roundQuantity } from '../lib/quantity'
import {
  formatRecipeVersion,
  getRecipeVersion,
} from '../lib/recipe-version'
import { formatUnitLabel } from '../lib/unit-of-measures'
import { syncSharedCosts } from '../lib/sync-shared-costs'

const INGREDIENT_ROWS_PER_PAGE = 30
const isPositiveNumber = (value: string | number | undefined) =>
  Number.isFinite(Number(value)) && Number(value) > 0

const formatPrice = (value?: number) => {
  if (value === undefined || !Number.isFinite(value)) return '-'
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value)
}

type RecipeForm = {
  cookingMethod: string[]
  targetFoodCostPercentage: string
  name: string
  category: string
  description: string
  portionSize: string
}

type IngredientRow = {
  id: string
  ingredientType: '' | 'IT' | 'NMP'
  productCode: string
  name: string
  unitOfMeasures: string
  qty: string
  prodUomCode: string
  srQty: string
  srQtyManual: boolean
  priceUom?: number
  vendor?: string
  baseUnitOfMeasures?: string
  conversionFactor?: number
}

type VendorPriceOption = {
  vendor: string
  unitOfMeasures: string
  price?: number
  priceSourceSite?: string
  priceSourceSiteName?: string
}

type VendorPriceState = {
  loading: boolean
  options: VendorPriceOption[]
  error?: string
}

const getVendorProductKey = (site: string | undefined, productCode: string) =>
  JSON.stringify([site?.trim().toLowerCase() ?? '', productCode.trim().toLowerCase()])

type UnitOfMeasureApi = {
  id?: string
  _id?: string
  code?: string
  name?: string
  isActive?: boolean
}

type UnitConversionApi = {
  id?: string
  _id?: string
  prodUomCode?: string
  srUomCode?: string
  conversionId?: string
  multiplier?: number
  isActive?: boolean
}

type UnitOfMeasureOption = {
  id: string
  code: string
  name: string
}

type PaginatedApiResponse<T> = {
  items?: T[]
  total?: number
  totalPages?: number
}

type UnitConversion = {
  id: string
  prodUomCode: string
  srUomCode: string
  conversionId: string
  multiplier: number
}

type CategoryApi = {
  id?: string
  _id?: string
  name?: string
  isActive?: boolean
}

export type BaseRecipe = {
  updatedAt?: string
  cookingMethod?: string[]
  importIssues?: string[]
  targetFoodCostPercentage?: number
  id?: string
  sourceRecipeId?: string
  recipeCode?: string
  version?: number
  name: string
  category: string
  description?: string
  portionSize?: number
  site?: string
  approvalStatus?: 'pending' | 'approved' | 'rejected'
  isDraft?: boolean
  rejectionReason?: string
  reviewedBy?: string
  reviewedByName?: string
  reviewedByEmail?: string
  approvalHistory?: Array<{
    rejectionReason: string
    rejectedByName?: string
    rejectedAt?: string
    resubmissionFeedback?: string
    resubmittedByName?: string
    resubmittedAt?: string
  }>
  ingredients?: RecipeIngredient[]
}

const createIngredientRow = (
  values: Partial<IngredientRow> = {},
): IngredientRow => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  ingredientType: values.ingredientType ?? '',
  productCode: values.productCode ?? '',
  name: values.name ?? '',
  unitOfMeasures: values.unitOfMeasures ?? '',
  qty: values.qty ?? '',
  prodUomCode: values.prodUomCode ?? '',
  srQty: values.srQty ?? '',
  srQtyManual: values.srQtyManual ?? false,
  priceUom: values.priceUom,
  vendor: values.vendor,
  baseUnitOfMeasures: values.baseUnitOfMeasures,
  conversionFactor: values.conversionFactor,
})

const initialRecipeForm: RecipeForm = {
  cookingMethod: [''],
  targetFoodCostPercentage: '',
  name: '',
  category: '',
  description: '',
  portionSize: '1',
}

type ChefCreateMenuProps = {
  embedded?: boolean
  showHeading?: boolean
  baseRecipe?: BaseRecipe
  enableIngredientUomConversion?: boolean
  lockSrUomToRawMaterial?: boolean
  showImport?: boolean
  onClose?: () => void
  onSaved?: () => void
  onReject?: () => void
}

const ChefCreateMenu = ({
  embedded = false,
  showHeading = true,
  baseRecipe: baseRecipeProp,
  enableIngredientUomConversion = false,
  lockSrUomToRawMaterial = false,
  showImport = true,
  onClose,
  onSaved,
  onReject,
}: ChefCreateMenuProps) => {
  const location = useLocation()
  const navigate = useNavigate()
  const {
    createRecipe,
    updateRecipe,
    submitRecipeDraft,
    resubmitRecipe,
    importRecipesFromExcel,
    searchRawMaterials,
    searchRawMaterialsPage,
  } = useChefData()
  const { accessToken, user } = useAuth()

  const baseRecipe =
    baseRecipeProp ??
    (location.state as { baseRecipe?: BaseRecipe } | null)?.baseRecipe
  const editingRecipeId = baseRecipe?.id ?? ''
  const isEditMode = Boolean(editingRecipeId)
  const isDraftRecipe = isEditMode && baseRecipe?.isDraft === true
  const isCreateFromRecipe = Boolean(baseRecipe?.sourceRecipeId && !isEditMode)
  const isCreateFromTemplate = Boolean(
    baseRecipe && !isEditMode && !baseRecipe.sourceRecipeId,
  )
  const baseRecipeVersion = getRecipeVersion(baseRecipe?.version)
  const isCorporateChef = user?.role === 'corporate-chef'
  const corporateSettings = useCorporateSite(isCorporateChef)
  const isCorporateSite = corporateSettings.context?.corporateSite === true
  const isChef = user?.role === 'chef'
  const isSuperadmin = user?.role === 'superadmin'
  const canChoosePriceSite = isSuperadmin && isEditMode && !isDraftRecipe
  const useVendorPrices = isChef || isCorporateChef || isSuperadmin
  const showIngredientCostColumns = useVendorPrices
  const recipeDraftsPath = user?.role === 'superadmin' ? '/superadmin/recipe-drafts' : isCorporateChef
    ? '/corporate-chef/recipe-drafts'
    : '/chef/recipe-drafts'
  const recipeDataPath = user?.role === 'superadmin' ? '/superadmin/menu-management' : isCorporateChef
    ? '/corporate-chef/recipe-data'
    : '/chef/menu-bank'
  const [superadminSites, setSuperadminSites] = useState<Array<{ code: string; name: string }>>([])
  const [siteOptionsError, setSiteOptionsError] = useState('')
  useEffect(() => {
    if (!isSuperadmin || !accessToken) return
    let active = true
    apiFetch<{ items: Array<{ code: string; name: string }> }>('/superadmin/sites?limit=200', undefined, accessToken)
      .then((data) => { if (active) { setSuperadminSites(data.items); setSiteOptionsError('') } })
      .catch((error: unknown) => { if (active) setSiteOptionsError(error instanceof Error ? error.message : 'Failed to load sites.') })
    return () => { active = false }
  }, [isSuperadmin, accessToken])
  const assignedSiteOptions = isSuperadmin ? superadminSites : Array.from(
    new Map(
      [...(user?.site ? [user.site] : []), ...(user?.sites ?? [])].map(
        (code) => [
          code.toLowerCase(),
          {
            code,
            name:
              user?.siteOptions?.find(
                (site) => site.code.toLowerCase() === code.toLowerCase(),
              )?.name ?? code,
          },
        ],
      ),
    ).values(),
  )
  const [chosenSite, setSelectedSite] = useState(baseRecipe?.site ?? (isChef ? user?.site : '') ?? '')
  const selectedSite = isCorporateSite
    ? isEditMode ? baseRecipe?.site ?? corporateSettings.context?.site ?? '' : corporateSettings.context?.site ?? ''
    : chosenSite
  const [priceSourceSite, setPriceSourceSite] = useState(
    baseRecipe?.ingredients?.find((ingredient) => ingredient.priceSourceSite)?.priceSourceSite ?? baseRecipe?.site ?? '',
  )
  const rawMaterialSite = canChoosePriceSite ? priceSourceSite : isCorporateChef || isSuperadmin ? selectedSite : user?.site
  const [currentApprovalStatus, setCurrentApprovalStatus] = useState(
    baseRecipe?.approvalStatus,
  )
  const [resubmitFeedback, setResubmitFeedback] = useState('')
  const [resubmitModalOpen, setResubmitModalOpen] = useState(false)
  const [approving, setApproving] = useState(false)
  const [recipeForm, setRecipeForm] = useState<RecipeForm>(initialRecipeForm)
  const [targetFoodCostRequired, setTargetFoodCostRequired] = useState(true)
  const [recipeSettingsLoading, setRecipeSettingsLoading] = useState(true)
  const [recipeSettingsError, setRecipeSettingsError] = useState('')

  useEffect(() => {
    if (!accessToken) return
    let active = true
    apiFetch<{ targetFoodCostRequired: boolean }>('/recipes/settings', undefined, accessToken)
      .then((settings) => {
        if (active) {
          setTargetFoodCostRequired(settings.targetFoodCostRequired)
          setRecipeSettingsError('')
        }
      })
      .catch((reason: unknown) => {
        if (active) setRecipeSettingsError(reason instanceof Error ? reason.message : 'Failed to load recipe settings.')
      })
      .finally(() => { if (active) setRecipeSettingsLoading(false) })
    return () => { active = false }
  }, [accessToken])
  const [ingredientRows, setIngredientRows] = useState<IngredientRow[]>([
    createIngredientRow(),
  ])

  const [rawMaterialOptions, setRawMaterialOptions] = useState<RawMaterial[]>([])
  const [nextRawMaterialPage, setNextRawMaterialPage] = useState<number | null>(null)
  const [loadingMoreRawMaterials, setLoadingMoreRawMaterials] = useState(false)
  const [rawMaterialsLoading, setRawMaterialsLoading] = useState(false)
  const [rawMaterialsError, setRawMaterialsError] = useState('')
  const rawMaterialCacheRef = useRef<Map<string, RawMaterial>>(new Map())
  const [, setRawMaterialCacheVersion] = useState(0)
  const [vendorPrices, setVendorPrices] = useState<Record<string, VendorPriceState>>({})
  const vendorProductCodes = JSON.stringify(Array.from(new Set(
    ingredientRows.filter((row) => row.ingredientType === 'IT')
      .map((row) => row.productCode.trim().toLowerCase()).filter(Boolean),
  )).sort())
  const recipeRawMaterialCodes = JSON.stringify(Array.from(new Set(
    ingredientRows.filter((row) => row.ingredientType === 'IT')
      .map((row) => row.productCode.trim()).filter(Boolean),
  )).sort())
  const [uomOptions, setUomOptions] = useState<UnitOfMeasureOption[]>([])
  const [srUomOptions, setSrUomOptions] = useState<string[]>([])
  const [unitConversions, setUnitConversions] = useState<UnitConversion[]>([])
  const [submitError, setSubmitError] = useState('')
  const [submitMessage, setSubmitMessage] = useState('')
  const [syncCostLoading, setSyncCostLoading] = useState(false)
  const [syncCostStatus, setSyncCostStatus] = useState<{ error: boolean; message: string } | null>(null)
  const [categoryOptions, setCategoryOptions] = useState<string[]>([])
  const [categoriesLoading, setCategoriesLoading] = useState(false)
  const [categoriesError, setCategoriesError] = useState('')
  const [ingredientPage, setIngredientPage] = useState(1)
  const [activeIngredientDropdownId, setActiveIngredientDropdownId] = useState<string | null>(null)
  const ingredientInputRef = useRef<HTMLInputElement | null>(null)
  const ingredientDropdownRef = useRef<HTMLDivElement | null>(null)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [importError, setImportError] = useState('')
  const [importResult, setImportResult] = useState<RecipeImportSummaryResult | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importing, setImporting] = useState(false)

  const searchTimeoutRef = useRef<number | null>(null)
  const searchRequestRef = useRef(0)
  const nameSearchRef = useRef<{ query: string; pending: boolean } | null>(null)
  const isMountedRef = useRef(true)
  const initialDraftInputs = useRef<string>('')
  const draftRevision = useRef<string | undefined>(undefined)
  const baseRecipeRef = useRef<BaseRecipe | null>(null)

  const handleSyncCost = async () => {
    if (!isSuperadmin || !accessToken) {
      setVendorPrices({})
      return
    }
    setSyncCostLoading(true)
    setSyncCostStatus(null)
    try {
      const result = await syncSharedCosts(accessToken)
      setVendorPrices({})
      setSyncCostStatus({ error: false, message: `Costs updated for ${result.updatedRecipes} recipes and ${result.updatedDrafts} production drafts across all roles.` })
    } catch (reason) {
      setSyncCostStatus({ error: true, message: reason instanceof Error ? reason.message : 'Failed to sync costs.' })
    } finally {
      setSyncCostLoading(false)
    }
  }

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      if (searchTimeoutRef.current !== null) {
        window.clearTimeout(searchTimeoutRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!baseRecipe || baseRecipeRef.current === baseRecipe) return
    baseRecipeRef.current = baseRecipe
    setCurrentApprovalStatus(baseRecipe.approvalStatus)
    setSelectedSite(baseRecipe.site ?? '')
    setPriceSourceSite(baseRecipe.ingredients?.find((ingredient) => ingredient.priceSourceSite)?.priceSourceSite ?? baseRecipe.site ?? '')

    const portionSize =
      Number.isFinite(baseRecipe.portionSize) && (baseRecipe.portionSize ?? 0) > 0
        ? String(baseRecipe.portionSize)
        : '1'

    const loadedForm = {
      targetFoodCostPercentage: baseRecipe.targetFoodCostPercentage != null
        ? String(baseRecipe.targetFoodCostPercentage) : '',
      name: baseRecipe.name ?? '',
      category: baseRecipe.category ?? '',
      description: baseRecipe.description ?? '',
      cookingMethod: baseRecipe.cookingMethod?.length ? [...baseRecipe.cookingMethod] : [''],
      portionSize,
    }
    setRecipeForm(loadedForm)

    const baseIngredients = Array.isArray(baseRecipe.ingredients)
      ? baseRecipe.ingredients
      : []
    const loadedRows = baseIngredients.length
        ? baseIngredients.map((ingredient) =>
            createIngredientRow({
              ingredientType: ingredient.ingredientType ?? '',
              productCode: ingredient.productCode ?? '',
              name: ingredient.name ?? '',
              unitOfMeasures: ingredient.unitOfMeasures ?? '',
              qty:
                enableIngredientUomConversion &&
                Number.isFinite(ingredient.prodQty)
                  ? String(ingredient.prodQty)
                  : Number.isFinite(ingredient.qty)
                    ? String(ingredient.qty)
                    : '',
              prodUomCode:
                ingredient.prodUomCode ??
                ingredient.srUomCode ??
                ingredient.unitOfMeasures ??
                '',
              srQty:
                Number.isFinite(ingredient.srQty)
                  ? String(ingredient.srQty)
                  : '',
              srQtyManual: ingredient.srQtyManual ?? false,
              vendor: ingredient.vendor,
              priceUom: !isEditMode && ingredient.ingredientType !== 'NMP' ? undefined : ingredient.priceUom ?? (
                ingredient.foodCost !== undefined && ingredient.qty > 0
                  ? ingredient.foodCost / ingredient.qty
                  : undefined
              ),
            }),
          )
        : [createIngredientRow()]
    setIngredientRows(loadedRows)
    initialDraftInputs.current = JSON.stringify([loadedForm, loadedRows])
    draftRevision.current = baseRecipe.updatedAt
    setIngredientPage(1)
    setResubmitFeedback('')
    setResubmitModalOpen(false)
    setSubmitError('')
    setSubmitMessage('')
  }, [baseRecipe, enableIngredientUomConversion, isEditMode])

  useEffect(() => {
    if (!accessToken) return

    let cancelled = false
    const fetchCategories = async () => {
      setCategoriesLoading(true)
      setCategoriesError('')
      try {
        const allCategories: CategoryApi[] = []
        const limit = 100
        let page = 1
        let total = 0

        do {
          const params = new URLSearchParams()
          params.set('page', String(page))
          params.set('limit', String(limit))
          params.set('isActive', 'true')

          const data = await apiFetch<{
            items?: CategoryApi[]
            total?: number
          }>(`/categories?${params.toString()}`, undefined, accessToken)

          const items = data.items ?? []
          allCategories.push(...items)
          total = data.total ?? allCategories.length
          if (items.length < limit) break
          page += 1
        } while (allCategories.length < total)

        if (cancelled) return
        const nextCategories = allCategories
          .map((category) => category.name?.trim() ?? '')
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b))
        setCategoryOptions(nextCategories)
      } catch {
        if (cancelled) return
        setCategoryOptions([])
        setCategoriesError('Unable to load categories.')
      } finally {
        if (!cancelled) setCategoriesLoading(false)
      }
    }

    fetchCategories().catch(() => null)

    return () => {
      cancelled = true
    }
  }, [accessToken])

  useEffect(() => {
    if (!enableIngredientUomConversion || !accessToken) {
      setUomOptions([])
      setSrUomOptions([])
      setUnitConversions([])
      return
    }

    let cancelled = false
    const fetchAllPages = async <T,>(path: string) => {
      const items: T[] = []
      const limit = 100
      let page = 1
      let total = 0

      do {
        const separator = path.includes('?') ? '&' : '?'
        const data = await apiFetch<PaginatedApiResponse<T>>(
          `${path}${separator}page=${page}&limit=${limit}`,
          undefined,
          accessToken,
        )
        const pageItems = data.items ?? []
        items.push(...pageItems)
        total = data.total ?? items.length
        if (pageItems.length < limit) break
        page += 1
      } while (items.length < total)

      return items
    }

    const fetchUomData = async () => {
      const [unitsResult, srUnitsResult, conversionsResult] =
        await Promise.allSettled([
          fetchAllPages<UnitOfMeasureApi>(
            '/unit-of-measures?isActive=true',
          ),
          apiFetch<string[]>(
            '/raw-materials/unit-options',
            undefined,
            accessToken,
          ),
          fetchAllPages<UnitConversionApi>(
            '/unit-of-measures/conversions?isActive=true',
          ),
        ])
      if (cancelled) return

      if (unitsResult.status === 'fulfilled') {
        setUomOptions(
          unitsResult.value
            .map((item) => ({
              id: item.id ?? item._id ?? item.code ?? '',
              code: item.code ?? '',
              name: item.name ?? '',
            }))
            .filter((item) => item.id && item.code),
        )
      } else {
        setUomOptions([])
      }

      if (srUnitsResult.status === 'fulfilled') {
        setSrUomOptions(srUnitsResult.value.filter(Boolean))
      } else {
        setSrUomOptions([])
      }

      if (conversionsResult.status === 'fulfilled') {
        setUnitConversions(
          conversionsResult.value
            .map((item) => ({
              id: item.id ?? item._id ?? item.conversionId ?? '',
              prodUomCode: item.prodUomCode ?? '',
              srUomCode: item.srUomCode ?? '',
              conversionId: item.conversionId ?? '',
              multiplier: item.multiplier ?? 0,
            }))
            .filter(
              (item) =>
                item.id &&
                item.prodUomCode &&
                item.srUomCode &&
                item.conversionId &&
                item.multiplier > 0,
            ),
        )
      } else {
        setUnitConversions([])
      }
    }

    fetchUomData().catch(() => null)

    return () => {
      cancelled = true
    }
  }, [accessToken, enableIngredientUomConversion, lockSrUomToRawMaterial])

  const cacheRawMaterials = useCallback((items: RawMaterial[]) => {
    items.forEach((item) => {
      const keys = [
        item.productCode
          ? `code:${item.productCode.trim().toLowerCase()}`
          : '',
        item.name ? `name:${item.name.trim().toLowerCase()}` : '',
      ].filter(Boolean)
      keys.forEach((key) => {
        rawMaterialCacheRef.current.set(key, item)
      })
    })
  }, [])

  useEffect(() => {
    const requestId = ++searchRequestRef.current
    if (searchTimeoutRef.current !== null) window.clearTimeout(searchTimeoutRef.current)
    ingredientInputRef.current = null
    setActiveIngredientDropdownId(null)
    nameSearchRef.current = null
    setNextRawMaterialPage(null)
    setLoadingMoreRawMaterials(false)
    setRawMaterialOptions([])
    if ((isCorporateChef || isSuperadmin) && !rawMaterialSite) {
      setRawMaterialOptions([])
      setRawMaterialsLoading(false)
      setRawMaterialsError('Select a site first.')
      return
    }
    setRawMaterialsLoading(true)
    setRawMaterialsError('')
    searchRawMaterials('', 10, rawMaterialSite)
      .then((results) => {
        if (!isMountedRef.current || searchRequestRef.current !== requestId) {
          return
        }
        cacheRawMaterials(results)
        setRawMaterialOptions(results.sort((a, b) => Number(Boolean(b.hasPrice)) - Number(Boolean(a.hasPrice))))
        setRawMaterialsLoading(false)
      })
      .catch((error: unknown) => {
        if (!isMountedRef.current || searchRequestRef.current !== requestId) {
          return
        }
        setRawMaterialOptions([])
        setRawMaterialsLoading(false)
        setRawMaterialsError(error instanceof Error ? error.message : 'Failed to load raw materials.')
      })
  }, [
    cacheRawMaterials,
    isCorporateChef,
    isSuperadmin,
    rawMaterialSite,
    searchRawMaterials,
    selectedSite,
  ])

  useEffect(() => {
    if (!useVendorPrices || !accessToken || !rawMaterialSite) return
    const productCodes: string[] = JSON.parse(vendorProductCodes)
    productCodes.forEach((productCode) => {
      const key = getVendorProductKey(rawMaterialSite, productCode)
      if (vendorPrices[key]) return
      setVendorPrices((current) => ({ ...current, [key]: { loading: true, options: [] } }))
      const params = new URLSearchParams()
      if (!isCorporateChef) params.set('ownSiteOnly', 'true')
      if (rawMaterialSite) params.set('site', rawMaterialSite)
      apiFetch<VendorPriceOption[]>(
        `/raw-materials/${encodeURIComponent(productCode)}/vendor-prices?${params.toString()}`,
        undefined,
        accessToken,
      ).then((items) => {
        if (!isMountedRef.current) return
        const options = items.filter((item) => item.unitOfMeasures?.trim())
          .map((item) => ({
            vendor: item.vendor?.trim() ?? '',
            unitOfMeasures: item.unitOfMeasures.trim(),
            price: item.price != null && Number.isFinite(Number(item.price)) && Number(item.price) >= 0
              ? Number(item.price) : undefined,
            priceSourceSite: item.priceSourceSite,
            priceSourceSiteName: item.priceSourceSiteName,
          }))
          .sort((a, b) => a.vendor.localeCompare(b.vendor))
        setVendorPrices((current) => ({ ...current, [key]: { loading: false, options } }))
      }).catch((error: unknown) => {
        if (!isMountedRef.current) return
        setVendorPrices((current) => ({ ...current, [key]: {
          loading: false, options: [],
          error: error instanceof Error ? error.message : 'Failed to load vendors.',
        } }))
      })
    })
  }, [accessToken, isCorporateChef, useVendorPrices, rawMaterialSite, vendorPrices, vendorProductCodes])

  useEffect(() => {
    const nextTotalPages = Math.max(
      1,
      Math.ceil(ingredientRows.length / INGREDIENT_ROWS_PER_PAGE),
    )
    setIngredientPage((prev) => Math.min(prev, nextTotalPages))
  }, [ingredientRows.length])

  const normalizeValue = (value: string) => value.trim().toLowerCase()
  const normalizeUomCode = (value: string) => value.trim().toUpperCase()
  const getVendorOptions = (row: IngredientRow) =>
    (vendorPrices[getVendorProductKey(rawMaterialSite, row.productCode)]?.options ?? [])
      .filter((option) => normalizeUomCode(option.unitOfMeasures) === normalizeUomCode(row.unitOfMeasures))
  const getSelectedVendor = (row: IngredientRow) => {
    const options = getVendorOptions(row)
    if (row.vendor) {
      const selected = options.find((option) => normalizeValue(option.vendor) === normalizeValue(row.vendor ?? ''))
      if (selected) return selected
    }
    return options.reduce<VendorPriceOption | undefined>((selected, option) =>
      !selected || (option.price ?? -1) > (selected.price ?? -1) ? option : selected,
    undefined)
  }
  const requiresManualPrice = (row: IngredientRow) =>
    row.ingredientType === 'NMP' ||
    (row.ingredientType === 'IT' && !(Number(getSelectedVendor(row)?.price) > 0))
  const getIngredientPrice = (row: IngredientRow) =>
    requiresManualPrice(row) ? row.priceUom ?? 0
      : useVendorPrices && row.ingredientType === 'IT'
        ? getSelectedVendor(row)?.price : row.priceUom
  const findUnitConversion = (prodUomCode: string, srUomCode: string) => {
    const prod = normalizeUomCode(prodUomCode)
    const sr = normalizeUomCode(srUomCode)
    return unitConversions.find(
      (item) =>
        normalizeUomCode(item.prodUomCode) === prod &&
        normalizeUomCode(item.srUomCode) === sr,
    )
  }
  const findRawMaterialForRow = (row: IngredientRow) => {
    const codeKey = row.productCode.trim()
      ? `code:${normalizeValue(row.productCode)}`
      : ''
    const nameKey = row.name.trim() ? `name:${normalizeValue(row.name)}` : ''
    const byCode = codeKey
      ? rawMaterialCacheRef.current.get(codeKey) ??
        findRawMaterialByCode(row.productCode)
      : undefined
    if (byCode) return byCode
    return nameKey
      ? rawMaterialCacheRef.current.get(nameKey) ?? findRawMaterialByName(row.name)
      : undefined
  }
  const calculateSpecificSrQty = (row: IngredientRow, prodQty: number) => {
    const matchedRawMaterial = findRawMaterialForRow(row)
    const prodUomCode = normalizeUomCode(row.prodUomCode)
    const srUomCode = normalizeUomCode(row.unitOfMeasures)
    const rawMaterialSrUomCode = normalizeUomCode(
      matchedRawMaterial?.unitOfMeasures ?? '',
    )
    const matchingRule = matchedRawMaterial?.specificConversions?.find(
      (rule) =>
        normalizeUomCode(rule.prodUomCode) === prodUomCode &&
        normalizeUomCode(rule.srUomCode) === srUomCode,
    )
    const baseUomCode = normalizeUomCode(
      row.baseUnitOfMeasures ?? matchedRawMaterial?.baseUnitOfMeasures ?? '',
    )
    const legacyMatches =
      baseUomCode === prodUomCode &&
      (!rawMaterialSrUomCode || srUomCode === rawMaterialSrUomCode)
    const conversionFactor = Number(
      matchingRule?.conversionFactor ??
        (legacyMatches
          ? (row.conversionFactor ?? matchedRawMaterial?.conversionFactor)
          : undefined),
    )

    if (
      !prodUomCode ||
      !srUomCode ||
      !Number.isFinite(conversionFactor) ||
      conversionFactor <= 0
    ) {
      return null
    }

    return {
      conversion: {
        id: `specific-${row.productCode}`,
        prodUomCode,
        srUomCode,
        conversionId: `${prodUomCode} To ${srUomCode}`,
        multiplier: 1 / conversionFactor,
      },
      srQty: roundQuantity(prodQty / conversionFactor),
    }
  }
  const calculateSrQty = (row: IngredientRow) => {
    const prodQty = Number(row.qty)
    const srUomCode = row.unitOfMeasures.trim()
    if (
      !enableIngredientUomConversion ||
      !Number.isFinite(prodQty) ||
      prodQty <= 0 ||
      !row.prodUomCode ||
      !srUomCode
    ) {
      return null
    }

    if (normalizeUomCode(row.prodUomCode) === normalizeUomCode(srUomCode)) {
      return {
        conversion: {
          id: `identity-${normalizeUomCode(row.prodUomCode)}`,
          prodUomCode: normalizeUomCode(row.prodUomCode),
          srUomCode: normalizeUomCode(srUomCode),
          conversionId: `${normalizeUomCode(row.prodUomCode)} To ${normalizeUomCode(srUomCode)}`,
          multiplier: 1,
        },
        srQty: roundQuantity(prodQty),
      }
    }

    const specificConversion = calculateSpecificSrQty(row, prodQty)
    if (specificConversion) return specificConversion

    const conversion = findUnitConversion(row.prodUomCode, srUomCode)
    if (!conversion) return null
    return {
      conversion,
      srQty: roundQuantity(prodQty * conversion.multiplier),
    }
  }
  const findRawMaterialByCode = (value: string) => {
    const normalized = normalizeValue(value)
    return rawMaterialOptions.find(
      (item) => normalizeValue(item.productCode) === normalized,
    )
  }
  const findRawMaterialByName = (value: string) => {
    const normalized = normalizeValue(value)
    return rawMaterialOptions.find(
      (item) => normalizeValue(item.name) === normalized,
    )
  }
  const applyRawMaterialToRow = (
    row: IngredientRow,
    matched: RawMaterial,
  ): IngredientRow => {
    const srUomChanged =
      normalizeUomCode(row.unitOfMeasures) !==
      normalizeUomCode(matched.unitOfMeasures)

    return {
      ...row,
      productCode: matched.productCode,
      name: matched.name,
      unitOfMeasures: matched.unitOfMeasures,
      priceUom: (
        normalizeValue(row.productCode) === normalizeValue(matched.productCode)
          ? row.priceUom
          : undefined
      ),
      vendor: normalizeValue(row.productCode) === normalizeValue(matched.productCode)
        ? row.vendor : undefined,
      ...(srUomChanged ? { srQty: '', srQtyManual: false } : {}),
      baseUnitOfMeasures: matched.baseUnitOfMeasures,
      conversionFactor: matched.conversionFactor,
    }
  }

  const resolveRawMaterialByProductCode = useCallback(async (productCode: string) => {
    const normalizedCode = normalizeValue(productCode)
    if (!normalizedCode) return undefined

    const cached = rawMaterialCacheRef.current.get(`code:${normalizedCode}`)
    if (cached) return cached

    try {
      const results = await searchRawMaterials(productCode, 40, rawMaterialSite)
      cacheRawMaterials(results)
      return results.find(
        (item) => normalizeValue(item.productCode) === normalizedCode,
      )
    } catch {
      return undefined
    }
  }, [cacheRawMaterials, rawMaterialSite, searchRawMaterials])

  useEffect(() => {
    if (!enableIngredientUomConversion || !accessToken) return
    if ((isCorporateChef || isSuperadmin) && !rawMaterialSite) return

    let cancelled = false
    const productCodes: string[] = JSON.parse(recipeRawMaterialCodes)
    const missingCodes = productCodes.filter(
      (productCode) =>
        !rawMaterialCacheRef.current.has(
          `code:${normalizeValue(productCode)}`,
        ),
    )
    if (!missingCodes.length) return

    Promise.all(missingCodes.map(resolveRawMaterialByProductCode)).then(
      (materials) => {
        if (cancelled || !materials.some(Boolean)) return
        setRawMaterialCacheVersion((version) => version + 1)
      },
    )

    return () => {
      cancelled = true
    }
  }, [
    accessToken,
    enableIngredientUomConversion,
    isCorporateChef,
    isSuperadmin,
    rawMaterialSite,
    recipeRawMaterialCodes,
    resolveRawMaterialByProductCode,
    searchRawMaterials,
    selectedSite,
  ])

  const updateRecipeForm = <K extends keyof RecipeForm>(
    field: K,
    value: RecipeForm[K],
  ) => {
    setRecipeForm((prev) => ({
      ...prev,
      [field]: value,
    }))
  }

  const handleSiteChange = (site: string) => {
    setSelectedSite(site)
    rawMaterialCacheRef.current.clear()
    setRawMaterialOptions([])
    setActiveIngredientDropdownId(null)
    setIngredientRows((current) =>
      current.map((row) =>
        row.ingredientType === 'IT'
          ? {
              ...row,
              productCode: '',
              name: '',
              unitOfMeasures: '',
              srQty: '',
              srQtyManual: false,
              baseUnitOfMeasures: undefined,
              conversionFactor: undefined,
              priceUom: undefined,
              vendor: undefined,
            }
          : row,
      ),
    )
  }

  const updateIngredientRow = <K extends keyof IngredientRow>(
    id: string,
    field: K,
    value: IngredientRow[K],
  ) => {
    setIngredientRows((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row

        const next = { ...row, [field]: value }
        if (field === 'qty' && value !== row.qty && calculateSrQty(next)) {
          next.srQty = ''
          next.srQtyManual = false
        }
        if (field === 'vendor' && value !== row.vendor) next.priceUom = undefined
        if (
          (field === 'ingredientType' || (
            row.ingredientType === 'IT' && (field === 'productCode' || field === 'name')
          )) &&
          value !== row[field]
        ) {
          next.priceUom = undefined
          next.vendor = undefined
        }
        if (field === 'ingredientType') {
          if (value === 'NMP') {
            next.productCode = 'NMP'
          } else if (value === 'IT' && row.ingredientType === 'NMP') {
            next.productCode = ''
            next.name = ''
            next.unitOfMeasures = ''
          }
        }
        if (
          (field === 'productCode' ||
            field === 'name' ||
            field === 'prodUomCode' ||
            field === 'unitOfMeasures') &&
          typeof value === 'string' &&
          normalizeUomCode(value) !==
            normalizeUomCode(String(row[field] ?? ''))
        ) {
          next.srQty = ''
          next.srQtyManual = false
        }
        if (
          field === 'unitOfMeasures' &&
          typeof value === 'string' &&
          normalizeUomCode(value) !== normalizeUomCode(row.unitOfMeasures)
        ) {
          next.baseUnitOfMeasures = undefined
          next.conversionFactor = undefined
        }
        if (next.ingredientType === 'IT' && field === 'productCode' && typeof value === 'string') {
          const matched = findRawMaterialByCode(value)
          if (matched) {
            return applyRawMaterialToRow(next, matched)
          }
        }

        if (next.ingredientType === 'IT' && field === 'name' && typeof value === 'string') {
          const matched = findRawMaterialByName(value)
          if (matched) {
            return applyRawMaterialToRow(next, matched)
          }
        }

        return next
      }),
    )
  }

  const updateIngredientSrQty = (id: string, value: string) => {
    setIngredientRows((current) =>
      current.map((row) =>
        row.id === id
          ? { ...row, srQty: value, srQtyManual: true }
          : row,
      ),
    )
  }

  const rankRawMaterials = (query: string, items: RawMaterial[]) => {
    const normalized = normalizeValue(query)
    return [...items].sort((a, b) => {
      if (a.hasPrice !== b.hasPrice) return Number(Boolean(b.hasPrice)) - Number(Boolean(a.hasPrice))
      const aCode = normalizeValue(a.productCode)
      const bCode = normalizeValue(b.productCode)
      const aName = normalizeValue(a.name)
      const bName = normalizeValue(b.name)

      const aScore =
        aCode === normalized || aName === normalized
          ? 3
          : aCode.startsWith(normalized) || aName.startsWith(normalized)
            ? 2
            : 1
      const bScore =
        bCode === normalized || bName === normalized
          ? 3
          : bCode.startsWith(normalized) || bName.startsWith(normalized)
            ? 2
            : 1

      if (aScore !== bScore) return bScore - aScore
      return aName.localeCompare(bName)
    })
  }

  const scheduleRawMaterialSearch = (
    query: string,
    field: 'productCode' | 'name',
    rowId?: string,
  ) => {
    if (searchTimeoutRef.current !== null) {
      window.clearTimeout(searchTimeoutRef.current)
    }

    const requestId = ++searchRequestRef.current
    const trimmed = query.trim()
    nameSearchRef.current = field === 'name' ? { query: trimmed, pending: false } : null
    setNextRawMaterialPage(null)
    setLoadingMoreRawMaterials(false)
    setRawMaterialOptions([])
    setRawMaterialsLoading(true)
    setRawMaterialsError('')
    const delay = trimmed ? 200 : 0
    const fetchLimit = trimmed ? 40 : 10

    searchTimeoutRef.current = window.setTimeout(async () => {
      try {
        const page = field === 'name'
          ? await searchRawMaterialsPage(trimmed, {
              limit: 10,
              site: rawMaterialSite,
              searchMode: 'name-wildcard',
            })
          : null
        const results = page?.items ?? await searchRawMaterials(trimmed, fetchLimit, rawMaterialSite)
        if (!isMountedRef.current || searchRequestRef.current !== requestId) {
          return
        }
        cacheRawMaterials(results)
        const ranked = rankRawMaterials(trimmed, results)
        setRawMaterialOptions(page ? ranked : ranked.slice(0, 10))
        setNextRawMaterialPage(page && page.page < page.totalPages ? page.page + 1 : null)
        setRawMaterialsLoading(false)

        if (trimmed && rowId) {
          setIngredientRows((prev) =>
            prev.map((row) => {
              if (row.id !== rowId) return row
              const matched =
                field === 'productCode'
                  ? results.find(
                      (item) =>
                        normalizeValue(item.productCode) ===
                        normalizeValue(row.productCode),
                    )
                  : results.find(
                      (item) =>
                        normalizeValue(item.name) === normalizeValue(row.name),
                    )
              if (!matched) return row
              return applyRawMaterialToRow(row, matched)
            }),
          )
        }
      } catch (error) {
        if (!isMountedRef.current || searchRequestRef.current !== requestId) {
          return
        }
        setRawMaterialOptions([])
        setRawMaterialsLoading(false)
        setRawMaterialsError(error instanceof Error ? error.message : 'Failed to load raw materials.')
      }
    }, delay)
  }

  const loadMoreRawMaterials = async () => {
    const search = nameSearchRef.current
    if (!search || search.pending || nextRawMaterialPage === null) return

    search.pending = true
    setLoadingMoreRawMaterials(true)
    setRawMaterialsError('')
    try {
      const page = await searchRawMaterialsPage(search.query, {
        limit: 10,
        page: nextRawMaterialPage,
        site: rawMaterialSite,
        searchMode: 'name-wildcard',
      })
      if (!isMountedRef.current || nameSearchRef.current !== search) return
      cacheRawMaterials(page.items)
      const ranked = rankRawMaterials(search.query, page.items)
      setRawMaterialOptions((current) => {
        const ids = new Set(current.map((item) => item.id))
        return [...current, ...ranked.filter((item) => !ids.has(item.id))]
      })
      setNextRawMaterialPage(page.page < page.totalPages ? page.page + 1 : null)
    } catch (error) {
      if (!isMountedRef.current || nameSearchRef.current !== search) return
      setRawMaterialsError(error instanceof Error ? error.message : 'Failed to load raw materials.')
    } finally {
      if (isMountedRef.current && nameSearchRef.current === search) {
        search.pending = false
        setLoadingMoreRawMaterials(false)
      }
    }
  }

  const handleIngredientInputChange = <K extends keyof IngredientRow>(
    id: string,
    field: K,
    value: IngredientRow[K],
  ) => {
    updateIngredientRow(id, field, value)
    const row = ingredientRows.find((item) => item.id === id)
    if (
      row?.ingredientType === 'IT' &&
      (field === 'productCode' || field === 'name') &&
      typeof value === 'string'
    ) {
      scheduleRawMaterialSearch(value, field, id)
    }
  }

  const handleRawMaterialFocus = (
    row: IngredientRow,
    input: HTMLInputElement,
    field: 'productCode' | 'name',
  ) => {
    if (row.ingredientType !== 'IT') return
    setActiveIngredientDropdownId(row.id)
    ingredientInputRef.current = input
    scheduleRawMaterialSearch(input.value, field)
  }

  const handleRawMaterialBlur = (input: HTMLInputElement, nextFocus: EventTarget | null) => {
    if (nextFocus instanceof Node && ingredientDropdownRef.current?.contains(nextFocus)) return
    window.setTimeout(() => {
      if (ingredientInputRef.current !== input || document.activeElement === input) return
      nameSearchRef.current = null
      setActiveIngredientDropdownId(null)
      ingredientInputRef.current = null
    }, 150)
  }

  const updateIngredientDropdownPosition = useCallback(() => {
    const input = ingredientInputRef.current
    const dropdown = ingredientDropdownRef.current
    if (!input || !dropdown) return

    const bounds = input.getBoundingClientRect()
    const gap = 4
    const availableBelow = window.innerHeight - bounds.bottom - 20
    const availableAbove = bounds.top - 20
    const naturalHeight = Math.min(280, dropdown.scrollHeight)
    const placement =
      availableBelow >= Math.min(naturalHeight, 160) ? 'below' : 'above'
    const maxHeight = Math.max(
      100,
      Math.min(280, placement === 'below' ? availableBelow : availableAbove),
    )
    const dropdownWidth = Math.min(
      Math.max(bounds.width, 420),
      window.innerWidth - 32,
    )
    const left = Math.min(
      Math.max(16, bounds.left),
      window.innerWidth - dropdownWidth - 16,
    )
    const renderedHeight = Math.min(naturalHeight, maxHeight)

    dropdown.style.left = `${left}px`
    dropdown.style.top = `${
      placement === 'below'
        ? bounds.bottom + gap
        : Math.max(8, bounds.top - renderedHeight - gap)
    }px`
    dropdown.style.width = `${dropdownWidth}px`
    dropdown.style.maxHeight = `${maxHeight}px`
    dropdown.style.borderRadius =
      placement === 'below' ? '0 0 0.75rem 0.75rem' : '0.75rem 0.75rem 0 0'
    dropdown.style.visibility = 'visible'
  }, [])

  useEffect(() => {
    if (!activeIngredientDropdownId) return

    let animationFrame = 0
    const syncPosition = () => {
      updateIngredientDropdownPosition()
      animationFrame = window.requestAnimationFrame(syncPosition)
    }
    animationFrame = window.requestAnimationFrame(syncPosition)

    return () => {
      window.cancelAnimationFrame(animationFrame)
    }
  }, [
    activeIngredientDropdownId,
    rawMaterialOptions,
    updateIngredientDropdownPosition,
  ])

  const selectRawMaterialForRow = (rowId: string, material: RawMaterial) => {
    ++searchRequestRef.current
    nameSearchRef.current = null
    setIngredientRows((prev) =>
      prev.map((row) => (
        row.id === rowId ? applyRawMaterialToRow(row, material) : row
      )),
    )
    setActiveIngredientDropdownId(null)
    ingredientInputRef.current = null
    ingredientDropdownRef.current = null
  }

  const handleAddIngredientRow = () => {
    setIngredientRows((prev) => {
      const nextRows = [...prev, createIngredientRow()]
      const nextTotalPages = Math.max(
        1,
        Math.ceil(nextRows.length / INGREDIENT_ROWS_PER_PAGE),
      )
      setIngredientPage(nextTotalPages)
      return nextRows
    })
    setSubmitError('')
    setSubmitMessage('')
  }

  const handleRemoveIngredientRow = (id: string) => {
    setIngredientRows((prev) => {
      const nextRows = prev.filter((row) => row.id !== id)
      return nextRows.length === 0 ? [createIngredientRow()] : nextRows
    })
    setSubmitError('')
    setSubmitMessage('')
  }

  const handleImportFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextFile = event.target.files?.[0] ?? null
    setImportResult(null)

    if (!nextFile) {
      setImportFile(null)
      setImportError('')
      return
    }

    const isExcelFile = /\.(xlsx|xls)$/i.test(nextFile.name)
    if (!isExcelFile) {
      setImportFile(null)
      setImportError('File must be .xlsx or .xls')
      return
    }

    setImportFile(nextFile)
    setImportError('')
  }

  const openImportModal = () => {
    setImportResult(null)
    setImportFile(null)
    setImportError('')
    setImportOpen(true)
  }

  const closeImportModal = () => {
    if (importing) return
    setImportOpen(false)
  }

  const handleCancelRecipeDraft = () => {
    if (embedded && onClose) {
      onClose()
      return
    }
    baseRecipeRef.current = null
    setRecipeForm(initialRecipeForm)
    setIngredientRows([createIngredientRow()])
    setSelectedSite('')
    setCurrentApprovalStatus(undefined)
    setResubmitFeedback('')
    setResubmitModalOpen(false)
    setIngredientPage(1)
    setActiveIngredientDropdownId(null)
    setSubmitError('')
    setSubmitMessage('')
    navigate(location.pathname + location.search, { replace: true, state: null })
  }

  const handleImportRecipes = async () => {
    if (importing) return
    if (isCorporateChef && (corporateSettings.loading || corporateSettings.error || !selectedSite)) {
      setImportError(corporateSettings.error || (corporateSettings.loading
        ? 'Corporate site settings are still loading.' : 'Select a site in the recipe form before importing.'))
      setImportResult(null)
      return
    }
    if (!importFile) {
      setImportError('Select an Excel file first')
      setImportResult(null)
      return
    }

    setImporting(true)
    setImportResult(null)
    setImportError('')
    try {
      const result = await importRecipesFromExcel(importFile, isCorporateChef ? selectedSite : undefined)
      setImportError('')
      setImportResult({ ...result, fileName: importFile.name })
      setImportFile(null)
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to import recipes.'
      setImportError(message)
      setImportResult(null)
    } finally {
      setImporting(false)
    }
  }

  const handleSaveRecipe = async (
    options: { resubmit?: boolean; saveAsDraft?: boolean } = {},
  ) => {
    const nextName = recipeForm.name.trim()
    const nextCategory = recipeForm.category.trim()
    const nextDescription = recipeForm.description.trim()
    const nextResubmitFeedback = resubmitFeedback.trim()

    if (isCorporateChef && (corporateSettings.loading || corporateSettings.error)) {
      setSubmitError(corporateSettings.error || 'Corporate site settings are still loading.')
      return
    }

    if ((isCorporateChef || isSuperadmin) && !rawMaterialSite) {
      setSubmitError(canChoosePriceSite ? 'Select a price source site before saving the recipe.' : 'Select a site before creating the recipe.')
      setSubmitMessage('')
      return
    }

    if (options.resubmit && !nextResubmitFeedback) {
      setSubmitError('Feedback is required before resubmitting the recipe.')
      setSubmitMessage('')
      return
    }
    const portionRaw = recipeForm.portionSize.trim()
    if (recipeSettingsLoading || recipeSettingsError) {
      setSubmitError(recipeSettingsError || 'Please wait for recipe settings to load.')
      setSubmitMessage('')
      return
    }
    const targetRaw = recipeForm.targetFoodCostPercentage.trim()
    const targetFoodCostPercentage = targetRaw ? Number(targetRaw) : null
    if ((targetFoodCostRequired && targetFoodCostPercentage === null) ||
      (targetFoodCostPercentage !== null && (!Number.isFinite(targetFoodCostPercentage) || targetFoodCostPercentage <= 0))) {
      setSubmitError('Target food cost must be a number greater than 0.' + (targetFoodCostRequired ? ' This field is required.' : ''))
      setSubmitMessage('')
      return
    }

    if (!nextName || !nextCategory) {
      setSubmitError('Complete the recipe name and category first.')
      setSubmitMessage('')
      return
    }

    if (
      isCreateFromTemplate &&
      baseRecipe?.name?.trim() &&
      normalizeValue(nextName) === normalizeValue(baseRecipe.name)
    ) {
      setSubmitError(
        'Change the recipe name before creating a recipe from this recipe.',
      )
      setSubmitMessage('')
      return
    }

    const portionSize = Number(portionRaw)
    if (!Number.isFinite(portionSize) || portionSize <= 0) {
      setSubmitError('Base pax must be a number greater than 0.')
      setSubmitMessage('')
      return
    }

    const usedRows = ingredientRows.filter((row) => {
      return (
        row.productCode.trim() ||
        row.name.trim() ||
        row.unitOfMeasures.trim() ||
        row.prodUomCode.trim() ||
        row.qty.trim()
      )
    })

    if (usedRows.length === 0 && !options.saveAsDraft) {
      setSubmitError('Add at least 1 ingredient before submitting the recipe.')
      setSubmitMessage('')
      return
    }

    const parsedIngredients: RecipeIngredient[] = []
    for (const sourceRow of usedRows) {
      if (!sourceRow.ingredientType) {
        setSubmitError('Select IT or NMP for each ingredient row.')
        setSubmitMessage('')
        return
      }
      const enteredProductCode = sourceRow.productCode.trim()
      if (!enteredProductCode) {
        setSubmitError('Select a valid raw material for each ingredient row.')
        setSubmitMessage('')
        return
      }

      const matchedRawMaterial = sourceRow.ingredientType === 'IT'
        ? await resolveRawMaterialByProductCode(enteredProductCode)
        : null
      if (sourceRow.ingredientType === 'IT' && !matchedRawMaterial) {
        setSubmitError(
          `Raw material ${enteredProductCode} was not found. Select an IT code from raw material data.`,
        )
        setSubmitMessage('')
        return
      }

      const row = matchedRawMaterial
        ? applyRawMaterialToRow(sourceRow, matchedRawMaterial)
        : sourceRow
      if (
        row.productCode !== sourceRow.productCode ||
        row.name !== sourceRow.name ||
        row.unitOfMeasures !== sourceRow.unitOfMeasures
      ) {
        setIngredientRows((current) =>
          current.map((item) => (item.id === row.id ? row : item)),
        )
      }

      const productCode = row.productCode.trim()
      const name = row.name.trim()
      const unitOfMeasures = row.unitOfMeasures.trim()
      const prodUomCode = row.prodUomCode.trim()
      const qtyRaw = row.qty.trim()

      if (
        !productCode ||
        !name ||
        !unitOfMeasures ||
        !qtyRaw ||
        (enableIngredientUomConversion && !prodUomCode)
      ) {
        setSubmitError('Make sure each ingredient row is complete.')
        setSubmitMessage('')
        return
      }

      const qty = Number(qtyRaw)
      if (!Number.isFinite(qty) || qty <= 0) {
        setSubmitError('Ingredient qty must be a number greater than 0.')
        setSubmitMessage('')
        return
      }

      const manualPrice = requiresManualPrice(row) ? row.priceUom : undefined
      if (manualPrice !== undefined && (!Number.isFinite(manualPrice) || manualPrice < 0)) {
        setSubmitError(`Price for ${name} must be a number greater than or equal to 0.`)
        setSubmitMessage('')
        return
      }
      if (
        row.ingredientType === 'IT' && requiresManualPrice(row) &&
        !options.saveAsDraft && !(manualPrice !== undefined && manualPrice > 0)
      ) {
        setSubmitError(`Enter a price greater than 0 for ${name}.`)
        setSubmitMessage('')
        return
      }

      const selectedVendor = useVendorPrices && row.ingredientType === 'IT' ? getSelectedVendor(row) : undefined
      const vendor = row.ingredientType === 'IT' ? selectedVendor?.vendor || undefined : undefined
      if (useVendorPrices && row.ingredientType === 'IT') {
        const vendorState = vendorPrices[getVendorProductKey(rawMaterialSite, row.productCode)]
        if (!vendorState || vendorState.loading || vendorState.error) {
          setSubmitError(`Load site prices for ${name} before saving.`)
          setSubmitMessage('')
          return
        }
      }

      if (enableIngredientUomConversion) {
        const conversionResult = calculateSrQty(row)
        const srQtyRaw = row.srQtyManual
          ? row.srQty.trim()
          : conversionResult
            ? String(conversionResult.srQty)
            : row.srQty.trim()
        if (!srQtyRaw) {
          setSubmitError(
            `SR QTY is required for ${name}. Enter it manually when no conversion is configured.`,
          )
          setSubmitMessage('')
          return
        }
        const srQty = Number(srQtyRaw)
        if (!Number.isFinite(srQty) || srQty <= 0) {
          setSubmitError(`SR QTY for ${name} must be greater than 0.`)
          setSubmitMessage('')
          return
        }
        const srQtyManual = row.srQtyManual || !conversionResult
        parsedIngredients.push({
          ...(row.ingredientType ? { ingredientType: row.ingredientType } : {}),
          productCode,
          name,
          unitOfMeasures,
          qty: srQty,
          ...(vendor ? { vendor } : {}),
          ...(manualPrice !== undefined ? {
            priceUom: manualPrice,
            foodCost: roundQuantity(manualPrice * srQty),
          } : {}),
          prodQty: qty,
          prodUomCode,
          srQty,
          srQtyManual,
          srUomCode: unitOfMeasures,
          ...(conversionResult && !srQtyManual
            ? {
                conversionId: conversionResult.conversion.conversionId,
                conversionMultiplier: conversionResult.conversion.multiplier,
              }
            : {}),
        })
      } else {
        parsedIngredients.push({
          ...(row.ingredientType ? { ingredientType: row.ingredientType } : {}),
          productCode,
          name,
          unitOfMeasures,
          qty,
          ...(vendor ? { vendor } : {}),
          ...(manualPrice !== undefined ? {
            priceUom: manualPrice,
            foodCost: roundQuantity(manualPrice * qty),
          } : {}),
        })
      }
    }

    try {
      const basePayload = {
        ...(canChoosePriceSite ? { priceSourceSite } : isSuperadmin || (isCorporateChef && !isEditMode) ? { site: selectedSite } : {}),
        targetFoodCostPercentage,
        name: nextName,
        category: nextCategory,
        description: nextDescription,
        cookingMethod: recipeForm.cookingMethod.map((step) => step.trim()).filter(Boolean),
        price: 0,
        portionSize,
        ingredients: parsedIngredients,
      }
      let createdRecipeVersion: number | undefined

      if (isEditMode && editingRecipeId) {
        const draftInputs = JSON.stringify([recipeForm, ingredientRows])
        if (!isDraftRecipe || draftInputs !== initialDraftInputs.current || options.saveAsDraft) {
          const saved = await updateRecipe(editingRecipeId, {
            ...basePayload,
            ...(isDraftRecipe ? { saveAsDraft: true, expectedUpdatedAt: draftRevision.current } : {}),
          })
          draftRevision.current = saved.updatedAt
          initialDraftInputs.current = draftInputs
        }
        if (isDraftRecipe && !options.saveAsDraft) {
          await submitRecipeDraft(editingRecipeId, draftRevision.current)
          onSaved?.()
          navigate(recipeDraftsPath, { replace: true })
          return
        }
        if (options.resubmit) {
          await resubmitRecipe(editingRecipeId, nextResubmitFeedback)
          setCurrentApprovalStatus('pending')
          onSaved?.()
          navigate(recipeDataPath, { replace: true })
          return
        }
        onSaved?.()
        if (isDraftRecipe && options.saveAsDraft) {
          navigate(recipeDraftsPath, { replace: true })
          return
        }
      } else {
        const createdRecipe = await createRecipe({
          ...basePayload,
          ...(isCorporateChef || isSuperadmin ? { site: selectedSite } : {}),
          ...(isCreateFromRecipe && baseRecipe?.sourceRecipeId
            ? { baseRecipeId: baseRecipe.sourceRecipeId }
            : {}),
          status: 'draft',
          saveAsDraft: options.saveAsDraft === true,
        })
        createdRecipeVersion = createdRecipe.version
        setRecipeForm(initialRecipeForm)
        setIngredientRows([createIngredientRow()])
        onSaved?.()
        if (options.saveAsDraft) {
          navigate(recipeDraftsPath, { replace: true })
          return
        }
      }

      setSubmitError('')
      setSubmitMessage(
        options.resubmit
          ? 'Recipe updated and resubmitted to the Unit Manager.'
          : isRejectedRecipe
            ? 'Recipe draft saved. Resubmit when ready.'
          : isEditMode
            ? 'Recipe updated successfully.'
            : isCreateFromRecipe
              ? `Recipe ${formatRecipeVersion(createdRecipeVersion)} saved without changing the base recipe.`
              : isCreateFromTemplate
                ? `New recipe ${formatRecipeVersion(createdRecipeVersion)} created from the template.`
                : isCorporateChef
                  ? 'Recipe created and approved successfully.'
                : 'Recipe saved and submitted to the Unit Manager.',
      )
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to save recipe.'
      setSubmitError(message)
      setSubmitMessage('')
    }
  }

  const ingredientCosts = new Map(ingredientRows.map((row) => {
    const price = getIngredientPrice(row)
    const costQtyRaw = enableIngredientUomConversion
      ? row.srQtyManual
        ? row.srQty
        : calculateSrQty(row)?.srQty ?? row.srQty
      : row.qty
    const costQty = costQtyRaw === '' ? undefined : Number(costQtyRaw)
    const cost = price !== undefined && Number.isFinite(price) &&
      costQty !== undefined && Number.isFinite(costQty)
      ? roundQuantity(price * costQty)
      : undefined
    return [row.id, cost] as const
  }))
  const estimatedTotalCost = roundQuantity(
    Array.from(ingredientCosts.values()).reduce<number>((total, cost) => total + (cost ?? 0), 0),
  )
  const hasCompleteIngredientCosts = ingredientRows.some((row) => row.productCode || row.name) &&
    ingredientRows.filter((row) => row.productCode || row.name)
      .every((row) => ingredientCosts.get(row.id) !== undefined)
  const basePax = Number(recipeForm.portionSize)
  const costPerPax = Number.isFinite(basePax) && basePax > 0
    ? estimatedTotalCost / basePax
    : undefined

  const ingredientTotalPages = Math.max(
    1,
    Math.ceil(ingredientRows.length / INGREDIENT_ROWS_PER_PAGE),
  )
  const paginatedIngredientRows = ingredientRows.slice(
    (ingredientPage - 1) * INGREDIENT_ROWS_PER_PAGE,
    ingredientPage * INGREDIENT_ROWS_PER_PAGE,
  )
  const isRejectedRecipe =
    isEditMode && currentApprovalStatus === 'rejected'
  const rejectionReviewer =
    baseRecipe?.reviewedByName?.trim() ||
    baseRecipe?.reviewedByEmail?.trim() ||
    baseRecipe?.reviewedBy?.trim() ||
    'Unit Manager'

  const invalidRecipeFields = {
    name: isDraftRecipe && !recipeForm.name.trim(),
    category: isDraftRecipe && !recipeForm.category.trim(),
    portionSize: isDraftRecipe && (!isPositiveNumber(recipeForm.portionSize) || Number(recipeForm.portionSize) < 1),
    targetFoodCostPercentage: isDraftRecipe && !recipeSettingsLoading &&
      (recipeForm.targetFoodCostPercentage.trim()
        ? !isPositiveNumber(recipeForm.targetFoodCostPercentage) : targetFoodCostRequired),
  }

  return (
    <div className="space-y-6 [&_[aria-invalid=true]]:border-red-500 [&_[aria-invalid=true]:focus]:border-red-500 [&_[aria-invalid=true]:focus]:ring-red-500/20">
      {resubmitModalOpen && isRejectedRecipe ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div
            className="w-full max-w-lg rounded-md border border-border bg-surface p-6 shadow-xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="resubmit-feedback-title"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="resubmit-feedback-title"
                  className="font-semibold text-foreground"
                >
                  Resubmit recipe
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Explain what you changed before sending this recipe back to
                  the Unit Manager.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResubmitModalOpen(false)}
                className="dm-x-button"
                aria-label="Close resubmit feedback"
              >
                <i className="bi bi-x-lg text-sm leading-none" aria-hidden="true" />
              </button>
            </div>
            <label className="mt-5 block text-sm font-medium text-foreground">
              Feedback <span className="text-danger">*</span>
              <textarea
                autoFocus
                value={resubmitFeedback}
                onChange={(event) => setResubmitFeedback(event.target.value)}
                rows={5}
                maxLength={1000}
                placeholder="Example: Reduced salt from 10 g to 7 g."
                className="mt-2 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
              />
              <span className="mt-1 block text-xs text-muted">
                This feedback will be recorded in the approval history.
              </span>
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <ActionButton
                action="cancel"
                onClick={() => setResubmitModalOpen(false)}
                size="sm"
              />
              <ActionButton
                action="submit"
                onClick={() => {
                  if (!resubmitFeedback.trim()) {
                    setSubmitError('Feedback is required before resubmitting the recipe.')
                    return
                  }
                  setResubmitModalOpen(false)
                  handleSaveRecipe({ resubmit: true }).catch(() => null)
                }}
                size="sm"
              />
            </div>
          </div>
        </div>
      ) : null}
      <div className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          {showHeading ? <div>
            <PageHeading
              className="text-2xl font-semibold"
              showBack={!embedded}
              showBreadcrumb={!embedded}
              backTo={isDraftRecipe ? recipeDraftsPath : undefined}
            >
              {isEditMode
                ? 'Edit Recipe'
                : isCreateFromRecipe
                  ? 'Create Recipe Version'
                  : isCreateFromTemplate
                    ? 'Create Recipe from Template'
                    : 'Create New Recipe'}
            </PageHeading>
          </div> : null}
          {embedded && onClose ? (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close create recipe"
                title="Close"
                className="dm-x-button"
              >
                <i className="bi bi-x-lg text-sm leading-none" aria-hidden="true" />
              </button>
            ) : null}
        </div>

        {isRejectedRecipe ? (
          <div className="rounded-md border border-danger/30 bg-danger/5 p-4 text-sm">
            <p className="font-semibold text-danger">
              Rejected by {rejectionReviewer}
            </p>
            <p className="mt-2 text-foreground">
              {baseRecipe?.rejectionReason?.trim() ||
                'No rejection reason was provided.'}
            </p>
          </div>
        ) : null}

        {isCreateFromRecipe ? (
          <div className="rounded-md border border-primary/30 bg-primary-soft p-4 text-sm">
            <p className="font-semibold text-primary">New recipe version</p>
            <p className="mt-1 text-foreground">
              Based on {baseRecipe?.name} {formatRecipeVersion(baseRecipeVersion)}
              {baseRecipe?.recipeCode ? ` (${baseRecipe.recipeCode})` : ''}. The
              base recipe will remain unchanged, and the next version number is
              assigned when this recipe is submitted.
            </p>
          </div>
        ) : null}

        {isCreateFromTemplate ? (
          <div className="rounded-md border border-accent-blue/30 bg-accent-blue/10 p-4 text-sm">
            <p className="font-semibold text-accent-blue">Recipe template</p>
            <p className="mt-1 text-foreground">
              Ingredients were copied from {baseRecipe?.name}{' '}
              {formatRecipeVersion(baseRecipeVersion)}. Change the recipe name and
              any ingredients you need; the result will be saved as a separate V1
              recipe.
            </p>
          </div>
        ) : null}

        {importOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
              className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
            >
              {importResult ? (
                <RecipeImportSummary result={importResult} draftsPath={recipeDraftsPath}
                  onClose={closeImportModal} onImportAnother={() => setImportResult(null)} />
              ) : (
                <RecipeImportForm
                  siteLabel={user?.siteOptions?.find((site) => site.code.toLowerCase() === (isCorporateChef ? selectedSite : user?.site)?.toLowerCase())?.name
                    || (isCorporateChef ? selectedSite : user?.site)}
                  importing={importing} error={importError}
                  onFileChange={handleImportFileChange} onClose={closeImportModal} onImport={handleImportRecipes}
                />
              )}
            </div>
          </div>
        ) : null}

        <div className="rounded-md border border-border bg-surface p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-semibold">Recipe details</h3>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {showImport ? (
                <>
                  <RecipeImportTemplateDownload />
                  <ActionButton
                    action="import"
                    onClick={openImportModal}
                    iconClassName="bi bi-upload text-base"
                    size="sm"
                  />
                </>
              ) : null}
            </div>
          </div>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {isCorporateChef || isSuperadmin ? (
            <div className="sm:col-span-2">
              <label className="text-sm font-medium text-foreground">
                Site <span className="text-danger">*</span>
              </label>
              {canChoosePriceSite ? (
                <div className="mt-2 rounded-2xl border border-border bg-background px-4 py-3 text-sm">
                  {assignedSiteOptions.find((site) => site.code === baseRecipe?.site)?.name ?? baseRecipe?.site ?? 'All sites'}
                </div>
              ) : isCorporateSite ? (
                <div className="mt-2 rounded-2xl border border-border bg-background px-4 py-3 text-sm">
                  {isEditMode ? assignedSiteOptions.find((site) => site.code === selectedSite)?.name ?? selectedSite : corporateSettings.context?.siteName ?? selectedSite}
                </div>
              ) : <select
                value={selectedSite}
                onChange={(event) => handleSiteChange(event.target.value)}
                disabled={Boolean(isEditMode && baseRecipe?.site) || corporateSettings.loading || Boolean(corporateSettings.error)}
                className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-3 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20 disabled:bg-slate-200 disabled:text-muted"
              >
                <option value="">Select site</option>
                {assignedSiteOptions.map((site) => (
                  <option key={site.code} value={site.code}>
                    {site.code} - {site.name}
                  </option>
                ))}
              </select>}
              <p className="mt-2 text-xs text-muted">
                {canChoosePriceSite ? 'The recipe keeps its original site. Choose the site used for vendor prices below.' : isCorporateChef ? 'Vendors and prices follow the Material & Price Source configured for the recipe site. Enter a manual price when no configured price is available.' : 'Products are shared across sites. Prices use the recipe site; enter a manual price when no site price is available.'}
              </p>
              {canChoosePriceSite ? (
                <div className="mt-4">
                  <label htmlFor="recipe-price-source-site" className="text-sm font-medium text-foreground">
                    Price source site <span className="text-danger">*</span>
                  </label>
                  <select
                    id="recipe-price-source-site"
                    value={priceSourceSite}
                    onChange={(event) => {
                      setPriceSourceSite(event.target.value)
                      setIngredientRows((rows) => rows.map((row) => row.ingredientType === 'IT'
                        ? { ...row, vendor: undefined, priceUom: undefined } : row))
                      rawMaterialCacheRef.current.clear()
                      setRawMaterialOptions([])
                      setActiveIngredientDropdownId(null)
                      setSubmitError('')
                      setSubmitMessage('')
                    }}
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-3 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  >
                    <option value="">Select price source site</option>
                    {assignedSiteOptions.map((site) => <option key={site.code} value={site.code}>{site.code} - {site.name}</option>)}
                  </select>
                  <p className="mt-2 text-xs text-muted">Vendors and prices use this site's price list. Select a vendor for each ingredient, or enter a manual price when no site price is available.</p>
                </div>
              ) : null}
              {siteOptionsError ? <p role="alert" className="mt-2 text-xs text-danger">{siteOptionsError}</p> : null}
              {corporateSettings.loading ? <p className="mt-2 text-xs text-muted">Loading site settings...</p> : null}
              {corporateSettings.error ? <p className="mt-2 text-xs text-red-600">{corporateSettings.error}</p> : null}
              {assignedSiteOptions.length === 0 ? (
                <p className="mt-2 text-xs text-red-600">
                  No site is available for this account.
                </p>
              ) : null}
            </div>
          ) : null}
          <div>
            <label htmlFor="recipe-name" className="text-sm font-medium text-foreground">
              Recipe Name <span className="text-red-600" aria-hidden="true">*</span>
            </label>
            <input
              id="recipe-name"
              type="text"
              required
              value={recipeForm.name}
              aria-invalid={invalidRecipeFields.name}
              onChange={(event) => updateRecipeForm('name', event.target.value)}
              readOnly={isCreateFromRecipe}
              aria-readonly={isCreateFromRecipe}
              placeholder="Example: Teriyaki Chicken Rice"
              className={`mt-2 w-full rounded-2xl border border-border px-4 py-3 text-sm shadow-sm outline-none ${
                isCreateFromRecipe
                  ? 'bg-slate-200 text-muted'
                  : 'bg-white focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20'
              }`}
            />
            {isCreateFromTemplate ? (
              <p className="mt-2 text-xs text-muted">
                The new recipe name must be different from the source recipe.
              </p>
            ) : null}
          </div>
          <div>
            <label htmlFor="recipe-category" className="text-sm font-medium text-foreground">Category <span className="text-red-600" aria-hidden="true">*</span></label>
            <select
              id="recipe-category"
              required
              value={recipeForm.category}
              aria-invalid={invalidRecipeFields.category}
              onChange={(event) => updateRecipeForm('category', event.target.value)}
              disabled={categoriesLoading}
              className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-3 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
            >
              <option value="">
                {categoriesLoading
                  ? 'Loading categories...'
                  : categoryOptions.length
                    ? 'Select category'
                    : 'No active categories available'}
              </option>
              {recipeForm.category &&
              !categoryOptions.includes(recipeForm.category) ? (
                <option value={recipeForm.category}>
                  {recipeForm.category}
                </option>
              ) : null}
              {categoryOptions.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
            {categoriesError ? (
              <p className="mt-2 text-xs text-red-600">{categoriesError}</p>
            ) : null}
          </div>
          <div>
            <label htmlFor="recipe-base-pax" className="text-sm font-medium text-foreground">Base Pax <span className="text-red-600" aria-hidden="true">*</span></label>
            <input
              id="recipe-base-pax"
              type="number"
              required
              min={1}
              step="1"
              value={recipeForm.portionSize}
              aria-invalid={invalidRecipeFields.portionSize}
              onChange={(event) =>
                updateRecipeForm('portionSize', event.target.value)
              }
              onWheel={(event) => event.currentTarget.blur()}
              placeholder="1"
              className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-3 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
            />
            <p className="mt-2 text-xs text-muted">
              Enter how many pax this recipe yields (e.g., 1 or 10).
            </p>
          </div>
          <div>
            <label htmlFor="recipe-target-food-cost" className="text-sm font-medium text-foreground">
              Target Food Cost (%) {targetFoodCostRequired ? <span className="text-red-600" aria-hidden="true">*</span> : <span className="text-muted">(Optional)</span>}
            </label>
            <input id="recipe-target-food-cost" type="number" step="any"
              required={targetFoodCostRequired}
              value={recipeForm.targetFoodCostPercentage}
              aria-invalid={invalidRecipeFields.targetFoodCostPercentage}
              onChange={(event) => updateRecipeForm('targetFoodCostPercentage', event.target.value)}
              onWheel={(event) => event.currentTarget.blur()}
              placeholder="e.g. 40 or 45.5"
              className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-3 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20" />
            <p className="mt-2 text-xs text-muted">Enter any percentage greater than 0.</p>
            {recipeSettingsError ? <p className="mt-2 text-xs text-danger" role="alert">{recipeSettingsError}</p> : null}
          </div>
          <div>
            <label htmlFor="recipe-description" className="text-sm font-medium text-foreground">
              Description <span className="text-muted">(Optional)</span>
            </label>
            <textarea
              id="recipe-description"
              value={recipeForm.description}
              onChange={(event) =>
                updateRecipeForm('description', event.target.value)
              }
              placeholder="Short recipe notes..."
              rows={6}
              className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-3 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
            />
          </div>
          <fieldset className="min-w-0">
            <legend className="text-sm font-medium text-foreground">Cooking Method <span className="text-muted">(Optional)</span></legend>
            <div className="mt-2 space-y-2">
              {recipeForm.cookingMethod.map((step, index) => (
                <div key={index} className="flex items-center gap-2">
                  <label htmlFor={`recipe-cooking-step-${index}`} className="w-6 shrink-0 text-center text-sm font-medium text-muted">
                    <span className="sr-only">Step </span>{index + 1}
                  </label>
                  <input id={`recipe-cooking-step-${index}`} type="text" value={step}
                    onChange={(event) => {
                      const value = event.target.value
                      setRecipeForm((current) => ({ ...current,
                        cookingMethod: current.cookingMethod.map((item, stepIndex) => stepIndex === index ? value : item),
                      }))
                    }}
                    placeholder={`Cooking step ${index + 1}`}
                    className="min-w-0 flex-1 rounded-2xl border border-border bg-white px-4 py-3 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20" />
                  <button type="button" aria-label={`Remove cooking step ${index + 1}`}
                    title={`Remove step ${index + 1}`}
                    onClick={() => setRecipeForm((current) => ({ ...current,
                      cookingMethod: current.cookingMethod.length > 1
                        ? current.cookingMethod.filter((_, stepIndex) => stepIndex !== index) : [''],
                    }))}
                    className="shrink-0 rounded-md border border-border px-3 py-3 text-danger hover:bg-background">
                    <i className="bi bi-trash3" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => setRecipeForm((current) => ({ ...current,
              cookingMethod: [...current.cookingMethod, ''],
            }))}
              className="mt-2 inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90">
              <i className="bi bi-plus-lg" aria-hidden="true" /> Add step
            </button>
          </fieldset>
        </div>

        <div className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-semibold text-foreground">Ingredients</h3>
            <button type="button" disabled={(!isSuperadmin && !rawMaterialSite) || syncCostLoading || Object.values(vendorPrices).some((state) => state.loading)}
              onClick={() => { void handleSyncCost() }}
              className="rounded-lg border border-border bg-white px-3 py-2 text-xs font-medium text-primary disabled:opacity-60">
              {syncCostLoading ? 'Syncing costs...' : 'Sync Cost'}
            </button>
          </div>
          {syncCostStatus ? (
            <p role="status" className={`mt-2 text-xs ${syncCostStatus.error ? 'text-danger' : 'text-primary'}`}>
              {syncCostStatus.message}
            </p>
          ) : null}
          <p className="mt-1 text-xs text-muted">
            Add ingredients
          </p>
          {baseRecipe?.importIssues?.length ? (
            <details className="mt-3 rounded-md border border-border p-3 text-xs text-danger">
              <summary>{baseRecipe.importIssues.length} import issues at last check</summary>
              <p className="mt-2">Fix the listed ingredients or master data. The server checks again when saving and submitting.</p>
              <ul className="mt-2 list-disc pl-4">{baseRecipe.importIssues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>
            </details>
          ) : null}
          <TablePagination
            page={ingredientPage}
            totalPages={ingredientTotalPages}
            onPageChange={setIngredientPage}
            summary={`Showing ${paginatedIngredientRows.length} of ${ingredientRows.length} ingredient rows`}
            className="mt-3"
          />

          <div className="mt-4 max-w-full overflow-x-auto rounded-md border border-border">
            <table className="dm-table min-w-full bg-white text-sm">
              <thead className="bg-background">
                <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                  <th className="w-[50px] px-2 py-3 font-semibold" />
                  <th className="w-[30px] px-2 py-3 font-semibold text-center">
                    No
                  </th>
                  <th className="px-3 py-3 font-semibold w-[100px]">
                    Type
                  </th>
                  <th className="px-4 py-3 font-semibold w-[120px]">
                    Product code
                  </th>
                  <th className="px-4 py-3 font-semibold min-w-[390px]">
                    Name
                  </th>
                  <th className="px-4 py-3 font-semibold w-[100px]">
                    {enableIngredientUomConversion ? 'Prod Qty' : 'Qty'}
                  </th>
                  {enableIngredientUomConversion ? (
                    <>
                      <th className="px-4 py-3 font-semibold w-[100px]">
                        Prod UOM
                      </th>
                      <th className="px-4 py-3 font-semibold w-[100px]">
                        SR Qty
                      </th>
                      <th className="px-4 py-3 font-semibold w-[100px]">
                        SR UOM
                      </th>
                    </>
                  ) : (
                    <th className="px-4 py-3 font-semibold w-[180px]">
                      Unit of Measures
                    </th>
                  )}
                  {useVendorPrices ? (
                    <th className="min-w-[180px] px-4 py-3 font-semibold">Vendor</th>
                  ) : null}
                  {showIngredientCostColumns ? (
                    <>
                      <th className="min-w-[140px] px-4 py-3 font-semibold">Price</th>
                      <th className="min-w-[160px] px-4 py-3 font-semibold">Ingredient Cost</th>
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {paginatedIngredientRows.map((row, index) => {
                  const conversionResult = calculateSrQty(row)
                  const vendorKey = getVendorProductKey(rawMaterialSite, row.productCode)
                  const vendorState = vendorPrices[vendorKey]
                  const vendorOptions = getVendorOptions(row)
                  const selectedVendor = useVendorPrices && row.ingredientType === 'IT' ? getSelectedVendor(row) : undefined
                  const price = getIngredientPrice(row)
                  const ingredientCost = ingredientCosts.get(row.id)
                  const srQty = row.srQtyManual ? row.srQty : conversionResult?.srQty ?? row.srQty
                  const matchedMaterial = row.ingredientType === 'IT' ? findRawMaterialForRow(row) : undefined
                  const invalid = {
                    ingredientType: isDraftRecipe && !row.ingredientType,
                    productCode: isDraftRecipe && (!row.productCode.trim() ||
                      (row.ingredientType === 'IT' && normalizeValue(matchedMaterial?.productCode ?? '') !== normalizeValue(row.productCode))),
                    name: isDraftRecipe && !row.name.trim(),
                    qty: isDraftRecipe && !isPositiveNumber(row.qty),
                    prodUomCode: isDraftRecipe && !row.prodUomCode.trim(),
                    srQty: isDraftRecipe && !isPositiveNumber(srQty),
                    unitOfMeasures: isDraftRecipe && !row.unitOfMeasures.trim(),
                    vendor: isDraftRecipe && row.ingredientType === 'IT' && Boolean(vendorState && !vendorState.loading &&
                      (vendorState.error)),
                    price: isDraftRecipe && requiresManualPrice(row) &&
                      (row.priceUom === undefined || !Number.isFinite(row.priceUom) ||
                        (row.ingredientType === 'IT' ? row.priceUom <= 0 : row.priceUom < 0)),
                  }
                  return (
                  <tr key={row.id} className="border-t border-border">
                    <td className="px-2 py-3">
                      <div className="flex justify-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveIngredientRow(row.id)}
                          className="dm-x-button text-sm font-semibold leading-none"
                          aria-label="Remove ingredient row"
                          title="Remove ingredient row"
                        >
                          <i
                            className="bi bi-trash3 text-sm leading-none"
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    </td>
                    <td className="px-2 py-3 text-center text-sm text-muted">
                      {(ingredientPage - 1) * INGREDIENT_ROWS_PER_PAGE + index + 1}
                    </td>
                    <td className="px-3 py-3">
                      <select
                        value={row.ingredientType}
                        aria-invalid={invalid.ingredientType}
                        onChange={(event) =>
                          updateIngredientRow(
                            row.id,
                            'ingredientType',
                            event.target.value as IngredientRow['ingredientType'],
                          )
                        }
                        className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                        aria-label={`Ingredient type for row ${index + 1}`}
                      >
                        <option value="">Select</option>
                        <option value="IT">IT</option>
                        <option value="NMP">NMP</option>
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <input
                        type="text"
                        value={row.productCode}
                        aria-invalid={invalid.productCode}
                        title={invalid.productCode ? 'Select a valid product code from raw material data.' : undefined}
                        readOnly={row.ingredientType === 'NMP'}
                        aria-readonly={row.ingredientType === 'NMP'}
                        onChange={(event) =>
                          handleIngredientInputChange(
                            row.id,
                            'productCode',
                            event.target.value,
                          )
                        }
                        onFocus={(event) => handleRawMaterialFocus(row, event.currentTarget, 'productCode')}
                        onBlur={(event) => handleRawMaterialBlur(event.currentTarget, event.relatedTarget)}
                        autoComplete="off"
                        placeholder={row.ingredientType === 'NMP' ? 'NMP' : 'PRD-001'}
                        className={`w-full rounded-xl border border-border px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20 ${row.ingredientType === 'NMP' ? 'bg-slate-200 text-muted' : 'bg-white'}`}
                      />
                    </td>
                    <td className="relative px-4 py-3">
                      <div className="grid">
                        <input
                          type="text"
                          value={row.name}
                          aria-invalid={invalid.name}
                          onChange={(event) =>
                            handleIngredientInputChange(
                              row.id,
                              'name',
                              event.target.value,
                            )
                          }
                          onFocus={(event) => handleRawMaterialFocus(row, event.currentTarget, 'name')}
                          onBlur={(event) => handleRawMaterialBlur(event.currentTarget, event.relatedTarget)}
                          onKeyDown={(event) => {
                            if (event.key !== 'ArrowDown') return
                            const option = ingredientDropdownRef.current?.querySelector<HTMLButtonElement>('button')
                            if (!option) return
                            event.preventDefault()
                            option.focus()
                          }}
                          autoComplete="off"
                          placeholder="Oat Milk"
                          className="peer col-start-1 row-start-1 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm leading-5 text-transparent caret-foreground outline-none placeholder:text-gray-400 focus:border-accent-blue focus:text-foreground focus:ring-4 focus:ring-accent-blue/20"
                        />
                        <div className="col-start-1 row-start-1 pointer-events-none whitespace-pre-wrap break-words px-3 py-2 text-sm leading-5 text-foreground peer-focus:opacity-0">
                          {row.name}
                        </div>
                      </div>
                      {row.ingredientType === 'IT' &&
                      activeIngredientDropdownId === row.id ? (
                        createPortal(
                          <div
                            ref={ingredientDropdownRef}
                            onBlur={(event) => {
                              if (ingredientInputRef.current) {
                                handleRawMaterialBlur(ingredientInputRef.current, event.relatedTarget)
                              }
                            }}
                            className="fixed z-[100] overflow-y-auto border border-border bg-white shadow-xl"
                            style={{ visibility: 'hidden' }}
                          >
                            <div className="py-1">
                              {rawMaterialsLoading ? (
                                <p className="px-3 py-2 text-sm text-muted" role="status">Searching raw materials...</p>
                              ) : rawMaterialsError ? (
                                <p className="px-3 py-2 text-sm text-red-600" role="alert">{rawMaterialsError}</p>
                              ) : rawMaterialOptions.length === 0 ? (
                                <p className="px-3 py-2 text-sm text-muted" role="status">No raw materials found.</p>
                              ) : null}
                              {rawMaterialOptions.map((item) => (
                                <button
                                  key={item.id}
                                  type="button"
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={() => selectRawMaterialForRow(row.id, item)}
                                  className={`block w-full border-b border-border px-3 py-2 text-left last:border-b-0 ${item.hasPrice ? 'bg-emerald-50 hover:bg-emerald-100' : 'hover:bg-primary-soft'}`}
                                >
                                  <span className="block truncate text-sm font-semibold text-foreground">
                                    {item.name}
                                  </span>
                                  <span className="mt-1 flex items-center gap-3 text-xs text-muted">
                                    <span>{item.productCode}</span>
                                    <span className={item.hasPrice ? 'font-semibold text-emerald-700' : ''}>
                                      {formatPrice(item.sitePrice ?? 0)}
                                    </span>
                                  </span>
                                </button>
                              ))}
                              {nextRawMaterialPage !== null && (
                                <button
                                  type="button"
                                  aria-disabled={loadingMoreRawMaterials}
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={loadMoreRawMaterials}
                                  className="w-full bg-primary-soft px-3 py-2 text-left text-sm font-semibold text-primary hover:bg-primary hover:text-white aria-disabled:opacity-60"
                                >
                                  {loadingMoreRawMaterials ? 'Loading more...' : rawMaterialsError ? 'Retry loading more' : 'Load more'}
                                </button>
                              )}
                            </div>
                          </div>,
                          document.body,
                        )
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={row.qty}
                        aria-invalid={invalid.qty}
                        onChange={(event) =>
                          updateIngredientRow(row.id, 'qty', event.target.value)
                        }
                        onWheel={(event) => event.currentTarget.blur()}
                        placeholder={enableIngredientUomConversion ? '700' : '2'}
                        className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                      />
                    </td>
                    {enableIngredientUomConversion ? (
                      <>
                        <td className="px-4 py-3">
                          <select
                            value={row.prodUomCode}
                            aria-invalid={invalid.prodUomCode}
                            onChange={(event) =>
                              updateIngredientRow(
                                row.id,
                                'prodUomCode',
                                event.target.value,
                              )
                            }
                            className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                          >
                            <option value="">Select</option>
                            {row.prodUomCode &&
                            !uomOptions.some((unit) => unit.code === row.prodUomCode) ? (
                              <option value={row.prodUomCode}>
                                {formatUnitLabel(row.prodUomCode)}
                              </option>
                            ) : null}
                            {uomOptions.map((unit) => (
                              <option key={unit.id} value={unit.code}>
                                {formatUnitLabel(unit.code)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={
                              row.srQtyManual
                                ? row.srQty
                                : conversionResult
                                ? formatQuantity(conversionResult.srQty)
                                : row.srQty
                            }
                            onChange={(event) =>
                              updateIngredientSrQty(
                                row.id,
                                event.target.value,
                              )
                            }
                            onWheel={(event) => event.currentTarget.blur()}
                            aria-label={`SR QTY for ${row.name || `ingredient ${index + 1}`}`}
                            aria-invalid={invalid.srQty}
                            title={invalid.srQty ? 'Enter a positive SR Qty manually or configure the Prod UOM to SR UOM conversion.' : undefined}
                            className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                          />
                        </td>
                        <td className="px-4 py-3">
                          {lockSrUomToRawMaterial && row.ingredientType !== 'NMP' ? (
                            <input
                              type="text"
                              value={
                                row.unitOfMeasures
                                  ? formatUnitLabel(row.unitOfMeasures)
                                  : ''
                              }
                              readOnly
                              aria-readonly="true"
                              aria-label={`SR UOM for ${row.name || `ingredient ${index + 1}`}`}
                              aria-invalid={invalid.unitOfMeasures}
                              placeholder="Auto"
                              className="w-full rounded-xl border border-border bg-slate-200 px-3 py-2 text-sm text-muted outline-none"
                            />
                          ) : (
                            <select
                              value={row.unitOfMeasures}
                              aria-invalid={invalid.unitOfMeasures}
                              onChange={(event) =>
                                updateIngredientRow(
                                  row.id,
                                  'unitOfMeasures',
                                  event.target.value,
                                )
                              }
                              className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                            >
                              <option value="">Select</option>
                              {row.unitOfMeasures &&
                              !srUomOptions.some(
                                (code) =>
                                  normalizeUomCode(code) ===
                                  normalizeUomCode(row.unitOfMeasures),
                              ) ? (
                                <option value={row.unitOfMeasures}>
                                  {formatUnitLabel(row.unitOfMeasures)}
                                </option>
                              ) : null}
                              {srUomOptions.map((code) => (
                                <option key={code} value={code}>
                                  {formatUnitLabel(code)}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>
                      </>
                    ) : (
                      <td className="px-4 py-3">
                        <input
                          type="text"
                          value={
                            row.unitOfMeasures
                              ? formatUnitLabel(row.unitOfMeasures)
                              : ''
                          }
                          readOnly
                          aria-readonly="true"
                          placeholder="Auto-filled from raw material"
                          aria-invalid={invalid.unitOfMeasures}
                          className="w-full rounded-xl border border-border bg-slate-200 px-3 py-2 text-sm text-muted outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                        />
                      </td>
                    )}
                    {useVendorPrices ? (
                      <td className="w-[216px] min-w-[216px] px-4 py-3">
                        {row.ingredientType === 'NMP' ? (
                          <input type="text" value="CUSTOM" readOnly aria-readonly="true"
                            className="w-full rounded-xl border border-border bg-slate-200 px-3 py-2 text-sm text-muted shadow-sm outline-none" />
                        ) : row.ingredientType === 'IT' ? (
                          <>
                            <select
                              value={selectedVendor?.vendor ?? ''}
                              onChange={(event) => updateIngredientRow(row.id, 'vendor', event.target.value)}
                              disabled={!vendorState || vendorState.loading}
                              aria-label={`Vendor for ${row.name || `ingredient ${index + 1}`}`}
                              aria-invalid={invalid.vendor}
                              title={invalid.vendor ? 'Select a vendor with a valid price for this site and SR UOM.' : undefined}
                              className={`w-full rounded-xl border px-3 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20 disabled:cursor-not-allowed disabled:opacity-60 ${vendorOptions.length > 1 ? 'border-amber-400 bg-amber-100' : 'border-border bg-white'}`}
                            >
                              {!vendorState || vendorState.loading ? <option value="">Loading vendors...</option>
                                : vendorOptions.length === 0 ? <option value="">{vendorState.error || 'No vendor'}</option> : null}
                              {vendorOptions.map((option) => <option key={option.vendor} value={option.vendor}>{!option.vendor || option.vendor.toUpperCase() === 'NO VENDOR' ? 'No vendor' : option.vendor}</option>)}
                            </select>
                            {selectedVendor?.priceSourceSite ? (
                              <p className="mt-1 text-xs text-muted">Price source: {selectedVendor.priceSourceSiteName ?? selectedVendor.priceSourceSite}</p>
                            ) : null}
                            {vendorState?.error ? <button type="button" className="mt-1 text-xs text-primary underline"
                              onClick={() => setVendorPrices((current) => {
                                const next = { ...current }
                                delete next[vendorKey]
                                return next
                              })}>Retry vendors</button> : null}
                          </>
                        ) : '-'}
                      </td>
                    ) : null}
                    {showIngredientCostColumns ? (
                      <>
                        <td className="whitespace-nowrap px-4 py-3">
                          {requiresManualPrice(row) ? (
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={row.priceUom ?? 0}
                              aria-invalid={invalid.price}
                              onChange={(event) => updateIngredientRow(
                                row.id,
                                'priceUom',
                                event.target.value === '' ? undefined : Number(event.target.value),
                              )}
                              onWheel={(event) => event.currentTarget.blur()}
                              aria-label={`Price for ${row.name || `ingredient ${index + 1}`}`}
                              placeholder="Enter price (IDR)"
                              className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                            />
                          ) : formatPrice(price)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-medium">
                          {formatPrice(ingredientCost)}
                        </td>
                      </>
                    ) : null}
                  </tr>
                )})}
                {showIngredientCostColumns ? (
                  <>
                    <tr className="border-t border-border bg-background">
                      <th scope="row" colSpan={(enableIngredientUomConversion ? 9 : 7) + 1 + (useVendorPrices ? 1 : 0)} className="bg-primary px-4 py-3 text-right font-semibold text-surface">
                        Estimated total cost
                      </th>
                      <td className="whitespace-nowrap border-l border-border px-4 py-3 font-semibold">
                        {hasCompleteIngredientCosts ? formatPrice(estimatedTotalCost) : 'Incomplete'}
                      </td>
                    </tr>
                    <tr className="border-t border-border bg-background">
                      <th scope="row" colSpan={(enableIngredientUomConversion ? 9 : 7) + 1 + (useVendorPrices ? 1 : 0)} className="bg-primary px-4 py-3 text-right font-semibold text-surface">
                        Cost per pax
                      </th>
                      <td className="whitespace-nowrap border-l border-border px-4 py-3 font-semibold">
                        {hasCompleteIngredientCosts ? formatPrice(costPerPax) : 'Incomplete'}
                      </td>
                    </tr>
                  </>
                ) : null}
                <RecipeSalesRecommendation
                  recipe={{ targetFoodCostPercentage: recipeForm.targetFoodCostPercentage.trim()
                    ? Number(recipeForm.targetFoodCostPercentage) : undefined }}
                  costPerPax={hasCompleteIngredientCosts ? costPerPax : undefined}
                  labelColSpan={(enableIngredientUomConversion ? 9 : 7) +
                    (showIngredientCostColumns ? 2 : 0) + (useVendorPrices ? 1 : 0) - 1}
                />
                <tr className="border-t border-border">
                  <td
                    colSpan={(enableIngredientUomConversion ? 9 : 7) + (showIngredientCostColumns ? 2 : 0) + (useVendorPrices ? 1 : 0)}
                    className="px-4 py-3"
                  >
                    <div className="flex justify-center">
                      <button
                        type="button"
                        onClick={handleAddIngredientRow}
                        className="inline-flex items-center gap-2 rounded-md border border-primary bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-primary-hover"
                      >
                        <span>+</span>
                        <span>Add ingredient</span>
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
          <div>
            {submitError ? (
              <p className="text-xs font-medium text-red-600">{submitError}</p>
            ) : null}
            {submitMessage ? (
              <p className="text-xs font-medium text-primary">{submitMessage}</p>
            ) : null}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {isDraftRecipe ? (
              <ActionButton action="cancel" onClick={handleCancelRecipeDraft} />
            ) : null}
            {isRejectedRecipe ? (
              <ActionButton
                action="save"
                onClick={() => handleSaveRecipe()}
              />
            ) : null}
            {!isEditMode || isDraftRecipe ? (
              <button
                type="button"
                onClick={() => handleSaveRecipe({ saveAsDraft: true })}
                className="inline-flex items-center justify-center rounded-md border border-primary bg-white px-4 py-3 text-sm font-semibold text-primary hover:bg-primary-soft"
              >
                Save Draft
              </button>
            ) : null}
            {isCorporateChef && isEditMode && !isDraftRecipe && onReject ? (
              <>
                <button
                  type="button"
                  disabled={approving}
                  onClick={async () => {
                    setApproving(true)
                    try {
                      await handleSaveRecipe()
                    } finally {
                      setApproving(false)
                    }
                  }}
                  className="inline-flex items-center justify-center rounded-md border border-primary bg-primary px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-primary-hover disabled:opacity-60"
                >
                  {approving ? 'Approving...' : 'Approve'}
                </button>
                <button
                  type="button"
                  disabled={approving}
                  onClick={onReject}
                  className="inline-flex items-center justify-center rounded-md border border-danger bg-white px-4 py-3 text-sm font-semibold text-danger disabled:opacity-60"
                >
                  Reject
                </button>
              </>
            ) : (
            <ActionButton
              action={
                isEditMode && !isRejectedRecipe && !isDraftRecipe ? 'update' : 'submit'
              }
              onClick={() =>
                isRejectedRecipe
                  ? setResubmitModalOpen(true)
                  : handleSaveRecipe()
              }
            />
            )}
          </div>
        </div>
      </div>
    </div>
    </div>
  )
}

export default ChefCreateMenu

