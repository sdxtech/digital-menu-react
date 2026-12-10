import RecipeDraftAudit, { type RecipeDraftAttribution } from '../components/RecipeDraftAudit'
import LoadingTableBody from '../components/LoadingTableBody'
import PageHeading from '../components/PageHeading'
import RecipeImportTemplateDownload from '../components/RecipeImportTemplateDownload'
import RecipeImportForm from '../components/RecipeImportForm'
import RecipeCookingMethod from '../components/RecipeCookingMethod'
import RecipeImportSummary, { type RecipeImportSummaryResult } from '../components/RecipeImportSummary'
import type { RecipeImportResult } from '../lib/chef-data'
import {
  getRawMaterialImportResult,
  type RawMaterialImportJobStatus,
  type RawMaterialImportResult,
} from '../lib/raw-material-import'
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react'
import TablePagination from '../components/TablePagination'
import ActionButton from '../components/ActionButton'
import { RecipeStatusBadge, RecipeApprovalStatusBadge } from '../components/RecipeStatusBadge'
import ChefMenuCycle from './ChefMenuCycle'
import ChefCreateMenu, { type BaseRecipe } from './ChefCreateMenu'
import { useSearchParams } from 'react-router-dom'
import { apiFetch, apiFetchBlob } from '../lib/api'
import { syncSharedCosts } from '../lib/sync-shared-costs'
import { useAuth } from '../lib/auth'
import { useRecipeSiteOptions } from '../lib/use-recipe-site-options'
import { formatQuantity } from '../lib/quantity'
import {
  formatRecipeVersion,
  formatVersionedRecipeName,
} from '../lib/recipe-version'
import { formatUnitLabel } from '../lib/unit-of-measures'
import SuperadminGroupByManagement from './SuperadminGroupByManagement'
import { getRecipeSalesRecommendation } from '../components/RecipeSalesRecommendation'
import RecipeFoodCostSetting from '../components/RecipeFoodCostSetting'
import { useRecipeExportSelection } from '../lib/use-recipe-export-selection'
import { RecipeExportToolbar, RecipeExportDialog, RecipeExportCheckbox } from '../components/RecipeExportControls'

type RecipeStatus = 'draft' | 'active'
type ApprovalStatus = 'pending' | 'approved' | 'rejected'
type CategoryStatusFilter = 'active' | 'disabled'
type MenuManagementTab =
  | 'menu-production'
  | 'recipe-calculator'
  | 'create-recipe'
  | 'recipes'
  | 'raw-materials'
  | 'categories'
  | 'group-by'

type RecipeIngredient = {
  ingredientType?: 'IT' | 'NMP'
  productCode?: string
  name?: string
  unitOfMeasures?: string
  qty?: number
  priceUom?: number
  foodCost?: number
}

type Recipe = RecipeDraftAttribution & {
  cookingMethod?: string[]
  targetFoodCostPercentage?: number
  id?: string
  _id?: string
  recipeCode?: string
  version?: number
  versionGroupId?: string
  parentRecipeId?: string
  name: string
  category: string
  site?: string
  siteName?: string
  description?: string
  createdAt?: string
  updatedAt?: string
  createdBy?: string
  createdByName?: string
  createdByEmail?: string
  updatedBy?: string
  updatedByName?: string
  updatedByEmail?: string
  price?: number
  portionSize: number
  foodCostRecipe?: number
  status: RecipeStatus
  approvalStatus: ApprovalStatus
  isActive?: boolean
  ingredients?: RecipeIngredient[]
}

type CategoryApi = {
  id?: string
  _id?: string
  name?: string
  isActive?: boolean
  createdAt?: string
}

type Category = {
  id: string
  name: string
  isActive: boolean
  createdAt: string
}

type RawMaterialApi = {
  id?: string
  _id?: string
  productCode?: string
  name?: string
  unitOfMeasures?: string
  vendor?: string
  price?: number
  createdAt?: string
}

type RawMaterial = {
  id: string
  productCode: string
  name: string
  unitOfMeasures: string
  vendor: string
  price?: number
  createdAt: string
}

type RawMaterialVendorPriceApi = {
  id?: string
  _id?: string
  productCode?: string
  unitOfMeasures?: string
  site?: string
  vendor?: string
  currency?: string
  minimumQuantity?: number
  priceQuantity?: number
  price?: number
}

type RawMaterialVendorPriceOption = {
  key: string
  vendor: string
  site?: string
  minimumQuantity?: number
  priceQuantity?: number
  price?: number
}

type SiteApi = {
  id?: string
  _id?: string
  name?: string
  code?: string
}

type SiteOption = {
  id: string
  name: string
  code: string
}

type TableMeta = {
  page: number
  limit: number
  total: number
  totalPages: number
  loading: boolean
  error: string
}

type CategoryForm = {
  name: string
  isActive: boolean
}

type RawMaterialForm = {
  productCode: string
  name: string
  unitOfMeasures: string
}

type RawMaterialPriceUploadResult = {
  mode: 'master' | 'vendor' | 'mixed'
  requestedCount: number
  matchedCount: number
  modifiedCount: number
  matchedProductCount: number
  notFoundCount: number
  notFoundRowCount: number
  notFoundProductCodes: string[]
  vendorPriceRequestedCount: number
  vendorPriceUniqueCount: number
  vendorPriceMatchedCount: number
  vendorPriceModifiedCount: number
  vendorPriceUpsertedCount: number
  vendorPriceDuplicateRemovedCount: number
  duplicateVendorPriceRowCount: number
  conflictingVendorPriceCount: number
  priceQuantityAdjustedCount: number
}

const DEFAULT_LIMIT = 10
const CALCULATOR_ROWS_PER_PAGE = 8
const USE_OTHER_SITE_VENDOR_OPTION = '__use_other_site_vendor__'

const menuManagementTabs: Array<{
  id: MenuManagementTab
  label: string
  icon: string
}> = [
  { id: 'menu-production', label: 'Menu Production', icon: 'bi-calendar2-week' },
  { id: 'recipe-calculator', label: 'Calculator Recipe', icon: 'bi-calculator' },
  { id: 'create-recipe', label: 'Create New Recipe', icon: 'bi-plus-circle' },
  { id: 'recipes', label: 'Recipe Data', icon: 'bi-journal-text' },
  { id: 'raw-materials', label: 'Raw Material Data', icon: 'bi-box-seam' },
  { id: 'categories', label: 'Categories', icon: 'bi-tags' },
  { id: 'group-by', label: 'Group By', icon: 'bi-collection' },
]

const isMenuManagementTab = (value: string | null): value is MenuManagementTab =>
  menuManagementTabs.some((tab) => tab.id === value)

const emptyMeta: TableMeta = {
  page: 1,
  limit: DEFAULT_LIMIT,
  total: 0,
  totalPages: 1,
  loading: false,
  error: '',
}

const emptyCategoryForm: CategoryForm = {
  name: '',
  isActive: true,
}

const emptyRawMaterialForm: RawMaterialForm = {
  productCode: '',
  name: '',
  unitOfMeasures: '',
}

const formatActorLabel = (name?: string, email?: string, fallback?: string) =>
  name?.trim() || email?.trim() || fallback?.trim() || 'Unknown'

const formatTimestamp = (value?: string) => {
  if (!value) return 'Unknown'
  const parsed = new Date(value)
  if (!Number.isFinite(parsed.getTime())) return 'Unknown'
  return parsed.toLocaleString('en-GB')
}

const formatPrice = (value?: number) => {
  if (value === undefined || value === null || !Number.isFinite(value)) return '-'
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value)
}

const normalizeTextKey = (value?: string) => value?.trim().toLowerCase() ?? ''

const getRawMaterialVendorProductKey = (productCode: string) =>
  normalizeTextKey(productCode)

const getRecipeCalculatorVendorProductKey = (
  productCode?: string,
  site?: string,
) => `${normalizeTextKey(site)}::${normalizeTextKey(productCode)}`

const getRecipeKey = (recipe: Recipe) =>
  recipe.id ?? recipe._id ?? recipe.recipeCode ?? recipe.name

const mapCategory = (item: CategoryApi): Category => ({
  id: item.id ?? item._id ?? '',
  name: item.name ?? '',
  isActive: item.isActive ?? true,
  createdAt: item.createdAt ?? '',
})

const mapRawMaterial = (item: RawMaterialApi): RawMaterial => ({
  id: item.id ?? item._id ?? '',
  productCode: item.productCode ?? '',
  name: item.name ?? '',
  unitOfMeasures: item.unitOfMeasures ?? '',
  vendor: item.vendor ?? '',
  price: Number.isFinite(Number(item.price)) ? Number(item.price) : undefined,
  createdAt: item.createdAt ?? '',
})

const mapRawMaterialVendorPriceOption = (
  item: RawMaterialVendorPriceApi,
): RawMaterialVendorPriceOption | null => {
  const vendor = item.vendor?.trim() ?? ''
  if (!vendor) return null

  const site = item.site?.trim() || undefined
  const minimumQuantity = Number.isFinite(Number(item.minimumQuantity))
    ? Number(item.minimumQuantity)
    : undefined
  const priceQuantity =
    Number.isFinite(Number(item.priceQuantity)) &&
    Number(item.priceQuantity) > 0
      ? Number(item.priceQuantity)
      : undefined
  const price = Number.isFinite(Number(item.price))
    ? Number(item.price)
    : undefined
  const key = [
    normalizeTextKey(vendor),
    price ?? '',
    priceQuantity ?? '',
  ].join('|')

  return {
    key,
    vendor,
    site,
    minimumQuantity,
    priceQuantity,
    price,
  }
}

const getVendorUnitPrice = (option?: RawMaterialVendorPriceOption) => {
  if (!Number.isFinite(Number(option?.price))) return undefined
  return Number(option?.price)
}

const formatVendorOptionLabel = (option: RawMaterialVendorPriceOption) =>
  option.vendor

const pickDefaultVendorOption = (
  rawMaterial: RawMaterial,
  options: RawMaterialVendorPriceOption[],
) => {
  if (options.length === 0) return undefined

  const currentVendor = normalizeTextKey(rawMaterial.vendor)
  if (currentVendor) {
    const byVendor = options.find(
      (option) => normalizeTextKey(option.vendor) === currentVendor,
    )
    if (byVendor) return byVendor
  }

  if (rawMaterial.price !== undefined) {
    const byPrice = options.find(
      (option) => getVendorUnitPrice(option) === rawMaterial.price,
    )
    if (byPrice) return byPrice
  }

  return options[0]
}

const mapSite = (item: SiteApi): SiteOption => ({
  id: item.id ?? item._id ?? '',
  name: item.name ?? '',
  code: item.code ?? '',
})

type RecipeCalculatorRow = {
  id: string
  recipeId: string
  recipeQuery: string
  portion: number | ''
  targetFoodCostPercentage: string
}

const createRecipeCalculatorRow = (): RecipeCalculatorRow => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  recipeId: '',
  recipeQuery: '',
  portion: '',
  targetFoodCostPercentage: '',
})

const getRecipeOptionLabel = (recipe: Recipe) =>
  formatVersionedRecipeName(recipe)

const getRecipeSiteText = (recipe: Recipe) =>
  recipe.siteName?.trim() || recipe.site?.trim() || 'All sites'

const getIngredientUnitPrice = (
  ingredient: RecipeIngredient,
  vendorPrice?: RawMaterialVendorPriceOption,
) => {
  const vendorUnitPrice = getVendorUnitPrice(vendorPrice)
  if (Number.isFinite(vendorUnitPrice)) {
    return vendorUnitPrice
  }
  if (Number.isFinite(Number(ingredient.priceUom))) {
    return Number(ingredient.priceUom)
  }
  if (
    Number.isFinite(Number(ingredient.foodCost)) &&
    Number.isFinite(Number(ingredient.qty)) &&
    Number(ingredient.qty) > 0
  ) {
    return Number(ingredient.foodCost) / Number(ingredient.qty)
  }
  return undefined
}

const getRecipeBasePax = (recipe: Recipe) =>
  Number.isFinite(Number(recipe.portionSize)) && Number(recipe.portionSize) > 0
    ? Number(recipe.portionSize)
    : 1

const getRecipeTargetPortion = (recipe: Recipe, portion: number | '') =>
  typeof portion === 'number' && portion > 0 ? portion : getRecipeBasePax(recipe)

const getRecipeEstimatedCost = (recipe: Recipe) => {
  if (Number.isFinite(Number(recipe.foodCostRecipe))) {
    return Number(recipe.foodCostRecipe)
  }

  let hasIngredientCost = false
  const totalIngredientCost = (recipe.ingredients ?? []).reduce(
    (total, ingredient) => {
      const ingredientCost = Number(ingredient.foodCost)
      if (!Number.isFinite(ingredientCost)) return total
      hasIngredientCost = true
      return total + ingredientCost
    },
    0,
  )

  return hasIngredientCost ? totalIngredientCost : undefined
}

const sortVendorPriceOptions = (options: RawMaterialVendorPriceOption[]) =>
  options.sort((a, b) =>
    [a.vendor, a.site, String(a.minimumQuantity ?? '')]
      .join(' ')
      .localeCompare(
        [b.vendor, b.site, String(b.minimumQuantity ?? '')].join(' '),
        undefined,
        { sensitivity: 'base' },
      ),
  )

const pickHighestVendorPriceOption = (
  options: RawMaterialVendorPriceOption[],
) => {
  if (options.length === 0) return undefined

  return options.reduce((selected, option) => {
    const selectedPrice = Number(getVendorUnitPrice(selected))
    const optionPrice = Number(getVendorUnitPrice(option))
    const selectedHasPrice = Number.isFinite(selectedPrice)
    const optionHasPrice = Number.isFinite(optionPrice)

    if (optionHasPrice && !selectedHasPrice) return option
    if (optionHasPrice && selectedHasPrice && optionPrice > selectedPrice) {
      return option
    }
    return selected
  }, options[0])
}

const dedupeVendorPricesByVendor = (
  options: RawMaterialVendorPriceOption[],
) => {
  const byVendor = new Map<string, RawMaterialVendorPriceOption>()
  options.forEach((option) => {
    const vendorKey = normalizeTextKey(option.vendor)
    if (!vendorKey) return

    const existing = byVendor.get(vendorKey)
    if (!existing) {
      byVendor.set(vendorKey, option)
      return
    }

    const existingPrice = Number(getVendorUnitPrice(existing))
    const optionPrice = Number(getVendorUnitPrice(option))
    const existingHasPrice = Number.isFinite(existingPrice)
    const optionHasPrice = Number.isFinite(optionPrice)
    if (optionHasPrice && (!existingHasPrice || optionPrice > existingPrice)) {
      byVendor.set(vendorKey, option)
    }
  })
  return sortVendorPriceOptions(Array.from(byVendor.values()))
}

export const RecipeCalculator = ({ embedded = false }: { embedded?: boolean } = {}) => {
  const { accessToken } = useAuth()
  const [calculatorRecipes, setCalculatorRecipes] = useState<Recipe[]>([])
  const [calculatorRows, setCalculatorRows] = useState<RecipeCalculatorRow[]>([
    createRecipeCalculatorRow(),
  ])
  const [expandedRows, setExpandedRows] = useState<string[]>([])
  const [calculatorPage, setCalculatorPage] = useState(1)
  const [targetFoodCostPercentage, setTargetFoodCostPercentage] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [vendorPricesByProductKey, setVendorPricesByProductKey] = useState<
    Record<string, RawMaterialVendorPriceOption[]>
  >({})
  const [vendorPriceLoadingByProductKey, setVendorPriceLoadingByProductKey] =
    useState<Record<string, boolean>>({})
  const [vendorPriceErrorByProductKey, setVendorPriceErrorByProductKey] =
    useState<Record<string, string>>({})
  const [otherSiteVendorPricesByProductKey, setOtherSiteVendorPricesByProductKey] =
    useState<Record<string, RawMaterialVendorPriceOption[]>>({})
  const [otherSiteVendorPriceLoadedByProductKey, setOtherSiteVendorPriceLoadedByProductKey] =
    useState<Record<string, boolean>>({})
  const [
    otherSiteVendorPriceLoadingByProductKey,
    setOtherSiteVendorPriceLoadingByProductKey,
  ] = useState<Record<string, boolean>>({})
  const [otherSiteVendorPriceErrorByProductKey, setOtherSiteVendorPriceErrorByProductKey] =
    useState<Record<string, string>>({})
  const [selectedVendorPriceByIngredientKey, setSelectedVendorPriceByIngredientKey] =
    useState<Record<string, string>>({})
  const [useOtherSiteVendorByIngredientKey, setUseOtherSiteVendorByIngredientKey] =
    useState<Record<string, boolean>>({})

  const sortedCalculatorRecipes = useMemo(
    () =>
      calculatorRecipes
        .filter((recipe) => recipe.isActive ?? true)
        .slice()
        .sort((a, b) =>
          (a.name || '').localeCompare(b.name || '', undefined, {
            sensitivity: 'base',
          }),
        ),
    [calculatorRecipes],
  )

  const recipeById = useMemo(() => {
    const map = new Map<string, Recipe>()
    sortedCalculatorRecipes.forEach((recipe) => {
      const key = getRecipeKey(recipe)
      if (key) map.set(key, recipe)
    })
    return map
  }, [sortedCalculatorRecipes])

  const getIngredientVendorSelectionKey = useCallback(
    (rowId: string, index: number, productCode?: string) =>
      `${rowId}::${index}::${normalizeTextKey(productCode)}`,
    [],
  )

  const getSelectedSiteVendorPriceKey = (
    selectionKey: string,
    options: RawMaterialVendorPriceOption[],
  ) => {
    const selectedKey = selectedVendorPriceByIngredientKey[selectionKey]
    if (selectedKey && options.some((option) => option.key === selectedKey)) {
      return selectedKey
    }
    return pickHighestVendorPriceOption(options)?.key ?? ''
  }

  const getSelectedOtherSiteVendorPriceKey = (
    selectionKey: string,
    options: RawMaterialVendorPriceOption[],
  ) => {
    const selectedKey = selectedVendorPriceByIngredientKey[selectionKey]
    if (selectedKey && options.some((option) => option.key === selectedKey)) {
      return selectedKey
    }
    return ''
  }

  const fetchVendorPrices = useCallback(
    async (productCode: string, site?: string) => {
      if (!accessToken) return []
      const params = new URLSearchParams()
      if (site?.trim()) params.set('site', site.trim())
      const query = params.toString()
      return apiFetch<RawMaterialVendorPriceApi[]>(
        `/raw-materials/${encodeURIComponent(productCode)}/vendor-prices${
          query ? `?${query}` : ''
        }`,
        undefined,
        accessToken,
      )
    },
    [accessToken],
  )

  const fetchCalculatorRecipes = useCallback(async () => {
    if (!accessToken) {
      setCalculatorRecipes([])
      setError('Please log in first to load recipes.')
      return
    }

    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams()
      params.set('page', '1')
      params.set('limit', '500')
      params.set('status', 'active')
      params.set('approvalStatus', 'approved')

      const data = await apiFetch<{
        items?: Recipe[]
      }>(`/recipes?${params.toString()}`, undefined, accessToken)

      setCalculatorRecipes(data.items ?? [])
    } catch (fetchError) {
      const message =
        fetchError instanceof Error
          ? fetchError.message
          : 'Failed to load recipes.'
      setCalculatorRecipes([])
      setError(message)
    } finally {
      setLoading(false)
    }
  }, [accessToken])

  const loadRecipeSiteVendorPrices = useCallback(
    async (productCode?: string, site?: string) => {
      const trimmedProductCode = productCode?.trim()
      const vendorSite = site?.trim()
      if (!trimmedProductCode || !vendorSite || !accessToken) return

      const productKey = getRecipeCalculatorVendorProductKey(
        trimmedProductCode,
        vendorSite,
      )
      if (
        vendorPricesByProductKey[productKey] ||
        vendorPriceLoadingByProductKey[productKey]
      ) {
        return
      }

      setVendorPriceLoadingByProductKey((prev) => ({
        ...prev,
        [productKey]: true,
      }))
      setVendorPriceErrorByProductKey((prev) => ({
        ...prev,
        [productKey]: '',
      }))

      try {
        const items = await fetchVendorPrices(trimmedProductCode, vendorSite)
        const optionsByKey = new Map<string, RawMaterialVendorPriceOption>()
        items.forEach((item) => {
          const option = mapRawMaterialVendorPriceOption(item)
          if (option) optionsByKey.set(option.key, option)
        })
        setVendorPricesByProductKey((prev) => ({
          ...prev,
          [productKey]: sortVendorPriceOptions(Array.from(optionsByKey.values())),
        }))
      } catch (loadError) {
        setVendorPriceErrorByProductKey((prev) => ({
          ...prev,
          [productKey]:
            loadError instanceof Error
              ? loadError.message
              : 'Failed to load vendors.',
        }))
      } finally {
        setVendorPriceLoadingByProductKey((prev) => ({
          ...prev,
          [productKey]: false,
        }))
      }
    },
    [
      accessToken,
      fetchVendorPrices,
      vendorPriceLoadingByProductKey,
      vendorPricesByProductKey,
    ],
  )

  const loadOtherSiteVendorPrices = useCallback(
    async (productCode?: string, site?: string) => {
      const trimmedProductCode = productCode?.trim()
      const vendorSite = site?.trim()
      if (!trimmedProductCode || !vendorSite || !accessToken) return

      const productKey = getRecipeCalculatorVendorProductKey(
        trimmedProductCode,
        vendorSite,
      )
      if (
        otherSiteVendorPriceLoadedByProductKey[productKey] ||
        otherSiteVendorPriceLoadingByProductKey[productKey]
      ) {
        return
      }

      setOtherSiteVendorPriceLoadingByProductKey((prev) => ({
        ...prev,
        [productKey]: true,
      }))
      setOtherSiteVendorPriceErrorByProductKey((prev) => ({
        ...prev,
        [productKey]: '',
      }))

      try {
        const items = await fetchVendorPrices(trimmedProductCode)
        const options = dedupeVendorPricesByVendor(
          items
            .map(mapRawMaterialVendorPriceOption)
            .filter(
              (option): option is RawMaterialVendorPriceOption =>
                Boolean(option),
            ),
        )
        setOtherSiteVendorPricesByProductKey((prev) => ({
          ...prev,
          [productKey]: options,
        }))
        setOtherSiteVendorPriceLoadedByProductKey((prev) => ({
          ...prev,
          [productKey]: true,
        }))
      } catch (loadError) {
        setOtherSiteVendorPriceErrorByProductKey((prev) => ({
          ...prev,
          [productKey]:
            loadError instanceof Error
              ? loadError.message
              : 'Failed to load other site vendors.',
        }))
      } finally {
        setOtherSiteVendorPriceLoadingByProductKey((prev) => ({
          ...prev,
          [productKey]: false,
        }))
      }
    },
    [
      accessToken,
      fetchVendorPrices,
      otherSiteVendorPriceLoadedByProductKey,
      otherSiteVendorPriceLoadingByProductKey,
    ],
  )

  useEffect(() => {
    fetchCalculatorRecipes().catch(() => null)
  }, [fetchCalculatorRecipes])

  useEffect(() => {
    calculatorRows.forEach((row) => {
      const recipe = recipeById.get(row.recipeId)
      const site = recipe ? getRecipeSiteText(recipe) : ''
      ;(recipe?.ingredients ?? []).forEach((ingredient) => {
        loadRecipeSiteVendorPrices(ingredient.productCode, site).catch(
          () => null,
        )
      })
    })
  }, [calculatorRows, loadRecipeSiteVendorPrices, recipeById])

  useEffect(() => {
    expandedRows.forEach((rowId) => {
      const row = calculatorRows.find((item) => item.id === rowId)
      const recipe = row ? recipeById.get(row.recipeId) : undefined
      const site = recipe ? getRecipeSiteText(recipe) : ''
      ;(recipe?.ingredients ?? []).forEach((ingredient, idx) => {
        const vendorSelectionKey = getIngredientVendorSelectionKey(
          rowId,
          idx,
          ingredient.productCode,
        )
        if (!useOtherSiteVendorByIngredientKey[vendorSelectionKey]) return
        loadOtherSiteVendorPrices(ingredient.productCode, site).catch(() => null)
      })
    })
  }, [
    calculatorRows,
    expandedRows,
    getIngredientVendorSelectionKey,
    loadOtherSiteVendorPrices,
    recipeById,
    useOtherSiteVendorByIngredientKey,
  ])

  const totalPages = Math.max(
    1,
    Math.ceil(calculatorRows.length / CALCULATOR_ROWS_PER_PAGE),
  )
  const paginatedRows = calculatorRows.slice(
    (calculatorPage - 1) * CALCULATOR_ROWS_PER_PAGE,
    calculatorPage * CALCULATOR_ROWS_PER_PAGE,
  )

  useEffect(() => {
    if (calculatorPage > totalPages) {
      setCalculatorPage(totalPages)
    }
  }, [calculatorPage, totalPages])

  const getRecipeSuggestions = (query: string) => {
    const normalizedQuery = query.trim().toLowerCase()
    const matches = normalizedQuery
      ? sortedCalculatorRecipes.filter((recipe) => {
          const searchable = [
            recipe.recipeCode,
            recipe.name,
            getRecipeOptionLabel(recipe),
            recipe.category,
            getRecipeSiteText(recipe),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
          return searchable.includes(normalizedQuery)
        })
      : sortedCalculatorRecipes

    return matches.slice(0, 20)
  }

  const updateRowRecipe = (rowId: string, value: string) => {
    const normalizedValue = value.trim().toLowerCase()
    const matchedRecipe = sortedCalculatorRecipes.find((recipe) => {
      const optionLabel = getRecipeOptionLabel(recipe).toLowerCase()
      return (
        optionLabel === normalizedValue ||
        recipe.name.toLowerCase() === normalizedValue ||
        recipe.recipeCode?.toLowerCase() === normalizedValue
      )
    })

    setCalculatorRows((prev) =>
      prev.map((row) =>
        row.id === rowId
          ? {
              ...row,
              recipeQuery: value,
              recipeId: matchedRecipe ? getRecipeKey(matchedRecipe) : '',
            }
          : row,
      ),
    )
  }

  const updateRowPortion = (rowId: string, value: string) => {
    const digitsOnly = value.replace(/\D/g, '')
    setCalculatorRows((prev) =>
      prev.map((row) =>
        row.id === rowId
          ? {
              ...row,
              portion:
                digitsOnly === '' ? '' : Number.parseInt(digitsOnly, 10),
            }
          : row,
      ),
    )
  }

  const handleAddRow = () => {
    setCalculatorRows((prev) => {
      const nextRows = [...prev, createRecipeCalculatorRow()]
      setCalculatorPage(
        Math.max(1, Math.ceil(nextRows.length / CALCULATOR_ROWS_PER_PAGE)),
      )
      return nextRows
    })
  }

  const handleRemoveRow = (rowId: string) => {
    setCalculatorRows((prev) =>
      prev.length === 1
        ? [createRecipeCalculatorRow()]
        : prev.filter((row) => row.id !== rowId),
    )
    setExpandedRows((prev) => prev.filter((id) => id !== rowId))
  }

  const toggleRowDetails = (rowId: string) => {
    setExpandedRows((prev) =>
      prev.includes(rowId)
        ? prev.filter((id) => id !== rowId)
        : [...prev, rowId],
    )
  }

  const getSelectedIngredientVendorPrice = (
    rowId: string,
    ingredientIndex: number,
    ingredient: RecipeIngredient,
    recipe: Recipe,
  ) => {
    const site = getRecipeSiteText(recipe)
    const productKey = getRecipeCalculatorVendorProductKey(
      ingredient.productCode,
      site,
    )
    const vendorSelectionKey = getIngredientVendorSelectionKey(
      rowId,
      ingredientIndex,
      ingredient.productCode,
    )
    const useOtherSiteVendor =
      useOtherSiteVendorByIngredientKey[vendorSelectionKey] ?? false
    const siteVendorOptions = vendorPricesByProductKey[productKey] ?? []
    const otherSiteVendorOptions =
      otherSiteVendorPricesByProductKey[productKey] ?? []
    const vendorOptions = useOtherSiteVendor
      ? otherSiteVendorOptions
      : siteVendorOptions
    const selectedVendorKey = useOtherSiteVendor
      ? getSelectedOtherSiteVendorPriceKey(vendorSelectionKey, vendorOptions)
      : getSelectedSiteVendorPriceKey(vendorSelectionKey, vendorOptions)

    return vendorOptions.find((option) => option.key === selectedVendorKey)
  }

  const hasLoadedSiteVendorPrices = (productKey: string) =>
    Object.prototype.hasOwnProperty.call(vendorPricesByProductKey, productKey)

  const isSiteVendorPricePending = (productKey: string) =>
    !hasLoadedSiteVendorPrices(productKey) &&
    !vendorPriceErrorByProductKey[productKey]

  const hasPendingRecipeSiteVendorPrices = (recipe: Recipe) => {
    const site = getRecipeSiteText(recipe)
    return (recipe.ingredients ?? []).some((ingredient) => {
      const productCode = ingredient.productCode?.trim()
      if (!productCode || !site.trim()) return false

      return isSiteVendorPricePending(
        getRecipeCalculatorVendorProductKey(productCode, site),
      )
    })
  }

  const getCalculatorEstimatedCost = (
    rowId: string,
    recipe: Recipe,
    portion: number | '',
  ) => {
    const ingredients = recipe.ingredients ?? []
    if (!ingredients.length) return undefined
    if (hasPendingRecipeSiteVendorPrices(recipe)) return undefined

    const basePax = getRecipeBasePax(recipe)
    const targetPortion = getRecipeTargetPortion(recipe, portion)
    let total = 0
    let hasCost = false

    ingredients.forEach((ingredient, ingredientIndex) => {
      const ingredientQty = Number(ingredient.qty)
      if (!Number.isFinite(ingredientQty)) return

      const vendorPrice = getSelectedIngredientVendorPrice(
        rowId,
        ingredientIndex,
        ingredient,
        recipe,
      )
      const unitPrice = getIngredientUnitPrice(ingredient, vendorPrice)
      if (unitPrice === undefined) return

      total += ((ingredientQty * targetPortion) / basePax) * unitPrice
      hasCost = true
    })

    return hasCost ? total : undefined
  }

  const selectedRows = calculatorRows.filter((row) => recipeById.has(row.recipeId))
  const estimatedCosts = selectedRows.map((row) =>
    getCalculatorEstimatedCost(row.id, recipeById.get(row.recipeId)!, row.portion),
  )
  const totalEstimatedCost =
    estimatedCosts.length > 0 && estimatedCosts.every((cost) => cost !== undefined)
      ? estimatedCosts.reduce<number>((total, cost) => total + (cost ?? 0), 0)
      : undefined
  const costsPerPax = selectedRows.map((row, index) => {
    const estimatedCost = estimatedCosts[index]
    const targetPortion = getRecipeTargetPortion(recipeById.get(row.recipeId)!, row.portion)
    return estimatedCost !== undefined && targetPortion > 0
      ? estimatedCost / targetPortion
      : undefined
  })
  const totalCostPerPax =
    costsPerPax.length > 0 && costsPerPax.every((cost) => cost !== undefined)
      ? costsPerPax.reduce<number>((total, cost) => total + (cost ?? 0), 0)
      : undefined
  const targetPercentage = Number(targetFoodCostPercentage)
  const isValidTargetPercentage =
    Number.isFinite(targetPercentage) && targetPercentage > 0 && targetPercentage <= 100
  const salesPriceRecommendation =
    totalCostPerPax !== undefined && isValidTargetPercentage
      ? totalCostPerPax / (targetPercentage / 100)
      : undefined

  const calculatorCard = (
    <section className="rounded-md border border-border bg-surface shadow-sm">
      {error ? (
        <p className="border-b border-border px-5 py-3 text-xs font-medium text-red-600">
          {error}
        </p>
      ) : null}
      {!error && loading ? (
        <p className="border-b border-border px-5 py-3 text-xs text-muted">
          Loading recipes...
        </p>
      ) : null}
      {!error && !loading && sortedCalculatorRecipes.length === 0 ? (
        <p className="border-b border-border px-5 py-3 text-xs text-muted">
          No approved active recipes available for calculation.
        </p>
      ) : null}

      <TablePagination
        page={calculatorPage}
        totalPages={totalPages}
        onPageChange={setCalculatorPage}
        summary={`Showing ${paginatedRows.length} of ${calculatorRows.length} calculator rows`}
        className="border-b border-border bg-white px-5 py-4"
      />

      <div className="max-w-full overflow-x-auto">
        <table className="dm-table min-w-full text-sm">
          <thead className="bg-background">
            <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
              <th className="w-20 px-2 py-3 font-semibold" />
              <th className="w-14 px-2 py-3 text-center font-semibold">No</th>
              <th className="px-4 py-3 font-semibold">Recipe ID</th>
              <th className="px-4 py-3 font-semibold">Recipe</th>
              <th className="px-4 py-3 font-semibold">Category</th>
              <th className="px-4 py-3 font-semibold">Site</th>
              <th className="px-4 py-3 font-semibold">Base pax</th>
              <th className="px-4 py-3 font-semibold">Portion</th>
              <th className="px-4 py-3 font-semibold">Estimated Cost</th>
              <th className="px-4 py-3 font-semibold">Cost/Pax</th>
              <th className="px-4 py-3 font-semibold">Target Food Cost Percentage</th>
              <th className="px-4 py-3 font-semibold">Sales Price Recommendation</th>
              <th className="px-4 py-3 font-semibold">Recipe details</th>
            </tr>
          </thead>
          <tbody>
            {paginatedRows.map((row, index) => {
              const selectedRecipe = recipeById.get(row.recipeId)
              const isDetailsOpen = expandedRows.includes(row.id)
              const basePax = selectedRecipe
                ? getRecipeBasePax(selectedRecipe)
                : 1
              const targetPortion = selectedRecipe
                ? getRecipeTargetPortion(selectedRecipe, row.portion)
                : 1
              const ingredients = selectedRecipe?.ingredients ?? []
              const estimatedTotalCost = selectedRecipe
                ? getCalculatorEstimatedCost(
                    row.id,
                    selectedRecipe,
                    row.portion,
                  )
                : undefined
              const estimatedCostPerPax =
                estimatedTotalCost !== undefined && targetPortion > 0
                  ? estimatedTotalCost / targetPortion
                  : undefined
              const rowTargetPercentage = Number(row.targetFoodCostPercentage)
              const isValidRowTargetPercentage =
                Number.isFinite(rowTargetPercentage) &&
                rowTargetPercentage > 0 &&
                rowTargetPercentage <= 100
              const rowSalesPriceRecommendation =
                estimatedCostPerPax !== undefined && isValidRowTargetPercentage
                  ? estimatedCostPerPax / (rowTargetPercentage / 100)
                  : undefined
              const recipeSuggestions = getRecipeSuggestions(row.recipeQuery)
              const rowNumber =
                (calculatorPage - 1) * CALCULATOR_ROWS_PER_PAGE + index + 1

              return (
                <Fragment key={row.id}>
                  <tr className="border-t border-border">
                    <td className="px-2 py-3">
                      <div className="flex justify-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(row.id)}
                          className="dm-x-button text-sm font-semibold leading-none"
                          aria-label="Remove calculator row"
                          title="Remove row"
                        >
                          X
                        </button>
                      </div>
                    </td>
                    <td className="px-2 py-3 text-center text-sm text-muted">
                      {rowNumber}
                    </td>
                    <td className="px-4 py-3 text-sm text-muted">
                      {selectedRecipe?.recipeCode ?? '-'}
                    </td>
                    <td className="px-4 py-3">
                      <input
                        type="text"
                        list={`calculator-recipe-options-${row.id}`}
                        value={row.recipeQuery}
                        onChange={(event) =>
                          updateRowRecipe(row.id, event.target.value)
                        }
                        placeholder={
                          sortedCalculatorRecipes.length === 0
                            ? 'No approved recipe available'
                            : 'Search recipe'
                        }
                        className="w-full min-w-[220px] rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                      />
                      <datalist id={`calculator-recipe-options-${row.id}`}>
                        {recipeSuggestions.map((recipe) => (
                          <option
                            key={getRecipeKey(recipe)}
                            value={getRecipeOptionLabel(recipe)}
                            label={`${recipe.category || '-'} | ${getRecipeSiteText(recipe)}`}
                          />
                        ))}
                      </datalist>
                    </td>
                    <td className="px-4 py-3 text-sm text-muted">
                      {selectedRecipe?.category || '-'}
                    </td>
                    <td className="px-4 py-3 text-sm text-muted">
                      {selectedRecipe ? getRecipeSiteText(selectedRecipe) : '-'}
                    </td>
                    <td className="px-4 py-3 text-sm text-muted">
                      {selectedRecipe ? basePax : '-'}
                    </td>
                    <td className="px-4 py-3">
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={row.portion === '' ? '' : String(row.portion)}
                        onChange={(event) =>
                          updateRowPortion(row.id, event.target.value)
                        }
                        placeholder={selectedRecipe ? String(basePax) : '0'}
                        className="w-full min-w-[120px] rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                      />
                    </td>
                    <td className="px-4 py-3 font-medium">
                      {formatPrice(estimatedTotalCost)}
                    </td>
                    <td className="px-4 py-3 font-medium">
                      {formatPrice(estimatedCostPerPax)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="0.01"
                          max="100"
                          step="0.01"
                          value={row.targetFoodCostPercentage}
                          onChange={(event) => {
                            const value = event.target.value
                            setCalculatorRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id
                                  ? { ...item, targetFoodCostPercentage: value }
                                  : item,
                              ),
                            )
                          }}
                          aria-label={`Target food cost percentage for recipe row ${rowNumber}`}
                          aria-invalid={row.targetFoodCostPercentage !== '' && !isValidRowTargetPercentage}
                          placeholder="Enter target"
                          className="w-32 rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                        />
                        <span>%</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-medium">
                      {formatPrice(rowSalesPriceRecommendation)}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        disabled={!selectedRecipe}
                        onClick={() => toggleRowDetails(row.id)}
                        className="rounded-md border border-primary bg-primary-soft px-3 py-2 text-xs font-semibold text-primary hover:bg-primary-soft/80 disabled:cursor-not-allowed disabled:opacity-60"
                        aria-expanded={isDetailsOpen}
                      >
                        {isDetailsOpen ? 'Hide details' : 'View details'}
                      </button>
                    </td>
                  </tr>

                  {isDetailsOpen ? (
                    <tr className="border-t border-border bg-background">
                      <td colSpan={13} className="px-4 py-4">
                        {!selectedRecipe ? (
                          <div className="rounded-md border border-border bg-surface p-4 text-sm text-muted">
                            Select a recipe to view calculation details.
                          </div>
                        ) : (
                          <div className="rounded-md border border-border bg-surface p-4">
                            <h3 className="font-semibold text-foreground">
                              Ingredients
                            </h3>
                            <p className="mt-1 text-xs text-muted">
                              Qty calculated from base pax ({basePax}) for{' '}
                              {targetPortion} portions.
                            </p>

                            {ingredients.length === 0 ? (
                              <div className="mt-3 rounded-md border border-border bg-background p-4 text-sm text-muted">
                                No ingredients for this recipe yet.
                              </div>
                            ) : (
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
                                      <th className="px-4 py-3 font-semibold">
                                        Vendor
                                      </th>
                                      <th className="px-4 py-3 font-semibold">
                                        Price
                                      </th>
                                      <th className="px-4 py-3 font-semibold">
                                        Ingredient Cost
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {ingredients.map((ingredient, idx) => {
                                      const ingredientQty = Number(ingredient.qty)
                                      const scaledQty = Number.isFinite(
                                        ingredientQty,
                                      )
                                        ? (ingredientQty * targetPortion) /
                                          basePax
                                        : 0
                                      const site = getRecipeSiteText(selectedRecipe)
                                      const productKey =
                                        getRecipeCalculatorVendorProductKey(
                                          ingredient.productCode,
                                          site,
                                        )
                                      const siteVendorOptions =
                                        vendorPricesByProductKey[productKey] ??
                                        []
                                      const siteVendorPending =
                                        !hasLoadedSiteVendorPrices(productKey) &&
                                        !vendorPriceErrorByProductKey[
                                          productKey
                                        ]
                                      const vendorLoading =
                                        vendorPriceLoadingByProductKey[
                                          productKey
                                        ] ?? false
                                      const vendorError =
                                        vendorPriceErrorByProductKey[
                                          productKey
                                        ] ?? ''
                                      const vendorSelectionKey =
                                        getIngredientVendorSelectionKey(
                                          row.id,
                                          idx,
                                          ingredient.productCode,
                                        )
                                      const useOtherSiteVendor =
                                        useOtherSiteVendorByIngredientKey[
                                          vendorSelectionKey
                                        ] ?? false
                                      const otherSiteVendorOptions =
                                        otherSiteVendorPricesByProductKey[
                                          productKey
                                        ] ?? []
                                      const otherSiteVendorLoading =
                                        otherSiteVendorPriceLoadingByProductKey[
                                          productKey
                                        ] ?? false
                                      const otherSiteVendorError =
                                        otherSiteVendorPriceErrorByProductKey[
                                          productKey
                                        ] ?? ''
                                      const vendorOptions = useOtherSiteVendor
                                        ? otherSiteVendorOptions
                                        : siteVendorOptions
                                      const selectedVendorKey =
                                        useOtherSiteVendor
                                          ? getSelectedOtherSiteVendorPriceKey(
                                              vendorSelectionKey,
                                              vendorOptions,
                                            )
                                          : getSelectedSiteVendorPriceKey(
                                              vendorSelectionKey,
                                              vendorOptions,
                                            )
                                      const selectedVendorPrice =
                                        vendorOptions.find(
                                          (option) =>
                                            option.key === selectedVendorKey,
                                        )
                                      const unitPrice = siteVendorPending
                                        ? undefined
                                        : getIngredientUnitPrice(
                                            ingredient,
                                            selectedVendorPrice,
                                          )
                                      const totalCost =
                                        unitPrice === undefined
                                          ? undefined
                                          : scaledQty * unitPrice

                                      return (
                                        <tr
                                          key={`${ingredient.productCode}-${idx}`}
                                          className="border-t border-border"
                                        >
                                          <td className="px-4 py-3 text-sm text-muted">
                                            {idx + 1}
                                          </td>
                                          <td className="px-4 py-3">
                                            {ingredient.productCode || '-'}
                                          </td>
                                          <td className="px-4 py-3">
                                            {ingredient.name || '-'}
                                          </td>
                                          <td className="px-4 py-3">
                                            {formatQuantity(scaledQty)}
                                          </td>
                                          <td className="px-4 py-3">
                                            {ingredient.unitOfMeasures
                                              ? formatUnitLabel(
                                                  ingredient.unitOfMeasures,
                                                )
                                              : '-'}
                                          </td>
                                          <td className="min-w-56 px-4 py-3">
                                            <select
                                              value={selectedVendorKey}
                                              onChange={(event) => {
                                                const nextValue =
                                                  event.target.value
                                                if (
                                                  nextValue ===
                                                  USE_OTHER_SITE_VENDOR_OPTION
                                                ) {
                                                  setUseOtherSiteVendorByIngredientKey(
                                                    (prev) => ({
                                                      ...prev,
                                                      [vendorSelectionKey]:
                                                        true,
                                                    }),
                                                  )
                                                  setSelectedVendorPriceByIngredientKey(
                                                    (prev) => ({
                                                      ...prev,
                                                      [vendorSelectionKey]: '',
                                                    }),
                                                  )
                                                  loadOtherSiteVendorPrices(
                                                    ingredient.productCode,
                                                    site,
                                                  ).catch(() => null)
                                                  return
                                                }
                                                setSelectedVendorPriceByIngredientKey(
                                                  (prev) => ({
                                                    ...prev,
                                                    [vendorSelectionKey]:
                                                      nextValue,
                                                  }),
                                                )
                                              }}
                                              disabled={
                                                vendorLoading ||
                                                otherSiteVendorLoading
                                              }
                                              className="w-56 rounded-xl border border-border bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20 disabled:cursor-not-allowed disabled:opacity-60"
                                            >
                                              {vendorLoading ? (
                                                <option value="">
                                                  Loading vendors...
                                                </option>
                                              ) : siteVendorOptions.length ===
                                                  0 && !useOtherSiteVendor ? (
                                                <>
                                                  <option value="">
                                                    {vendorError ||
                                                      'No vendor for this site'}
                                                  </option>
                                                  <option
                                                    value={
                                                      USE_OTHER_SITE_VENDOR_OPTION
                                                    }
                                                  >
                                                    Use vendor from other site
                                                  </option>
                                                </>
                                              ) : otherSiteVendorLoading ? (
                                                <option value="">
                                                  Loading vendors...
                                                </option>
                                              ) : useOtherSiteVendor &&
                                                vendorOptions.length === 0 ? (
                                                <option value="">
                                                  {otherSiteVendorError ||
                                                    'No vendor from other site'}
                                                </option>
                                              ) : useOtherSiteVendor ? (
                                                <option value="">
                                                  Select vendor
                                                </option>
                                              ) : vendorOptions.length === 0 ? (
                                                <option value="">
                                                  {vendorError || 'No vendor'}
                                                </option>
                                              ) : null}
                                              {vendorOptions.map((option) => (
                                                <option
                                                  key={option.key}
                                                  value={option.key}
                                                >
                                                  {formatVendorOptionLabel(
                                                    option,
                                                  )}
                                                </option>
                                              ))}
                                            </select>
                                          </td>
                                          <td className="px-4 py-3 font-medium">
                                            {formatPrice(unitPrice)}
                                          </td>
                                          <td className="px-4 py-3 font-medium">
                                            {formatPrice(totalCost)}
                                          </td>
                                        </tr>
                                      )
                                    })}
                                  </tbody>
                                  <tfoot className="bg-background">
                                    <tr className="border-t border-border">
                                      <td
                                        colSpan={7}
                                        className="px-4 py-3 text-center text-xs font-bold uppercase tracking-[0.18em] text-foreground"
                                      >
                                        Estimated Total Cost
                                      </td>
                                      <td className="px-4 py-3 font-semibold">
                                        {formatPrice(estimatedTotalCost)}
                                      </td>
                                    </tr>
                                    <tr className="border-t border-border">
                                      <td
                                        colSpan={7}
                                        className="px-4 py-3 text-center text-xs font-bold uppercase tracking-[0.18em] text-foreground"
                                      >
                                        Estimated Cost/Pax
                                      </td>
                                      <td className="px-4 py-3 font-semibold">
                                        {formatPrice(estimatedCostPerPax)}
                                      </td>
                                    </tr>
                                  </tfoot>
                                </table>
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              )
            })}
          </tbody>
          <tfoot className="bg-background">
            <tr className="border-t border-border">
              <th colSpan={8} scope="row" className="px-4 py-3 text-right font-semibold">
                Total Estimated Cost
              </th>
              <td colSpan={5} className="px-4 py-3 font-semibold">
                {formatPrice(totalEstimatedCost)}
              </td>
            </tr>
            <tr className="border-t border-border">
              <th colSpan={8} scope="row" className="px-4 py-3 text-right font-semibold">
                Total Cost/Pax
              </th>
              <td colSpan={5} className="px-4 py-3 font-semibold">
                {formatPrice(totalCostPerPax)}
              </td>
            </tr>
            <tr className="border-t border-border">
              <th colSpan={8} scope="row" className="px-4 py-3 text-right font-semibold">
                <label htmlFor="calculator-target-food-cost">Target Food Cost Percentage</label>
              </th>
              <td colSpan={5} className="px-4 py-3">
                <div className="flex items-center gap-2">
                  <input
                    id="calculator-target-food-cost"
                    type="number"
                    min="0.01"
                    max="100"
                    step="0.01"
                    value={targetFoodCostPercentage}
                    onChange={(event) => setTargetFoodCostPercentage(event.target.value)}
                    aria-invalid={targetFoodCostPercentage !== '' && !isValidTargetPercentage}
                    placeholder="Enter target"
                    className="w-32 rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  />
                  <span>%</span>
                </div>
              </td>
            </tr>
            <tr className="border-t border-border">
              <th colSpan={8} scope="row" className="px-4 py-3 text-right font-semibold">
                Sales Price Recommendation (Package)
              </th>
              <td colSpan={5} className="px-4 py-3 font-semibold">
                {formatPrice(salesPriceRecommendation)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="border-t border-border bg-white px-5 py-4 text-center">
        <button
          type="button"
          onClick={handleAddRow}
          className="inline-flex items-center gap-2 rounded-md border border-primary bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-primary-hover"
        >
          <i className="bi bi-plus-circle text-base" aria-hidden="true" />
          <span>Add row</span>
        </button>
      </div>
    </section>
  )

  if (embedded) return calculatorCard

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div>
          <PageHeading className="text-2xl font-semibold">Calculator Recipe</PageHeading>
        </div>
      </div>

      {calculatorCard}
    </div>
  )
}

const SuperadminMenuManagementPage = () => {
  const { accessToken, user } = useAuth()
  const [searchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const [activeTab, setActiveTab] = useState<MenuManagementTab>(() =>
    isMenuManagementTab(tabParam) ? tabParam : 'recipes',
  )
  const [recipes, setRecipes] = useState<Recipe[]>([])
  const [recipeCategories, setRecipeCategories] = useState<string[]>([])
  const [siteOptions, setSiteOptions] = useState<SiteOption[]>([])
  const [recipeMeta, setRecipeMeta] = useState<TableMeta>(emptyMeta)
  const recipeExport = useRecipeExportSelection(accessToken, user?.id ?? user?.email, { loading: recipeMeta.loading })
  const [recipeSearchInput, setRecipeSearchInput] = useState('')
  const [recipeSearch, setRecipeSearch] = useState('')
  const [recipeStatus, setRecipeStatus] = useState<'' | RecipeStatus>('')
  const [approvalStatus, setApprovalStatus] = useState<'' | ApprovalStatus>('')
  const [recipeCategory, setRecipeCategory] = useState('')
  const [recipeSite, setRecipeSite] = useState('')
  const [multiVersionOnly, setMultiVersionOnly] = useState(false)
  const recipeListRequest = useRef(0)
  const { sites: recipeSites, error: recipeSiteError } = useRecipeSiteOptions(accessToken)
  const [selectedRecipeId, setSelectedRecipeId] = useState<string | null>(null)
  const [selectedRecipeVendorPricesByProductKey, setSelectedRecipeVendorPricesByProductKey] =
    useState<Record<string, RawMaterialVendorPriceOption[]>>({})
  const [selectedRecipeVendorPriceLoadingByProductKey, setSelectedRecipeVendorPriceLoadingByProductKey] =
    useState<Record<string, boolean>>({})
  const [recipeMessage, setRecipeMessage] = useState('')
  const [recipeRejectTarget, setRecipeRejectTarget] = useState<Recipe | null>(
    null,
  )
  const [recipeRejectReason, setRecipeRejectReason] = useState('')
  const [recipeRejectError, setRecipeRejectError] = useState('')
  const [recipeRejectSubmitting, setRecipeRejectSubmitting] = useState(false)
  const [editingRecipe, setEditingRecipe] = useState<BaseRecipe | null>(null)
  const [recipeImportOpen, setRecipeImportOpen] = useState(false)
  const [recipeImportFile, setRecipeImportFile] = useState<File | null>(null)
  const [recipeImportError, setRecipeImportError] = useState('')
  const [recipeImportResult, setRecipeImportResult] = useState<RecipeImportSummaryResult | null>(null)
  const [recipeImporting, setRecipeImporting] = useState(false)
  const [recipeCostSyncing, setRecipeCostSyncing] = useState(false)
  const [recipeConversionSyncing, setRecipeConversionSyncing] = useState(false)

  const [categories, setCategories] = useState<Category[]>([])
  const [categoryMeta, setCategoryMeta] = useState<TableMeta>(emptyMeta)
  const [categorySearchInput, setCategorySearchInput] = useState('')
  const [categorySearch, setCategorySearch] = useState('')
  const [categoryStatus, setCategoryStatus] =
    useState<CategoryStatusFilter>('active')
  const [categoryModalOpen, setCategoryModalOpen] = useState(false)
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(
    null,
  )
  const [categoryForm, setCategoryForm] =
    useState<CategoryForm>(emptyCategoryForm)
  const [categoryFormError, setCategoryFormError] = useState('')
  const [categoryMessage, setCategoryMessage] = useState('')

  const [rawMaterials, setRawMaterials] = useState<RawMaterial[]>([])
  const [rawMaterialMeta, setRawMaterialMeta] = useState<TableMeta>(emptyMeta)
  const [rawMaterialSearchInput, setRawMaterialSearchInput] = useState('')
  const [rawMaterialSearch, setRawMaterialSearch] = useState('')
  const [rawMaterialExporting, setRawMaterialExporting] = useState(false)
  const [rawMaterialExportError, setRawMaterialExportError] = useState('')
  const [rawMaterialActionsOpen, setRawMaterialActionsOpen] = useState(false)
  const rawMaterialActionsRef = useRef<HTMLDivElement>(null)
  const rawMaterialActionsButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!rawMaterialActionsOpen) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !rawMaterialActionsRef.current?.contains(event.target)) {
        setRawMaterialActionsOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setRawMaterialActionsOpen(false)
        rawMaterialActionsButtonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [rawMaterialActionsOpen])
  const [rawMaterialModalOpen, setRawMaterialModalOpen] = useState(false)
  const [rawMaterialUnitOptions, setRawMaterialUnitOptions] = useState<string[]>([])
  const [rawMaterialUnitsLoading, setRawMaterialUnitsLoading] = useState(false)
  const [rawMaterialUnitsError, setRawMaterialUnitsError] = useState('')
  const [rawMaterialUnitsRetry, setRawMaterialUnitsRetry] = useState(0)
  const [editingRawMaterialId, setEditingRawMaterialId] = useState<
    string | null
  >(null)
  const [rawMaterialForm, setRawMaterialForm] =
    useState<RawMaterialForm>(emptyRawMaterialForm)
  const [rawMaterialFormError, setRawMaterialFormError] = useState('')
  const [rawMaterialMessage, setRawMaterialMessage] = useState('')
  const [rawMaterialImportOpen, setRawMaterialImportOpen] = useState(false)
  const [rawMaterialImportFile, setRawMaterialImportFile] =
    useState<File | null>(null)
  const [rawMaterialImportError, setRawMaterialImportError] = useState('')
  const [rawMaterialImportMessage, setRawMaterialImportMessage] = useState('')
  const [rawMaterialImporting, setRawMaterialImporting] = useState(false)
  const [rawMaterialImportJobId, setRawMaterialImportJobId] =
    useState<string | null>(null)
  const [rawMaterialImportCancelling, setRawMaterialImportCancelling] =
    useState(false)
  const [rawMaterialImportResult, setRawMaterialImportResult] =
    useState<RawMaterialImportResult | null>(null)
  const [rawMaterialPriceUploadOpen, setRawMaterialPriceUploadOpen] =
    useState(false)
  const [rawMaterialPriceUploadFile, setRawMaterialPriceUploadFile] =
    useState<File | null>(null)
  const [rawMaterialPriceUploadError, setRawMaterialPriceUploadError] =
    useState('')
  const [rawMaterialPriceUploadMessage, setRawMaterialPriceUploadMessage] =
    useState('')
  const [rawMaterialPriceUploading, setRawMaterialPriceUploading] =
    useState(false)
  const [rawMaterialVendorOptionsByCode, setRawMaterialVendorOptionsByCode] =
    useState<Record<string, RawMaterialVendorPriceOption[]>>({})
  const [rawMaterialVendorLoadingByCode, setRawMaterialVendorLoadingByCode] =
    useState<Record<string, boolean>>({})
  const [rawMaterialVendorErrorByCode, setRawMaterialVendorErrorByCode] =
    useState<Record<string, string>>({})
  const [selectedRawMaterialVendorByCode, setSelectedRawMaterialVendorByCode] =
    useState<Record<string, string>>({})

  useEffect(() => {
    const nextTab = isMenuManagementTab(tabParam) ? tabParam : 'recipes'
    setActiveTab((current) => (current === nextTab ? current : nextTab))
  }, [tabParam])

  const selectedRecipe = useMemo(
    () =>
      selectedRecipeId === null
        ? null
        : recipes.find((recipe) => getRecipeKey(recipe) === selectedRecipeId) ??
          null,
    [recipes, selectedRecipeId],
  )

  const selectedRecipeIngredients = selectedRecipe?.ingredients ?? []
  const selectedRecipeSales = selectedRecipe
    ? getRecipeSalesRecommendation(selectedRecipe)
    : null
  const siteNameByCode = useMemo(() => {
    const map = new Map<string, string>()
    siteOptions.forEach((site) => {
      if (site.code) map.set(site.code, site.name || site.code)
    })
    return map
  }, [siteOptions])
  const createdByLabel = selectedRecipe
    ? formatActorLabel(
        selectedRecipe.createdByName,
        selectedRecipe.createdByEmail,
        selectedRecipe.createdBy,
      )
    : 'Unknown'
  const updatedByLabel = selectedRecipe
    ? formatActorLabel(
        selectedRecipe.updatedByName ?? selectedRecipe.createdByName,
        selectedRecipe.updatedByEmail ?? selectedRecipe.createdByEmail,
        selectedRecipe.updatedBy ?? selectedRecipe.createdBy,
      )
    : 'Unknown'
  const getRecipeSiteLabel = (recipe: Recipe) => {
    const siteName = recipe.siteName?.trim()
    if (siteName) return siteName
    const siteCode = recipe.site?.trim()
    if (!siteCode) return 'All sites'
    return siteNameByCode.get(siteCode) ?? siteCode
  }

  useEffect(() => {
    if (!selectedRecipe || !accessToken) {
      setSelectedRecipeVendorPricesByProductKey({})
      setSelectedRecipeVendorPriceLoadingByProductKey({})
      return
    }

    const site = selectedRecipe.site?.trim() || selectedRecipe.siteName?.trim()
    const productCodes = Array.from(
      new Set(
        (selectedRecipe.ingredients ?? [])
          .map((ingredient) => ingredient.productCode?.trim() ?? '')
          .filter(Boolean),
      ),
    )
    let active = true

    setSelectedRecipeVendorPriceLoadingByProductKey(
      Object.fromEntries(
        productCodes.map((productCode) => [
          getRecipeCalculatorVendorProductKey(productCode, site),
          true,
        ]),
      ),
    )

    Promise.all(
      productCodes.map(async (productCode) => {
        const params = site ? `?site=${encodeURIComponent(site)}` : ''
        const data = await apiFetch<RawMaterialVendorPriceApi[]>(
          `/raw-materials/${encodeURIComponent(productCode)}/vendor-prices${params}`,
          undefined,
          accessToken,
        )
        const options = sortVendorPriceOptions(
          (data ?? [])
            .map(mapRawMaterialVendorPriceOption)
            .filter(
              (option): option is RawMaterialVendorPriceOption => option !== null,
            ),
        )
        return {
          key: getRecipeCalculatorVendorProductKey(productCode, site),
          options,
        }
      }),
    )
      .then((results) => {
        if (!active) return
        setSelectedRecipeVendorPricesByProductKey(
          Object.fromEntries(results.map(({ key, options }) => [key, options])),
        )
      })
      .catch((error) => {
        if (!active) return
        console.error('Failed to load recipe ingredient vendors:', error)
        setSelectedRecipeVendorPricesByProductKey({})
      })
      .finally(() => {
        if (!active) return
        setSelectedRecipeVendorPriceLoadingByProductKey({})
      })

    return () => {
      active = false
    }
  }, [accessToken, selectedRecipe])

  const fetchSiteOptions = useCallback(async () => {
    if (!accessToken) {
      setSiteOptions([])
      return
    }

    try {
      const data = await apiFetch<{ items?: SiteApi[] }>(
        '/superadmin/sites?limit=200',
        undefined,
        accessToken,
      )
      setSiteOptions(
        (data.items ?? []).map(mapSite).filter((site) => site.id && site.code),
      )
    } catch {
      setSiteOptions([])
    }
  }, [accessToken])

  const fetchRecipeCategories = useCallback(async () => {
    if (!accessToken) {
      setRecipeCategories([])
      return
    }

    try {
      const data = await apiFetch<string[]>(
        '/recipes/categories',
        undefined,
        accessToken,
      )
      setRecipeCategories(data ?? [])
    } catch {
      setRecipeCategories([])
    }
  }, [accessToken])

  const fetchRecipes = useCallback(
    async (page = 1, limit = DEFAULT_LIMIT, searchValue = recipeSearch) => {
      const request = ++recipeListRequest.current
      if (!accessToken) {
        setRecipeMeta((prev) => ({
          ...prev,
          loading: false,
          error: 'Please log in first to load recipe data.',
        }))
        return
      }

      setRecipeMeta((prev) => ({ ...prev, page, limit, loading: true, error: '' }))
      try {
        const params = new URLSearchParams()
        params.set('page', String(page))
        params.set('limit', String(limit))
        if (searchValue.trim()) params.set('search', searchValue.trim())
        if (recipeStatus) params.set('status', recipeStatus)
        if (approvalStatus) params.set('approvalStatus', approvalStatus)
        if (recipeCategory) params.set('category', recipeCategory)
        if (recipeSite) params.set('siteFilter', recipeSite)
        if (multiVersionOnly) params.set('multiVersionOnly', 'true')

        const data = await apiFetch<{
          items?: Recipe[]
          total?: number
          page?: number
          limit?: number
          totalPages?: number
        }>(`/recipes?${params.toString()}`, undefined, accessToken)

        if (request !== recipeListRequest.current) return

        const total = data.total ?? 0
        const nextLimit = data.limit ?? limit
        setRecipes(data.items ?? [])
        setRecipeMeta({
          page: data.page ?? page,
          limit: nextLimit,
          total,
          totalPages:
            data.totalPages ?? Math.max(1, Math.ceil(total / nextLimit)),
          loading: false,
          error: '',
        })
      } catch (error) {
        if (request !== recipeListRequest.current) return

        const message =
          error instanceof Error ? error.message : 'Failed to load recipe data.'
        setRecipes([])
        setRecipeMeta((prev) => ({
          ...prev,
          loading: false,
          error: message,
        }))
      }
    },
    [accessToken, approvalStatus, multiVersionOnly, recipeCategory, recipeSearch, recipeStatus, recipeSite],
  )

  const fetchCategories = useCallback(
    async (page = 1, limit = DEFAULT_LIMIT, searchValue = categorySearch) => {
      if (!accessToken) {
        setCategoryMeta((prev) => ({
          ...prev,
          loading: false,
          error: 'Please log in first to load categories.',
        }))
        return
      }

      setCategoryMeta((prev) => ({ ...prev, page, limit, loading: true, error: '' }))
      try {
        const params = new URLSearchParams()
        params.set('page', String(page))
        params.set('limit', String(limit))
        params.set('isActive', categoryStatus === 'active' ? 'true' : 'false')
        if (searchValue.trim()) params.set('search', searchValue.trim())

        const data = await apiFetch<{
          items?: CategoryApi[]
          total?: number
          page?: number
          limit?: number
          totalPages?: number
        }>(`/categories?${params.toString()}`, undefined, accessToken)

        const total = data.total ?? 0
        const nextLimit = data.limit ?? limit
        setCategories(
          (data.items ?? []).map(mapCategory).filter((category) => category.id),
        )
        setCategoryMeta({
          page: data.page ?? page,
          limit: nextLimit,
          total,
          totalPages:
            data.totalPages ?? Math.max(1, Math.ceil(total / nextLimit)),
          loading: false,
          error: '',
        })
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Failed to load categories.'
        setCategories([])
        setCategoryMeta((prev) => ({
          ...prev,
          loading: false,
          error: message,
        }))
      }
    },
    [accessToken, categorySearch, categoryStatus],
  )

  const fetchRawMaterials = useCallback(
    async (
      page = 1,
      limit = DEFAULT_LIMIT,
      searchValue = rawMaterialSearch,
    ) => {
      if (!accessToken) {
        setRawMaterialMeta((prev) => ({
          ...prev,
          loading: false,
          error: 'Please log in first to load raw material data.',
        }))
        return
      }

      setRawMaterialMeta((prev) => ({ ...prev, page, limit, loading: true, error: '' }))
      try {
        const params = new URLSearchParams()
        params.set('page', String(page))
        params.set('limit', String(limit))
        if (searchValue.trim()) params.set('search', searchValue.trim())

        const data = await apiFetch<{
          items?: RawMaterialApi[]
          total?: number
          page?: number
          limit?: number
          totalPages?: number
        }>(`/raw-materials?${params.toString()}`, undefined, accessToken)

        const total = data.total ?? 0
        const nextLimit = data.limit ?? limit
        const nextRawMaterials = (data.items ?? [])
          .map(mapRawMaterial)
          .filter((rawMaterial) => rawMaterial.id)
        setRawMaterials(nextRawMaterials)
        setRawMaterialVendorOptionsByCode({})
        setRawMaterialVendorLoadingByCode({})
        setRawMaterialVendorErrorByCode({})
        setSelectedRawMaterialVendorByCode({})
        setRawMaterialMeta({
          page: data.page ?? page,
          limit: nextLimit,
          total,
          totalPages:
            data.totalPages ?? Math.max(1, Math.ceil(total / nextLimit)),
          loading: false,
          error: '',
        })
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : 'Failed to load raw material data.'
        setRawMaterials([])
        setRawMaterialVendorOptionsByCode({})
        setRawMaterialVendorLoadingByCode({})
        setRawMaterialVendorErrorByCode({})
        setSelectedRawMaterialVendorByCode({})
        setRawMaterialMeta((prev) => ({
          ...prev,
          loading: false,
          error: message,
        }))
      }
    },
    [accessToken, rawMaterialSearch],
  )

  const loadRawMaterialVendorPrices = useCallback(
    async (rawMaterial: RawMaterial) => {
      if (!accessToken) return

      const productCode = rawMaterial.productCode.trim()
      const productKey = getRawMaterialVendorProductKey(productCode)
      if (!productCode || !productKey) return
      if (
        Object.prototype.hasOwnProperty.call(
          rawMaterialVendorOptionsByCode,
          productKey,
        ) ||
        rawMaterialVendorLoadingByCode[productKey]
      ) {
        return
      }

      setRawMaterialVendorLoadingByCode((prev) => ({
        ...prev,
        [productKey]: true,
      }))
      setRawMaterialVendorErrorByCode((prev) => ({
        ...prev,
        [productKey]: '',
      }))

      try {
        const data = await apiFetch<RawMaterialVendorPriceApi[]>(
          `/raw-materials/${encodeURIComponent(productCode)}/vendor-prices`,
          undefined,
          accessToken,
        )
        const optionsByKey = new Map<string, RawMaterialVendorPriceOption>()
        const mappedOptions = (data ?? [])
          .map(mapRawMaterialVendorPriceOption)
          .filter(
            (option): option is RawMaterialVendorPriceOption =>
              option !== null,
          )
        mappedOptions.forEach((option) => {
          optionsByKey.set(option.key, option)
        })

        const options = Array.from(optionsByKey.values()).sort((a, b) =>
          [
            a.vendor,
            String(a.price ?? ''),
          ]
            .join(' ')
            .localeCompare(
              [b.vendor, String(b.price ?? '')].join(' '),
            ),
        )

        setRawMaterialVendorOptionsByCode((prev) => ({
          ...prev,
          [productKey]: options,
        }))
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Failed to load vendors.'
        setRawMaterialVendorOptionsByCode((prev) => ({
          ...prev,
          [productKey]: [],
        }))
        setRawMaterialVendorErrorByCode((prev) => ({
          ...prev,
          [productKey]: message,
        }))
      } finally {
        setRawMaterialVendorLoadingByCode((prev) => ({
          ...prev,
          [productKey]: false,
        }))
      }
    },
    [
      accessToken,
      rawMaterialVendorLoadingByCode,
      rawMaterialVendorOptionsByCode,
    ],
  )

  useEffect(() => {
    fetchSiteOptions().catch(() => null)
  }, [fetchSiteOptions])

  useEffect(() => {
    fetchRecipeCategories().catch(() => null)
  }, [fetchRecipeCategories])

  useEffect(() => {
    fetchRecipes(1, DEFAULT_LIMIT, recipeSearch).catch(() => null)
  }, [fetchRecipes, recipeSearch])

  useEffect(() => {
    fetchCategories(1, DEFAULT_LIMIT, categorySearch).catch(() => null)
  }, [fetchCategories, categorySearch])

  useEffect(() => {
    fetchRawMaterials(1, DEFAULT_LIMIT, rawMaterialSearch).catch(() => null)
  }, [fetchRawMaterials, rawMaterialSearch])

  useEffect(() => {
    if (activeTab !== 'raw-materials') return

    const seenProductKeys = new Set<string>()
    rawMaterials.forEach((rawMaterial) => {
      const productKey = getRawMaterialVendorProductKey(
        rawMaterial.productCode,
      )
      if (!productKey || seenProductKeys.has(productKey)) return
      seenProductKeys.add(productKey)
      loadRawMaterialVendorPrices(rawMaterial).catch(() => null)
    })
  }, [activeTab, loadRawMaterialVendorPrices, rawMaterials])

  const applyRecipeSearch = () => {
    setRecipeSearch(recipeSearchInput.trim())
    setRecipeMeta((prev) => ({ ...prev, page: 1 }))
  }

  const applyCategorySearch = () => {
    setCategorySearch(categorySearchInput.trim())
    setCategoryMeta((prev) => ({ ...prev, page: 1 }))
  }

  const exportRawMaterials = async () => {
    if (!accessToken || rawMaterialExporting) return
    setRawMaterialExporting(true)
    setRawMaterialExportError('')
    try {
      const params = new URLSearchParams()
      if (rawMaterialSearch) params.set('search', rawMaterialSearch)
      const blob = await apiFetchBlob(`/raw-materials/export?${params.toString()}`, accessToken)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      try {
        link.href = url
        link.download = 'raw-materials.xlsx'
        document.body.appendChild(link)
        link.click()
      } finally {
        link.remove()
        URL.revokeObjectURL(url)
      }
    } catch (error) {
      setRawMaterialExportError(error instanceof Error ? error.message : 'Failed to export raw materials.')
    } finally {
      setRawMaterialExporting(false)
    }
  }

  const applyRawMaterialSearch = () => {
    setRawMaterialSearch(rawMaterialSearchInput.trim())
    setRawMaterialMeta((prev) => ({ ...prev, page: 1 }))
  }

  const toggleRecipeActive = async (recipe: Recipe) => {
    if (!accessToken) return
    const recipeId = recipe.id ?? recipe._id
    if (!recipeId) return

    const nextActive = !(recipe.isActive ?? true)
    try {
      await apiFetch(
        `/recipes/${recipeId}/active`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive: nextActive }),
        },
        accessToken,
      )
      setRecipeMessage(nextActive ? 'Recipe enabled.' : 'Recipe disabled.')
      setRecipes((prev) =>
        prev.map((item) =>
          (item.id ?? item._id) === recipeId
            ? { ...item, isActive: nextActive }
            : item,
        ),
      )
      setRecipeMeta((prev) => ({ ...prev, error: '' }))
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to update recipe.'
      setRecipeMeta((prev) => ({ ...prev, error: message }))
    }
  }

  const deleteRecipe = async (recipe: Recipe) => {
    if (!accessToken) return
    const recipeId = recipe.id ?? recipe._id
    if (!recipeId) return

    const ok = window.confirm(`Delete ${recipe.name}?`)
    if (!ok) return

    try {
      await apiFetch(`/recipes/${recipeId}`, { method: 'DELETE' }, accessToken)
      setRecipeMessage('Recipe deleted.')
      setSelectedRecipeId((current) =>
        current === getRecipeKey(recipe) ? null : current,
      )
      fetchRecipes(multiVersionOnly ? 1 : recipeMeta.page, recipeMeta.limit, recipeSearch).catch(
        () => null,
      )
      fetchRecipeCategories().catch(() => null)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to delete recipe.'
      setRecipeMeta((prev) => ({ ...prev, error: message }))
    }
  }

  const openEditRecipe = (recipe: Recipe) => {
    const recipeId = recipe.id ?? recipe._id
    if (!recipeId) return

    setEditingRecipe({
      id: recipeId,
      recipeCode: recipe.recipeCode,
      version: recipe.version,
      name: recipe.name,
      site: recipe.site,
      category: recipe.category,
      description: recipe.description ?? '',
      cookingMethod: recipe.cookingMethod ?? [],
      portionSize: recipe.portionSize,
      targetFoodCostPercentage: recipe.targetFoodCostPercentage,
      approvalStatus: recipe.approvalStatus,
      ingredients: (recipe.ingredients ?? []).map((ingredient) => ({
        ...ingredient,
        productCode: ingredient.productCode ?? '',
        name: ingredient.name ?? '',
        unitOfMeasures: ingredient.unitOfMeasures ?? '',
        qty: Number.isFinite(Number(ingredient.qty))
          ? Number(ingredient.qty)
          : 0,
      })),
    })
  }

  const closeEditRecipe = () => {
    setEditingRecipe(null)
  }

  const handleRecipeSaved = (message: string) => {
    setRecipeMessage(message)
    fetchRecipes(recipeMeta.page, recipeMeta.limit, recipeSearch).catch(
      () => null,
    )
    fetchRecipeCategories().catch(() => null)
  }

  const syncRecipeConversions = async () => {
    if (!accessToken || recipeConversionSyncing || recipeCostSyncing) return

    setRecipeConversionSyncing(true)
    setRecipeMessage('')
    setRecipeMeta((prev) => ({ ...prev, error: '' }))
    try {
      const result = await apiFetch<{
        updatedRecipes: number
        updatedIngredients: number
        skippedManual: number
        skippedIncomplete: number
        skippedMissingConversion: number
        skippedConcurrentRecipes: number
      }>(
        '/recipes/ingredient-conversions/sync',
        { method: 'PATCH' },
        accessToken,
      )
      setRecipeMessage(
        `Synced conversion for ${result.updatedIngredients} ingredients across ${result.updatedRecipes} approved, submitted, or rejected recipes. ` +
        `Skipped: ${result.skippedManual} manual quantities, ${result.skippedIncomplete} ingredients without raw material or production quantity/unit, ` +
        `${result.skippedMissingConversion} missing conversions, ${result.skippedConcurrentRecipes} recipes changed during sync.`,
      )
      await fetchRecipes(recipeMeta.page, recipeMeta.limit, recipeSearch)
    } catch (error) {
      setRecipeMeta((prev) => ({
        ...prev,
        error: error instanceof Error ? error.message : 'Failed to sync recipe conversions.',
      }))
    } finally {
      setRecipeConversionSyncing(false)
    }
  }

  const syncRecipeCosts = async () => {
    if (!accessToken || recipeCostSyncing) return

    setRecipeCostSyncing(true)
    setRecipeMessage('')
    setRecipeMeta((prev) => ({ ...prev, error: '' }))
    try {
      const result = await syncSharedCosts(accessToken)
      setRecipeMessage(
        `Synced ${result.updatedRecipes} recipes and ${result.updatedDrafts} production drafts.`,
      )
      fetchRecipes(recipeMeta.page, recipeMeta.limit, recipeSearch).catch(
        () => null,
      )
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to sync recipe costs.'
      setRecipeMeta((prev) => ({ ...prev, error: message }))
    } finally {
      setRecipeCostSyncing(false)
    }
  }

  const openRecipeImportModal = () => {
    setRecipeImportError('')
    setRecipeImportResult(null)
    setRecipeImportFile(null)
    setRecipeImportOpen(true)
  }

  const closeRecipeImportModal = () => {
    if (recipeImporting) return
    setRecipeImportOpen(false)
  }

  const handleRecipeImportFileChange = (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const nextFile = event.target.files?.[0] ?? null
    setRecipeImportResult(null)

    if (!nextFile) {
      setRecipeImportFile(null)
      setRecipeImportError('')
      return
    }

    const isExcelFile = /\.(xlsx|xls)$/i.test(nextFile.name)
    if (!isExcelFile) {
      setRecipeImportFile(null)
      setRecipeImportError('File must be .xlsx or .xls')
      return
    }

    setRecipeImportFile(nextFile)
    setRecipeImportError('')
  }

  const handleImportRecipes = async () => {
    if (!accessToken) return
    if (!recipeImportFile) {
      setRecipeImportError('Select an Excel file first.')
      setRecipeImportResult(null)
      return
    }

    setRecipeImporting(true)
    setRecipeImportError('')
    setRecipeImportResult(null)

    try {
      const formData = new FormData()
      formData.append('file', recipeImportFile)
      const result = await apiFetch<RecipeImportResult>(
        `/recipes/import${recipeSite ? `?site=${encodeURIComponent(recipeSite)}` : ''}`,
        {
          method: 'POST',
          body: formData,
        },
        accessToken,
      )
      setRecipeImportResult({ ...result, fileName: recipeImportFile.name })
      setRecipeImportFile(null)
      fetchRecipes(1, recipeMeta.limit, recipeSearch).catch(() => null)
      fetchRecipeCategories().catch(() => null)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to import recipes.'
      setRecipeImportError(message)
      setRecipeImportResult(null)
    } finally {
      setRecipeImporting(false)
    }
  }

  const approveRecipe = async (recipe: Recipe) => {
    if (!accessToken) return
    const recipeId = recipe.id ?? recipe._id
    if (!recipeId) return

    try {
      await apiFetch(`/recipes/${recipeId}/approve`, { method: 'PATCH' }, accessToken)
      handleRecipeSaved('Recipe approved.')
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to approve recipe.'
      setRecipeMeta((prev) => ({ ...prev, error: message }))
    }
  }

  const openRecipeRejectModal = (recipe: Recipe) => {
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

  const rejectRecipe = async () => {
    if (!accessToken || !recipeRejectTarget) return
    const recipeId = recipeRejectTarget.id ?? recipeRejectTarget._id
    const reason = recipeRejectReason.trim()
    if (!recipeId) return
    if (!reason) {
      setRecipeRejectError('Notes wajib diisi.')
      return
    }

    setRecipeRejectSubmitting(true)
    try {
      await apiFetch(
        `/recipes/${recipeId}/reject`,
        {
          method: 'PATCH',
          body: JSON.stringify({ reason }),
        },
        accessToken,
      )
      handleRecipeSaved('Recipe rejected.')
      setRecipeRejectTarget(null)
      setRecipeRejectReason('')
      setRecipeRejectError('')
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to reject recipe.'
      setRecipeRejectError(message)
    } finally {
      setRecipeRejectSubmitting(false)
    }
  }

  const openCreateCategory = () => {
    setEditingCategoryId(null)
    setCategoryForm(emptyCategoryForm)
    setCategoryFormError('')
    setCategoryMessage('')
    setCategoryModalOpen(true)
  }

  const startEditCategory = (category: Category) => {
    setEditingCategoryId(category.id)
    setCategoryForm({
      name: category.name,
      isActive: category.isActive,
    })
    setCategoryFormError('')
    setCategoryMessage('')
    setCategoryModalOpen(true)
  }

  const closeCategoryModal = () => {
    setCategoryModalOpen(false)
    setEditingCategoryId(null)
    setCategoryFormError('')
  }

  const updateCategoryForm = (
    field: keyof CategoryForm,
    value: string | boolean,
  ) => {
    setCategoryForm((prev) => ({ ...prev, [field]: value }))
  }

  const saveCategory = async () => {
    if (!accessToken) return
    const name = categoryForm.name.trim()
    if (!name) {
      setCategoryFormError('Category name is required.')
      return
    }

    try {
      if (editingCategoryId) {
        await apiFetch(
          `/categories/${editingCategoryId}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              name,
              isActive: categoryForm.isActive,
            }),
          },
          accessToken,
        )
        setCategoryMessage('Category updated.')
      } else {
        await apiFetch(
          '/categories',
          {
            method: 'POST',
            body: JSON.stringify({
              name,
              isActive: categoryForm.isActive,
            }),
          },
          accessToken,
        )
        setCategoryMessage('Category created.')
      }

      closeCategoryModal()
      fetchCategories(categoryMeta.page, categoryMeta.limit, categorySearch).catch(
        () => null,
      )
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to save category.'
      setCategoryFormError(message)
    }
  }

  const toggleCategoryStatus = async (category: Category) => {
    if (!accessToken) return
    const nextActive = !category.isActive
    try {
      await apiFetch(
        `/categories/${category.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive: nextActive }),
        },
        accessToken,
      )
      setCategoryMessage(
        category.isActive ? 'Category disabled.' : 'Category activated.',
      )
      setCategories((prev) =>
        prev
          .map((item) =>
            item.id === category.id ? { ...item, isActive: nextActive } : item,
          )
          .filter((item) =>
            categoryStatus === 'active' ? item.isActive : !item.isActive,
          ),
      )
      setCategoryMeta((prev) => ({
        ...prev,
        total: Math.max(0, prev.total - 1),
        error: '',
      }))
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to update category.'
      setCategoryMeta((prev) => ({ ...prev, error: message }))
    }
  }

  useEffect(() => {
    if (!rawMaterialModalOpen || !accessToken) return
    let cancelled = false
    const fetchUnits = async () => {
      setRawMaterialUnitsLoading(true)
      setRawMaterialUnitsError('')
      setRawMaterialUnitOptions([])
      try {
        const data = await apiFetch<string[]>(
          '/raw-materials/unit-options',
          undefined,
          accessToken,
        )
        if (!cancelled) setRawMaterialUnitOptions((data ?? []).filter(Boolean))
      } catch (error) {
        if (!cancelled) {
          setRawMaterialUnitsError(
            error instanceof Error ? error.message : 'Failed to load SR UOM options.',
          )
        }
      } finally {
        if (!cancelled) setRawMaterialUnitsLoading(false)
      }
    }
    void fetchUnits()
    return () => { cancelled = true }
  }, [accessToken, rawMaterialModalOpen, rawMaterialUnitsRetry])

  const openCreateRawMaterial = () => {
    setEditingRawMaterialId(null)
    setRawMaterialForm(emptyRawMaterialForm)
    setRawMaterialFormError('')
    setRawMaterialMessage('')
    setRawMaterialModalOpen(true)
  }

  const startEditRawMaterial = (rawMaterial: RawMaterial) => {
    setEditingRawMaterialId(rawMaterial.id)
    setRawMaterialForm({
      productCode: rawMaterial.productCode,
      name: rawMaterial.name,
      unitOfMeasures: rawMaterial.unitOfMeasures,
    })
    setRawMaterialFormError('')
    setRawMaterialMessage('')
    setRawMaterialModalOpen(true)
  }

  const closeRawMaterialModal = () => {
    setRawMaterialModalOpen(false)
    setEditingRawMaterialId(null)
    setRawMaterialFormError('')
  }

  const updateRawMaterialForm = (
    field: keyof RawMaterialForm,
    value: string,
  ) => {
    setRawMaterialForm((prev) => ({ ...prev, [field]: value }))
  }

  const saveRawMaterial = async () => {
    if (!accessToken) return
    const payload = {
      productCode: rawMaterialForm.productCode.trim(),
      name: rawMaterialForm.name.trim(),
      unitOfMeasures: rawMaterialForm.unitOfMeasures.trim(),
    }

    if (!payload.productCode || !payload.name || !payload.unitOfMeasures) {
      setRawMaterialFormError('Please complete all raw material fields first.')
      return
    }

    try {
      if (editingRawMaterialId) {
        await apiFetch(
          `/raw-materials/${editingRawMaterialId}`,
          {
            method: 'PATCH',
            body: JSON.stringify(payload),
          },
          accessToken,
        )
        setRawMaterialMessage('Raw material updated.')
      } else {
        await apiFetch(
          '/raw-materials',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          },
          accessToken,
        )
        setRawMaterialMessage('Raw material created.')
      }

      closeRawMaterialModal()
      fetchRawMaterials(
        rawMaterialMeta.page,
        rawMaterialMeta.limit,
        rawMaterialSearch,
      ).catch(() => null)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to save raw material.'
      setRawMaterialFormError(message)
    }
  }

  const deleteRawMaterial = async (rawMaterial: RawMaterial) => {
    if (!accessToken) return
    const ok = window.confirm(
      `Delete ${rawMaterial.name}? This is only allowed when the material is not used by any recipe.`,
    )
    if (!ok) return

    try {
      await apiFetch(
        `/raw-materials/${rawMaterial.id}`,
        { method: 'DELETE' },
        accessToken,
      )
      setRawMaterialMessage('Raw material deleted.')
      fetchRawMaterials(
        rawMaterialMeta.page,
        rawMaterialMeta.limit,
        rawMaterialSearch,
      ).catch(() => null)
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to delete raw material.'
      setRawMaterialMeta((prev) => ({ ...prev, error: message }))
    }
  }

  const openRawMaterialImportModal = () => {
    setRawMaterialImportError('')
    setRawMaterialImportMessage('')
    setRawMaterialImportJobId(null)
    setRawMaterialImportCancelling(false)
    setRawMaterialImportResult(null)
    setRawMaterialImportOpen(true)
  }

  const closeRawMaterialImportModal = () => {
    if (rawMaterialImporting) return
    setRawMaterialImportOpen(false)
  }

  const closeRawMaterialImportResult = () => {
    setRawMaterialImportResult(null)
  }

  const openRawMaterialPriceUploadModal = () => {
    setRawMaterialPriceUploadFile(null)
    setRawMaterialPriceUploadError('')
    setRawMaterialPriceUploadMessage('')
    setRawMaterialPriceUploadOpen(true)
  }

  const closeRawMaterialPriceUploadModal = () => {
    if (rawMaterialPriceUploading) return
    setRawMaterialPriceUploadOpen(false)
  }

  const handleRawMaterialPriceUploadFileChange = (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const nextFile = event.target.files?.[0] ?? null
    setRawMaterialPriceUploadMessage('')

    if (!nextFile) {
      setRawMaterialPriceUploadFile(null)
      setRawMaterialPriceUploadError('')
      return
    }

    const isValidFile = /\.(xlsx|csv)$/i.test(nextFile.name)
    if (!isValidFile) {
      setRawMaterialPriceUploadFile(null)
      setRawMaterialPriceUploadError('File must be .xlsx or .csv')
      return
    }

    setRawMaterialPriceUploadFile(nextFile)
    setRawMaterialPriceUploadError('')
  }

  const handleUploadRawMaterialPrices = async () => {
    if (!accessToken) return
    if (!rawMaterialPriceUploadFile) {
      setRawMaterialPriceUploadError('Select an Excel or CSV file first.')
      setRawMaterialPriceUploadMessage('')
      return
    }
    if (rawMaterialPriceUploading) return

    setRawMaterialPriceUploading(true)
    setRawMaterialPriceUploadError('')
    setRawMaterialPriceUploadMessage('Updating prices...')

    try {
      const formData = new FormData()
      formData.append('file', rawMaterialPriceUploadFile)
      const result = await apiFetch<RawMaterialPriceUploadResult>(
        '/raw-materials/prices/upload',
        {
          method: 'POST',
          body: formData,
        },
        accessToken,
      )
      const notFoundText = result.notFoundCount
        ? ` Skipped ${result.notFoundRowCount} rows for ${result.notFoundCount} product codes that were not found${
            result.notFoundProductCodes.length
              ? `: ${result.notFoundProductCodes.join(', ')}`
              : '.'
          }`
        : ''
      const duplicateText = result.vendorPriceDuplicateRemovedCount
        ? ` Removed ${result.vendorPriceDuplicateRemovedCount} stale duplicate vendor records.`
        : ''
      const quantityText = result.priceQuantityAdjustedCount
        ? ` Read price quantities on ${result.priceQuantityAdjustedCount} rows without changing the imported prices.`
        : ''
      const conflictText = result.conflictingVendorPriceCount
        ? ` Resolved ${result.conflictingVendorPriceCount} repeated vendor prices using the closest non-future Start Date; ties use the highest unit price.`
        : ''

      if (result.mode === 'vendor') {
        setRawMaterialPriceUploadMessage(
          `Updated ${result.vendorPriceModifiedCount} vendor prices and added ${result.vendorPriceUpsertedCount} vendor prices for ${result.matchedProductCount} existing raw materials.${duplicateText}${quantityText}${conflictText}${notFoundText} Run Sync Cost to update saved recipes and production drafts.`,
        )
      } else {
        const vendorText = result.vendorPriceRequestedCount
          ? ` Updated ${result.vendorPriceModifiedCount} vendor prices and added ${result.vendorPriceUpsertedCount} vendor prices.${duplicateText}${quantityText}${conflictText}`
          : ''
        setRawMaterialPriceUploadMessage(
          `Updated ${result.modifiedCount} master prices from ${result.matchedCount} matched raw materials.${vendorText}${notFoundText} Run Sync Cost to update saved recipes and production drafts.`,
        )
      }
      setRawMaterialPriceUploadFile(null)
      setRawMaterialVendorOptionsByCode({})
      setSelectedRawMaterialVendorByCode({})
      fetchRawMaterials(
        rawMaterialMeta.page,
        rawMaterialMeta.limit,
        rawMaterialSearch,
      ).catch(() => null)
    } catch (error) {
      setRawMaterialPriceUploadError(
        error instanceof Error
          ? error.message
          : 'Failed to update raw material prices.',
      )
      setRawMaterialPriceUploadMessage('')
    } finally {
      setRawMaterialPriceUploading(false)
    }
  }

  const handleRawMaterialImportFileChange = (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const nextFile = event.target.files?.[0] ?? null
    setRawMaterialImportMessage('')

    if (!nextFile) {
      setRawMaterialImportFile(null)
      setRawMaterialImportError('')
      return
    }

    const isValidFile = /\.(xlsx|xls|csv)$/i.test(nextFile.name)
    if (!isValidFile) {
      setRawMaterialImportFile(null)
      setRawMaterialImportError('File must be .xlsx, .xls, or .csv')
      return
    }

    setRawMaterialImportFile(nextFile)
    setRawMaterialImportError('')
  }

  const handleImportRawMaterials = async () => {
    if (!accessToken) return
    if (!rawMaterialImportFile) {
      setRawMaterialImportError('Select an Excel or CSV file first.')
      setRawMaterialImportMessage('')
      return
    }

    if (rawMaterialImporting) return

    setRawMaterialImporting(true)
    setRawMaterialImportError('')
    setRawMaterialImportMessage('Starting import...')
    setRawMaterialImportResult(null)
    setRawMaterialImportJobId(null)
    setRawMaterialImportCancelling(false)

    try {
      const formData = new FormData()
      formData.append('file', rawMaterialImportFile)
      const job = await apiFetch<{ jobId: string }>(
        '/imports/raw-materials/upload',
        {
          method: 'POST',
          body: formData,
        },
        accessToken,
      )
      setRawMaterialImportJobId(job.jobId)
      setRawMaterialImportMessage('Import started. Waiting for completion...')
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to start raw material import.'
      setRawMaterialImportError(message)
      setRawMaterialImportMessage('')
      setRawMaterialImporting(false)
      setRawMaterialImportJobId(null)
      setRawMaterialImportCancelling(false)
    }
  }

  const handleCancelRawMaterialImport = async () => {
    if (!accessToken || !rawMaterialImportJobId || rawMaterialImportCancelling) {
      return
    }

    setRawMaterialImportCancelling(true)
    setRawMaterialImportError('')
    setRawMaterialImportMessage('Cancelling import...')

    try {
      const result = await apiFetch<{ status: string }>(
        `/imports/jobs/${encodeURIComponent(rawMaterialImportJobId)}/cancel`,
        { method: 'POST' },
        accessToken,
      )
      if (result.status === 'completed' || result.status === 'failed') {
        setRawMaterialImportResult({
          status: result.status === 'completed' ? 'success' : 'error',
          title:
            result.status === 'completed'
              ? 'Import already completed'
              : 'Import already failed',
          message:
            result.status === 'completed'
              ? 'The import finished before the cancellation request was applied.'
              : 'The import failed before the cancellation request was applied.',
        })
        setRawMaterialImporting(false)
        setRawMaterialImportOpen(false)
        setRawMaterialImportMessage('')
        setRawMaterialImportFile(null)
        setRawMaterialImportJobId(null)
        return
      }

      const isRequested = result.status === 'cancel_requested'
      setRawMaterialImportResult({
        status: 'cancelled',
        title: isRequested ? 'Import cancellation requested' : 'Import cancelled',
        message: isRequested
          ? 'The import is active and will stop at the next safe checkpoint.'
          : 'The import job was cancelled before it completed.',
      })
      setRawMaterialImporting(false)
      setRawMaterialImportOpen(false)
      setRawMaterialImportMessage('')
      setRawMaterialImportFile(null)
      setRawMaterialImportJobId(null)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to cancel import.'
      setRawMaterialImportError(message)
      setRawMaterialImportMessage('')
    } finally {
      setRawMaterialImportCancelling(false)
    }
  }

  useEffect(() => {
    if (!rawMaterialImporting || !rawMaterialImportJobId || !accessToken) {
      return
    }

    let cancelled = false
    let timeoutId: number | undefined

    const pollStatus = async () => {
      try {
        const job = await apiFetch<RawMaterialImportJobStatus>(
          `/imports/jobs/${encodeURIComponent(rawMaterialImportJobId)}`,
          undefined,
          accessToken,
        )
        if (cancelled) return

        const result = getRawMaterialImportResult(job)
        if (result) {
          setRawMaterialImportResult(result)
          setRawMaterialImporting(false)
          setRawMaterialImportOpen(false)
          setRawMaterialImportError('')
          setRawMaterialImportMessage('')
          setRawMaterialImportFile(null)
          setRawMaterialImportJobId(null)
          setRawMaterialImportCancelling(false)
          if (result.status === 'success') {
            fetchRawMaterials(1, rawMaterialMeta.limit, rawMaterialSearch).catch(
              () => null,
            )
          }
          return
        }
      } catch (error) {
        if (cancelled) return
        const message =
          error instanceof Error
            ? error.message
            : 'Failed to check import status.'
        setRawMaterialImportResult({
          status: 'error',
          title: 'Unable to check import status',
          message,
        })
        setRawMaterialImporting(false)
        setRawMaterialImportOpen(false)
        setRawMaterialImportMessage('')
        setRawMaterialImportJobId(null)
        setRawMaterialImportCancelling(false)
        return
      }

      if (!cancelled) {
        timeoutId = window.setTimeout(pollStatus, 2000)
      }
    }

    void pollStatus()

    return () => {
      cancelled = true
      if (timeoutId) window.clearTimeout(timeoutId)
    }
  }, [
    accessToken,
    fetchRawMaterials,
    rawMaterialImporting,
    rawMaterialImportJobId,
    rawMaterialMeta.limit,
    rawMaterialSearch,
  ])

  return (
    <div className="w-full pb-2">
      <div className="space-y-6">
        <div>
          <PageHeading className="text-2xl font-semibold">Menu Management</PageHeading>
        </div>

        {categoryModalOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
              className="w-full max-w-lg rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-foreground">
                    {editingCategoryId ? 'Edit category' : 'Create category'}
                  </h3>
                  <p className="mt-1 text-xs text-muted">Category data</p>
                </div>
                <button
                  type="button"
                  onClick={closeCategoryModal}
                  className="rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold text-primary"
                >
                  Close
                </button>
              </div>

              <div className="mt-5 space-y-4">
                <div>
                  <label className="text-sm font-medium text-foreground">
                    Category name
                  </label>
                  <input
                    type="text"
                    value={categoryForm.name}
                    onChange={(event) =>
                      updateCategoryForm('name', event.target.value)
                    }
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                  <input
                    type="checkbox"
                    checked={categoryForm.isActive}
                    onChange={(event) =>
                      updateCategoryForm('isActive', event.target.checked)
                    }
                    className="h-4 w-4 rounded border-border text-primary focus:ring-accent-blue"
                  />
                  Active
                </label>
                {categoryFormError ? (
                  <p className="text-xs font-medium text-red-600">
                    {categoryFormError}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {editingCategoryId ? (
                    <ActionButton
                      action="save"
                      onClick={saveCategory}
                      className="flex-1"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={saveCategory}
                      className="flex-1 rounded-md bg-primary px-4 py-3 text-sm font-semibold text-white"
                    >
                      Create category
                    </button>
                  )}
                  <ActionButton action="cancel" onClick={closeCategoryModal} />
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {recipeRejectTarget ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
              className="w-full max-w-xl rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
              aria-labelledby="recipe-reject-title"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs text-muted">Force rejection</p>
                  <h3
                    id="recipe-reject-title"
                    className="mt-1 text-lg font-semibold text-foreground"
                  >
                    Reject recipe
                  </h3>
                  <p className="mt-2 text-sm text-muted">
                    {recipeRejectTarget.name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeRecipeRejectModal}
                  disabled={recipeRejectSubmitting}
                  className="dm-x-button disabled:cursor-not-allowed disabled:opacity-60"
                  aria-label="Close recipe rejection form"
                  title="Close"
                >
                  <i
                    className="bi bi-x-lg text-sm leading-none"
                    aria-hidden="true"
                  />
                </button>
              </div>

              <div className="mt-5">
                <label
                  htmlFor="recipe-reject-reason"
                  className="text-sm font-medium text-foreground"
                >
                  Notes / rejection reason
                </label>
                <textarea
                  id="recipe-reject-reason"
                  value={recipeRejectReason}
                  onChange={(event) => {
                    setRecipeRejectReason(event.target.value)
                    if (recipeRejectError) setRecipeRejectError('')
                  }}
                  rows={5}
                  maxLength={500}
                  autoFocus
                  placeholder="Explain why this recipe is being rejected."
                  className="mt-2 w-full rounded-md border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                />
                <div className="mt-2 flex items-center justify-between text-xs text-muted">
                  <span>Notes ini akan disimpan di approval history.</span>
                  <span>{recipeRejectReason.length}/500</span>
                </div>
                {recipeRejectError ? (
                  <p className="mt-3 text-xs font-medium text-red-600">
                    {recipeRejectError}
                  </p>
                ) : null}
              </div>

              <div className="mt-6 flex flex-wrap justify-end gap-2">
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
                  onClick={() => void rejectRecipe()}
                  disabled={recipeRejectSubmitting}
                  className="rounded-md bg-danger px-4 py-2 text-xs font-semibold text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {recipeRejectSubmitting ? 'Rejecting...' : 'Confirm reject'}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        <RecipeExportDialog exportState={recipeExport} />

        {recipeImportOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
              className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
            >
              {recipeImportResult ? (
                <RecipeImportSummary result={recipeImportResult} draftsPath="/superadmin/recipe-drafts"
                  onClose={closeRecipeImportModal} onImportAnother={() => setRecipeImportResult(null)} />
              ) : (
                <RecipeImportForm
                  siteControl={(
                    <select value={recipeSite} onChange={(event) => setRecipeSite(event.target.value)} disabled={recipeImporting}
                      aria-label="Import recipe site" className="min-w-0 max-w-full flex-1 rounded-md border border-border bg-background p-2 text-sm">
                      <option value="">Select site for block template</option>
                      {recipeSites.map((site) => <option key={site.code} value={site.code}>{site.name}</option>)}
                    </select>
                  )}
                  importing={recipeImporting} error={recipeImportError}
                  onFileChange={handleRecipeImportFileChange} onClose={closeRecipeImportModal} onImport={handleImportRecipes}
                />
              )}
            </div>
          </div>
        ) : null}

        {rawMaterialModalOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
              className="w-full max-w-2xl rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-foreground">
                    {editingRawMaterialId
                      ? 'Edit raw material'
                      : 'Create raw material'}
                  </h3>
                  <p className="mt-1 text-xs text-muted">
                    Raw material data
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeRawMaterialModal}
                  className="rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold text-primary"
                >
                  Close
                </button>
              </div>

              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="text-sm font-medium text-foreground">
                    Product name
                  </label>
                  <input
                    type="text"
                    value={rawMaterialForm.name}
                    onChange={(event) =>
                      updateRawMaterialForm('name', event.target.value)
                    }
                    placeholder="Example: Oat Milk"
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-3 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground">
                    Product code
                  </label>
                  <input
                    type="text"
                    value={rawMaterialForm.productCode}
                    onChange={(event) =>
                      updateRawMaterialForm('productCode', event.target.value)
                    }
                    placeholder="Example: RM-001"
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-3 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground">
                    Unit of Measures
                  </label>
                  <select
                    value={rawMaterialForm.unitOfMeasures}
                    disabled={rawMaterialUnitsLoading}
                    onChange={(event) =>
                      updateRawMaterialForm(
                        'unitOfMeasures',
                        event.target.value,
                      )
                    }
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-3 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                  >
                    <option value="">{rawMaterialUnitsLoading ? 'Loading SR UOM...' : 'Select a unit'}</option>
                    {rawMaterialForm.unitOfMeasures &&
                    !rawMaterialUnitOptions.includes(rawMaterialForm.unitOfMeasures) ? (
                      <option value={rawMaterialForm.unitOfMeasures}>
                        {formatUnitLabel(rawMaterialForm.unitOfMeasures)}
                      </option>
                    ) : null}
                    {rawMaterialUnitOptions.map((code) => (
                      <option key={code} value={code}>
                        {formatUnitLabel(code)}
                      </option>
                    ))}
                  </select>
                  {rawMaterialUnitsError ? (
                    <div role="alert" className="mt-2 text-xs text-red-600">
                      {rawMaterialUnitsError}
                      <button
                        type="button"
                        className="ml-2 underline"
                        onClick={() => setRawMaterialUnitsRetry((value) => value + 1)}
                      >
                        Try again
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>

              {rawMaterialFormError ? (
                <p className="mt-4 text-xs font-medium text-red-600">
                  {rawMaterialFormError}
                </p>
              ) : null}

              <div className="mt-6 flex flex-wrap gap-2 border-t border-border pt-5">
                {editingRawMaterialId ? (
                  <ActionButton
                    action="save"
                    onClick={saveRawMaterial}
                    className="flex-1"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={saveRawMaterial}
                    className="flex-1 rounded-md bg-primary px-4 py-3 text-sm font-semibold text-white"
                  >
                    Create raw material
                  </button>
                )}
                <ActionButton action="cancel" onClick={closeRawMaterialModal} />
              </div>
            </div>
          </div>
        ) : null}

        {rawMaterialImportOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
              className="w-full max-w-xl rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-foreground">
                    Import Raw Material
                  </h3>
                  <p className="mt-1 text-xs text-muted">
                    Upload Excel or CSV file
                  </p>
                  <p className="mt-2 text-sm text-muted">
                    Upload a file to add new raw materials. Existing product
                    codes are skipped; use Update Prices for price or vendor
                    changes. Blank vendors become NO VENDOR and blank prices
                    become 0. Materials with a zero pricelist price require a
                    manual price in each recipe and new menu production.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeRawMaterialImportModal}
                  disabled={rawMaterialImporting || rawMaterialImportCancelling}
                  className="rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold text-primary disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Close
                </button>
              </div>

              <div className="mt-5 space-y-4">
                <div>
                  <label className="text-sm font-medium text-foreground">
                    File
                  </label>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleRawMaterialImportFileChange}
                    disabled={rawMaterialImporting || rawMaterialImportCancelling}
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm file:mr-4 file:rounded-xl file:border-0 file:bg-primary-soft file:px-3 file:py-2 file:text-xs file:font-semibold file:text-primary"
                  />
                  {rawMaterialImportFile ? (
                    <p className="mt-2 text-xs text-muted">
                      Selected file: {rawMaterialImportFile.name}
                    </p>
                  ) : null}
                  {rawMaterialImportError ? (
                    <p className="mt-2 text-xs font-medium text-red-600">
                      {rawMaterialImportError}
                    </p>
                  ) : null}
                  {rawMaterialImporting ? (
                    <div className="mt-3" aria-label="Import in progress">
                      <div className="h-2 w-full overflow-hidden rounded-full bg-primary-soft">
                        <div className="h-full w-2/3 animate-pulse rounded-full bg-primary" />
                      </div>
                      <span className="sr-only">Import in progress</span>
                    </div>
                  ) : null}
                </div>
                {rawMaterialImporting ? (
                  <ActionButton
                    action="cancel"
                    onClick={handleCancelRawMaterialImport}
                    disabled={!rawMaterialImportJobId || rawMaterialImportCancelling}
                    fullWidth
                  />
                ) : (
                  <ActionButton
                    action="import"
                    onClick={handleImportRawMaterials}
                    disabled={rawMaterialImporting}
                    fullWidth
                  />
                )}
                {rawMaterialImportMessage ? (
                  <p className="text-xs font-medium text-primary">
                    {rawMaterialImportMessage}
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {rawMaterialPriceUploadOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
              className="w-full max-w-xl rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-foreground">
                    Update Raw Material Prices
                  </h3>
                  <p className="mt-1 text-xs text-muted">
                    Use Product Code + Price to update master prices, or upload
                    the full pricelist with Site, Vendor, Quantity, UOM, and
                    Price to update or add vendor prices for existing raw
                    materials. Unknown product codes will not be created.
                    Blank vendor cells become NO VENDOR; blank prices become 0
                    and require a manual price each time the material is used.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeRawMaterialPriceUploadModal}
                  disabled={rawMaterialPriceUploading}
                  className="rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold text-primary disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Close
                </button>
              </div>

              <div className="mt-5 space-y-4">
                <div>
                  <label className="text-sm font-medium text-foreground">
                    File
                  </label>
                  <input
                    type="file"
                    accept=".xlsx,.csv"
                    onChange={handleRawMaterialPriceUploadFileChange}
                    disabled={rawMaterialPriceUploading}
                    className="mt-2 w-full rounded-2xl border border-border bg-white px-4 py-2 text-sm shadow-sm file:mr-4 file:rounded-xl file:border-0 file:bg-primary-soft file:px-3 file:py-2 file:text-xs file:font-semibold file:text-primary"
                  />
                  {rawMaterialPriceUploadFile ? (
                    <p className="mt-2 text-xs text-muted">
                      Selected file: {rawMaterialPriceUploadFile.name}
                    </p>
                  ) : null}
                  {rawMaterialPriceUploadError ? (
                    <p className="mt-2 text-xs font-medium text-danger">
                      {rawMaterialPriceUploadError}
                    </p>
                  ) : null}
                  {rawMaterialPriceUploading ? (
                    <div className="mt-3" aria-label="Price update in progress">
                      <div className="h-2 w-full overflow-hidden rounded-full bg-primary-soft">
                        <div className="h-full w-2/3 animate-pulse rounded-full bg-primary" />
                      </div>
                      <span className="sr-only">Price update in progress</span>
                    </div>
                  ) : null}
                </div>
                <ActionButton
                  action="update"
                  onClick={handleUploadRawMaterialPrices}
                  disabled={rawMaterialPriceUploading}
                  fullWidth
                />
                {rawMaterialPriceUploadMessage ? (
                  <p className="text-xs font-medium text-primary">
                    {rawMaterialPriceUploadMessage}
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {rawMaterialImportResult ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div
              className="w-full max-w-md rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs text-muted">Import Raw Material</p>
                  <h3
                    className={`mt-2 text-lg font-semibold ${
                      rawMaterialImportResult.status === 'success'
                        ? 'text-primary'
                        : rawMaterialImportResult.status === 'cancelled'
                          ? 'text-amber-700'
                        : 'text-red-600'
                    }`}
                  >
                    {rawMaterialImportResult.title}
                  </h3>
                  <p className="mt-2 text-sm text-muted">
                    {rawMaterialImportResult.message}
                  </p>
                </div>
              </div>
              <div className="mt-6 flex justify-end">
                <button
                  type="button"
                  onClick={closeRawMaterialImportResult}
                  className="rounded-md bg-primary px-4 py-2 text-xs font-semibold text-white"
                >
                  Ok
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {editingRecipe ? (
          <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4">
            <div
              className="my-6 w-full max-w-6xl rounded-md border border-border bg-surface p-6 shadow-xl"
              role="dialog"
              aria-modal="true"
            >
              <ChefCreateMenu
                embedded
                baseRecipe={editingRecipe}
                onClose={closeEditRecipe}
                onSaved={() => {
                  handleRecipeSaved('Recipe updated.')
                }}
              />
            </div>
          </div>
        ) : null}

        <div className="!mt-2 space-y-6">
        {activeTab === 'menu-production' ? (
          <ChefMenuCycle
            embedded
            title="Menu Production"
            requireProductionSite
            requireProductionActors
            productionSiteOptions={siteOptions}
            submitLabel="Submit"
            emptySiteMessage="Select a production site first."
            showEstimatedCostColumns
            showIngredientCostColumns
            showIngredientVendorColumn
          />
        ) : null}

        {activeTab === 'recipe-calculator' ? <RecipeCalculator embedded /> : null}

        {activeTab === 'create-recipe' ? (
          <ChefCreateMenu
            embedded
            showHeading={false}
            enableIngredientUomConversion
            lockSrUomToRawMaterial
            onSaved={() => {
              handleRecipeSaved('Recipe created.')
            }}
          />
        ) : null}

        {activeTab === 'recipes' ? (
          <>
        <RecipeFoodCostSetting />
        <section className="rounded-md border border-border bg-surface shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div>
              <h2 className="text-lg font-semibold">Recipe Data</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <RecipeExportToolbar exportState={recipeExport} />
              <button
                type="button"
                onClick={syncRecipeCosts}
                disabled={!accessToken || recipeCostSyncing || recipeConversionSyncing}
                className="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-primary/40 bg-primary-soft px-4 py-2 text-xs font-semibold text-primary disabled:cursor-not-allowed disabled:opacity-60"
              >
                <i className="bi bi-arrow-repeat text-base leading-none" aria-hidden="true" />
                <span>{recipeCostSyncing ? 'Syncing...' : 'Sync costs'}</span>
              </button>
              <button
                type="button"
                onClick={syncRecipeConversions}
                disabled={!accessToken || recipeConversionSyncing || recipeCostSyncing}
                title="Recalculate approved, submitted, and rejected recipe SR quantities using current conversion rules. Manual SR quantities are preserved."
                className="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-primary/40 bg-primary-soft px-4 py-2 text-xs font-semibold text-primary disabled:cursor-not-allowed disabled:opacity-60"
              >
                <i className="bi bi-arrow-repeat text-base leading-none" aria-hidden="true" />
                <span>{recipeConversionSyncing ? 'Syncing...' : 'Sync Conversion'}</span>
              </button>
              <RecipeImportTemplateDownload />
              <ActionButton
                action="import"
                onClick={openRecipeImportModal}
                className="h-9"
                iconClassName="bi bi-upload text-base leading-none"
                size="sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-4">
            <div className="flex w-full items-center gap-3 sm:w-auto">
              <div className="min-w-0 flex-1 sm:w-[180px] sm:flex-none md:w-[200px]">
                <label htmlFor="superadmin-recipe-search" className="sr-only">Search recipes</label>
                <input
                  id="superadmin-recipe-search"
                  type="search"
                  value={recipeSearchInput}
                  onChange={(event) => setRecipeSearchInput(event.target.value)}
                  placeholder="Search recipes..."
                  className="h-10 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm text-primary shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                />
              </div>
              <button
                type="button"
                onClick={applyRecipeSearch}
                className="h-10 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-white"
              >
                Search
              </button>
            </div>
            <div className="w-full text-sm sm:w-[calc(13ch+3rem)]">
              <label htmlFor="superadmin-recipeStatus" className="sr-only">Recipe status</label>
              <select
                id="superadmin-recipeStatus"
                value={recipeStatus}
                onChange={(event) => {
                  setRecipeStatus(event.target.value as '' | RecipeStatus)
                  setRecipeMeta((prev) => ({ ...prev, page: 1 }))
                }}
                className="h-10 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm text-primary shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
              >
                <option value="">Recipe status</option>
                <option value="draft">Draft</option>
                <option value="active">Active</option>
              </select>
            </div>
            <div className="w-full text-sm sm:w-[calc(15ch+3rem)]">
              <label htmlFor="superadmin-approvalStatus" className="sr-only">Approval status</label>
              <select
                id="superadmin-approvalStatus"
                value={approvalStatus}
                onChange={(event) => {
                  setApprovalStatus(event.target.value as '' | ApprovalStatus)
                  setRecipeMeta((prev) => ({ ...prev, page: 1 }))
                }}
                className="h-10 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm text-primary shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
              >
                <option value="">Approval status</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
            <div className="w-full text-sm sm:w-[calc(8ch+3rem)]">
              <label htmlFor="superadmin-recipeCategory" className="sr-only">Category</label>
              <select
                id="superadmin-recipeCategory"
                value={recipeCategory}
                onChange={(event) => {
                  setRecipeCategory(event.target.value)
                  setRecipeMeta((prev) => ({ ...prev, page: 1 }))
                }}
                className="h-10 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm text-primary shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
              >
                <option value="">Category</option>
                {recipeCategories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-full text-sm sm:w-[calc(9ch+3rem)]">
              <label htmlFor="superadmin-recipe-site" className="sr-only">Site</label>
              <select
                id="superadmin-recipe-site"
                value={recipeSite}
                onChange={(event) => {
                  setRecipeSite(event.target.value)
                  setRecipeMeta((prev) => ({ ...prev, page: 1 }))
                  setSelectedRecipeId(null)
                }}
                className="h-10 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm text-primary shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
              >
                <option value="">All sites</option>
                {recipeSites.map((site) => (
                  <option key={site.code} value={site.code}>{site.name}</option>
                ))}
              </select>
              {recipeSiteError ? <p className="mt-1 text-xs text-red-600" role="alert">{recipeSiteError}</p> : null}
            </div>
            <button
              type="button"
              aria-pressed={multiVersionOnly}
              onClick={() => {
                setMultiVersionOnly((current) => !current)
                setRecipeMeta((prev) => ({ ...prev, page: 1 }))
                setSelectedRecipeId(null)
              }}
              className="h-10 rounded-lg border border-border bg-white px-3 py-2 text-xs font-medium text-primary hover:border-primary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-white"
            >
              Multi-version only
            </button>
            <button
              type="button"
              onClick={() => {
                setMultiVersionOnly(false)
                setRecipeStatus('')
                setApprovalStatus('')
                setRecipeCategory('')
                setRecipeSite('')
                setRecipeMeta((prev) => ({ ...prev, page: 1 }))
              }}
              className="h-10 rounded-lg border border-primary bg-primary px-3 py-2 text-xs font-medium text-white hover:bg-primary/90"
            >
              Reset filters
            </button>
          </div>

          <TablePagination
            page={recipeMeta.page}
            totalPages={recipeMeta.totalPages}
            loading={recipeMeta.loading}
            summary={`Showing ${recipes.length} of ${recipeMeta.total} recipes`}
            onPageChange={(page) =>
              fetchRecipes(page, recipeMeta.limit, recipeSearch)
            }
            className="border-b border-border bg-white px-5 py-4"
          />

          <div className="max-w-full overflow-x-auto">
            <table className="dm-table min-w-full text-sm">
              <thead className="bg-background">
                <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                  <th className="w-12 px-5 py-4">
                    <RecipeExportCheckbox exportState={recipeExport} />
                  </th>
                  <th className="w-16 px-5 py-4 font-semibold">No</th>
                  <th className="px-5 py-4 font-semibold">Recipe Code</th>
                  <th className="px-5 py-4 font-semibold">Name</th>
                  <th className="px-5 py-4 font-semibold">Version</th>
                  <th className="px-5 py-4 font-semibold">Category</th>
                  <th className="px-5 py-4 font-semibold">Sites</th>
                  <th className="px-5 py-4 font-semibold">Recipe Status</th>
                  <th className="px-5 py-4 font-semibold">Approval Status</th>
                  <th className="px-5 py-4 font-semibold">Estimated Cost</th>
                  <th className="px-5 py-4 font-semibold">Cost/Pax</th>
                  <th className="px-5 py-4 font-semibold">Action</th>
                </tr>
              </thead>
              <LoadingTableBody
                key={JSON.stringify([recipeMeta.page, recipeSearch, recipeStatus, approvalStatus, recipeCategory, recipeSite, multiVersionOnly])}
                loading={recipeMeta.loading}
                columns={12}
                rowCount={recipes.length}
                label="Loading recipe data..."
                pageSize={recipeMeta.limit}
                error={recipeMeta.error}
                onRetry={() => { void fetchRecipes(recipeMeta.page, recipeMeta.limit) }}
              >
                {recipes.length === 0 ? (
                  <tr className="border-t border-border">
                    <td colSpan={12} className="px-5 py-10 text-center text-muted">
                      {recipeMeta.error ? recipeMeta.error : 'No recipes found.'}
                    </td>
                  </tr>
                ) : (
                  recipes.map((recipe, index) => {
                    const recipeKey = getRecipeKey(recipe)
                    const isSelected = selectedRecipeId === recipeKey
                    const isRecipeEnabled = recipe.isActive ?? true
                    const estimatedCost = getRecipeEstimatedCost(recipe)
                    const costPerPax =
                      estimatedCost === undefined
                        ? undefined
                        : estimatedCost / getRecipeBasePax(recipe)

                    return (
                      <tr key={recipeKey} className="border-t border-border">
                        <td className="px-5 py-4">
                          <RecipeExportCheckbox exportState={recipeExport} id={recipe.id ?? recipe._id ?? ''} name={recipe.name} />
                        </td>
                        <td className="px-5 py-4 text-sm text-muted">
                          {(recipeMeta.page - 1) * recipeMeta.limit + index + 1}
                        </td>
                        <td className="px-5 py-4 font-medium">
                          {recipe.recipeCode ?? '-'}
                        </td>
                        <td className="px-5 py-4">{recipe.name}</td>
                        <td className="px-5 py-4 font-semibold text-foreground">
                          {formatRecipeVersion(recipe.version)}
                        </td>
                        <td className="px-5 py-4">{recipe.category || '-'}</td>
                        <td className="px-5 py-4">{getRecipeSiteLabel(recipe)}</td>
                        <td className="px-5 py-4">
                          <RecipeStatusBadge status={recipe.status} isActive={isRecipeEnabled} />
                        </td>
                        <td className="px-5 py-4">
                          <RecipeApprovalStatusBadge status={recipe.approvalStatus} />
                        </td>
                        <td className="px-5 py-4 font-medium">
                          {formatPrice(estimatedCost)}
                        </td>
                        <td className="px-5 py-4 font-medium">
                          {formatPrice(costPerPax)}
                        </td>
                        <td className="px-5 py-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedRecipeId((prev) =>
                                  prev === recipeKey ? null : recipeKey,
                                )
                              }
                              className="rounded-md border border-primary/40 bg-primary-soft p-2 text-primary transition hover:bg-primary-soft/80"
                              aria-label={isSelected ? 'Hide recipe details' : 'Show recipe details'}
                              title={isSelected ? 'Hide details' : 'Details'}
                            >
                              <i
                                className={`bi ${isSelected ? 'bi-info-circle-fill' : 'bi-info-circle'} text-base`}
                                aria-hidden="true"
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditRecipe(recipe)}
                              className="rounded-md border border-border bg-background p-2 text-muted transition hover:bg-primary-soft hover:text-primary"
                              aria-label="Edit recipe"
                              title="Edit recipe"
                            >
                              <i className="bi bi-pencil-square text-base" aria-hidden="true" />
                            </button>
                            {recipe.approvalStatus === 'pending' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => approveRecipe(recipe)}
                                  className="rounded-md border border-success bg-background px-3 py-1 text-xs font-semibold text-success"
                                >
                                  <span className="flex items-center gap-1.5">
                                    <i className="bi bi-check2-circle text-sm" aria-hidden="true" />
                                    <span>Approve</span>
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openRecipeRejectModal(recipe)}
                                  className="rounded-md border border-warning bg-background px-3 py-1 text-xs font-semibold text-warning"
                                >
                                  <span className="flex items-center gap-1.5">
                                    <i className="bi bi-x-circle text-sm" aria-hidden="true" />
                                    <span>Reject</span>
                                  </span>
                                </button>
                              </>
                            ) : recipe.approvalStatus === 'approved' ? (
                              <button
                                type="button"
                                onClick={() => openRecipeRejectModal(recipe)}
                                className="rounded-md border border-danger bg-background px-3 py-1 text-xs font-semibold text-danger"
                              >
                                <span className="flex items-center gap-1.5">
                                  <i className="bi bi-x-circle text-sm" aria-hidden="true" />
                                  <span>Force reject</span>
                                </span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => approveRecipe(recipe)}
                                className="rounded-md border border-success bg-background px-3 py-1 text-xs font-semibold text-success"
                              >
                                <span className="flex items-center gap-1.5">
                                  <i className="bi bi-check2-circle text-sm" aria-hidden="true" />
                                  <span>Force approve</span>
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleRecipeActive(recipe)}
                              className="rounded-md border border-primary/40 bg-background p-2 text-primary transition hover:bg-primary-soft"
                              aria-label={
                                isRecipeEnabled ? 'Disable recipe' : 'Enable recipe'
                              }
                              title={isRecipeEnabled ? 'Disable' : 'Enable'}
                            >
                              <i
                                className={`bi ${isRecipeEnabled ? 'bi-toggle-on' : 'bi-toggle-off'} text-base`}
                                aria-hidden="true"
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteRecipe(recipe)}
                              className="rounded-md border border-danger bg-background p-2 text-danger transition hover:bg-danger/10"
                              aria-label="Delete recipe"
                              title="Delete recipe"
                            >
                              <i className="bi bi-trash text-base" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })
                )}
              </LoadingTableBody>
            </table>
          </div>
          {recipeMessage ? (
            <p className="px-5 pb-2 text-xs font-medium text-primary">
              {recipeMessage}
            </p>
          ) : null}
          {recipeMeta.error && recipes.length > 0 ? (
            <p className="px-5 pb-2 text-xs font-medium text-red-600">
              {recipeMeta.error}
            </p>
          ) : null}
        </section>

        {selectedRecipe ? (
          <section className="rounded-md border border-border bg-surface p-6 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <h2 className="text-lg font-semibold">Recipe Detail</h2>
              <button
                type="button"
                onClick={() => setSelectedRecipeId(null)}
                aria-label="Close recipe detail"
                title="Close"
                className="dm-x-button"
              >
                <i className="bi bi-x-lg text-sm leading-none" aria-hidden="true" />
              </button>
            </div>

            <dl className="mt-4 grid gap-px overflow-hidden rounded-md border border-border bg-border lg:grid-cols-2">
              {[
                [
                  { label: 'Recipe code', value: selectedRecipe.recipeCode || '-' },
                  { label: 'Recipe status', value: <RecipeStatusBadge status={selectedRecipe.status} isActive={selectedRecipe.isActive} /> },
                ],
                [
                  { label: 'Recipe name', value: selectedRecipe.name },
                  { label: 'Approval status', value: <RecipeApprovalStatusBadge status={selectedRecipe.approvalStatus} /> },
                ],
                [
                  { label: 'Version', value: formatRecipeVersion(selectedRecipe.version) },
                  { label: 'Base pax', value: selectedRecipe.portionSize },
                ],
                [
                  { label: 'Category', value: selectedRecipe.category || '-' },
                  { label: 'Target food cost (%)', value: `${selectedRecipeSales?.targetFoodCostPercentage ?? 0}%` },
                ],
                [
                  { label: 'Created from site', value: getRecipeSiteLabel(selectedRecipe) },
                  { label: 'Sales price/pax (recommendation)', value: selectedRecipeSales?.salesPricePerPax === undefined ? 'Rp. 0' : formatPrice(selectedRecipeSales.salesPricePerPax) },
                ],
              ].flat().map(({ label, value }, index) => (
                <div key={label} className={`grid min-h-6 grid-cols-2 ${index % 2 === 1 ? 'order-1 lg:order-none' : ''}`}>
                  <dt className="flex items-center justify-between gap-3 bg-primary px-3 py-1 text-xs font-semibold uppercase text-white">
                    <span>{label}</span>
                    <span aria-hidden="true">:</span>
                  </dt>
                  <dd
                    className={`flex min-w-0 items-center bg-surface px-3 py-1 text-xs font-normal [&>span]:text-xs [&>span]:font-normal ${label === 'Recipe name' ? 'overflow-x-auto whitespace-nowrap' : 'break-words [overflow-wrap:anywhere]'}`}
                    title={label === 'Recipe name' ? selectedRecipe.name : undefined}
                  >
                    {value}
                  </dd>
                </div>
              ))}
            </dl>

            <div className="mt-6 grid gap-4 lg:grid-cols-2">
              <section className="min-w-0 overflow-hidden rounded-md border border-border">
                <h3 className="border-b border-border bg-background px-4 py-3 text-center font-semibold">COOKING METHOD</h3>
                <div className="p-2 [overflow-wrap:anywhere] [&_ol]:mt-0 [&_ol]:list-inside [&_ol]:pl-0 [&_ol]:text-xs [&_ol]:font-normal">
                  {selectedRecipe.cookingMethod?.length ? (
                    <RecipeCookingMethod steps={selectedRecipe.cookingMethod} showHeading={false} />
                  ) : (
                    <p className="!text-xs font-normal text-muted">No cooking method.</p>
                  )}
                </div>
              </section>
              <section className="min-w-0 overflow-hidden rounded-md border border-border">
                <h3 className="border-b border-border bg-background px-4 py-3 text-center font-semibold">DESCRIPTION</h3>
                <p className="whitespace-pre-wrap p-2 !text-xs font-normal text-foreground [overflow-wrap:anywhere]">
                  {selectedRecipe.description?.trim() || 'No description.'}
                </p>
              </section>
            </div>
            <div className="mt-6">
              <h3 className="font-semibold text-foreground">Ingredients</h3>
              {selectedRecipeIngredients.length === 0 ? (
                <div className="mt-3 rounded-md border border-border bg-background p-4 text-sm text-muted">
                  No ingredients for this recipe yet.
                </div>
              ) : (
                <div className="mt-3 max-w-full overflow-x-auto rounded-md border border-border bg-white">
                  <table className="dm-table min-w-full text-sm">
                    <thead className="bg-background">
                      <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                        <th className="w-16 px-4 py-3 font-semibold">No</th>
                        <th className="px-4 py-3 font-semibold">Type</th>
                        <th className="px-4 py-3 font-semibold">Product code</th>
                        <th className="px-4 py-3 font-semibold">Ingredient name</th>
                        <th className="px-4 py-3 font-semibold">Qty</th>
                        <th className="px-4 py-3 font-semibold">Unit</th>
                        <th className="px-4 py-3 font-semibold">Vendor</th>
                        <th className="px-4 py-3 font-semibold">Price</th>
                        <th className="px-4 py-3 font-semibold">Ingredient Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedRecipeIngredients.map((ingredient, index) => {
                        const productKey = getRecipeCalculatorVendorProductKey(
                          ingredient.productCode,
                          selectedRecipe.site?.trim() || selectedRecipe.siteName?.trim(),
                        )
                        const vendorOptions =
                          selectedRecipeVendorPricesByProductKey[productKey] ?? []
                        const vendorNames = Array.from(
                          new Set(vendorOptions.map((option) => option.vendor)),
                        )

                        return (
                        <tr
                          key={`${ingredient.productCode}-${ingredient.unitOfMeasures}-${index}`}
                          className="border-t border-border"
                        >
                          <td className="px-4 py-3 text-sm text-muted">
                            {index + 1}
                          </td>
                          <td className="px-4 py-3">
                            {ingredient.ingredientType || '-'}
                          </td>
                          <td className="px-4 py-3">
                            {ingredient.productCode || '-'}
                          </td>
                          <td className="px-4 py-3">{ingredient.name || '-'}</td>
                          <td className="px-4 py-3">{ingredient.qty ?? '-'}</td>
                          <td className="px-4 py-3">
                            {ingredient.unitOfMeasures
                              ? formatUnitLabel(ingredient.unitOfMeasures)
                              : '-'}
                          </td>
                          <td className="px-4 py-3">
                            {selectedRecipeVendorPriceLoadingByProductKey[
                              productKey
                            ]
                              ? 'Loading...'
                              : vendorNames.join(', ') || '-'}
                          </td>
                          <td className="px-4 py-3">
                            {formatPrice(
                              Number.isFinite(Number(ingredient.priceUom))
                                ? Number(ingredient.priceUom)
                                : undefined,
                            )}
                          </td>
                          <td className="px-4 py-3 font-medium">
                            {formatPrice(
                              Number.isFinite(Number(ingredient.foodCost))
                                ? Number(ingredient.foodCost)
                                : undefined,
                            )}
                          </td>
                        </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="mt-4 text-xs text-muted">
                <p>
                  <span className="font-medium text-foreground">Created by</span>{' '}
                  {createdByLabel} | {formatTimestamp(selectedRecipe.createdAt)}
                </p>
                <p className="mt-1">
                  <span className="font-medium text-foreground">
                    Last updated by
                  </span>{' '}
                  {updatedByLabel} |{' '}
                  {formatTimestamp(
                    selectedRecipe.updatedAt ?? selectedRecipe.createdAt,
                  )}
                </p>
                <RecipeDraftAudit recipe={selectedRecipe} />
              </div>
            </div>
          </section>
        ) : null}
          </>
        ) : null}

        {activeTab === 'raw-materials' ? (
        <section className="rounded-md border border-border bg-surface shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div>
              <h2 className="text-lg font-semibold">Raw Material Data</h2>
            </div>
            <div
              ref={rawMaterialActionsRef}
              className="relative"
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setRawMaterialActionsOpen(false)
              }}
            >
              <button
                ref={rawMaterialActionsButtonRef}
                type="button"
                aria-expanded={rawMaterialActionsOpen}
                aria-controls="raw-material-actions"
                onClick={() => setRawMaterialActionsOpen((open) => !open)}
                className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-xs font-semibold text-white"
              >
                Action
                <i className={`bi ${rawMaterialActionsOpen ? 'bi-chevron-up' : 'bi-chevron-down'}`} aria-hidden="true" />
              </button>
              {rawMaterialActionsOpen ? (
              <div
                id="raw-material-actions"
                className="absolute right-0 top-full z-30 mt-2 flex w-48 flex-col gap-2 rounded-md border border-border bg-surface p-2 shadow-lg [&>button]:w-full [&>button]:justify-start"
                onClick={(event) => {
                  if (event.target instanceof Element && event.target.closest('button:not(:disabled)')) {
                    setRawMaterialActionsOpen(false)
                    rawMaterialActionsButtonRef.current?.focus()
                  }
                }}
              >
              <button
                type="button"
                onClick={exportRawMaterials}
                disabled={!accessToken || rawMaterialExporting || rawMaterialMeta.loading || rawMaterialMeta.total === 0}
                className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                <i className="bi bi-download text-base" aria-hidden="true" />
                {rawMaterialExporting ? 'Exporting…' : 'Export Excel'}
              </button>
              <ActionButton
                action="update"
                onClick={openRawMaterialPriceUploadModal}
                iconClassName="bi bi-cash-coin text-base"
                size="sm"
              />
              <ActionButton
                action="import"
                onClick={openRawMaterialImportModal}
                iconClassName="bi bi-upload text-base"
                size="sm"
              />
              <button
                type="button"
                onClick={openCreateRawMaterial}
                className="rounded-md bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm"
              >
                <span className="flex items-center gap-2">
                  <i className="bi bi-plus-circle text-base" aria-hidden="true" />
                  <span>Input</span>
                </span>
              </button>
              </div>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-4">
            <input
              type="search"
              value={rawMaterialSearchInput}
              onChange={(event) => setRawMaterialSearchInput(event.target.value)}
              placeholder="Search raw material"
              className="w-56 rounded-2xl border border-border bg-white px-4 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
            />
            <button
              type="button"
              onClick={applyRawMaterialSearch}
              className="rounded-md bg-primary px-4 py-2 text-xs font-semibold text-white"
            >
              Search
            </button>
          </div>

          <TablePagination
            page={rawMaterialMeta.page}
            totalPages={rawMaterialMeta.totalPages}
            loading={rawMaterialMeta.loading}
            summary={`Showing ${rawMaterials.length} of ${rawMaterialMeta.total} items`}
            onPageChange={(page) =>
              fetchRawMaterials(page, rawMaterialMeta.limit, rawMaterialSearch)
            }
            className="border-b border-border bg-white px-5 py-4"
          />

          <div className="max-w-full overflow-x-auto">
            <table className="dm-table min-w-full text-sm">
              <thead className="bg-background">
                <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                  <th className="w-16 px-5 py-4 font-semibold">No</th>
                  <th className="px-5 py-4 font-semibold">Product Code</th>
                  <th className="px-5 py-4 font-semibold">Name</th>
                  <th className="px-5 py-4 font-semibold">Vendor</th>
                  <th className="px-5 py-4 font-semibold">Unit of Measures</th>
                  <th className="px-5 py-4 font-semibold">Price</th>
                  <th className="px-5 py-4 font-semibold">Action</th>
                </tr>
              </thead>
              <LoadingTableBody
                key={JSON.stringify([rawMaterialMeta.page, rawMaterialSearch])}
                loading={rawMaterialMeta.loading}
                columns={7}
                rowCount={rawMaterials.length}
                label="Loading raw materials..."
                pageSize={rawMaterialMeta.limit}
                error={rawMaterialMeta.error}
                onRetry={() => { void fetchRawMaterials(rawMaterialMeta.page, rawMaterialMeta.limit) }}
              >
                {rawMaterials.length === 0 ? (
                  <tr className="border-t border-border">
                    <td colSpan={7} className="px-5 py-10 text-center text-muted">
                      {rawMaterialMeta.error
                        ? rawMaterialMeta.error
                        : 'No raw materials yet.'}
                    </td>
                  </tr>
                ) : (
                  rawMaterials.map((rawMaterial, index) => {
                    const productKey = getRawMaterialVendorProductKey(
                      rawMaterial.productCode,
                    )
                    const vendorOptions =
                      rawMaterialVendorOptionsByCode[productKey] ?? []
                    const vendorLoading =
                      rawMaterialVendorLoadingByCode[productKey] ?? false
                    const vendorError =
                      rawMaterialVendorErrorByCode[productKey] ?? ''
                    const selectedVendorKey =
                      selectedRawMaterialVendorByCode[productKey] ??
                      pickDefaultVendorOption(rawMaterial, vendorOptions)?.key ??
                      ''
                    const selectedVendorOption = vendorOptions.find(
                      (option) => option.key === selectedVendorKey,
                    )
                    const displayPrice = selectedVendorOption
                      ? getVendorUnitPrice(selectedVendorOption)
                      : rawMaterial.price

                    return (
                      <tr
                        key={rawMaterial.id}
                        className="border-t border-border"
                      >
                        <td className="px-5 py-4 text-sm text-muted">
                          {(rawMaterialMeta.page - 1) * rawMaterialMeta.limit +
                            index +
                            1}
                        </td>
                        <td className="px-5 py-4">
                          {rawMaterial.productCode}
                        </td>
                        <td className="px-5 py-4">{rawMaterial.name}</td>
                        <td className="px-5 py-4 align-top">
                          {vendorOptions.length > 0 ? (
                            <select
                              value={selectedVendorKey}
                              onChange={(event) =>
                                setSelectedRawMaterialVendorByCode((prev) => ({
                                  ...prev,
                                  [productKey]: event.target.value,
                                }))
                              }
                              className="w-56 rounded-xl border border-border bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                            >
                              {vendorOptions.length > 1 ? (
                                <option value="">Select vendor</option>
                              ) : null}
                              {vendorOptions.map((option) => (
                                <option key={option.key} value={option.key}>
                                  {formatVendorOptionLabel(option)}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span
                              title={vendorError || undefined}
                              className="block w-56 whitespace-normal break-words"
                            >
                              {vendorLoading
                                ? 'Loading vendors...'
                                : rawMaterial.vendor || '-'}
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-4">
                          {formatUnitLabel(rawMaterial.unitOfMeasures)}
                        </td>
                        <td className="px-5 py-4 font-medium">
                          {formatPrice(displayPrice)}
                        </td>
                        <td className="px-5 py-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => startEditRawMaterial(rawMaterial)}
                              className="rounded-md border border-border bg-background p-2 text-muted transition hover:bg-primary-soft hover:text-primary"
                              aria-label="Edit raw material"
                              title="Edit raw material"
                            >
                              <i className="bi bi-pencil-square text-base" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteRawMaterial(rawMaterial)}
                              className="rounded-md border border-danger bg-background p-2 text-danger transition hover:bg-danger/10"
                              aria-label="Delete raw material"
                              title="Delete raw material"
                            >
                              <i className="bi bi-trash text-base" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })
                )}
              </LoadingTableBody>
            </table>
          </div>

          {rawMaterialMessage ? (
            <p className="px-5 pb-2 text-xs font-medium text-primary">
              {rawMaterialMessage}
            </p>
          ) : null}
          {rawMaterialExportError ? (
            <p role="alert" className="px-5 pb-2 text-xs font-medium text-red-600">
              {rawMaterialExportError}
            </p>
          ) : null}
          {rawMaterialMeta.error && rawMaterials.length > 0 ? (
            <p className="px-5 pb-2 text-xs font-medium text-red-600">
              {rawMaterialMeta.error}
            </p>
          ) : null}
        </section>
        ) : null}

        {activeTab === 'categories' ? (
        <section className="rounded-md border border-border bg-surface shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div>
              <h2 className="text-lg font-semibold">Categories</h2>
            </div>
            <button
              type="button"
              onClick={openCreateCategory}
              className="rounded-md bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm"
            >
              <span className="flex items-center gap-2">
                <i className="bi bi-tags text-base" aria-hidden="true" />
                <span>Input</span>
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={categorySearchInput}
                onChange={(event) => setCategorySearchInput(event.target.value)}
                placeholder="Search category"
                className="w-56 rounded-2xl border border-border bg-white px-4 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
              />
              <button
                type="button"
                onClick={applyCategorySearch}
                className="rounded-md bg-primary px-4 py-2 text-xs font-semibold text-white"
              >
                Search
              </button>
              <select
                value={categoryStatus}
                onChange={(event) => {
                  setCategoryStatus(event.target.value as CategoryStatusFilter)
                  setCategoryMeta((prev) => ({ ...prev, page: 1 }))
                }}
                className="rounded-2xl border border-border bg-white px-4 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
              >
                <option value="active">Active</option>
                <option value="disabled">Disabled</option>
              </select>
            </div>
          </div>

          <TablePagination
            page={categoryMeta.page}
            totalPages={categoryMeta.totalPages}
            loading={categoryMeta.loading}
            summary={`Showing ${categories.length} of ${categoryMeta.total} categories`}
            onPageChange={(page) =>
              fetchCategories(page, categoryMeta.limit, categorySearch)
            }
            className="border-b border-border bg-white px-5 py-4"
          />

          <div className="max-w-full overflow-x-auto">
            <table className="dm-table min-w-full text-sm">
              <thead className="bg-background">
                <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                  <th className="w-16 px-5 py-4 font-semibold">No</th>
                  <th className="px-5 py-4 font-semibold">Category Name</th>
                  <th className="px-5 py-4 font-semibold">Action</th>
                </tr>
              </thead>
              <LoadingTableBody
                key={JSON.stringify([categoryMeta.page, categorySearch, categoryStatus])}
                loading={categoryMeta.loading}
                columns={3}
                rowCount={categories.length}
                label="Loading categories..."
                pageSize={categoryMeta.limit}
                error={categoryMeta.error}
                onRetry={() => { void fetchCategories(categoryMeta.page, categoryMeta.limit) }}
              >
                {categories.length === 0 ? (
                  <tr className="border-t border-border">
                    <td colSpan={3} className="px-5 py-10 text-center text-muted">
                      {categoryMeta.error
                        ? categoryMeta.error
                        : 'No categories found.'}
                    </td>
                  </tr>
                ) : (
                  categories.map((category, index) => (
                    <tr key={category.id} className="border-t border-border">
                      <td className="px-5 py-4 text-sm text-muted">
                        {(categoryMeta.page - 1) * categoryMeta.limit +
                          index +
                          1}
                      </td>
                      <td className="px-5 py-4 font-medium text-foreground">
                        {category.name}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => startEditCategory(category)}
                            className="rounded-md border border-border bg-background p-2 text-muted transition hover:bg-primary-soft hover:text-primary"
                            aria-label="Edit category"
                            title="Edit category"
                          >
                            <i className="bi bi-pencil-square text-base" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleCategoryStatus(category)}
                            className="rounded-md border border-primary/40 bg-background p-2 text-primary transition hover:bg-primary-soft"
                            aria-label={
                              category.isActive
                                ? 'Disable category'
                                : 'Activate category'
                            }
                            title={category.isActive ? 'Disable' : 'Activate'}
                          >
                            <i
                              className={`bi ${category.isActive ? 'bi-toggle-on' : 'bi-toggle-off'} text-base`}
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

          {categoryMessage ? (
            <p className="px-5 pb-2 text-xs font-medium text-primary">
              {categoryMessage}
            </p>
          ) : null}
          {categoryMeta.error && categories.length > 0 ? (
            <p className="px-5 pb-2 text-xs font-medium text-red-600">
              {categoryMeta.error}
            </p>
          ) : null}
        </section>
        ) : null}

        {activeTab === 'group-by' ? <SuperadminGroupByManagement /> : null}
        </div>
      </div>
    </div>
  )
}

export default SuperadminMenuManagementPage
