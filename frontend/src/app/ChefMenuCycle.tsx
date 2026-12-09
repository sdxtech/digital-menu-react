import PageHeading from '../components/PageHeading'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import TablePagination from '../components/TablePagination'
import ActionButton from '../components/ActionButton'
import { apiFetch } from '../lib/api'
import { useChefData, type MenuProduction, type Recipe } from '../lib/chef-data'
import { useAuth } from '../lib/auth'
import { formatQuantity } from '../lib/quantity'
import { formatVersionedRecipeName } from '../lib/recipe-version'
import { formatUnitLabel } from '../lib/unit-of-measures'
import { syncSharedCosts } from '../lib/sync-shared-costs'
import { clearRowIngredientSelections, updateMenuRecipeSelection } from '../lib/menu-production-recipe-selection'

const INPUT_ROWS_PER_PAGE = 30 /* Jumlah baris input menu yang ditampilkan per halaman */

type ProductionSiteOption = {
  code: string
  name: string
}

type ProductionUserOption = {
  id: string
  name: string
  email: string
  roles: string[]
}

type ProductionClientOption = {
  id: string
  name: string
  clientId: string
}

type ProductionClientApi = {
  id?: string
  _id?: string
  name?: string
  clientId?: string
}

type MenuGroupApi = {
  id?: string
  _id?: string
  name?: string
}

type MenuGroupOption = {
  id: string
  name: string
}

type ProductionUserApi = {
  id?: string
  _id?: string
  name?: string
  email?: string
  roles?: string[]
  isActive?: boolean
}

type RawMaterialVendorPriceApi = {
  id?: string
  _id?: string
  productCode?: string
  site?: string
  vendor?: string
  currency?: string
  unitOfMeasures?: string
  minimumQuantity?: number
  price?: number
  priceQuantity?: number
}

type RawMaterialVendorPriceOption = {
  key: string
  productCode: string
  site: string
  vendor: string
  currency?: string
  unitOfMeasures: string
  minimumQuantity?: number
  price?: number
  priceQuantity?: number
}

type MenuInputRow = {
  id: string
  group: string
  recipeId: string
  recipeQuery: string
  pricingRecipeId: string
  portion: number | ''
}/* Tipe data untuk menyimpan informasi setiap baris input menu, termasuk id unik, grup, id resep yang dipilih, query teks untuk pencarian resep, dan jumlah porsi */

type MenuProductionIngredientVendorInput = {
  ingredientIndex: number
  productCode?: string
  name?: string
  unitOfMeasures?: string
  vendor?: string
  site?: string
  currency?: string
  minimumQuantity?: number
  price?: number
}

const createMenuInputRow = (values: Partial<MenuInputRow> = {}): MenuInputRow => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  group: values.group ?? '',
  recipeId: values.recipeId ?? '',
  recipeQuery: values.recipeQuery ?? '',
  pricingRecipeId: values.recipeId ?? '',
  portion: values.portion ?? '',
})/* Fungsi untuk membuat baris input menu baru dengan id unik dan nilai default kosong */

const mapProductionUser = (item: ProductionUserApi): ProductionUserOption => ({
  id: item.id ?? item._id ?? '',
  name: item.name ?? '',
  email: item.email ?? '',
  roles: item.roles ?? [],
})

type ChefMenuCycleProps = {
  embedded?: boolean
  title?: string
  requireProductionSite?: boolean
  productionSiteOptions?: ProductionSiteOption[]
  requireProductionActors?: boolean
  submitLabel?: string
  emptySiteMessage?: string
  showEstimatedCostColumns?: boolean
  showIngredientCostColumns?: boolean
  showIngredientVendorColumn?: boolean
  allowIngredientCostSync?: boolean
}

const getVendorUnitPrice = (option?: RawMaterialVendorPriceOption) => {
  const price = Number(option?.price)
  if (!Number.isFinite(price)) return undefined
  return price
}

const ChefMenuCycle = ({
  embedded = false,
  title = 'Menu Production',
  requireProductionSite = false,
  productionSiteOptions = [],
  requireProductionActors = false,
  submitLabel = 'Submit',
  emptySiteMessage = 'Select a production site first.',
  showEstimatedCostColumns = false,
  showIngredientCostColumns = false,
  showIngredientVendorColumn = false,
  allowIngredientCostSync = false,
}: ChefMenuCycleProps = {}) => {
  const location = useLocation()
  const navigate = useNavigate()
  const { accessToken, user } = useAuth()
  const {
    recipes,
    menuProductions,
    addMenuProductionsBulk,
    replaceMenuProductionDraft,
    submitMenuProductionDraft,
    fetchRecipes,
    fetchRecipesByIds,
    searchRecipes,
  } = useChefData()/* Mengambil data resep, produksi menu, dan fungsi untuk menambahkan produksi menu secara bulk dari context ChefData */
  const [productionSite, setProductionSite] = useState('')
  const [productionClientId, setProductionClientId] = useState('')
  const [productionClients, setProductionClients] = useState<
    ProductionClientOption[]
  >([])
  const [productionClientLoading, setProductionClientLoading] = useState(false)
  const [menuGroupOptions, setMenuGroupOptions] = useState<MenuGroupOption[]>([])
  const [menuGroupLoading, setMenuGroupLoading] = useState(false)
  const [menuGroupError, setMenuGroupError] = useState('')
  const [loadedProductionSite, setLoadedProductionSite] = useState('')
  const [siteRecipes, setSiteRecipes] = useState<Recipe[]>([])
  const [siteMenuProductions, setSiteMenuProductions] = useState<
    MenuProduction[]
  >([])
  const [siteUsers, setSiteUsers] = useState<ProductionUserOption[]>([])
  const [productionChefId, setProductionChefId] = useState('')
  const [productionUnitManagerId, setProductionUnitManagerId] = useState('')
  const [siteDataLoading, setSiteDataLoading] = useState(false)
  const [siteDataError, setSiteDataError] = useState('')
  const [recipeSearchResults, setRecipeSearchResults] = useState<Recipe[]>([])
  const [selectedRecipesById, setSelectedRecipesById] = useState<
    Record<string, Recipe>
  >({})
  const recipeInputRef = useRef<HTMLInputElement | null>(null)
  const recipeDropdownRef = useRef<HTMLDivElement | null>(null)
  const [costSyncLoading, setCostSyncLoading] = useState(false)
  const [costSyncMessage, setCostSyncMessage] = useState('')
  const [costSyncError, setCostSyncError] = useState('')
  const [vendorPricesByProductKey, setVendorPricesByProductKey] = useState<
    Record<string, RawMaterialVendorPriceOption[]>
  >({})
  const [vendorPriceLoadingByProductKey, setVendorPriceLoadingByProductKey] =
    useState<Record<string, boolean>>({})
  const [vendorPriceErrorByProductKey, setVendorPriceErrorByProductKey] =
    useState<Record<string, string>>({})
  const [selectedVendorPriceByIngredientKey, setSelectedVendorPriceByIngredientKey] =
    useState<Record<string, string>>({})
  const [customPriceByIngredientKey, setCustomPriceByIngredientKey] =
    useState<Record<string, string>>({})
  const [productionDate, setProductionDate] = useState('')/* Menyimpan tanggal produksi yang dipilih oleh pengguna untuk input menu */
  const [menuRows, setMenuRows] = useState<MenuInputRow[]>([createMenuInputRow()])/* Menyimpan daftar baris input menu yang sedang diedit oleh pengguna, dengan nilai awal satu baris kosong */
  const [inputError, setInputError] = useState('')/* Menyimpan pesan error yang terkait dengan input menu, seperti validasi atau kesalahan saat submit */
  const [inputMessage, setInputMessage] = useState('')/* Menyimpan pesan informasi yang terkait dengan input menu, seperti keberhasilan penambahan baris atau submit */
  const [expandedMenuRows, setExpandedMenuRows] = useState<string[]>([])/* Menyimpan daftar baris menu yang diperluas untuk menampilkan detail */
  const [inputPage, setInputPage] = useState(1)/* Menyimpan halaman saat ini untuk paginasi baris input menu, dengan nilai awal halaman 1 */
  const [activeRecipeDropdownId, setActiveRecipeDropdownId] = useState<string | null>(null)
  const draftState = (
    location.state as {
      menuProductionDraft?: {
        productionCode: string
        menus: MenuProduction[]
      }
    } | null
  )?.menuProductionDraft
  const draftProductionCode = draftState?.productionCode?.trim() ?? ''
  const [draftCostsSynced, setDraftCostsSynced] = useState(false)
  const productionDraftsPath = user?.role === 'superadmin'
    ? '/superadmin/menu-production-drafts'
    : '/chef/menu-production-drafts'
  const productionPath = user?.role === 'superadmin'
    ? '/superadmin/menu-management?tab=menu-production'
    : '/chef/menu-cycle'
  const hydratedDraftRef = useRef('')
  const savedDraftCode = useRef('')
  const draftInputsChanged = useRef(false)
  const restoredDraftMenusRef = useRef<Map<string, MenuProduction>>(new Map())
  const restoredDraftVendorsRef = useRef('')
  const [draftRecipesLoading, setDraftRecipesLoading] = useState(false)
  const [draftRecipesError, setDraftRecipesError] = useState('')

  useEffect(() => {
    if (!draftProductionCode || !accessToken) return
    let cancelled = false
    const ids = Array.from(new Set(
      (draftState?.menus ?? []).map((menu) => menu.recipeId).filter(
        (id): id is string => Boolean(id),
      ),
    ))
    setDraftRecipesLoading(true)
    setDraftRecipesError('')
    fetchRecipesByIds(ids)
      .then((items) => {
        if (cancelled) return
        setSelectedRecipesById((current) => ({
          ...current,
          ...Object.fromEntries(items.map((recipe) => [recipe.id, recipe])),
        }))
        const availableIds = new Set(items.filter((recipe) =>
          recipe.approvalStatus === 'approved' &&
          recipe.status === 'active' && recipe.isActive,
        ).map((recipe) => recipe.id))
        if (ids.some((id) => !availableIds.has(id))) {
          setDraftRecipesError('A recipe in this draft is unavailable. Select an active approved recipe before saving.')
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setDraftRecipesError(
          error instanceof Error ? error.message : 'Failed to load draft recipe ingredients.',
        )
      })
      .finally(() => {
        if (!cancelled) setDraftRecipesLoading(false)
      })
    return () => { cancelled = true }
  }, [accessToken, draftProductionCode, draftState?.menus, fetchRecipesByIds])

  const normalizeText = useCallback(
    (value?: string) => value?.trim().toLowerCase() ?? '',
    [],
  )/* Fungsi untuk menormalisasi teks dengan menghapus spasi di awal dan akhir, serta mengubah ke huruf kecil. Digunakan untuk pencarian resep agar lebih fleksibel. */

  useEffect(() => {
    if (!accessToken) {
      setMenuGroupOptions([])
      return
    }

    let cancelled = false
    setMenuGroupLoading(true)
    setMenuGroupError('')
    apiFetch<{ items?: MenuGroupApi[] }>(
      '/menu-groups?limit=100&isActive=true',
      undefined,
      accessToken,
    )
      .then((data) => {
        if (cancelled) return
        setMenuGroupOptions(
          (data.items ?? [])
            .map((item) => ({
              id: item.id ?? item._id ?? '',
              name: item.name?.trim() ?? '',
            }))
            .filter((item) => item.id && item.name),
        )
      })
      .catch((reason) => {
        if (cancelled) return
        setMenuGroupOptions([])
        setMenuGroupError(
          reason instanceof Error
            ? reason.message
            : 'Failed to load Group By options.',
        )
      })
      .finally(() => {
        if (!cancelled) setMenuGroupLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [accessToken])
  const chefProductionSite = useMemo(() => {
    if (requireProductionSite) return ''
    return user?.site?.trim() || ''
  }, [requireProductionSite, user?.site])
  const getVendorPricesProductKey = useCallback(
    (productCode?: string) =>
      `${productionSite || chefProductionSite || 'all'}::${normalizeText(
        productCode,
      )}`,
    [chefProductionSite, normalizeText, productionSite],
  )
  const getIngredientVendorSelectionKey = useCallback(
    (rowId: string, index: number, productCode?: string) =>
      `${rowId}::${index}::${normalizeText(productCode)}`,
    [normalizeText],
  )

  useEffect(() => {
    if (!draftProductionCode || hydratedDraftRef.current === draftProductionCode) {
      return
    }
    const draftMenus = draftState?.menus ?? []
    if (!draftMenus.length) return

    hydratedDraftRef.current = draftProductionCode
    savedDraftCode.current = draftProductionCode
    draftInputsChanged.current = false
    setProductionSite(draftMenus[0]?.site ?? '')
    setProductionChefId(draftMenus[0]?.createdBy ?? '')
    setProductionUnitManagerId(draftMenus[0]?.unitManagerId ?? '')
    setProductionDate(draftMenus[0]?.productionDate ?? '')
    const restoredRows = draftMenus.map((menu) =>
      createMenuInputRow({
        group: menu.group ?? '',
        recipeId: menu.recipeId ?? '',
        recipeQuery: menu.menuName,
        portion: menu.portion > 0 ? menu.portion : '',
      }),
    )
    restoredDraftMenusRef.current = new Map(
      restoredRows.map((row, index) => [row.id, draftMenus[index]]),
    )
    restoredDraftVendorsRef.current = ''
    setDraftCostsSynced(false)
    setMenuRows(restoredRows)
    setInputPage(1)
    setInputError('')
    setInputMessage(`Continuing draft ${draftProductionCode}.`)
  }, [draftProductionCode, draftState?.menus])

  useEffect(() => {
    const draftClientCode = draftState?.menus?.[0]?.clientId?.trim()
    if (!draftClientCode || productionClientId || !productionClients.length) return
    const client = productionClients.find(
      (item) => normalizeText(item.clientId) === normalizeText(draftClientCode),
    )
    if (client) setProductionClientId(client.id)
  }, [
    draftState?.menus,
    normalizeText,
    productionClientId,
    productionClients,
  ])

  const formatPrice = (value?: number) => {
    if (value === undefined || value === null || !Number.isFinite(value)) {
      return '-'
    }
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(value)
  }

  const mapVendorPriceOption = useCallback(
    (item: RawMaterialVendorPriceApi): RawMaterialVendorPriceOption | null => {
      const productCode = item.productCode?.trim() ?? ''
      const site = item.site?.trim() ?? ''
      const vendor = item.vendor?.trim() ?? ''
      const unitOfMeasures = item.unitOfMeasures?.trim() ?? ''
      if (!productCode || !site || !unitOfMeasures) return null

      const minimumQuantity = Number.isFinite(Number(item.minimumQuantity))
        ? Number(item.minimumQuantity)
        : undefined
      const price = Number.isFinite(Number(item.price))
        ? Number(item.price)
        : undefined
      const priceQuantity =
        Number.isFinite(Number(item.priceQuantity)) &&
        Number(item.priceQuantity) > 0
          ? Number(item.priceQuantity)
          : undefined
      const currency = item.currency?.trim() || undefined
      const key = [
        normalizeText(productCode),
        normalizeText(site),
        normalizeText(vendor),
        normalizeText(currency),
        normalizeText(unitOfMeasures),
        minimumQuantity ?? '',
        price ?? '',
        priceQuantity ?? '',
      ].join('|')

      return {
        key,
        productCode,
        site,
        vendor,
        currency,
        unitOfMeasures,
        minimumQuantity,
        price,
        priceQuantity,
      }
    },
    [normalizeText],
  )

  const formatVendorPriceLabel = (option: RawMaterialVendorPriceOption) => {
    return !option.vendor || option.vendor.toUpperCase() === 'NO VENDOR' ? 'No vendor' : option.vendor
  }

  const sortVendorPriceOptions = useCallback(
    (options: RawMaterialVendorPriceOption[]) =>
      options.sort((a, b) =>
        [a.vendor, a.site, String(a.minimumQuantity ?? '')]
          .join(' ')
          .localeCompare(
            [b.vendor, b.site, String(b.minimumQuantity ?? '')].join(' '),
            undefined,
            { sensitivity: 'base' },
          ),
      ),
    [],
  )

  const pickDefaultVendorPriceOption = (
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

  const getSelectedVendorPriceKey = (
    selectionKey: string,
    options: RawMaterialVendorPriceOption[],
  ) => {
    const selectedKey = selectedVendorPriceByIngredientKey[selectionKey]
    if (selectedKey && options.some((option) => option.key === selectedKey)) {
      return selectedKey
    }
    return pickDefaultVendorPriceOption(options)?.key ?? ''
  }

  const getIngredientUnitPrice = (
    ingredient: Recipe['ingredients'][number],
    vendorPrice?: RawMaterialVendorPriceOption,
  ) => {
    if (Number.isFinite(getVendorUnitPrice(vendorPrice))) {
      return getVendorUnitPrice(vendorPrice)
    }
    if (ingredient.priceSourceSite) return undefined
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

  const getManualUnitPrice = (selectionKey: string) => {
    const enteredPrice = customPriceByIngredientKey[selectionKey]
    if (enteredPrice === undefined || enteredPrice.trim() === '') {
      return undefined
    }
    const parsedPrice = Number(enteredPrice)
    return Number.isFinite(parsedPrice) && parsedPrice >= 0
      ? parsedPrice
      : undefined
  }
  const isUnsyncedDraftRow = (row: MenuInputRow) =>
    Boolean(draftProductionCode) && !draftCostsSynced &&
    restoredDraftMenusRef.current.get(row.id)?.recipeId === row.recipeId

  const sortedProductionSiteOptions = useMemo(
    () =>
      productionSiteOptions
        .filter((site) => site.code.trim())
        .slice()
        .sort((a, b) =>
          (a.name || a.code).localeCompare(b.name || b.code, undefined, {
            sensitivity: 'base',
          }),
        ),
    [productionSiteOptions],
  )
  const selectedProductionSiteName = useMemo(
    () =>
      sortedProductionSiteOptions
        .find((site) => site.code === productionSite)
        ?.name.trim() ?? '',
    [productionSite, sortedProductionSiteOptions],
  )
  const getRecipeSiteText = (recipe: Recipe) =>
    recipe.siteName?.trim() || recipe.site?.trim() || 'All sites'

  const siteDataReady =
    !requireProductionSite ||
    (Boolean(productionSite) && loadedProductionSite === productionSite)
  const scopedRecipes = useMemo(() => {
    if (!requireProductionSite) return recipes
    return siteDataReady ? siteRecipes : []
  }, [recipes, requireProductionSite, siteDataReady, siteRecipes])
  const scopedMenuProductions = useMemo(() => {
    if (!requireProductionSite) return menuProductions
    return siteDataReady ? siteMenuProductions : []
  }, [
    menuProductions,
    requireProductionSite,
    siteDataReady,
    siteMenuProductions,
  ])

  const activeRecipeQuery = useMemo(
    () => menuRows.find((row) => row.id === activeRecipeDropdownId)?.recipeQuery.trim() ?? '',
    [activeRecipeDropdownId, menuRows],
  )

  const updateRecipeDropdownPosition = useCallback(() => {
    const input = recipeInputRef.current
    const dropdown = recipeDropdownRef.current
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
    dropdown.style.borderRadius = placement === 'below' ? '0 0 0.75rem 0.75rem' : '0.75rem 0.75rem 0 0'
    dropdown.style.visibility = 'visible'
  }, [])

  useEffect(() => {
    if (!activeRecipeDropdownId) return

    let animationFrame = 0
    const syncPosition = () => {
      updateRecipeDropdownPosition()
      animationFrame = window.requestAnimationFrame(syncPosition)
    }
    animationFrame = window.requestAnimationFrame(syncPosition)

    return () => {
      window.cancelAnimationFrame(animationFrame)
    }
  }, [
    activeRecipeDropdownId,
    activeRecipeQuery,
    recipeSearchResults,
    updateRecipeDropdownPosition,
  ])

  useEffect(() => {
    if (activeRecipeQuery.length < 2) {
      setRecipeSearchResults([])
      return
    }
    if (requireProductionSite && !siteDataReady) return

    let cancelled = false
    const timer = window.setTimeout(() => {
      searchRecipes(activeRecipeQuery, {
        limit: 20,
        ...(requireProductionSite && productionSite ? { site: productionSite } : {}),
      })
        .then((results) => {
          if (!cancelled) setRecipeSearchResults(results)
        })
        .catch(() => {
          if (!cancelled) setRecipeSearchResults([])
        })
    }, 250)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [
    activeRecipeQuery,
    productionSite,
    requireProductionSite,
    searchRecipes,
    siteDataReady,
  ])

  const chefOptions = useMemo(
    () =>
      siteUsers
        .filter((user) => user.roles.includes('chef'))
        .sort((a, b) =>
          (a.name || a.email).localeCompare(b.name || b.email, undefined, {
            sensitivity: 'base',
          }),
        ),
    [siteUsers],
  )
  const unitManagerOptions = useMemo(
    () =>
      siteUsers
        .filter((user) => user.roles.includes('unit-manager'))
        .sort((a, b) =>
          (a.name || a.email).localeCompare(b.name || b.email, undefined, {
            sensitivity: 'base',
          }),
        ),
    [siteUsers],
  )

  const availableRecipes = useMemo(
    () =>
      [
        ...Object.values(selectedRecipesById),
        ...scopedRecipes,
        ...recipeSearchResults,
      ]
        .filter((recipe, index, recipes) =>
          recipes.findIndex((candidate) => candidate.id === recipe.id) === index,
        )
        .filter(
        (recipe) =>
          recipe.approvalStatus === 'approved' &&
          recipe.status === 'active' &&
          recipe.isActive,
        )
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name)),
    [recipeSearchResults, scopedRecipes, selectedRecipesById],
  )/* Menghitung daftar resep yang tersedia untuk dipilih dalam input menu, yaitu resep yang sudah disetujui oleh Unit Manager dan berstatus aktif. Hasilnya diurutkan berdasarkan nama resep. Digunakan useMemo untuk menghindari perhitungan ulang yang tidak perlu saat render. */

  const recipeById = useMemo(() => {
    return availableRecipes.reduce<Record<string, (typeof availableRecipes)[number]>>(
      (acc, recipe) => {
        acc[recipe.id] = recipe
        return acc
      },
      {},
    )
  }, [availableRecipes])/* Membuat objek lookup untuk resep berdasarkan id, sehingga memudahkan pencarian informasi resep saat pengguna memilih menu dalam input. Digunakan useMemo untuk menghindari perhitungan ulang yang tidak perlu saat render. */

  useEffect(() => {
    const nextTotalPages = Math.max(1, Math.ceil(menuRows.length / INPUT_ROWS_PER_PAGE))
    setInputPage((prev) => Math.min(prev, nextTotalPages))
  }, [menuRows.length])/* Efek samping untuk memastikan halaman input tetap valid saat jumlah baris menu berubah, terutama saat menambah atau menghapus baris. Jika jumlah baris berkurang sehingga halaman saat ini melebihi total halaman, maka halaman akan disesuaikan ke total halaman yang baru. */

  useEffect(() => {
    if (embedded || !accessToken || !user?.site) return

    apiFetch(
      '/notifications/mark-role-read',
      {
        method: 'PATCH',
        body: JSON.stringify({
          siteCode: user.site,
          targetUserRole: 'chef',
          componentKey: 'MENU_PRODUCTION_RECORDS',
        }),
      },
      accessToken,
    )
      .then(() => window.dispatchEvent(new CustomEvent('refresh-notifications')))
      .catch((err) =>
        console.error('Failed to clear legacy chef menu production badges:', err),
      )
  }, [accessToken, embedded, user?.site])

  useEffect(() => {
    if (!requireProductionSite || draftProductionCode) return
    setMenuRows([createMenuInputRow()])
    setSelectedRecipesById({})
    setExpandedMenuRows([])
    setInputPage(1)
    setInputError('')
    setInputMessage('')
    setProductionChefId('')
    setProductionUnitManagerId('')
    setProductionClientId('')
    setProductionClients([])
    setVendorPricesByProductKey({})
    setVendorPriceLoadingByProductKey({})
    setVendorPriceErrorByProductKey({})
    setSelectedVendorPriceByIngredientKey({})
  }, [productionSite, requireProductionSite, draftProductionCode])

  const clientSiteCode = requireProductionSite
    ? productionSite
    : user?.site?.trim() ?? ''

  useEffect(() => {
    if (!accessToken || !clientSiteCode) {
      setProductionClients([])
      setProductionClientId('')
      setProductionClientLoading(false)
      return
    }

    let cancelled = false
    setProductionClientLoading(true)
    apiFetch<{ items?: ProductionClientApi[] }>(
      `/clients/by-site/${encodeURIComponent(clientSiteCode)}`,
      undefined,
      accessToken,
    )
      .then((data) => {
        if (cancelled) return
        setProductionClients(
          (data.items ?? [])
            .map((client) => ({
              id: client.id ?? client._id ?? '',
              name: client.name ?? '',
              clientId: client.clientId ?? '',
            }))
            .filter((client) => client.id && client.name && client.clientId)
            .sort((first, second) => {
              const clientIdOrder = first.clientId.localeCompare(second.clientId, undefined, {
                numeric: true,
                sensitivity: 'base',
              })
              return clientIdOrder || first.name.localeCompare(second.name, undefined, {
                sensitivity: 'base',
              })
            }),
        )
      })
      .catch(() => {
        if (!cancelled) setProductionClients([])
      })
      .finally(() => {
        if (!cancelled) setProductionClientLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [accessToken, clientSiteCode])

  useEffect(() => {
    if (!requireProductionSite) return

    if (!productionSite) {
      setLoadedProductionSite('')
      setSiteRecipes([])
      setSiteMenuProductions([])
      setSiteUsers([])
      setSiteDataError('')
      setSiteDataLoading(false)
      return
    }

    let cancelled = false
    setSiteDataLoading(true)
    setSiteDataError('')
    Promise.all([
      fetchRecipes({ site: productionSite }),
      accessToken
        ? apiFetch<{ items?: ProductionUserApi[] }>(
            `/superadmin/users?site=${encodeURIComponent(
              productionSite,
            )}&limit=100`,
            undefined,
            accessToken,
          )
        : Promise.resolve({ items: [] }),
    ])
      .then(([nextRecipes, userData]) => {
        if (cancelled) return
        setSiteRecipes(nextRecipes)
        setSiteMenuProductions([])
        setSiteUsers(
          (userData.items ?? [])
            .filter((user) => user.isActive !== false)
            .map(mapProductionUser)
            .filter((user) => user.id),
        )
        setLoadedProductionSite(productionSite)
      })
      .catch((error) => {
        if (cancelled) return
        const message =
          error instanceof Error
            ? error.message
            : 'Failed to load menu production data.'
        setLoadedProductionSite('')
        setSiteRecipes([])
        setSiteMenuProductions([])
        setSiteUsers([])
        setSiteDataError(message)
      })
      .finally(() => {
        if (cancelled) return
        setSiteDataLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [accessToken, fetchRecipes, productionSite, requireProductionSite])

  useEffect(() => {
    if (!showIngredientVendorColumn || !accessToken) return

    const productCodes = new Set<string>()
    menuRows.forEach((row) => {
      const recipe = recipeById[row.recipeId]
      ;(recipe?.ingredients ?? []).forEach((ingredient) => {
        if (ingredient.productCode?.trim()) {
          productCodes.add(ingredient.productCode.trim())
        }
      })
    })

    productCodes.forEach((productCode) => {
      const productKey = getVendorPricesProductKey(productCode)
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

      const fetchVendorPrices = async (site?: string) => {
        const params = new URLSearchParams({ ownSiteOnly: 'true' })
        if (site?.trim()) params.set('site', site.trim())
        const query = params.toString()
        return apiFetch<RawMaterialVendorPriceApi[]>(
          `/raw-materials/${encodeURIComponent(productCode)}/vendor-prices${
            query ? `?${query}` : ''
          }`,
          undefined,
          accessToken,
        )
      }

      ;(async () => {
        try {
          const vendorPriceSite =
            productionSite || chefProductionSite
          const items = vendorPriceSite
            ? await fetchVendorPrices(vendorPriceSite)
            : await fetchVendorPrices()
          const byKey = new Map<string, RawMaterialVendorPriceOption>()
          items.forEach((item) => {
            const option = mapVendorPriceOption(item)
            if (option) byKey.set(option.key, option)
          })
          const options = sortVendorPriceOptions(Array.from(byKey.values()))
          setVendorPricesByProductKey((prev) => ({
            ...prev,
            [productKey]: options,
          }))
        } catch (error) {
          setVendorPriceErrorByProductKey((prev) => ({
            ...prev,
            [productKey]:
              error instanceof Error
                ? error.message
                : 'Failed to load vendors.',
          }))
        } finally {
          setVendorPriceLoadingByProductKey((prev) => ({
            ...prev,
            [productKey]: false,
          }))
        }
      })()
    })
  }, [
    accessToken,
    chefProductionSite,
    getVendorPricesProductKey,
    mapVendorPriceOption,
    menuRows,
    productionSite,
    recipeById,
    selectedProductionSiteName,
    showIngredientVendorColumn,
    sortVendorPriceOptions,
    vendorPriceLoadingByProductKey,
    vendorPricesByProductKey,
  ])

  useEffect(() => {
    if (
      !draftProductionCode ||
      restoredDraftVendorsRef.current === draftProductionCode ||
      !showIngredientVendorColumn
    ) {
      return
    }

    const rowsWithRecipes = menuRows
      .filter((row) => restoredDraftMenusRef.current.has(row.id))
      .map((row) => ({
        row,
        recipe: recipeById[row.recipeId],
        draftMenu: restoredDraftMenusRef.current.get(row.id),
      }))
    if (!rowsWithRecipes.length) return
    if (rowsWithRecipes.some(({ row, draftMenu }) => row.recipeId !== draftMenu?.recipeId)) return
    if (rowsWithRecipes.some(({ recipe }) => !recipe)) return

    const allVendorDataLoaded = rowsWithRecipes.every(({ recipe }) =>
      (recipe?.ingredients ?? []).every((ingredient) => {
        if (ingredient.ingredientType === 'NMP') return true
        const productKey = getVendorPricesProductKey(ingredient.productCode)
        return Object.prototype.hasOwnProperty.call(
          vendorPricesByProductKey,
          productKey,
        )
      }),
    )
    if (!allVendorDataLoaded) return

    const nextSelectedVendors: Record<string, string> = {}
    const nextCustomPrices: Record<string, string> = {}
    rowsWithRecipes.forEach(({ row, recipe, draftMenu }) => {
      recipe?.ingredients.forEach((ingredient, ingredientIndex) => {
        const savedVendor = draftMenu?.ingredientVendors?.find(
          (item) => item.ingredientIndex === ingredientIndex,
        )
        if (!savedVendor) return
        const selectionKey = getIngredientVendorSelectionKey(
          row.id,
          ingredientIndex,
          ingredient.productCode,
        )
        if (
          ingredient.ingredientType === 'NMP' ||
          normalizeText(savedVendor.vendor) === 'custom'
        ) {
          if (Number.isFinite(Number(savedVendor.price))) {
            nextCustomPrices[selectionKey] = String(savedVendor.price)
          }
          return
        }

        const productKey = getVendorPricesProductKey(ingredient.productCode)
        const option = (vendorPricesByProductKey[productKey] ?? []).find(
          (item) =>
            normalizeText(item.vendor) === normalizeText(savedVendor.vendor) &&
            normalizeText(item.site) === normalizeText(savedVendor.site),
        )
        if (option) nextSelectedVendors[selectionKey] = option.key
        if (savedVendor.price != null) {
          nextCustomPrices[selectionKey] = String(savedVendor.price)
        }
      })
    })

    restoredDraftVendorsRef.current = draftProductionCode
    // Preserve edits made in newly added/replaced rows while draft vendors loaded.
    setSelectedVendorPriceByIngredientKey((current) => ({ ...nextSelectedVendors, ...current }))
    setCustomPriceByIngredientKey((current) => ({ ...nextCustomPrices, ...current }))
  }, [
    draftProductionCode,
    draftState?.menus,
    getIngredientVendorSelectionKey,
    getVendorPricesProductKey,
    menuRows,
    normalizeText,
    recipeById,
    showIngredientVendorColumn,
    vendorPricesByProductKey,
  ])

  const toggleMenuRowDetails = (id: string) => {
    setExpandedMenuRows((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }/* Fungsi untuk menambahkan atau menghapus id baris menu dari daftar expandedMenuRows, yang menentukan apakah detail resep untuk baris tersebut ditampilkan atau disembunyikan. */

  const productionStats = useMemo(
    () => ({
      approved: scopedMenuProductions.filter(
        (item) => item.approvalStatus === 'approved',
      ).length,
      pending: scopedMenuProductions.filter((item) => item.approvalStatus === 'pending')
        .length,
      rejected: scopedMenuProductions.filter(
        (item) => item.approvalStatus === 'rejected',
      ).length,
      total: scopedMenuProductions.length,
    }),
    [scopedMenuProductions],
  )/* Menghitung statistik produksi menu berdasarkan data menuProductions, termasuk jumlah yang disetujui, menunggu persetujuan, ditolak, dan total. Hasilnya digunakan untuk menampilkan informasi ringkasan di bagian atas halaman. Digunakan useMemo untuk menghindari perhitungan ulang yang tidak perlu saat render. */  

  const findRecipeByExactQuery = (query: string) => {
    const normalized = normalizeText(query)
    if (!normalized) return undefined
    return availableRecipes.find((recipe) => {
      const name = normalizeText(recipe.name)
      const recipeCode = normalizeText(recipe.recipeCode)
      const versionedName = normalizeText(formatVersionedRecipeName(recipe))
      return (
        name === normalized ||
        recipeCode === normalized ||
        versionedName === normalized
      )
    })
  }/* Fungsi untuk mencari resep yang cocok dengan query pencarian secara tepat, baik berdasarkan nama resep maupun kode resep. Query dan data resep dinormalisasi untuk memastikan pencarian tidak sensitif terhadap spasi atau huruf kapital. Digunakan untuk menentukan apakah input pengguna cocok dengan salah satu resep yang tersedia saat mereka mengetik di kolom menu. */

  const getRecipeSuggestions = (query: string) => {
    const normalized = normalizeText(query)
    const filtered = !normalized
      ? availableRecipes
      : availableRecipes.filter((recipe) => {
          const searchable = [
            recipe.recipeCode,
            recipe.name,
            formatVersionedRecipeName(recipe),
            recipe.category,
            getRecipeSiteText(recipe),
          ]
            .filter(Boolean)
            .join(' ')
          return normalizeText(searchable).includes(normalized)
        })
    return filtered
      .slice()
      .sort((a, b) => {
        const score = (recipe: Recipe) => {
          const name = normalizeText(recipe.name)
          const code = normalizeText(recipe.recipeCode)
          if (name === normalized || code === normalized) return 0
          if (name.startsWith(normalized) || code.startsWith(normalized)) return 1
          return 2
        }
        return score(a) - score(b) || a.name.localeCompare(b.name)
      })
      .slice(0, 20)
  }/* Fungsi untuk mendapatkan daftar resep yang cocok dengan query pencarian secara parsial berdasarkan kode, nama, kategori, dan site. */

  const updateRowRecipe = (id: string, recipeId: string, recipeQuery: string) => {
    const currentRow = menuRows.find((row) => row.id === id)
    if (!currentRow) return
    const selection = updateMenuRecipeSelection(currentRow, recipeId, recipeQuery)
    if (selection.resetIngredientSelections) {
      draftInputsChanged.current = true
      // A replaced recipe follows Add Menu pricing, not the old draft snapshot.
      restoredDraftMenusRef.current.delete(id)
      setSelectedVendorPriceByIngredientKey((current) => clearRowIngredientSelections(current, id))
      setCustomPriceByIngredientKey((current) => clearRowIngredientSelections(current, id))
    }
    setMenuRows((current) => current.map((row) => row.id === id ? selection.row : row))
  }

  const updateRowMenuQuery = (id: string, value: string) => {
    const matchedRecipe = findRecipeByExactQuery(value)
    updateRowRecipe(id, matchedRecipe?.id ?? '', value)
  }

  const selectRowRecipe = (id: string, recipe: Recipe) => {
    setSelectedRecipesById((current) => ({
      ...current,
      [recipe.id]: recipe,
    }))
    updateRowRecipe(id, recipe.id, formatVersionedRecipeName(recipe))
  }

  const updateRowPortion = (id: string, value: string) => {
    const digitsOnly = value.replace(/\D/g, '')
    setMenuRows((prev) =>
      prev.map((row) =>
        row.id === id
          ? {
              ...row,
              portion: digitsOnly === '' ? '' : Number.parseInt(digitsOnly, 10),
            }
          : row,
      ),
    )
  }/* Fungsi untuk memperbarui nilai porsi dalam baris input menu saat pengguna mengetik. Fungsi ini memastikan bahwa hanya angka yang diterima, dan jika input kosong, nilai porsi akan disimpan sebagai string kosong. Digunakan sebagai onChange handler untuk input porsi. */

  const updateRowGroup = (id: string, value: string) => {
    setMenuRows((prev) =>
      prev.map((row) => (row.id === id ? { ...row, group: value } : row)),
    )
  }

  const validateProductionActors = () => {
    if (!requireProductionActors) return true
    if (!productionUnitManagerId) {
      setInputError('Select a unit manager first.')
      setInputMessage('')
      return false
    }
    if (!productionChefId) {
      setInputError('Select the chef being assisted first.')
      setInputMessage('')
      return false
    }
    return true
  }

  const handleAddMenuRow = () => {
    if (requireProductionSite && !productionSite) {
      setInputError(emptySiteMessage)
      setInputMessage('')
      return
    }

    if (!productionDate) {
      setInputError('Select a production date first.')
      setInputMessage('')
      return
    }

    if (!productionClientId) {
      setInputError('Select a client first.')
      setInputMessage('')
      return
    }

    draftInputsChanged.current = true
    setMenuRows((prev) => {
      const nextRows = [...prev, createMenuInputRow()]
      const nextTotalPages = Math.max(1, Math.ceil(nextRows.length / INPUT_ROWS_PER_PAGE))
      setInputPage(nextTotalPages)
      return nextRows
    })
    setInputError('')
    setInputMessage('New menu row added.')
  }/* Fungsi untuk menambahkan baris input menu baru ke daftar menuRows saat pengguna mengklik tombol "Add menu". Fungsi ini juga memeriksa apakah tanggal produksi sudah dipilih sebelum menambahkan baris baru, dan jika belum, akan menampilkan pesan error. Setelah menambahkan baris baru, fungsi ini juga menghitung total halaman yang baru dan mengatur halaman saat ini ke halaman terakhir untuk memastikan baris baru terlihat. Digunakan sebagai onClick handler untuk tombol "Add menu". */

  const handleRemoveMenuRow = (id: string) => {
    draftInputsChanged.current = true
    setMenuRows((prev) => {
      const nextRows = prev.filter((row) => row.id !== id)
      return nextRows.length === 0 ? [createMenuInputRow()] : nextRows
    })
    setInputError('')
    setInputMessage('Menu row removed.')
  }/* Fungsi untuk menghapus baris input menu dari daftar menuRows berdasarkan id saat pengguna mengklik tombol "X" pada baris tersebut. Setelah menghapus, fungsi ini juga memeriksa apakah daftar menuRows menjadi kosong, dan jika ya, akan menambahkan satu baris input menu kosong sebagai gantinya. Digunakan sebagai onClick handler untuk tombol "X" pada setiap baris menu. */

  const handleSubmitToTimeline = async (
    options: { saveAsDraft?: boolean } = {},
  ) => {
    if (draftRecipesLoading) {
      setInputError('Wait for draft recipe ingredients to finish loading.')
      return
    }
    if (requireProductionSite && !productionSite) {
      setInputError(emptySiteMessage)
      setInputMessage('')
      return
    }

    if (!validateProductionActors()) return

    if (!productionDate) {
      setInputError('Select a production date first.')
      setInputMessage('')
      return
    }

    const selectedClient = productionClients.find(
      (client) => client.id === productionClientId,
    )
    if (!selectedClient) {
      setInputError('Select a valid client first.')
      setInputMessage('')
      return
    }

    const usedRows = menuRows.filter((row) => row.recipeId !== '' || row.portion !== '')

    if (usedRows.length === 0) {
      setInputError('Fill in at least 1 menu row before submitting to the Unit Manager.')
      setInputMessage('')
      return
    }

    const payload: Array<{
      recipeId: string
      menuName: string
      category: string
      group: string
      site?: string
      clientId?: string
      clientName?: string
      chefId?: string
      unitManagerId?: string
      portion: number
      cost: number
      ingredientVendors?: MenuProductionIngredientVendorInput[]
      productionDate: string
      saveAsDraft?: boolean
    }> = []

    for (const row of usedRows) {
      if (!row.recipeId || row.portion === '') {
        setInputError('Make sure each row has a menu and portion.')
        setInputMessage('')
        return
      }

      if (!row.group.trim()) {
        setInputError('Select Group By for every menu row.')
        setInputMessage('')
        return
      }

      const portionValue = Number(row.portion)
      if (!Number.isInteger(portionValue) || portionValue <= 0) {
        setInputError('Portion must be a whole number greater than 0.')
        setInputMessage('')
        return
      }

      const recipe = recipeById[row.recipeId]
      if (!recipe) {
        setInputError(
          'There is an invalid menu. Only approved recipes can be submitted.',
        )
        setInputMessage('')
        return
      }

      for (const [ingredientIndex, ingredient] of recipe.ingredients.entries()) {
        const ingredientSelectionKey = getIngredientVendorSelectionKey(
          row.id,
          ingredientIndex,
          ingredient.productCode,
        )
        const productKey = getVendorPricesProductKey(ingredient.productCode)
        const vendorOptions = (vendorPricesByProductKey[productKey] ?? []).filter((option) => normalizeText(option.unitOfMeasures) === normalizeText(ingredient.unitOfMeasures))
        const vendorDataLoaded = Object.prototype.hasOwnProperty.call(
          vendorPricesByProductKey,
          productKey,
        )
        const vendorLoading = vendorPriceLoadingByProductKey[productKey] ?? false
        const vendorError = vendorPriceErrorByProductKey[productKey] ?? ''
        const isNmp = ingredient.ingredientType === 'NMP'
        if (
          !options.saveAsDraft &&
          showIngredientVendorColumn &&
          !isNmp &&
          (vendorLoading || !vendorDataLoaded)
        ) {
          setInputError(
            `Vendor data is still loading for ingredient ${ingredient.name || ingredient.productCode || ingredientIndex + 1}.`,
          )
          setInputMessage('')
          return
        }
        if (!options.saveAsDraft && showIngredientVendorColumn && !isNmp && vendorError) {
          setInputError(
            `Failed to load vendor for ingredient ${ingredient.name || ingredient.productCode || ingredientIndex + 1}: ${vendorError}`,
          )
          setInputMessage('')
          return
        }
        const selectedVendorKey = getSelectedVendorPriceKey(
          ingredientSelectionKey,
          vendorOptions,
        )
        const selectedVendor = vendorOptions.find(
          (option) => option.key === selectedVendorKey,
        )
        const requiresManualPrice =
          isNmp || isUnsyncedDraftRow(row) ||
          (showIngredientVendorColumn && vendorDataLoaded &&
            (vendorOptions.length === 0 || !(Number(getVendorUnitPrice(selectedVendor)) > 0)))
        const price = requiresManualPrice
          ? getManualUnitPrice(ingredientSelectionKey)
          : getIngredientUnitPrice(ingredient, selectedVendor)
        if (!options.saveAsDraft && (price === undefined || (!isNmp && requiresManualPrice && price <= 0))) {
          setInputError(
            `Enter a price greater than 0 for ingredient ${ingredient.name || ingredient.productCode || ingredientIndex + 1}.`,
          )
          setInputMessage('')
          return
        }
      }
      const ingredientVendors: MenuProductionIngredientVendorInput[] =
        showIngredientVendorColumn
          ? recipe.ingredients
              .map<MenuProductionIngredientVendorInput | null>(
                (ingredient, ingredientIndex) => {
                  const vendorSelectionKey = getIngredientVendorSelectionKey(
                    row.id,
                    ingredientIndex,
                    ingredient.productCode,
                  )
                  if (ingredient.ingredientType === 'NMP') {
                    const nmpPrice = getManualUnitPrice(vendorSelectionKey)
                    return {
                      ingredientIndex,
                      productCode: ingredient.productCode,
                      name: ingredient.name,
                      unitOfMeasures: ingredient.unitOfMeasures,
                      vendor: 'CUSTOM',
                      price: nmpPrice,
                    }
                  }
                  const productKey = getVendorPricesProductKey(
                    ingredient.productCode,
                  )
                  const vendorOptions = (vendorPricesByProductKey[productKey] ?? []).filter((option) => normalizeText(option.unitOfMeasures) === normalizeText(ingredient.unitOfMeasures))
                  if (vendorOptions.length === 0) {
                    return {
                      ingredientIndex,
                      productCode: ingredient.productCode,
                      name: ingredient.name,
                      unitOfMeasures: ingredient.unitOfMeasures,
                      price: getManualUnitPrice(vendorSelectionKey),
                    }
                  }
                  const selectedVendorKey = getSelectedVendorPriceKey(
                    vendorSelectionKey,
                    vendorOptions,
                  )
                  const selectedVendor = vendorOptions.find(
                    (option) => option.key === selectedVendorKey,
                  )
                  if (!selectedVendor) return null

                  return {
                    ingredientIndex,
                    productCode: ingredient.productCode,
                    name: ingredient.name,
                    unitOfMeasures: ingredient.unitOfMeasures,
                    vendor: selectedVendor.vendor,
                    site: selectedVendor.site,
                    currency: selectedVendor.currency,
                    minimumQuantity: selectedVendor.minimumQuantity,
                    price: isUnsyncedDraftRow(row) || !(Number(getVendorUnitPrice(selectedVendor)) > 0)
                      ? getManualUnitPrice(vendorSelectionKey)
                      : getVendorUnitPrice(selectedVendor),
                  }
                },
              )
              .filter(
                (item): item is MenuProductionIngredientVendorInput =>
                  item !== null,
              )
          : []

      payload.push({
        recipeId: recipe.id,
        menuName: recipe.name,
        category: recipe.category,
        group: row.group.trim(),
        ...(requireProductionSite ? { site: productionSite } : {}),
        clientId: selectedClient.clientId,
        clientName: selectedClient.name,
        ...(requireProductionActors
          ? {
              chefId: productionChefId,
              unitManagerId: productionUnitManagerId,
            }
          : {}),
        portion: portionValue,
        cost: 0,
        ...(ingredientVendors.length > 0 ? { ingredientVendors } : {}),
        productionDate,
        ...(options.saveAsDraft ? { saveAsDraft: true } : {}),
      })
    }

    try {
      if (draftProductionCode) {
        if (options.saveAsDraft || draftInputsChanged.current || draftCostsSynced) {
          const updated = await replaceMenuProductionDraft(
            savedDraftCode.current,
            payload.map((item) => ({ ...item, saveAsDraft: true })),
          )
          const nextCode = updated[0]?.productionCode
          if (!nextCode) throw new Error('Updated menu production draft has no production code.')
          savedDraftCode.current = nextCode
          draftInputsChanged.current = false
        }
        if (!options.saveAsDraft) await submitMenuProductionDraft(savedDraftCode.current)
      } else {
        await addMenuProductionsBulk(payload)
      }
      setMenuRows([createMenuInputRow()])
      setInputError('')
      if (options.saveAsDraft) {
        navigate(productionDraftsPath, { replace: true })
        return
      }
      if (draftProductionCode) {
        navigate(productionPath, { replace: true, state: null })
      }
      setInputMessage(
        `${payload.length} menus submitted for ${productionDate}. The record is now available in Store Request.`,
      )
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to save menu production.'
      setInputError(message)
      setInputMessage('')
    }
  }

  const handleCancelProductionDraft = () => {
    hydratedDraftRef.current = ''
    restoredDraftVendorsRef.current = ''
    restoredDraftMenusRef.current.clear()
    setDraftCostsSynced(false)
    setProductionDate('')
    setProductionClientId('')
    setMenuRows([createMenuInputRow()])
    setSelectedRecipesById({})
    setRecipeSearchResults([])
    setExpandedMenuRows([])
    setInputPage(1)
    setActiveRecipeDropdownId(null)
    setSelectedVendorPriceByIngredientKey({})
    setCustomPriceByIngredientKey({})
    setDraftRecipesLoading(false)
    setDraftRecipesError('')
    setInputError('')
    setInputMessage('')
    navigate(location.pathname + location.search, { replace: true, state: null })
  }

  const handleBackfillIngredientCosts = async () => {
    if (!accessToken || costSyncLoading) return

    setCostSyncLoading(true)
    setCostSyncMessage('')
    setCostSyncError('')
    setInputMessage('')
    setInputError('')
    try {
      const result = await syncSharedCosts(accessToken)
      const nextRecipes = await fetchRecipes(
        requireProductionSite && productionSite
          ? { site: productionSite }
          : undefined,
      ).catch(() => null)
      if (nextRecipes && requireProductionSite && productionSite) {
        setSiteRecipes(nextRecipes)
        setLoadedProductionSite(productionSite)
      }
      setDraftCostsSynced(true)
      setVendorPricesByProductKey({})
      setVendorPriceLoadingByProductKey({})
      setVendorPriceErrorByProductKey({})
      const message = `Costs updated for ${result.updatedRecipes} recipes and ${result.updatedDrafts} production drafts across all roles.${nextRecipes ? '' : ' Reload this page to see the latest recipe data.'}`
      setCostSyncMessage(message)
      setInputMessage(message)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to sync ingredient prices.'
      setCostSyncError(message)
      setInputError(message)
    } finally {
      setCostSyncLoading(false)
    }
  }

  const inputTotalPages = Math.max(1, Math.ceil(menuRows.length / INPUT_ROWS_PER_PAGE))
  const paginatedMenuRows = menuRows.slice(
    (inputPage - 1) * INPUT_ROWS_PER_PAGE,
    inputPage * INPUT_ROWS_PER_PAGE,
  )/* Menghitung total halaman untuk paginasi berdasarkan jumlah baris menu dan jumlah baris per halaman. Kemudian, menghitung daftar baris menu yang akan ditampilkan pada halaman saat ini dengan melakukan slicing pada menuRows. Digunakan untuk menampilkan hanya sebagian baris menu sesuai dengan halaman yang dipilih oleh pengguna. */
  const inputTableColumnCount = showEstimatedCostColumns ? 10 : 8

  return (
    <div className="space-y-6" onChangeCapture={() => { draftInputsChanged.current = true }}>
      <div className="space-y-2">
        {!embedded ? (
          <div>
            <PageHeading
              className="text-2xl font-semibold"
              backTo={draftProductionCode ? productionDraftsPath : undefined}
            >
              {title}
            </PageHeading>
          </div>
        ) : null}

        <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-sm">
          <div className="-ml-px -mt-px grid md:grid-cols-4">
            <div className="flex min-w-0 flex-col border-l border-t border-black bg-surface">
              <div className="flex-1 space-y-2 p-2">
                <h3 className="flex items-start gap-2 text-sm font-medium text-foreground">
                  <span aria-hidden="true" className="mt-0.5 h-4 w-2 shrink-0 bg-accent-blue" />
                  Pending
                </h3>
                <div className="break-words text-[24px] font-semibold leading-tight tabular-nums text-foreground">
                  {productionStats.pending}
                </div>
              </div>
            </div>
            <div className="flex min-w-0 flex-col border-l border-t border-black bg-surface">
              <div className="flex-1 space-y-2 p-2">
                <h3 className="flex items-start gap-2 text-sm font-medium text-foreground">
                  <span aria-hidden="true" className="mt-0.5 h-4 w-2 shrink-0 bg-accent-indigo" />
                  Approved
                </h3>
                <div className="break-words text-[24px] font-semibold leading-tight tabular-nums text-foreground">
                  {productionStats.approved}
                </div>
              </div>
            </div>
            <div className="flex min-w-0 flex-col border-l border-t border-black bg-surface">
              <div className="flex-1 space-y-2 p-2">
                <h3 className="flex items-start gap-2 text-sm font-medium text-foreground">
                  <span aria-hidden="true" className="mt-0.5 h-4 w-2 shrink-0 bg-danger" />
                  Rejected
                </h3>
                <div className="break-words text-[24px] font-semibold leading-tight tabular-nums text-foreground">
                  {productionStats.rejected}
                </div>
              </div>
            </div>
            <div className="flex min-w-0 flex-col border-l border-t border-black bg-surface">
              <div className="flex-1 space-y-2 p-2">
                <h3 className="flex items-start gap-2 text-sm font-medium text-foreground">
                  <span aria-hidden="true" className="mt-0.5 h-4 w-2 shrink-0 bg-accent-cyan" />
                  Total menus
                </h3>
                <div className="break-words text-[24px] font-semibold leading-tight tabular-nums text-foreground">
                  {productionStats.total}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-md border border-border bg-surface p-6 shadow-sm">
        <div className="space-y-4">
          <div>
            <h3 className="font-semibold text-foreground">
              Production input
            </h3>
          </div>
          <hr className="-mx-6 border-t border-gray-300" />
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-6 [&>div]:min-w-0">
            {allowIngredientCostSync ? (
              <button
                type="button"
                onClick={handleBackfillIngredientCosts}
                disabled={!accessToken || costSyncLoading || siteDataLoading}
                className="inline-flex items-center gap-2 rounded-md border border-black bg-primary-soft px-4 py-2 text-xs font-semibold text-black disabled:cursor-not-allowed disabled:opacity-100 disabled:text-black"
              >
                <i className="bi bi-arrow-repeat text-base" aria-hidden="true" />
                <span>
                  {costSyncLoading ? 'Syncing prices...' : 'Sync prices'}
                </span>
              </button>
            ) : null}
            {requireProductionSite ? (
              <div>
                <label className="text-xs font-medium text-black">
                  Production site
                </label>
                <select
                  value={productionSite}
                  disabled={Boolean(draftProductionCode)}
                  onChange={(event) => setProductionSite(event.target.value)}
                  className="mt-2 w-full min-w-0 rounded-xl border border-black bg-white text-black [color-scheme:light] px-3 py-2 text-xs shadow-sm outline-none focus:border-black focus:ring-4 focus:ring-accent-blue/20"
                >
                  <option value="">Select site</option>
                  {sortedProductionSiteOptions.map((site) => (
                    <option key={site.code} value={site.code}>
                      {site.name ? `${site.name} (${site.code})` : site.code}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            {requireProductionActors ? (
              <>
                <div>
                  <label className="text-xs font-medium text-black">
                    Unit Manager
                  </label>
                  <select
                    value={productionUnitManagerId}
                    onChange={(event) =>
                      setProductionUnitManagerId(event.target.value)
                    }
                    disabled={!siteDataReady || siteDataLoading}
                    className="mt-2 w-full min-w-0 rounded-xl border border-black bg-white text-black [color-scheme:light] px-3 py-2 text-xs shadow-sm outline-none focus:border-black focus:ring-4 focus:ring-accent-blue/20 disabled:cursor-not-allowed disabled:opacity-100 disabled:text-black"
                  >
                    <option value="">Select unit manager</option>
                    {unitManagerOptions.map((user) => (
                      <option key={user.id} value={user.id}>
                        {user.name || user.email}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-black">
                    Chef
                  </label>
                  <select
                    value={productionChefId}
                    disabled={Boolean(draftProductionCode) || !siteDataReady || siteDataLoading}
                    onChange={(event) => setProductionChefId(event.target.value)}
                    className="mt-2 w-full min-w-0 rounded-xl border border-black bg-white text-black [color-scheme:light] px-3 py-2 text-xs shadow-sm outline-none focus:border-black focus:ring-4 focus:ring-accent-blue/20 disabled:cursor-not-allowed disabled:opacity-100 disabled:text-black"
                  >
                    <option value="">Select chef</option>
                    {chefOptions.map((user) => (
                      <option key={user.id} value={user.id}>
                        {user.name || user.email}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : null}
            <div>
              <label className="text-xs font-medium text-black">
                Production date
              </label>
              <input
                type="date"
                value={productionDate}
                onChange={(event) => setProductionDate(event.target.value)}
                className="mt-2 w-full min-w-0 rounded-xl border border-black bg-white text-black [color-scheme:light] px-3 py-2 text-xs shadow-sm outline-none focus:border-black focus:ring-4 focus:ring-accent-blue/20"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-black">
                Client name
              </label>
              <select
                value={productionClientId}
                onChange={(event) => setProductionClientId(event.target.value)}
                disabled={
                  !clientSiteCode || productionClientLoading || productionClients.length === 0
                }
                className="mt-2 w-full min-w-0 rounded-xl border border-black bg-white text-black [color-scheme:light] px-3 py-2 text-xs shadow-sm outline-none focus:border-black focus:ring-4 focus:ring-accent-blue/20 disabled:cursor-not-allowed disabled:opacity-100 disabled:text-black"
              >
                <option value="">
                  {productionClientLoading
                    ? 'Loading clients...'
                    : productionClients.length === 0
                      ? 'No client available'
                      : 'Select client'}
                </option>
                {productionClients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name} ({client.clientId})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {requireProductionSite && productionSite && (siteDataLoading || siteDataError) ? (
          <div className="mt-4 rounded-md border border-border bg-background px-4 py-3 text-xs text-muted">
            {siteDataLoading ? 'Loading site recipes and users...' : siteDataError}
          </div>
        ) : null}

        {costSyncMessage ? (
          <p className="mt-3 text-xs font-medium text-primary">
            {costSyncMessage}
          </p>
        ) : null}
        {costSyncError ? (
          <p className="mt-3 text-xs font-medium text-danger">
            {costSyncError}
          </p>
        ) : null}

        <div className="mt-6 max-w-full overflow-x-auto rounded-md border border-border">
          <TablePagination
            page={inputPage}
            totalPages={inputTotalPages}
            onPageChange={setInputPage}
            summary={`Showing ${paginatedMenuRows.length} of ${menuRows.length} menu rows`}
            className="rounded-t-md border-b border-border bg-white px-4 py-3"
          />
          <table className="dm-table min-w-full bg-white text-sm">
            <thead className="bg-background">
              <tr className="text-left text-xs uppercase tracking-[0.18em] text-muted">
                <th className="w-[48px] px-2 py-3 font-semibold" />
                <th className="w-[48px] px-2 py-3 font-semibold text-center">No</th>
                <th className="px-4 py-3 font-semibold">Group By *</th>
                <th className="px-4 py-3 font-semibold">Recipe ID</th>
                <th className="px-4 py-3 font-semibold">Menu</th>
                <th className="px-4 py-3 font-semibold">Category</th>
                <th className="px-4 py-3 font-semibold">Portion</th>
                {showEstimatedCostColumns ? (
                  <>
                    <th className="px-4 py-3 font-semibold">
                      Estimated Total Cost
                    </th>
                    <th className="px-4 py-3 font-semibold">Cost/Pax</th>
                  </>
                ) : null}
                <th className="px-4 py-3 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody>
              {paginatedMenuRows.map((row, index) => {
                const selectedRecipe = recipeById[row.recipeId]
                const isDetailsOpen = expandedMenuRows.includes(row.id)
                const ingredients = selectedRecipe?.ingredients ?? []
                const basePax =
                  selectedRecipe && selectedRecipe.portionSize > 0
                    ? selectedRecipe.portionSize
                    : 1
                const portionForPreview =
                  typeof row.portion === 'number' && row.portion > 0
                    ? row.portion
                    : null
                const estimatedCostSummary = ingredients.reduce(
                  (summary, ingredient, ingredientIndex) => {
                    const ingredientQty = Number(ingredient.qty)
                    if (!Number.isFinite(ingredientQty)) return { ...summary, incomplete: true }

                    const scaledQty =
                      portionForPreview === null
                        ? ingredientQty
                        : (ingredientQty * portionForPreview) / basePax
                    const productKey = getVendorPricesProductKey(
                      ingredient.productCode,
                    )
                    const vendorSelectionKey = getIngredientVendorSelectionKey(
                      row.id,
                      ingredientIndex,
                      ingredient.productCode,
                    )
                    const siteVendorOptions = (vendorPricesByProductKey[productKey] ?? []).filter((option) => normalizeText(option.unitOfMeasures) === normalizeText(ingredient.unitOfMeasures))
                    const hasSiteVendorResult =
                      Object.prototype.hasOwnProperty.call(
                        vendorPricesByProductKey,
                        productKey,
                      )
                    const vendorLoading =
                      vendorPriceLoadingByProductKey[productKey] ?? false
                    const vendorError =
                      vendorPriceErrorByProductKey[productKey] ?? ''
                    const vendorDataPending =
                      showIngredientVendorColumn &&
                      Boolean(ingredient.productCode?.trim()) &&
                      (vendorLoading ||
                        (!hasSiteVendorResult && !vendorError))
                    const selectedVendorKey = getSelectedVendorPriceKey(
                      vendorSelectionKey,
                      siteVendorOptions,
                    )
                    const selectedVendorPrice = siteVendorOptions.find(
                      (option) => option.key === selectedVendorKey,
                    )
                    const requiresManualPrice =
                      ingredient.ingredientType === 'NMP' || isUnsyncedDraftRow(row) ||
                      (hasSiteVendorResult &&
                        (siteVendorOptions.length === 0 || !(Number(getVendorUnitPrice(selectedVendorPrice)) > 0)))
                    const unitPrice =
                      requiresManualPrice
                        ? getManualUnitPrice(vendorSelectionKey)
                        : getIngredientUnitPrice(
                            ingredient,
                            selectedVendorPrice,
                          )
                    if (unitPrice === undefined || vendorDataPending) {
                      return {
                        ...summary,
                        pending: summary.pending || vendorDataPending,
                        incomplete: true,
                      }
                    }

                    return {
                      total: summary.total + scaledQty * unitPrice,
                      hasCost: true,
                      pending: summary.pending,
                      incomplete: summary.incomplete,
                    }
                  },
                  { total: 0, hasCost: false, pending: false, incomplete: false },
                )
                const estimatedTotalCost = estimatedCostSummary.hasCost && !estimatedCostSummary.incomplete
                  ? estimatedCostSummary.total
                  : undefined
                const estimatedCostPerPax =
                  estimatedTotalCost !== undefined
                    ? portionForPreview !== null && portionForPreview > 0
                      ? estimatedTotalCost / portionForPreview
                      : estimatedTotalCost / basePax
                    : undefined
                const recipeSuggestions = getRecipeSuggestions(row.recipeQuery)
                const menuInputWidth = Math.min(
                  48,
                  Math.max(22, row.recipeQuery.length + 3),
                )
                return (
                  <Fragment key={row.id}>
                    <tr className="border-t border-border">
                      <td className="px-2 py-3">
                        <div className="flex justify-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveMenuRow(row.id)}
                            className="dm-x-button text-sm font-semibold leading-none"
                            aria-label="Remove menu row"
                            title="Remove menu row"
                          >
                            X
                          </button>
                        </div>
                      </td>
                      <td className="px-2 py-3 text-center text-sm text-muted">
                        {(inputPage - 1) * INPUT_ROWS_PER_PAGE + index + 1}
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={row.group}
                          onChange={(event) =>
                            updateRowGroup(row.id, event.target.value)
                          }
                          className="w-[160px] rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                          aria-label={`Group By for menu row ${index + 1}`}
                          title={menuGroupError || undefined}
                          required
                        >
                          <option value="">
                            {menuGroupLoading
                              ? 'Loading groups...'
                              : menuGroupOptions.length === 0
                                ? 'No groups configured'
                                : 'Select group'}
                          </option>
                          {row.group &&
                          !menuGroupOptions.some(
                            (option) => option.name === row.group,
                          ) ? (
                            <option value={row.group}>{row.group} (inactive)</option>
                          ) : null}
                          {menuGroupOptions.map((option) => (
                            <option key={option.id} value={option.name}>
                              {option.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-sm text-muted">
                        {selectedRecipe?.recipeCode ?? '-'}
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="text"
                          value={row.recipeQuery}
                          onChange={(event) =>
                            updateRowMenuQuery(row.id, event.target.value)
                          }
                          onFocus={(event) => {
                            setActiveRecipeDropdownId(row.id)
                            recipeInputRef.current = event.currentTarget
                          }}
                          onBlur={() => {
                            window.setTimeout(() => {
                              setActiveRecipeDropdownId((current) =>
                                current === row.id ? null : current,
                              )
                              recipeInputRef.current = null
                              recipeDropdownRef.current = null
                            }, 150)
                          }}
                          placeholder={
                            availableRecipes.length === 0
                              ? 'No approved menu available'
                              : 'Search menu'
                          }
                          style={{ width: `${menuInputWidth}ch` }}
                          className="max-w-[32rem] rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none transition-[width] duration-150 focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                        />
                        {activeRecipeDropdownId === row.id &&
                        recipeSuggestions.length > 0 ? (
                          createPortal(
                            <div
                              ref={recipeDropdownRef}
                              className="fixed z-[100] overflow-y-auto border border-border bg-white shadow-xl"
                              style={{ visibility: 'hidden' }}
                            >
                              <div className="py-1">
                                {recipeSuggestions.map((recipe) => (
                                  <button
                                    key={recipe.id}
                                    type="button"
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={() => {
                                      selectRowRecipe(row.id, recipe)
                                      setActiveRecipeDropdownId(null)
                                      recipeInputRef.current = null
                                      recipeDropdownRef.current = null
                                    }}
                                    className="block w-full border-b border-border px-3 py-2 text-left last:border-b-0 hover:bg-primary-soft"
                                  >
                                    <span className="block truncate text-sm font-semibold text-foreground">
                                      {formatVersionedRecipeName(recipe)}
                                    </span>
                                    <span className="mt-1 block text-xs text-muted">
                                      {recipe.category || '-'} | {getRecipeSiteText(recipe)}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            </div>
                            , document.body,
                          )
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-sm text-muted">
                        {selectedRecipe?.category ?? '-'}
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
                          placeholder="Example: 10"
                          className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                        />
                      </td>
                      {showEstimatedCostColumns ? (
                        <>
                          <td className="px-4 py-3 font-medium">
                            {estimatedCostSummary.pending
                              ? 'Loading...'
                              : formatPrice(estimatedTotalCost)}
                          </td>
                          <td className="px-4 py-3 font-medium">
                            {estimatedCostSummary.pending
                              ? 'Loading...'
                              : formatPrice(estimatedCostPerPax)}
                          </td>
                        </>
                      ) : null}
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          disabled={!selectedRecipe}
                          onClick={() => {
                            if (!selectedRecipe) return
                            toggleMenuRowDetails(row.id)
                          }}
                          className="rounded-md border border-primary bg-primary-soft px-3 py-2 text-xs font-semibold text-primary hover:bg-primary-soft/80 disabled:cursor-not-allowed disabled:opacity-60"
                          aria-expanded={isDetailsOpen}
                        >
                          {isDetailsOpen ? 'Hide details' : 'View details'}
                        </button>
                      </td>
                    </tr>
                    {isDetailsOpen ? (
                      <tr className="border-t border-border bg-background">
                        <td colSpan={inputTableColumnCount} className="px-4 py-4">
                          {!selectedRecipe ? (
                            <div className="rounded-md border border-border bg-surface p-4 text-sm text-muted">
                              Select a menu to view recipe details.
                            </div>
                          ) : (
                            <div className="rounded-md border border-border bg-surface p-4">
                                <h3 className="font-semibold text-foreground">
                                  Ingredients
                                </h3>
                                <p className="mt-1 text-xs text-muted">
                                  Recipe ingredients
                                </p>
                                <p className="mt-1 text-xs text-muted">
                                  {portionForPreview === null
                                    ? `Qty listed per base pax (${basePax}). Enter portion to preview calculated qty.`
                                    : `Qty calculated from base pax (${basePax}) for ${portionForPreview} portions.`}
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
                                          <th className="w-[40px] px-2 py-3 font-semibold">
                                            No
                                          </th>
                                          <th className="w-[48px] px-2 py-3 font-semibold">
                                            Type
                                          </th>
                                          <th className="w-[64px] px-1 py-3 font-semibold">
                                            Product code
                                          </th>
                                          <th className="min-w-[312px] px-4 py-3 font-semibold">
                                            Ingredient name
                                          </th>
                                          <th className="w-[56px] px-2 py-3 font-semibold">
                                            Prod QTY
                                          </th>
                                          <th className="w-[56px] px-2 py-3 font-semibold">
                                            Prod UOM
                                          </th>
                                          <th className="w-[56px] px-2 py-3 font-semibold">
                                            SR QTY
                                          </th>
                                          <th className="w-[56px] px-2 py-3 font-semibold">
                                            SR UOM
                                          </th>
                                          {showIngredientVendorColumn ? (
                                            <th className="w-[216px] px-4 py-3 font-semibold">
                                              Vendor
                                            </th>
                                          ) : null}
                                          {showIngredientCostColumns ? (
                                            <>
                                              <th className="w-[112px] px-4 py-3 font-semibold">
                                                Price
                                              </th>
                                              <th className="w-[112px] px-4 py-3 font-semibold">
                                                Ingredient Cost
                                              </th>
                                            </>
                                          ) : null}
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {ingredients.map((ingredient, idx) => {
                                          const productKey =
                                            getVendorPricesProductKey(
                                              ingredient.productCode,
                                            )
                                          const siteVendorOptions = (vendorPricesByProductKey[productKey] ?? []).filter((option) => normalizeText(option.unitOfMeasures) === normalizeText(ingredient.unitOfMeasures))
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
                                          const hasSiteVendorResult =
                                            Object.prototype.hasOwnProperty.call(
                                              vendorPricesByProductKey,
                                              productKey,
                                            )
                                          const selectedVendorKey =
                                            getSelectedVendorPriceKey(
                                              vendorSelectionKey,
                                              siteVendorOptions,
                                            )
                                          const selectedVendorPrice =
                                            siteVendorOptions.find(
                                              (option) =>
                                                option.key ===
                                                selectedVendorKey,
                                            )
                                          const isNmp = ingredient.ingredientType === 'NMP'
                                          const requiresManualPrice =
                                            isNmp || isUnsyncedDraftRow(row) ||
                                            (hasSiteVendorResult &&
                                              (siteVendorOptions.length === 0 ||
                                                !(Number(getVendorUnitPrice(selectedVendorPrice)) > 0)))
                                          const scaledQty =
                                            portionForPreview === null
                                              ? ingredient.qty
                                              : (ingredient.qty * portionForPreview) /
                                                basePax
                                          const scaledProdQty =
                                            ingredient.prodQty == null || !Number.isFinite(ingredient.prodQty)
                                              ? undefined
                                              : portionForPreview === null
                                                ? ingredient.prodQty
                                                : (ingredient.prodQty * portionForPreview) / basePax
                                          const unitPrice = requiresManualPrice
                                            ? getManualUnitPrice(
                                                vendorSelectionKey,
                                              )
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
                                              <td className="px-2 py-3 text-sm text-muted">
                                                {idx + 1}
                                              </td>
                                              <td className="px-2 py-3">
                                                {ingredient.ingredientType || '-'}
                                              </td>
                                              <td className="px-1 py-3">
                                                {ingredient.productCode}
                                              </td>
                                              <td className="px-4 py-3">
                                                {ingredient.name}
                                              </td>
                                              <td className="px-2 py-3">
                                                {scaledProdQty === undefined ? '' : formatQuantity(scaledProdQty)}
                                              </td>
                                              <td className="px-2 py-3">
                                                {ingredient.prodUomCode ? formatUnitLabel(ingredient.prodUomCode) : ''}
                                              </td>
                                              <td className="px-2 py-3">
                                                {formatQuantity(scaledQty)}
                                              </td>
                                              <td className="px-2 py-3">
                                                {formatUnitLabel(
                                                  ingredient.unitOfMeasures,
                                                )}
                                              </td>
                                              {showIngredientVendorColumn ? (
                                                <td className="w-[216px] min-w-[216px] px-4 py-3">
                                                  {isNmp ? (
                                                    <input
                                                      type="text"
                                                      value="CUSTOM"
                                                      readOnly
                                                      aria-readonly="true"
                                                      className="w-full rounded-xl border border-border bg-slate-200 px-3 py-2 text-sm text-muted shadow-sm outline-none"
                                                    />
                                                  ) : (
                                                  <select
                                                    value={selectedVendorKey}
                                                    onChange={(event) =>
                                                      setSelectedVendorPriceByIngredientKey(
                                                        (prev) => ({
                                                          ...prev,
                                                          [vendorSelectionKey]:
                                                            event.target.value,
                                                        }),
                                                      )
                                                    }
                                                    disabled={vendorLoading}
                                                    className={`w-full rounded-xl border px-3 py-2 text-sm shadow-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20 disabled:cursor-not-allowed disabled:opacity-60 ${
                                                      siteVendorOptions.length > 1
                                                        ? 'border-amber-400 bg-amber-100'
                                                        : 'border-border bg-white'
                                                    }`}
                                                  >
                                                    {vendorLoading ? (
                                                      <option value="">
                                                        Loading vendors...
                                                      </option>
                                                    ) : siteVendorOptions.length ===
                                                      0 ? (
                                                      <option value="">
                                                        {vendorError ||
                                                          'No vendor'}
                                                      </option>
                                                    ) : null}
                                                    {siteVendorOptions.map(
                                                      (option) => (
                                                        <option
                                                          key={option.key}
                                                          value={option.key}
                                                        >
                                                          {formatVendorPriceLabel(
                                                            option,
                                                          )}
                                                        </option>
                                                      ),
                                                    )}
                                                  </select>
                                                  )}
                                                </td>
                                              ) : null}
                                              {showIngredientCostColumns ? (
                                                <>
                                                  <td className="px-4 py-3 font-medium">
                                                    {requiresManualPrice ? (
                                                      <input
                                                        type="number"
                                                        min={0}
                                                        step="any"
                                                        value={
                                                          customPriceByIngredientKey[
                                                            vendorSelectionKey
                                                          ] ??
                                                          0
                                                        }
                                                        onChange={(event) =>
                                                          setCustomPriceByIngredientKey(
                                                            (prev) => ({
                                                              ...prev,
                                                              [vendorSelectionKey]:
                                                                event.target.value,
                                                            }),
                                                          )
                                                        }
                                                        onWheel={(event) =>
                                                          event.currentTarget.blur()
                                                        }
                                                        placeholder="Price"
                                                        className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent-blue focus:ring-4 focus:ring-accent-blue/20"
                                                      />
                                                    ) : (
                                                      formatPrice(unitPrice)
                                                    )}
                                                  </td>
                                                  <td className="px-4 py-3 font-medium">
                                                    {formatPrice(totalCost)}
                                                  </td>
                                                </>
                                              ) : null}
                                            </tr>
                                          )
                                        })}
                                      </tbody>
                                      {showIngredientCostColumns ? (
                                        <tfoot className="bg-background">
                                          <tr className="border-t border-border">
                                            <td
                                              colSpan={
                                                showIngredientVendorColumn
                                                  ? 7
                                                  : 6
                                              }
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
                                              colSpan={
                                                showIngredientVendorColumn
                                                  ? 7
                                                  : 6
                                              }
                                              className="px-4 py-3 text-center text-xs font-bold uppercase tracking-[0.18em] text-foreground"
                                            >
                                              Estimated Cost/Pax
                                            </td>
                                            <td className="px-4 py-3 font-semibold">
                                              {formatPrice(estimatedCostPerPax)}
                                            </td>
                                          </tr>
                                        </tfoot>
                                      ) : null}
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
              <tr className="border-t border-border">
                <td colSpan={inputTableColumnCount} className="px-4 py-3">
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={handleAddMenuRow}
                      className="inline-flex items-center gap-2 rounded-md border border-primary bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-primary-hover"
                    >
                      <span>+</span>
                      <span>Add menu</span>
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            {draftRecipesLoading ? (
              <p className="text-xs font-medium text-muted">Loading draft recipe ingredients...</p>
            ) : null}
            {draftRecipesError ? (
              <p className="text-xs font-medium text-red-600">{draftRecipesError}</p>
            ) : null}
            {inputError ? (
              <p className="text-xs font-medium text-red-600">{inputError}</p>
            ) : null}
            {inputMessage ? (
              <p className="text-xs font-medium text-primary">{inputMessage}</p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {user?.role === 'superadmin' && showIngredientVendorColumn ? (
              <button type="button"
                disabled={costSyncLoading || Object.values(vendorPriceLoadingByProductKey).some(Boolean)}
                onClick={() => { void handleBackfillIngredientCosts() }}
                className="rounded-md border border-primary bg-white px-4 py-2 text-xs font-semibold text-primary disabled:opacity-60">
                {costSyncLoading ? 'Syncing costs...' : 'Sync Cost'}
              </button>
            ) : null}
            {draftProductionCode && !embedded ? (
              <ActionButton action="cancel" onClick={handleCancelProductionDraft} size="sm" />
            ) : null}
            {!embedded || draftProductionCode ? (
              <button
                type="button"
                onClick={() => handleSubmitToTimeline({ saveAsDraft: true })}
                className="rounded-md border border-primary bg-white px-4 py-2 text-xs font-semibold text-primary hover:bg-primary-soft"
              >
                Save Draft
              </button>
            ) : null}
            <ActionButton
              action="submit"
              onClick={() => handleSubmitToTimeline()}
              size="sm"
              aria-label={submitLabel}
              title={submitLabel}
            />
          </div>
        </div>
      </div>
    </div>
  )
}

export default ChefMenuCycle
