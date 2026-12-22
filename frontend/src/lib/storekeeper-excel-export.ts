import type { SpreadsheetSheet } from './spreadsheet-export'
import { downloadSpreadsheet } from './spreadsheet-export'
import type { SummaryPrintGroup } from './ingredient-summary-print'
import {
  aggregateStoreRequestSummaryByVendor,
  aggregateStoreRequestSummaryAcrossGroups,
  type StoreRequestSummaryIngredient,
} from './store-request-summary.ts'
import { formatUnitLabel } from './unit-of-measures.ts'
import { formatProductionDate } from './date-format.ts'

type ExportGroup = SummaryPrintGroup & {
  items: Array<SummaryPrintGroup['items'][number] & {
    clientName?: string
    ingredients?: StoreRequestSummaryIngredient[]
  }>
  summary?: StoreRequestSummaryIngredient[]
}

export const storekeeperRequestFilename = (date: string) =>
  `SR-${formatProductionDate(date)}.xlsx`

export const storekeeperBulkFilename = (from: string, to: string) =>
  from === to ? storekeeperRequestFilename(from)
    : `SR-${formatProductionDate(from)}-sd-${formatProductionDate(to)}.xlsx`

export const buildStorekeeperExcelSheets = (
  sheets: SpreadsheetSheet[], groups: ExportGroup[], acrossGroups = false,
): SpreadsheetSheet[] => sheets.map(sheet => {
  if (sheet.name === 'Ingredient Summary') {
    const ingredients = acrossGroups
      ? aggregateStoreRequestSummaryAcrossGroups(groups)
      : groups.flatMap(group => aggregateStoreRequestSummaryByVendor(group).map(item => ({
          ...item, clientName: group.items[0]?.clientName ?? '',
        })))
    return {
      name: sheet.name,
      rows: [
        [acrossGroups ? 'Product Type' : 'Client Name', acrossGroups ? 'Product Code' : 'IT Code',
          'Ingredient Name', 'Vendor', 'QTY', 'Unit'],
        ...ingredients.map(item => [
          acrossGroups ? item.ingredientType ?? '' : ('clientName' in item ? String(item.clientName) : ''),
          item.productCode, item.name, item.vendor ?? '',
          { kind: 'decimal' as const, value: Number(item.qty.toFixed(6)) },
          formatUnitLabel(item.unitOfMeasures),
        ]),
      ],
    }
  }
  const columns = sheet.rows[0].map((header, index) => ({ header, index }))
    .filter(({ header }) => header !== 'Prod QTY' && header !== 'Prod UOM')
  return { name: sheet.name, rows: sheet.rows.map(row => columns.map(({ index }) => row[index])) }
})

export const downloadStorekeeperSpreadsheet = async (
  filename: string,
  sheets: SpreadsheetSheet[],
  groups: ExportGroup[],
  format?: 'excel' | 'pdf',
  pdfSummary?: SpreadsheetSheet,
  acrossGroups = false,
) => {
  try {
    const { chooseSummaryExportFormat } = await import('./ingredient-summary-print')
    const selected = format ?? await chooseSummaryExportFormat()
    if (selected === 'cancel') return false
    return await (selected === 'pdf'
      ? downloadSpreadsheet(filename, sheets, pdfSummary, 'pdf', groups)
      : downloadSpreadsheet(filename, buildStorekeeperExcelSheets(sheets, groups, acrossGroups), undefined, 'excel'))
  } catch (error) {
    window.alert(error instanceof Error ? error.message : 'Export failed. Please try again.')
    return false
  }
}
