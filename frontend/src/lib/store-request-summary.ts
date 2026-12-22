export type StoreRequestSummaryIngredient = {
  editSources?: Array<{ menuId: string; ingredientIndex: number; qty: number; version: string; pending: boolean }>
  ingredientType?: 'IT' | 'NMP'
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
  plannedIngredientCost?: number
}

type StoreRequestSummaryGroup = {
  items?: Array<{
    ingredients?: StoreRequestSummaryIngredient[]
  }>
  summary?: StoreRequestSummaryIngredient[]
}

export const aggregateStoreRequestSummary = (
  items: StoreRequestSummaryIngredient[] = [],
  groupItByCodeAndVendor = false,
  includeProductionUnits = false,
  groupByPrice = false,
): StoreRequestSummaryIngredient[] => {
  const summaryMap = new Map<string, StoreRequestSummaryIngredient>()
  const nonSummarizedItems: StoreRequestSummaryIngredient[] = []

  items.forEach((item) => {
    // NMP rows must stay separate even when they share the NMP product code.
    // Older IT recipes may not have ingredientType, so infer it from the IT
    // product-code prefix when needed.
    const productCode = String(item.productCode ?? '').trim()
    const isNmpProductCode = productCode.toUpperCase() === 'NMP'
    const isItIngredient =
      item.ingredientType === 'IT' ||
      (!item.ingredientType && productCode.toUpperCase().startsWith('IT'))
    if (
      !isItIngredient ||
      isNmpProductCode
    ) {
      nonSummarizedItems.push({ ...item })
      return
    }

    const name = String(item.name ?? '').trim()
    const unitOfMeasures = String(item.unitOfMeasures ?? '').trim()
    const vendor = String(item.vendor ?? '').trim()
    const identity = (productCode || name).toLowerCase()
    const normalizedUnit = unitOfMeasures.toLowerCase()
    if (!identity || (!groupItByCodeAndVendor && !normalizedUnit)) return

    // Recipe summaries include UOM; bulk ingredient summaries group IT rows
    // by code and vendor across recipes. vendorSite never splits equal vendors.
    const keyBase = groupItByCodeAndVendor
      ? identity
      : `${identity}__${normalizedUnit}`
    const prodUomCode = item.prodUomCode?.trim()
    const itemKey = `${keyBase}__${vendor.toLowerCase()}${includeProductionUnits ? `__${normalizedUnit}` : ''}`
    const key = groupByPrice ? JSON.stringify([itemKey, item.price]) : itemKey
    const hasProductionQuantity = Boolean(prodUomCode) && item.prodQty != null && Number.isFinite(item.prodQty)

    const qty = Number.isFinite(Number(item.qty)) ? Number(item.qty) : 0
    const existing = summaryMap.get(key)
    if (existing) {
      existing.editSources = [...(existing.editSources ?? []), ...(item.editSources ?? [])]
      existing.qty += qty
      if (includeProductionUnits) {
        if (existing.prodQty != null && hasProductionQuantity && item.prodQty != null &&
          existing.prodUomCode?.toLowerCase() === prodUomCode?.toLowerCase()) {
          existing.prodQty += item.prodQty
        } else {
          existing.prodQty = undefined
          existing.prodUomCode = undefined
        }
      }
      if (Number.isFinite(Number(item.ingredientCost))) {
        existing.ingredientCost =
          (existing.ingredientCost ?? 0) + Number(item.ingredientCost)
      }
      if (Number.isFinite(Number(item.plannedIngredientCost))) {
        existing.plannedIngredientCost =
          (existing.plannedIngredientCost ?? 0) +
          Number(item.plannedIngredientCost)
      }
      if ((existing.vendor ?? '') !== vendor) {
        existing.vendor = existing.vendor ? 'Multiple' : vendor || undefined
      }
      if (existing.vendorSite !== item.vendorSite) {
        existing.vendorSite = undefined
      }
      if (existing.price !== item.price) {
        existing.price = undefined
      }
      if (!existing.productCode && productCode) existing.productCode = productCode
      if (!existing.name && name) existing.name = name
      if (!existing.ingredientType && item.ingredientType) {
        existing.ingredientType = item.ingredientType
      }
      if (!existing.unitOfMeasures && unitOfMeasures) {
        existing.unitOfMeasures = unitOfMeasures
      }
      return
    }

    summaryMap.set(key, {
      editSources: item.editSources,
      ingredientType: isItIngredient ? 'IT' : item.ingredientType,
      productCode,
      name,
      unitOfMeasures,
      qty,
      ...(includeProductionUnits ? {
        prodQty: hasProductionQuantity ? item.prodQty : undefined,
        prodUomCode: hasProductionQuantity ? prodUomCode : undefined,
      } : {}),
      vendor: vendor || undefined,
      vendorSite: item.vendorSite,
      price: Number.isFinite(Number(item.price)) ? Number(item.price) : undefined,
      ingredientCost: Number.isFinite(Number(item.ingredientCost))
        ? Number(item.ingredientCost)
        : undefined,
      plannedIngredientCost: Number.isFinite(Number(item.plannedIngredientCost))
        ? Number(item.plannedIngredientCost)
        : Number.isFinite(Number(item.ingredientCost))
          ? Number(item.ingredientCost)
          : undefined,
    })
  })

  return [...Array.from(summaryMap.values()), ...nonSummarizedItems]
}

export const aggregateStoreRequestSummaryByVendor = (
  group: StoreRequestSummaryGroup,
  includeProductionUnits = false,
  groupByPrice = false,
) => {
  const ingredientRows =
    group.items?.flatMap((item) => item.ingredients ?? []) ?? []
  const sourceItems = ingredientRows.length ? ingredientRows : group.summary ?? []

  return aggregateStoreRequestSummary(sourceItems, false, includeProductionUnits, groupByPrice)
}

export const aggregateStoreRequestSummaryAcrossGroups = (
  groups: StoreRequestSummaryGroup[],
  includeProductionUnits = false,
) => {
  const sourceItems = groups.flatMap((group) => {
    const ingredientRows =
      group.items?.flatMap((item) => item.ingredients ?? []) ?? []
    return ingredientRows.length ? ingredientRows : group.summary ?? []
  })

  return aggregateStoreRequestSummary(sourceItems, true, includeProductionUnits)
}
